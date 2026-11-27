import { describe, expect, it } from 'vitest';
import {
  importPromptsFromText,
  parseCsvPrompts,
  parseCsvRows,
  parsePlainTextPrompts,
} from '../src/utils/promptParser';

describe('promptParser', () => {
  it('parses plain text prompts, optional pipe titles, and skips comments/blank lines', () => {
    const input = [
      '# Scene list for opening sequence',
      '',
      'Dawn Cliffs | Wide aerial shot over coastal sea cliffs in fog',
      'Close-up of rain droplets on glass window at dusk',
      'ab',
    ].join('\n');

    const result = parsePlainTextPrompts(input, {
      mode: 'text-to-video',
      aspectRatio: '16:9',
    });

    expect(result.prompts).toHaveLength(2);
    expect(result.prompts[0]).toMatchObject({
      title: 'Dawn Cliffs',
      content: 'Wide aerial shot over coastal sea cliffs in fog',
      mode: 'text-to-video',
      aspectRatio: '16:9',
    });
    expect(result.prompts[1].content).toBe('Close-up of rain droplets on glass window at dusk');
    expect(result.skippedCount).toBe(1);
    expect(result.warnings).toHaveLength(1);
  });

  it('parses RFC-4180 CSV rows with quoted commas and escaped double quotes', () => {
    const csv =
      'title,prompt,mode,aspect_ratio\n"Scene, 01","A ""quiet"" lighthouse, golden hour",text-to-image,4:3\n';
    const rows = parseCsvRows(csv);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toEqual([
      'Scene, 01',
      'A "quiet" lighthouse, golden hour',
      'text-to-image',
      '4:3',
    ]);
  });

  it('imports structured CSV prompts with headers and reports warnings for unknown modes', () => {
    const csv = [
      '\uFEFFtitle,prompt,mode,aspect_ratio',
      '"Opening","Slow tracking shot through pine forest",text-to-video,16:9',
      '"Still Study","Studio ceramic bowl in soft side light",t2i,1:1',
      '"Fallback Mode","Macro shot of watch gears",unknown-mode,9:16',
      '"Too Short","x",text-to-image,1:1',
    ].join('\n');

    const result = parseCsvPrompts(csv, {
      mode: 'text-to-video',
      aspectRatio: '16:9',
    });

    expect(result.prompts).toHaveLength(3);
    expect(result.prompts[0].mode).toBe('text-to-video');
    expect(result.prompts[1].mode).toBe('text-to-image');
    expect(result.prompts[1].aspectRatio).toBe('1:1');
    expect(result.prompts[2].mode).toBe('text-to-video');
    expect(result.prompts[2].aspectRatio).toBe('9:16');
    expect(result.skippedCount).toBe(1);
    expect(result.warnings.some((w) => w.includes('unrecognized mode'))).toBe(true);
  });

  it('supports headerless CSV rows via importPromptsFromText', () => {
    const csv =
      '"Shot A","Quiet mountain cabin at sunrise"\n"Shot B","Empty subway platform in light rain"';
    const result = importPromptsFromText(csv, 'csv', {
      mode: 'text-to-image',
      aspectRatio: '4:3',
    });
    expect(result.prompts).toHaveLength(2);
    expect(result.prompts[0].title).toBe('Shot A');
    expect(result.prompts[1].content).toBe('Empty subway platform in light rain');
  });
});
