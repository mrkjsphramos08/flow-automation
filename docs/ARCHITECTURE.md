# Flow Automation — System Architecture

## 1. Architectural Principles

Flow Automation is designed around five core invariants:

1. **Authoritative Background Ownership**: In native Chrome Extension mode, `entrypoints/background.ts` hosts the single `BackgroundQueueController` (`src/background/controller.ts`). Side panels act purely as validated message clients (`src/hooks/useFlowController.ts`)—never instantiating a local `GenerationQueueEngine`—so opening multiple side panels cannot create competing queue executors.
2. **Single Shared Core Across Runtimes**: Both the native MV3 service worker and the browser Development Preview execute the exact same `BackgroundQueueController`, `GenerationQueueEngine`, `MediaDownloadManager`, `ProviderRegistry`, `FlowPersistenceRepository`, and `<SidePanelApp />`. In Development Preview, `useFlowController` mounts `BackgroundQueueController` behind `ExtensionMessageBus` so both runtimes exercise the same message protocol and revision reconciliation.
3. **Provider Isolation & API-Optional Design**: Neither the UI nor the queue engine contains provider-specific DOM logic, URLs, or API key requirements. All core features work locally without Gemini API keys, cloud databases, or billing.
4. **Manifest V3 Lifecycle Safety**: The queue engine is step-driven (`processNextStep()` / `handleAlarmTick()`), serializes persistent writes (`FlowPersistenceRepository.enqueueWrite`), registers top-level `chrome.runtime.onInstalled`, `chrome.runtime.onStartup`, `chrome.alarms.onAlarm`, and `chrome.runtime.onMessage` listeners, and reconciles uncertain submissions and in-progress downloads on startup.
5. **Local-First & Least Privilege**: All data lives in `chrome.storage.local` (or `localStorage` in preview) and local `IndexedDB`. No external backend, no credential storage, and strict runtime validation on every extension message.

---

## 2. Module Layout

```text
├── entrypoints/
│   ├── background.ts             # MV3 service worker hosting authoritative BackgroundQueueController
│   ├── content.ts                # Scoped read-only content script for labs.google/fx/tools/flow*
│   └── sidepanel/                # Chrome Side Panel HTML + React mount
├── src/
│   ├── background/
│   │   └── controller.ts         # Authoritative queue/state owner, command serializer, dedup & broadcasts
│   ├── components/
│   │   ├── SidePanelApp.tsx      # Shared 4-tab side panel interface + background reconnect banner
│   │   ├── PreviewWorkbench.tsx  # AI Studio dev preview host simulator (excluded from extension)
│   │   ├── Header.tsx            # Runtime mode strip + connection status + 4-section navigation
│   │   └── ConfirmDialog.tsx     # Accessible destructive action confirmation modal
│   ├── features/
│   │   ├── prompts/              # Prompt composer, inline edit, TXT/CSV batch import
│   │   ├── queue/                # GenerationQueueEngine state machine + QueueWorkspace UI
│   │   ├── downloads/            # MediaDownloadManager + Manual Media Import + DownloadsWorkspace UI
│   │   └── settings/             # Provider selection, defaults, templates, diagnostics, reset
│   ├── providers/
│   │   ├── base/                 # GenerationProviderAdapter contract & ProviderRegistry
│   │   ├── google-flow/          # GoogleFlowProviderAdapter & capability verification status
│   │   └── mock/                 # Deterministic MockProviderAdapter for preview & tests
│   ├── services/
│   │   ├── storage/              # Serialized persistence repo, Chrome storage, Web storage, IndexedDB
│   │   ├── messaging/            # Versioned protocol validator, command acks & ExtensionMessageBus
│   │   └── logging/              # Local-only bounded DiagnosticsLogger
│   ├── hooks/
│   │   └── useFlowController.ts  # Pure message client in MV3; preview controller host in web preview
│   ├── types/                    # Domain models (incl. MediaOrigin, ImportedMediaAsset) & validation
│   └── utils/                    # Prompt TXT/CSV parsers, filename templates, IDs
└── tests/                        # Vitest automated unit & integration suite
```

---

## 3. Authoritative Command & State Synchronization Protocol

