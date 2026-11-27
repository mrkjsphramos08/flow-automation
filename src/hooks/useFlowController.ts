import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackgroundQueueController } from '../background/controller';
import type { MockProviderConfig } from '../providers/mock/adapter';
import { ExtensionMessageBus, type MessageTraceEntry } from '../services/messaging/bus';
import {
  validateExtensionMessage,
  type ExtensionMessagePayloads,
  type ExtensionMessageResponse,
  type ExtensionMessageType,
  type FullAppStatePayload,
} from '../services/messaging/protocol';
import { IndexedDbBinaryStore } from '../services/storage/indexedDb';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type BackgroundConnectionStatus,
  type DownloadItem,
  type ImportedMediaAsset,
  type LogEntry,
  type PromptItem,
  type ProviderCapabilityInfo,
  type ProviderConnectionState,
  type QueueEngineState,
  type QueueTask,
  type RuntimeEnvironment,
} from '../types/domain';
import {
  validateImportedMediaFile,
  validatePromptInput,
  validateSettings,
  type PromptDraftInput,
} from '../types/validation';
import { createId, nowIso } from '../utils/ids';
import { importPromptsFromText } from '../utils/promptParser';

export function detectRuntimeEnvironment(): RuntimeEnvironment {
  if (typeof chrome !== 'undefined' && typeof chrome.runtime?.id === 'string') {
    return 'chrome-extension';
  }
  return 'development-preview';
}

function buildStarterPreviewPrompts(): PromptItem[] {
  const now = nowIso();
  return [
    {
      id: 'prompt_seed_01',
      title: 'Coastal Dawn Aerial Establishing Shot',
      content:
        'Slow cinematic drone push-in over misty basalt sea cliffs at blue hour, gentle Atlantic swell below, natural atmospheric haze, 35mm documentary lens.',
      mode: 'text-to-video',
      aspectRatio: '16:9',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'prompt_seed_02',
      title: 'Ceramic Studio Still Frame',
      content:
        'Overhead studio photograph of hand-thrown dark stoneware vessels on raw linen, soft diffused north window light, subtle matte mineral glaze texture.',
      mode: 'text-to-image',
      aspectRatio: '4:3',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'prompt_seed_03',
      title: 'Rain-Slicked Transit Station Night',
      content:
        'Locked-off medium wide shot of an empty commuter rail platform in light rain, warm tungsten overhead fixtures reflecting on wet concrete, quiet urban stillness.',
      mode: 'text-to-video',
      aspectRatio: '16:9',
      createdAt: now,
      updatedAt: now,
    },
  ];
}

export interface FlowController {
  runtimeEnvironment: RuntimeEnvironment;
  hydrated: boolean;
  stateRevision: number;
  backgroundStatus: BackgroundConnectionStatus;
  backgroundError: string | null;
  reconnectBackground: () => Promise<void>;
  prompts: PromptItem[];
  queueTasks: QueueTask[];
  queueEngine: QueueEngineState;
  downloads: DownloadItem[];
  importedAssets: ImportedMediaAsset[];
  settings: AppSettings;
  connection: ProviderConnectionState;
  capabilities: ProviderCapabilityInfo[];
  logs: LogEntry[];
  messageTraces: MessageTraceEntry[];
  mockConfig: MockProviderConfig;
  feedbackBanner: { tone: 'info' | 'warning' | 'error'; message: string } | null;
  dismissFeedback: () => void;

  // Prompt operations
  addPrompt: (draft: PromptDraftInput) => Promise<{ ok: boolean; errors?: string[] }>;
  updatePrompt: (
    id: string,
    draft: PromptDraftInput,
  ) => Promise<{ ok: boolean; errors?: string[] }>;
  duplicatePrompt: (id: string) => Promise<void>;
  deletePrompt: (id: string) => Promise<void>;
  reorderPrompt: (id: string, direction: 'up' | 'down') => Promise<void>;
  clearPrompts: () => Promise<void>;
  importPrompts: (
    rawText: string,
    format: 'txt' | 'csv',
  ) => Promise<{ importedCount: number; skippedCount: number; warnings: string[] }>;
  storeReferenceImage: (file: File) => Promise<{
    id: string;
    name: string;
    mimeType: string;
    sizeBytes: number;
    storageKey: string;
  }>;

