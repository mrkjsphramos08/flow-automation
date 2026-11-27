import type {
  AppSettings,
  DownloadItem,
  ImportedMediaAsset,
  LogEntry,
  PromptItem,
  ProviderCapabilityInfo,
  ProviderConnectionState,
  ProviderId,
  QueueEngineState,
  QueueTask,
} from '../../types/domain';
import { isPlainObject, isValidProviderId } from '../../types/validation';

export const MESSAGE_PROTOCOL_VERSION = 1;

export type MessageSource = 'sidepanel' | 'background' | 'content' | 'preview';

export interface FullAppStatePayload {
  revision: number;
  prompts: PromptItem[];
  queueTasks: QueueTask[];
  queueEngine: QueueEngineState;
  downloads: DownloadItem[];
  importedAssets: ImportedMediaAsset[];
  settings: AppSettings;
  connection: ProviderConnectionState;
  capabilities: ProviderCapabilityInfo[];
  logs: LogEntry[];
  updatedAt: string;
}

export type ExtensionMessageType =
  | 'PING'
  | 'GET_SNAPSHOT'
  | 'GET_FULL_STATE'
  | 'CHECK_PROVIDER_CONNECTION'
  | 'PROMPTS_SAVE'
  | 'IMPORTED_ASSETS_SAVE'
  | 'SETTINGS_UPDATE'
  | 'QUEUE_START'
  | 'QUEUE_PAUSE'
  | 'QUEUE_RESUME'
  | 'QUEUE_STOP'
  | 'QUEUE_ENQUEUE_PROMPTS'
  | 'QUEUE_RETRY_TASK'
  | 'QUEUE_REMOVE_TASK'
  | 'QUEUE_REORDER_TASK'
  | 'QUEUE_CLEAR_COMPLETED'
  | 'CONTENT_INSPECT_FLOW_CONTEXT'
  | 'STATE_BROADCAST'
  | 'DOWNLOAD_OPEN_FILE'
  | 'DOWNLOAD_SHOW_IN_FOLDER'
  | 'DOWNLOAD_LOCAL_ASSET'
  | 'LOGS_CLEAR'
  | 'CLEAR_LOCAL_DATA';

export interface ExtensionMessagePayloads {
  PING: { echo?: string };
  GET_SNAPSHOT: Record<string, never>;
  GET_FULL_STATE: { clientRevision?: number };
  CHECK_PROVIDER_CONNECTION: { providerId: ProviderId };
  PROMPTS_SAVE: { prompts: PromptItem[] };
  IMPORTED_ASSETS_SAVE: { importedAssets: ImportedMediaAsset[] };
  SETTINGS_UPDATE: { partial: Partial<AppSettings> };
  QUEUE_START: Record<string, never>;
  QUEUE_PAUSE: Record<string, never>;
  QUEUE_RESUME: Record<string, never>;
  QUEUE_STOP: Record<string, never>;
  QUEUE_ENQUEUE_PROMPTS: { promptIds: string[] };
  QUEUE_RETRY_TASK: { taskId: string };
  QUEUE_REMOVE_TASK: { taskId: string };
  QUEUE_REORDER_TASK: {
    taskId: string;
    direction?: 'up' | 'down';
    targetIndex?: number;
  };
  QUEUE_CLEAR_COMPLETED: Record<string, never>;
  CONTENT_INSPECT_FLOW_CONTEXT: Record<string, never>;
  STATE_BROADCAST: FullAppStatePayload;
  DOWNLOAD_OPEN_FILE: { downloadId: string };
  DOWNLOAD_SHOW_IN_FOLDER: { downloadId: string };
  DOWNLOAD_LOCAL_ASSET: { assetId: string; dataUrl?: string };
  LOGS_CLEAR: Record<string, never>;
  CLEAR_LOCAL_DATA: Record<string, never>;
}

export interface ExtensionMessage<T extends ExtensionMessageType = ExtensionMessageType> {
  version: number;
  id: string;
  type: T;
  source: MessageSource;
  timestamp: string;
  payload: ExtensionMessagePayloads[T];
}

export type AnyExtensionMessage = {
  [K in ExtensionMessageType]: ExtensionMessage<K>;
}[ExtensionMessageType];

export interface ExtensionMessageResponse<TData = unknown> {
  ok: boolean;
  commandId?: string;
  revision?: number;
  deduplicated?: boolean;
  data?: TData;
  error?: string;
}

const VALID_TYPES = new Set<string>([
  'PING',
  'GET_SNAPSHOT',
  'GET_FULL_STATE',
  'CHECK_PROVIDER_CONNECTION',
  'PROMPTS_SAVE',
  'IMPORTED_ASSETS_SAVE',
  'SETTINGS_UPDATE',
  'QUEUE_START',
  'QUEUE_PAUSE',
  'QUEUE_RESUME',
  'QUEUE_STOP',
  'QUEUE_ENQUEUE_PROMPTS',
  'QUEUE_RETRY_TASK',
  'QUEUE_REMOVE_TASK',
  'QUEUE_REORDER_TASK',
  'QUEUE_CLEAR_COMPLETED',
  'CONTENT_INSPECT_FLOW_CONTEXT',
  'STATE_BROADCAST',
  'DOWNLOAD_OPEN_FILE',
  'DOWNLOAD_SHOW_IN_FOLDER',
  'DOWNLOAD_LOCAL_ASSET',
  'LOGS_CLEAR',
  'CLEAR_LOCAL_DATA',
]);