1. **Client Commands**: Side panels send versioned messages (`version: 1`, unique `id`, `type`, `source`, `timestamp`, `payload`) via `ExtensionMessageBus`.
2. **Serialization & Deduplication**: `BackgroundQueueController` executes all mutating commands through a single async `commandChain` and caches the last 250 command acknowledgements by `message.id`. Duplicate deliveries return `{ ok, commandId, revision, deduplicated: true }` without re-mutating state.
3. **Monotonic Revisioning**: Every state mutation increments an integer `revision` and broadcasts a `STATE_BROADCAST` (`FullAppStatePayload`) to all connected clients.
4. **Stale State Reconciliation**: Clients track `lastAppliedRevisionRef` and ignore out-of-order broadcasts with `payload.revision < lastAppliedRevisionRef`. Reopening a side panel or recovering from a background connection drop issues `GET_FULL_STATE` to resync immediately.
5. **Connection Error Recovery**: If `chrome.runtime.sendMessage` fails (e.g., transient worker restart), the UI enters `backgroundStatus: 'disconnected'` and displays a **Background connection error** banner with a **Reconnect** button.

---

## 4. Generation Queue State Machine

### Task Lifecycle

```text
pending -> preparing -> submitting -> generating -> downloading -> completed
   ^           |            |             |              |
   |           v            v             v              v
   +-- (transient retry)  failed   requires_attention  failed
                                         ^
   (pause) -> paused                     | (auth / quota / safety / disconnect / unverified)
   (stop)  -> cancelled
```

### Key Safeguards

- **Single-Task Sequential Lock**: `stepInFlight` prevents overlapping ticks from duplicate alarms or simultaneous `QUEUE_START` commands, and `pickActiveOrNextTask()` strictly finishes an active task before selecting the next `pending` task.
- **Duplicate Prevention**: `enqueuePrompts()` rejects any `promptId` that already has an active task (`pending`, `preparing`, `submitting`, `generating`, `downloading`, `paused`).
- **Uncertain Submission Reconciliation**: Before calling `provider.submitGeneration()`, the task transitions to `submitting` with `submissionUncertain: true` and is persisted. On restart, `reconcileOnStartup()` calls `provider.reconcileSubmission(task)` and transitions unverifiable submissions to `requires_attention` + pauses the queue rather than blindly resubmitting.
- **Download Restart Reconciliation**: On startup, `MediaDownloadManager.reconcileInProgressDownloads()` queries Chrome (`chrome.downloads.search`) for any persisted `in_progress` or `queued` non-simulated downloads and transitions them honestly to `completed`, `cancelled`, or `failed`.
- **Honest Pause & Stop Semantics**: Pausing or stopping a task with an existing `externalJobId` never claims remote provider cancellation; stopped tasks set `externalCancellationUnconfirmed: true` and record an explicit audit message.
- **Persistence Failure Handling**: If local storage writes fail (e.g., quota error), `GenerationQueueEngine.persist()` cancels active schedulers, records `queueEngine.lastPersistenceError`, logs the error, and transitions a running queue safely to `paused` without crashing.

---

## 5. Persistence Schema

Structured state is stored under key `app_state_v1` with `schemaVersion: 2` (gracefully migrating `schemaVersion: 1` records):

- `prompts`: `PromptItem[]` (provider-agnostic prompt definitions)
- `queueTasks`: `QueueTask[]` (includes decoupled `providerOptions`, `externalCancellationUnconfirmed`, and audit `events`)
- `queueEngine`: `{ status, activeTaskId, lastUpdatedAt, lastPersistenceError? }`
- `downloads`: `DownloadItem[]` (tagged with explicit `origin: 'imported' | 'simulated' | 'generated'`)
- `importedAssets`: `ImportedMediaAsset[]` (metadata + prompt/scene associations for manually imported local media)
- `settings`: `AppSettings`
- `nextSceneNumber`: monotonic integer for sequential scene numbering

Binary data URLs (manual media imports and `image-to-video` reference images) and diagnostic logs live in IndexedDB (`flow_automation_local_db`) to keep `chrome.storage.local` lightweight and fast.

---

## 6. Security & Messaging Boundary

Every message passing between Side Panel, Background Service Worker, and Content Script must pass `validateExtensionMessage()` in `src/services/messaging/protocol.ts`:

- Verifies `version === 1`, non-empty `id`, allowed `type`, allowed `source`, valid ISO `timestamp`, and payload field types.
- Clients are prevented from forging `STATE_BROADCAST` messages to the background controller.
- All imported text, filenames, and media uploads pass strict allowlist/sanitization helpers (`sanitizeText()`, `sanitizePathSegment()`, `validateImportedMediaFile()`).
- Manifest V3 CSP enforces `script-src 'self'; object-src 'self';`.
