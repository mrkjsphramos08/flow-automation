import { describe, expect, it } from 'vitest';
import { BackgroundQueueController } from '../src/background/controller';
import {
  MediaDownloadManager,
  type ChromeDownloadsBridge,
} from '../src/features/downloads/downloadManager';
import type { QueueTickScheduler } from '../src/features/queue/engine';
import { MockProviderAdapter } from '../src/providers/mock/adapter';
import { createExtensionMessage } from '../src/services/messaging/bus';
import type { FullAppStatePayload } from '../src/services/messaging/protocol';
import { FlowPersistenceRepository } from '../src/services/storage/persistence';
import { InMemoryStorageAdapter } from '../src/services/storage/webStorage';
import type { PromptItem } from '../src/types/domain';
import { nowIso } from '../src/utils/ids';

class ManualAlarmScheduler implements QueueTickScheduler {
  public scheduledCount = 0;
  public cancelledCount = 0;
  private callback: (() => void) | null = null;

  schedule(_delayMs: number, callback: () => void): void {
    this.scheduledCount += 1;
    this.callback = callback;
  }

  cancel(): void {
    this.cancelledCount += 1;
    this.callback = null;
  }

  trigger(): void {
    const cb = this.callback;
    this.callback = null;
    cb?.();
  }
}

function makePrompt(id: string, title: string): PromptItem {
  const ts = nowIso();
  return {
    id,
    title,
    content: `Scene prompt content for ${title}`,
    mode: 'text-to-video',
    aspectRatio: '16:9',
    createdAt: ts,
    updatedAt: ts,
  };
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('Timed out waiting for background controller condition.');
    }
    await new Promise((r) => setTimeout(r, 15));
  }
}

