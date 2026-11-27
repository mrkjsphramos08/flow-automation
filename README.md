# Flow Automation — Phase 1.1: Extension Runtime Hardening & Verification

**Flow Automation** is a local-first, API-optional Chrome Manifest V3 extension foundation for sequential AI media production workflows, built with a provider-agnostic architecture targeting [Google Flow](https://labs.google/fx/tools/flow) as its first live provider.

> **Important Scope & Honesty Notice**: Phase 1.1 hardens the native Manifest V3 runtime architecture (making the background service worker the sole authoritative owner of queue execution and persistent state mutations), adds local manual media import, improves download restart reconciliation, and expands automated verification. Live authenticated Google Flow sessions cannot be inspected inside AI Studio, so live DOM submission, status polling, and output extraction for Google Flow remain **explicitly disabled and pending manual browser validation**. No unverified selectors, undocumented endpoints, credential extraction, or simulated live completions exist.

---

## Core Architectural Commitments

- **API-Optional by Design**: Core workflows (prompt authoring/import, sequential queue execution with Mock Provider, manual local media import, downloads organization, and local diagnostics) operate with **zero Gemini API key**, zero billing, and zero cloud dependencies (no Firebase, Supabase, or backend servers).
- **Authoritative Background Ownership**: In native Chrome Extension mode, `entrypoints/background.ts` hosts the single `BackgroundQueueController` and `GenerationQueueEngine`. Side panels act purely as validated message clients—preventing competing queue executors even when multiple side panels are open.
- **Shared Core Across Runtimes**: Both the native MV3 service worker and the browser Development Preview execute the exact same `BackgroundQueueController`, `GenerationQueueEngine`, `MediaDownloadManager`, and validated message protocol.
- **Honest Media Provenance**: Local media items and downloads explicitly distinguish **Imported media**, **Simulated output**, and **Generated output**.

---

## Architecture Overview

- **Chrome Extension Entrypoints (`entrypoints/`)**:
  - `entrypoints/background.ts` — Manifest V3 service worker hosting `BackgroundQueueController`, `chrome.alarms`-backed scheduling, startup/install lifecycle recovery, and top-level message routing.
  - `entrypoints/content.ts` — Read-only content script restricted strictly to `https://labs.google/fx/tools/flow*`.
  - `entrypoints/sidepanel/` — Chrome Side Panel UI entrypoint mounting `<SidePanelApp />`.
- **Shared Application Core (`src/`)**:
  - `src/background/controller.ts` — Authoritative state & queue controller with monotonic state revisions, serialized command queue, idempotent `commandId` deduplication, and `STATE_BROADCAST` sync.
  - `src/features/queue/engine.ts` — Persistent sequential queue state machine with MV3 alarm tick handling, honest pause/stop semantics, startup download/submission reconciliation, and safe persistence error recovery.
  - `src/features/downloads/downloadManager.ts` — Chrome Downloads API manager with project subdirectories, filename templates, collision deduplication, restart reconciliation (`reconcileInProgressDownloads`), local asset export (`downloadLocalAsset`), and explicit browser completion confirmation.
  - `src/providers/` — `GenerationProviderAdapter` interface (`base/`), deterministic `MockProviderAdapter` (`mock/`), and structurally complete `GoogleFlowProviderAdapter` (`google-flow/`).
  - `src/services/` — Serialized local-first persistence (`chrome.storage.local`, `localStorage`, and `IndexedDB`), runtime-validated message protocol (`messaging/`), and local-only structured diagnostics (`logging/`).
  - `src/components/` & `src/features/*/` — Minimalist dark-charcoal side panel workspace (`Prompts`, `Queue`, `Downloads`, `Settings`) including manual local image/video import with IndexedDB persistence and preview thumbnails.

See [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) for full architectural details.

---

## Technology Stack

- **Extension Framework**: WXT (Manifest V3)
- **UI**: React 19, TypeScript (strict mode), Tailwind CSS v4, Lucide Icons
- **Local Persistence**: Chrome Storage API (`chrome.storage.local`), IndexedDB (`flow_automation_local_db`), Web `localStorage` fallback
- **Testing & Quality**: Vitest, TypeScript (`tsc --noEmit`), ESLint (flat config), Prettier

---

## Local Development

### Prerequisites

- Node.js 22+
- npm 10+
- Google Chrome (for loading and manually verifying the unpacked Manifest V3 extension)

### Install Dependencies

```bash
npm install
```

### Run the Development Preview (Browser / AI Studio)

```bash
npm run dev
```

Opens the Development Preview at `http://localhost:3000`, hosting the shared `<SidePanelApp />` wired to an in-process `BackgroundQueueController` over `ExtensionMessageBus` alongside the Mock Provider scenario harness.

### Run Extension Development Mode (WXT)

```bash
npm run dev:extension
```

### Run Verification Checks

```bash
npm run typecheck       # Strict TypeScript check
npm run lint            # TypeScript + ESLint
npm test                # Vitest automated suite
npm run format:check    # Prettier check
```

### Production Builds

```bash
# Build browser preview bundle (dist/)
npm run build

# Build installable Chrome Manifest V3 extension (.output/chrome-mv3/)
npm run build:extension

# Create distributable zip package (.output/)
npm run zip:extension
```

---

## Loading the Unpacked Chrome Extension

1. Run `npm run build:extension` to generate `.output/chrome-mv3/`.
2. Open Chrome and navigate to `chrome://extensions`.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the `.output/chrome-mv3` directory inside this project.
5. Pin **Flow Automation** in the Chrome toolbar and click its icon to open the Side Panel.
6. Follow the complete native verification checklist in [`docs/EXTENSION_VERIFICATION.md`](./docs/EXTENSION_VERIFICATION.md).

---

## Required Extension Permissions

All permissions follow least privilege (configured in `wxt.config.ts`):

| Permission                                                 | Purpose                                                                                                                                  |
| :--------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------- |
| `sidePanel`                                                | Displays the Flow Automation workspace alongside Google Flow without disrupting the host tab.                                            |
| `storage`                                                  | Persists prompts, sequential queue state, imported media metadata, download records, and preferences locally (`chrome.storage.local`).   |
| `downloads`                                                | Saves confirmed generated or exported local assets into project-based subdirectories and reconciles interrupted downloads after restart. |
| `alarms`                                                   | Schedules Manifest V3-compliant queue ticks so service worker suspension never strands a running queue.                                  |
| `host_permissions: ["https://labs.google/fx/tools/flow*"]` | Restricts content script injection and tab inspection strictly to the Google Flow tool URL.                                              |

**Security & Privacy Commitments**:

- No Gemini API key or external billing is required.
- No authentication cookies, session tokens, or credentials are extracted or stored.
- No remote executable code is loaded (`script-src 'self'; object-src 'self';`).
- No telemetry, analytics, or cloud services are used.
- Every extension message is strictly validated at runtime (`src/services/messaging/protocol.ts`).

---

## Manual Local Media Import

Inside the **Downloads** workspace, users can import local images (`PNG`, `JPEG`, `WebP`, `GIF`, `AVIF`) and videos (`MP4`, `WebM`, `MOV`, up to 25 MB each):

- Stored locally in IndexedDB with metadata persisted alongside prompts and queue history
- Supports optional prompt and scene number association
- Displays thumbnail previews and clean `Imported media` provenance (distinct from `Simulated output` and `Generated output`)
- Supports removing imported assets (including IndexedDB binary cleanup) and exporting copies through Chrome Downloads in native extension mode

---

## Google Flow Integration Status

| Capability                                                             | Phase 1.1 Status                                       |
| :--------------------------------------------------------------------- | :----------------------------------------------------- |
| Host permission & URL scope (`labs.google/fx/tools/flow*`)             | Implemented                                            |
| Open tab detection & content script handshake                          | Implemented (pending live desktop Chrome verification) |
| Authenticated project context extraction                               | **Pending manual browser validation**                  |
| Prompt submission (`text-to-image`, `text-to-video`, `image-to-video`) | **Pending manual browser validation**                  |
| Generation status polling & output discovery                           | **Pending manual browser validation**                  |
| Live media download URL verification                                   | **Pending manual browser validation**                  |

See [`docs/PROVIDER_INTEGRATION.md`](./docs/PROVIDER_INTEGRATION.md) for the exact live inspection procedure.

---

## Additional Documentation

- [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md)
- [`docs/PROVIDER_INTEGRATION.md`](./docs/PROVIDER_INTEGRATION.md)
- [`docs/ROADMAP.md`](./docs/ROADMAP.md)
- [`docs/EXTENSION_VERIFICATION.md`](./docs/EXTENSION_VERIFICATION.md)
- [`docs/PHASE_1_HANDOFF.md`](./docs/PHASE_1_HANDOFF.md)
- [`docs/PHASE_1_1_HANDOFF.md`](./docs/PHASE_1_1_HANDOFF.md)
