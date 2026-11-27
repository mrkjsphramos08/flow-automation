import { MediaDownloadManager } from '../features/downloads/downloadManager';
import {
  GenerationQueueEngine,
  TimeoutQueueScheduler,
  type QueueTickScheduler,
} from '../features/queue/engine';
import { ProviderRegistry } from '../providers/base/registry';
import { GoogleFlowProviderAdapter } from '../providers/google-flow/adapter';
import { MockProviderAdapter, type MockProviderConfig } from '../providers/mock/adapter';
import { DiagnosticsLogger } from '../services/logging/logger';
import { createExtensionMessage } from '../services/messaging/bus';
import {
  validateExtensionMessage,
  type AnyExtensionMessage,
  type ExtensionMessage,
  type ExtensionMessageResponse,
  type FullAppStatePayload,
} from '../services/messaging/protocol';
import { FlowPersistenceRepository } from '../services/storage/persistence';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type ImportedMediaAsset,
  type LogEntry,
  type PromptItem,
  type ProviderConnectionState,
} from '../types/domain';
import { validateSettings } from '../types/validation';
import { nowIso } from '../utils/ids';

export type BroadcastListener = (broadcast: ExtensionMessage<'STATE_BROADCAST'>) => void;

export interface BackgroundControllerOptions {
  persistence?: FlowPersistenceRepository;
  logger?: DiagnosticsLogger;
  mockProvider?: MockProviderAdapter;
  googleFlowProvider?: GoogleFlowProviderAdapter;
  registry?: ProviderRegistry;
  downloadManager?: MediaDownloadManager;
  scheduler?: QueueTickScheduler;
  seedPrompts?: PromptItem[];
  onBroadcast?: BroadcastListener;
}

const MAX_DEDUP_CACHE_SIZE = 250;

/**
 * Authoritative Background Queue & State Controller.
 *
 * Single owner of:
 * - Sequential GenerationQueueEngine execution
 * - Persistent local storage mutations (prompts, queue, downloads, imported assets, settings)
 * - Monotonic state revisions for stale-state reconciliation across multiple UI clients
 * - Serialized command execution + idempotent commandId deduplication
 * - Validated STATE_BROADCAST notifications to all connected side panels / clients
 *
 * Shared directly by BOTH `entrypoints/background.ts` (Manifest V3 Service Worker)
 * and the AI Studio Development Preview runtime.
 */
export class BackgroundQueueController {
  public readonly persistence: FlowPersistenceRepository;
  public readonly logger: DiagnosticsLogger;
  public readonly mockProvider: MockProviderAdapter;
  public readonly googleFlowProvider: GoogleFlowProviderAdapter;
  public readonly registry: ProviderRegistry;
  public readonly downloadManager: MediaDownloadManager;
  public readonly engine: GenerationQueueEngine;

  private readonly seedPrompts: PromptItem[];
  private readonly broadcastListeners = new Set<BroadcastListener>();

  private prompts: PromptItem[] = [];
  private importedAssets: ImportedMediaAsset[] = [];
  private settings: AppSettings = { ...DEFAULT_APP_SETTINGS };
  private logs: LogEntry[] = [];
  private connection: ProviderConnectionState;

  private revision = 0;
  private initPromise: Promise<FullAppStatePayload> | null = null;
  private commandChain: Promise<unknown> = Promise.resolve();
  private readonly processedCommands = new Map<string, ExtensionMessageResponse>();

