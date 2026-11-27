import { describe, expect, it } from 'vitest';
import {
  GoogleFlowProviderAdapter,
  ProviderPendingValidationError,
  type GoogleFlowBridge,
} from '../src/providers/google-flow/adapter';

describe('GoogleFlowProviderAdapter', () => {
  it('marks all generation modes as pending browser validation and refuses unverified submission', async () => {
    const adapter = new GoogleFlowProviderAdapter();
    const capabilities = adapter.getCapabilities();

    expect(capabilities.every((c) => c.verified === false)).toBe(true);
    expect(adapter.isModeVerified('text-to-video')).toBe(false);

    const validation = adapter.validateRequest({
      taskId: 'task_gf_1',
      promptTitle: 'Test Scene',
      promptContent: 'Wide shot of foggy mountains',
      mode: 'text-to-video',
      providerOptions: { providerId: 'google-flow' },
    });
    expect(validation.valid).toBe(false);
    expect(validation.errors[0]).toContain('pending browser validation');

    await expect(
      adapter.submitGeneration({
        taskId: 'task_gf_1',
        promptTitle: 'Test Scene',
        promptContent: 'Wide shot of foggy mountains',
        mode: 'text-to-video',
        providerOptions: { providerId: 'google-flow' },
      }),
    ).rejects.toBeInstanceOf(ProviderPendingValidationError);
  });

  it('reports honest unverified connection outside Chrome and classifies errors conservatively', async () => {
    const mockBridge: GoogleFlowBridge = {
      queryFlowTabs: async () => [],
      inspectTabContent: async () => undefined,
    };
    const adapter = new GoogleFlowProviderAdapter(mockBridge);
    const conn = await adapter.detectConnection();

    expect(conn.providerId).toBe('google-flow');
    expect(conn.pendingBrowserValidation).toBe(true);
    expect(conn.simulated).toBe(false);

    const classifiedPending = adapter.classifyError(
      new ProviderPendingValidationError('submitGeneration'),
    );
    expect(classifiedPending.category).toBe('unverified_provider');
    expect(classifiedPending.requiresUserIntervention).toBe(true);

    const classifiedQuota = adapter.classifyError(new Error('Daily quota limit reached'));
    expect(classifiedQuota.category).toBe('quota');
    expect(classifiedQuota.recoverable).toBe(false);
  });
});