const VALID_SOURCES = new Set<string>(['sidepanel', 'background', 'content', 'preview']);

/**
 * Strictly validates all messages crossing Chrome Extension component boundaries
 * (side panel <-> background service worker <-> content script).
 */
export function validateExtensionMessage(
  raw: unknown,
): { valid: true; message: AnyExtensionMessage } | { valid: false; reason: string } {
  if (!isPlainObject(raw)) {
    return { valid: false, reason: 'Message must be a plain object.' };
  }

  if (raw.version !== MESSAGE_PROTOCOL_VERSION) {
    return { valid: false, reason: `Unsupported protocol version: ${String(raw.version)}.` };
  }

  if (typeof raw.id !== 'string' || raw.id.trim().length === 0 || raw.id.length > 100) {
    return { valid: false, reason: 'Message id must be a non-empty string.' };
  }

  if (typeof raw.type !== 'string' || !VALID_TYPES.has(raw.type)) {
    return { valid: false, reason: `Unknown message type: ${String(raw.type)}.` };
  }

  if (typeof raw.source !== 'string' || !VALID_SOURCES.has(raw.source)) {
    return { valid: false, reason: `Invalid message source: ${String(raw.source)}.` };
  }

  if (typeof raw.timestamp !== 'string' || Number.isNaN(Date.parse(raw.timestamp))) {
    return { valid: false, reason: 'Message timestamp must be a valid ISO string.' };
  }

  if (!isPlainObject(raw.payload)) {
    return { valid: false, reason: 'Message payload must be an object.' };
  }

  const type = raw.type as ExtensionMessageType;
  const payload = raw.payload;

  switch (type) {
    case 'CHECK_PROVIDER_CONNECTION':
      if (!isValidProviderId(payload.providerId)) {
        return { valid: false, reason: 'CHECK_PROVIDER_CONNECTION requires a valid providerId.' };
      }
      break;
    case 'PROMPTS_SAVE':
      if (!Array.isArray(payload.prompts)) {
        return { valid: false, reason: 'PROMPTS_SAVE requires a prompts array.' };
      }
      break;
    case 'IMPORTED_ASSETS_SAVE':
      if (!Array.isArray(payload.importedAssets)) {
        return { valid: false, reason: 'IMPORTED_ASSETS_SAVE requires an importedAssets array.' };
      }
      break;
    case 'SETTINGS_UPDATE':
      if (!isPlainObject(payload.partial)) {
        return { valid: false, reason: 'SETTINGS_UPDATE requires a partial settings object.' };
      }
      break;
    case 'QUEUE_ENQUEUE_PROMPTS':
      if (
        !Array.isArray(payload.promptIds) ||
        payload.promptIds.length === 0 ||
        !payload.promptIds.every((id) => typeof id === 'string' && id.trim().length > 0)
      ) {
        return {
          valid: false,
          reason: 'QUEUE_ENQUEUE_PROMPTS requires a non-empty string[] promptIds.',
        };
      }
      break;
    case 'QUEUE_RETRY_TASK':
    case 'QUEUE_REMOVE_TASK':
      if (typeof payload.taskId !== 'string' || payload.taskId.trim().length === 0) {
        return { valid: false, reason: `${type} requires a non-empty taskId.` };
      }
      break;
    case 'QUEUE_REORDER_TASK': {
      if (typeof payload.taskId !== 'string' || payload.taskId.trim().length === 0) {
        return { valid: false, reason: 'QUEUE_REORDER_TASK requires a non-empty taskId.' };
      }
      const hasValidDirection = payload.direction === 'up' || payload.direction === 'down';
      const hasTargetIndex = payload.targetIndex !== undefined;
      const hasValidTargetIndex =
        typeof payload.targetIndex === 'number' &&
        Number.isInteger(payload.targetIndex) &&
        payload.targetIndex >= 0;

      if (hasTargetIndex && !hasValidTargetIndex) {
        return {
          valid: false,
          reason: 'QUEUE_REORDER_TASK targetIndex must be a non-negative integer.',
        };
      }
      if (!hasValidDirection && !hasValidTargetIndex) {
        return {
          valid: false,
          reason:
            'QUEUE_REORDER_TASK requires either direction ("up" | "down") or non-negative targetIndex.',
        };
      }
      break;
    }
    case 'DOWNLOAD_OPEN_FILE':
    case 'DOWNLOAD_SHOW_IN_FOLDER':
      if (typeof payload.downloadId !== 'string' || payload.downloadId.trim().length === 0) {
        return { valid: false, reason: `${type} requires a non-empty downloadId.` };
      }
      break;
    case 'DOWNLOAD_LOCAL_ASSET':
      if (typeof payload.assetId !== 'string' || payload.assetId.trim().length === 0) {
        return { valid: false, reason: 'DOWNLOAD_LOCAL_ASSET requires a non-empty assetId.' };
      }
      if (payload.dataUrl !== undefined && typeof payload.dataUrl !== 'string') {
        return {
          valid: false,
          reason: 'DOWNLOAD_LOCAL_ASSET dataUrl must be a string when provided.',
        };
      }
      break;
    case 'STATE_BROADCAST':
      if (
        typeof payload.revision !== 'number' ||
        !Number.isInteger(payload.revision) ||
        payload.revision < 0
      ) {
        return {
          valid: false,
          reason: 'STATE_BROADCAST requires a non-negative integer revision.',
        };
      }
      break;
    default:
      break;
  }

  return { valid: true, message: raw as unknown as AnyExtensionMessage };
}
