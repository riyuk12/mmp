import { ProjectState } from '../state/ProjectState.js';
import { SelectionState } from '../state/SelectionState.js';
import { ComposeRenderer } from '../ui/ComposeRenderer.js';
import { EventBus } from '../utils/EventBus.js';

// Phase 1 — Touch target inflation (P008 / 07-implementation-risks.md).
// All values are in screen pixels (divided by viewport.zoom at draw / hit-test
// time) so they remain a comfortable thumb size regardless of zoom level.
const HANDLE_R     = 14;  // screen px — scale corner handle half-size (was 7)
const ROT_DIST     = 40;  // screen px above bbox top for rotation handle (was 30)
const VERTEX_HIT_R = 22;  // screen px vertex hit-test radius (was 8)
const ANCHOR_HIT_R = 22;  // screen px anchor handle hit-test radius (was 10)

// ── Geometry helpers ──────────────────────────────────────────────────────────

function sign(px, py, ax, ay, bx, by) {
  return (px - bx) * (ay - by) - (ax - bx) * (py - by);
}

function pointInTriangle(px, py, a, b, c) {
  const d1 = sign(px, py, a.x, a.y, b.x, b.y);
  const d2 = sign(px, py, b.x, b.y, c.x, c.y);
  const d3 = sign(px, py, c.x, c.y, a.x, a.y);
  const hasNeg = (d1 < 0) || (d2 < 0) || (d3 < 0);
  const hasPos = (d1 > 0) || (d2 > 0) || (d3 > 0);
  return !(hasNeg && hasPos);
}

// ─────────────────────────────────────────────────────────────────────────────

export class LayoutMode {
  constructor(viewport, overlayCtx) {
    this._viewport  = viewport;
    this._ovCtx     = overlayCtx;
    this._renderer  = new ComposeRenderer();

    this._subMode         = 'normal'; // 'normal' | 'vertex'
    this._selectedId      = null;
    this._vertexRegionId  = null;
    this._activeVertexIdx = null;
    this._dragState       = null;

    // Keep canvas selection in step with panel/preview selection (single source
    // of truth = SelectionState) so picking a part in the side panel shows its
    // transform handles here.
    EventBus.on('selection:changed', () => {
      if (SelectionState.regionId !== this._selectedId) {
        this._selectedId = SelectionState.regionId;
        this._dragState = null;
      }
    });
  }

  activate() {
    for (const region of ProjectState.project.regions) {
      ProjectState.initCompositeData(region);
    }
    this._viewport.activeTool = this;
    this._subMode    = 'normal';
    this._selectedId = null;
    this._vertexRegionId = null;
    this._dragState  = null;
  }

  deactivate() {
    this._viewport.activeTool = null;
    this._dragState = null;
  }

  drawFrame(ctx) {
    this._renderer.render(ctx, this._viewport);
    this._drawReferenceGhost(ctx);
  }

  /** Onion-skin ghost of the assembled-character reference, drawn over the parts
   *  at reference.opacity so the user can align parts underneath it. */
  _drawReferenceGhost(ctx) {
    const ref = ProjectState.project.reference;
    const bmp = ProjectState.referenceBitmap;
    if (!ref || !ref.visible || !bmp || ref.opacity <= 0) return;
    ctx.save();
    this._viewport.setTransformCtx(ctx);
    ctx.globalAlpha = ref.opacity;
    ctx.drawImage(bmp, ref.x, ref.y, ref.width * ref.scale, ref.height * ref.scale);
    ctx.restore();
  }

  drawOverlay(ctx) {
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    if (this._subMode === 'vertex' && this._vertexRegionId) {
      this._drawVertexHandles(ctx);
    } else if (this._selectedId) {
      this._drawTransformHandles(ctx, this._selectedId);
    }
  }

  get toolButtons() { return []; }

  // ── World-space radius helper ─────────────────────────────────────────────

  _wr(screenR) { return screenR / this._viewport.zoom; }

  // ── Mouse events (called by ComposeViewport with world-space coords) ──────

