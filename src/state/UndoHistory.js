import { EventBus } from '../utils/EventBus.js';
import { ProjectState } from './ProjectState.js';
import { uploadAtlas } from '../gl/TextureManager.js';

/**
 * Undo / redo history.
 *
 * A self-contained, bounded ring of deep-cloned project snapshots. It makes NO
 * changes to ProjectState — restore reuses the canonical load path:
 * `uploadAtlas(bitmap)` then `ProjectState.loadProject(snapshot, bitmap)` (the
 * same order as Persistence.tryRestore, Persistence.js:182-183), then emits the
 * two events loadProject omits (`parameters:changed`, `timeline:refresh`) so the
 * ParameterPanel and Timeline refresh.
 *
 * The atlas ImageBitmap is stable for the session and is NOT part of the cloned
 * `project`, so it is never cloned — we just hand `ProjectState.atlasBitmap`
 * straight back on restore.
 *
 * Public API: initUndoHistory(), undo(), redo(), canUndo, canRedo.
 * Owns (introduces) one event: `undo:changed`.
 */

const MAX_DEPTH   = 50;   // bounded ring; shift() oldest past this
const DEBOUNCE_MS = 300;  // coalesce rapid mutations into one snapshot

const undoStack = [];
const redoStack = [];

/** Deep clone of the state that was current BEFORE the last mutation. */
let _current = null;
/** Set true for the duration of _restore() so its own emits don't enqueue. */
let _paused = false;
/** Debounce timer for _commit. */
let _timer = null;

/** The project shape (schema.js) is plain data only — safe to JSON round-trip. */
function _deepClone(project) {
  return JSON.parse(JSON.stringify(project));
}

/** Re-clone the live project into _current. */
function _refreshCurrent() {
  _current = _deepClone(ProjectState.project);
}

/** Wired to the mutation events; debounces _commit unless paused. */
function _onMutation() {
  if (_paused) return;
  clearTimeout(_timer);
  _timer = setTimeout(_commit, DEBOUNCE_MS);
}

/**
 * Push the PRE-change snapshot onto the undo stack, drop the redo branch, and
 * re-snapshot the now-current state.
 */
function _commit() {
  undoStack.push(_current);
  if (undoStack.length > MAX_DEPTH) undoStack.shift();
  redoStack.length = 0;
  _refreshCurrent();
  EventBus.emit('undo:changed', { canUndo: true, canRedo: false });
}

/**
 * Restore a snapshot through the canonical load path. `_paused` guards against
 * the restore's own emits re-enqueueing a snapshot.
 */
function _restore(snapshot) {
  _paused = true;
  clearTimeout(_timer);

  const bitmap = ProjectState.atlasBitmap;
  if (bitmap) uploadAtlas(bitmap);
  ProjectState.loadProject(snapshot, bitmap);

  // loadProject does NOT emit these; ParameterPanel + Timeline need them.
  EventBus.emit('parameters:changed');
  EventBus.emit('timeline:refresh');
  // Let the active mode re-init derived rest state (AnimateMode re-captures
  // _restTransforms + LBS snapshots) against the restored project — emitted
  // while still paused so the re-init can't enqueue a snapshot.
  EventBus.emit('project:restored');

  _paused = false;
  _refreshCurrent();
  EventBus.emit('undo:changed', { canUndo: canUndo(), canRedo: canRedo() });
}

// ── Public API ───────────────────────────────────────────────────────────────

export const canUndo = () => undoStack.length > 0;
export const canRedo = () => redoStack.length > 0;

/** Restore the previous snapshot. No-op if there is nothing to undo. */
export function undo() {
  if (undoStack.length === 0) return;
  redoStack.push(_current);
  _restore(undoStack.pop());
}

/** Re-apply an undone snapshot. No-op if there is nothing to redo. */
export function redo() {
  if (redoStack.length === 0) return;
  undoStack.push(_current);
  _restore(redoStack.pop());
}

/** Call once at startup (from main.js). */
export function initUndoHistory() {
  _refreshCurrent();                 // snapshot the clean startup state
  const EVENTS = ['regions:changed', 'bones:changed', 'animations:changed',
                  'skin:changed', 'parameters:changed', 'timeline:refresh',
                  'groups:changed'];
  for (const ev of EVENTS) EventBus.on(ev, _onMutation);
  // A whole-project replacement (atlas import / project load) invalidates
  // history. loadProject always emits `atlas:changed` alongside `project:loaded`,
  // so this also covers project loads — no separate `project:loaded` listener.
  EventBus.on('atlas:changed', () => {
    if (_paused) return;
    undoStack.length = 0;
    redoStack.length = 0;
    clearTimeout(_timer);
    _refreshCurrent();
    EventBus.emit('undo:changed', { canUndo: false, canRedo: false });
  });
}