  constructor(options?: BackgroundControllerOptions) {
    this.persistence = options?.persistence ?? new FlowPersistenceRepository();
    this.logger = options?.logger ?? new DiagnosticsLogger(this.persistence.binary);
    this.mockProvider =
      options?.mockProvider ??
      new MockProviderAdapter({
        scenario: 'normal',
        stepDelayMs: 420,
        pollStepsBeforeComplete: 3,
      });
    this.googleFlowProvider = options?.googleFlowProvider ?? new GoogleFlowProviderAdapter();

    if (options?.registry) {
      this.registry = options.registry;
    } else {
      this.registry = new ProviderRegistry();
      this.registry.register(this.mockProvider);
      this.registry.register(this.googleFlowProvider);
    }

    this.downloadManager =
      options?.downloadManager ?? new MediaDownloadManager({ logger: this.logger });

    this.engine = new GenerationQueueEngine({
      persistence: this.persistence,
      providers: this.registry,
      downloadManager: this.downloadManager,
      logger: this.logger,
      settings: this.settings,
      scheduler: options?.scheduler ?? new TimeoutQueueScheduler(),
    });

    this.seedPrompts = options?.seedPrompts ?? [];
    if (options?.onBroadcast) {
      this.broadcastListeners.add(options.onBroadcast);
    }

    this.connection = {
      providerId: DEFAULT_APP_SETTINGS.activeProviderId,
      providerName: this.mockProvider.name,
      health: 'checking',
      connected: false,
      authenticated: false,
      lastCheckedAt: nowIso(),
      message: 'Checking provider connection...',
      pendingBrowserValidation: false,
      simulated: true,
    };

    // Every queue transition bumps revision and broadcasts authoritative state
    this.engine.subscribe(() => {
      if (this.initPromise) {
        this.emitBroadcast();
      }
    });

    this.logger.subscribe((entries) => {
      this.logs = entries;
    });
  }

  subscribeBroadcast(listener: BroadcastListener): () => void {
    this.broadcastListeners.add(listener);
    return () => this.broadcastListeners.delete(listener);
  }

  getRevision(): number {
    return this.revision;
  }

  async ensureInitialized(): Promise<FullAppStatePayload> {
    if (!this.initPromise) {
      this.initPromise = this.initializeInternal();
    }
    return this.initPromise;
  }

  /**
   * Re-hydrates from persistent storage (e.g., on Chrome browser startup or explicit recovery).
   */
  async rehydrate(): Promise<FullAppStatePayload> {
    this.initPromise = this.initializeInternal();
    return this.initPromise;
  }

  private async initializeInternal(): Promise<FullAppStatePayload> {
    const persisted = await this.persistence.loadState(this.seedPrompts);
    this.prompts = persisted.prompts;
    this.importedAssets = persisted.importedAssets;
    this.settings = persisted.settings;

    this.logger.configure({
      enabled: persisted.settings.diagnosticsEnabled,
      retentionLimit: persisted.settings.logRetentionLimit,
    });
    this.logs = await this.logger.hydrate();

    await this.engine.hydrate();

    const activeProvider = this.registry.get(this.settings.activeProviderId);
    this.connection = await activeProvider.detectConnection();

    this.revision += 1;
    this.logger.info('background', 'Authoritative background controller initialized.', {
      revision: this.revision,
      prompts: this.prompts.length,
      tasks: this.engine.getSnapshot().tasks.length,
      importedAssets: this.importedAssets.length,
      engineStatus: this.engine.getSnapshot().engine.status,
    });

    const state = this.getFullState();
    this.broadcastPayload(state);
    return state;
  }

  getFullState(): FullAppStatePayload {
    const snap = this.engine.getSnapshot();
    const activeProvider = this.registry.get(this.settings.activeProviderId);
    return {
      revision: this.revision,
      prompts: this.prompts.map((p) => ({ ...p })),
      queueTasks: snap.tasks,
      queueEngine: snap.engine,
      downloads: snap.downloads,
      importedAssets: this.importedAssets.map((a) => ({ ...a })),
      settings: { ...this.settings },
      connection: { ...this.connection },
      capabilities: activeProvider.getCapabilities(),
      logs: [...this.logs],
      updatedAt: nowIso(),
    };
  }

  async handleAlarmTick(): Promise<void> {
    await this.ensureInitialized();
    await this.engine.handleAlarmTick();
  }

  async handleRawMessage(raw: unknown): Promise<ExtensionMessageResponse> {
    const validation = validateExtensionMessage(raw);
    if (!validation.valid) {
      this.logger.warn('background', `Rejected invalid message: ${validation.reason}`);
      return { ok: false, error: validation.reason };
    }
    return this.handleMessage(validation.message);
  }

