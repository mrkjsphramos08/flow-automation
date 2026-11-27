import type { GenerationMode } from '../types/domain';
import { sanitizePathSegment } from '../types/validation';

export interface FilenameBuildOptions {
  rootFolder: string;
  projectName: string;
  mediaType: 'image' | 'video';
  mimeType: string;
  sceneNumber: number;
  promptTitle: string;
  mode: GenerationMode;
  template: string;
  date?: Date;
}

export function extensionFromMimeType(mimeType: string, mediaType: 'image' | 'video'): string {
  const normalized = mimeType.toLowerCase().split(';')[0].trim();
  switch (normalized) {
    case 'image/png':
      return 'png';
    case 'image/jpeg':
    case 'image/jpg':
      return 'jpg';
    case 'image/webp':
      return 'webp';
    case 'video/mp4':
      return 'mp4';
    case 'video/webm':
      return 'webm';
    default:
      return mediaType === 'image' ? 'png' : 'mp4';
  }
}

export function slugifySegment(raw: string, fallback = 'prompt'): string {
  const safe = sanitizePathSegment(raw, fallback)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return safe || fallback;
}

/**
 * Formats a Chrome-Downloads-compatible relative path organized by project and media type:
 * Example: `Flow Automation/My Project/images/scene_001.png`
 *
 * Supported template tokens:
 * - `{scene}`: zero-padded 3-digit scene number (e.g. `001`)
 * - `{title}`: sanitized lowercase slug of prompt title
 * - `{mode}`: generation mode (`text-to-image`, `text-to-video`, `image-to-video`)
 * - `{project}`: sanitized slug of project name
 * - `{date}`: YYYYMMDD date stamp
 */
export function buildDownloadRelativePath(options: FilenameBuildOptions): {
  filename: string;
  relativePath: string;
} {
  const root = sanitizePathSegment(options.rootFolder, 'Flow Automation');
  const project = sanitizePathSegment(options.projectName, 'My Project');
  const mediaDir = options.mediaType === 'image' ? 'images' : 'videos';
  const ext = extensionFromMimeType(options.mimeType, options.mediaType);
  const scenePadded = String(Math.max(1, Math.floor(options.sceneNumber))).padStart(3, '0');
  const dateObj = options.date ?? new Date();
  const dateStamp = `${dateObj.getUTCFullYear()}${String(dateObj.getUTCMonth() + 1).padStart(2, '0')}${String(dateObj.getUTCDate()).padStart(2, '0')}`;

  const rawRendered = options.template
    .replace(/\{scene\}/g, scenePadded)
    .replace(/\{title\}/g, slugifySegment(options.promptTitle))
    .replace(/\{mode\}/g, options.mode)
    .replace(/\{project\}/g, slugifySegment(project, 'project'))
    .replace(/\{date\}/g, dateStamp);

  const safeBase = sanitizePathSegment(rawRendered, `scene_${scenePadded}`).replace(/\s+/g, '_');
  const filename = `${safeBase}.${ext}`;
  const relativePath = `${root}/${project}/${mediaDir}/${filename}`;

  return { filename, relativePath };
}

/**
 * Ensures unique download filenames when duplicate relative paths are detected.
 * Example: `scene_001.png` -> `scene_001_02.png`
 */
export function deduplicateRelativePath(
  candidatePath: string,
  existingPaths: Iterable<string>,
): { filename: string; relativePath: string } {
  const existingSet = new Set<string>();
  for (const path of existingPaths) {
    existingSet.add(path.toLowerCase());
  }

  const extractFilename = (fullPath: string): string => {
    const parts = fullPath.split('/');
    return parts[parts.length - 1] ?? fullPath;
  };

  if (!existingSet.has(candidatePath.toLowerCase())) {
    return {
      filename: extractFilename(candidatePath),
      relativePath: candidatePath,
    };
  }

  const lastSlash = candidatePath.lastIndexOf('/');
  const dir = lastSlash >= 0 ? candidatePath.slice(0, lastSlash + 1) : '';
  const baseName = lastSlash >= 0 ? candidatePath.slice(lastSlash + 1) : candidatePath;
  const lastDot = baseName.lastIndexOf('.');
  const stem = lastDot > 0 ? baseName.slice(0, lastDot) : baseName;
  const ext = lastDot > 0 ? baseName.slice(lastDot) : '';

  let suffix = 2;
  while (suffix < 9999) {
    const padded = String(suffix).padStart(2, '0');
    const nextFile = `${stem}_${padded}${ext}`;
    const nextPath = `${dir}${nextFile}`;
    if (!existingSet.has(nextPath.toLowerCase())) {
      return { filename: nextFile, relativePath: nextPath };
    }
    suffix += 1;
  }

  const fallbackFile = `${stem}_${Date.now()}${ext}`;
  return { filename: fallbackFile, relativePath: `${dir}${fallbackFile}` };
}
