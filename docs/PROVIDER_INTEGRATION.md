# Provider Integration Guide

## 1. Provider Adapter Contract

All generation providers implement `GenerationProviderAdapter` (`src/providers/base/types.ts`):

- **Identification**: `id`, `name`, `description`, `homepageUrl`, `isSimulated`
- **Connection & Context**: `detectConnection()`, `detectProjectContext()`
- **Capabilities**: `getCapabilities()`, `isModeVerified(mode)`
- **Validation**: `validateRequest(request)`
- **Execution**: `submitGeneration(request)`, `pollGenerationStatus(externalJobId)`, `discoverOutputs(externalJobId)`
- **Downloads**: `prepareDownloadSource(output)`
- **Resilience**: `reconcileSubmission(task)`, `classifyError(error)`

The UI strictly enforces `isModeVerified(mode)`: generation modes that are not verified for the selected provider are disabled in the prompt composer so users are never misled into running unverified automation.

---

## 2. Google Flow (`https://labs.google/fx/tools/flow`)

### What Is Implemented in Phase 1

- Manifest V3 `host_permissions` restricted strictly to `https://labs.google/fx/tools/flow*`.
- `GoogleFlowProviderAdapter` (`src/providers/google-flow/adapter.ts`) with injectable `GoogleFlowBridge` for unit testing.
- Tab discovery via `chrome.tabs.query({ url: 'https://labs.google/fx/tools/flow*' })`.
- Read-only content script handshake (`CONTENT_INSPECT_FLOW_CONTEXT`) reporting page URL, sanitized title, and basic signed-out route detection.
- Explicit `ProviderPendingValidationError` thrown if unverified execution methods (`submitGeneration`, `pollGenerationStatus`, `discoverOutputs`) are invoked.
- Conservative error classification covering `unverified_provider`, `authentication`, `quota`, `safety`, and `disconnected`.

### What Requires Local Browser Validation (Phase 2)

Because live authenticated Google Flow sessions cannot be accessed inside AI Studio, the following must be validated locally in Chrome before enabling `verified: true` on any capability:

1. **Authentication & Workspace Detection**: Inspect the live Flow DOM when signed out vs signed in, and identify a stable, permitted signal confirming workspace readiness (never read auth cookies or tokens).
2. **Project Context Extraction**: Confirm how Flow project titles/IDs appear in the URL or accessible page landmarks.
3. **Permitted Prompt Submission**: Inspect accessible input roles/labels (`role="textbox"`, `aria-label`, etc.) for prompt entry, generation mode selection (`text-to-image`, `text-to-video`, `image-to-video`), aspect ratio selection, and reference image attachment.
4. **Job Monitoring & Output Discovery**: Determine the reliable, non-fragile UI observation mechanism (e.g., MutationObserver on accessible status/media regions) for detecting generation progress, quota banners, safety refusals, and completed media URLs.
5. **Download URL Compatibility**: Verify whether discovered image/video URLs can be downloaded directly via `chrome.downloads.download` within Chrome's existing authenticated session without bypassing any restrictions.
6. **Reconciliation Strategy**: Confirm how to match a recently submitted prompt in the Flow history panel after a service worker restart so `reconcileSubmission()` prevents duplicate submissions.

---

## 3. Permanent API-Optional & Compliance Rules

- **API-Optional Core**: The core extension must operate without any Gemini API key, paid API subscription, or cloud backend. Optional Gemini/Veo developer API adapters may be added in future phases strictly as opt-in providers.
- **Consumer vs. Developer Quotas**: Never assume consumer Google AI subscription quotas (e.g., Google Flow / AI Studio web sessions) are accessible through developer APIs or vice versa.
- **Platform Policy Compliance**: Respect all generation quotas, rate limits, and safety refusals—halt immediately rather than retrying around platform controls.
- **Zero Credential Extraction**: Never bypass sign-in flows, CAPTCHAs, or subscription checks, and never collect, read, or export authentication cookies, bearer tokens, or session credentials.
- **Disabled Until Verified**: Keep unverified Google Flow generation capabilities (`verified: false`) disabled until validated in a real authenticated Chrome session.
- **No Remote Executable Code**: Never inject remotely hosted scripts into provider tabs.

---

## 4. Adding Future Providers

To integrate an additional AI media provider in a future phase:

1. Add the new provider ID to `ProviderId` in `src/types/domain.ts` and `isValidProviderId()` in `src/types/validation.ts`.
2. Create `src/providers/<provider-name>/adapter.ts` implementing `GenerationProviderAdapter`.
3. Register the adapter in `ProviderRegistry` inside `src/background/controller.ts` (automatically shared by both the MV3 background service worker and Development Preview).
4. Add least-privilege `host_permissions` and scoped content script matches in `wxt.config.ts` only after confirming permitted integration methods.
5. Add unit tests mirroring `tests/googleFlowAdapter.test.ts` and `tests/mockProvider.test.ts`.
