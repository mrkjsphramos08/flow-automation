import { defineBackground } from 'wxt/utils/define-background';
import { BackgroundQueueController } from '../src/background/controller';
import type { QueueTickScheduler } from '../src/features/queue/engine';
import type { ExtensionMessageResponse } from '../src/services/messaging/protocol';

const QUEUE_ALARM_NAME = 'flow_automation_queue_tick';

/**
 * Manifest V3-compliant scheduler combining short bounded in-memory delays with
 * `chrome.alarms` fallback so service worker suspension never stalls an active queue.
 *
 * Alarm callbacks are routed through `controller.handleAlarmTick()` at the top-level
 * service worker registration so waking from a cold suspension always hydrates first.
 */
class ManifestV3QueueScheduler implements QueueTickScheduler {
  private timer: ReturnType<typeof setTimeout> | null = null;

  schedule(delayMs: number, callback: () => void): void {
    this.cancel();

    // Short bounded timeout while the service worker is actively awake
    if (delayMs < 25_000) {
      this.timer = setTimeout(
        () => {
          this.timer = null;
          callback();
        },
        Math.max(0, delayMs),
      );
    }

    // Always register a Chrome alarm fallback so MV3 suspension cannot strand a running queue
    if (typeof chrome !== 'undefined' && chrome.alarms?.create) {
      const delayInMinutes = Math.max(0.5, delayMs / 60_000);
      chrome.alarms.create(QUEUE_ALARM_NAME, { delayInMinutes });
    }
  }

  cancel(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (typeof chrome !== 'undefined' && chrome.alarms?.clear) {
      void chrome.alarms.clear(QUEUE_ALARM_NAME);
    }
  }
}

export default defineBackground(() => {
  const scheduler = new ManifestV3QueueScheduler();

  const controller = new BackgroundQueueController({
    scheduler,
    onBroadcast: (broadcast) => {
      if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
        return;
      }
      chrome.runtime.sendMessage(broadcast).catch(() => {
        // No side panel client is currently open; safe to ignore
      });
    },
  });

  // Enable clicking the toolbar icon to open the Chrome Side Panel directly
  if (typeof chrome !== 'undefined' && chrome.sidePanel?.setPanelBehavior) {
    void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {
      // Ignore if unsupported in browser version
    });
  }

  // Hydrate persistent state and reconcile interrupted tasks/downloads on worker load
  void controller.ensureInitialized().catch((err) => {
    controller.logger.error('background', `Startup hydration failed: ${String(err)}`);
  });

  // Register MV3 lifecycle listeners synchronously at top level
  if (typeof chrome !== 'undefined' && chrome.runtime?.onInstalled) {
    chrome.runtime.onInstalled.addListener(() => {
      void controller.ensureInitialized();
    });
  }

  if (typeof chrome !== 'undefined' && chrome.runtime?.onStartup) {
    chrome.runtime.onStartup.addListener(() => {
      void controller.rehydrate();
    });
  }

  if (typeof chrome !== 'undefined' && chrome.alarms?.onAlarm) {
    chrome.alarms.onAlarm.addListener((alarm) => {
      if (alarm.name === QUEUE_ALARM_NAME) {
        void controller.handleAlarmTick();
      }
    });
  }

  if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener(
      (
        rawMessage: unknown,
        _sender: chrome.runtime.MessageSender,
        sendResponse: (response: ExtensionMessageResponse) => void,
      ) => {
        void controller
          .handleRawMessage(rawMessage)
          .then((response) => {
            sendResponse(response);
          })
          .catch((err) => {
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            });
          });

        return true; // Keep message channel open for async response
      },
    );
  }
});
