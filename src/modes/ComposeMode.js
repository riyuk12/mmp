import { ProjectState } from '../state/ProjectState.js';
import { SelectionState } from '../state/SelectionState.js';
import { ComposeRenderer } from '../ui/ComposeRenderer.js';

const HANDLE_R       = 7;   // scale corner handle half-size (px)
const ROT_DIST       = 30;  // px above bbox top for rotation handle
const VERTEX_HIT_R   = 8;   // vertex hit-test radius (px)

// ── Geometry helpers ─────────────────────────────────────────────────────────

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

export class ComposeMode {
  constructor(composeCtx, composeOverlayCtx) {
    this._ctx     = composeCtx;
    this._ovCtx   = composeOverlayCtx;
    this._canvas  = composeCtx.canvas;
    this._renderer = new ComposeRenderer();

    this._subMode         = 'normal'; // 'normal' | 'vertex'
    this._selectedId      = null;
    this._vertexRegionId  = null;
    this._activeVertexIdx = null;
    this._dragState       = null;

    // Bound listeners (stored so they can be removed)
    this._onMouseDown = this._handleMouseDown.bind(this);
    this._onMouseMove = this._handleMouseMove.bind(this);
    this._onMouseUp   = this._handleMouseUp.bind(this);
    this._onDblClick  = this._handleDblClick.bind(this);
    this._onKeyDown   = this._handleKeyDown.bind(this);
  }

  activate() {
    for (const region of ProjectState.project.regions) {
      ProjectState.initCompositeData(region);
    }
    this._canvas.addEventListener('mousedown', this._onMouseDown);
    this._canvas.addEventListener('mousemove', this._onMouseMove);
    this._canvas.addEventListener('dblclick',  this._onDblClick);
    window.addEventListener('mouseup',  this._onMouseUp);
    window.addEventListener('keydown',  this._onKeyDown);
    this._subMode    = 'normal';
    this._selectedId = null;
    this._vertexRegionId = null;
    this._dragState  = null;
  }

  deactivate() {
    this._canvas.removeEventListener('mousedown', this._onMouseDown);
    this._canvas.removeEventListener('mousemove', this._onMouseMove);
    this._canvas.removeEventListener('dblclick',  this._onDblClick);
    window.removeEventListener('mouseup',  this._onMouseUp);
    window.removeEventListener('keydown',  this._onKeyDown);
    this._dragState = null;
  }

  /** Called each RAF frame — renders the main compose canvas. */
  drawFrame(ctx) {
    this._renderer.render(ctx);
  }

  /** Called each RAF frame — draws handles on the overlay canvas. */
  drawOverlay(ctx) {
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    if (this._subMode === 'vertex' && this._vertexRegionId) {
      this._drawVertexHandles(ctx);
    } else if (this._selectedId) {
      this._drawTransformHandles(ctx, this._selectedId);
    }
  }

  get toolButtons() { return []; }

  // ── Mouse events ─────────────────────────────────────────────────────────

