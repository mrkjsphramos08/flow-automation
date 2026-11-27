import type {
  ClassifiedError,
  GeneratedMediaOutput,
  GenerationMode,
  ProjectContextInfo,
  ProviderCapabilityInfo,
  ProviderConnectionState,
  QueueTask,
} from '../../types/domain';
import { nowIso } from '../../utils/ids';
import { createExtensionMessage } from '../../services/messaging/bus';
import type {
  GenerationProviderAdapter,
  PreparedDownloadSource,
  ProviderGenerationRequest,
  ProviderReconcileResult,
  ProviderStatusResult,
  ProviderSubmissionResult,
  ProviderValidationResult,
} from '../base/types';
import { GOOGLE_FLOW_CAPABILITIES, GOOGLE_FLOW_URL, GOOGLE_FLOW_URL_PATTERN } from './capabilities';

export interface FlowContentInspectionPayload {
  url: string;
  title: string;
  isGoogleFlowRoute: boolean;
  appearsSignedOut: boolean;
  detectedProjectSlug?: string;
}

export interface GoogleFlowBridge {
  queryFlowTabs(): Promise<Array<{ id?: number; url?: string; title?: string }>>;
  inspectTabContent(tabId: number): Promise<FlowContentInspectionPayload | undefined>;
}

class ChromeGoogleFlowBridge implements GoogleFlowBridge {
  async queryFlowTabs(): Promise<Array<{ id?: number; url?: string; title?: string }>> {
    if (typeof chrome === 'undefined' || !chrome.tabs?.query) {
      return [];
    }
    const tabs = await chrome.tabs.query({ url: GOOGLE_FLOW_URL_PATTERN });
    return tabs.map((t) => ({ id: t.id, url: t.url, title: t.title }));
  }

  async inspectTabContent(tabId: number): Promise<FlowContentInspectionPayload | undefined> {
    if (typeof chrome === 'undefined' || !chrome.tabs?.sendMessage) {
      return undefined;
    }
    try {
      const msg = createExtensionMessage('CONTENT_INSPECT_FLOW_CONTEXT', 'background', {});
      const response = (await chrome.tabs.sendMessage(tabId, msg)) as
        { ok: boolean; data?: FlowContentInspectionPayload } | undefined;
      return response?.ok ? response.data : undefined;
    } catch {
      return undefined;
    }
  }
}

export class ProviderPendingValidationError extends Error {
  public readonly code = 'GOOGLE_FLOW_PENDING_BROWSER_VALIDATION';

  constructor(operation: string) {
    super(
      `Google Flow "${operation}" is pending live browser validation. No unverified DOM selectors or undocumented APIs are executed in Phase 1.`,
    );
    this.name = 'ProviderPendingValidationError';
  }
}

/**
 * Structurally complete Google Flow provider adapter for Phase 1.
 *
 * Verified foundation:
 * - Tab discovery via permitted host_permissions (`https://labs.google/fx/tools/flow*`)
 * - Content script presence handshake and basic URL/title inspection
 * - Request validation and conservative error classification
 *
 * Explicitly pending browser validation:
 * - Live DOM submission, job polling, output discovery, and media URL resolution.
 */
export class GoogleFlowProviderAdapter implements GenerationProviderAdapter {
  public readonly id = 'google-flow' as const;
  public readonly name = 'Google Flow';
  public readonly description =
    'Official Google Flow workspace integration (labs.google/fx/tools/flow). Live automation hooks pending browser validation.';
  public readonly homepageUrl = GOOGLE_FLOW_URL;
  public readonly isSimulated = false;

  private readonly bridge: GoogleFlowBridge;

  constructor(bridge?: GoogleFlowBridge) {
    this.bridge = bridge ?? new ChromeGoogleFlowBridge();
  }

  getCapabilities(): ProviderCapabilityInfo[] {
    return GOOGLE_FLOW_CAPABILITIES.map((cap) => ({ ...cap }));
  }

  isModeVerified(mode: GenerationMode): boolean {
    const cap = GOOGLE_FLOW_CAPABILITIES.find((c) => c.mode === mode);
    return Boolean(cap?.supported && cap?.verified);
  }

