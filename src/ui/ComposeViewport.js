import { EventBus } from '../utils/EventBus.js';

/**
 * Pan/zoom viewport for the 2D compose canvas (LayoutMode / RigMode /
 * AnimateMode). Phase 1 Touch Contract version — see `MouseHandler.js` header
 * for the design notes.
 *
 * Same input pipeline as the GL canvas: Pointer Events, per-pointer Map keyed
 * on `pointerId`, `pointercancel` rolls back any in-flight tool gesture, and
 * two-finger touch enters a pinch (pan + zoom around centroid).
 *
 * The public API matches the legacy ComposeViewport: `panX`, `panY`, `zoom`,
 * `screenToWorld`, `worldToScreen`, `fitRect`, `setTransformCtx`, `activeTool`,
 * `destroy`.
 */

const LONG_PRESS_MS = 550;
const LONG_PRESS_PX = 8;
const ZOOM_MIN      = 0.05;
const ZOOM_MAX      = 20;

export class ComposeViewport {
  constructor(canvas) {
    this.panX = 0;
    this.panY = 0;
    this.zoom = 1;
    this._canvas = canvas;
    this.activeTool = null;

    /** Pointer state map keyed on pointerId. */
    this._pointers = new Map();

    this._mode        = 'idle'; // 'idle' | 'tool' | 'pan' | 'pinch'
    this._toolPointer = null;
    this._panPointer  = null;
    this._panAnchor   = null;
    this._pinch       = null;
    this._spaceDown   = false;

    this._longPressTimer = null;
    this._longPressFired = false;
    this._longPressStart = null;

    // Last cursor coords (canvas-local) — kept for HUDs that read it directly.
    this.mouseX = 0;
    this.mouseY = 0;

    // Bind once so we can detach in destroy().
    this._onPointerDown   = this._handlePointerDown.bind(this);
    this._onPointerMove   = this._handlePointerMove.bind(this);
    this._onPointerUp     = this._handlePointerUp.bind(this);
    this._onPointerCancel = this._handlePointerCancel.bind(this);
    this._onPointerLost   = this._handlePointerCancel.bind(this);
    this._onWheel         = this._handleWheel.bind(this);
    this._onDblClick      = this._handleDblClick.bind(this);
    this._onKeyDown       = this._handleKeyDown.bind(this);
    this._onKeyUp         = this._handleKeyUp.bind(this);

    canvas.addEventListener('pointerdown',          this._onPointerDown);
    canvas.addEventListener('pointermove',          this._onPointerMove);
    canvas.addEventListener('pointerup',            this._onPointerUp);
    canvas.addEventListener('pointercancel',        this._onPointerCancel);
    canvas.addEventListener('lostpointercapture',   this._onPointerLost);
    canvas.addEventListener('wheel',                this._onWheel, { passive: false });
    canvas.addEventListener('dblclick',             this._onDblClick);
    window.addEventListener('keydown',              this._onKeyDown);
    window.addEventListener('keyup',                this._onKeyUp);
  }

  destroy() {
    this._canvas.removeEventListener('pointerdown',        this._onPointerDown);
    this._canvas.removeEventListener('pointermove',        this._onPointerMove);
    this._canvas.removeEventListener('pointerup',          this._onPointerUp);
    this._canvas.removeEventListener('pointercancel',      this._onPointerCancel);
    this._canvas.removeEventListener('lostpointercapture', this._onPointerLost);
    this._canvas.removeEventListener('wheel',              this._onWheel);
    this._canvas.removeEventListener('dblclick',           this._onDblClick);
    window.removeEventListener('keydown',                  this._onKeyDown);
    window.removeEventListener('keyup',                    this._onKeyUp);
    this._cancelLongPress();
  }

  // ─── Coords ────────────────────────────────────────────────────────────────

  screenToWorld(sx, sy) {
    return { x: (sx - this.panX) / this.zoom, y: (sy - this.panY) / this.zoom };
  }

  worldToScreen(wx, wy) {
    return { x: wx * this.zoom + this.panX, y: wy * this.zoom + this.panY };
  }

  /** Center and fit a rect (x,y,w,h) in the canvas. */
  fitRect(x, y, w, h) {
    const cw = this._canvas.width, ch = this._canvas.height;
    if (w <= 0 || h <= 0) return;
    const zx = cw / w, zy = ch / h;
    this.zoom = Math.min(zx, zy) * 0.9;
    this.panX = (cw - w * this.zoom) / 2 - x * this.zoom;
    this.panY = (ch - h * this.zoom) / 2 - y * this.zoom;
  }

  /** Apply viewport transform to a 2D context (world → screen). */
  setTransformCtx(ctx) {
    ctx.setTransform(this.zoom, 0, 0, this.zoom, this.panX, this.panY);
  }

  // ─── Pointer handlers ──────────────────────────────────────────────────────

  _handlePointerDown(e) {
    try { e.target.setPointerCapture(e.pointerId); } catch (_) {}
    const pos = this._canvasPos(e);
    const snap = {
      startX: pos.x, startY: pos.y,
      x: pos.x, y: pos.y,
      startTime: performance.now(),
      type: e.pointerType,
    };
    this._pointers.set(e.pointerId, snap);
    this.mouseX = pos.x;
    this.mouseY = pos.y;

    const count = this._pointers.size;

    if (count >= 2 && !this._hasPen()) {
      this._cancelActiveToolDrag();
      this._cancelPan();
      this._cancelLongPress();
      this._startPinch();
      return;
    }

    // Pan: middle mouse OR space + primary.
    if (e.button === 1 || (e.button === 0 && this._spaceDown)) {
      this._mode       = 'pan';
      this._panPointer = e.pointerId;
      this._panAnchor  = { offsetX: pos.x - this.panX, offsetY: pos.y - this.panY };
      e.preventDefault();
      return;
    }

    if (count === 1 && this.activeTool?.onMouseDown) {
      this._mode        = 'tool';
      this._toolPointer = e.pointerId;
      const world = this.screenToWorld(pos.x, pos.y);
      this._scheduleLongPress(snap, world);
      this.activeTool.onMouseDown(world, e);
    }
  }