  // Queue operations
  enqueuePrompts: (promptIds: string[]) => Promise<{ addedCount: number; skippedCount: number }>;
  startQueue: () => Promise<void>;
  pauseQueue: () => Promise<void>;
  resumeQueue: () => Promise<void>;
  stopQueue: () => Promise<void>;
  retryTask: (taskId: string) => Promise<void>;
  removeTask: (taskId: string) => Promise<void>;
  clearCompletedTasks: () => Promise<void>;
  reorderPendingTask: (taskId: string, direction: 'up' | 'down') => Promise<void>;

  // Download & Manual Media Import operations
  openDownload: (download: DownloadItem) => Promise<void>;
  showDownloadInFolder: (download: DownloadItem) => Promise<void>;
  importLocalMedia: (
    file: File,
    options?: { promptId?: string; sceneNumber?: number; notes?: string },
  ) => Promise<{ ok: boolean; asset?: ImportedMediaAsset; errors?: string[] }>;
  updateImportedMediaAssociation: (
    assetId: string,
    association: { promptId?: string; sceneNumber?: number; notes?: string },
  ) => Promise<void>;
  removeImportedMedia: (assetId: string) => Promise<void>;
  downloadImportedMedia: (asset: ImportedMediaAsset) => Promise<void>;
  loadAssetPreviewUrl: (storageKey: string) => Promise<string | null>;

  // Settings & diagnostics operations
  updateSettings: (partial: Partial<AppSettings>) => Promise<{ ok: boolean; errors?: string[] }>;
  checkConnection: () => Promise<void>;
  clearLogs: () => Promise<void>;
  clearLocalData: () => Promise<void>;

  // Preview simulation controls
  updateMockConfig: (partial: Partial<MockProviderConfig>) => Promise<void>;
}

interface ClientRuntime {
  bus: ExtensionMessageBus;
  binaryStore: IndexedDbBinaryStore;
  /**
   * Present ONLY in `development-preview` mode.
   * In `chrome-extension` mode, this is strictly `null` so the side panel can never
   * create a competing queue executor against the Manifest V3 background service worker.
   */
  previewBackend: BackgroundQueueController | null;
}

function createClientRuntime(env: RuntimeEnvironment): ClientRuntime {
  const bus = new ExtensionMessageBus();
  const binaryStore = new IndexedDbBinaryStore();

  if (env === 'chrome-extension') {
    return {
      bus,
      binaryStore,
      previewBackend: null,
    };
  }

  // Development Preview hosts the exact same BackgroundQueueController behind ExtensionMessageBus
  const previewBackend = new BackgroundQueueController({
    seedPrompts: buildStarterPreviewPrompts(),
  });
  bus.subscribe((message) => previewBackend.handleMessage(message));

  return {
    bus,
    binaryStore,
    previewBackend,
  };
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Failed to read local media file.'));
    reader.readAsDataURL(file);
  });
}

const DEFAULT_MOCK_CONFIG: MockProviderConfig = {
  scenario: 'normal',
  stepDelayMs: 420,
  pollStepsBeforeComplete: 3,
  projectName: 'Demo Storyboard Project',
};

