import type { LogEntry } from '../../types/domain';
import type { IndexedAssetRecord, LocalBinaryStore } from './types';

const DB_NAME = 'flow_automation_local_db';
const DB_VERSION = 1;
const STORE_ASSETS = 'reference_assets';
const STORE_LOGS = 'diagnostic_logs';

function isIndexedDbSupported(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_ASSETS)) {
        db.createObjectStore(STORE_ASSETS, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_LOGS)) {
        db.createObjectStore(STORE_LOGS, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB.'));
  });
}

/**
 * Local IndexedDB store for larger reference image assets and structured diagnostic logs,
 * keeping `chrome.storage.local` lightweight and fast for queue transitions.
 */
export class IndexedDbBinaryStore implements LocalBinaryStore {
  private memoryAssets = new Map<string, IndexedAssetRecord>();
  private memoryLogs: LogEntry[] = [];

  async saveAsset(record: IndexedAssetRecord): Promise<void> {
    this.memoryAssets.set(record.key, record);
    if (!isIndexedDbSupported()) {
      return;
    }
    try {
      const db = await openDatabase();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_ASSETS, 'readwrite');
        tx.objectStore(STORE_ASSETS).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch {
      // Fallback already persisted in memoryAssets
    }
  }

  async getAsset(key: string): Promise<IndexedAssetRecord | undefined> {
    if (!isIndexedDbSupported()) {
      return this.memoryAssets.get(key);
    }
    try {
      const db = await openDatabase();
      const record = await new Promise<IndexedAssetRecord | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE_ASSETS, 'readonly');
        const req = tx.objectStore(STORE_ASSETS).get(key);
        req.onsuccess = () => resolve(req.result as IndexedAssetRecord | undefined);
        req.onerror = () => reject(req.error);
      });
      db.close();
      return record ?? this.memoryAssets.get(key);
    } catch {
      return this.memoryAssets.get(key);
    }
  }

  async deleteAsset(key: string): Promise<void> {
    this.memoryAssets.delete(key);
    if (!isIndexedDbSupported()) {
      return;
    }
    try {
      const db = await openDatabase();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_ASSETS, 'readwrite');
        tx.objectStore(STORE_ASSETS).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch {
      // Ignore cleanup errors
    }
  }

  async saveLogs(logs: LogEntry[]): Promise<void> {
    this.memoryLogs = [...logs];
    if (!isIndexedDbSupported()) {
      return;
    }
    try {
      const db = await openDatabase();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_LOGS, 'readwrite');
        const store = tx.objectStore(STORE_LOGS);
        store.clear();
        for (const entry of logs) {
          store.put(entry);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch {
      // Keep memory copy
    }
  }

  async getLogs(): Promise<LogEntry[]> {
    if (!isIndexedDbSupported()) {
      return [...this.memoryLogs];
    }
    try {
      const db = await openDatabase();
      const records = await new Promise<LogEntry[]>((resolve, reject) => {
        const tx = db.transaction(STORE_LOGS, 'readonly');
        const req = tx.objectStore(STORE_LOGS).getAll();
        req.onsuccess = () => resolve((req.result as LogEntry[]) ?? []);
        req.onerror = () => reject(req.error);
      });
      db.close();
      return records.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    } catch {
      return [...this.memoryLogs];
    }
  }

  async clearAll(): Promise<void> {
    this.memoryAssets.clear();
    this.memoryLogs = [];
    if (!isIndexedDbSupported()) {
      return;
    }
    try {
      const db = await openDatabase();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction([STORE_ASSETS, STORE_LOGS], 'readwrite');
        tx.objectStore(STORE_ASSETS).clear();
        tx.objectStore(STORE_LOGS).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch {
      // Ignore clear errors
    }
  }
}
