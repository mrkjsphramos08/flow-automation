import { createId, nowIso } from '../../utils/ids';
import {
  MESSAGE_PROTOCOL_VERSION,
  validateExtensionMessage,
  type AnyExtensionMessage,
  type ExtensionMessage,
  type ExtensionMessagePayloads,
  type ExtensionMessageResponse,
  type ExtensionMessageType,
  type MessageSource,
} from './protocol';

export type MessageHandler = (
  message: AnyExtensionMessage,
) => Promise<ExtensionMessageResponse> | ExtensionMessageResponse;

export interface MessageTraceEntry {
  id: string;
  direction: 'outbound' | 'inbound';
  type: ExtensionMessageType;
  source: MessageSource;
  timestamp: string;
  summary: string;
}

export function isChromeRuntimeMessagingAvailable(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    typeof chrome.runtime !== 'undefined' &&
    typeof chrome.runtime.sendMessage === 'function'
  );
}

export function createExtensionMessage<T extends ExtensionMessageType>(
  type: T,
  source: MessageSource,
  payload: ExtensionMessagePayloads[T],
  explicitId?: string,
): ExtensionMessage<T> {
  return {
    version: MESSAGE_PROTOCOL_VERSION,
    id: explicitId ?? createId('msg'),
    type,
    source,
    timestamp: nowIso(),
    payload,
  };
}

/**
 * Unified validated message bus supporting both Chrome Extension runtime messaging
 * and local in-process Development Preview dispatch.
 */
export class ExtensionMessageBus {
  private readonly listeners = new Set<MessageHandler>();
  private readonly traceListeners = new Set<(entry: MessageTraceEntry) => void>();
  private readonly traces: MessageTraceEntry[] = [];
  private readonly maxTraces = 80;

  recordTrace(entry: MessageTraceEntry): void {
    this.traces.push(entry);
    if (this.traces.length > this.maxTraces) {
      this.traces.shift();
    }
    this.traceListeners.forEach((listener) => listener(entry));
  }

  getTraces(): MessageTraceEntry[] {
    return [...this.traces];
  }

  onTrace(listener: (entry: MessageTraceEntry) => void): () => void {
    this.traceListeners.add(listener);
    return () => this.traceListeners.delete(listener);
  }

  subscribe(handler: MessageHandler): () => void {
    this.listeners.add(handler);
    return () => this.listeners.delete(handler);
  }

  async send<T extends ExtensionMessageType, TData = unknown>(
    type: T,
    source: MessageSource,
    payload: ExtensionMessagePayloads[T],
    options?: { commandId?: string },
  ): Promise<ExtensionMessageResponse<TData>> {
    const message = createExtensionMessage(type, source, payload, options?.commandId);
    const validation = validateExtensionMessage(message);
    if (!validation.valid) {
      return { ok: false, commandId: message.id, error: validation.reason };
    }

    this.recordTrace({
      id: message.id,
      direction: 'outbound',
      type: message.type,
      source: message.source,
      timestamp: message.timestamp,
      summary: `${message.source} -> ${message.type}`,
    });

    if (isChromeRuntimeMessagingAvailable() && source !== 'preview') {
      try {
        const response = (await chrome.runtime.sendMessage(message)) as
          ExtensionMessageResponse<TData> | undefined;
        if (!response || typeof response.ok !== 'boolean') {
          return {
            ok: false,
            commandId: message.id,
            error: 'No valid acknowledgement received from background service worker.',
          };
        }
        return response;
      } catch (err) {
        return {
          ok: false,
          commandId: message.id,
          error:
            err instanceof Error
              ? err.message
              : 'Failed to communicate with background service worker.',
        };
      }
    }

    let lastResponse: ExtensionMessageResponse<TData> = {
      ok: true,
      commandId: message.id,
    };
    for (const listener of this.listeners) {
      const res = (await listener(validation.message)) as ExtensionMessageResponse<TData>;
      if (res) {
        lastResponse = res;
      }
    }
    return lastResponse;
  }

  async receiveRaw(raw: unknown): Promise<ExtensionMessageResponse> {
    const validation = validateExtensionMessage(raw);
    if (!validation.valid) {
      return { ok: false, error: `Rejected invalid message: ${validation.reason}` };
    }

    const { message } = validation;
    this.recordTrace({
      id: message.id,
      direction: 'inbound',
      type: message.type,
      source: message.source,
      timestamp: message.timestamp,
      summary: `${message.type} <- ${message.source}`,
    });

    let lastResponse: ExtensionMessageResponse = { ok: true };
    for (const listener of this.listeners) {
      lastResponse = await listener(message);
    }
    return lastResponse;
  }
}
