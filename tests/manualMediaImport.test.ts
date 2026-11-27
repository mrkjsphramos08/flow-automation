import { describe, expect, it } from 'vitest';
import { BackgroundQueueController } from '../src/background/controller';
import { createExtensionMessage } from '../src/services/messaging/bus';
import { IndexedDbBinaryStore } from '../src/services/storage/indexedDb';
import { FlowPersistenceRepository } from '../src/services/storage/persistence';
import { InMemoryStorageAdapter } from '../src/services/storage/webStorage';
import type { ImportedMediaAsset, PromptItem } from '../src/types/domain';
import { MAX_IMPORTED_MEDIA_BYTES, validateImportedMediaFile } from '../src/types/validation';
import { nowIso } from '../src/utils/ids';

describe('Manual Media Import validation and persistence', () => {
  it('validates supported image and video formats and sanitizes unsafe filenames', () => {
    const imageRes = validateImportedMediaFile({
      name: '../../shot:01*final?.png',
      mimeType: 'image/png',
      sizeBytes: 120_000,
      sceneNumber: 3,
      notes: 'Selected hero frame',
    });

    expect(imageRes.valid).toBe(true);
    expect(imageRes.value?.mediaType).toBe('image');
    expect(imageRes.value?.sanitizedName).not.toContain('..');
    expect(imageRes.value?.sanitizedName).not.toMatch(/[<>:"/\\|?*]/);

    const videoRes = validateImportedMediaFile({
      name: 'scene_002_take1.mp4',
      mimeType: '',
      sizeBytes: 4_500_000,
    });
    expect(videoRes.valid).toBe(true);
    expect(videoRes.value?.mediaType).toBe('video');
    expect(videoRes.value?.mimeType).toBe('video/mp4');
  });

  it('rejects unsupported MIME types, empty files, oversized files, and invalid scene numbers', () => {
    const badMime = validateImportedMediaFile({
      name: 'payload.exe',
      mimeType: 'application/x-msdownload',
      sizeBytes: 1024,
    });
    expect(badMime.valid).toBe(false);
    expect(badMime.errors.join(' ')).toContain('Unsupported media type');

    const emptyFile = validateImportedMediaFile({
      name: 'empty.png',
      mimeType: 'image/png',
      sizeBytes: 0,
    });
    expect(emptyFile.valid).toBe(false);

    const hugeFile = validateImportedMediaFile({
      name: 'huge.mp4',
      mimeType: 'video/mp4',
      sizeBytes: MAX_IMPORTED_MEDIA_BYTES + 1,
    });
    expect(hugeFile.valid).toBe(false);
    expect(hugeFile.errors.join(' ')).toContain('25 MB');

    const badScene = validateImportedMediaFile({
      name: 'frame.webp',
      mimeType: 'image/webp',
      sizeBytes: 5120,
      sceneNumber: 0,
    });
    expect(badScene.valid).toBe(false);
  });

  it('persists imported media across controller reloads, maintains origin provenance, and cleans up binary data on removal', async () => {
    const sharedKv = new InMemoryStorageAdapter();
    const sharedBinary = new IndexedDbBinaryStore();
    const ts = nowIso();

    await sharedBinary.saveAsset({
      key: 'media_key_1',
      name: 'storyboard_frame.png',
      mimeType: 'image/png',
      dataUrl:
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      sizeBytes: 68,
      createdAt: ts,
    });

    const controller = new BackgroundQueueController({
      persistence: new FlowPersistenceRepository(sharedKv, sharedBinary),
    });
    await controller.ensureInitialized();

    const prompt: PromptItem = {
      id: 'prompt_link_1',
      title: 'Lighthouse Dusk',
      content: 'Wide dusk shot of coastal lighthouse beam sweeping over fog',
      mode: 'text-to-image',
      aspectRatio: '16:9',
      createdAt: ts,
      updatedAt: ts,
    };

    await controller.handleMessage(
      createExtensionMessage('PROMPTS_SAVE', 'sidepanel', { prompts: [prompt] }),
    );

    const imported: ImportedMediaAsset = {
      id: 'imp_1',
      name: 'storyboard_frame.png',
      originalFilename: 'storyboard_frame.png',
      mediaType: 'image',
      mimeType: 'image/png',
      sizeBytes: 68,
      storageKey: 'media_key_1',
      origin: 'imported',
      promptId: prompt.id,
      promptTitle: prompt.title,
      sceneNumber: 1,
      createdAt: ts,
      updatedAt: ts,
    };

    const saveRes = await controller.handleMessage(
      createExtensionMessage('IMPORTED_ASSETS_SAVE', 'sidepanel', {
        importedAssets: [imported],
      }),
    );
    expect(saveRes.ok).toBe(true);

    // Simulate reload / worker restart with a fresh controller reading the same storage
    const reloaded = new BackgroundQueueController({
      persistence: new FlowPersistenceRepository(sharedKv, sharedBinary),
    });
    const hydratedState = await reloaded.ensureInitialized();

    expect(hydratedState.importedAssets).toHaveLength(1);
    expect(hydratedState.importedAssets[0].origin).toBe('imported');
    expect(hydratedState.importedAssets[0].promptId).toBe('prompt_link_1');
    expect(await sharedBinary.getAsset('media_key_1')).toBeDefined();

    // Remove imported asset and verify IndexedDB binary cleanup
    const removeRes = await reloaded.handleMessage(
      createExtensionMessage('IMPORTED_ASSETS_SAVE', 'sidepanel', {
        importedAssets: [],
      }),
    );
    expect(removeRes.ok).toBe(true);
    expect(reloaded.getFullState().importedAssets).toHaveLength(0);
    expect(await sharedBinary.getAsset('media_key_1')).toBeUndefined();
  });
});
