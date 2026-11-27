import {
  ASPECT_RATIOS,
  GENERATION_MODES,
  type AppSettings,
  type AspectRatio,
  type GenerationMode,
  type ProviderId,
  type ReferenceAsset,
} from './domain';

export interface ValidationResult<T> {
  valid: boolean;
  value?: T;
  errors: string[];
}

export interface PromptDraftInput {
  title?: string;
  content: string;
  mode: GenerationMode;
  aspectRatio?: AspectRatio;
  referenceAsset?: ReferenceAsset;
}

const MAX_TITLE_LENGTH = 120;
const MAX_PROMPT_LENGTH = 4000;
const MAX_FOLDER_SEGMENT_LENGTH = 64;

/**
 * Removes ASCII control characters (except newline and tab) and trims surrounding space.
 * Safe for untrusted imported text or provider strings.
 */
export function sanitizeText(raw: string, maxLength = MAX_PROMPT_LENGTH): string {
  // Strip null bytes and C0/C1 control characters while preserving normal newlines
  let cleaned = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code === 10 || code === 13 || code === 9 || (code >= 32 && code !== 127)) {
      cleaned += raw[i];
    }
  }
  return cleaned.replace(/\r\n/g, '\n').trim().slice(0, maxLength);
}

/**
 * Sanitizes a single path segment for Chrome Downloads API relative paths.
 * Prevents path traversal (`..`), leading/trailing dots, and illegal filesystem characters.
 */
