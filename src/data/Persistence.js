/**
 * Multi-project persistence: bridges in-memory ProjectState ↔ the IndexedDB
 * ProjectLibrary. Autosaves the *current* project (debounced), restores it on
 * boot, and migrates the old single-slot save into the library on first run.
 *
 * Storage lives in the `kv` store (db.js) via ProjectLibrary's prefixed keys.
 * The legacy single-slot keys (`project.v2`/`atlas.v2`) are migrated once into
 * a library project, then deleted.
 *
 * Public surface:
 *   installAutoSave()         wire change events → debounced autosave (+ persist())
 *   tryRestore()              boot: open current / migrated / most-recent project
 *   getCurrentProjectId()     id of the project autosave writes to
 *   newProject(name)          create + switch to a fresh blank project
 *   openProject(id)           load a library project into ProjectState
 *   saveCurrentNow()          flush the debounce immediately (await-able)
 *   clearSaved()              dev escape hatch — wipe ALL saved data
 */
import { ProjectState } from '../state/ProjectState.js';
import { EventBus } from '../utils/EventBus.js';
import { uploadAtlas } from '../gl/TextureManager.js';
import { toast } from '../ui/Toast.js';
import { idb } from './db.js';
import { ProjectLibrary } from './ProjectLibrary.js';
import { createProject } from './schema.js';

const SAVE_DEBOUNCE_MS = 600;
const LEGACY = { project: 'project.v2', atlas: 'atlas.v2', atlasKey: 'atlas.v2.key' };
const CLEAR_PENDING_KEY = 'mmp.clearPending';

let saveTimer = null;
let suspended = false;
let _currentId = null;

export function getCurrentProjectId() { return _currentId; }

function scheduleSave() {
  if (suspended) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveCurrent, SAVE_DEBOUNCE_MS);
}

function deriveName() {
  const f = ProjectState.project.atlas?.filename;
  return (f && f.replace(/\.[^.]+$/, '')) || 'Untitled';
}

/** Ensure there is a current project record to autosave into; create one lazily. */
async function ensureCurrent() {
  if (_currentId && await ProjectLibrary.exists(_currentId)) return _currentId;
  _currentId = await ProjectLibrary.create(deriveName());
  await ProjectLibrary.setCurrentId(_currentId);
  EventBus.emit('projects:changed');
  return _currentId;
}

/** Small JPEG thumbnail of the source atlas — always available, recognizable. */
function captureThumbnail() {
  try {
    const bmp = ProjectState.atlasBitmap;
    if (!bmp) return null;
    const max = 160;
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(bmp, 0, 0, w, h);
    return c.toDataURL('image/jpeg', 0.6);
  } catch { return null; }
}

function bitmapToBlob(bitmap) {
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      blob => {
        if (blob) { resolve(blob); return; }
        canvas.toBlob(b => b ? resolve(b) : reject(new Error('toBlob failed')), 'image/png');
      },
      'image/webp', 0.9,
    );
  });
}

async function saveCurrent() {
  if (suspended) return;
  try {
    const project = ProjectState.project;
    if (!project.atlas?.width) return; // nothing meaningful to save until an atlas exists

    const id = await ensureCurrent();

    // Re-encode the atlas Blob only when it actually changed (cheap dims+name key).
    const atlasKey = `${project.atlas.filename}|${project.atlas.width}x${project.atlas.height}`;
    const prev = await ProjectLibrary.getData(id);
    let atlasBlob, newKey;
    if (prev?.atlasKey !== atlasKey && ProjectState.atlasBitmap) {
      atlasBlob = await bitmapToBlob(ProjectState.atlasBitmap);
      newKey = atlasKey;
    }

    await ProjectLibrary.save(id, {
      project,
      atlasBlob,
      atlasKey: newKey ?? prev?.atlasKey,
      thumbnail: captureThumbnail(),
    });
    EventBus.emit('projects:changed');
  } catch (e) {
    if (e?.name === 'QuotaExceededError') {
      console.warn('[mmp] IndexedDB quota exceeded — save failed');
      EventBus.emit('storage:quota-exceeded');
      toast('Storage full — export your project to a file to keep it', 'error', 6000);
      suspended = true;
    } else {
      console.error('[mmp] auto-save failed:', e);
    }
  }
}

/** Flush any pending debounced save now. */
export async function saveCurrentNow() {
  clearTimeout(saveTimer);
  await saveCurrent();
}

