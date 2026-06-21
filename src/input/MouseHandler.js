import { getCanvas } from '../gl/context.js';
import { EventBus } from '../utils/EventBus.js';

/**
 * Pan / zoom controller for the GL atlas canvas that dispatches input events
 * to the currently-active tool.
 *
 * **Phase 1 Touch Contract** — rewritten on top of Pointer Events to satisfy
 * P004 (Pointer Events), P005 (touch-action), P010 (pointercancel), and
 * P011 (multi-touch ordering) from `docs/07a-risks-platform.md`.
 *
 * Key invariants:
 *   1. All gestures key off a single `Map<pointerId, PointerSnapshot>` filled
 *      on `pointerdown` and drained on **both** `pointerup` and
 *      `pointercancel`. Never assume `pointerup` will fire.
 *   2. Exactly one canvas listener for each event — `setPointerCapture` on the
 *      target means we always receive the matching `pointermove` / `pointerup`
 *      / `pointercancel` even when the finger leaves the canvas bounds.
 *   3. Two active touch pointers cancel any in-flight single-pointer tool drag
 *      via a synthetic `onPointerCancel()` before pinch state takes over.
 *   4. `pen` and `touch` are not mixed: while a `pen` pointer is in the map,
 *      pinch is suppressed (matches iPadOS palm-rejection semantics).
 *
 * The legacy name `MouseHandler` is preserved so `main.js` doesn't break, and
 * the public surface (`panX`, `panY`, `zoom`, `screenToWorld`, `worldToScreen`,
 * `fitRect`, `activeTool`) is unchanged.
 */

const LONG_PRESS_MS  = 550;
const LONG_PRESS_PX  = 8;
const ZOOM_MIN       = 0.05;
const ZOOM_MAX       = 20;
const PAN_THRESHOLD  = 0; // Pixel slop for "did the second pointer move?"

export class MouseHandler {
  constructor() {
    this.panX = 0;
    this.panY = 0;
    this.zoom = 1;

    /** Active tool: { onMouseDown, onMouseMove, onMouseUp, onDblClick, onPointerCancel? } */
    this.activeTool = null;

    /** Tracked pointers — keyed on `pointerId`. */
    this._pointers = new Map();

    /** Last cursor in CANVAS-LOCAL coords (kept around for HUD code). */
    this.mouseX = 0;
    this.mouseY = 0;

    // Gesture state machine.
    this._mode        = 'idle'; // 'idle' | 'tool' | 'pan' | 'pinch'
    this._toolPointer = null;   // pointerId driving the current tool drag
    this._panPointer  = null;   // pointerId driving middle/space pan
    this._panAnchor   = null;   // { offsetX, offsetY } at pan start
    this._pinch       = null;   // { id1, id2, centroid, distance }
    this._spaceDown   = false;

    // Long-press tracking on the single active tool pointer.
    this._longPressTimer    = null;
    this._longPressFired    = false;
    this._longPressStart    = null; // { x, y, worldX, worldY, type }

    this._bind();
  }

  // ─── Public coordinate helpers (unchanged API) ──────────────────────────────

  screenToWorld(sx, sy) {
    return {
      x: (sx - this.panX) / this.zoom,
      y: (sy - this.panY) / this.zoom,
    };
  }

  worldToScreen(wx, wy) {
    return {
      x: wx * this.zoom + this.panX,
      y: wy * this.zoom + this.panY,
    };
  }

  /** Center the view on a rect (x,y,w,h) in world space. */
  fitRect(x, y, w, h) {
    const canvas = getCanvas();
    const cw = canvas.width, ch = canvas.height;
    const scaleX = cw / (w * 1.1);
    const scaleY = ch / (h * 1.1);
    this.zoom = Math.min(scaleX, scaleY);
    this.panX = cw / 2 - (x + w / 2) * this.zoom;
    this.panY = ch / 2 - (y + h / 2) * this.zoom;
  }

  // ─── Wiring ────────────────────────────────────────────────────────────────

