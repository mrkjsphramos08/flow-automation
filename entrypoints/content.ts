import { defineContentScript } from 'wxt/utils/define-content-script';
import { validateExtensionMessage } from '../src/services/messaging/protocol';
import type { FlowContentInspectionPayload } from '../src/providers/google-flow/adapter';
import { sanitizeText } from '../src/types/validation';

/**
 * Manifest V3 Content Script scoped strictly to https://labs.google/fx/tools/flow*.
 *
 * Phase 1 scope:
 * - Responds to validated `CONTENT_INSPECT_FLOW_CONTEXT` handshakes from the background worker.
 * - Reports basic non-sensitive page context (URL, sanitized title, route match).
 * - Does NOT invent unverified DOM selectors, inject remote scripts, or access cookies/credentials.
 */
export default defineContentScript({
  matches: ['https://labs.google/fx/tools/flow*'],
  runAt: 'document_idle',
  main() {
    if (typeof chrome === 'undefined' || !chrome.runtime?.onMessage) {
      return;
    }

    chrome.runtime.onMessage.addListener((rawMessage: unknown, _sender, sendResponse) => {
      const validation = validateExtensionMessage(rawMessage);
      if (!validation.valid) {
        sendResponse({ ok: false, error: validation.reason });
        return false;
      }

      if (validation.message.type === 'CONTENT_INSPECT_FLOW_CONTEXT') {
        const href = window.location.href;
        const pathname = window.location.pathname;
        const title = sanitizeText(document.title || 'Google Flow', 120);
        const appearsSignedOut =
          window.location.hostname.includes('accounts.google.com') ||
          pathname.toLowerCase().includes('signin');

        // Extract optional non-sensitive route segment if present after /flow/
        const flowMatch = pathname.match(/\/fx\/tools\/flow\/([^/?#]+)/i);
        const detectedProjectSlug = flowMatch?.[1] ? sanitizeText(flowMatch[1], 64) : undefined;

        const data: FlowContentInspectionPayload = {
          url: href,
          title,
          isGoogleFlowRoute: href.startsWith('https://labs.google/fx/tools/flow'),
          appearsSignedOut,
          detectedProjectSlug,
        };

        sendResponse({ ok: true, data });
        return false;
      }

      return false;
    });
  },
});