  onMouseDown(worldPos, e) {
    const { x: wx, y: wy } = worldPos;

    if (this._subMode === 'vertex') {
      this._vertexMouseDown(wx, wy);
      return;
    }

    // Anchor handle has highest priority when a region is selected
    if (this._selectedId) {
      const region = this._findRegion(this._selectedId);
      if (region?.compositeTransform) {
        const t = region.compositeTransform;
        const aWx = t.x + (t.anchorOffsetX ?? 0) + (t.dx ?? 0);
        const aWy = t.y + (t.anchorOffsetY ?? 0) + (t.dy ?? 0);
        if (Math.hypot(wx - aWx, wy - aWy) < this._wr(ANCHOR_HIT_R)) {
          this._dragState = {
            type: 'anchor',
            startX: wx, startY: wy,
            startTransform: { ...t },
            regionId: this._selectedId,
          };
          return;
        }
      }
    }

    // Transform handles (rotate / scale corners)
    if (this._selectedId) {
      const handleType = this._hitTestHandle(this._selectedId, wx, wy);
      if (handleType) {
        const region = this._findRegion(this._selectedId);
        const t = region.compositeTransform;
        const pivotX = t.x + (t.anchorOffsetX ?? 0) + (t.dx ?? 0);
        const pivotY = t.y + (t.anchorOffsetY ?? 0) + (t.dy ?? 0);
        this._dragState = {
          type: handleType,
          startX: wx, startY: wy,
          startTransform: { ...t },
          regionId: this._selectedId,
          startAngle: t.rotation,
          clickAngle: Math.atan2(wy - pivotY, wx - pivotX),
        };
        return;
      }
    }

    // Region body — translate
    const hit = this._hitTestRegionBody(wx, wy);
    if (hit) {
      this._selectedId = hit.id;
      SelectionState.selectRegion(hit.id);
      this._dragState = {
        type: 'translate',
        startX: wx, startY: wy,
        startTransform: { ...hit.compositeTransform },
        regionId: hit.id,
        startAngle: 0, clickAngle: 0,
      };
      return;
    }

    // Empty space → deselect
    this._selectedId = null;
    SelectionState.selectRegion(null);
  }

  onMouseMove(worldPos, e) {
    const { x: wx, y: wy } = worldPos;

    if (this._subMode === 'vertex') {
      this._vertexMouseMove(wx, wy);
      return;
    }
    if (!this._dragState) return;

    const region = this._findRegion(this._dragState.regionId);
    if (!region) return;

    const dx = wx - this._dragState.startX;
    const dy = wy - this._dragState.startY;
    const st = this._dragState.startTransform;
    const t  = region.compositeTransform;

    switch (this._dragState.type) {
      case 'translate':
        t.dx = st.dx + dx;
        t.dy = st.dy + dy;
        break;

      case 'anchor':
        // Move anchor to (wx, wy): anchorOffsetX = wx - t.x - t.dx
        t.anchorOffsetX = wx - t.x - (t.dx ?? 0);
        t.anchorOffsetY = wy - t.y - (t.dy ?? 0);
        break;

      case 'rotate': {
        const pivotX = t.x + (t.anchorOffsetX ?? 0) + (t.dx ?? 0);
        const pivotY = t.y + (t.anchorOffsetY ?? 0) + (t.dy ?? 0);
        const angle  = Math.atan2(wy - pivotY, wx - pivotX);
        t.rotation   = st.rotation + angle - this._dragState.clickAngle;
        break;
      }

      default: { // scale handles
        const pivotX    = t.x + (t.anchorOffsetX ?? 0) + (t.dx ?? 0);
        const pivotY    = t.y + (t.anchorOffsetY ?? 0) + (t.dy ?? 0);
        const startDist = Math.hypot(this._dragState.startX - pivotX, this._dragState.startY - pivotY);
        const curDist   = Math.hypot(wx - pivotX, wy - pivotY);
        if (startDist < 1e-3) break;
        const ratio = curDist / startDist;
        t.scaleX = st.scaleX * ratio;
        t.scaleY = st.scaleY * ratio;
        break;
      }
    }
  }

  onMouseUp(worldPos, e) {
    this._dragState = null;
  }

  onDblClick(worldPos, e) {
    const { x: wx, y: wy } = worldPos;

    if (this._subMode === 'normal') {
      const hit = this._hitTestRegionBody(wx, wy);
      if (hit) {
        this._vertexRegionId  = hit.id;
        this._subMode         = 'vertex';
        this._activeVertexIdx = null;
      }
    } else {
      this._subMode        = 'normal';
      this._vertexRegionId = null;
      this._activeVertexIdx = null;
    }
  }

  onKeyDown(e) {
    if (e.code === 'Escape' && this._subMode === 'vertex') {
      this._subMode        = 'normal';
      this._vertexRegionId = null;
      this._activeVertexIdx = null;
    }
  }

  // ── Vertex sub-mode ────────────────────────────────────────────────────────

