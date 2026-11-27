import type {
  AppSettings,
  DownloadItem,
  GeneratedMediaOutput,
  ImportedMediaAsset,
  QueueTask,
} from '../../types/domain';
import { buildDownloadRelativePath, deduplicateRelativePath } from '../../utils/filenameTemplate';
import { createId, nowIso } from '../../utils/ids';
import type { DiagnosticsLogger } from '../../services/logging/logger';

export interface ChromeDownloadQueryResult {
  state: 'in_progress' | 'complete' | 'interrupted' | 'missing';
  bytesReceived?: number;
  totalBytes?: number;
  error?: string;
}

export interface ChromeDownloadsBridge {
  isAvailable(): boolean;
  startDownload(options: {
    url: string;
    filename: string;
    conflictAction: 'uniquify' | 'overwrite' | 'prompt';
  }): Promise<number>;
  waitForCompletion(
    downloadId: number,
    timeoutMs?: number,
  ): Promise<{
    status: 'completed' | 'failed' | 'cancelled';
    bytesReceived?: number;
    totalBytes?: number;
    error?: string;
  }>;
  queryDownload?: (downloadId: number) => Promise<ChromeDownloadQueryResult>;
  openFile(downloadId: number): Promise<boolean>;
  showInFolder(downloadId: number): Promise<boolean>;
}

class NativeChromeDownloadsBridge implements ChromeDownloadsBridge {
  isAvailable(): boolean {
    return (
      typeof chrome !== 'undefined' &&
      typeof chrome.downloads !== 'undefined' &&
      typeof chrome.downloads.download === 'function'
    );
  }

  async startDownload(options: {
    url: string;
    filename: string;
    conflictAction: 'uniquify' | 'overwrite' | 'prompt';
  }): Promise<number> {
    if (!this.isAvailable()) {
      throw new Error('Chrome Downloads API is not available in this environment.');
    }
    const downloadId = await chrome.downloads.download({
      url: options.url,
      filename: options.filename,
      conflictAction: options.conflictAction,
      saveAs: false,
    });
    if (typeof downloadId !== 'number') {
      throw new Error('Chrome Downloads API did not return a valid download ID.');
    }
    return downloadId;
  }

  async queryDownload(downloadId: number): Promise<ChromeDownloadQueryResult> {
    if (!this.isAvailable() || typeof chrome.downloads.search !== 'function') {
      return { state: 'missing', error: 'Chrome Downloads search API unavailable.' };
    }
    try {
      const items = await chrome.downloads.search({ id: downloadId });
      const item = items[0];
      if (!item) {
        return { state: 'missing', error: 'Download record no longer found in Chrome history.' };
      }
      if (item.state === 'complete') {
        return {
          state: 'complete',
          bytesReceived: item.bytesReceived,
          totalBytes: item.totalBytes,
        };
      }
      if (item.state === 'interrupted') {
        return {
          state: 'interrupted',
          bytesReceived: item.bytesReceived,
          totalBytes: item.totalBytes,
          error: item.error ?? 'Download interrupted by browser.',
        };
      }
      return {
        state: 'in_progress',
        bytesReceived: item.bytesReceived,
        totalBytes: item.totalBytes,
      };
    } catch (err) {
      return {
        state: 'missing',
        error: err instanceof Error ? err.message : 'Unable to inspect browser download state.',
      };
    }
  }

