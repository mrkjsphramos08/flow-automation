import type {
  AppSettings,
  DownloadItem,
  PromptItem,
  QueueEngineState,
  QueueTask,
  QueueTaskStatus,
} from '../../types/domain';
import { createId, nowIso } from '../../utils/ids';
import type { ProviderRegistry } from '../../providers/base/registry';
import type { DiagnosticsLogger } from '../../services/logging/logger';
import type { FlowPersistenceRepository } from '../../services/storage/persistence';
import type { MediaDownloadManager } from '../downloads/downloadManager';

export interface QueueTickScheduler {
  schedule(delayMs: number, callback: () => void): void;
  cancel(): void;
}

export class TimeoutQueueScheduler implements QueueTickScheduler {
  private timer: ReturnType<typeof setTimeout> | null = null;

  schedule(delayMs: number, callback: () => void): void {
    this.cancel();
    this.timer = setTimeout(
      () => {
        this.timer = null;
        callback();
      },
      Math.max(0, delayMs),
    );
  }

  cancel(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}

export interface QueueSnapshot {
  tasks: QueueTask[];
  engine: QueueEngineState;
  downloads: DownloadItem[];
  nextSceneNumber: number;
}

export type QueueChangeListener = (snapshot: QueueSnapshot) => void;

const ACTIVE_TASK_STATUSES = new Set<QueueTaskStatus>([
  'pending',
  'preparing',
  'submitting',
  'generating',
  'downloading',
  'paused',
]);

const TERMINAL_TASK_STATUSES = new Set<QueueTaskStatus>(['completed', 'failed', 'cancelled']);

/**
 * Persistent, sequential Generation Queue Engine.
 *
 * Shared across BOTH the Manifest V3 background service worker and the AI Studio
 * Development Preview. Guarantees:
 * - Strictly 1 active task at a time (in-flight execution lock)
 * - Persistence after every meaningful state transition
 * - Duplicate prompt enqueue prevention
 * - Bounded retries for recoverable transient errors
 * - Immediate pause + `requires_attention` for auth, quota, safety, disconnect, or unverified provider errors
 * - Startup reconciliation of uncertain submissions without blind resubmission
 */
export class GenerationQueueEngine {
  private tasks: QueueTask[] = [];
  private engine: QueueEngineState = {
    status: 'idle',
    activeTaskId: null,
    lastUpdatedAt: nowIso(),
  };
  private downloads: DownloadItem[] = [];
  private nextSceneNumber = 1;
  private settings: AppSettings;

  private readonly persistence: FlowPersistenceRepository;
  private readonly providers: ProviderRegistry;
  private readonly downloadManager: MediaDownloadManager;
  private readonly logger: DiagnosticsLogger;
  private readonly scheduler: QueueTickScheduler;
  private readonly listeners = new Set<QueueChangeListener>();

  private stepInFlight = false;

  constructor(deps: {
    persistence: FlowPersistenceRepository;
    providers: ProviderRegistry;
    downloadManager: MediaDownloadManager;
    logger: DiagnosticsLogger;
    settings: AppSettings;
    scheduler?: QueueTickScheduler;
  }) {
    this.persistence = deps.persistence;
    this.providers = deps.providers;
    this.downloadManager = deps.downloadManager;
    this.logger = deps.logger;
    this.settings = { ...deps.settings };
    this.scheduler = deps.scheduler ?? new TimeoutQueueScheduler();
  }

