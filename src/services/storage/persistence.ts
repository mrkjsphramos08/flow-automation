import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type DownloadItem,
  type ImportedMediaAsset,
  type PromptItem,
  type QueueEngineState,
  type QueueTask,
} from '../../types/domain';
import { nowIso } from '../../utils/ids';
import { ChromeLocalStorageAdapter, isChromeStorageAvailable } from './chromeStorage';
import { IndexedDbBinaryStore } from './indexedDb';
import {
  PERSISTENCE_SCHEMA_VERSION,
  type KeyValueStorageAdapter,
  type LocalBinaryStore,
  type PersistedAppState,
} from './types';
import { WebLocalStorageAdapter } from './webStorage';

const STATE_KEY = 'app_state_v1';

export function createInitialPersistedState(seedPrompts: PromptItem[] = []): PersistedAppState {
  return {
    schemaVersion: PERSISTENCE_SCHEMA_VERSION,
    prompts: seedPrompts,
    queueTasks: [],
    queueEngine: {
      status: 'idle',
      activeTaskId: null,
      lastUpdatedAt: nowIso(),
    },
    downloads: [],
    importedAssets: [],
    settings: { ...DEFAULT_APP_SETTINGS },
    nextSceneNumber: 1,
  };
}

export function createDefaultStorageAdapter(): KeyValueStorageAdapter {
  if (isChromeStorageAvailable()) {
    return new ChromeLocalStorageAdapter();
  }
  return new WebLocalStorageAdapter();
}

export class FlowPersistenceRepository {
  public readonly kv: KeyValueStorageAdapter;
  public readonly binary: LocalBinaryStore;
  private writeChain: Promise<unknown> = Promise.resolve();

  constructor(kv?: KeyValueStorageAdapter, binary?: LocalBinaryStore) {
    this.kv = kv ?? createDefaultStorageAdapter();
    this.binary = binary ?? new IndexedDbBinaryStore();
  }

  /**
   * Serializes read-modify-write operations so concurrent transitions never clobber each other.
   */
  private enqueueWrite<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.writeChain.then(operation, operation);
    this.writeChain = next.catch(() => {
      // Keep the write chain alive after a failed write so future writes still execute.
    });
    return next;
  }

  private async readNormalizedState(seedPrompts: PromptItem[] = []): Promise<PersistedAppState> {
    const raw = await this.kv.get<Partial<PersistedAppState>>(STATE_KEY);
    if (!raw) {
      const initial = createInitialPersistedState(seedPrompts);
      await this.kv.set(STATE_KEY, initial);
      return initial;
    }

    return {
      schemaVersion: PERSISTENCE_SCHEMA_VERSION,
      prompts: Array.isArray(raw.prompts) ? raw.prompts : [],
      queueTasks: Array.isArray(raw.queueTasks) ? raw.queueTasks : [],
      queueEngine: raw.queueEngine ?? {
        status: 'idle',
        activeTaskId: null,
        lastUpdatedAt: nowIso(),
      },
      downloads: Array.isArray(raw.downloads) ? raw.downloads : [],
      importedAssets: Array.isArray(raw.importedAssets) ? raw.importedAssets : [],
      settings: {
        ...DEFAULT_APP_SETTINGS,
        ...(raw.settings ?? {}),
      },
      nextSceneNumber:
        typeof raw.nextSceneNumber === 'number' && raw.nextSceneNumber >= 1
          ? Math.floor(raw.nextSceneNumber)
          : 1,
    };
  }

  async loadState(seedPrompts: PromptItem[] = []): Promise<PersistedAppState> {
    return this.enqueueWrite(() => this.readNormalizedState(seedPrompts));
  }

  async saveState(state: PersistedAppState): Promise<void> {
    await this.enqueueWrite(async () => {
      await this.kv.set(STATE_KEY, {
        ...state,
        schemaVersion: PERSISTENCE_SCHEMA_VERSION,
      });
    });
  }

  async mutateState(
    updater: (current: PersistedAppState) => PersistedAppState,
  ): Promise<PersistedAppState> {
    return this.enqueueWrite(async () => {
      const current = await this.readNormalizedState();
      const updated: PersistedAppState = {
        ...updater(current),
        schemaVersion: PERSISTENCE_SCHEMA_VERSION,
      };
      await this.kv.set(STATE_KEY, updated);
      return updated;
    });
  }

  async savePrompts(prompts: PromptItem[]): Promise<void> {
    await this.mutateState((current) => ({ ...current, prompts }));
  }

  async saveImportedAssets(importedAssets: ImportedMediaAsset[]): Promise<void> {
    await this.mutateState((current) => ({ ...current, importedAssets }));
  }

  async saveQueue(
    queueTasks: QueueTask[],
    queueEngine: QueueEngineState,
    nextSceneNumber?: number,
    downloads?: DownloadItem[],
    settings?: AppSettings,
  ): Promise<void> {
    await this.mutateState((current) => ({
      ...current,
      queueTasks,
      queueEngine,
      downloads: downloads ?? current.downloads,
      settings: settings ?? current.settings,
      nextSceneNumber: nextSceneNumber ?? current.nextSceneNumber,
    }));
  }

  async saveDownloads(downloads: DownloadItem[]): Promise<void> {
    await this.mutateState((current) => ({ ...current, downloads }));
  }

  async saveSettings(settings: AppSettings): Promise<void> {
    await this.mutateState((current) => ({ ...current, settings }));
  }

  async clearAll(): Promise<void> {
    await this.enqueueWrite(async () => {
      await this.kv.clear();
      await this.binary.clearAll();
    });
  }
}
