import type {
  AspectRatio,
  ClassifiedError,
  GeneratedMediaOutput,
  GenerationMode,
  ProjectContextInfo,
  ProviderCapabilityInfo,
  ProviderConnectionState,
  ProviderExecutionOptions,
  ProviderId,
  QueueTask,
  ReferenceAsset,
} from '../../types/domain';

export interface ProviderGenerationRequest {
  taskId: string;
  promptTitle: string;
  promptContent: string;
  mode: GenerationMode;
  aspectRatio?: AspectRatio;
  referenceAsset?: ReferenceAsset;
  providerOptions: ProviderExecutionOptions;
}

export interface ProviderValidationResult {
  valid: boolean;
  errors: string[];
}

export interface ProviderSubmissionResult {
  externalJobId: string;
  acceptedAt: string;
  initialProgressPercent: number;
  note?: string;
}

export type ProviderJobPhase = 'queued' | 'generating' | 'completed' | 'failed';

export interface ProviderStatusResult {
  externalJobId: string;
  phase: ProviderJobPhase;
  progressPercent: number;
  statusMessage: string;
  outputs?: GeneratedMediaOutput[];
  error?: ClassifiedError;
}

export interface ProviderReconcileResult {
  outcome: 'found_running' | 'found_completed' | 'not_submitted' | 'uncertain_manual_check';
  externalJobId?: string;
  progressPercent?: number;
  outputs?: GeneratedMediaOutput[];
  message: string;
}

export interface PreparedDownloadSource {
  url: string;
  mimeType: string;
  mediaType: 'image' | 'video';
  simulated: boolean;
}

/**
 * Provider-agnostic adapter contract separating external AI generation provider details
 * from the persistent queue engine, download manager, and UI.
 */
export interface GenerationProviderAdapter {
  readonly id: ProviderId;
  readonly name: string;
  readonly description: string;
  readonly homepageUrl: string;
  readonly isSimulated: boolean;

  detectConnection(): Promise<ProviderConnectionState>;
  getCapabilities(): ProviderCapabilityInfo[];
  isModeVerified(mode: GenerationMode): boolean;
  detectProjectContext(): Promise<ProjectContextInfo | undefined>;
  validateRequest(request: ProviderGenerationRequest): ProviderValidationResult;
  submitGeneration(request: ProviderGenerationRequest): Promise<ProviderSubmissionResult>;
  pollGenerationStatus(externalJobId: string): Promise<ProviderStatusResult>;
  discoverOutputs(externalJobId: string): Promise<GeneratedMediaOutput[]>;
  prepareDownloadSource(output: GeneratedMediaOutput): Promise<PreparedDownloadSource>;
  reconcileSubmission(task: QueueTask): Promise<ProviderReconcileResult>;
  classifyError(error: unknown): ClassifiedError;
}