  _canvasPos(e) {
    const r = this._canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  _handleMouseDown(e) {
    const { x: cx, y: cy } = this._canvasPos(e);

    if (this._subMode === 'vertex') {
      this._vertexMouseDown(cx, cy);
      return;
    }

    // Try hitting a transform handle on the selected region first
    if (this._selectedId) {
      const handleType = this._hitTestHandle(this._selectedId, cx, cy);
      if (handleType) {
        const region = this._findRegion(this._selectedId);
        const bb = this._getBounds(region);
        this._dragState = {
          type: handleType,
          startX: cx, startY: cy,
          startTransform: { ...region.compositeTransform },
          regionId: this._selectedId,
          startAngle: region.compositeTransform.rotation,
          clickAngle: Math.atan2(cy - bb.cy, cx - bb.cx),
        };
        return;
      }
    }

    // Try hitting a region body
    const hit = this._hitTestRegionBody(cx, cy);
    if (hit) {
      this._selectedId = hit.id;
      SelectionState.selectRegion(hit.id);
      this._dragState = {
        type: 'translate',
        startX: cx, startY: cy,
        startTransform: { ...hit.compositeTransform },
        regionId: hit.id,
        startAngle: 0, clickAngle: 0,
      };
      return;
    }

    // Click on empty space — deselect
    this._selectedId = null;
    SelectionState.selectRegion(null);
  }

  _handleMouseMove(e) {
    const { x: cx, y: cy } = this._canvasPos(e);

    if (this._subMode === 'vertex') {
      this._vertexMouseMove(cx, cy);
      return;
    }
    if (!this._dragState) return;

    const region = this._findRegion(this._dragState.regionId);
    if (!region) return;

    const dx = cx - this._dragState.startX;
    const dy = cy - this._dragState.startY;
    const st = this._dragState.startTransform;
    const t  = region.compositeTransform;
    const bb = this._getBounds(region);

    switch (this._dragState.type) {
      case 'translate':
        t.x = st.x + dx;
        t.y = st.y + dy;
        break;

      case 'rotate': {
        const angle = Math.atan2(cy - bb.cy, cx - bb.cx);
        t.rotation = this._dragState.startAngle + angle - this._dragState.clickAngle;
        break;
      }

      default: { // scale-tl / scale-tr / scale-bl / scale-br
        const startDist = Math.hypot(this._dragState.startX - bb.cx, this._dragState.startY - bb.cy);
        const curDist   = Math.hypot(cx - bb.cx, cy - bb.cy);
        if (startDist < 1) break;
        const ratio = curDist / startDist;
        t.scaleX = st.scaleX * ratio;
        t.scaleY = st.scaleY * ratio;
        break;
      }
    }
  }

  _handleMouseUp() {
    this._dragState = null;
  }

  _handleDblClick(e) {
    const { x: cx, y: cy } = this._canvasPos(e);

    if (this._subMode === 'normal') {
      const hit = this._hitTestRegionBody(cx, cy);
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

  _handleKeyDown(e) {
    if (e.code === 'Escape' && this._subMode === 'vertex') {
      this._subMode        = 'normal';
      this._vertexRegionId = null;
      this._activeVertexIdx = null;
    }
  }

  // ── Vertex sub-mode ──────────────────────────────────────────────────────

  _vertexMouseDown(cx, cy) {
    const region = this._findRegion(this._vertexRegionId);
    if (!region) return;
    const t   = region.compositeTransform;
    const cvp = region.compositeVertexPositions;
    for (let i = 0; i < cvp.length; i++) {
      const dp = this._renderer.applyTransform(t, cvp[i]);
      if (Math.hypot(cx - dp.x, cy - dp.y) < VERTEX_HIT_R) {
        this._activeVertexIdx = i;
        return;
      }
    }
    this._activeVertexIdx = null;
  }

  _vertexMouseMove(cx, cy) {
    if (this._activeVertexIdx === null) return;
    const region = this._findRegion(this._vertexRegionId);
    if (!region) return;
    const t = region.compositeTransform;
    // Inverse transform: (cx,cy) → local atlas-space position
    const tx = cx - t.x, ty = cy - t.y;
    const cos = Math.cos(-t.rotation), sin = Math.sin(-t.rotation);
    const rx = cos * tx - sin * ty;
    const ry = sin * tx + cos * ty;
    region.compositeVertexPositions[this._activeVertexIdx] = {
      x: (t.scaleX !== 0 ? rx / t.scaleX : 0) + t.x,
      y: (t.scaleY !== 0 ? ry / t.scaleY : 0) + t.y,
    };
  }

  // ── Hit testing ──────────────────────────────────────────────────────────

  _hitTestRegionBody(cx, cy) {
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
        if (pointInTriangle(cx, cy, d0, d1, d2)) return region;
      }
    }
    return null;
  }

  _hitTestHandle(regionId, cx, cy) {
    const region = this._findRegion(regionId);
    if (!region) return null;
    const bb = this._getBounds(region);
    if (!bb) return null;

    // Rotation handle (circle above bbox top)
    const rotHX = bb.cx, rotHY = bb.minY - ROT_DIST;
    if (Math.hypot(cx - rotHX, cy - rotHY) < HANDLE_R + 4) return 'rotate';

    // Corner scale handles
    const corners = [
      { type: 'scale-tl', hx: bb.minX, hy: bb.minY },
      { type: 'scale-tr', hx: bb.maxX, hy: bb.minY },
      { type: 'scale-bl', hx: bb.minX, hy: bb.maxY },
      { type: 'scale-br', hx: bb.maxX, hy: bb.maxY },
    ];
    for (const { type, hx, hy } of corners) {
      if (Math.hypot(cx - hx, cy - hy) < HANDLE_R + 4) return type;
    }
    return null;
  }

  /** Axis-aligned bounding box of all transformed vertex positions (canvas px). */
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
    return { minX, minY, maxX, maxY, cx: (minX+maxX)/2, cy: (minY+maxY)/2 };
  }

