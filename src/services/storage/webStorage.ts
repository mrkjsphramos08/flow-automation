import type { KeyValueStorageAdapter } from './types';

const KEY_PREFIX = 'flow_automation:';

export class WebLocalStorageAdapter implements KeyValueStorageAdapter {
  public readonly name = 'window.localStorage';

  async get<T>(key: string): Promise<T | undefined> {
    if (typeof window === 'undefined' || !window.localStorage) {
      return undefined;
    }
    const raw = window.localStorage.getItem(`${KEY_PREFIX}${key}`);
    if (raw === null) {
      return undefined;
    }
    try {
      return JSON.parse(raw) as T;
    } catch {
      return undefined;
    }
  }

  async set<T>(key: string, value: T): Promise<void> {
    if (typeof window === 'undefined' || !window.localStorage) {
      return;
    }
    window.localStorage.setItem(`${KEY_PREFIX}${key}`, JSON.stringify(value));
  }

  async remove(key: string): Promise<void> {
    if (typeof window === 'undefined' || !window.localStorage) {
      return;
    }
    window.localStorage.removeItem(`${KEY_PREFIX}${key}`);
  }

  async clear(): Promise<void> {
    if (typeof window === 'undefined' || !window.localStorage) {
      return;
    }
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(KEY_PREFIX)) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => window.localStorage.removeItem(k));
  }
}

export class InMemoryStorageAdapter implements KeyValueStorageAdapter {
  public readonly name = 'memory';
  private readonly store = new Map<string, string>();

  async get<T>(key: string): Promise<T | undefined> {
    const raw = this.store.get(key);
    if (raw === undefined) {
      return undefined;
    }
    return JSON.parse(raw) as T;
  }

  async set<T>(key: string, value: T): Promise<void> {
    this.store.set(key, JSON.stringify(value));
  }

  async remove(key: string): Promise<void> {
    this.store.delete(key);
  }

  async clear(): Promise<void> {
    this.store.clear();
  }
}
