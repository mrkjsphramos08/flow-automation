import type { AspectRatio, GenerationMode } from '../types/domain';
import {
  derivePromptTitle,
  isValidAspectRatio,
  isValidGenerationMode,
  sanitizeText,
} from '../types/validation';

export interface ParsedPromptDraft {
  title: string;
  content: string;
  mode: GenerationMode;
  aspectRatio?: AspectRatio;
}

export interface PromptImportDefaults {
  mode: GenerationMode;
  aspectRatio?: AspectRatio;
}

export interface PromptImportResult {
  prompts: ParsedPromptDraft[];
  warnings: string[];
  skippedCount: number;
}

function stripBom(input: string): string {
  return input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
}

function normalizeModeToken(raw: string | undefined, fallback: GenerationMode): GenerationMode {
  if (!raw) {
    return fallback;
  }
  const normalized = raw
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, '-');
  if (isValidGenerationMode(normalized)) {
    return normalized;
  }
  if (normalized === 't2i' || normalized === 'image') {
    return 'text-to-image';
  }
  if (normalized === 't2v' || normalized === 'video') {
    return 'text-to-video';
  }
  if (normalized === 'i2v') {
    return 'image-to-video';
  }
  return fallback;
}

function normalizeAspectToken(
  raw: string | undefined,
  fallback?: AspectRatio,
): AspectRatio | undefined {
  if (!raw) {
    return fallback;
  }
  const trimmed = raw.trim();
  if (isValidAspectRatio(trimmed)) {
    return trimmed;
  }
  return fallback;
}

/**
 * Parses plain text (TXT) or multi-line pasted prompt blocks.
 * Supports:
 * - One prompt per non-empty line
 * - Optional `Title | Prompt content` delimiter on a line
 * - Comments starting with `#` are ignored
 */
export function parsePlainTextPrompts(
  rawText: string,
  defaults: PromptImportDefaults,
): PromptImportResult {
  const cleaned = stripBom(rawText).replace(/\r\n/g, '\n');
  const lines = cleaned.split('\n');
  const prompts: ParsedPromptDraft[] = [];
  const warnings: string[] = [];
  let skippedCount = 0;

  lines.forEach((rawLine, index) => {
    const trimmed = sanitizeText(rawLine);
    if (!trimmed || trimmed.startsWith('#')) {
      return;
    }

    let explicitTitle: string | undefined;
    let content = trimmed;

    const pipeIdx = trimmed.indexOf('|');
    if (pipeIdx > 0 && pipeIdx < 80) {
      const maybeTitle = trimmed.slice(0, pipeIdx).trim();
      const maybeContent = trimmed.slice(pipeIdx + 1).trim();
      if (maybeTitle.length > 0 && maybeContent.length >= 3) {
        explicitTitle = maybeTitle;
        content = maybeContent;
      }
    }

    if (content.length < 3) {
      skippedCount += 1;
      warnings.push(`Line ${index + 1}: skipped because prompt text is shorter than 3 characters.`);
      return;
    }

    prompts.push({
      title: derivePromptTitle(content, explicitTitle),
      content,
      mode: defaults.mode,
      aspectRatio: defaults.aspectRatio,
    });
  });

  return { prompts, warnings, skippedCount };
}

/**
 * RFC-4180 compliant CSV parser that safely handles quoted commas, escaped quotes, and multiline cells.
 */