  _handlePointerMove(e) {
    const tracked = this._pointers.get(e.pointerId);
    if (!tracked) return;
    const pos = this._canvasPos(e);
    tracked.x = pos.x;
    tracked.y = pos.y;

    if (e.pointerId === this._toolPointer || this._pointers.size === 1) {
      this.mouseX = pos.x;
      this.mouseY = pos.y;
    }

    if (this._mode === 'pinch' && this._pinch) {
      this._updatePinch();
      return;
    }

    if (this._mode === 'pan' && e.pointerId === this._panPointer && this._panAnchor) {
      this.panX = pos.x - this._panAnchor.offsetX;
      this.panY = pos.y - this._panAnchor.offsetY;
      return;
    }

    if (this._mode === 'tool' && e.pointerId === this._toolPointer) {
      if (this._longPressTimer && this._longPressStart) {
        const dx = pos.x - this._longPressStart.x;
        const dy = pos.y - this._longPressStart.y;
        if (Math.hypot(dx, dy) > LONG_PRESS_PX) this._cancelLongPress();
      }
      if (this.activeTool?.onMouseMove) {
        const world = this.screenToWorld(pos.x, pos.y);
        this.activeTool.onMouseMove(world, e);
      }
    }
  }

  _handlePointerUp(e) {
    const tracked = this._pointers.get(e.pointerId);
    this._pointers.delete(e.pointerId);
    try { e.target.releasePointerCapture(e.pointerId); } catch (_) {}
    if (!tracked) return;

    if (this._mode === 'pinch') {
      this._endPinch();
      return;
    }

    if (this._mode === 'pan' && e.pointerId === this._panPointer) {
      this._cancelPan();
      return;
    }

    if (this._mode === 'tool' && e.pointerId === this._toolPointer) {
      const pos = this._canvasPos(e);
      const consumed = this._longPressFired;
      this._cancelLongPress();
      this._toolPointer = null;
      this._mode        = 'idle';
      if (!consumed && this.activeTool?.onMouseUp) {
        this.activeTool.onMouseUp(this.screenToWorld(pos.x, pos.y), e);
      }
    }
  }

  _handlePointerCancel(e) {
    const wasTool  = (e.pointerId === this._toolPointer);
    const wasPan   = (e.pointerId === this._panPointer);
    const wasPinch = (this._pinch && (e.pointerId === this._pinch.id1 || e.pointerId === this._pinch.id2));

    this._pointers.delete(e.pointerId);
    try { e.target.releasePointerCapture(e.pointerId); } catch (_) {}

    if (wasTool)  this._cancelActiveToolDrag();
    if (wasPan)   this._cancelPan();
    if (wasPinch) this._endPinch();
    this._cancelLongPress();
  }

  _handleWheel(e) {
    e.preventDefault();
    const { x: sx, y: sy } = this._canvasPos(e);
    // Pinch (trackpad) / ⌘+wheel / real mouse wheel → zoom; plain two-finger
    // trackpad swipe → pan. See MouseHandler._onWheel for the rationale.
    const pinch = e.ctrlKey || e.metaKey;
    const mouseWheel = e.deltaMode !== 0 ||
      (e.deltaX === 0 && Math.abs(e.deltaY) >= 40 && Number.isInteger(e.deltaY));
    if (pinch || mouseWheel) {
      const k = pinch ? 0.01 : 0.002;
      let factor = Math.exp(-e.deltaY * k);
      factor = Math.max(0.5, Math.min(2, factor));
      const newZoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, this.zoom * factor));
      const realFactor = newZoom / this.zoom;
      this.panX = sx - (sx - this.panX) * realFactor;
      this.panY = sy - (sy - this.panY) * realFactor;
      this.zoom = newZoom;
    } else {
      this.panX -= e.deltaX;
      this.panY -= e.deltaY;
    }
  }

  _handleDblClick(e) {
    if (this.activeTool?.onDblClick) {
      const { x: sx, y: sy } = this._canvasPos(e);
      this.activeTool.onDblClick(this.screenToWorld(sx, sy), e);
    }
  }

  _handleKeyDown(e) {
    if (e.code === 'Space') {
      this._spaceDown = true;
      e.preventDefault();
    }
    this.activeTool?.onKeyDown?.(e);
  }

  _handleKeyUp(e) {
    if (e.code === 'Space') this._spaceDown = false;
  }

  // ─── Pinch ─────────────────────────────────────────────────────────────────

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

    // Pan
    const dx = newCentroid.x - p.centroid.x;
    const dy = newCentroid.y - p.centroid.y;
    this.panX += dx;
    this.panY += dy;

    // Zoom around new centroid.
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

  // ─── Helpers ───────────────────────────────────────────────────────────────

  _canvasPos(e) {
    const r = this._canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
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
      if (this._longPressStart && this._mode === 'tool') {
        this._longPressFired = true;
        EventBus.emit('longpress', {
          worldPos:  { x: this._longPressStart.worldX, y: this._longPressStart.worldY },
          screenPos: { x: this._longPressStart.x, y: this._longPressStart.y },
          pointerType: this._longPressStart.type,
        });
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
    this._longPressStart = null;
  }
}
