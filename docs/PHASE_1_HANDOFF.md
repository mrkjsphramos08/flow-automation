# Phase 1 Handoff Document

This document equips the next engineer or coding agent to begin Phase 2 (live Google Flow browser validation and integration) immediately without reconstructing Phase 1 context.

---

## 1. Current Repository State

- **Build Systems**:
  - `npm run dev` / `npm run build` — Vite 8 web preview for AI Studio (`index.html` -> `src/main.tsx` -> `src/App.tsx`).
  - `npm run dev:extension` / `npm run build:extension` — WXT 0.21 Manifest V3 Chrome extension build (`wxt.config.ts` -> `.output/chrome-mv3/`).
- **Quality Gates**:
  - `npm run typecheck` — Strict TypeScript (`tsconfig.json` has `"strict": true`).
  - `npm run lint` — Runs `tsc --noEmit && eslint .`.
  - `npm test` — Runs Vitest across all `tests/*.test.ts` files.
- **Shared Core Entry Point**:
  - `<SidePanelApp />` (`src/components/SidePanelApp.tsx`) is mounted both in `entrypoints/sidepanel/main.tsx` (extension) and `src/components/PreviewWorkbench.tsx` (browser preview).
  - Never fork queue logic between preview and extension; keep all state machine transitions inside `src/features/queue/engine.ts`.

---

## 2. Key Architectural Touchpoints for Phase 2

### A. Background Worker vs Side Panel Ownership in Chrome Extension

In Phase 1, `useFlowController.ts` runs `GenerationQueueEngine` in-process for instant parity across preview and standalone side panel testing, while `entrypoints/background.ts` also hosts `GenerationQueueEngine` with `ManifestV3QueueScheduler` (`chrome.alarms`) and validated `chrome.runtime.onMessage` handlers.

**Phase 2 action item**: When validating inside Chrome, route `useFlowController.ts` queue mutations strictly through `chrome.runtime.sendMessage` when `runtimeEnvironment === 'chrome-extension'` and subscribe to `STATE_BROADCAST` messages from `entrypoints/background.ts` so closing the Side Panel allows the background service worker to continue advancing the active task safely via `chrome.alarms`.

### B. Google Flow Adapter & Content Script

Files to extend once live DOM inspection is performed in Chrome:

1. `entrypoints/content.ts` — Currently handles read-only `CONTENT_INSPECT_FLOW_CONTEXT`. Add validated handlers for permitted live interactions (e.g., `CONTENT_SUBMIT_FLOW_PROMPT`, `CONTENT_POLL_FLOW_STATUS`, `CONTENT_DISCOVER_FLOW_OUTPUTS`) using accessible selectors verified against the live DOM.
2. `src/services/messaging/protocol.ts` — Register any new content script message types and strict payload validators in `validateExtensionMessage()`.
3. `src/providers/google-flow/adapter.ts` — Replace `ProviderPendingValidationError` throws with validated calls through `GoogleFlowBridge` once verified.
4. `src/providers/google-flow/capabilities.ts` — Flip `verified: true` per generation mode **only** after end-to-end manual Chrome testing confirms reliable submission, polling, error classification, and download completion.

### C. Download Manager

`src/features/downloads/downloadManager.ts` already implements `NativeChromeDownloadsBridge` waiting on `chrome.downloads.onChanged` (`state === 'complete'`). Verify during Phase 2 whether Google Flow media URLs download directly via `chrome.downloads.download` or require blob URL handoff from the content script if signed URLs are short-lived.

---

## 3. Verified vs Unverified Inventory

### Verified in Phase 1

- Strict TypeScript compilation, ESLint, Vite preview build, and WXT Manifest V3 Chrome extension build (`.output/chrome-mv3/`).
- All unit and integration tests in `tests/` (prompt TXT/CSV parsing, input/path/settings validation, filename templates + deduplication, message protocol validation, MockProvider, GoogleFlowProviderAdapter boundaries, GenerationQueueEngine lifecycle/retries/error-halts/restart-reconciliation, MediaDownloadManager confirmation flow).
- Full interactive Development Preview UI rendered and verified in headless Chromium.

### Unverified in Phase 1 (Requires Local Chrome + Live Google Flow Account)

- Loading `.output/chrome-mv3` into desktop Google Chrome (`chrome://extensions`).
- Live inspection of `https://labs.google/fx/tools/flow` DOM structure, auth state indicators, prompt submission controls, job progress indicators, and media output URLs.
- Real `chrome.downloads.download`, `chrome.downloads.open`, `chrome.downloads.show`, and `chrome.alarms` wakeup behavior across MV3 service worker suspension.

---

## 4. Non-Negotiable Constraints to Preserve

- Do not invent DOM selectors or undocumented API endpoints without inspecting the live page.
- Never mark simulated items as real completed Chrome downloads.
- Never bypass auth, CAPTCHA, rate limits, safety filters, or quotas.
- Keep all data local-first; do not introduce external databases or telemetry without explicit scope approval.