  waitForCompletion(
    downloadId: number,
    timeoutMs = 120_000,
  ): Promise<{
    status: 'completed' | 'failed' | 'cancelled';
    bytesReceived?: number;
    totalBytes?: number;
    error?: string;
  }> {
    if (!this.isAvailable()) {
      return Promise.resolve({
        status: 'failed',
        error: 'Chrome Downloads API unavailable.',
      });
    }

    return new Promise((resolve) => {
      let settled = false;
      const finish = (result: {
        status: 'completed' | 'failed' | 'cancelled';
        bytesReceived?: number;
        totalBytes?: number;
        error?: string;
      }) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        chrome.downloads.onChanged.removeListener(onChanged);
        resolve(result);
      };

      const onChanged = (delta: chrome.downloads.DownloadDelta) => {
        if (delta.id !== downloadId || !delta.state?.current) {
          return;
        }
        if (delta.state.current === 'complete') {
          void chrome.downloads.search({ id: downloadId }).then((items) => {
            const item = items[0];
            finish({
              status: 'completed',
              bytesReceived: item?.bytesReceived,
              totalBytes: item?.totalBytes,
            });
          });
        } else if (delta.state.current === 'interrupted') {
          const reason = delta.error?.current ?? 'Download interrupted by browser.';
          finish({
            status: reason === 'USER_CANCELED' ? 'cancelled' : 'failed',
            error: reason,
          });
        }
      };

      chrome.downloads.onChanged.addListener(onChanged);

      const timer = setTimeout(() => {
        finish({
          status: 'failed',
          error: 'Timed out waiting for browser download confirmation.',
        });
      }, timeoutMs);

      // Handle case where Chrome already finished before listener attached
      void chrome.downloads.search({ id: downloadId }).then((items) => {
        const item = items[0];
        if (!item) {
          return;
        }
        if (item.state === 'complete') {
          finish({
            status: 'completed',
            bytesReceived: item.bytesReceived,
            totalBytes: item.totalBytes,
          });
        } else if (item.state === 'interrupted') {
          finish({
            status: item.error === 'USER_CANCELED' ? 'cancelled' : 'failed',
            error: item.error ?? 'Download interrupted.',
          });
        }
      });
    });
  }

  async openFile(downloadId: number): Promise<boolean> {
    if (!this.isAvailable() || typeof chrome.downloads.open !== 'function') {
      return false;
    }
    try {
      chrome.downloads.open(downloadId);
      return true;
    } catch {
      return false;
    }
  }

  async showInFolder(downloadId: number): Promise<boolean> {
    if (!this.isAvailable() || typeof chrome.downloads.show !== 'function') {
      return false;
    }
    try {
      chrome.downloads.show(downloadId);
      return true;
    } catch {
      return false;
    }
  }
}

export class MediaDownloadManager {
  private readonly bridge: ChromeDownloadsBridge;
  private readonly logger?: DiagnosticsLogger;

  constructor(options?: { bridge?: ChromeDownloadsBridge; logger?: DiagnosticsLogger }) {
    this.bridge = options?.bridge ?? new NativeChromeDownloadsBridge();
    this.logger = options?.logger;
  }

  isNativeDownloadsSupported(): boolean {
    return this.bridge.isAvailable();
  }

  /**
   * Reconciles any persisted `in_progress` or `queued` non-simulated downloads after
   * a Manifest V3 service worker restart or browser reopen.
   */
  async reconcileInProgressDownloads(
    downloads: DownloadItem[],
  ): Promise<{ downloads: DownloadItem[]; changed: boolean }> {
    let changed = false;
    const updated: DownloadItem[] = [];

    for (const item of downloads) {
      if (item.simulated || (item.status !== 'in_progress' && item.status !== 'queued')) {
        updated.push(item);
        continue;
      }

      if (
        item.chromeDownloadId === undefined ||
        !this.bridge.isAvailable() ||
        !this.bridge.queryDownload
      ) {
        changed = true;
        updated.push({
          ...item,
          status: 'failed',
          error:
            item.chromeDownloadId === undefined
              ? 'Download was interrupted before browser handoff completed.'
              : 'Unable to verify interrupted download state after restart.',
        });
        continue;
      }

      const queried = await this.bridge.queryDownload(item.chromeDownloadId);
      if (queried.state === 'complete') {
        changed = true;
        updated.push({
          ...item,
          status: 'completed',
          bytesReceived: queried.bytesReceived ?? item.bytesReceived,
          totalBytes: queried.totalBytes ?? item.totalBytes,
          completedAt: item.completedAt ?? nowIso(),
          error: undefined,
        });
      } else if (queried.state === 'interrupted') {
        changed = true;
        const reason = queried.error ?? 'Download interrupted.';
        updated.push({
          ...item,
          status: reason === 'USER_CANCELED' ? 'cancelled' : 'failed',
          bytesReceived: queried.bytesReceived ?? item.bytesReceived,
          totalBytes: queried.totalBytes ?? item.totalBytes,
          error: reason,
        });
      } else if (queried.state === 'missing') {
        changed = true;
        updated.push({
          ...item,
          status: 'failed',
          error: queried.error ?? 'Browser download record not found after restart.',
        });
      } else {
        // Still genuinely in progress in Chrome
        updated.push({
          ...item,
          bytesReceived: queried.bytesReceived ?? item.bytesReceived,
          totalBytes: queried.totalBytes ?? item.totalBytes,
        });
      }
    }

    if (changed) {
      this.logger?.info(
        'downloads',
        'Reconciled interrupted or completed browser downloads after startup.',
      );
    }

    return { downloads: updated, changed };
  }

