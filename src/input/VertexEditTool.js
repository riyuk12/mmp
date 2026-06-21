import { ProjectState } from '../state/ProjectState.js';
import { SelectionState } from '../state/SelectionState.js';
import { MeshHelper } from '../core/Mesh.js';
import { createVertex } from '../data/schema.js';
import { EventBus } from '../utils/EventBus.js';

const HIT_PX = 8; // screen pixels

export class VertexEditTool {
  constructor(mouseHandler, overlayCtx) {
    this.mouse = mouseHandler;
    this.ctx = overlayCtx;
    this._dragging = null; // { regionId, vertexId }
  }

  onMouseDown(worldPos) {
    const region = this._selectedRegion();
    if (!region) return;
    const hit = this._hitVertex(region, worldPos);
    if (hit) {
      SelectionState.clearVertices();
      SelectionState.toggleVertex(hit.id);
      // Snapshot original vertex position + UV for P010 rollback on cancel.
      this._dragging = {
        regionId: region.id,
        vertexId: hit.id,
        original: { x: hit.pos.x, y: hit.pos.y, u: hit.uv.u, v: hit.uv.v },
      };
    } else {
      // Add new interior vertex
      const { atlas } = ProjectState.project;
      const v = createVertex(worldPos.x, worldPos.y, worldPos.x / atlas.width, worldPos.y / atlas.height);
      region.mesh.vertices.push(v);
      // Re-triangulate
      this._retri(region);
      ProjectState.updateRegionMesh(region);
      SelectionState.clearVertices();
      SelectionState.toggleVertex(v.id);
    }
  }

  onMouseMove(worldPos) {
    if (!this._dragging) return;
    const region = this._selectedRegion();
    if (!region) return;
    const v = region.mesh.vertices.find(v => v.id === this._dragging.vertexId);
    if (!v) return;
    v.pos.x = worldPos.x;
    v.pos.y = worldPos.y;
    const { atlas } = ProjectState.project;
    v.uv.u = worldPos.x / atlas.width;
    v.uv.v = worldPos.y / atlas.height;
    ProjectState.updateRegionMesh(region);
  }

  onMouseUp() {
    this._dragging = null;
  }

  /**
   * P010 — `pointercancel` rollback. Revert the dragging vertex to the
   * position it had at mousedown so a half-completed drag doesn't end with
   * the vertex stuck at the last sampled move location.
   */
  onPointerCancel() {
    if (!this._dragging) return;
    const region = this._selectedRegion();
    if (region && this._dragging.original) {
      const v = region.mesh.vertices.find(v => v.id === this._dragging.vertexId);
      if (v) {
        v.pos.x = this._dragging.original.x;
        v.pos.y = this._dragging.original.y;
        v.uv.u  = this._dragging.original.u;
        v.uv.v  = this._dragging.original.v;
        ProjectState.updateRegionMesh(region);
      }
    }
    this._dragging = null;
  }

  _retri(region) {
    const { atlas } = ProjectState.project;
    const poly = region.polygon;
    const interior = region.mesh.vertices.filter(v =>
      !poly.some(p => Math.abs(p.x - v.pos.x) < 0.5 && Math.abs(p.y - v.pos.y) < 0.5)
    );
    const { vertices, indices } = MeshHelper.triangulateWithInterior(poly, interior.map(v => v.pos), atlas.width, atlas.height);
    region.mesh.vertices = vertices;
    region.mesh.indices = indices;
  }

  _hitVertex(region, worldPos) {
    const thresh = HIT_PX / this.mouse.zoom;
    for (const v of region.mesh.vertices) {
      if (Math.hypot(v.pos.x - worldPos.x, v.pos.y - worldPos.y) < thresh) return v;
    }
    return null;
  }

  _selectedRegion() {
    const id = SelectionState.regionId;
    return ProjectState.project.regions.find(r => r.id === id) ?? null;
  }

  drawOnTop() {
    const ctx = this.ctx;
    const region = this._selectedRegion();
    if (!region) return;

    const { vertices, indices } = region.mesh;

    // Triangle wireframe
    if (indices.length >= 3) {
      ctx.save();
      ctx.strokeStyle = 'rgba(122, 179, 232, 0.5)';
      ctx.lineWidth = 1;
      for (let i = 0; i < indices.length; i += 3) {
        const v0 = vertices[indices[i]], v1 = vertices[indices[i+1]], v2 = vertices[indices[i+2]];
        if (!v0 || !v1 || !v2) continue;
        const s0 = this.mouse.worldToScreen(v0.pos.x, v0.pos.y);
        const s1 = this.mouse.worldToScreen(v1.pos.x, v1.pos.y);
        const s2 = this.mouse.worldToScreen(v2.pos.x, v2.pos.y);
        ctx.beginPath();
        ctx.moveTo(s0.x, s0.y); ctx.lineTo(s1.x, s1.y);
        ctx.lineTo(s2.x, s2.y); ctx.closePath();
        ctx.stroke();
      }
      ctx.restore();
    }

    // Vertex dots
    ctx.save();
    for (const v of vertices) {
      const s = this.mouse.worldToScreen(v.pos.x, v.pos.y);
      const selected = SelectionState.vertexIds.has(v.id);
      ctx.fillStyle = selected ? '#e84a4a' : '#7ab3e8';
      ctx.beginPath();
      ctx.arc(s.x, s.y, selected ? 5 : 4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