  subscribe(listener: QueueChangeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getSnapshot(): QueueSnapshot {
    return {
      tasks: this.tasks.map((t) => ({ ...t, events: [...t.events], outputs: [...t.outputs] })),
      engine: { ...this.engine },
      downloads: this.downloads.map((d) => ({ ...d })),
      nextSceneNumber: this.nextSceneNumber,
    };
  }

  updateSettings(settings: AppSettings): void {
    this.settings = { ...settings };
  }

  async hydrate(): Promise<QueueSnapshot> {
    const persisted = await this.persistence.loadState();
    this.tasks = persisted.queueTasks;
    this.engine = persisted.queueEngine;
    this.downloads = persisted.downloads;
    this.settings = persisted.settings;
    this.nextSceneNumber = persisted.nextSceneNumber;

    await this.reconcileOnStartup();
    this.emit();
    return this.getSnapshot();
  }

  /**
   * Reconciles in-flight tasks after a browser refresh or Manifest V3 service worker restart.
   * Never blindly resubmits a task that was interrupted during `submitting`.
   */
  async reconcileOnStartup(): Promise<void> {
    let changed = false;

    const dlReconciled = await this.downloadManager.reconcileInProgressDownloads(this.downloads);
    if (dlReconciled.changed) {
      this.downloads = dlReconciled.downloads;
      changed = true;
    }

    for (let i = 0; i < this.tasks.length; i += 1) {
      const task = this.tasks[i];

      if (task.status === 'preparing') {
        this.tasks[i] = this.appendEvent(
          { ...task, status: 'pending', updatedAt: nowIso() },
          'pending',
          'Returned to pending after restart (interrupted before submission).',
        );
        changed = true;
      } else if (task.status === 'submitting') {
        const provider = this.providers.get(task.providerId);
        const reconciliation = await provider.reconcileSubmission(task);

        if (reconciliation.outcome === 'found_running' && reconciliation.externalJobId) {
          this.tasks[i] = this.appendEvent(
            {
              ...task,
              status: 'generating',
              externalJobId: reconciliation.externalJobId,
              submissionUncertain: false,
              progressPercent: reconciliation.progressPercent ?? Math.max(20, task.progressPercent),
              updatedAt: nowIso(),
            },
            'generating',
            reconciliation.message,
          );
        } else if (reconciliation.outcome === 'found_completed' && reconciliation.outputs) {
          this.tasks[i] = this.appendEvent(
            {
              ...task,
              status: 'downloading',
              externalJobId: reconciliation.externalJobId ?? task.externalJobId,
              submissionUncertain: false,
              progressPercent: 100,
              outputs: reconciliation.outputs,
              updatedAt: nowIso(),
            },
            'downloading',
            reconciliation.message,
          );
        } else {
          this.tasks[i] = this.appendEvent(
            {
              ...task,
              status: 'requires_attention',
              submissionUncertain: true,
              error: {
                category: 'unknown',
                code: 'UNCERTAIN_SUBMISSION_AFTER_RESTART',
                message: reconciliation.message,
                recoverable: false,
                requiresUserIntervention: true,
                occurredAt: nowIso(),
              },
              updatedAt: nowIso(),
            },
            'requires_attention',
            'Interrupted during submission; halted to avoid duplicate generation.',
            reconciliation.message,
          );
          if (this.engine.status === 'running') {
            this.engine = {
              status: 'paused',
              activeTaskId: null,
              lastUpdatedAt: nowIso(),
            };
          }
        }
        changed = true;
      } else if (task.status === 'downloading') {
        // Re-check if download already exists; handle completed, simulated, or interrupted browser downloads.
        const existing = this.downloads.find((d) => d.taskId === task.id);
        if (existing && (existing.status === 'completed' || existing.status === 'simulated')) {
          this.tasks[i] = this.appendEvent(
            {
              ...task,
              status: 'completed',
              progressPercent: 100,
              completedAt: existing.completedAt ?? nowIso(),
              updatedAt: nowIso(),
            },
            'completed',
            'Reconciled completed download after restart.',
          );
          changed = true;
        } else if (existing && (existing.status === 'failed' || existing.status === 'cancelled')) {
          this.tasks[i] = this.appendEvent(
            {
              ...task,
              status: 'failed',
              error: {
                category: 'unknown',
                code: 'DOWNLOAD_INTERRUPTED_AFTER_RESTART',
                message:
                  existing.error ?? 'Download was interrupted while service worker restarted.',
                recoverable: false,
                requiresUserIntervention: true,
                occurredAt: nowIso(),
              },
              updatedAt: nowIso(),
            },
            'failed',
            'Reconciled interrupted download after restart.',
          );
          changed = true;
        }
      }
    }

    if (changed) {
      await this.persist();
    }

    if (this.engine.status === 'running') {
      this.scheduleNextTick(50);
    }
  }

  /**
   * Enqueues prompts while preventing duplicate active tasks for the same promptId.
   */
  async enqueuePrompts(prompts: PromptItem[]): Promise<{
    added: QueueTask[];
    skippedDuplicatePromptIds: string[];
  }> {
    const activePromptIds = new Set(
      this.tasks.filter((t) => ACTIVE_TASK_STATUSES.has(t.status)).map((t) => t.promptId),
    );

    const added: QueueTask[] = [];
    const skippedDuplicatePromptIds: string[] = [];

    for (const prompt of prompts) {
      if (activePromptIds.has(prompt.id)) {
        skippedDuplicatePromptIds.push(prompt.id);
        continue;
      }

      const now = nowIso();
      const task: QueueTask = {
        id: createId('task'),
        promptId: prompt.id,
        promptTitle: prompt.title,
        promptContent: prompt.content,
        mode: prompt.mode,
        aspectRatio: prompt.aspectRatio ?? this.settings.defaultAspectRatio,
        referenceAsset: prompt.referenceAsset,
        providerId: this.settings.activeProviderId,
        providerOptions: {
          providerId: this.settings.activeProviderId,
          qualityTier: 'standard',
        },
        status: 'pending',
        attemptCount: 0,
        maxRetries: this.settings.maxRetries,
        submissionUncertain: false,
        progressPercent: 0,
        outputs: [],
        events: [
          {
            timestamp: now,
            status: 'pending',
            message: `Queued for ${this.settings.activeProviderId} provider.`,
          },
        ],
        sceneNumber: this.nextSceneNumber,
        projectName: this.settings.projectName,
        createdAt: now,
        updatedAt: now,
      };

      this.nextSceneNumber += 1;
      activePromptIds.add(prompt.id);
      this.tasks.push(task);
      added.push(task);
    }

    if (added.length > 0) {
      this.logger.info('queue', `Enqueued ${added.length} task(s).`, {
        skippedDuplicates: skippedDuplicatePromptIds.length,
      });
      await this.persist();
      this.emit();
    }

    return { added, skippedDuplicatePromptIds };
  }

  async start(): Promise<void> {
    if (this.engine.status === 'running') {
      return;
    }

    // Resume any paused tasks back to pending if they haven't submitted yet, or generating if job exists
    this.tasks = this.tasks.map((task) => {
      if (task.status === 'paused') {
        const resumedStatus: QueueTaskStatus = task.externalJobId ? 'generating' : 'pending';
        return this.appendEvent(
          { ...task, status: resumedStatus, updatedAt: nowIso() },
          resumedStatus,
          'Resumed by queue start.',
        );
      }
      return task;
    });

    const hasRunnable = this.tasks.some(
      (t) => t.status === 'pending' || t.status === 'generating' || t.status === 'downloading',
    );

    if (!hasRunnable) {
      this.engine = { status: 'idle', activeTaskId: null, lastUpdatedAt: nowIso() };
      await this.persist();
      this.emit();
      return;
    }

    this.engine = {
      status: 'running',
      activeTaskId: this.engine.activeTaskId,
      lastUpdatedAt: nowIso(),
      lastPersistenceError: undefined,
    };
    this.logger.info('queue', 'Queue execution started.');
    await this.persist();
    this.emit();
    if (this.engine.status === 'running') {
      this.scheduleNextTick(0);
    }
  }

  async pause(): Promise<void> {
    if (this.engine.status !== 'running') {
      return;
    }
    this.scheduler.cancel();

    this.tasks = this.tasks.map((task) => {
      if (
        task.id === this.engine.activeTaskId &&
        (task.status === 'preparing' || task.status === 'generating')
      ) {
        const note = task.externalJobId
          ? 'Queue polling paused locally. Any already-submitted external provider job is not cancelled remotely.'
          : 'Paused by user before external submission.';
        return this.appendEvent({ ...task, status: 'paused', updatedAt: nowIso() }, 'paused', note);
      }
      return task;
    });

    this.engine = {
      status: 'paused',
      activeTaskId: this.engine.activeTaskId,
      lastUpdatedAt: nowIso(),
    };
    this.logger.info('queue', 'Queue paused.');
    await this.persist();
    this.emit();
  }

  async resume(): Promise<void> {
    if (this.engine.status !== 'paused') {
      return;
    }
    await this.start();
  }

  async stop(): Promise<void> {
    this.scheduler.cancel();
    const activeId = this.engine.activeTaskId;

    this.tasks = this.tasks.map((task) => {
      if (
        task.id === activeId &&
        !TERMINAL_TASK_STATUSES.has(task.status) &&
        task.status !== 'requires_attention'
      ) {
        const hasRemoteJob = Boolean(task.externalJobId) || task.status === 'submitting';
        const message = hasRemoteJob
          ? 'Stopped locally by user. External provider cancellation was not confirmed.'
          : 'Stopped and cancelled locally before external submission.';
        return this.appendEvent(
          {
            ...task,
            status: 'cancelled',
            externalCancellationUnconfirmed: hasRemoteJob || undefined,
            updatedAt: nowIso(),
          },
          'cancelled',
          message,
        );
      }
      if (task.status === 'paused') {
        const hasRemoteJob = Boolean(task.externalJobId);
        return this.appendEvent(
          {
            ...task,
            status: 'cancelled',
            externalCancellationUnconfirmed: hasRemoteJob || undefined,
            updatedAt: nowIso(),
          },
          'cancelled',
          hasRemoteJob
            ? 'Cancelled locally when queue stopped. External provider cancellation was not confirmed.'
            : 'Cancelled when queue stopped.',
        );
      }
      return task;
    });

    this.engine = {
      status: 'idle',
      activeTaskId: null,
      lastUpdatedAt: nowIso(),
    };
    this.logger.info('queue', 'Queue stopped.');
    await this.persist();
    this.emit();
  }

  async retryTask(taskId: string): Promise<boolean> {
    const idx = this.tasks.findIndex((t) => t.id === taskId);
    if (idx === -1) {
      return false;
    }
    const target = this.tasks[idx];
    if (
      target.status !== 'failed' &&
      target.status !== 'requires_attention' &&
      target.status !== 'cancelled'
    ) {
      return false;
    }

    this.tasks[idx] = this.appendEvent(
      {
        ...target,
        providerId: this.settings.activeProviderId,
        providerOptions: {
          ...target.providerOptions,
          providerId: this.settings.activeProviderId,
        },
        status: 'pending',
        attemptCount: 0,
        maxRetries: this.settings.maxRetries,
        externalJobId: undefined,
        submissionUncertain: false,
        externalCancellationUnconfirmed: undefined,
        progressPercent: 0,
        error: undefined,
        outputs: [],
        updatedAt: nowIso(),
      },
      'pending',
      'Task reset for manual retry.',
    );

    this.logger.info('queue', `Task "${target.promptTitle}" queued for retry.`, { taskId });
    await this.persist();
    this.emit();
    return true;
  }

  async removeTask(taskId: string): Promise<boolean> {
    const target = this.tasks.find((t) => t.id === taskId);
    if (!target) {
      return false;
    }
    if (this.engine.activeTaskId === taskId && this.engine.status === 'running') {
      return false;
    }
    this.tasks = this.tasks.filter((t) => t.id !== taskId);
    if (this.engine.activeTaskId === taskId) {
      this.engine = { ...this.engine, activeTaskId: null, lastUpdatedAt: nowIso() };
    }
    await this.persist();
    this.emit();
    return true;
  }

  async clearCompleted(): Promise<number> {
    const before = this.tasks.length;
    this.tasks = this.tasks.filter((t) => t.status !== 'completed');
    const removed = before - this.tasks.length;
    if (removed > 0) {
      await this.persist();
      this.emit();
    }
    return removed;
  }

  async reorderPendingTask(taskId: string, direction: 'up' | 'down'): Promise<boolean> {
    const pendingIndices = this.tasks
      .map((t, i) => (t.status === 'pending' ? i : -1))
      .filter((i) => i !== -1);

    const currentTaskIdx = this.tasks.findIndex((t) => t.id === taskId);
    const posInPending = pendingIndices.indexOf(currentTaskIdx);
    if (posInPending === -1) {
      return false;
    }

    const swapPos = direction === 'up' ? posInPending - 1 : posInPending + 1;
    if (swapPos < 0 || swapPos >= pendingIndices.length) {
      return false;
    }

    const indexA = pendingIndices[posInPending];
    const indexB = pendingIndices[swapPos];
    const copy = [...this.tasks];
    const temp = copy[indexA];
    copy[indexA] = copy[indexB];
    copy[indexB] = temp;
    this.tasks = copy;

    await this.persist();
    this.emit();
    return true;
  }

  async clearAllLocalData(): Promise<void> {
    this.scheduler.cancel();
    this.tasks = [];
    this.downloads = [];
    this.nextSceneNumber = 1;
    this.engine = { status: 'idle', activeTaskId: null, lastUpdatedAt: nowIso() };
    this.emit();
  }

  /**
   * Records or updates an externally initiated download item (such as exporting a manually imported asset)
   * so all download state stays owned and persisted through the same authoritative queue engine.
   */
  async recordDownloadItem(item: DownloadItem): Promise<void> {
    const idx = this.downloads.findIndex((d) => d.id === item.id);
    if (idx === -1) {
      this.downloads.unshift(item);
    } else {
      this.downloads[idx] = item;
    }
    await this.persist();
    this.emit();
  }

  /**
   * Entrypoint for Manifest V3 `chrome.alarms.onAlarm` ticks.
   * Safe against duplicate alarms or alarms firing when the queue is paused/idle.
   */
  async handleAlarmTick(): Promise<void> {
    if (this.engine.status !== 'running' || this.stepInFlight) {
      return;
    }
    await this.processNextStep();
  }

  /**
   * Executes one deterministic step of the sequential queue state machine.
   * Safe to invoke from Manifest V3 `chrome.alarms` or preview timers.
   */
  async processNextStep(): Promise<void> {
    if (this.stepInFlight || this.engine.status !== 'running') {
      return;
    }

    this.stepInFlight = true;
    try {
      const task = this.pickActiveOrNextTask();
      if (!task) {
        this.engine = { status: 'idle', activeTaskId: null, lastUpdatedAt: nowIso() };
        this.logger.info('queue', 'Queue completed all runnable tasks.');
        await this.persist();
        this.emit();
        return;
      }

      if (this.engine.activeTaskId !== task.id) {
        this.engine = {
          ...this.engine,
          activeTaskId: task.id,
          lastUpdatedAt: nowIso(),
        };
        await this.persist();
        this.emit();
      }

      if (task.status === 'pending') {
        await this.handlePrepareAndSubmit(task);
      } else if (task.status === 'generating') {
        await this.handlePollGenerating(task);
      } else if (task.status === 'downloading') {
        await this.handleDownload(task);
      }
    } finally {
      this.stepInFlight = false;
    }

    // Re-check if still running and schedule next bounded step
    if (this.engine.status === 'running') {
      const hasWork = this.pickActiveOrNextTask() !== undefined;
      if (hasWork) {
        this.scheduleNextTick(60);
      } else {
        this.engine = { status: 'idle', activeTaskId: null, lastUpdatedAt: nowIso() };
        await this.persist();
        this.emit();
      }
    }
  }

  private pickActiveOrNextTask(): QueueTask | undefined {
    // 1. Continue currently active in-progress task strictly before picking another
    const inProgress = this.tasks.find(
      (t) =>
        t.status === 'preparing' ||
        t.status === 'submitting' ||
        t.status === 'generating' ||
        t.status === 'downloading',
    );
    if (inProgress) {
      return inProgress;
    }
    // 2. Otherwise pick the earliest pending task
    return this.tasks.find((t) => t.status === 'pending');
  }

  private async handlePrepareAndSubmit(task: QueueTask): Promise<void> {
    const provider = this.providers.get(task.providerId);

    // Transition -> preparing
    let current = await this.updateTask(task.id, (t) =>
      this.appendEvent(
        {
          ...t,
          status: 'preparing',
          startedAt: t.startedAt ?? nowIso(),
          progressPercent: 5,
          error: undefined,
          updatedAt: nowIso(),
        },
        'preparing',
        `Validating inputs and checking ${provider.name} connection.`,
      ),
    );

    if (this.engine.status !== 'running') {
      return;
    }

    const connection = await provider.detectConnection();
    if (!connection.connected || connection.health === 'auth_required') {
      const category = connection.health === 'auth_required' ? 'authentication' : 'disconnected';
      await this.haltTaskForAttention(current.id, {
        category,
        code: category === 'authentication' ? 'AUTH_REQUIRED' : 'PROVIDER_DISCONNECTED',
        message: connection.message,
        recoverable: false,
        requiresUserIntervention: true,
        occurredAt: nowIso(),
      });
      return;
    }

    const validation = provider.validateRequest({
      taskId: current.id,
      promptTitle: current.promptTitle,
      promptContent: current.promptContent,
      mode: current.mode,
      aspectRatio: current.aspectRatio,
      referenceAsset: current.referenceAsset,
      providerOptions: current.providerOptions,
    });

    if (!validation.valid) {
      const isUnverified = !provider.isModeVerified(current.mode);
      await this.haltTaskForAttention(current.id, {
        category: isUnverified ? 'unverified_provider' : 'validation',
        code: isUnverified ? 'UNVERIFIED_MODE' : 'INVALID_INPUT',
        message: validation.errors.join(' '),
        recoverable: false,
        requiresUserIntervention: true,
        occurredAt: nowIso(),
      });
      return;
    }

    // Transition -> submitting (persisted BEFORE calling provider to enable restart reconciliation)
    current = await this.updateTask(current.id, (t) =>
      this.appendEvent(
        {
          ...t,
          status: 'submitting',
          attemptCount: t.attemptCount + 1,
          submissionUncertain: true,
          progressPercent: 12,
          updatedAt: nowIso(),
        },
        'submitting',
        `Submitting task (attempt ${t.attemptCount + 1} of ${t.maxRetries + 1}).`,
      ),
    );

    try {
      const submission = await provider.submitGeneration({
        taskId: current.id,
        promptTitle: current.promptTitle,
        promptContent: current.promptContent,
        mode: current.mode,
        aspectRatio: current.aspectRatio,
        referenceAsset: current.referenceAsset,
        providerOptions: current.providerOptions,
      });

      const latestAfterSubmit = this.tasks.find((t) => t.id === current.id);
      if (
        !latestAfterSubmit ||
        latestAfterSubmit.status === 'cancelled' ||
        this.engine.status !== 'running'
      ) {
        // Persist confirmed job ID even if user paused/stopped mid-flight, without overwriting cancelled/paused state
        if (latestAfterSubmit) {
          await this.updateTask(current.id, (t) => ({
            ...t,
            externalJobId: submission.externalJobId,
            submissionUncertain: false,
            updatedAt: nowIso(),
          }));
        }
        return;
      }

      await this.updateTask(current.id, (t) =>
        this.appendEvent(
          {
            ...t,
            status: 'generating',
            externalJobId: submission.externalJobId,
            submissionUncertain: false,
            progressPercent: submission.initialProgressPercent,
            updatedAt: nowIso(),
          },
          'generating',
          submission.note ?? 'Generation job accepted.',
          `Job ID: ${submission.externalJobId}`,
        ),
      );
    } catch (err) {
      const latestOnError = this.tasks.find((t) => t.id === current.id);
      if (!latestOnError || latestOnError.status === 'cancelled') {
        return;
      }
      const classified = provider.classifyError(err);
      await this.handleProviderError(current.id, classified);
    }
  }

  private async handlePollGenerating(task: QueueTask): Promise<void> {
    const provider = this.providers.get(task.providerId);
    if (!task.externalJobId) {
      await this.haltTaskForAttention(task.id, {
        category: 'unknown',
        code: 'MISSING_JOB_ID',
        message: 'Task entered generating state without an external job identifier.',
        recoverable: false,
        requiresUserIntervention: true,
        occurredAt: nowIso(),
      });
      return;
    }

    try {
      const status = await provider.pollGenerationStatus(task.externalJobId);
      const latestAfterPoll = this.tasks.find((t) => t.id === task.id);
      if (
        !latestAfterPoll ||
        latestAfterPoll.status !== 'generating' ||
        this.engine.status !== 'running'
      ) {
        return;
      }

      if (status.phase === 'completed') {
        const outputs =
          status.outputs && status.outputs.length > 0
            ? status.outputs
            : await provider.discoverOutputs(task.externalJobId);

        if (outputs.length === 0) {
          await this.haltTaskForAttention(task.id, {
            category: 'unknown',
            code: 'NO_OUTPUTS_DISCOVERED',
            message: 'Generation reported complete but no downloadable media outputs were found.',
            recoverable: false,
            requiresUserIntervention: true,
            occurredAt: nowIso(),
          });
          return;
        }

        await this.updateTask(task.id, (t) =>
          this.appendEvent(
            {
              ...t,
              status: 'downloading',
              progressPercent: 95,
              outputs,
              updatedAt: nowIso(),
            },
            'downloading',
            `Discovered ${outputs.length} output asset(s). Starting download manager.`,
          ),
        );
      } else if (status.phase === 'failed') {
        const classified =
          status.error ?? provider.classifyError(new Error(status.statusMessage || 'Job failed.'));
        await this.handleProviderError(task.id, classified);
      } else {
        await this.updateTask(task.id, (t) =>
          this.appendEvent(
            {
              ...t,
              progressPercent: status.progressPercent,
              updatedAt: nowIso(),
            },
            'generating',
            status.statusMessage,
          ),
        );
      }
    } catch (err) {
      const classified = provider.classifyError(err);
      await this.handleProviderError(task.id, classified);
    }
  }

  private async handleDownload(task: QueueTask): Promise<void> {
    if (!this.settings.autoDownload) {
      await this.updateTask(task.id, (t) =>
        this.appendEvent(
          {
            ...t,
            status: 'completed',
            progressPercent: 100,
            completedAt: nowIso(),
            updatedAt: nowIso(),
          },
          'completed',
          'Generation complete (auto-download disabled in settings).',
        ),
      );
      this.engine = { ...this.engine, activeTaskId: null, lastUpdatedAt: nowIso() };
      await this.persist();
      this.emit();
      return;
    }

    const provider = this.providers.get(task.providerId);
    const failedDownloads: string[] = [];

    for (const output of task.outputs) {
      const prepared = await provider.prepareDownloadSource(output);
      const result = await this.downloadManager.downloadOutput({
        task,
        output: {
          ...output,
          url: prepared.url,
          mimeType: prepared.mimeType,
          mediaType: prepared.mediaType,
          simulated: prepared.simulated,
        },
        settings: this.settings,
        existingDownloads: this.downloads,
        onProgress: async (dlItem) => {
          const idx = this.downloads.findIndex((d) => d.id === dlItem.id);
          if (idx === -1) {
            this.downloads.unshift(dlItem);
          } else {
            this.downloads[idx] = dlItem;
          }
          await this.persist();
          this.emit();
        },
      });

      if (result.status === 'failed' || result.status === 'cancelled') {
        failedDownloads.push(result.error ?? `Download ${result.status}`);
      }
    }

    if (failedDownloads.length > 0) {
      await this.updateTask(task.id, (t) =>
        this.appendEvent(
          {
            ...t,
            status: 'failed',
            error: {
              category: 'unknown',
              code: 'DOWNLOAD_FAILED',
              message: failedDownloads.join('; '),
              recoverable: false,
              requiresUserIntervention: true,
              occurredAt: nowIso(),
            },
            updatedAt: nowIso(),
          },
          'failed',
          `Download did not complete: ${failedDownloads.join('; ')}`,
        ),
      );
    } else {
      await this.updateTask(task.id, (t) =>
        this.appendEvent(
          {
            ...t,
            status: 'completed',
            progressPercent: 100,
            completedAt: nowIso(),
            updatedAt: nowIso(),
          },
          'completed',
          task.outputs.every((o) => o.simulated)
            ? 'Simulated generation and download state completed.'
            : 'Generation and browser download confirmed complete.',
        ),
      );
    }

    this.engine = { ...this.engine, activeTaskId: null, lastUpdatedAt: nowIso() };
    await this.persist();
    this.emit();
  }

  private async handleProviderError(
    taskId: string,
    classified: QueueTask['error'] & {},
  ): Promise<void> {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) {
      return;
    }

    // Immediate stop for auth, quota, safety, disconnected, or unverified provider
    if (
      classified.requiresUserIntervention ||
      classified.category === 'authentication' ||
      classified.category === 'quota' ||
      classified.category === 'safety' ||
      classified.category === 'disconnected' ||
      classified.category === 'unverified_provider'
    ) {
      await this.haltTaskForAttention(taskId, classified);
      return;
    }

    // Bounded retries for recoverable transient errors
    if (classified.recoverable && task.attemptCount <= task.maxRetries) {
      this.logger.warn(
        'queue',
        `Transient error on "${task.promptTitle}", scheduling retry (${task.attemptCount}/${task.maxRetries}).`,
        { code: classified.code },
      );

      await this.updateTask(taskId, (t) =>
        this.appendEvent(
          {
            ...t,
            status: 'pending',
            submissionUncertain: false,
            error: classified,
            progressPercent: 0,
            updatedAt: nowIso(),
          },
          'pending',
          `Transient error (${classified.code}); retrying automatically.`,
          classified.message,
        ),
      );

      this.engine = { ...this.engine, activeTaskId: null, lastUpdatedAt: nowIso() };
      await this.persist();
      this.emit();

      if (this.engine.status === 'running') {
        this.scheduleNextTick(this.settings.retryDelayMs);
      }
      return;
    }

    // Retries exhausted -> mark task failed, proceed to next task or stop cleanly
    this.logger.error(
      'queue',
      `Task "${task.promptTitle}" failed permanently: ${classified.message}`,
      {
        code: classified.code,
        attempts: task.attemptCount,
      },
    );

    await this.updateTask(taskId, (t) =>
      this.appendEvent(
        {
          ...t,
          status: 'failed',
          submissionUncertain: false,
          error: classified,
          updatedAt: nowIso(),
        },
        'failed',
        `Failed after ${t.attemptCount} attempt(s): ${classified.message}`,
      ),
    );

    this.engine = { ...this.engine, activeTaskId: null, lastUpdatedAt: nowIso() };
    await this.persist();
    this.emit();
  }