describe('BackgroundQueueController (Authoritative Runtime & MV3 Lifecycle)', () => {
  it('handles multiple simultaneous QUEUE_START commands safely without overlapping execution', async () => {
    const kv = new InMemoryStorageAdapter();
    const persistence = new FlowPersistenceRepository(kv);
    const mockProvider = new MockProviderAdapter({
      scenario: 'normal',
      stepDelayMs: 10,
      pollStepsBeforeComplete: 2,
    });

    const controller = new BackgroundQueueController({
      persistence,
      mockProvider,
    });
    await controller.ensureInitialized();

    await controller.handleMessage(
      createExtensionMessage('PROMPTS_SAVE', 'sidepanel', {
        prompts: [makePrompt('p1', 'One'), makePrompt('p2', 'Two')],
      }),
    );

    await controller.handleMessage(
      createExtensionMessage('QUEUE_ENQUEUE_PROMPTS', 'sidepanel', {
        promptIds: ['p1', 'p2'],
      }),
    );

    let maxActiveObserved = 0;
    controller.subscribeBroadcast((msg) => {
      const active = msg.payload.queueTasks.filter((t) =>
        ['preparing', 'submitting', 'generating', 'downloading'].includes(t.status),
      ).length;
      if (active > maxActiveObserved) {
        maxActiveObserved = active;
      }
    });

    // Fire 4 concurrent QUEUE_START commands as if multiple clients clicked Start simultaneously
    const responses = await Promise.all([
      controller.handleMessage(createExtensionMessage('QUEUE_START', 'sidepanel', {})),
      controller.handleMessage(createExtensionMessage('QUEUE_START', 'sidepanel', {})),
      controller.handleMessage(createExtensionMessage('QUEUE_START', 'sidepanel', {})),
      controller.handleMessage(createExtensionMessage('QUEUE_START', 'sidepanel', {})),
    ]);

    expect(responses.every((r) => r.ok)).toBe(true);

    await waitFor(() => controller.getFullState().queueEngine.status === 'idle');

    const finalState = controller.getFullState();
    expect(maxActiveObserved).toBe(1);
    expect(finalState.queueTasks).toHaveLength(2);
    expect(finalState.queueTasks.every((t) => t.status === 'completed')).toBe(true);
  });

  it('deduplicates repeated command IDs and broadcasts monotonic revisions to multiple concurrent UI clients', async () => {
    const kv = new InMemoryStorageAdapter();
    const persistence = new FlowPersistenceRepository(kv);
    const controller = new BackgroundQueueController({
      persistence,
      mockProvider: new MockProviderAdapter({ stepDelayMs: 5, pollStepsBeforeComplete: 1 }),
    });
    await controller.ensureInitialized();

    const clientARevisions: number[] = [];
    const clientBRevisions: number[] = [];
    let clientALatest: FullAppStatePayload | null = null;
    let clientBLatest: FullAppStatePayload | null = null;

    // Simulate two simultaneously open side panels
    const unsubA = controller.subscribeBroadcast((broadcast) => {
      clientARevisions.push(broadcast.payload.revision);
      clientALatest = broadcast.payload;
    });
    const unsubB = controller.subscribeBroadcast((broadcast) => {
      clientBRevisions.push(broadcast.payload.revision);
      clientBLatest = broadcast.payload;
    });

    await controller.handleMessage(
      createExtensionMessage('PROMPTS_SAVE', 'sidepanel', {
        prompts: [makePrompt('p_dup', 'Dedup Prompt')],
      }),
    );

    // Send the same commandId twice
    const enqueueMsg = createExtensionMessage(
      'QUEUE_ENQUEUE_PROMPTS',
      'sidepanel',
      { promptIds: ['p_dup'] },
      'cmd_fixed_enqueue_001',
    );
    const first = await controller.handleMessage(enqueueMsg);
    const second = await controller.handleMessage(enqueueMsg);

    expect(first.ok).toBe(true);
    expect(first.deduplicated).toBeUndefined();
    expect(second.ok).toBe(true);
    expect(second.deduplicated).toBe(true);

    // Both clients stayed strictly synchronized with strictly increasing revisions
    expect(clientARevisions).toEqual(clientBRevisions);
    for (let i = 1; i < clientARevisions.length; i += 1) {
      expect(clientARevisions[i]).toBeGreaterThan(clientARevisions[i - 1]);
    }
    expect(clientALatest!.queueTasks).toHaveLength(1);
    expect(clientBLatest!.queueTasks).toHaveLength(1);

    // Simulate closing client B, running queue to completion, then reopening via GET_FULL_STATE
    unsubB();
    await controller.handleMessage(createExtensionMessage('QUEUE_START', 'sidepanel', {}));
    await waitFor(() => controller.getFullState().queueEngine.status === 'idle');

    const reopenedRes = await controller.handleMessage(
      createExtensionMessage('GET_FULL_STATE', 'sidepanel', {
        clientRevision: clientBLatest!.revision,
      }),
    );
    expect(reopenedRes.ok).toBe(true);
    const reopenedState = reopenedRes.data as FullAppStatePayload;
    expect(reopenedState.revision).toBeGreaterThan(clientBLatest!.revision);
    expect(reopenedState.queueTasks[0].status).toBe('completed');

    unsubA();
  });

  it('handles duplicate MV3 alarm events safely without overlapping step execution', async () => {
    const kv = new InMemoryStorageAdapter();
    const persistence = new FlowPersistenceRepository(kv);
    const scheduler = new ManualAlarmScheduler();
    const mockProvider = new MockProviderAdapter({
      scenario: 'normal',
      stepDelayMs: 25,
      pollStepsBeforeComplete: 2,
    });

    const controller = new BackgroundQueueController({
      persistence,
      mockProvider,
      scheduler,
    });
    await controller.ensureInitialized();

    await controller.handleMessage(
      createExtensionMessage('PROMPTS_SAVE', 'sidepanel', {
        prompts: [makePrompt('p_alarm', 'Alarm Guard Scene')],
      }),
    );
    await controller.handleMessage(
      createExtensionMessage('QUEUE_ENQUEUE_PROMPTS', 'sidepanel', {
        promptIds: ['p_alarm'],
      }),
    );
    await controller.handleMessage(createExtensionMessage('QUEUE_START', 'sidepanel', {}));

    // Fire multiple overlapping alarm ticks simultaneously
    await Promise.all([
      controller.handleAlarmTick(),
      controller.handleAlarmTick(),
      controller.handleAlarmTick(),
    ]);

    const afterFirstStep = controller.getFullState();
    // Should have submitted strictly once (attemptCount === 1), never duplicated
    expect(afterFirstStep.queueTasks[0].attemptCount).toBe(1);
    expect(afterFirstStep.queueTasks[0].status).toBe('generating');

    // Step through remaining alarms until completed
    for (let i = 0; i < 6 && controller.getFullState().queueEngine.status === 'running'; i += 1) {
      await controller.handleAlarmTick();
    }

    expect(controller.getFullState().queueTasks[0].status).toBe('completed');
    expect(controller.getFullState().queueEngine.status).toBe('idle');
  });

  it('recovers interrupted service worker state and reconciles in-progress browser downloads on restart', async () => {
    const sharedKv = new InMemoryStorageAdapter();
    const persistence = new FlowPersistenceRepository(sharedKv);

    // Persist an interrupted state: task 1 was mid-download with chromeDownloadId 88, task 2 was pending
    const ts = nowIso();
    await persistence.saveState({
      schemaVersion: 2,
      prompts: [makePrompt('p1', 'Scene 1'), makePrompt('p2', 'Scene 2')],
      queueTasks: [
        {
          id: 'task_dl_recover',
          promptId: 'p1',
          promptTitle: 'Scene 1',
          promptContent: 'Scene 1 content',
          mode: 'text-to-image',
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
          projectName: 'Recovery Project',
          createdAt: ts,
          updatedAt: ts,
        },
        {
          id: 'task_uncertain',
          promptId: 'p2',
          promptTitle: 'Scene 2',
          promptContent: 'Scene 2 content',
          mode: 'text-to-video',
          providerId: 'mock',
          providerOptions: { providerId: 'mock' },
          status: 'submitting',
          attemptCount: 1,
          maxRetries: 2,
          submissionUncertain: true,
          progressPercent: 12,
          outputs: [],
          events: [],
          sceneNumber: 2,
          projectName: 'Recovery Project',
          createdAt: ts,
          updatedAt: ts,
        },
      ],
      queueEngine: {
        status: 'running',
        activeTaskId: 'task_uncertain',
        lastUpdatedAt: ts,
      },
      downloads: [
        {
          id: 'dl_recover_1',
          taskId: 'task_dl_recover',
          promptTitle: 'Scene 1',
          providerId: 'google-flow',
          mediaType: 'image',
          mimeType: 'image/png',
          filename: 'scene_001.png',
          relativePath: 'Flow Automation/Recovery Project/images/scene_001.png',
          chromeDownloadId: 88,
          status: 'in_progress',
          simulated: false,
          origin: 'generated',
          createdAt: ts,
        },
      ],
      importedAssets: [],
      settings: (await persistence.loadState()).settings,
      nextSceneNumber: 3,
    });

    const bridge: ChromeDownloadsBridge = {
      isAvailable: () => true,
      startDownload: async () => 88,
      waitForCompletion: async () => ({ status: 'completed' }),
      queryDownload: async (id) =>
        id === 88
          ? { state: 'complete', bytesReceived: 640_000, totalBytes: 640_000 }
          : { state: 'missing' },
      openFile: async () => true,
      showInFolder: async () => true,
    };

    const restartedController = new BackgroundQueueController({
      persistence: new FlowPersistenceRepository(sharedKv),
      downloadManager: new MediaDownloadManager({ bridge }),
      scheduler: new ManualAlarmScheduler(),
    });

    const recovered = await restartedController.ensureInitialized();
    expect(recovered.downloads[0].status).toBe('completed');
    expect(recovered.queueTasks[0].status).toBe('completed');
    expect(recovered.queueTasks[1].status).toBe('requires_attention');
    expect(recovered.queueTasks[1].submissionUncertain).toBe(true);
    expect(recovered.queueEngine.status).toBe('paused');
  });

  it('rejects malformed messages and unauthorized client STATE_BROADCAST messages', async () => {
    const controller = new BackgroundQueueController({
      persistence: new FlowPersistenceRepository(new InMemoryStorageAdapter()),
    });
    await controller.ensureInitialized();

    const malformed = await controller.handleRawMessage({ type: 'QUEUE_START' });
    expect(malformed.ok).toBe(false);
    expect(malformed.error).toBeDefined();

    const forgedBroadcast = await controller.handleRawMessage(
      createExtensionMessage('STATE_BROADCAST', 'sidepanel', controller.getFullState()),
    );
    expect(forgedBroadcast.ok).toBe(false);
    expect(forgedBroadcast.error).toContain('Only the background controller');
  });

  it('prevents stale out-of-order state snapshots from overwriting newer revisions on UI clients', async () => {
    const controller = new BackgroundQueueController({
      persistence: new FlowPersistenceRepository(new InMemoryStorageAdapter()),
    });
    await controller.ensureInitialized();

    const captured: FullAppStatePayload[] = [];
    controller.subscribeBroadcast((msg) => {
      captured.push(msg.payload);
    });

    await controller.handleMessage(
      createExtensionMessage('PROMPTS_SAVE', 'sidepanel', {
        prompts: [makePrompt('p_rev_1', 'First Revision')],
      }),
    );
    await controller.handleMessage(
      createExtensionMessage('PROMPTS_SAVE', 'sidepanel', {
        prompts: [
          makePrompt('p_rev_1', 'First Revision'),
          makePrompt('p_rev_2', 'Second Revision'),
        ],
      }),
    );

    expect(captured.length).toBeGreaterThanOrEqual(2);
    const older = captured[0];
    const newer = captured[captured.length - 1];
    expect(newer.revision).toBeGreaterThan(older.revision);

    // Client-side monotonic revision reconciler (mirrors useFlowController.applyFullState)
    let appliedRevision = 0;
    let appliedPromptsCount = 0;
    const applyIfFresh = (state: FullAppStatePayload) => {
      if (state.revision < appliedRevision) {
        return false;
      }
      appliedRevision = state.revision;
      appliedPromptsCount = state.prompts.length;
      return true;
    };

    expect(applyIfFresh(newer)).toBe(true);
    expect(appliedPromptsCount).toBe(2);
    // Out-of-order older broadcast must be ignored
    expect(applyIfFresh(older)).toBe(false);
    expect(appliedPromptsCount).toBe(2);
  });
});
