import type {
  AppSettings,
  DownloadItem,
  ImportedMediaAsset,
  LogEntry,
  PromptItem,
  QueueEngineState,
  QueueTask,
} from '../../types/domain';

export const PERSISTENCE_SCHEMA_VERSION = 2;

export interface PersistedAppState {
  schemaVersion: number;
  prompts: PromptItem[];
  queueTasks: QueueTask[];
  queueEngine: QueueEngineState;
  downloads: DownloadItem[];
  importedAssets: ImportedMediaAsset[];
  settings: AppSettings;
  nextSceneNumber: number;
}

export interface KeyValueStorageAdapter {
  readonly name: string;
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  remove(key: string): Promise<void>;
  clear(): Promise<void>;
}

export interface IndexedAssetRecord {
  key: string;
  name: string;
  mimeType: string;
  dataUrl: string;
  sizeBytes: number;
  createdAt: string;
}

export interface LocalBinaryStore {
  saveAsset(record: IndexedAssetRecord): Promise<void>;
  getAsset(key: string): Promise<IndexedAssetRecord | undefined>;
  deleteAsset(key: string): Promise<void>;
  saveLogs(logs: LogEntry[]): Promise<void>;
  getLogs(): Promise<LogEntry[]>;
  clearAll(): Promise<void>;
}
