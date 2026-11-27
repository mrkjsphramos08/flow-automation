import { describe, expect, it } from 'vitest';
import { DEFAULT_APP_SETTINGS } from '../src/types/domain';
import {
  sanitizePathSegment,
  sanitizeText,
  validatePromptInput,
  validateSettings,
} from '../src/types/validation';

describe('validation and sanitization', () => {
  it('strips dangerous control characters while preserving normal newlines', () => {
    const raw = 'Hello\u0000\u0007 World\r\nSecond line\u001F';
    expect(sanitizeText(raw)).toBe('Hello World\nSecond line');
  });

  it('prevents path traversal and strips illegal filesystem characters', () => {
    expect(sanitizePathSegment('../../etc/passwd')).toBe('etc passwd');
    expect(sanitizePathSegment('My:Project*Name?')).toBe('My Project Name');
    expect(sanitizePathSegment('   ...   ', 'fallback')).toBe('fallback');
  });

  it('rejects empty prompts and requires reference assets for image-to-video', () => {
    const emptyRes = validatePromptInput({
      content: '   ',
      mode: 'text-to-video',
    });
    expect(emptyRes.valid).toBe(false);
    expect(emptyRes.errors[0]).toContain('required');

    const i2vMissingRef = validatePromptInput({
      content: 'Slow pan across foggy harbor',
      mode: 'image-to-video',
    });
    expect(i2vMissingRef.valid).toBe(false);
    expect(i2vMissingRef.errors.some((e) => e.includes('reference asset'))).toBe(true);

    const i2vValid = validatePromptInput({
      content: 'Slow pan across foggy harbor',
      mode: 'image-to-video',
      aspectRatio: '16:9',
      referenceAsset: {
        id: 'asset_1',
        name: 'harbor_frame.png',
        mimeType: 'image/png',
        sizeBytes: 1024,
      },
    });
    expect(i2vValid.valid).toBe(true);
    expect(i2vValid.value?.title).toBe('Slow pan across foggy harbor');
  });

  it('validates settings bounds and rejects path separators in filename templates', () => {
    const invalidTemplate = validateSettings(
      { filenameTemplate: '../escape_{scene}' },
      DEFAULT_APP_SETTINGS,
    );
    expect(invalidTemplate.valid).toBe(false);

    const invalidRetries = validateSettings({ maxRetries: 10 }, DEFAULT_APP_SETTINGS);
    expect(invalidRetries.valid).toBe(false);

    const valid = validateSettings(
      { projectName: 'Launch Film', maxRetries: 3, retryDelayMs: 500 },
      DEFAULT_APP_SETTINGS,
    );
    expect(valid.valid).toBe(true);
    expect(valid.value?.projectName).toBe('Launch Film');
  });
});