/** Open a library project into ProjectState and make it the autosave target. */
export async function openProject(id) {
  const meta = await ProjectLibrary.getMeta(id);
  if (!meta) return false;
  // Don't lose unsaved edits to whatever is currently open.
  await saveCurrentNow();

  const data = await ProjectLibrary.getData(id);
  _currentId = id;
  await ProjectLibrary.setCurrentId(id);

  let bitmap = null;
  if (data?.atlas) { bitmap = await createImageBitmap(data.atlas); uploadAtlas(bitmap); }
  ProjectState.loadProject(data?.project ?? createProject(), bitmap);
  EventBus.emit('project:opened', id);
  return true;
}

/** Create and switch to a fresh blank project. */
export async function newProject(name = 'Untitled') {
  await saveCurrentNow();
  const id = await ProjectLibrary.create(name);
  _currentId = id;
  await ProjectLibrary.setCurrentId(id);
  ProjectState.loadProject(createProject(), null); // blank → onboarding shows until an atlas is imported
  EventBus.emit('projects:changed');
  EventBus.emit('project:opened', id);
  return id;
}

/** Move the old single-slot save (project.v2 / atlas.v2) into a library project. */
async function migrateLegacy() {
  const project = await idb.get(LEGACY.project);
  if (!project) return null;
  try {
    const atlasBlob = await idb.get(LEGACY.atlas);
    const atlasKey = await idb.get(LEGACY.atlasKey);
    const id = await ProjectLibrary.create(
      (project.atlas?.filename || '').replace(/\.[^.]+$/, '') || 'Recovered project'
    );
    await ProjectLibrary.save(id, { project, atlasBlob, atlasKey, thumbnail: null });
    await ProjectLibrary.setCurrentId(id);
    await idb.del(LEGACY.project);
    await idb.del(LEGACY.atlas);
    await idb.del(LEGACY.atlasKey);
    toast('Moved your saved project into the new project library', 'success', 3000);
    return id;
  } catch (e) {
    console.error('[mmp] legacy → library migration failed:', e);
    return null;
  }
}

/**
 * Boot restore. Opens, in order: the current project, a migrated legacy project,
 * or the most-recently-updated project. Returns true if one was loaded.
 */
export async function tryRestore() {
  try {
    if (safeLocalGet(CLEAR_PENDING_KEY)) {
      try { await idb.clear(); } catch (e) { console.error('[mmp] deferred clear failed:', e); }
      safeLocalRemove(CLEAR_PENDING_KEY);
      return false;
    }

    let id = await ProjectLibrary.getCurrentId();
    if (id && !(await ProjectLibrary.exists(id))) id = null;
    if (!id) id = await migrateLegacy();
    if (!id) {
      const list = await ProjectLibrary.list();
      if (list.length) id = list[0].id;
    }
    if (!id) return false;
    return await openProject(id);
  } catch (e) {
    console.error('[mmp] failed to restore from IndexedDB', e);
    return false;
  }
}

/** Dev escape hatch — wipe ALL saved projects + legacy keys, then (caller) reload. */
export async function clearSaved() {
  suspended = true;
  clearTimeout(saveTimer);
  safeLocalSet(CLEAR_PENDING_KEY, '1');
  safeLocalRemove('mmp.project.v1');
  safeLocalRemove('mmp.atlas.v1');
  safeLocalRemove('mmp.atlas.v1.key');
  try {
    await idb.clear();
    safeLocalRemove(CLEAR_PENDING_KEY);
  } catch (e) {
    console.error('[mmp] clearSaved failed:', e);
  }
}

function safeLocalGet(key)    { try { return localStorage.getItem(key); } catch { return null; } }
function safeLocalSet(key, v)  { try { localStorage.setItem(key, v); } catch { /* swallow */ } }
function safeLocalRemove(key)  { try { localStorage.removeItem(key); } catch { /* swallow */ } }

async function requestPersistentStorage() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) {
      await navigator.storage.persist();
    }
  } catch { /* best-effort */ }
}

/** Wire up autosave listeners + request persistent storage. */
export function installAutoSave() {
  EventBus.on('regions:changed',    scheduleSave);
  EventBus.on('bones:changed',      scheduleSave);
  EventBus.on('animations:changed', scheduleSave);
  EventBus.on('atlas:changed',      scheduleSave);
  EventBus.on('skin:changed',       scheduleSave);
  EventBus.on('parameters:changed', scheduleSave);
  EventBus.on('timeline:refresh',   scheduleSave);
  EventBus.on('groups:changed',     scheduleSave);
  EventBus.on('reference:changed',  scheduleSave);
  window.addEventListener('beforeunload', () => { saveCurrent(); });
  requestPersistentStorage();
}
