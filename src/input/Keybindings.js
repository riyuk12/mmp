/**
 * Keybindings — the single global hotkey module for MMP.
 *
 * Imported for side effect from main.js; on load it installs ONE window
 * `keydown` listener (in addition to main.js's existing one, which owns only
 * Space / Digit1-4 — no overlap with the keys below).
 *
 * Every handler returns early when focus is in an INPUT/TEXTAREA so typing in a
 * field never triggers a shortcut. Undo/redo call the real UndoHistory module
 * directly (no stub events). All other "missing" primitives the design flagged
 * (a keyframe clipboard, an all-keyframe-times helper, an fps/frame step) are
 * implemented locally here using existing lower-level APIs — ProjectState is
 * NOT modified.
 */
import { EventBus } from '../utils/EventBus.js';
import { ProjectState } from '../state/ProjectState.js';
import { AnimationState } from '../state/AnimationState.js';
import { SelectionState } from '../state/SelectionState.js';
import { AnimHelper } from '../core/Animation.js';
import { createAnimation } from '../data/schema.js';
import { exportProject } from '../data/serializer.js';
import { undo, redo } from '../state/UndoHistory.js';

// No `fps` field exists anywhere in the project schema; flagged in the contract.
// One animation frame at 24fps is the step for the comma/period scrubbing keys.
const FRAME_DURATION = 1 / 24;

// Module-private keyframe clipboard. Shape:
//   { boneId, frames: [{ property, value, easing }] }
let _kfClipboard = null;

/** Properties a bone track can animate — the copy/paste + nudge surface. */
const BONE_PROPS = ['x', 'y', 'rotation', 'scaleX', 'scaleY'];

/**
 * Collect every distinct keyframe time in an animation, in ascending order.
 * Times are de-duplicated at millisecond resolution so co-located keyframes on
 * different tracks count once. Resolves the "missing keyframe-times helper".
 */
function getAllKeyframeTimes(anim) {
  if (!anim) return [];
  const set = new Set();
  for (const track of anim.tracks)
    for (const kf of track.keyframes) set.add(Math.round(kf.time * 1000));
  return Array.from(set).sort((a, b) => a - b).map(ms => ms / 1000);
}

/** Copy the selected bone's keyframes that sit AT the playhead (within 5ms). */
function copyKeyframes() {
  const anim = AnimationState.activeAnimation;
  const boneId = SelectionState.boneId;
  if (!anim || !boneId) return;
  const time = AnimationState.currentTime;
  const frames = [];
  for (const property of BONE_PROPS) {
    const track = anim.tracks.find(t => t.boneId === boneId && t.property === property);
    if (!track) continue;
    const kf = track.keyframes.find(k => Math.abs(k.time - time) < 0.005);
    if (kf) frames.push({ property, value: kf.value, easing: kf.easing ?? 'linear' });
  }
  if (frames.length) _kfClipboard = { boneId, frames };
}

/** Paste the clipboard's keyframes onto the selected bone AT the playhead. */
function pasteKeyframes() {
  const anim = AnimationState.activeAnimation;
  const boneId = SelectionState.boneId;
  if (!anim || !boneId || !_kfClipboard) return;
  const time = AnimationState.currentTime;
  for (const frame of _kfClipboard.frames) {
    const track = AnimHelper.getOrCreateTrack(anim, boneId, frame.property);
    AnimHelper.setKeyframe(track, time, frame.value, frame.easing);
  }
  EventBus.emit('timeline:refresh');
}

/** Jump the playhead to the nearest keyframe time on the given side. */
function jumpKeyframe(dir) {
  const anim = AnimationState.activeAnimation;
  const times = getAllKeyframeTimes(anim);
  if (!times.length) return;
  const t = AnimationState.currentTime;
  if (dir < 0) {
    let prev = null;
    for (const k of times) { if (k < t - 0.001) prev = k; else break; }
    if (prev !== null) AnimationState.setTime(prev);
  } else {
    const next = times.find(k => k > t + 0.001);
    if (next !== undefined) AnimationState.setTime(next);
  }
}

