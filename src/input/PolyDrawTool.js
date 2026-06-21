import { ProjectState } from '../state/ProjectState.js';
import { SelectionState } from '../state/SelectionState.js';
import { createRegion } from '../data/schema.js';
import { MeshHelper } from '../core/Mesh.js';
import { EventBus } from '../utils/EventBus.js';

const SNAP_RADIUS_PX = 12;

export class PolyDrawTool {
  constructor(mouseHandler, overlayCtx) {
    this.mouse = mouseHandler;
    this.ctx = overlayCtx;
    this._points = [];
    this._previewPoint = null;
    this._active = false;
  }

  start() {
    this._points = [];
    this._active = true;
    // Only nudge the user once an atlas is loaded — before that the tipbar
    // is already explaining what to do.
    if (ProjectState.project.atlas?.width) {
      EventBus.emit('hint', 'Click to place polygon vertices. Double-click or click near the first point to close.');
    }
  }

  cancel() {
    this._points = [];
    this._active = false;
    this._previewPoint = null;
  }

  onMouseDown(worldPos) {
    if (!this._active) return;
    if (!ProjectState.project.atlas.width) return;

    // Snap to first point to close polygon
    if (this._points.length >= 3) {
      const first = this._points[0];
      const fs = this.mouse.worldToScreen(first.x, first.y);
      const ms = this.mouse.worldToScreen(worldPos.x, worldPos.y);
      if (Math.hypot(fs.x - ms.x, fs.y - ms.y) < SNAP_RADIUS_PX) {
        this._finalize();
        return;
      }
    }
    this._points.push({ x: worldPos.x, y: worldPos.y });
  }

  onMouseMove(worldPos) {
    this._previewPoint = worldPos;
  }

  onDblClick() {
    if (!this._active || this._points.length < 2) return;
    this._finalize();
  }

  /**
   * P010 — `pointercancel` rollback. Orientation flip, system gesture, OS
   * modal, or a second touch promoting to pinch all reach us here. The
   * polygon-in-progress is abandoned entirely (no partial commit).
   */
  onPointerCancel() {
    this._points = [];
    this._previewPoint = null;
    this._active = false;
  }

  _finalize() {
    const { atlas } = ProjectState.project;
    if (this._points.length < 3) { this.cancel(); return; }

    // Auto-name
    const n = ProjectState.project.regions.length + 1;
    const region = createRegion(`region_${n}`);
    region.polygon = this._points.map(p => ({ x: p.x, y: p.y }));

    // Auto density: scale grid spacing to the polygon's longest edge so small
    // shapes still get a few interior verts and huge shapes don't explode.
    const polygon = region.polygon;
    const edges = polygon.map((p, i) => {
      const q = polygon[(i + 1) % polygon.length];
      return Math.hypot(q.x - p.x, q.y - p.y);
    });
    const longest = Math.max(...edges);
    const gridSpacing = Math.max(12, Math.min(48, longest / 8));
    region.meshGridSpacing = gridSpacing;

    const { vertices, indices } = MeshHelper.fromPolygonWithDensity(
      region.polygon, atlas.width, atlas.height, { gridSpacing }
    );
    region.mesh = { vertices, indices };

    ProjectState.addRegion(region);
    SelectionState.selectRegion(region.id);

    this._points = [];
    this._previewPoint = null;
    this._active = false;
    EventBus.emit('hint', 'Region created. Draw another or switch tools.');
  }

  /** Draw only the in-progress polygon (no clearRect — handled by mode's drawOverlay). */
  drawOnTop() {
    if (!this._active || this._points.length === 0) return;

    const ctx = this.ctx;
    const pts = this._points.map(p => this.mouse.worldToScreen(p.x, p.y));

    ctx.save();
    ctx.strokeStyle = '#fff';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 3]);

    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);

    if (this._previewPoint) {
      const ps = this.mouse.worldToScreen(this._previewPoint.x, this._previewPoint.y);
      ctx.lineTo(ps.x, ps.y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Snap circle near first point
    if (this._points.length >= 3 && this._previewPoint) {
      const first = pts[0];
      const ps = this.mouse.worldToScreen(this._previewPoint.x, this._previewPoint.y);
      if (Math.hypot(first.x - ps.x, first.y - ps.y) < SNAP_RADIUS_PX * 2) {
        ctx.setLineDash([]);
        ctx.strokeStyle = '#4af';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(first.x, first.y, SNAP_RADIUS_PX, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Vertex dots
    ctx.setLineDash([]);
    ctx.fillStyle = '#fff';
    for (const p of pts) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    // First vertex in accent color (snap target)
    ctx.fillStyle = '#4af';
    ctx.beginPath();
    ctx.arc(pts[0].x, pts[0].y, 5, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  get isActive() { return this._active; }
}
