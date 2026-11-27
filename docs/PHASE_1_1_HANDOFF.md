# Phase 1.1 Handoff — Extension Runtime Hardening & Verification

## 1. Objective Summary

Phase 1.1 hardened the Phase 1 Chrome Manifest V3 extension foundation without expanding into Phase 2 features. The goal was to make the background service worker the single authoritative owner of queue execution and persistent state in native Chrome extension mode, strengthen MV3 lifecycle and download reconciliation, establish API-optional guarantees, and add manual local media import with explicit provenance.

## 2. Original Architectural Issues Resolved

1. **In-process queue execution in the side panel**: Previously, `useFlowController.ts` instantiated `GenerationQueueEngine` directly inside the side panel UI. Opening multiple side panels could create competing queue runners and race conditions on `chrome.storage.local`.
2. **Concurrent persistence clobbering**: Simultaneous state updates could perform overlapping read-modify-write calls against storage.
3. **MV3 service worker restart gaps**: Interrupted `in_progress` downloads were not reconciled against `chrome.downloads` on service worker startup, and persistence write failures could leave the queue scheduler active in an inconsistent state.
4. **Ambiguous external cancellation semantics**: Stopping a task with an external provider job ID did not explicitly surface that external provider cancellation was unconfirmed.
5. **Missing manual media ingestion path**: Users had no local-first workflow to import and organize externally generated images/videos with clear provenance before live provider automation is enabled.

## 3. Key Architectural Changes

- **Authoritative Background Controller (`src/background/controller.ts` & `entrypoints/background.ts`)**:
  - Owns `GenerationQueueEngine`, `FlowPersistenceRepository`, `MediaDownloadManager`, `ProviderRegistry`, and `DiagnosticsLogger`.
  - Processes all validated mutation commands through a serialized `commandChain` with bounded `commandId` deduplication (250 recent commands) and monotonic state `revision` counters.
  - Emits `STATE_BROADCAST` snapshots to connected side panels after every mutation and alarm tick; explicitly rejects client-forged `STATE_BROADCAST` messages.
  - Registers all Manifest V3 listeners (`runtime.onInstalled`, `runtime.onStartup`, `alarms.onAlarm`, `runtime.onMessage`) synchronously at module top level.
- **Thin Side Panel Client (`src/hooks/useFlowController.ts`)**:
  - In `chrome-extension` mode, instantiates zero local queue engines or background controllers (`previewBackend: null`).
  - Applies snapshots strictly in monotonic `revision` order, resynchronizes on tab visibility change and reconnect, and exposes `backgroundStatus` / `backgroundError` / `reconnectBackground` (rendered as a reconnect banner in `SidePanelApp.tsx`).
  - In Development Preview (`http://localhost:3000`), mounts the exact same `BackgroundQueueController` behind `ExtensionMessageBus`, keeping one shared queue engine across both runtimes.
- **Persistence & Schema v2 (`src/services/storage/types.ts`, `src/services/storage/persistence.ts`)**:
  - Serializes storage writes through an internal promise `writeChain`.
  - Upgrades schema to version `2` with `importedAssets: ImportedMediaAsset[]` and backward-compatible migration for v1 snapshots.
  - Surfaces storage write failures via `queueEngine.lastPersistenceError` and safely pauses the engine.
- **Manual Local Media Import (`src/types/validation.ts`, `src/features/downloads/DownloadsWorkspace.tsx`)**:
  - Validates local image (`png`, `jpeg`, `webp`, `gif`) and video (`mp4`, `webm`, `quicktime`) files up to 25 MB, sanitizes filenames, stores binary blobs in IndexedDB (`MediaBlobStore`), persists metadata through the authoritative controller, supports prompt/scene linking, thumbnail/video previews, deletion with IndexedDB blob cleanup, and export via `MediaDownloadManager.downloadLocalAsset()`.
  - Labels asset provenance explicitly: `Imported media`, `Simulated output`, or `Generated output`.
- **Download Reconciliation (`src/features/downloads/downloadManager.ts`)**:
  - Adds optional `queryDownload` on `ChromeDownloadsBridge` (implemented in `NativeChromeDownloadsBridge` via `chrome.downloads.search`) and `reconcileInProgressDownloads()` invoked during `GenerationQueueEngine.reconcileOnStartup()`.

## 4. API-Optional & Safety Guarantees

- Zero Gemini API key required; zero paid third-party APIs; zero Firebase, Supabase, or cloud backends.
- Zero extraction of authentication cookies, session tokens, or private credentials.
- Google Flow live generation capabilities remain explicitly disabled until a compliant, verified integration path is approved.

## 5. Verification Status

- **Automated Verification**: Vitest suite (10 test files), TypeScript strict check (`tsc --noEmit`), ESLint (`eslint .`), Prettier check, Vite production build (`npm run build`), WXT Manifest V3 extension build (`npm run build:extension`), and Playwright browser verification of Development Preview.
- **Pending Manual Verification**: Unpacked `.output/chrome-mv3` testing in desktop Google Chrome (see `docs/EXTENSION_VERIFICATION.md`). Container runs `chrome-headless-shell`, which cannot load unpacked MV3 extensions.

## 6. Readiness & Next Phase Entry Criteria (Phase 2)

Before starting Phase 2, complete the desktop Chrome manual checklist in `docs/EXTENSION_VERIFICATION.md` to confirm:

1. Unpacked `.output/chrome-mv3` loads cleanly and passes multi-panel sync, service worker suspension/restart recovery, and native `chrome.downloads` export tests.
2. Live read-only Google Flow tab detection behaves accurately on `https://labs.google/fx/tools/flow`.

Once verified in desktop Chrome, Phase 2 can safely introduce local project/storyboard organization, optional user-configured provider adapters, and batch prompt/asset workflows on top of the hardened background controller.