  _findRegion(id) {
    return ProjectState.project.regions.find(r => r.id === id) ?? null;
  }

  // ── Overlay drawing ───────────────────────────────────────────────────────

  _drawTransformHandles(ctx, regionId) {
    const region = this._findRegion(regionId);
    if (!region) return;
    const bb = this._getBounds(region);
    if (!bb) return;

    ctx.save();

    // Dashed bounding box
    ctx.strokeStyle = 'rgba(74, 144, 217, 0.8)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(bb.minX, bb.minY, bb.maxX - bb.minX, bb.maxY - bb.minY);
    ctx.setLineDash([]);

    // Corner scale handles (white squares with blue border)
    const corners = [
      { x: bb.minX, y: bb.minY }, { x: bb.maxX, y: bb.minY },
      { x: bb.minX, y: bb.maxY }, { x: bb.maxX, y: bb.maxY },
    ];
    ctx.fillStyle   = '#fff';
    ctx.strokeStyle = '#4a90d9';
    ctx.lineWidth   = 1.5;
    for (const { x, y } of corners) {
      ctx.beginPath();
      ctx.rect(x - HANDLE_R, y - HANDLE_R, HANDLE_R * 2, HANDLE_R * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Rotation handle stem + circle
    const rotHX = bb.cx, rotHY = bb.minY - ROT_DIST;
    ctx.strokeStyle = '#4a90d9';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(bb.cx, bb.minY);
    ctx.lineTo(rotHX, rotHY);
    ctx.stroke();

    ctx.fillStyle   = '#e8c47a';
    ctx.strokeStyle = '#4a90d9';
    ctx.lineWidth   = 1.5;
    ctx.beginPath();
    ctx.arc(rotHX, rotHY, HANDLE_R, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  }

  _drawVertexHandles(ctx) {
    const region = this._findRegion(this._vertexRegionId);
    if (!region) return;
    const t   = region.compositeTransform;
    const cvp = region.compositeVertexPositions;
    const { vertices, indices } = region.mesh;

    ctx.save();

    // Triangle wireframe in vertex mode
    if (indices.length >= 3) {
      ctx.strokeStyle = 'rgba(122, 179, 232, 0.3)';
      ctx.lineWidth = 1;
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
      const dp = this._renderer.applyTransform(t, cvp[i]);
      const isActive = this._activeVertexIdx === i;
      ctx.fillStyle   = isActive ? '#e84a4a' : '#7ab3e8';
      ctx.strokeStyle = isActive ? '#ff6666' : '#4a90d9';
      ctx.lineWidth   = 1.5;
      ctx.beginPath();
      ctx.arc(dp.x, dp.y, isActive ? 6 : 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();
  }
}
