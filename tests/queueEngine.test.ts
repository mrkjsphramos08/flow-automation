import { describe, expect, it } from 'vitest';
import { MediaDownloadManager } from '../src/features/downloads/downloadManager';
import { GenerationQueueEngine } from '../src/features/queue/engine';
import { ProviderRegistry } from '../src/providers/base/registry';
import { GoogleFlowProviderAdapter } from '../src/providers/google-flow/adapter';
import { MockProviderAdapter } from '../src/providers/mock/adapter';
import { DiagnosticsLogger } from '../src/services/logging/logger';
import { FlowPersistenceRepository } from '../src/services/storage/persistence';
import { InMemoryStorageAdapter } from '../src/services/storage/webStorage';
import { DEFAULT_APP_SETTINGS, type PromptItem } from '../src/types/domain';
import { nowIso } from '../src/utils/ids';

function makePrompt(
  id: string,
  title: string,
  mode: PromptItem['mode'] = 'text-to-video',
): PromptItem {
  const ts = nowIso();
  return {
    id,
    title,
    content: `Detailed cinematic description for ${title}`,
    mode,
    aspectRatio: '16:9',
    createdAt: ts,
    updatedAt: ts,
  };
}

async function waitForCondition(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('Timed out waiting for queue condition.');
    }
    await new Promise((r) => setTimeout(r, 15));
  }
}

function createHarness(options?: {
  scenario?: Parameters<MockProviderAdapter['updateConfig']>[0]['scenario'];
  maxRetries?: number;
  storage?: InMemoryStorageAdapter;
}) {
  const kv = options?.storage ?? new InMemoryStorageAdapter();
  const persistence = new FlowPersistenceRepository(kv);
  const logger = new DiagnosticsLogger(persistence.binary);
  const mockProvider = new MockProviderAdapter({
    scenario: options?.scenario ?? 'normal',
    stepDelayMs: 5,
    pollStepsBeforeComplete: 2,
  });
  const googleFlow = new GoogleFlowProviderAdapter();
  const registry = new ProviderRegistry();
  registry.register(mockProvider);
  registry.register(googleFlow);

  const downloadManager = new MediaDownloadManager({ logger });
  const settings = {
    ...DEFAULT_APP_SETTINGS,
    maxRetries: options?.maxRetries ?? 2,
    retryDelayMs: 25,
  };

  const engine = new GenerationQueueEngine({
    persistence,
    providers: registry,
    downloadManager,
    logger,
    settings,
  });

  return { kv, persistence, mockProvider, registry, downloadManager, logger, settings, engine };
}

