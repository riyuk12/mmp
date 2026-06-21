import { ProjectState } from '../state/ProjectState.js';
import { SelectionState } from '../state/SelectionState.js';
import { createRegion } from '../data/schema.js';
import { MeshHelper } from '../core/Mesh.js';
import { EventBus } from '../utils/EventBus.js';

// Sample a new path point only after the cursor has moved this far (screen px)
// so a stroke stays a few-dozen points, not thousands.
const MIN_SAMPLE_PX = 4;
// Douglas–Peucker tolerance (screen px) — cleans jitter off the freehand outline.
const SIMPLIFY_PX = 2.5;

/**
 * Freehand lasso: press, drag to trace an outline, release to cut the part out.
 * Produces the same kind of region (polygon + auto-density mesh) as PolyDrawTool,
 * so everything downstream (Pose / Rig / Animate) is unchanged.
 */
export class LassoTool {
  constructor(mouseHandler, overlayCtx) {
    this.mouse = mouseHandler;
    this.ctx = overlayCtx;
    this._points = [];     // world-space path points
    this._drawing = false; // pointer currently down + tracing
    this._active = false;  // tool selected
  }

  start() {
    this._points = [];
    this._drawing = false;
    this._active = true;
    if (ProjectState.project.atlas?.width) {
      EventBus.emit('hint', 'Press and drag to draw around a part. Release to cut it out.');
    }
  }

  /** Tool deselected — full teardown. */
  cancel() {
    this._points = [];
    this._drawing = false;
    this._active = false;
  }

  /** Mid-stroke abort (pinch / orientation flip): drop the stroke, stay selected. */
  onPointerCancel() {
    this._points = [];
    this._drawing = false;
  }

  onMouseDown(worldPos) {
    if (!this._active || !ProjectState.project.atlas.width) return;
    this._points = [{ x: worldPos.x, y: worldPos.y }];
    this._drawing = true;
  }

  onMouseMove(worldPos) {
    if (!this._drawing) return;
    const last = this._points[this._points.length - 1];
    const ls = this.mouse.worldToScreen(last.x, last.y);
    const ws = this.mouse.worldToScreen(worldPos.x, worldPos.y);
    if (Math.hypot(ws.x - ls.x, ws.y - ls.y) >= MIN_SAMPLE_PX) {
      this._points.push({ x: worldPos.x, y: worldPos.y });
    }
  }

  onMouseUp() {
    if (!this._drawing) return;
    this._drawing = false;
    this._finalize();
  }

  _finalize() {
    const { atlas } = ProjectState.project;
    const zoom = this.mouse.zoom || 1;
    const poly = this._simplify(this._points, SIMPLIFY_PX / zoom);
    if (poly.length < 3) { this._points = []; return; } // a tap / tiny scribble — ignore

    const n = ProjectState.project.regions.length + 1;
    const region = createRegion(`region_${n}`);
    region.polygon = poly.map(p => ({ x: p.x, y: p.y }));

    // Auto mesh density from the outline's bounding-box size (the longest-edge
    // heuristic PolyDrawTool uses doesn't fit a freehand path of tiny segments).
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of poly) {
      if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    }
    const maxDim = Math.max(maxX - minX, maxY - minY);
    const gridSpacing = Math.max(12, Math.min(48, maxDim / 8));
    region.meshGridSpacing = gridSpacing;

    const { vertices, indices } = MeshHelper.fromPolygonWithDensity(
      region.polygon, atlas.width, atlas.height, { gridSpacing }
    );
    region.mesh = { vertices, indices };

    ProjectState.addRegion(region);
    SelectionState.selectRegion(region.id);

    this._points = [];
    EventBus.emit('hint', 'Part cut from your outline. Draw another or switch tools.');
  }

  /** Douglas–Peucker polyline simplification (tolerance in world units). */
  _simplify(points, tol) {
    if (points.length < 3) return points.slice();
    const sqTol = tol * tol;
    const sqSegDist = (p, a, b) => {
      let x = a.x, y = a.y, dx = b.x - x, dy = b.y - y;
      if (dx !== 0 || dy !== 0) {
        const t = ((p.x - x) * dx + (p.y - y) * dy) / (dx * dx + dy * dy);
        if (t > 1) { x = b.x; y = b.y; } else if (t > 0) { x += dx * t; y += dy * t; }
      }
      dx = p.x - x; dy = p.y - y;
      return dx * dx + dy * dy;
    };
    const out = [points[0]];
    const stack = [[0, points.length - 1]];
    const keep = new Set([0, points.length - 1]);
    while (stack.length) {
      const [first, last] = stack.pop();
      let maxD = sqTol, idx = -1;
      for (let i = first + 1; i < last; i++) {
        const d = sqSegDist(points[i], points[first], points[last]);
        if (d > maxD) { idx = i; maxD = d; }
      }
      if (idx !== -1) { keep.add(idx); stack.push([first, idx], [idx, last]); }
    }
    const result = [];
    for (let i = 0; i < points.length; i++) if (keep.has(i)) result.push(points[i]);
    return result;
  }

  drawOnTop() {
    if (!this._active || this._points.length === 0) return;
    const ctx = this.ctx;
    const pts = this._points.map(p => this.mouse.worldToScreen(p.x, p.y));

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#4af';
    ctx.lineWidth = 2;

    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);

    if (this._drawing && pts.length >= 2) {
      // Dashed preview of the closing segment back to the start.
      ctx.stroke();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = 'rgba(74, 170, 255, 0.6)';
      ctx.beginPath();
      ctx.moveTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
      ctx.lineTo(pts[0].x, pts[0].y);
      ctx.stroke();
    } else {
      ctx.closePath();
      ctx.fillStyle = 'rgba(74, 170, 255, 0.12)';
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  get isActive() { return this._active; }
}
