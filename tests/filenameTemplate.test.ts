import { describe, expect, it } from 'vitest';
import { buildDownloadRelativePath, deduplicateRelativePath } from '../src/utils/filenameTemplate';

describe('filenameTemplate', () => {
  it('organizes image and video outputs into project-based subdirectories with sequential numbering', () => {
    const img = buildDownloadRelativePath({
      rootFolder: 'Flow Automation',
      projectName: 'My Project',
      mediaType: 'image',
      mimeType: 'image/png',
      sceneNumber: 1,
      promptTitle: 'Dawn Cliffs',
      mode: 'text-to-image',
      template: 'scene_{scene}',
    });
    expect(img.filename).toBe('scene_001.png');
    expect(img.relativePath).toBe('Flow Automation/My Project/images/scene_001.png');

    const vid = buildDownloadRelativePath({
      rootFolder: 'Flow Automation',
      projectName: 'My Project',
      mediaType: 'video',
      mimeType: 'video/mp4',
      sceneNumber: 12,
      promptTitle: 'Rain Station',
      mode: 'text-to-video',
      template: 'scene_{scene}_{title}',
    });
    expect(vid.filename).toBe('scene_012_rain_station.mp4');
    expect(vid.relativePath).toBe('Flow Automation/My Project/videos/scene_012_rain_station.mp4');
  });

  it('deduplicates colliding download filenames cleanly', () => {
    const existing = [
      'Flow Automation/My Project/images/scene_001.png',
      'Flow Automation/My Project/images/scene_001_02.png',
    ];
    const resolved = deduplicateRelativePath(
      'Flow Automation/My Project/images/scene_001.png',
      existing,
    );
    expect(resolved.filename).toBe('scene_001_03.png');
    expect(resolved.relativePath).toBe('Flow Automation/My Project/images/scene_001_03.png');
  });
});
