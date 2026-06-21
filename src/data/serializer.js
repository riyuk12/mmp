import { ProjectState } from '../state/ProjectState.js';

/**
 * Serialize the current project to a self-contained `.mmp.json` string — the
 * project JSON with the atlas image embedded as a base64 PNG data URL. Reused
 * by both the download path (exportProject) and disk save (diskIO).
 */
export async function serializeProjectBundle() {
  const project = ProjectState.project;
  const bitmap = ProjectState.atlasBitmap;

  let atlasDataUrl = '';
  if (bitmap) {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    atlasDataUrl = canvas.toDataURL('image/png');
  }

  return JSON.stringify({ ...project, _atlasDataUrl: atlasDataUrl }, null, 2);
}

/** Suggested file name for the current project (no path, includes extension). */
export function suggestedFileName() {
  const base = ProjectState.project.atlas?.filename?.replace(/\.[^.]+$/, '') || 'project';
  return base + '.mmp.json';
}

/** Export the current project as a JSON file download (FSA-free fallback). */
export async function exportProject() {
  const json = await serializeProjectBundle();
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = suggestedFileName();
  a.click();
  URL.revokeObjectURL(url);
}
