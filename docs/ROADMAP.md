# Flow Automation — Development Roadmap

## Phase 1: Chrome Extension Foundation (Completed)

- WXT + Chrome Manifest V3 project scaffolding with least-privilege permissions
- Shared core architecture powering both Chrome Extension and Development Preview
- Core domain models, strict TypeScript typing, sanitization, and input validation
- Prompt workspace (create, edit, duplicate, delete, reorder, TXT/CSV batch import)
- Persistent sequential Generation Queue Engine with MV3-safe scheduling and startup reconciliation
- Media Download Manager with custom templates, project subdirectories, deduplication, and browser completion confirmation
- Deterministic Mock Provider for preview and automated testing
- Structurally complete Google Flow provider adapter with explicit verification boundaries
- Automated Vitest test suite, ESLint, Prettier, and technical documentation

## Phase 1.1: Extension Runtime Hardening & Verification (Completed)

- Established `BackgroundQueueController` (`src/background/controller.ts`) as the sole authoritative owner of queue execution and persistent state in the MV3 background service worker
- Refactored `useFlowController` into a pure validated message client in Chrome Extension mode with monotonic revision reconciliation, `STATE_BROADCAST` sync, reconnect handling, and duplicate command protection
- Preserved shared core execution in Development Preview without duplicating queue logic
- Hardened Manifest V3 alarm/startup lifecycle recovery, serialized persistence writes, persistence error recovery, and honest unconfirmed external cancellation reporting on stop
- Added lightweight Manual Local Media Import (IndexedDB persistence, image/video previews, prompt/scene association, removal, explicit `Imported` / `Simulated` / `Generated` provenance)
- Added download restart reconciliation (`reconcileInProgressDownloads`) and local asset export (`downloadLocalAsset`)
- Established API-optional, local-first architecture as a permanent invariant
- Expanded automated test suite and created explicit native extension verification documentation (`docs/EXTENSION_VERIFICATION.md`)

## Phase 2: Live Google Flow Browser Validation & Integration (Next)

- Complete manual desktop Chrome verification checklist in `docs/EXTENSION_VERIFICATION.md`
- Inspect authenticated Google Flow workspace in a real Chrome session
- Implement and verify permitted content script DOM adapters for prompt submission, mode switching, aspect ratio, and reference image attachment
- Verify live job progress monitoring, safety/quota error detection, and output media discovery
- Verify `chrome.downloads.download` end-to-end with real Google Flow outputs
- Enable verified capabilities in `GOOGLE_FLOW_CAPABILITIES` only as each mode passes manual browser QA

## Phase 3: Production Workflow Enhancements

- Project profiles & saved prompt presets
- Scene-level metadata tagging and CSV export of completed runs
- Structured batch retry filters (retry all failed / retry selected)
- Optional opt-in API provider adapters (e.g., Gemini/Veo developer APIs) while keeping core workflows API-optional

## Phase 4: Extended AI Production Pipeline (Future)

- Script-to-scene breakdown and storyboard authoring
- Character and visual style consistency workflows
- Narration / voice-over generation integration
- Multi-provider adapter registry (additional verified image/video providers)
- Final assembly export manifest for external editors