  _vertexMouseDown(wx, wy) {
    const region = this._findRegion(this._vertexRegionId);
    if (!region) return;
    const t   = region.compositeTransform;
    const cvp = region.compositeVertexPositions;
    const wR  = this._wr(VERTEX_HIT_R);
    for (let i = 0; i < cvp.length; i++) {
      const dp = this._renderer.applyTransform(t, cvp[i]);
      if (Math.hypot(wx - dp.x, wy - dp.y) < wR) {
        this._activeVertexIdx = i;
        return;
      }
    }
    this._activeVertexIdx = null;
  }

  _vertexMouseMove(wx, wy) {
    if (this._activeVertexIdx === null) return;
    const region = this._findRegion(this._vertexRegionId);
    if (!region) return;
    const t      = region.compositeTransform;
    const pivotX = t.x + (t.anchorOffsetX ?? 0);
    const pivotY = t.y + (t.anchorOffsetY ?? 0);
    // Inverse TRS: world pos → local atlas-space position
    const rx = wx - pivotX - (t.dx ?? 0);
    const ry = wy - pivotY - (t.dy ?? 0);
    const cos = Math.cos(-t.rotation), sin = Math.sin(-t.rotation);
    region.compositeVertexPositions[this._activeVertexIdx] = {
      x: (t.scaleX !== 0 ? (cos * rx - sin * ry) / t.scaleX : 0) + pivotX,
      y: (t.scaleY !== 0 ? (sin * rx + cos * ry) / t.scaleY : 0) + pivotY,
    };
  }

  // ── Hit testing (world space) ─────────────────────────────────────────────

  _hitTestRegionBody(wx, wy) {
    const regions = [...ProjectState.project.regions]
      .sort((a, b) => b.drawOrder - a.drawOrder); // front to back

    for (const region of regions) {
      if (!region.compositeTransform || !region.compositeVertexPositions) continue;
      const t   = region.compositeTransform;
      const cvp = region.compositeVertexPositions;
      const { indices } = region.mesh;

      for (let i = 0; i < indices.length; i += 3) {
        const i0 = indices[i], i1 = indices[i+1], i2 = indices[i+2];
        const cp0 = cvp[i0], cp1 = cvp[i1], cp2 = cvp[i2];
        if (!cp0 || !cp1 || !cp2) continue;
        const d0 = this._renderer.applyTransform(t, cp0);
        const d1 = this._renderer.applyTransform(t, cp1);
        const d2 = this._renderer.applyTransform(t, cp2);
        if (pointInTriangle(wx, wy, d0, d1, d2)) return region;
      }
    }
    return null;
  }

  _hitTestHandle(regionId, wx, wy) {
    const region = this._findRegion(regionId);
    if (!region) return null;
    const bb = this._getBounds(region);
    if (!bb) return null;
    const wR = this._wr(HANDLE_R + 4);

    // Rotation handle (above bbox top)
    const rotDistW = this._wr(ROT_DIST);
    const rotHX = bb.cx, rotHY = bb.minY - rotDistW;
    if (Math.hypot(wx - rotHX, wy - rotHY) < wR) return 'rotate';

    // Corner scale handles
    const corners = [
      { type: 'scale-tl', hx: bb.minX, hy: bb.minY },
      { type: 'scale-tr', hx: bb.maxX, hy: bb.minY },
      { type: 'scale-bl', hx: bb.minX, hy: bb.maxY },
      { type: 'scale-br', hx: bb.maxX, hy: bb.maxY },
    ];
    for (const { type, hx, hy } of corners) {
      if (Math.hypot(wx - hx, wy - hy) < wR) return type;
    }
    return null;
  }

  /** AABB of all transformed vertex positions in world space. */
  _getBounds(region) {
    if (!region.compositeTransform || !region.compositeVertexPositions) return null;
    const t   = region.compositeTransform;
    const cvp = region.compositeVertexPositions;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const lp of cvp) {
      const dp = this._renderer.applyTransform(t, lp);
      if (dp.x < minX) minX = dp.x; if (dp.x > maxX) maxX = dp.x;
      if (dp.y < minY) minY = dp.y; if (dp.y > maxY) maxY = dp.y;
    }
    return { minX, minY, maxX, maxY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
  }

  _findRegion(id) {
    return ProjectState.project.regions.find(r => r.id === id) ?? null;
  }

  // ── Overlay drawing (viewport world-space coords) ─────────────────────────

