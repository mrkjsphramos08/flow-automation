export type GenerationMode = 'text-to-image' | 'text-to-video' | 'image-to-video';

export type AspectRatio = '16:9' | '9:16' | '1:1' | '4:3' | '3:4';

export type ProviderId = 'mock' | 'google-flow';

export type RuntimeEnvironment = 'chrome-extension' | 'development-preview';

export interface ReferenceAsset {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  /** Key in local IndexedDB when persisted binary/data URL is stored separately. */
  storageKey?: string;
}

export interface PromptItem {
  id: string;
  title: string;
  content: string;
  mode: GenerationMode;
  aspectRatio?: AspectRatio;
  referenceAsset?: ReferenceAsset;
  createdAt: string;
  updatedAt: string;
}

export type QueueTaskStatus =
  | 'pending'
  | 'preparing'
  | 'submitting'
  | 'generating'
  | 'downloading'
  | 'completed'
  | 'failed'
  | 'paused'
  | 'cancelled'
  | 'requires_attention';

export type ErrorCategory =
  | 'transient'
  | 'authentication'
  | 'quota'
  | 'safety'
  | 'disconnected'
  | 'validation'
  | 'unverified_provider'
  | 'unknown';

export interface ClassifiedError {
  category: ErrorCategory;
  code: string;
  message: string;
  recoverable: boolean;
  requiresUserIntervention: boolean;
  details?: string;
  occurredAt: string;
}

export interface TaskExecutionEvent {
  timestamp: string;
  status: QueueTaskStatus;
  message: string;
  detail?: string;
}

export interface GeneratedMediaOutput {
  id: string;
  mediaType: 'image' | 'video';
  mimeType: string;
  url: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
  simulated: boolean;
}

/**
 * Provider-specific configuration kept strictly decoupled from the shared PromptItem model.
 */
export interface ProviderExecutionOptions {
  providerId: ProviderId;
  seed?: number;
  qualityTier?: 'standard' | 'high';
  custom?: Record<string, string | number | boolean>;
}

export type MediaOrigin = 'imported' | 'simulated' | 'generated';

export type BackgroundConnectionStatus = 'connected' | 'connecting' | 'disconnected';

export interface ImportedMediaAsset {
  id: string;
  name: string;
  originalFilename: string;
  mediaType: 'image' | 'video';
  mimeType: string;
  sizeBytes: number;
  storageKey: string;
  origin: 'imported';
  promptId?: string;
  promptTitle?: string;
  sceneNumber?: number;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface QueueTask {
  id: string;
  promptId: string;
  promptTitle: string;
  promptContent: string;
  mode: GenerationMode;
  aspectRatio?: AspectRatio;
  referenceAsset?: ReferenceAsset;
  providerId: ProviderId;
  providerOptions: ProviderExecutionOptions;
  status: QueueTaskStatus;
  attemptCount: number;
  maxRetries: number;
  externalJobId?: string;
  /** Set to true if submission started and worker restarted before confirmation. */
  submissionUncertain: boolean;
  /**
   * True when the user stopped a task locally while an external provider job existed,
   * and external cancellation could not be confirmed by the provider.
   */
  externalCancellationUnconfirmed?: boolean;
  progressPercent: number;
  outputs: GeneratedMediaOutput[];
  error?: ClassifiedError;
  events: TaskExecutionEvent[];
  sceneNumber: number;
  projectName: string;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  completedAt?: string;
}

export type QueueEngineStatus = 'idle' | 'running' | 'paused' | 'stopping';

export interface QueueEngineState {
  status: QueueEngineStatus;
  activeTaskId: string | null;
  lastUpdatedAt: string;
  lastPersistenceError?: string;
}

export type DownloadStatus =
  'queued' | 'in_progress' | 'completed' | 'failed' | 'cancelled' | 'simulated';

export interface DownloadItem {
  id: string;
  taskId: string;
  promptTitle: string;
  providerId: ProviderId;
  mediaType: 'image' | 'video';
  mimeType: string;
  filename: string;
  relativePath: string;
  sourceUrl?: string;
  chromeDownloadId?: number;
  status: DownloadStatus;
  bytesReceived?: number;
  totalBytes?: number;
  error?: string;
  simulated: boolean;
  /** Explicit provenance distinguishing manually imported, simulated, and real generated media. */
  origin?: MediaOrigin;
  importedAssetId?: string;
  createdAt: string;
  completedAt?: string;
}

export type ConnectionHealth =
  'connected' | 'disconnected' | 'degraded' | 'auth_required' | 'unverified' | 'checking';

export interface ProjectContextInfo {
  projectId?: string;
  projectName?: string;
  pageUrl?: string;
  detectedAt: string;
  verified: boolean;
}

export interface ProviderCapabilityInfo {
  mode: GenerationMode;
  supported: boolean;
  verified: boolean;
  note: string;
}

export interface ProviderConnectionState {
  providerId: ProviderId;
  providerName: string;
  health: ConnectionHealth;
  connected: boolean;
  authenticated: boolean;
  activeTabId?: number;
  activeUrl?: string;
  projectContext?: ProjectContextInfo;
  lastCheckedAt: string;
  message: string;
  pendingBrowserValidation: boolean;
  simulated: boolean;
}

export interface AppSettings {
  activeProviderId: ProviderId;
  defaultMode: GenerationMode;
  defaultAspectRatio: AspectRatio;
  projectName: string;
  downloadRootFolder: string;
  filenameTemplate: string;
  autoDownload: boolean;
  maxRetries: number;
  retryDelayMs: number;
  diagnosticsEnabled: boolean;
  logRetentionLimit: number;
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  id: string;
  timestamp: string;
  level: LogLevel;
  scope: string;
  message: string;
  context?: Record<string, string | number | boolean | null>;
}

export type WorkspaceSection = 'prompts' | 'queue' | 'downloads' | 'settings';

export const GENERATION_MODES: readonly GenerationMode[] = [
  'text-to-image',
  'text-to-video',
  'image-to-video',
] as const;

export const ASPECT_RATIOS: readonly AspectRatio[] = ['16:9', '9:16', '1:1', '4:3', '3:4'] as const;

export const DEFAULT_APP_SETTINGS: AppSettings = {
  activeProviderId: 'mock',
  defaultMode: 'text-to-video',
  defaultAspectRatio: '16:9',
  projectName: 'My Project',
  downloadRootFolder: 'Flow Automation',
  filenameTemplate: 'scene_{scene}',
  autoDownload: true,
  maxRetries: 2,
  retryDelayMs: 1200,
  diagnosticsEnabled: true,
  logRetentionLimit: 250,
};

export const MODE_LABELS: Record<GenerationMode, string> = {
  'text-to-image': 'Text to Image',
  'text-to-video': 'Text to Video',
  'image-to-video': 'Image to Video',
};

export const STATUS_LABELS: Record<QueueTaskStatus, string> = {
  pending: 'Pending',
  preparing: 'Preparing',
  submitting: 'Submitting',
  generating: 'Generating',
  downloading: 'Downloading',
  completed: 'Completed',
  failed: 'Failed',
  paused: 'Paused',
  cancelled: 'Cancelled',
  requires_attention: 'Requires Attention',
};