export function parseCsvRows(csvText: string): string[][] {
  const text = stripBom(csvText).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];

    if (inQuotes) {
      if (char === '"') {
        const nextChar = text[i + 1];
        if (nextChar === '"') {
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      currentRow.push(currentField);
      currentField = '';
    } else if (char === '\n') {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else {
      currentField += char;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  return rows.filter((row) => row.some((cell) => cell.trim().length > 0));
}

/**
 * Parses CSV prompt imports.
 * Recognizes header columns (case-insensitive):
 * - prompt / content / text / description
 * - title / name / scene
 * - mode / generation_mode
 * - aspect_ratio / aspect / ratio
 *
 * If no recognizable header row is present, treats single-column CSV as prompt content
 * or 2+ column CSV as (title, prompt, [mode], [aspect_ratio]).
 */
export function parseCsvPrompts(
  rawCsv: string,
  defaults: PromptImportDefaults,
): PromptImportResult {
  const rows = parseCsvRows(rawCsv);
  if (rows.length === 0) {
    return { prompts: [], warnings: ['CSV file contains no non-empty rows.'], skippedCount: 0 };
  }

  const prompts: ParsedPromptDraft[] = [];
  const warnings: string[] = [];
  let skippedCount = 0;

  const firstRowNormalized = rows[0].map((cell) => cell.trim().toLowerCase().replace(/\s+/g, '_'));
  const promptColIdx = firstRowNormalized.findIndex((h) =>
    ['prompt', 'content', 'text', 'prompt_content', 'description'].includes(h),
  );
  const titleColIdx = firstRowNormalized.findIndex((h) =>
    ['title', 'name', 'scene', 'scene_title'].includes(h),
  );
  const modeColIdx = firstRowNormalized.findIndex((h) =>
    ['mode', 'generation_mode', 'type'].includes(h),
  );
  const aspectColIdx = firstRowNormalized.findIndex((h) =>
    ['aspect_ratio', 'aspect', 'ratio'].includes(h),
  );

  const hasHeader = promptColIdx !== -1 || titleColIdx !== -1 || modeColIdx !== -1;
  const startRow = hasHeader ? 1 : 0;

  for (let rowIndex = startRow; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex];
    let rawContent: string;
    let rawTitle: string | undefined;
    let rawMode: string | undefined;
    let rawAspect: string | undefined;

    if (hasHeader) {
      rawContent = promptColIdx >= 0 ? (row[promptColIdx] ?? '') : (row[0] ?? '');
      rawTitle = titleColIdx >= 0 ? row[titleColIdx] : undefined;
      rawMode = modeColIdx >= 0 ? row[modeColIdx] : undefined;
      rawAspect = aspectColIdx >= 0 ? row[aspectColIdx] : undefined;
    } else if (row.length === 1) {
      rawContent = row[0] ?? '';
    } else {
      rawTitle = row[0];
      rawContent = row[1] ?? '';
      rawMode = row[2];
      rawAspect = row[3];
    }

    const content = sanitizeText(rawContent);
    if (content.length < 3) {
      skippedCount += 1;
      warnings.push(`Row ${rowIndex + 1}: skipped because prompt content is empty or too short.`);
      continue;
    }

    const mode = normalizeModeToken(rawMode, defaults.mode);
    const aspectRatio = normalizeAspectToken(rawAspect, defaults.aspectRatio);

    if (
      rawMode &&
      rawMode.trim() &&
      mode === defaults.mode &&
      !isValidGenerationMode(
        rawMode
          .trim()
          .toLowerCase()
          .replace(/[_\s]+/g, '-'),
      )
    ) {
      const low = rawMode.trim().toLowerCase();
      if (!['t2i', 'image', 't2v', 'video', 'i2v'].includes(low)) {
        warnings.push(`Row ${rowIndex + 1}: unrecognized mode "${rawMode.trim()}", using default.`);
      }
    }

    if (mode === 'image-to-video') {
      warnings.push(
        `Row ${rowIndex + 1}: image-to-video prompts require attaching a reference image before queueing.`,
      );
    }

    prompts.push({
      title: derivePromptTitle(content, rawTitle),
      content,
      mode,
      aspectRatio,
    });
  }

  return { prompts, warnings, skippedCount };
}

export function importPromptsFromText(
  content: string,
  format: 'txt' | 'csv',
  defaults: PromptImportDefaults,
): PromptImportResult {
  return format === 'csv'
    ? parseCsvPrompts(content, defaults)
    : parsePlainTextPrompts(content, defaults);
}