  /**
   * Downloads a single generated media output.
   *
   * Honesty & Safety Guarantees:
   * - For simulated outputs (Mock Provider / Preview), marks status explicitly as `'simulated'`
   *   and origin `'simulated'` so simulated artifacts are never misrepresented as real downloads.
   * - For real outputs in Chrome Extension, never marks `'completed'` until
   *   `chrome.downloads.onChanged` confirms `state === 'complete'`.
   */
  async downloadOutput(params: {
    task: QueueTask;
    output: GeneratedMediaOutput;
    settings: AppSettings;
    existingDownloads: DownloadItem[];
    onProgress?: (item: DownloadItem) => Promise<void> | void;
  }): Promise<DownloadItem> {
    const { task, output, settings, existingDownloads, onProgress } = params;

    const built = buildDownloadRelativePath({
      rootFolder: settings.downloadRootFolder,
      projectName: task.projectName || settings.projectName,
      mediaType: output.mediaType,
      mimeType: output.mimeType,
      sceneNumber: task.sceneNumber,
      promptTitle: task.promptTitle,
      mode: task.mode,
      template: settings.filenameTemplate,
    });

    const unique = deduplicateRelativePath(
      built.relativePath,
      existingDownloads.map((d) => d.relativePath),
    );

    const record: DownloadItem = {
      id: createId('dl'),
      taskId: task.id,
      promptTitle: task.promptTitle,
      providerId: task.providerId,
      mediaType: output.mediaType,
      mimeType: output.mimeType,
      filename: unique.filename,
      relativePath: unique.relativePath,
      sourceUrl: output.url,
      status: 'queued',
      simulated: output.simulated,
      origin: output.simulated ? 'simulated' : 'generated',
      createdAt: nowIso(),
    };

    await onProgress?.({ ...record });

    // Simulated outputs are explicitly tracked as simulated without faking Chrome download completion.
    if (output.simulated || !this.bridge.isAvailable()) {
      const simulatedSize = output.mediaType === 'image' ? 248_320 : 3_420_160;
      const completedSimulated: DownloadItem = {
        ...record,
        status: output.simulated ? 'simulated' : 'failed',
        simulated: output.simulated,
        origin: output.simulated ? 'simulated' : 'generated',
        bytesReceived: output.simulated ? simulatedSize : undefined,
        totalBytes: output.simulated ? simulatedSize : undefined,
        error: output.simulated
          ? undefined
          : 'Chrome Downloads API is unavailable in this environment.',
        completedAt: output.simulated ? nowIso() : undefined,
      };
      this.logger?.info(
        'downloads',
        `Recorded ${completedSimulated.status} download: ${unique.relativePath}`,
        {
          taskId: task.id,
          simulated: completedSimulated.simulated,
        },
      );
      await onProgress?.(completedSimulated);
      return completedSimulated;
    }

    return this.executeChromeDownload(record, output.url, onProgress);
  }

  /**
   * Exports/downloads a manually imported local media asset using Chrome Downloads API
   * into the configured project subfolder structure with explicit browser confirmation.
   */
  async downloadLocalAsset(params: {
    asset: ImportedMediaAsset;
    dataUrl: string;
    settings: AppSettings;
    existingDownloads: DownloadItem[];
    onProgress?: (item: DownloadItem) => Promise<void> | void;
  }): Promise<DownloadItem> {
    const { asset, dataUrl, settings, existingDownloads, onProgress } = params;

    const built = buildDownloadRelativePath({
      rootFolder: settings.downloadRootFolder,
      projectName: settings.projectName,
      mediaType: asset.mediaType,
      mimeType: asset.mimeType,
      sceneNumber: asset.sceneNumber ?? 1,
      promptTitle: asset.promptTitle ?? asset.name.replace(/\.[^.]+$/, ''),
      mode: asset.mediaType === 'image' ? 'text-to-image' : 'text-to-video',
      template: settings.filenameTemplate,
    });

    const unique = deduplicateRelativePath(
      built.relativePath,
      existingDownloads.map((d) => d.relativePath),
    );

    const record: DownloadItem = {
      id: createId('dl'),
      taskId: `imported:${asset.id}`,
      promptTitle: asset.promptTitle ?? asset.name,
      providerId: settings.activeProviderId,
      mediaType: asset.mediaType,
      mimeType: asset.mimeType,
      filename: unique.filename,
      relativePath: unique.relativePath,
      status: 'queued',
      simulated: false,
      origin: 'imported',
      importedAssetId: asset.id,
      totalBytes: asset.sizeBytes,
      createdAt: nowIso(),
    };

    await onProgress?.({ ...record });

    if (!this.bridge.isAvailable()) {
      const failedRecord: DownloadItem = {
        ...record,
        status: 'failed',
        error:
          'Chrome Downloads API is unavailable in this environment (requires native Chrome Extension).',
      };
      this.logger?.warn(
        'downloads',
        `Cannot export local asset without Chrome Downloads API: ${asset.name}`,
      );
      await onProgress?.(failedRecord);
      return failedRecord;
    }

    return this.executeChromeDownload(record, dataUrl, onProgress);
  }