export function sanitizePathSegment(raw: string, fallback = 'untitled'): string {
  const cleaned = sanitizeText(raw, MAX_FOLDER_SEGMENT_LENGTH)
    .replace(/[<>:"/\\|?*]/g, ' ')
    .replace(/\.{2,}/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '');

  if (!cleaned) {
    return fallback;
  }

  return cleaned.slice(0, MAX_FOLDER_SEGMENT_LENGTH);
}

export function isValidGenerationMode(value: unknown): value is GenerationMode {
  return typeof value === 'string' && (GENERATION_MODES as readonly string[]).includes(value);
}

export function isValidAspectRatio(value: unknown): value is AspectRatio {
  return typeof value === 'string' && (ASPECT_RATIOS as readonly string[]).includes(value);
}

export function isValidProviderId(value: unknown): value is ProviderId {
  return value === 'mock' || value === 'google-flow';
}

export function derivePromptTitle(content: string, explicitTitle?: string): string {
  const cleanTitle = explicitTitle ? sanitizeText(explicitTitle, MAX_TITLE_LENGTH) : '';
  if (cleanTitle.length > 0) {
    return cleanTitle;
  }
  const singleLine = sanitizeText(content, MAX_TITLE_LENGTH).replace(/\s+/g, ' ');
  if (singleLine.length <= 54) {
    return singleLine || 'Untitled Prompt';
  }
  return `${singleLine.slice(0, 51).trimEnd()}...`;
}

export function validatePromptInput(input: PromptDraftInput): ValidationResult<{
  title: string;
  content: string;
  mode: GenerationMode;
  aspectRatio?: AspectRatio;
  referenceAsset?: ReferenceAsset;
}> {
  const errors: string[] = [];

  if (typeof input.content !== 'string') {
    errors.push('Prompt content must be text.');
  }

  const sanitizedContent = typeof input.content === 'string' ? sanitizeText(input.content) : '';
  if (sanitizedContent.length === 0) {
    errors.push('Prompt content is required.');
  } else if (sanitizedContent.length < 3) {
    errors.push('Prompt content must be at least 3 characters.');
  }

  if (!isValidGenerationMode(input.mode)) {
    errors.push('Selected generation mode is invalid.');
  }

  if (input.aspectRatio !== undefined && !isValidAspectRatio(input.aspectRatio)) {
    errors.push('Selected aspect ratio is invalid.');
  }

  if (input.mode === 'image-to-video' && !input.referenceAsset) {
    errors.push('Image-to-video mode requires a reference asset.');
  }

  if (input.referenceAsset) {
    if (!input.referenceAsset.name.trim()) {
      errors.push('Reference asset must include a filename.');
    }
    if (!input.referenceAsset.mimeType.startsWith('image/')) {
      errors.push('Reference asset must be an image file.');
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const sanitizedReference = input.referenceAsset
    ? {
        ...input.referenceAsset,
        name: sanitizePathSegment(input.referenceAsset.name, 'reference.png'),
      }
    : undefined;

  return {
    valid: true,
    errors: [],
    value: {
      title: derivePromptTitle(sanitizedContent, input.title),
      content: sanitizedContent,
      mode: input.mode,
      aspectRatio: input.aspectRatio,
      referenceAsset: sanitizedReference,
    },
  };
}

export function validateSettings(
  input: Partial<AppSettings>,
  base: AppSettings,
): ValidationResult<AppSettings> {
  const errors: string[] = [];
  const next: AppSettings = { ...base, ...input };

  if (!isValidProviderId(next.activeProviderId)) {
    errors.push('Active provider selection is invalid.');
  }
  if (!isValidGenerationMode(next.defaultMode)) {
    errors.push('Default generation mode is invalid.');
  }
  if (!isValidAspectRatio(next.defaultAspectRatio)) {
    errors.push('Default aspect ratio is invalid.');
  }

  const cleanProject = sanitizePathSegment(next.projectName, '');
  if (!cleanProject) {
    errors.push('Project name must contain at least one valid filename character.');
  } else {
    next.projectName = cleanProject;
  }

  const cleanRoot = sanitizePathSegment(next.downloadRootFolder, '');
  if (!cleanRoot) {
    errors.push('Download root folder must contain at least one valid filename character.');
  } else {
    next.downloadRootFolder = cleanRoot;
  }

  const cleanTemplate = sanitizeText(next.filenameTemplate, 80);
  if (!cleanTemplate) {
    errors.push('Filename template cannot be empty.');
  } else if (
    cleanTemplate.includes('..') ||
    cleanTemplate.includes('/') ||
    cleanTemplate.includes('\\')
  ) {
    errors.push(
      'Filename template must not include path separators or parent directory references.',
    );
  } else {
    next.filenameTemplate = cleanTemplate;
  }

  if (!Number.isInteger(next.maxRetries) || next.maxRetries < 0 || next.maxRetries > 5) {
    errors.push('Max retries must be an integer between 0 and 5.');
  }

  if (
    !Number.isInteger(next.retryDelayMs) ||
    next.retryDelayMs < 250 ||
    next.retryDelayMs > 60000
  ) {
    errors.push('Retry delay must be between 250 ms and 60,000 ms.');
  }

  if (
    !Number.isInteger(next.logRetentionLimit) ||
    next.logRetentionLimit < 25 ||
    next.logRetentionLimit > 1000
  ) {
    errors.push('Log retention limit must be between 25 and 1,000 entries.');
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return { valid: true, value: next, errors: [] };
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export const MAX_IMPORTED_MEDIA_BYTES = 25 * 1024 * 1024; // 25 MB local storage cap

export const ALLOWED_IMPORTED_IMAGE_MIMES = new Set<string>([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
]);

export const ALLOWED_IMPORTED_VIDEO_MIMES = new Set<string>([
  'video/mp4',
  'video/webm',
  'video/quicktime',
]);

export interface ImportedMediaFileCandidate {
  name: string;
  mimeType: string;
  sizeBytes: number;
  sceneNumber?: number;
  notes?: string;
}

export interface ValidatedImportedMediaCandidate {
  sanitizedName: string;
  originalFilename: string;
  mediaType: 'image' | 'video';
  mimeType: string;
  sizeBytes: number;
  sceneNumber?: number;
  notes?: string;
}

function inferMimeTypeFromExtension(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.avif')) return 'image/avif';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  return '';
}

/**
 * Validates locally imported image or video files before saving to IndexedDB and local metadata.
 */
export function validateImportedMediaFile(
  input: ImportedMediaFileCandidate,
): ValidationResult<ValidatedImportedMediaCandidate> {
  const errors: string[] = [];

  if (typeof input.name !== 'string' || input.name.trim().length === 0) {
    errors.push('Media file must have a filename.');
  }

  const normalizedMime =
    (typeof input.mimeType === 'string' && input.mimeType.trim().toLowerCase()) ||
    inferMimeTypeFromExtension(input.name || '');

  let mediaType: 'image' | 'video' | null = null;
  if (ALLOWED_IMPORTED_IMAGE_MIMES.has(normalizedMime)) {
    mediaType = 'image';
  } else if (ALLOWED_IMPORTED_VIDEO_MIMES.has(normalizedMime)) {
    mediaType = 'video';
  } else {
    errors.push(
      `Unsupported media type "${normalizedMime || 'unknown'}". Supported formats: PNG, JPEG, WebP, GIF, AVIF, MP4, WebM, MOV.`,
    );
  }

  if (
    typeof input.sizeBytes !== 'number' ||
    !Number.isFinite(input.sizeBytes) ||
    input.sizeBytes <= 0
  ) {
    errors.push('Media file appears empty or unreadable.');
  } else if (input.sizeBytes > MAX_IMPORTED_MEDIA_BYTES) {
    errors.push(
      `Media file exceeds the 25 MB local storage limit (${Math.round(input.sizeBytes / (1024 * 1024))} MB).`,
    );
  }

  if (
    input.sceneNumber !== undefined &&
    (!Number.isInteger(input.sceneNumber) || input.sceneNumber < 1 || input.sceneNumber > 9999)
  ) {
    errors.push('Scene number must be a whole number between 1 and 9999.');
  }

  if (errors.length > 0 || !mediaType) {
    return { valid: false, errors };
  }

  const sanitizedName = sanitizePathSegment(
    input.name,
    mediaType === 'image' ? 'imported-image.png' : 'imported-video.mp4',
  );
  const notes = input.notes ? sanitizeText(input.notes, 300) : undefined;

  return {
    valid: true,
    errors: [],
    value: {
      sanitizedName,
      originalFilename: sanitizeText(input.name, 160),
      mediaType,
      mimeType: normalizedMime,
      sizeBytes: Math.floor(input.sizeBytes),
      sceneNumber: input.sceneNumber,
      notes: notes || undefined,
    },
  };
}