  private async haltTaskForAttention(
    taskId: string,
    classified: NonNullable<QueueTask['error']>,
  ): Promise<void> {
    this.scheduler.cancel();

    await this.updateTask(taskId, (t) =>
      this.appendEvent(
        {
          ...t,
          status: 'requires_attention',
          submissionUncertain: false,
          error: classified,
          updatedAt: nowIso(),
        },
        'requires_attention',
        `Halted (${classified.category}): ${classified.message}`,
      ),
    );

    this.engine = {
      status: 'paused',
      activeTaskId: null,
      lastUpdatedAt: nowIso(),
    };

    this.logger.warn('queue', `Queue halted due to ${classified.category}: ${classified.message}`, {
      taskId,
      code: classified.code,
    });

    await this.persist();
    this.emit();
  }

  private async updateTask(
    taskId: string,
    updater: (task: QueueTask) => QueueTask,
  ): Promise<QueueTask> {
    const idx = this.tasks.findIndex((t) => t.id === taskId);
    if (idx === -1) {
      throw new Error(`Queue task ${taskId} not found.`);
    }
    const updated = updater(this.tasks[idx]);
    this.tasks[idx] = updated;
    await this.persist();
    this.emit();
    return updated;
  }

  private appendEvent(
    task: QueueTask,
    status: QueueTaskStatus,
    message: string,
    detail?: string,
  ): QueueTask {
    return {
      ...task,
      events: [
        ...task.events,
        {
          timestamp: nowIso(),
          status,
          message,
          detail,
        },
      ],
    };
  }

  private scheduleNextTick(delayMs: number): void {
    this.scheduler.schedule(delayMs, () => {
      void this.processNextStep();
    });
  }

  private async persist(): Promise<boolean> {
    try {
      await this.persistence.saveQueue(
        this.tasks,
        this.engine,
        this.nextSceneNumber,
        this.downloads,
        this.settings,
      );
      if (this.engine.lastPersistenceError) {
        this.engine = {
          ...this.engine,
          lastPersistenceError: undefined,
        };
      }
      return true;
    } catch (err) {
      const errorMessage =
        err instanceof Error ? err.message : 'Failed to persist queue state to local storage.';
      this.scheduler.cancel();
      this.engine = {
        ...this.engine,
        status: this.engine.status === 'running' ? 'paused' : this.engine.status,
        lastUpdatedAt: nowIso(),
        lastPersistenceError: errorMessage,
      };
      this.logger.error('queue', `Persistence failure — queue paused safely: ${errorMessage}`);
      this.emit();
      return false;
    }
  }

  private emit(): void {
    const snap = this.getSnapshot();
    this.listeners.forEach((listener) => listener(snap));
  }
}
