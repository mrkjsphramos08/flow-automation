import type { LogEntry, LogLevel } from '../../types/domain';
import { createId, nowIso } from '../../utils/ids';
import type { LocalBinaryStore } from '../storage/types';

export type LogSubscriber = (entries: LogEntry[]) => void;

/**
 * Local-only structured diagnostics logger.
 * Never transmits telemetry or external analytics.
 */
export class DiagnosticsLogger {
  private entries: LogEntry[] = [];
  private enabled = true;
  private retentionLimit = 250;
  private readonly subscribers = new Set<LogSubscriber>();
  private readonly binaryStore?: LocalBinaryStore;

  constructor(binaryStore?: LocalBinaryStore) {
    this.binaryStore = binaryStore;
  }

  configure(options: { enabled: boolean; retentionLimit: number }): void {
    this.enabled = options.enabled;
    this.retentionLimit = Math.max(25, Math.min(1000, options.retentionLimit));
    if (this.entries.length > this.retentionLimit) {
      this.entries = this.entries.slice(-this.retentionLimit);
      this.notify();
    }
  }

  async hydrate(): Promise<LogEntry[]> {
    if (!this.binaryStore) {
      return this.getEntries();
    }
    const stored = await this.binaryStore.getLogs();
    if (stored.length > 0) {
      this.entries = stored.slice(-this.retentionLimit);
      this.notify();
    }
    return this.getEntries();
  }

  log(
    level: LogLevel,
    scope: string,
    message: string,
    context?: Record<string, string | number | boolean | null>,
  ): LogEntry | null {
    if (!this.enabled && level !== 'error') {
      return null;
    }

    const entry: LogEntry = {
      id: createId('log'),
      timestamp: nowIso(),
      level,
      scope,
      message,
      context,
    };

    this.entries.push(entry);
    if (this.entries.length > this.retentionLimit) {
      this.entries = this.entries.slice(-this.retentionLimit);
    }

    this.notify();
    void this.binaryStore?.saveLogs(this.entries);
    return entry;
  }

  info(
    scope: string,
    message: string,
    context?: Record<string, string | number | boolean | null>,
  ): void {
    this.log('info', scope, message, context);
  }

  warn(
    scope: string,
    message: string,
    context?: Record<string, string | number | boolean | null>,
  ): void {
    this.log('warn', scope, message, context);
  }

  error(
    scope: string,
    message: string,
    context?: Record<string, string | number | boolean | null>,
  ): void {
    this.log('error', scope, message, context);
  }

  debug(
    scope: string,
    message: string,
    context?: Record<string, string | number | boolean | null>,
  ): void {
    this.log('debug', scope, message, context);
  }

  getEntries(): LogEntry[] {
    return [...this.entries];
  }

  async clear(): Promise<void> {
    this.entries = [];
    this.notify();
    await this.binaryStore?.saveLogs([]);
  }

  subscribe(listener: LogSubscriber): () => void {
    this.subscribers.add(listener);
    return () => this.subscribers.delete(listener);
  }

  private notify(): void {
    const snapshot = this.getEntries();
    this.subscribers.forEach((listener) => listener(snapshot));
  }
}