describe('GenerationQueueEngine', () => {
  it('prevents duplicate active prompt enqueueing and executes tasks strictly sequentially', async () => {
    const { engine } = createHarness();
    const p1 = makePrompt('p1', 'Scene One', 'text-to-image');
    const p2 = makePrompt('p2', 'Scene Two', 'text-to-video');

    const firstEnqueue = await engine.enqueuePrompts([p1, p2]);
    expect(firstEnqueue.added).toHaveLength(2);
    expect(firstEnqueue.skippedDuplicatePromptIds).toHaveLength(0);

    // Duplicate prevention
    const dupEnqueue = await engine.enqueuePrompts([p1]);
    expect(dupEnqueue.added).toHaveLength(0);
    expect(dupEnqueue.skippedDuplicatePromptIds).toEqual(['p1']);

    let maxConcurrentActive = 0;
    engine.subscribe((snap) => {
      const runningCount = snap.tasks.filter((t) =>
        ['preparing', 'submitting', 'generating', 'downloading'].includes(t.status),
      ).length;
      if (runningCount > maxConcurrentActive) {
        maxConcurrentActive = runningCount;
      }
    });

    await engine.start();
    await waitForCondition(() => engine.getSnapshot().engine.status === 'idle');

    const snap = engine.getSnapshot();
    expect(maxConcurrentActive).toBe(1);
    expect(snap.tasks.every((t) => t.status === 'completed')).toBe(true);
    expect(snap.downloads).toHaveLength(2);
    expect(snap.downloads.every((d) => d.status === 'simulated')).toBe(true);
  });

  it('retries recoverable transient errors within bounds and succeeds on retry', async () => {
    const { engine } = createHarness({ scenario: 'transient-then-succeed', maxRetries: 2 });
    await engine.enqueuePrompts([makePrompt('p_retry', 'Transient Scene')]);

    await engine.start();
    await waitForCondition(() => engine.getSnapshot().engine.status === 'idle');

    const task = engine.getSnapshot().tasks[0];
    expect(task.status).toBe('completed');
    expect(task.attemptCount).toBe(2);
  });

  it('marks task failed once bounded retries are exhausted', async () => {
    const { engine } = createHarness({ scenario: 'permanent-failure', maxRetries: 1 });
    await engine.enqueuePrompts([makePrompt('p_fail', 'Failing Scene')]);

    await engine.start();
    await waitForCondition(() => engine.getSnapshot().engine.status === 'idle');

    const task = engine.getSnapshot().tasks[0];
    expect(task.status).toBe('failed');
    expect(task.attemptCount).toBe(2); // initial + 1 retry
  });

  it('halts queue immediately on authentication, quota, or safety errors and supports manual retry', async () => {
    const { engine, mockProvider } = createHarness({ scenario: 'quota-exceeded' });
    await engine.enqueuePrompts([
      makePrompt('p_q1', 'Quota Scene 1'),
      makePrompt('p_q2', 'Quota Scene 2'),
    ]);

    await engine.start();
    await waitForCondition(() => engine.getSnapshot().engine.status === 'paused');

    const snap = engine.getSnapshot();
    expect(snap.tasks[0].status).toBe('requires_attention');
    expect(snap.tasks[0].error?.category).toBe('quota');
    // Second task must never have started
    expect(snap.tasks[1].status).toBe('pending');

    // Recover scenario and manually retry
    mockProvider.updateConfig({ scenario: 'normal' });
    const retried = await engine.retryTask(snap.tasks[0].id);
    expect(retried).toBe(true);

    await engine.resume();
    await waitForCondition(() => engine.getSnapshot().engine.status === 'idle');
    expect(engine.getSnapshot().tasks.every((t) => t.status === 'completed')).toBe(true);
  });

  it('supports pause, resume, stop/cancellation, reordering pending tasks, and clearing completed', async () => {
    const { engine, mockProvider } = createHarness();
    mockProvider.updateConfig({ stepDelayMs: 40, pollStepsBeforeComplete: 4 });

    const { added } = await engine.enqueuePrompts([
      makePrompt('p_a', 'Alpha'),
      makePrompt('p_b', 'Beta'),
      makePrompt('p_c', 'Gamma'),
    ]);

    // Reorder pending tasks: move Gamma above Beta
    const moved = await engine.reorderPendingTask(added[2].id, 'up');
    expect(moved).toBe(true);
    expect(engine.getSnapshot().tasks.map((t) => t.promptTitle)).toEqual([
      'Alpha',
      'Gamma',
      'Beta',
    ]);

    await engine.start();
    await new Promise((r) => setTimeout(r, 35));
    await engine.pause();
    expect(engine.getSnapshot().engine.status).toBe('paused');

    await engine.stop();
    const stoppedSnap = engine.getSnapshot();
    expect(stoppedSnap.engine.status).toBe('idle');
    expect(stoppedSnap.tasks[0].status).toBe('cancelled');

    // Run remaining pending tasks to completion then clear completed
    mockProvider.updateConfig({ stepDelayMs: 5, pollStepsBeforeComplete: 1 });
    await engine.start();
    await waitForCondition(() => engine.getSnapshot().engine.status === 'idle');

    const cleared = await engine.clearCompleted();
    expect(cleared).toBe(2);
    expect(engine.getSnapshot().tasks).toHaveLength(1);
    expect(engine.getSnapshot().tasks[0].status).toBe('cancelled');
  });

  it('persists state and reconciles uncertain submissions on restart without blindly resubmitting', async () => {
    const sharedStorage = new InMemoryStorageAdapter();
    const first = createHarness({ storage: sharedStorage });

    await first.engine.enqueuePrompts([makePrompt('p_rec', 'Restart Test Scene')]);
    // Simulate a persisted state interrupted mid-`submitting` before service worker restart
    const persisted = await first.persistence.loadState();
    persisted.queueTasks[0].status = 'submitting';
    persisted.queueTasks[0].submissionUncertain = true;
    persisted.queueEngine = {
      status: 'running',
      activeTaskId: persisted.queueTasks[0].id,
      lastUpdatedAt: nowIso(),
    };
    await first.persistence.saveState(persisted);

    // Boot a fresh queue engine instance from the same persisted storage
    const restarted = createHarness({ storage: sharedStorage });
    const recovered = await restarted.engine.hydrate();

    // Because MockProvider had no confirmed job for this restart, it must NOT blindly resubmit
    expect(recovered.tasks[0].status).toBe('requires_attention');
    expect(recovered.tasks[0].submissionUncertain).toBe(true);
    expect(recovered.engine.status).toBe('paused');
  });

  it('records honest unconfirmed external cancellation when stopped mid-generation', async () => {
    const { engine, mockProvider } = createHarness();
    mockProvider.updateConfig({ stepDelayMs: 40, pollStepsBeforeComplete: 5 });

    await engine.enqueuePrompts([makePrompt('p_stop_honest', 'Stop Mid-Generation')]);
    await engine.start();

    await waitForCondition(() => Boolean(engine.getSnapshot().tasks[0]?.externalJobId));

    await engine.stop();
    const task = engine.getSnapshot().tasks[0];
    expect(task.status).toBe('cancelled');
    expect(task.externalCancellationUnconfirmed).toBe(true);
    const lastEvent = task.events[task.events.length - 1];
    expect(lastEvent.message).toContain('External provider cancellation was not confirmed');
  });

  it('handles persistence write failures safely by pausing without unhandled crashes', async () => {
    let failWrites = false;
    const baseKv = new InMemoryStorageAdapter();
    const flakyKv: typeof baseKv = Object.assign(
      Object.create(Object.getPrototypeOf(baseKv)),
      baseKv,
      {
        async set<T>(key: string, value: T): Promise<void> {
          if (failWrites) {
            throw new Error('QUOTA_BYTES quota exceeded');
          }
          return baseKv.set(key, value);
        },
        async get<T>(key: string): Promise<T | undefined> {
          return baseKv.get<T>(key);
        },
        async remove(key: string): Promise<void> {
          return baseKv.remove(key);
        },
        async clear(): Promise<void> {
          return baseKv.clear();
        },
      },
    );

    const { engine } = createHarness({ storage: flakyKv });
    await engine.enqueuePrompts([makePrompt('p_persist_fail', 'Storage Quota Test')]);

    // Trigger storage write failure on next queue transition
    failWrites = true;
    await engine.start();

    const snap = engine.getSnapshot();
    expect(snap.engine.status).toBe('paused');
    expect(snap.engine.lastPersistenceError).toContain('QUOTA_BYTES');
  });
});