  private async executeChromeDownload(
    record: DownloadItem,
    downloadUrl: string,
    onProgress?: (item: DownloadItem) => Promise<void> | void,
  ): Promise<DownloadItem> {
    try {
      const chromeDownloadId = await this.bridge.startDownload({
        url: downloadUrl,
        filename: record.relativePath,
        conflictAction: 'uniquify',
      });

      const inProgressRecord: DownloadItem = {
        ...record,
        chromeDownloadId,
        status: 'in_progress',
      };
      await onProgress?.(inProgressRecord);

      const confirmation = await this.bridge.waitForCompletion(chromeDownloadId);
      const finalRecord: DownloadItem = {
        ...inProgressRecord,
        status: confirmation.status,
        bytesReceived: confirmation.bytesReceived ?? inProgressRecord.bytesReceived,
        totalBytes: confirmation.totalBytes ?? inProgressRecord.totalBytes,
        error: confirmation.error,
        completedAt: confirmation.status === 'completed' ? nowIso() : undefined,
      };

      if (finalRecord.status === 'completed') {
        this.logger?.info('downloads', `Browser confirmed download: ${finalRecord.relativePath}`, {
          chromeDownloadId,
        });
      } else {
        this.logger?.warn(
          'downloads',
          `Download ${finalRecord.status}: ${finalRecord.relativePath}`,
          {
            chromeDownloadId,
            error: finalRecord.error ?? null,
          },
        );
      }

      await onProgress?.(finalRecord);
      return finalRecord;
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Download failed unexpectedly.';
      const failedRecord: DownloadItem = {
        ...record,
        status: 'failed',
        error: errorMessage,
      };
      this.logger?.error(
        'downloads',
        `Download error for ${record.relativePath}: ${errorMessage}`,
        {
          taskId: record.taskId,
        },
      );
      await onProgress?.(failedRecord);
      return failedRecord;
    }
  }

  async openDownloadedFile(item: DownloadItem): Promise<{ supported: boolean; message: string }> {
    if (item.simulated) {
      return {
        supported: false,
        message:
          'Simulated preview asset — real file opening is available in Chrome Extension mode.',
      };
    }
    if (item.chromeDownloadId === undefined || !this.bridge.isAvailable()) {
      return {
        supported: false,
        message: 'Chrome Downloads API is required to open downloaded files.',
      };
    }
    const ok = await this.bridge.openFile(item.chromeDownloadId);
    return {
      supported: ok,
      message: ok ? `Opened ${item.filename}.` : 'Browser declined to open this file.',
    };
  }

  async showInContainingFolder(
    item: DownloadItem,
  ): Promise<{ supported: boolean; message: string }> {
    if (item.simulated) {
      return {
        supported: false,
        message: 'Simulated preview asset — folder reveal is available in Chrome Extension mode.',
      };
    }
    if (item.chromeDownloadId === undefined || !this.bridge.isAvailable()) {
      return {
        supported: false,
        message: 'Chrome Downloads API is required to reveal containing folder.',
      };
    }
    const ok = await this.bridge.showInFolder(item.chromeDownloadId);
    return {
      supported: ok,
      message: ok ? `Revealed ${item.filename} in folder.` : 'Unable to reveal containing folder.',
    };
  }
}