  _drawTransformHandles(ctx, regionId) {
    const region = this._findRegion(regionId);
    if (!region) return;
    const bb = this._getBounds(region);
    if (!bb) return;
    const t = region.compositeTransform;
    const z = this._viewport.zoom;

    ctx.save();
    this._viewport.setTransformCtx(ctx);

    // Dashed bounding box
    ctx.strokeStyle = 'rgba(74, 144, 217, 0.8)';
    ctx.lineWidth   = 1 / z;
    ctx.setLineDash([4 / z, 3 / z]);
    ctx.strokeRect(bb.minX, bb.minY, bb.maxX - bb.minX, bb.maxY - bb.minY);
    ctx.setLineDash([]);

    // Corner scale handles (white squares with blue border)
    const corners = [
      { x: bb.minX, y: bb.minY }, { x: bb.maxX, y: bb.minY },
      { x: bb.minX, y: bb.maxY }, { x: bb.maxX, y: bb.maxY },
    ];
    const hr = HANDLE_R / z;
    ctx.fillStyle   = '#fff';
    ctx.strokeStyle = '#4a90d9';
    ctx.lineWidth   = 1.5 / z;
    for (const { x, y } of corners) {
      ctx.beginPath();
      ctx.rect(x - hr, y - hr, hr * 2, hr * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Rotation handle stem + circle
    const rotDistW = ROT_DIST / z;
    const rotHX = bb.cx, rotHY = bb.minY - rotDistW;
    ctx.strokeStyle = '#4a90d9';
    ctx.lineWidth   = 1.5 / z;
    ctx.beginPath();
    ctx.moveTo(bb.cx, bb.minY);
    ctx.lineTo(rotHX, rotHY);
    ctx.stroke();

    ctx.fillStyle   = '#e8c47a';
    ctx.strokeStyle = '#4a90d9';
    ctx.lineWidth   = 1.5 / z;
    ctx.beginPath();
    ctx.arc(rotHX, rotHY, HANDLE_R / z, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Anchor handle (orange cross at pivot-in-world)
    const aWx = t.x + (t.anchorOffsetX ?? 0) + (t.dx ?? 0);
    const aWy = t.y + (t.anchorOffsetY ?? 0) + (t.dy ?? 0);
    const ar  = 6 / z;
    ctx.strokeStyle = '#ff8c00';
    ctx.lineWidth   = 1.5 / z;
    ctx.beginPath();
    ctx.moveTo(aWx - ar, aWy); ctx.lineTo(aWx + ar, aWy);
    ctx.moveTo(aWx, aWy - ar); ctx.lineTo(aWx, aWy + ar);
    ctx.stroke();

    ctx.restore();
  }

  _drawVertexHandles(ctx) {
    const region = this._findRegion(this._vertexRegionId);
    if (!region) return;
    const t   = region.compositeTransform;
    const cvp = region.compositeVertexPositions;
    const { indices } = region.mesh;
    const z = this._viewport.zoom;

    ctx.save();
    this._viewport.setTransformCtx(ctx);

    // Triangle wireframe
    if (indices.length >= 3) {
      ctx.strokeStyle = 'rgba(122, 179, 232, 0.3)';
      ctx.lineWidth   = 1 / z;
      for (let i = 0; i < indices.length; i += 3) {
        const i0 = indices[i], i1 = indices[i+1], i2 = indices[i+2];
        const cp0 = cvp[i0], cp1 = cvp[i1], cp2 = cvp[i2];
        if (!cp0 || !cp1 || !cp2) continue;
        const d0 = this._renderer.applyTransform(t, cp0);
        const d1 = this._renderer.applyTransform(t, cp1);
        const d2 = this._renderer.applyTransform(t, cp2);
        ctx.beginPath();
        ctx.moveTo(d0.x, d0.y); ctx.lineTo(d1.x, d1.y);
        ctx.lineTo(d2.x, d2.y); ctx.closePath();
        ctx.stroke();
      }
    }

    // Vertex dots
    for (let i = 0; i < cvp.length; i++) {
      const dp      = this._renderer.applyTransform(t, cvp[i]);
      const isActive = this._activeVertexIdx === i;
      ctx.fillStyle   = isActive ? '#e84a4a' : '#7ab3e8';
      ctx.strokeStyle = isActive ? '#ff6666' : '#4a90d9';
      ctx.lineWidth   = 1.5 / z;
      ctx.beginPath();
      ctx.arc(dp.x, dp.y, (isActive ? 6 : 4) / z, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();
  }
}