  async handleMessage(message: AnyExtensionMessage): Promise<ExtensionMessageResponse> {
    await this.ensureInitialized();

    // Read-only queries execute immediately without mutating command history
    if (message.type === 'PING') {
      return {
        ok: true,
        commandId: message.id,
        revision: this.revision,
        data: { pong: true, echo: message.payload.echo, revision: this.revision },
      };
    }

    if (message.type === 'GET_SNAPSHOT') {
      return {
        ok: true,
        commandId: message.id,
        revision: this.revision,
        data: this.engine.getSnapshot(),
      };
    }

    if (message.type === 'GET_FULL_STATE') {
      return {
        ok: true,
        commandId: message.id,
        revision: this.revision,
        data: this.getFullState(),
      };
    }

    if (message.type === 'STATE_BROADCAST') {
      // Background is authoritative and ignores client-sent broadcasts
      return {
        ok: false,
        commandId: message.id,
        error: 'Only the background controller may emit STATE_BROADCAST.',
      };
    }

    // Serialize all state-mutating commands to eliminate race conditions across concurrent UI clients
    return this.enqueueSerializedCommand(message);
  }

  private enqueueSerializedCommand(
    message: AnyExtensionMessage,
  ): Promise<ExtensionMessageResponse> {
    const run = async (): Promise<ExtensionMessageResponse> => {
      const cached = this.processedCommands.get(message.id);
      if (cached) {
        return { ...cached, deduplicated: true };
      }

      const response = await this.executeMutatingCommand(message);
      this.rememberCommandResponse(message.id, response);
      return response;
    };

    const next = this.commandChain.then(run, run);
    this.commandChain = next.catch(() => {
      // Never poison the command queue on unexpected error
    });
    return next;
  }

  private rememberCommandResponse(commandId: string, response: ExtensionMessageResponse): void {
    this.processedCommands.set(commandId, response);
    if (this.processedCommands.size > MAX_DEDUP_CACHE_SIZE) {
      const oldestKey = this.processedCommands.keys().next().value;
      if (oldestKey !== undefined) {
        this.processedCommands.delete(oldestKey);
      }
    }
  }