/** Nudge the selected bone or region by `delta` px along an axis. */
function nudge(axis, delta) {
  if (SelectionState.boneId) {
    const node = ProjectState.hierarchy.getBone(SelectionState.boneId);
    if (!node) return;
    const lt = node.localTransform;
    const props = axis === 'x' ? { x: lt.x + delta } : { y: lt.y + delta };
    ProjectState.updateBoneTransform(SelectionState.boneId, props);
    ProjectState.hierarchy.updateAll();
    EventBus.emit('inspector:refresh');
  } else if (SelectionState.regionId) {
    const region = ProjectState.project.regions.find(r => r.id === SelectionState.regionId);
    if (!region || !region.compositeTransform) return;
    if (axis === 'x') region.compositeTransform.dx += delta;
    else region.compositeTransform.dy += delta;
    // No regions:changed (that would rebuild buffers); a time tick repaints.
    EventBus.emit('time:changed', AnimationState.currentTime);
  }
}

window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
  const ctrl = e.ctrlKey || e.metaKey; // Cmd on macOS, Ctrl elsewhere

  // ── Undo / Redo ────────────────────────────────────────────────────────────
  if (ctrl && (e.code === 'KeyZ' || e.key === 'z' || e.key === 'Z') && !e.shiftKey) {
    e.preventDefault(); undo(); return;
  }
  if (ctrl && (e.code === 'KeyZ' || e.key === 'z' || e.key === 'Z') && e.shiftKey) {
    e.preventDefault(); redo(); return;
  }
  if (e.ctrlKey && (e.code === 'KeyY' || e.key === 'y' || e.key === 'Y') && !e.shiftKey) {
    e.preventDefault(); redo(); return; // Windows redo convention
  }

  // ── Clipboard ──────────────────────────────────────────────────────────────
  if (ctrl && e.code === 'KeyC' && !e.shiftKey) { copyKeyframes(); return; }
  if (ctrl && e.code === 'KeyV' && !e.shiftKey) { pasteKeyframes(); return; }

  // ── Save / Export ────────────────────────────────────────────────────────────
  if (ctrl && e.code === 'KeyS') { e.preventDefault(); exportProject(); return; }

  // Everything below is a bare key (no modifier).
  if (ctrl) return;

  switch (e.code) {
    case 'KeyK':
      EventBus.emit('animate:addKeyframe');
      break;

    case 'Delete':
    case 'Backspace':
      if (SelectionState.boneId) {
        ProjectState.deleteBone(SelectionState.boneId);
        SelectionState.selectBone(null);
      } else if (SelectionState.regionId) {
        ProjectState.deleteRegion(SelectionState.regionId);
        SelectionState.selectRegion(null);
      }
      break;

    case 'KeyN': {
      const anim = createAnimation('animation_' + (ProjectState.project.animations.length + 1));
      ProjectState.addAnimation(anim);
      SelectionState.selectAnimation(anim.id);
      break;
    }

    case 'Comma':
      AnimationState.setTime(AnimationState.currentTime - FRAME_DURATION);
      break;
    case 'Period':
      AnimationState.setTime(AnimationState.currentTime + FRAME_DURATION);
      break;

    case 'BracketLeft':
      jumpKeyframe(-1);
      break;
    case 'BracketRight':
      jumpKeyframe(1);
      break;

    case 'ArrowLeft':
      e.preventDefault(); nudge('x', e.shiftKey ? -10 : -1);
      break;
    case 'ArrowRight':
      e.preventDefault(); nudge('x', e.shiftKey ? 10 : 1);
      break;
    case 'ArrowUp':
      e.preventDefault(); nudge('y', e.shiftKey ? -10 : -1);
      break;
    case 'ArrowDown':
      e.preventDefault(); nudge('y', e.shiftKey ? 10 : 1);
      break;
  }
});
