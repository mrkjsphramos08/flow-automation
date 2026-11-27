import { describe, expect, it } from 'vitest';
import { createExtensionMessage, ExtensionMessageBus } from '../src/services/messaging/bus';
import { validateExtensionMessage } from '../src/services/messaging/protocol';

describe('extension messaging validation and bus', () => {
  it('accepts valid versioned messages and rejects malformed envelopes', () => {
    const validMsg = createExtensionMessage('CHECK_PROVIDER_CONNECTION', 'sidepanel', {
      providerId: 'google-flow',
    });
    expect(validateExtensionMessage(validMsg).valid).toBe(true);

    expect(validateExtensionMessage(null).valid).toBe(false);
    expect(validateExtensionMessage({ version: 99, type: 'PING' }).valid).toBe(false);
    expect(
      validateExtensionMessage({
        ...validMsg,
        type: 'UNKNOWN_EVENT',
      }).valid,
    ).toBe(false);
    expect(
      validateExtensionMessage({
        ...validMsg,
        payload: { providerId: 'unauthorized-provider' },
      }).valid,
    ).toBe(false);
  });

  it('validates task and prompt payload constraints', () => {
    const badEnqueue = createExtensionMessage('QUEUE_ENQUEUE_PROMPTS', 'sidepanel', {
      promptIds: [],
    });
    expect(validateExtensionMessage(badEnqueue).valid).toBe(false);

    const badReorder = createExtensionMessage('QUEUE_REORDER_TASK', 'sidepanel', {
      taskId: 'task_1',
      targetIndex: -1,
    });
    expect(validateExtensionMessage(badReorder).valid).toBe(false);
  });

  it('routes valid messages through ExtensionMessageBus and records traces', async () => {
    const bus = new ExtensionMessageBus();
    const received: string[] = [];

    bus.subscribe((msg) => {
      received.push(msg.type);
      return { ok: true, data: { handled: true } };
    });

    const response = await bus.send('QUEUE_START', 'preview', {});
    expect(response.ok).toBe(true);
    expect(received).toEqual(['QUEUE_START']);
    expect(bus.getTraces()).toHaveLength(1);

    const rejected = await bus.receiveRaw({ invalid: true });
    expect(rejected.ok).toBe(false);
  });
});