  private async executeMutatingCommand(
    message: AnyExtensionMessage,
  ): Promise<ExtensionMessageResponse> {
    try {
      switch (message.type) {
        case 'CHECK_PROVIDER_CONNECTION': {
          const provider = this.registry.get(message.payload.providerId);
          const status = await provider.detectConnection();
          if (message.payload.providerId === this.settings.activeProviderId) {
            this.connection = status;
            this.emitBroadcast();
          }
          this.logger.info('provider', `Connection check (${provider.name}): ${status.health}`, {
            connected: status.connected,
            simulated: status.simulated,
          });
          return {
            ok: true,
            commandId: message.id,
            revision: this.revision,
            data: status,
          };
        }

        case 'PROMPTS_SAVE': {
          this.prompts = message.payload.prompts.map((p) => ({ ...p }));
          await this.persistence.savePrompts(this.prompts);
          this.emitBroadcast();
          return {
            ok: true,
            commandId: message.id,
            revision: this.revision,
            data: this.getFullState(),
          };
        }

        case 'IMPORTED_ASSETS_SAVE': {
          const prevKeys = new Set(this.importedAssets.map((a) => a.storageKey));
          const nextAssets = message.payload.importedAssets.map((a) => ({ ...a }));
          const nextKeys = new Set(nextAssets.map((a) => a.storageKey));

          // Clean up IndexedDB binary records for any removed imported assets
          for (const key of prevKeys) {
            if (!nextKeys.has(key)) {
              await this.persistence.binary.deleteAsset(key);
            }
          }

          this.importedAssets = nextAssets;
          await this.persistence.saveImportedAssets(this.importedAssets);
          this.emitBroadcast();
          return {
            ok: true,
            commandId: message.id,
            revision: this.revision,
            data: this.getFullState(),
          };
        }

        case 'SETTINGS_UPDATE': {
          const validation = validateSettings(message.payload.partial, this.settings);
          if (!validation.valid || !validation.value) {
            return {
              ok: false,
              commandId: message.id,
              revision: this.revision,
              error: validation.errors.join(' '),
              data: { errors: validation.errors },
            };
          }

          const providerChanged =
            validation.value.activeProviderId !== this.settings.activeProviderId;
          this.settings = validation.value;
          this.engine.updateSettings(this.settings);
          this.logger.configure({
            enabled: this.settings.diagnosticsEnabled,
            retentionLimit: this.settings.logRetentionLimit,
          });
          await this.persistence.saveSettings(this.settings);

          if (providerChanged) {
            const provider = this.registry.get(this.settings.activeProviderId);
            this.connection = await provider.detectConnection();
          }

          this.logger.info('settings', 'Updated extension settings.', {
            provider: this.settings.activeProviderId,
            project: this.settings.projectName,
          });

          this.emitBroadcast();
          return {
            ok: true,
            commandId: message.id,
            revision: this.revision,
            data: this.getFullState(),
          };
        }

        case 'QUEUE_ENQUEUE_PROMPTS': {
          const selected = this.prompts.filter((p) => message.payload.promptIds.includes(p.id));
          if (selected.length === 0) {
            return {
              ok: true,
              commandId: message.id,
              revision: this.revision,
              data: { addedCount: 0, skippedCount: 0, state: this.getFullState() },
            };
          }
          const result = await this.engine.enqueuePrompts(selected);
          return {
            ok: true,
            commandId: message.id,
            revision: this.revision,
            data: {
              addedCount: result.added.length,
              skippedCount: result.skippedDuplicatePromptIds.length,
              state: this.getFullState(),
            },
          };
        }

        case 'QUEUE_START': {
          await this.engine.start();
          return {
            ok: true,
            commandId: message.id,
            revision: this.revision,
            data: this.getFullState(),
          };
        }

        case 'QUEUE_PAUSE': {
          await this.engine.pause();
          return {
            ok: true,
            commandId: message.id,
            revision: this.revision,
            data: this.getFullState(),
          };
        }

        case 'QUEUE_RESUME': {
          await this.engine.resume();
          return {
            ok: true,
            commandId: message.id,
            revision: this.revision,
            data: this.getFullState(),
          };
        }

        case 'QUEUE_STOP': {
          await this.engine.stop();
          return {
            ok: true,
            commandId: message.id,
            revision: this.revision,
            data: this.getFullState(),
          };
        }

        case 'QUEUE_RETRY_TASK': {
          const ok = await this.engine.retryTask(message.payload.taskId);
          return {
            ok,
            commandId: message.id,
            revision: this.revision,
            data: this.getFullState(),
            error: ok ? undefined : 'Task is not eligible for retry.',
          };
        }

        case 'QUEUE_REMOVE_TASK': {
          const ok = await this.engine.removeTask(message.payload.taskId);
          return {
            ok,
            commandId: message.id,
            revision: this.revision,
            data: this.getFullState(),
            error: ok ? undefined : 'Cannot remove currently executing task.',
          };
        }

        case 'QUEUE_REORDER_TASK': {
          let moved = false;
          if (message.payload.direction) {
            moved = await this.engine.reorderPendingTask(
              message.payload.taskId,
              message.payload.direction,
            );
          } else if (message.payload.targetIndex !== undefined) {
            const snap = this.engine.getSnapshot();
            const pendingIds = snap.tasks.filter((t) => t.status === 'pending').map((t) => t.id);
            const currentPos = pendingIds.indexOf(message.payload.taskId);
            if (currentPos !== -1) {
              const boundedTarget = Math.max(
                0,
                Math.min(pendingIds.length - 1, message.payload.targetIndex),
              );
              const direction = boundedTarget < currentPos ? 'up' : 'down';
              const steps = Math.abs(boundedTarget - currentPos);
              for (let i = 0; i < steps; i += 1) {
                moved =
                  (await this.engine.reorderPendingTask(message.payload.taskId, direction)) ||
                  moved;
              }
            }
          }
          return {
            ok: true,
            commandId: message.id,
            revision: this.revision,
            data: { moved, state: this.getFullState() },
          };
        }

        case 'QUEUE_CLEAR_COMPLETED': {
          const removed = await this.engine.clearCompleted();
          return {
            ok: true,
            commandId: message.id,
            revision: this.revision,
            data: { removed, state: this.getFullState() },
          };
        }

        case 'DOWNLOAD_OPEN_FILE': {
          const item = this.engine
            .getSnapshot()
            .downloads.find((d) => d.id === message.payload.downloadId);
          if (!item) {
            return {
              ok: false,
              commandId: message.id,
              revision: this.revision,
              error: 'Download item not found.',
            };
          }
          const result = await this.downloadManager.openDownloadedFile(item);
          return {
            ok: true,
            commandId: message.id,
            revision: this.revision,
            data: result,
          };
        }

        case 'DOWNLOAD_SHOW_IN_FOLDER': {
          const item = this.engine
            .getSnapshot()
            .downloads.find((d) => d.id === message.payload.downloadId);
          if (!item) {
            return {
              ok: false,
              commandId: message.id,
              revision: this.revision,
              error: 'Download item not found.',
            };
          }
          const result = await this.downloadManager.showInContainingFolder(item);
          return {
            ok: true,
            commandId: message.id,
            revision: this.revision,
            data: result,
          };
        }

        case 'DOWNLOAD_LOCAL_ASSET': {
          const asset = this.importedAssets.find((a) => a.id === message.payload.assetId);
          if (!asset) {
            return {
              ok: false,
              commandId: message.id,
              revision: this.revision,
              error: 'Imported asset not found.',
            };
          }
          const storedRecord = message.payload.dataUrl
            ? undefined
            : await this.persistence.binary.getAsset(asset.storageKey);
          const dataUrl = message.payload.dataUrl ?? storedRecord?.dataUrl;
          if (!dataUrl) {
            return {
              ok: false,
              commandId: message.id,
              revision: this.revision,
              error: 'Local media binary could not be loaded from IndexedDB.',
            };
          }

          const dlResult = await this.downloadManager.downloadLocalAsset({
            asset,
            dataUrl,
            settings: this.settings,
            existingDownloads: this.engine.getSnapshot().downloads,
            onProgress: async (dlItem) => {
              await this.engine.recordDownloadItem(dlItem);
            },
          });

          return {
            ok: dlResult.status === 'completed',
            commandId: message.id,
            revision: this.revision,
            data: dlResult,
            error: dlResult.status === 'completed' ? undefined : dlResult.error,
          };
        }

        case 'LOGS_CLEAR': {
          await this.logger.clear();
          this.logs = [];
          this.emitBroadcast();
          return {
            ok: true,
            commandId: message.id,
            revision: this.revision,
            data: this.getFullState(),
          };
        }

        case 'CLEAR_LOCAL_DATA': {
          await this.engine.clearAllLocalData();
          await this.persistence.clearAll();
          await this.logger.clear();
          this.mockProvider.resetSimulationState();
          this.prompts = [];
          this.importedAssets = [];
          this.logs = [];
          this.settings = { ...DEFAULT_APP_SETTINGS };
          this.engine.updateSettings(this.settings);
          await this.persistence.saveSettings(this.settings);
          const provider = this.registry.get(this.settings.activeProviderId);
          this.connection = await provider.detectConnection();
          this.emitBroadcast();
          return {
            ok: true,
            commandId: message.id,
            revision: this.revision,
            data: this.getFullState(),
          };
        }

        default:
          return {
            ok: false,
            commandId: message.id,
            revision: this.revision,
            error: `Unhandled message type: ${message.type}`,
          };
      }
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      this.logger.error('background', `Command ${message.type} failed: ${errorMsg}`);
      return {
        ok: false,
        commandId: message.id,
        revision: this.revision,
        error: errorMsg,
      };
    }
  }

  /**
   * Used in Development Preview to adjust deterministic mock simulation parameters
   * through the same authoritative controller.
   */
  async updateMockConfig(partial: Partial<MockProviderConfig>): Promise<MockProviderConfig> {
    await this.ensureInitialized();
    this.mockProvider.updateConfig(partial);
    if (this.settings.activeProviderId === 'mock') {
      this.connection = await this.mockProvider.detectConnection();
    }
    this.emitBroadcast();
    return this.mockProvider.getConfig();
  }

  private emitBroadcast(): void {
    this.revision += 1;
    this.broadcastPayload(this.getFullState());
  }

  private broadcastPayload(payload: FullAppStatePayload): void {
    if (this.broadcastListeners.size === 0) {
      return;
    }
    const broadcast = createExtensionMessage('STATE_BROADCAST', 'background', payload);
    for (const listener of this.broadcastListeners) {
      try {
        listener(broadcast);
      } catch {
        // Ignore individual listener failures so other clients still receive updates
      }
    }
  }
}
