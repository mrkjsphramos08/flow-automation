# Native Chrome Extension Verification Guide — Flow Automation

This document separates what has been verified inside the automated build and test environment from what requires manual verification in a desktop Chrome browser with the unpacked Manifest V3 extension loaded.

## 1. Environment Capability & Honesty Boundary

The automated build environment contains `chrome-headless-shell` (`chromium_headless_shell`), not a full desktop Chrome/Chromium binary. Because `chrome-headless-shell` does not support `--load-extension` or native `chrome.sidePanel` / `chrome.alarms` / `chrome.downloads` service worker execution:

- **Automated in container (Verified)**:
  - WXT Manifest V3 production bundle compilation (`npm run build:extension` -> `.output/chrome-mv3/`).
  - Manifest V3 structure and permissions inspection (`.output/chrome-mv3/manifest.json`).
  - TypeScript strict type checking, ESLint validation, Prettier formatting checks, and Vite web preview build.
  - Automated Vitest unit and integration suite covering:
    - Authoritative `BackgroundQueueController` single-owner queue execution and serialized command handling.
    - Duplicate `commandId` deduplication and idempotent command acknowledgement.
    - Simultaneous `QUEUE_START` requests from multiple side-panel clients without spawning duplicate runners.
    - Multi-client `STATE_BROADCAST` fanout with monotonic `revision` ordering and stale revision rejection.
    - Side-panel close and reopen resynchronization via `GET_FULL_STATE`.
    - Duplicate MV3 alarm tick suppression.
    - Simulated MV3 service worker restart recovery (`in_progress` download reconciliation + uncertain `submitting` tasks transitioning to `requires_attention`).
    - Malformed and forged client message rejection (`STATE_BROADCAST` sent from a client is rejected).
    - Persistence write failure handling (engine pauses safely and exposes `lastPersistenceError`).
    - Local cancellation honesty (`externalCancellationUnconfirmed: true` when an external provider job exists).
    - Manual local media import validation, IndexedDB persistence, cleanup on removal, and local export via `ChromeDownloadsBridge`.
  - Real-browser Playwright inspection of the shared `<SidePanelApp />` UI in Development Preview (`http://localhost:3000`).

- **Pending manual verification in desktop Chrome (Not Verified in Container)**:
  - Loading `.output/chrome-mv3` unpacked via `chrome://extensions`.
  - Native Chrome `chrome.sidePanel` opening via toolbar action click.
  - Live Chrome MV3 service worker suspension (~30s idle) and automatic wake-up via `chrome.alarms`.
  - Opening two concurrent side panels in separate Chrome windows and verifying real `chrome.runtime.sendMessage` synchronization.
  - Native `chrome.downloads.download`, `chrome.downloads.open`, and `chrome.downloads.show` interacting with the local OS filesystem and Downloads directory.
  - Live content script injection and read-only DOM/session inspection on `https://labs.google/fx/tools/flow` in an authenticated browser profile.

---

## 2. Build Artifact Verification (`.output/chrome-mv3/`)

Run:

```bash
npm run build:extension
```

Verify that `.output/chrome-mv3/` contains:

- `manifest.json` (Manifest V3, `background.service_worker`, `side_panel.default_path`, `content_scripts` matching `https://labs.google/fx/tools/flow*`, permissions `sidePanel`, `storage`, `downloads`, `alarms`, and host permissions `https://labs.google/fx/tools/flow*`).
- `background.js` (compiled service worker mounting `BackgroundQueueController` and top-level MV3 listeners).
- `sidepanel.html` and compiled React assets.
- `content-scripts/content.js` (read-only Google Flow page observer).

No remote code URLs, no API keys, no Firebase/Supabase SDKs, and no cookie-reading permissions (`cookies`) should exist in `manifest.json`.

---

## 3. Desktop Chrome Manual Verification Checklist

Perform the following checks in desktop Google Chrome (v120+) after running `npm run build:extension`.

### 3.1 Installation & Side Panel Launch

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select `.output/chrome-mv3`.
3. Confirm the extension loads with zero manifest errors and zero service worker startup errors in **Inspect views -> service worker**.
4. Click the **Flow Automation** toolbar icon and confirm the Chrome Side Panel opens displaying **Native Extension** in the header strip (not _Development Preview_).

### 3.2 Authoritative Background Queue & Multi-Panel Sync

1. Open a second Chrome window and open the **Flow Automation** side panel in both windows.
2. In Window A, add a prompt in **Prompts** and click **Add to Queue**.
3. Confirm Window B immediately reflects the new prompt and queued task via `STATE_BROADCAST` without manual refresh.
4. Click **Start** in Window A (or rapidly click **Start** in both windows).
5. Confirm only one sequential execution runs, both panels track the same progress/status, and the service worker console logs no competing runner errors.

### 3.3 Side Panel Close / Reopen Reconnection

1. Start a multi-item mock queue in the side panel.
2. Close the side panel while a task is `running`.
3. Wait 5–10 seconds, then reopen the side panel.
4. Confirm the panel resynchronizes cleanly via `GET_FULL_STATE` and reflects completed/running tasks accurately without restarting or duplicating tasks.

### 3.4 MV3 Service Worker Suspension & Restart Recovery

1. With a mock queue running or queued, open `chrome://serviceworker-internals` (or DevTools -> Application -> Service Workers) and stop the Flow Automation service worker.
2. Confirm the alarm (`flow-automation-queue-tick`) wakes the service worker or reopening the side panel triggers `reconcileOnStartup()`.
3. Confirm:
   - Tasks that were interrupted during `submitting` transition safely to `requires_attention` (never auto-retried blindly).
   - Interrupted `in_progress` downloads reconcile against `chrome.downloads.search` (`completed`, `failed`, or `interrupted`).

### 3.5 Manual Local Media Import & Native Chrome Downloads Export

1. Navigate to the **Downloads** tab and expand **Import Media**.
2. Select a valid local PNG/JPEG/WebP image or MP4/WebM video (under 25 MB), optionally associate it with a prompt and scene number, and click **Import**.
3. Confirm the asset renders with an **Imported media** provenance label and live thumbnail/video preview.
4. Close and reopen the side panel (or reload the extension) and confirm the imported asset and preview persist via `chrome.storage.local` + IndexedDB.
5. Click **Export** on the imported asset and confirm Chrome saves the file under `flow-automation/imports/...` via `chrome.downloads.download`, handles duplicate filenames safely (`_02`, `_03`), and transitions to `completed` only after browser confirmation.
6. Confirm **Open** and **Show in Folder** work for the exported file.
7. Click **Remove** on the imported asset and confirm both metadata and IndexedDB binary blob are cleaned up.

### 3.6 Google Flow Tab Detection (Read-Only)

1. Open `https://labs.google/fx/tools/flow` in a Chrome tab.
2. In **Settings**, switch or inspect the **Google Flow** provider status.
3. Confirm the extension detects the tab and reports honest capability flags (live generation remains explicitly disabled until an approved integration path is verified).
4. Confirm no cookies, session tokens, or private credentials are accessed or logged.

### 3.7 Diagnostics & Error Visibility

1. In **Settings -> Diagnostics**, confirm events are logged locally with clear severity levels and timestamps.
2. If the service worker is temporarily unreachable or reloaded, confirm the side panel surfaces a clear **Background connection error** banner with a working **Reconnect** button instead of silently mutating local state.