  _bind() {
    const canvas = getCanvas();

    // Pointer events — `setPointerCapture` means only the canvas needs listeners.
    canvas.addEventListener('pointerdown',   (e) => this._onPointerDown(e));
    canvas.addEventListener('pointermove',   (e) => this._onPointerMove(e));
    canvas.addEventListener('pointerup',     (e) => this._onPointerUp(e));
    canvas.addEventListener('pointercancel', (e) => this._onPointerCancel(e));
    // `lostpointercapture` is fired when capture is involuntarily released
    // (e.g. orientation flip) — treat the same as a cancel for that pointer.
    canvas.addEventListener('lostpointercapture', (e) => this._onPointerCancel(e));

    // Desktop wheel zoom — does not fire for touch, so it stays as-is.
    canvas.addEventListener('wheel', (e) => this._onWheel(e), { passive: false });

    // Native dblclick — Safari synthesises this from touch double-tap.
    canvas.addEventListener('dblclick', (e) => {
      if (this.activeTool?.onDblClick) {
        const w = this.screenToWorld(e.offsetX, e.offsetY);
        this.activeTool.onDblClick(w, e);
      }
    });

    // Space-to-pan stays on window so it works regardless of focus.
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space') { this._spaceDown = true; e.preventDefault(); }
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') this._spaceDown = false;
    });
  }

  // ─── Pointer-event handlers ────────────────────────────────────────────────

  _onPointerDown(e) {
    // Capture so move/up/cancel keep firing on this element even after the
    // finger drifts outside the canvas rect.
    try { e.target.setPointerCapture(e.pointerId); } catch (_) { /* node detached */ }

    const snap = this._snapshot(e);
    this._pointers.set(e.pointerId, snap);
    this.mouseX = snap.x;
    this.mouseY = snap.y;

    const count = this._pointers.size;

    // ── Promote to pinch when the SECOND touch pointer arrives. ──
    // Pen + touch never pinch (P011).
    if (count >= 2 && !this._hasPen()) {
      // Cancel any in-flight single-pointer interaction before pinch grabs
      // control (P010 contract: tool sees a clean rollback, never a
      // half-finished commit).
      this._cancelActiveToolDrag();
      this._cancelPan();
      this._cancelLongPress();
      this._startPinch();
      return;
    }

    // ── Pan: middle button OR space + primary button. ──
    if (e.button === 1 || (e.button === 0 && this._spaceDown)) {
      this._mode       = 'pan';
      this._panPointer = e.pointerId;
      this._panAnchor  = { offsetX: snap.x - this.panX, offsetY: snap.y - this.panY };
      e.preventDefault();
      return;
    }

    // ── Tool drag (single pointer). ──
    if (count === 1 && this.activeTool?.onMouseDown) {
      this._mode        = 'tool';
      this._toolPointer = e.pointerId;
      const world = this.screenToWorld(snap.x, snap.y);
      this._scheduleLongPress(snap, world);
      this.activeTool.onMouseDown(world, e);
    }
  }

  _onPointerMove(e) {
    const tracked = this._pointers.get(e.pointerId);
    if (!tracked) return;

    const snap = this._snapshot(e);
    tracked.x = snap.x;
    tracked.y = snap.y;
    tracked.type = snap.type;

    if (e.pointerId === this._toolPointer || this._pointers.size === 1) {
      this.mouseX = snap.x;
      this.mouseY = snap.y;
    }

    if (this._mode === 'pinch' && this._pinch) {
      this._updatePinch();
      return;
    }

    if (this._mode === 'pan' && e.pointerId === this._panPointer && this._panAnchor) {
      this.panX = snap.x - this._panAnchor.offsetX;
      this.panY = snap.y - this._panAnchor.offsetY;
      return;
    }

    if (this._mode === 'tool' && e.pointerId === this._toolPointer) {
      // Long-press: cancel as soon as the finger moves far enough.
      if (this._longPressTimer && this._longPressStart) {
        const dx = snap.x - this._longPressStart.x;
        const dy = snap.y - this._longPressStart.y;
        if (Math.hypot(dx, dy) > LONG_PRESS_PX) this._cancelLongPress();
      }
      if (this.activeTool?.onMouseMove) {
        const world = this.screenToWorld(snap.x, snap.y);
        this.activeTool.onMouseMove(world, e);
      }
    }
  }

  _onPointerUp(e) {
    const tracked = this._pointers.get(e.pointerId);
    this._pointers.delete(e.pointerId);
    try { e.target.releasePointerCapture(e.pointerId); } catch (_) {}
    if (!tracked) return;

    if (this._mode === 'pinch') {
      // First of the pinching pointers lifted → end the pinch outright.
      // The second pointer becoming the only active pointer does NOT promote
      // back to a tool drag (would commit unintended strokes).
      this._endPinch();
      // If only one pointer remains, ignore it until lifted as well.
      return;
    }

    if (this._mode === 'pan' && e.pointerId === this._panPointer) {
      this._cancelPan();
      return;
    }

    if (this._mode === 'tool' && e.pointerId === this._toolPointer) {
      const sx = e.offsetX ?? tracked.x;
      const sy = e.offsetY ?? tracked.y;
      const consumedByLongPress = this._longPressFired;
      this._cancelLongPress();
      this._toolPointer = null;
      this._mode        = 'idle';
      if (!consumedByLongPress && this.activeTool?.onMouseUp) {
        const world = this.screenToWorld(sx, sy);
        this.activeTool.onMouseUp(world, e);
      }
    }
  }

  _onPointerCancel(e) {
    const wasToolPointer = (e.pointerId === this._toolPointer);
    const wasPanPointer  = (e.pointerId === this._panPointer);
    const wasPinchPointer = (this._pinch && (e.pointerId === this._pinch.id1 || e.pointerId === this._pinch.id2));

    this._pointers.delete(e.pointerId);
    try { e.target.releasePointerCapture(e.pointerId); } catch (_) {}

    if (wasToolPointer) {
      this._cancelActiveToolDrag();
    }
    if (wasPanPointer) {
      this._cancelPan();
    }
    if (wasPinchPointer) {
      this._endPinch();
    }
    this._cancelLongPress();
  }

  _onWheel(e) {
    e.preventDefault();
    const mx = e.offsetX, my = e.offsetY;
    // Pinch-zoom (trackpad) arrives as wheel + ctrlKey; ⌘/ctrl + wheel too. A
    // real mouse wheel sends coarse, vertical-only steps (line mode, or large
    // integer pixel deltas). Both ZOOM. Anything else — a trackpad two-finger
    // swipe — PANS, so trackpad users can finally pan the work area.
    const pinch = e.ctrlKey || e.metaKey;
    const mouseWheel = e.deltaMode !== 0 ||
      (e.deltaX === 0 && Math.abs(e.deltaY) >= 40 && Number.isInteger(e.deltaY));
    if (pinch || mouseWheel) {
      // Gentle, magnitude-scaled zoom (clamped per event) instead of a fixed
      // 1.1x per event — a small flick now nudges, not leaps.
      const k = pinch ? 0.01 : 0.002;
      let factor = Math.exp(-e.deltaY * k);
      factor = Math.max(0.5, Math.min(2, factor));
      const newZoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, this.zoom * factor));
      const realFactor = newZoom / this.zoom;
      this.panX = mx - (mx - this.panX) * realFactor;
      this.panY = my - (my - this.panY) * realFactor;
      this.zoom = newZoom;
    } else {
      this.panX -= e.deltaX;
      this.panY -= e.deltaY;
    }
  }

  // ─── Pinch ──────────────────────────────────────────────────────────────────

  _startPinch() {
    const ids = [...this._pointers.keys()].slice(0, 2);
    if (ids.length < 2) return;
    const [id1, id2] = ids;
    const p1 = this._pointers.get(id1);
    const p2 = this._pointers.get(id2);
    const centroid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
    const distance = Math.max(1, Math.hypot(p2.x - p1.x, p2.y - p1.y));
    this._pinch = { id1, id2, centroid, distance };
    this._mode  = 'pinch';
  }

  _updatePinch() {
    const p = this._pinch;
    if (!p) return;
    const p1 = this._pointers.get(p.id1);
    const p2 = this._pointers.get(p.id2);
    if (!p1 || !p2) return;
    const newCentroid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
    const newDistance = Math.max(1, Math.hypot(p2.x - p1.x, p2.y - p1.y));

    // Pan from centroid delta.
    const dx = newCentroid.x - p.centroid.x;
    const dy = newCentroid.y - p.centroid.y;
    if (Math.hypot(dx, dy) > PAN_THRESHOLD) {
      this.panX += dx;
      this.panY += dy;
    }

    // Zoom around the (new) centroid.
    const ratio   = newDistance / p.distance;
    const newZoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, this.zoom * ratio));
    const realFactor = newZoom / this.zoom;
    if (realFactor !== 1) {
      const cx = newCentroid.x, cy = newCentroid.y;
      this.panX = cx - (cx - this.panX) * realFactor;
      this.panY = cy - (cy - this.panY) * realFactor;
      this.zoom = newZoom;
    }

    p.centroid = newCentroid;
    p.distance = newDistance;
  }

  _endPinch() {
    this._pinch = null;
    this._mode  = 'idle';
  }

  // ─── Helpers ────────────────────────────────────────────────────────────────

  _snapshot(e) {
    return {
      startX: e.offsetX,
      startY: e.offsetY,
      x: e.offsetX,
      y: e.offsetY,
      startTime: performance.now(),
      type: e.pointerType,
    };
  }

  _hasPen() {
    for (const p of this._pointers.values()) if (p.type === 'pen') return true;
    return false;
  }

  _cancelActiveToolDrag() {
    if (this._mode !== 'tool') return;
    this._mode = 'idle';
    this._toolPointer = null;
    this.activeTool?.onPointerCancel?.();
  }

  _cancelPan() {
    if (this._mode === 'pan') this._mode = 'idle';
    this._panPointer = null;
    this._panAnchor  = null;
  }

  _scheduleLongPress(snap, worldPos) {
    this._cancelLongPress();
    this._longPressFired = false;
    this._longPressStart = { x: snap.x, y: snap.y, worldX: worldPos.x, worldY: worldPos.y, type: snap.type };
    this._longPressTimer = setTimeout(() => {
      // Verify the pointer is still down and hasn't moved far enough to cancel.
      if (this._longPressStart && this._mode === 'tool') {
        this._longPressFired = true;
        EventBus.emit('longpress', {
          worldPos:  { x: this._longPressStart.worldX, y: this._longPressStart.worldY },
          screenPos: { x: this._longPressStart.x, y: this._longPressStart.y },
          pointerType: this._longPressStart.type,
        });
        // Cancel the in-flight tool drag so the eventual pointerup does NOT
        // commit (long-press wins).
        this.activeTool?.onPointerCancel?.();
      }
      this._longPressTimer = null;
    }, LONG_PRESS_MS);
  }

  _cancelLongPress() {
    if (this._longPressTimer) {
      clearTimeout(this._longPressTimer);
      this._longPressTimer = null;
    }
    // `_longPressFired` is intentionally NOT reset here — `_onPointerUp` reads
    // it to decide whether to suppress the tool's onMouseUp.
    this._longPressStart = null;
  }
}
