/**
 * Save / open a project to the user's real disk.
 *
 * Uses the File System Access API (showSaveFilePicker / showOpenFilePicker)
 * where available — Chromium only — which allows true overwrite and a
 * remembered FileSystemFileHandle for one-tap re-save. Everywhere else
 * (Safari, Firefox) it falls back to a download (<a download>) and an
 * <input type="file"> picker. See:
 *   https://developer.chrome.com/docs/capabilities/web-apis/file-system-access
 */
import { serializeProjectBundle, suggestedFileName } from './serializer.js';
import { loadBundleText } from './deserializer.js';

export const HAS_FS_SAVE = typeof window !== 'undefined' && 'showSaveFilePicker' in window;
export const HAS_FS_OPEN = typeof window !== 'undefined' && 'showOpenFilePicker' in window;

const PICKER_TYPES = [{
  description: 'MMP project',
  accept: { 'application/json': ['.mmp.json', '.mmp', '.json'] },
}];

async function ensureReadWrite(handle) {
  const opts = { mode: 'readwrite' };
  if ((await handle.queryPermission(opts)) === 'granted') return true;
  return (await handle.requestPermission(opts)) === 'granted';
}

function downloadText(text, name) {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function pickFileFallback() {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.mmp.json,.mmp,.json,application/json';
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.click();
  });
}

/**
 * Write the current project to disk.
 * @param {{handle?: FileSystemFileHandle, suggestedName?: string, saveAs?: boolean}} opts
 * @returns {Promise<{handle: FileSystemFileHandle|null, method: 'fsa'|'download'}>}
 */
export async function saveToDisk(opts = {}) {
  const text = await serializeProjectBundle();
  const name = opts.suggestedName || suggestedFileName();

  if (HAS_FS_SAVE) {
    try {
      let handle = (!opts.saveAs && opts.handle) ? opts.handle : null;
      if (!handle) {
        handle = await window.showSaveFilePicker({ suggestedName: name, types: PICKER_TYPES });
      }
      if (await ensureReadWrite(handle)) {
        const writable = await handle.createWritable();
        await writable.write(text);
        await writable.close();
        return { handle, method: 'fsa' };
      }
    } catch (e) {
      if (e?.name === 'AbortError') throw e; // user cancelled the dialog — let caller no-op
      console.warn('[mmp] FS save failed, falling back to download:', e);
    }
  }

  downloadText(text, name);
  return { handle: null, method: 'download' };
}

/**
 * Open a project from disk into ProjectState.
 * @returns {Promise<{handle: FileSystemFileHandle|null, name: string}|null>} null if cancelled.
 */
export async function openFromDisk() {
  if (HAS_FS_OPEN) {
    try {
      const [handle] = await window.showOpenFilePicker({ types: PICKER_TYPES, multiple: false });
      const file = await handle.getFile();
      await loadBundleText(await file.text());
      return { handle, name: file.name };
    } catch (e) {
      if (e?.name === 'AbortError') return null; // user cancelled
      console.warn('[mmp] FS open failed, falling back to <input>:', e);
    }
  }

  const file = await pickFileFallback();
  if (!file) return null;
  await loadBundleText(await file.text());
  return { handle: null, name: file.name };
}
