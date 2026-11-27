import { describe, expect, it } from 'vitest';
import {
  MediaDownloadManager,
  type ChromeDownloadsBridge,
} from '../src/features/downloads/downloadManager';
import {
  DEFAULT_APP_SETTINGS,
  type GeneratedMediaOutput,
  type QueueTask,
} from '../src/types/domain';
import { nowIso } from '../src/utils/ids';

function makeTask(): QueueTask {
  const ts = nowIso();
  return {
    id: 'task_dl_1',
    promptId: 'prompt_1',
    promptTitle: 'Harbor Fog',
    promptContent: 'Fog rolling over quiet harbor at dawn',
    mode: 'text-to-image',
    aspectRatio: '16:9',
    providerId: 'google-flow',
    providerOptions: { providerId: 'google-flow' },
    status: 'downloading',
    attemptCount: 1,
    maxRetries: 2,
    submissionUncertain: false,
    progressPercent: 95,
    outputs: [],
    events: [],
    sceneNumber: 1,
    projectName: 'Harbor Film',
    createdAt: ts,
    updatedAt: ts,
  };
}

describe('MediaDownloadManager', () => {
  it('waits for explicit Chrome browser completion confirmation before reporting completed', async () => {
    const statesObserved: string[] = [];
    const bridge: ChromeDownloadsBridge = {
      isAvailable: () => true,
      startDownload: async () => 42,
      waitForCompletion: async () => ({
        status: 'completed',
        bytesReceived: 512_000,
        totalBytes: 512_000,
      }),
      openFile: async () => true,
      showInFolder: async () => true,
    };

    const manager = new MediaDownloadManager({ bridge });
    const output: GeneratedMediaOutput = {
      id: 'out_1',
      mediaType: 'image',
      mimeType: 'image/png',
      url: 'https://labs.google/example/output.png',
      simulated: false,
    };

    const result = await manager.downloadOutput({
      task: makeTask(),
      output,
      settings: DEFAULT_APP_SETTINGS,
      existingDownloads: [],
      onProgress: (item) => {
        statesObserved.push(item.status);
      },
    });

    expect(statesObserved).toEqual(['queued', 'in_progress', 'completed']);
    expect(result.status).toBe('completed');
    expect(result.chromeDownloadId).toBe(42);
    expect(result.relativePath).toBe('Flow Automation/Harbor Film/images/scene_001.png');
  });

  it('reports failed status when browser interrupts download', async () => {
    const bridge: ChromeDownloadsBridge = {
      isAvailable: () => true,
      startDownload: async () => 77,
      waitForCompletion: async () => ({
        status: 'failed',
        error: 'NETWORK_FAILED',
      }),
      openFile: async () => false,
      showInFolder: async () => false,
    };

    const manager = new MediaDownloadManager({ bridge });
    const result = await manager.downloadOutput({
      task: makeTask(),
      output: {
        id: 'out_2',
        mediaType: 'video',
        mimeType: 'video/mp4',
        url: 'https://labs.google/example/clip.mp4',
        simulated: false,
      },
      settings: DEFAULT_APP_SETTINGS,
      existingDownloads: [],
    });

    expect(result.status).toBe('failed');
    expect(result.error).toBe('NETWORK_FAILED');
  });

  it('labels simulated outputs as simulated and never misrepresents them as real browser downloads', async () => {
    const manager = new MediaDownloadManager();
    const result = await manager.downloadOutput({
      task: { ...makeTask(), providerId: 'mock' },
      output: {
        id: 'out_sim',
        mediaType: 'image',
        mimeType: 'image/png',
        url: 'data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C/svg%3E',
        simulated: true,
      },
      settings: DEFAULT_APP_SETTINGS,
      existingDownloads: [],
    });

    expect(result.status).toBe('simulated');
    expect(result.simulated).toBe(true);
    expect(result.origin).toBe('simulated');
    const openRes = await manager.openDownloadedFile(result);
    expect(openRes.supported).toBe(false);
  });

  it('reconciles in-progress downloads after service worker restart across complete, cancelled, and interrupted states', async () => {
    const ts = nowIso();
    const bridge: ChromeDownloadsBridge = {
      isAvailable: () => true,
      startDownload: async () => 1,
      waitForCompletion: async () => ({ status: 'completed' }),
      queryDownload: async (downloadId) => {
        if (downloadId === 101) {
          return { state: 'complete', bytesReceived: 900_000, totalBytes: 900_000 };
        }
        if (downloadId === 102) {
          return { state: 'interrupted', error: 'USER_CANCELED' };
        }
        return { state: 'missing', error: 'Download removed from browser history.' };
      },
      openFile: async () => true,
      showInFolder: async () => true,
    };

    const manager = new MediaDownloadManager({ bridge });
    const { downloads, changed } = await manager.reconcileInProgressDownloads([
      {
        id: 'dl_1',
        taskId: 't1',
        promptTitle: 'Shot 1',
        providerId: 'google-flow',
        mediaType: 'image',
        mimeType: 'image/png',
        filename: 'scene_001.png',
        relativePath: 'Flow Automation/Project/images/scene_001.png',
        chromeDownloadId: 101,
        status: 'in_progress',
        simulated: false,
        origin: 'generated',
        createdAt: ts,
      },
      {
        id: 'dl_2',
        taskId: 't2',
        promptTitle: 'Shot 2',
        providerId: 'google-flow',
        mediaType: 'video',
        mimeType: 'video/mp4',
        filename: 'scene_002.mp4',
        relativePath: 'Flow Automation/Project/videos/scene_002.mp4',
        chromeDownloadId: 102,
        status: 'in_progress',
        simulated: false,
        origin: 'generated',
        createdAt: ts,
      },
      {
        id: 'dl_3',
        taskId: 't3',
        promptTitle: 'Shot 3',
        providerId: 'google-flow',
        mediaType: 'video',
        mimeType: 'video/mp4',
        filename: 'scene_003.mp4',
        relativePath: 'Flow Automation/Project/videos/scene_003.mp4',
        chromeDownloadId: 103,
        status: 'in_progress',
        simulated: false,
        origin: 'generated',
        createdAt: ts,
      },
    ]);

    expect(changed).toBe(true);
    expect(downloads[0].status).toBe('completed');
    expect(downloads[0].bytesReceived).toBe(900_000);
    expect(downloads[1].status).toBe('cancelled');
    expect(downloads[2].status).toBe('failed');
  });

  it('exports local imported assets via Chrome Downloads with deduplicated safe paths and fails honestly when API unavailable', async () => {
    const ts = nowIso();
    const startedFilenames: string[] = [];
    const bridge: ChromeDownloadsBridge = {
      isAvailable: () => true,
      startDownload: async (opts) => {
        startedFilenames.push(opts.filename);
        return 501;
      },
      waitForCompletion: async () => ({
        status: 'completed',
        bytesReceived: 12_345,
        totalBytes: 12_345,
      }),
      openFile: async () => true,
      showInFolder: async () => true,
    };

    const asset = {
      id: 'imp_dl_1',
      name: 'bad:name*clip.png',
      originalFilename: 'bad:name*clip.png',
      mediaType: 'image' as const,
      mimeType: 'image/png',
      sizeBytes: 12_345,
      storageKey: 'media_501',
      origin: 'imported' as const,
      sceneNumber: 1,
      promptTitle: 'Harbor Fog',
      createdAt: ts,
      updatedAt: ts,
    };

    const manager = new MediaDownloadManager({ bridge });
    const first = await manager.downloadLocalAsset({
      asset,
      dataUrl: 'data:image/png;base64,AA==',
      settings: DEFAULT_APP_SETTINGS,
      existingDownloads: [],
    });

    expect(first.status).toBe('completed');
    expect(first.origin).toBe('imported');
    expect(first.simulated).toBe(false);
    expect(first.chromeDownloadId).toBe(501);

    // Duplicate path must uniquify with zero-padded _02
    const second = await manager.downloadLocalAsset({
      asset,
      dataUrl: 'data:image/png;base64,AA==',
      settings: DEFAULT_APP_SETTINGS,
      existingDownloads: [first],
    });
    expect(second.relativePath).not.toBe(first.relativePath);
    expect(second.filename).toContain('_02');
    expect(startedFilenames).toHaveLength(2);

    // When Chrome Downloads API is unavailable (e.g., preview browser), must report failed rather than fake completion
    const unavailableManager = new MediaDownloadManager();
    const failed = await unavailableManager.downloadLocalAsset({
      asset,
      dataUrl: 'data:image/png;base64,AA==',
      settings: DEFAULT_APP_SETTINGS,
      existingDownloads: [],
    });
    expect(failed.status).toBe('failed');
    expect(failed.simulated).toBe(false);
    expect(failed.error).toContain('unavailable');
  });
});
