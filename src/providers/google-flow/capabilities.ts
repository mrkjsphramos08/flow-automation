import type { ProviderCapabilityInfo } from '../../types/domain';

export const GOOGLE_FLOW_ORIGIN = 'https://labs.google';
export const GOOGLE_FLOW_URL = 'https://labs.google/fx/tools/flow';
export const GOOGLE_FLOW_URL_PATTERN = 'https://labs.google/fx/tools/flow*';

/**
 * Capability matrix for Google Flow (https://labs.google/fx/tools/flow).
 *
 * All live generation submission and output-discovery capabilities are explicitly
 * marked `verified: false` until inspected and validated in a real authenticated
 * Chrome browser session. No unverified DOM selectors or undocumented APIs are assumed.
 */
export const GOOGLE_FLOW_CAPABILITIES: readonly ProviderCapabilityInfo[] = [
  {
    mode: 'text-to-image',
    supported: true,
    verified: false,
    note: 'Pending manual Chrome browser validation against live Google Flow UI.',
  },
  {
    mode: 'text-to-video',
    supported: true,
    verified: false,
    note: 'Pending manual Chrome browser validation against live Google Flow UI.',
  },
  {
    mode: 'image-to-video',
    supported: true,
    verified: false,
    note: 'Pending manual Chrome browser validation for reference media attachment in Google Flow.',
  },
] as const;

export interface GoogleFlowVerificationChecklistItem {
  area: string;
  status: 'implemented_foundation' | 'pending_browser_validation';
  detail: string;
}

export const GOOGLE_FLOW_INTEGRATION_STATUS: readonly GoogleFlowVerificationChecklistItem[] = [
  {
    area: 'Host permission & URL scope',
    status: 'implemented_foundation',
    detail: 'Manifest V3 restricts host_permissions to https://labs.google/fx/tools/flow*.',
  },
  {
    area: 'Tab presence & URL inspection',
    status: 'implemented_foundation',
    detail: 'Background worker checks open Google Flow tabs and content script handshake.',
  },
  {
    area: 'Authenticated project context extraction',
    status: 'pending_browser_validation',
    detail: 'Requires inspecting authenticated Flow workspace DOM/URL structure locally.',
  },
  {
    area: 'Prompt input & generation submission',
    status: 'pending_browser_validation',
    detail: 'No DOM selectors or undocumented endpoints are invented; requires live verification.',
  },
  {
    area: 'Generation status polling & output discovery',
    status: 'pending_browser_validation',
    detail: 'Requires validating permitted observation hooks on the live Google Flow page.',
  },
  {
    area: 'Media download URL extraction',
    status: 'pending_browser_validation',
    detail: 'Requires validating asset download links and Chrome downloads permission flow.',
  },
] as const;