export function useFlowController(): FlowController {
  const runtimeEnvironment = useMemo(() => detectRuntimeEnvironment(), []);
  const messageSource = runtimeEnvironment === 'chrome-extension' ? 'sidepanel' : 'preview';
  const [runtime] = useState<ClientRuntime>(() => createClientRuntime(runtimeEnvironment));

  const [hydrated, setHydrated] = useState(false);
  const [stateRevision, setStateRevision] = useState(0);
  const [backgroundStatus, setBackgroundStatus] =
    useState<BackgroundConnectionStatus>('connecting');
  const [backgroundError, setBackgroundError] = useState<string | null>(null);

  const [prompts, setPrompts] = useState<PromptItem[]>([]);
  const [queueTasks, setQueueTasks] = useState<QueueTask[]>([]);
  const [queueEngine, setQueueEngine] = useState<QueueEngineState>({
    status: 'idle',
    activeTaskId: null,
    lastUpdatedAt: nowIso(),
  });
  const [downloads, setDownloads] = useState<DownloadItem[]>([]);
  const [importedAssets, setImportedAssets] = useState<ImportedMediaAsset[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [capabilities, setCapabilities] = useState<ProviderCapabilityInfo[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [messageTraces, setMessageTraces] = useState<MessageTraceEntry[]>([]);
  const [mockConfig, setMockConfig] = useState<MockProviderConfig>(() =>
    runtime.previewBackend ? runtime.previewBackend.mockProvider.getConfig() : DEFAULT_MOCK_CONFIG,
  );
  const [feedbackBanner, setFeedbackBanner] = useState<{
    tone: 'info' | 'warning' | 'error';
    message: string;
  } | null>(null);

  const [connection, setConnection] = useState<ProviderConnectionState>(() => ({
    providerId: DEFAULT_APP_SETTINGS.activeProviderId,
    providerName: 'Mock Provider (Local Simulation)',
    health: 'checking',
    connected: false,
    authenticated: false,
    lastCheckedAt: nowIso(),
    message: 'Checking provider connection...',
    pendingBrowserValidation: false,
    simulated: true,
  }));

  const lastAppliedRevisionRef = useRef<number>(0);

  const showFeedback = useCallback((tone: 'info' | 'warning' | 'error', message: string) => {
    setFeedbackBanner({ tone, message });
  }, []);

  const dismissFeedback = useCallback(() => {
    setFeedbackBanner(null);
  }, []);

  /**
   * Reconciles authoritative state snapshots from the background controller.
   * Rejects out-of-order stale revisions unless `force` is true (e.g. after reconnection).
   */
  const applyFullState = useCallback(
    (payload: FullAppStatePayload, options?: { force?: boolean }) => {
      if (!options?.force && payload.revision < lastAppliedRevisionRef.current) {
        return;
      }
      lastAppliedRevisionRef.current = payload.revision;
      setStateRevision(payload.revision);
      setPrompts(payload.prompts);
      setQueueTasks(payload.queueTasks);
      setQueueEngine(payload.queueEngine);
      setDownloads(payload.downloads);
      setImportedAssets(payload.importedAssets);
      setSettings(payload.settings);
      setConnection(payload.connection);
      setCapabilities(payload.capabilities);
      setLogs(payload.logs);
      setBackgroundStatus('connected');
      setBackgroundError(null);
      setHydrated(true);
    },
    [],
  );

  const sendCommand = useCallback(
    async <T extends ExtensionMessageType, TData = unknown>(
      type: T,
      payload: ExtensionMessagePayloads[T],
      options?: { commandId?: string },
    ): Promise<ExtensionMessageResponse<TData>> => {
      const response = await runtime.bus.send<T, TData>(type, messageSource, payload, options);
      if (!response.ok && runtimeEnvironment === 'chrome-extension') {
        const msg = response.error ?? 'Background service worker is unavailable.';
        const looksDisconnected =
          msg.includes('Receiving end does not exist') ||
          msg.includes('No valid acknowledgement') ||
          msg.includes('Failed to communicate') ||
          msg.includes('Extension context invalidated');
        if (looksDisconnected) {
          setBackgroundStatus('disconnected');
          setBackgroundError(msg);
        }
      } else if (response.ok) {
        setBackgroundStatus('connected');
        setBackgroundError(null);
      }
      return response;
    },
    [messageSource, runtime.bus, runtimeEnvironment],
  );

  const requestFullState = useCallback(
    async (options?: { force?: boolean; isMounted?: () => boolean }) => {
      const response = await sendCommand<'GET_FULL_STATE', FullAppStatePayload>('GET_FULL_STATE', {
        clientRevision: lastAppliedRevisionRef.current,
      });

      if (options?.isMounted && !options.isMounted()) {
        return false;
      }

      if (response.ok && response.data) {
        applyFullState(response.data, options);
        return true;
      }

      setBackgroundStatus('disconnected');
      setBackgroundError(
        response.error ?? 'Unable to synchronize state from background service worker.',
      );
      setHydrated(true);
      return false;
    },
    [applyFullState, sendCommand],
  );

  const reconnectBackground = useCallback(async () => {
    setBackgroundStatus('connecting');
    setBackgroundError(null);
    const ok = await requestFullState({ force: true });
    if (ok) {
      showFeedback('info', 'Reconnected to background controller and synchronized latest state.');
    }
  }, [requestFullState, showFeedback]);

  useEffect(() => {
    let active = true;

    const unsubTrace = runtime.bus.onTrace(() => {
      if (!active) {
        return;
      }
      setMessageTraces(runtime.bus.getTraces());
    });

    // Subscribe to STATE_BROADCAST from either preview backend or Chrome runtime
    let unsubBroadcast: (() => void) | null = null;
    if (runtime.previewBackend) {
      unsubBroadcast = runtime.previewBackend.subscribeBroadcast((broadcast) => {
        if (!active) {
          return;
        }
        runtime.bus.recordTrace({
          id: broadcast.id,
          direction: 'inbound',
          type: broadcast.type,
          source: broadcast.source,
          timestamp: broadcast.timestamp,
          summary: `STATE_BROADCAST rev ${broadcast.payload.revision}`,
        });
        applyFullState(broadcast.payload);
      });
    } else if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
      const listener = (rawMessage: unknown) => {
        if (!active) {
          return;
        }
        const validated = validateExtensionMessage(rawMessage);
        if (!validated.valid || validated.message.type !== 'STATE_BROADCAST') {
          return;
        }
        runtime.bus.recordTrace({
          id: validated.message.id,
          direction: 'inbound',
          type: validated.message.type,
          source: validated.message.source,
          timestamp: validated.message.timestamp,
          summary: `STATE_BROADCAST rev ${validated.message.payload.revision}`,
        });
        applyFullState(validated.message.payload);
      };
      chrome.runtime.onMessage.addListener(listener);
      unsubBroadcast = () => chrome.runtime.onMessage.removeListener(listener);
    }

    // Re-sync cleanly when the side panel regains visibility after browser suspension
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void requestFullState({ isMounted: () => active });
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    const syncInitialState = async () => {
      await requestFullState({ force: true, isMounted: () => active });
    };
    void syncInitialState();

    return () => {
      active = false;
      unsubTrace();
      unsubBroadcast?.();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [applyFullState, requestFullState, runtime]);

  const persistPrompts = useCallback(
    async (nextPrompts: PromptItem[]) => {
      const response = await sendCommand<'PROMPTS_SAVE', FullAppStatePayload>('PROMPTS_SAVE', {
        prompts: nextPrompts,
      });
      if (response.ok && response.data) {
        applyFullState(response.data);
      } else if (!response.ok) {
        showFeedback('error', response.error ?? 'Failed to save prompts.');
      }
    },
    [applyFullState, sendCommand, showFeedback],
  );

  const addPrompt = useCallback(
    async (draft: PromptDraftInput) => {
      const validation = validatePromptInput(draft);
      if (!validation.valid || !validation.value) {
        return { ok: false, errors: validation.errors };
      }

      const now = nowIso();
      const created: PromptItem = {
        id: createId('prompt'),
        title: validation.value.title,
        content: validation.value.content,
        mode: validation.value.mode,
        aspectRatio: validation.value.aspectRatio,
        referenceAsset: validation.value.referenceAsset,
        createdAt: now,
        updatedAt: now,
      };

      await persistPrompts([created, ...prompts]);
      return { ok: true };
    },
    [persistPrompts, prompts],
  );

  const updatePrompt = useCallback(
    async (id: string, draft: PromptDraftInput) => {
      const validation = validatePromptInput(draft);
      if (!validation.valid || !validation.value) {
        return { ok: false, errors: validation.errors };
      }

      const next = prompts.map((item) =>
        item.id === id
          ? {
              ...item,
              title: validation.value!.title,
              content: validation.value!.content,
              mode: validation.value!.mode,
              aspectRatio: validation.value!.aspectRatio,
              referenceAsset: validation.value!.referenceAsset,
              updatedAt: nowIso(),
            }
          : item,
      );
      await persistPrompts(next);
      return { ok: true };
    },
    [persistPrompts, prompts],
  );

  const duplicatePrompt = useCallback(
    async (id: string) => {
      const index = prompts.findIndex((p) => p.id === id);
      if (index === -1) {
        return;
      }
      const source = prompts[index];
      const now = nowIso();
      const copy: PromptItem = {
        ...source,
        id: createId('prompt'),
        title: `${source.title} (Copy)`,
        createdAt: now,
        updatedAt: now,
      };
      const next = [...prompts];
      next.splice(index + 1, 0, copy);
      await persistPrompts(next);
    },
    [persistPrompts, prompts],
  );

  const deletePrompt = useCallback(
    async (id: string) => {
      const target = prompts.find((p) => p.id === id);
      if (!target) {
        return;
      }
      if (target.referenceAsset?.storageKey) {
        await runtime.binaryStore.deleteAsset(target.referenceAsset.storageKey);
      }
      await persistPrompts(prompts.filter((p) => p.id !== id));
    },
    [persistPrompts, prompts, runtime.binaryStore],
  );

  const reorderPrompt = useCallback(
    async (id: string, direction: 'up' | 'down') => {
      const index = prompts.findIndex((p) => p.id === id);
      if (index === -1) {
        return;
      }
      const targetIndex = direction === 'up' ? index - 1 : index + 1;
      if (targetIndex < 0 || targetIndex >= prompts.length) {
        return;
      }
      const next = [...prompts];
      const temp = next[index];
      next[index] = next[targetIndex];
      next[targetIndex] = temp;
      await persistPrompts(next);
    },
    [persistPrompts, prompts],
  );

  const clearPrompts = useCallback(async () => {
    await persistPrompts([]);
  }, [persistPrompts]);

  const importPrompts = useCallback(
    async (rawText: string, format: 'txt' | 'csv') => {
      const parsed = importPromptsFromText(rawText, format, {
        mode: settings.defaultMode,
        aspectRatio: settings.defaultAspectRatio,
      });

      if (parsed.prompts.length > 0) {
        const now = nowIso();
        const createdItems: PromptItem[] = parsed.prompts.map((draft) => ({
          id: createId('prompt'),
          title: draft.title,
          content: draft.content,
          mode: draft.mode,
          aspectRatio: draft.aspectRatio,
          createdAt: now,
          updatedAt: now,
        }));
        await persistPrompts([...createdItems, ...prompts]);
      }

      return {
        importedCount: parsed.prompts.length,
        skippedCount: parsed.skippedCount,
        warnings: parsed.warnings,
      };
    },
    [persistPrompts, prompts, settings.defaultAspectRatio, settings.defaultMode],
  );

  const storeReferenceImage = useCallback(
    async (file: File) => {
      const dataUrl = await readFileAsDataUrl(file);
      const storageKey = createId('ref');
      await runtime.binaryStore.saveAsset({
        key: storageKey,
        name: file.name,
        mimeType: file.type || 'image/png',
        dataUrl,
        sizeBytes: file.size,
        createdAt: nowIso(),
      });
      return {
        id: createId('asset'),
        name: file.name,
        mimeType: file.type || 'image/png',
        sizeBytes: file.size,
        storageKey,
      };
    },
    [runtime.binaryStore],
  );

  const enqueuePrompts = useCallback(
    async (promptIds: string[]) => {
      if (promptIds.length === 0) {
        return { addedCount: 0, skippedCount: 0 };
      }
      const response = await sendCommand<
        'QUEUE_ENQUEUE_PROMPTS',
        { addedCount: number; skippedCount: number; state: FullAppStatePayload }
      >('QUEUE_ENQUEUE_PROMPTS', { promptIds });

      if (!response.ok || !response.data) {
        showFeedback('error', response.error ?? 'Failed to enqueue prompts.');
        return { addedCount: 0, skippedCount: 0 };
      }

      applyFullState(response.data.state);

      if (response.data.addedCount === 0 && response.data.skippedCount > 0) {
        showFeedback(
          'warning',
          'Selected prompt(s) already exist as active tasks in the queue (duplicates prevented).',
        );
      } else if (response.data.skippedCount > 0) {
        showFeedback(
          'info',
          `Added ${response.data.addedCount} task(s) to queue. Skipped ${response.data.skippedCount} duplicate(s).`,
        );
      } else if (response.data.addedCount > 0) {
        showFeedback('info', `Added ${response.data.addedCount} task(s) to the generation queue.`);
      }

      return {
        addedCount: response.data.addedCount,
        skippedCount: response.data.skippedCount,
      };
    },
    [applyFullState, sendCommand, showFeedback],
  );

  const startQueue = useCallback(async () => {
    const res = await sendCommand<'QUEUE_START', FullAppStatePayload>('QUEUE_START', {});
    if (res.ok && res.data) {
      applyFullState(res.data);
    } else if (!res.ok) {
      showFeedback('error', res.error ?? 'Unable to start queue.');
    }
  }, [applyFullState, sendCommand, showFeedback]);

  const pauseQueue = useCallback(async () => {
    const res = await sendCommand<'QUEUE_PAUSE', FullAppStatePayload>('QUEUE_PAUSE', {});
    if (res.ok && res.data) {
      applyFullState(res.data);
    } else if (!res.ok) {
      showFeedback('error', res.error ?? 'Unable to pause queue.');
    }
  }, [applyFullState, sendCommand, showFeedback]);

  const resumeQueue = useCallback(async () => {
    const res = await sendCommand<'QUEUE_RESUME', FullAppStatePayload>('QUEUE_RESUME', {});
    if (res.ok && res.data) {
      applyFullState(res.data);
    } else if (!res.ok) {
      showFeedback('error', res.error ?? 'Unable to resume queue.');
    }
  }, [applyFullState, sendCommand, showFeedback]);

  const stopQueue = useCallback(async () => {
    const res = await sendCommand<'QUEUE_STOP', FullAppStatePayload>('QUEUE_STOP', {});
    if (res.ok && res.data) {
      applyFullState(res.data);
    } else if (!res.ok) {
      showFeedback('error', res.error ?? 'Unable to stop queue.');
    }
  }, [applyFullState, sendCommand, showFeedback]);

  const retryTask = useCallback(
    async (taskId: string) => {
      const res = await sendCommand<'QUEUE_RETRY_TASK', FullAppStatePayload>('QUEUE_RETRY_TASK', {
        taskId,
      });
      if (res.ok && res.data) {
        applyFullState(res.data);
      } else if (!res.ok) {
        showFeedback('warning', res.error ?? 'Task could not be retried.');
      }
    },
    [applyFullState, sendCommand, showFeedback],
  );

  const removeTask = useCallback(
    async (taskId: string) => {
      const res = await sendCommand<'QUEUE_REMOVE_TASK', FullAppStatePayload>('QUEUE_REMOVE_TASK', {
        taskId,
      });
      if (res.ok && res.data) {
        applyFullState(res.data);
      } else if (!res.ok) {
        showFeedback('warning', res.error ?? 'Task could not be removed.');
      }
    },
    [applyFullState, sendCommand, showFeedback],
  );

  const clearCompletedTasks = useCallback(async () => {
    const res = await sendCommand<
      'QUEUE_CLEAR_COMPLETED',
      { removed: number; state: FullAppStatePayload }
    >('QUEUE_CLEAR_COMPLETED', {});
    if (res.ok && res.data) {
      applyFullState(res.data.state);
    }
  }, [applyFullState, sendCommand]);

  const reorderPendingTask = useCallback(
    async (taskId: string, direction: 'up' | 'down') => {
      const res = await sendCommand<
        'QUEUE_REORDER_TASK',
        { moved: boolean; state: FullAppStatePayload }
      >('QUEUE_REORDER_TASK', { taskId, direction });
      if (res.ok && res.data) {
        applyFullState(res.data.state);
      }
    },
    [applyFullState, sendCommand],
  );

  const openDownload = useCallback(
    async (download: DownloadItem) => {
      const res = await sendCommand<'DOWNLOAD_OPEN_FILE', { supported: boolean; message: string }>(
        'DOWNLOAD_OPEN_FILE',
        { downloadId: download.id },
      );
      if (res.ok && res.data) {
        showFeedback(res.data.supported ? 'info' : 'warning', res.data.message);
      } else {
        showFeedback('warning', res.error ?? 'Unable to open downloaded file.');
      }
    },
    [sendCommand, showFeedback],
  );

  const showDownloadInFolder = useCallback(
    async (download: DownloadItem) => {
      const res = await sendCommand<
        'DOWNLOAD_SHOW_IN_FOLDER',
        { supported: boolean; message: string }
      >('DOWNLOAD_SHOW_IN_FOLDER', { downloadId: download.id });
      if (res.ok && res.data) {
        showFeedback(res.data.supported ? 'info' : 'warning', res.data.message);
      } else {
        showFeedback('warning', res.error ?? 'Unable to reveal containing folder.');
      }
    },
    [sendCommand, showFeedback],
  );

  const importLocalMedia = useCallback(
    async (
      file: File,
      options?: { promptId?: string; sceneNumber?: number; notes?: string },
    ): Promise<{ ok: boolean; asset?: ImportedMediaAsset; errors?: string[] }> => {
      const validation = validateImportedMediaFile({
        name: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        sceneNumber: options?.sceneNumber,
        notes: options?.notes,
      });

      if (!validation.valid || !validation.value) {
        return { ok: false, errors: validation.errors };
      }

      const dataUrl = await readFileAsDataUrl(file);
      const storageKey = createId('media');
      const now = nowIso();

      await runtime.binaryStore.saveAsset({
        key: storageKey,
        name: validation.value.sanitizedName,
        mimeType: validation.value.mimeType,
        dataUrl,
        sizeBytes: validation.value.sizeBytes,
        createdAt: now,
      });

      const linkedPrompt = options?.promptId
        ? prompts.find((p) => p.id === options.promptId)
        : undefined;

      const asset: ImportedMediaAsset = {
        id: createId('imp'),
        name: validation.value.sanitizedName,
        originalFilename: validation.value.originalFilename,
        mediaType: validation.value.mediaType,
        mimeType: validation.value.mimeType,
        sizeBytes: validation.value.sizeBytes,
        storageKey,
        origin: 'imported',
        promptId: linkedPrompt?.id,
        promptTitle: linkedPrompt?.title,
        sceneNumber: validation.value.sceneNumber,
        notes: validation.value.notes,
        createdAt: now,
        updatedAt: now,
      };

      const res = await sendCommand<'IMPORTED_ASSETS_SAVE', FullAppStatePayload>(
        'IMPORTED_ASSETS_SAVE',
        { importedAssets: [asset, ...importedAssets] },
      );

      if (!res.ok || !res.data) {
        await runtime.binaryStore.deleteAsset(storageKey);
        return { ok: false, errors: [res.error ?? 'Failed to persist imported media metadata.'] };
      }

      applyFullState(res.data);
      showFeedback('info', `Imported local ${asset.mediaType}: ${asset.name}.`);
      return { ok: true, asset };
    },
    [applyFullState, importedAssets, prompts, runtime.binaryStore, sendCommand, showFeedback],
  );

  const updateImportedMediaAssociation = useCallback(
    async (
      assetId: string,
      association: { promptId?: string; sceneNumber?: number; notes?: string },
    ) => {
      const linkedPrompt = association.promptId
        ? prompts.find((p) => p.id === association.promptId)
        : undefined;

      const next = importedAssets.map((asset) =>
        asset.id === assetId
          ? {
              ...asset,
              promptId: linkedPrompt?.id,
              promptTitle: linkedPrompt?.title,
              sceneNumber: association.sceneNumber,
              notes: association.notes,
              updatedAt: nowIso(),
            }
          : asset,
      );

      const res = await sendCommand<'IMPORTED_ASSETS_SAVE', FullAppStatePayload>(
        'IMPORTED_ASSETS_SAVE',
        { importedAssets: next },
      );
      if (res.ok && res.data) {
        applyFullState(res.data);
      }
    },
    [applyFullState, importedAssets, prompts, sendCommand],
  );

  const removeImportedMedia = useCallback(
    async (assetId: string) => {
      const target = importedAssets.find((a) => a.id === assetId);
      if (!target) {
        return;
      }
      const next = importedAssets.filter((a) => a.id !== assetId);
      const res = await sendCommand<'IMPORTED_ASSETS_SAVE', FullAppStatePayload>(
        'IMPORTED_ASSETS_SAVE',
        { importedAssets: next },
      );
      if (res.ok && res.data) {
        await runtime.binaryStore.deleteAsset(target.storageKey);
        applyFullState(res.data);
        showFeedback('info', `Removed imported media "${target.name}".`);
      } else if (!res.ok) {
        showFeedback('error', res.error ?? 'Unable to remove imported media.');
      }
    },
    [applyFullState, importedAssets, runtime.binaryStore, sendCommand, showFeedback],
  );

  const downloadImportedMedia = useCallback(
    async (asset: ImportedMediaAsset) => {
      const stored = await runtime.binaryStore.getAsset(asset.storageKey);
      const res = await sendCommand<'DOWNLOAD_LOCAL_ASSET', DownloadItem>('DOWNLOAD_LOCAL_ASSET', {
        assetId: asset.id,
        dataUrl: stored?.dataUrl,
      });

      if (res.ok && res.data) {
        showFeedback('info', `Saved "${res.data.filename}" to ${res.data.relativePath}.`);
      } else {
        showFeedback(
          'warning',
          res.error ??
            'Exporting local media via Chrome Downloads API requires native Chrome Extension mode.',
        );
      }
    },
    [runtime.binaryStore, sendCommand, showFeedback],
  );

  const loadAssetPreviewUrl = useCallback(
    async (storageKey: string): Promise<string | null> => {
      const record = await runtime.binaryStore.getAsset(storageKey);
      return record?.dataUrl ?? null;
    },
    [runtime.binaryStore],
  );

  const updateSettings = useCallback(
    async (partial: Partial<AppSettings>) => {
      const localCheck = validateSettings(partial, settings);
      if (!localCheck.valid) {
        return { ok: false, errors: localCheck.errors };
      }

      const res = await sendCommand<'SETTINGS_UPDATE', FullAppStatePayload>('SETTINGS_UPDATE', {
        partial,
      });

      if (!res.ok || !res.data) {
        return { ok: false, errors: [res.error ?? 'Unable to save settings.'] };
      }

      applyFullState(res.data);
      return { ok: true };
    },
    [applyFullState, sendCommand, settings],
  );

  const checkConnection = useCallback(async () => {
    const res = await sendCommand<'CHECK_PROVIDER_CONNECTION', ProviderConnectionState>(
      'CHECK_PROVIDER_CONNECTION',
      { providerId: settings.activeProviderId },
    );
    if (res.ok && res.data) {
      setConnection(res.data);
    } else if (!res.ok) {
      showFeedback('error', res.error ?? 'Failed to check provider connection.');
    }
  }, [sendCommand, settings.activeProviderId, showFeedback]);

  const clearLogs = useCallback(async () => {
    const res = await sendCommand<'LOGS_CLEAR', FullAppStatePayload>('LOGS_CLEAR', {});
    if (res.ok && res.data) {
      applyFullState(res.data);
    }
  }, [applyFullState, sendCommand]);

  const clearLocalData = useCallback(async () => {
    const res = await sendCommand<'CLEAR_LOCAL_DATA', FullAppStatePayload>('CLEAR_LOCAL_DATA', {});
    if (res.ok && res.data) {
      await runtime.binaryStore.clearAll();
      applyFullState(res.data, { force: true });
      showFeedback(
        'info',
        'All local prompts, queue history, downloads, imported media, and logs have been cleared.',
      );
    } else if (!res.ok) {
      showFeedback('error', res.error ?? 'Failed to clear local data.');
    }
  }, [applyFullState, runtime.binaryStore, sendCommand, showFeedback]);

  const updateMockConfig = useCallback(
    async (partial: Partial<MockProviderConfig>) => {
      if (!runtime.previewBackend) {
        return;
      }
      const next = await runtime.previewBackend.updateMockConfig(partial);
      setMockConfig(next);
    },
    [runtime.previewBackend],
  );

  return {
    runtimeEnvironment,
    hydrated,
    stateRevision,
    backgroundStatus,
    backgroundError,
    reconnectBackground,
    prompts,
    queueTasks,
    queueEngine,
    downloads,
    importedAssets,
    settings,
    connection,
    capabilities,
    logs,
    messageTraces,
    mockConfig,
    feedbackBanner,
    dismissFeedback,
    addPrompt,
    updatePrompt,
    duplicatePrompt,
    deletePrompt,
    reorderPrompt,
    clearPrompts,
    importPrompts,
    storeReferenceImage,
    enqueuePrompts,
    startQueue,
    pauseQueue,
    resumeQueue,
    stopQueue,
    retryTask,
    removeTask,
    clearCompletedTasks,
    reorderPendingTask,
    openDownload,
    showDownloadInFolder,
    importLocalMedia,
    updateImportedMediaAssociation,
    removeImportedMedia,
    downloadImportedMedia,
    loadAssetPreviewUrl,
    updateSettings,
    checkConnection,
    clearLogs,
    clearLocalData,
    updateMockConfig,
  };
}
