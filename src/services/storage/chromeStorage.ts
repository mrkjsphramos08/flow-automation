import type { KeyValueStorageAdapter } from './types';

export function isChromeStorageAvailable(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    typeof chrome.storage !== 'undefined' &&
    typeof chrome.storage.local !== 'undefined'
  );
}

export class ChromeLocalStorageAdapter implements KeyValueStorageAdapter {
  public readonly name = 'chrome.storage.local';

  async get<T>(key: string): Promise<T | undefined> {
    if (!isChromeStorageAvailable()) {
      throw new Error('chrome.storage.local is not available in this runtime environment.');
    }
    const result = await chrome.storage.local.get(key);
    return result[key] as T | undefined;
  }

  async set<T>(key: string, value: T): Promise<void> {
    if (!isChromeStorageAvailable()) {
      throw new Error('chrome.storage.local is not available in this runtime environment.');
    }
    await chrome.storage.local.set({ [key]: value });
  }

  async remove(key: string): Promise<void> {
    if (!isChromeStorageAvailable()) {
      throw new Error('chrome.storage.local is not available in this runtime environment.');
    }
    await chrome.storage.local.remove(key);
  }

  async clear(): Promise<void> {
    if (!isChromeStorageAvailable()) {
      throw new Error('chrome.storage.local is not available in this runtime environment.');
    }
    await chrome.storage.local.clear();
  }
}
