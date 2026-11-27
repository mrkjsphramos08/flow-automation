import { describe, expect, it } from 'vitest';
import { MockProviderAdapter } from '../src/providers/mock/adapter';

describe('MockProviderAdapter', () => {
  it('completes a full simulated generation lifecycle and marks outputs as simulated', async () => {
    const provider = new MockProviderAdapter({
      scenario: 'normal',
      stepDelayMs: 0,
      pollStepsBeforeComplete: 2,
    });

    const conn = await provider.detectConnection();
    expect(conn.connected).toBe(true);
    expect(conn.simulated).toBe(true);

    const submission = await provider.submitGeneration({
      taskId: 'task_1',
      promptTitle: 'Studio Vessel',
      promptContent: 'Ceramic bowl on raw linen under north window light',
      mode: 'text-to-image',
      aspectRatio: '4:3',
      providerOptions: { providerId: 'mock' },
    });

    expect(submission.externalJobId).toMatch(/^mockjob_/);

    const poll1 = await provider.pollGenerationStatus(submission.externalJobId);
    expect(poll1.phase).toBe('generating');

    const poll2 = await provider.pollGenerationStatus(submission.externalJobId);
    expect(poll2.phase).toBe('completed');
    expect(poll2.outputs).toHaveLength(1);
    expect(poll2.outputs?.[0].simulated).toBe(true);
    expect(poll2.outputs?.[0].mediaType).toBe('image');
  });

  it('classifies transient, auth, quota, and safety errors accurately', async () => {
    const provider = new MockProviderAdapter({ stepDelayMs: 0 });
    const req = {
      taskId: 'task_err',
      promptTitle: 'Test',
      promptContent: 'Test prompt content',
      mode: 'text-to-video' as const,
      providerOptions: { providerId: 'mock' as const },
    };

    provider.updateConfig({ scenario: 'transient-then-succeed' });
    await expect(provider.submitGeneration(req)).rejects.toThrow();
    // Second attempt succeeds
    const okSecond = await provider.submitGeneration(req);
    expect(okSecond.externalJobId).toBeTruthy();

    for (const [scenario, expectedCategory] of [
      ['auth-required', 'authentication'],
      ['quota-exceeded', 'quota'],
      ['safety-blocked', 'safety'],
      ['disconnected', 'disconnected'],
    ] as const) {
      provider.updateConfig({ scenario });
      try {
        await provider.submitGeneration({ ...req, taskId: `task_${scenario}` });
        expect.fail(`Expected ${scenario} to throw`);
      } catch (err) {
        const classified = provider.classifyError(err);
        expect(classified.category).toBe(expectedCategory);
        expect(classified.requiresUserIntervention).toBe(true);
        expect(classified.recoverable).toBe(false);
      }
    }
  });
});