  async detectConnection(): Promise<ProviderConnectionState> {
    const checkedAt = nowIso();
    const isChromeEnv = typeof chrome !== 'undefined' && typeof chrome.tabs?.query === 'function';

    if (!isChromeEnv) {
      return {
        providerId: this.id,
        providerName: this.name,
        health: 'unverified',
        connected: false,
        authenticated: false,
        lastCheckedAt: checkedAt,
        message:
          'Chrome Extension APIs unavailable in Development Preview. Load unpacked extension in Chrome to inspect a live Google Flow tab.',
        pendingBrowserValidation: true,
        simulated: false,
      };
    }

    try {
      const tabs = await this.bridge.queryFlowTabs();
      const activeTab = tabs[0];

      if (!activeTab || activeTab.id === undefined) {
        return {
          providerId: this.id,
          providerName: this.name,
          health: 'disconnected',
          connected: false,
          authenticated: false,
          lastCheckedAt: checkedAt,
          message:
            'No open Google Flow tab found. Open https://labs.google/fx/tools/flow in Chrome.',
          pendingBrowserValidation: true,
          simulated: false,
        };
      }

      const inspection = await this.bridge.inspectTabContent(activeTab.id);

      if (!inspection) {
        return {
          providerId: this.id,
          providerName: this.name,
          health: 'degraded',
          connected: true,
          authenticated: false,
          activeTabId: activeTab.id,
          activeUrl: activeTab.url,
          lastCheckedAt: checkedAt,
          message:
            'Google Flow tab detected, but content script did not respond. Reload the Google Flow tab.',
          pendingBrowserValidation: true,
          simulated: false,
        };
      }

      if (inspection.appearsSignedOut) {
        return {
          providerId: this.id,
          providerName: this.name,
          health: 'auth_required',
          connected: true,
          authenticated: false,
          activeTabId: activeTab.id,
          activeUrl: inspection.url,
          lastCheckedAt: checkedAt,
          message:
            'Google Flow tab detected, but user appears signed out. Sign in manually in Chrome.',
          pendingBrowserValidation: true,
          simulated: false,
        };
      }

      return {
        providerId: this.id,
        providerName: this.name,
        health: 'unverified',
        connected: true,
        authenticated: true,
        activeTabId: activeTab.id,
        activeUrl: inspection.url,
        projectContext: {
          projectId: inspection.detectedProjectSlug,
          projectName: inspection.title || undefined,
          pageUrl: inspection.url,
          detectedAt: checkedAt,
          verified: false,
        },
        lastCheckedAt: checkedAt,
        message:
          'Google Flow tab detected. Live submission and output discovery are pending manual browser validation.',
        pendingBrowserValidation: true,
        simulated: false,
      };
    } catch (err) {
      return {
        providerId: this.id,
        providerName: this.name,
        health: 'disconnected',
        connected: false,
        authenticated: false,
        lastCheckedAt: checkedAt,
        message:
          err instanceof Error
            ? `Connection check failed: ${err.message}`
            : 'Unable to inspect Google Flow tabs.',
        pendingBrowserValidation: true,
        simulated: false,
      };
    }
  }

  async detectProjectContext(): Promise<ProjectContextInfo | undefined> {
    const conn = await this.detectConnection();
    return conn.projectContext;
  }

  validateRequest(request: ProviderGenerationRequest): ProviderValidationResult {
    const errors: string[] = [];

    if (!request.promptContent.trim()) {
      errors.push('Prompt content is required.');
    }

    if (!this.isModeVerified(request.mode)) {
      errors.push(
        `Mode "${request.mode}" is not yet verified for live Google Flow execution (pending browser validation).`,
      );
    }

    if (request.mode === 'image-to-video' && !request.referenceAsset) {
      errors.push('Image-to-video requires a reference image asset.');
    }

    return { valid: errors.length === 0, errors };
  }

  async submitGeneration(_request: ProviderGenerationRequest): Promise<ProviderSubmissionResult> {
    throw new ProviderPendingValidationError('submitGeneration');
  }

  async pollGenerationStatus(_externalJobId: string): Promise<ProviderStatusResult> {
    throw new ProviderPendingValidationError('pollGenerationStatus');
  }

  async discoverOutputs(_externalJobId: string): Promise<GeneratedMediaOutput[]> {
    throw new ProviderPendingValidationError('discoverOutputs');
  }

  async prepareDownloadSource(output: GeneratedMediaOutput): Promise<PreparedDownloadSource> {
    if (!output.url.startsWith('https://')) {
      throw new Error('Google Flow download source must be a verified HTTPS URL.');
    }
    return {
      url: output.url,
      mimeType: output.mimeType,
      mediaType: output.mediaType,
      simulated: false,
    };
  }

  async reconcileSubmission(_task: QueueTask): Promise<ProviderReconcileResult> {
    return {
      outcome: 'uncertain_manual_check',
      message:
        'Live Google Flow reconciliation is pending browser validation. Please inspect the Google Flow tab manually before retrying.',
    };
  }

  classifyError(error: unknown): ClassifiedError {
    const occurredAt = nowIso();
    if (error instanceof ProviderPendingValidationError) {
      return {
        category: 'unverified_provider',
        code: error.code,
        message: error.message,
        recoverable: false,
        requiresUserIntervention: true,
        occurredAt,
      };
    }

    const message = error instanceof Error ? error.message : String(error);
    const lower = message.toLowerCase();

    if (lower.includes('auth') || lower.includes('sign in') || lower.includes('login')) {
      return {
        category: 'authentication',
        code: 'FLOW_AUTH_REQUIRED',
        message,
        recoverable: false,
        requiresUserIntervention: true,
        occurredAt,
      };
    }

    if (lower.includes('quota') || lower.includes('limit') || lower.includes('credit')) {
      return {
        category: 'quota',
        code: 'FLOW_QUOTA_REACHED',
        message,
        recoverable: false,
        requiresUserIntervention: true,
        occurredAt,
      };
    }

    if (lower.includes('safety') || lower.includes('policy') || lower.includes('blocked')) {
      return {
        category: 'safety',
        code: 'FLOW_SAFETY_BLOCKED',
        message,
        recoverable: false,
        requiresUserIntervention: true,
        occurredAt,
      };
    }

    if (lower.includes('disconnect') || lower.includes('tab') || lower.includes('closed')) {
      return {
        category: 'disconnected',
        code: 'FLOW_TAB_DISCONNECTED',
        message,
        recoverable: false,
        requiresUserIntervention: true,
        occurredAt,
      };
    }

    return {
      category: 'unknown',
      code: 'FLOW_UNKNOWN_ERROR',
      message,
      recoverable: false,
      requiresUserIntervention: true,
      occurredAt,
    };
  }
}
