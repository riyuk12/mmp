import { ProjectState } from '../state/ProjectState.js';
import { uploadAtlas } from '../gl/TextureManager.js';

/**
 * Parse a `.mmp.json` bundle string and load it into ProjectState.
 * Returns { project, bitmap } so callers (e.g. the project library) can persist it.
 */
export async function loadBundleText(text) {
  const data = JSON.parse(text);
  const { _atlasDataUrl, ...project } = data;

  let bitmap = null;
  if (_atlasDataUrl) {
    const img = new Image();
    await new Promise((res, rej) => {
      img.onload = res;
      img.onerror = rej;
      img.src = _atlasDataUrl;
    });
    bitmap = await createImageBitmap(img);
    uploadAtlas(bitmap);
  }

  ProjectState.loadProject(project, bitmap);
  return { project, bitmap };
}

/**
 * Import a .mmp.json project file.
 * @param {File} file
 */
export async function importProject(file) {
  return loadBundleText(await file.text());
}
