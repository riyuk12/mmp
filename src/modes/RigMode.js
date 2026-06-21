import { BoneTool } from '../input/BoneTool.js';
import { WeightPaintTool } from '../input/WeightPaintTool.js';
import { ProjectState } from '../state/ProjectState.js';
import { SelectionState } from '../state/SelectionState.js';
import { EventBus } from '../utils/EventBus.js';
import { ComposeRenderer } from '../ui/ComposeRenderer.js';
import { BoneGizmo2D } from '../ui/BoneGizmo2D.js';
import { SkinHelper } from '../core/Skin.js';
import { Vec2 } from '../math/Vec2.js';

// ── Geometry helpers (same as LayoutMode) ────────────────────────────────────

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

export class RigMode {
  constructor(viewport, overlayCtx) {
    this.viewport        = viewport;
    this.ctx             = overlayCtx;
    this.composeRenderer = new ComposeRenderer();
    this.boneGizmo       = new BoneGizmo2D();
    this.boneTool        = new BoneTool(viewport, overlayCtx);
    this.weightTool      = new WeightPaintTool(viewport, overlayCtx);
    this.activeTool      = 'bone';
  }

  setTool(name) {
    this.activeTool = name;
    EventBus.emit('toolChanged', name);
  }

  activate() {
    for (const region of ProjectState.project.regions) {
      ProjectState.initCompositeData(region);
    }
    this.viewport.activeTool = this;
    EventBus.emit('toolChanged', this.activeTool);
  }

  deactivate() {
    this.viewport.activeTool = null;
  }

  drawFrame(ctx) {
    this.composeRenderer.render(ctx, this.viewport);
  }

  drawOverlay(ctx) {
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);

    // Draw bones
    this.boneGizmo.draw(ctx, ProjectState.hierarchy, this.viewport, SelectionState.boneId);

    // Highlight bound regions with a dashed gold outline
    this._drawBoundRegionHighlights(ctx);

    // Active tool feedback
    if (this.activeTool === 'bone') this.boneTool.drawOnTop();
    else                            this.weightTool.drawOnTop();
  }

  _drawBoundRegionHighlights(ctx) {
    const z = this.viewport.zoom;
    ctx.save();
    this.viewport.setTransformCtx(ctx);

    for (const region of ProjectState.project.regions) {
      if (!region.parentBoneId || !region.compositeTransform || !region.compositeVertexPositions) continue;
      const t   = region.compositeTransform;
      const cvp = region.compositeVertexPositions;
      if (!cvp.length) continue;

      // Draw a dashed outline through all transformed vertex positions
      const pts = cvp.map(lp => this.composeRenderer.applyTransform(t, lp));
      ctx.strokeStyle = 'rgba(232, 196, 122, 0.8)';
      ctx.lineWidth   = 1.5 / z;
      ctx.setLineDash([3 / z, 2 / z]);
      ctx.beginPath();
      pts.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);

      // Label: find centroid and draw bone name
      const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
      const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
      const bone = ProjectState.hierarchy.getBone(region.parentBoneId);
      if (bone && z > 0.3) {
        ctx.font      = `bold ${11 / z}px sans-serif`;
        ctx.fillStyle = 'rgba(232, 196, 122, 0.9)';
        ctx.textAlign = 'center';
        ctx.fillText(`↔ ${bone.name}`, cx, cy);
        ctx.textAlign = 'left';
      }
    }

    ctx.restore();
  }

  onMouseDown(worldPos, e) {
    const { x: wx, y: wy } = worldPos;

    if (this.activeTool === 'weight') {
      this.weightTool.onMouseDown(worldPos);
      return;
    }

    // Bone tool: check if clicking on an existing bone first
    const boneHit = ProjectState.hierarchy.boneAtPoint(wx, wy, this.viewport.zoom);
    if (boneHit) {
      // Delegate to BoneTool (handles selection + child bone creation from tip)
      this.boneTool.onMouseDown(worldPos);
      return;
    }

    // Otherwise → start drawing a new bone (free drawing anywhere, even over regions)
    this.boneTool.onMouseDown(worldPos);
  }

  onMouseMove(worldPos, e) {
    if (this.activeTool === 'bone') this.boneTool.onMouseMove(worldPos);
    else this.weightTool.onMouseMove(worldPos);
  }

  onMouseUp(worldPos, e) {
    if (this.activeTool === 'bone') this.boneTool.onMouseUp(worldPos);
    else this.weightTool.onMouseUp();
  }

  onDblClick(worldPos, e) {}

  // ── Auto-bind helpers ───────────────────────────────────────────────────────

  /** Hit-test all regions; return the front-most one containing (wx, wy). */
  _hitTestRegion(wx, wy) {
    const regions = [...ProjectState.project.regions]
      .sort((a, b) => b.drawOrder - a.drawOrder);

    for (const region of regions) {
      if (!region.compositeTransform || !region.compositeVertexPositions) continue;
      const t   = region.compositeTransform;
      const cvp = region.compositeVertexPositions;
      const { indices } = region.mesh;

      for (let i = 0; i < indices.length; i += 3) {
        const i0 = indices[i], i1 = indices[i + 1], i2 = indices[i + 2];
        const cp0 = cvp[i0], cp1 = cvp[i1], cp2 = cvp[i2];
        if (!cp0 || !cp1 || !cp2) continue;
        const d0 = this.composeRenderer.applyTransform(t, cp0);
        const d1 = this.composeRenderer.applyTransform(t, cp1);
        const d2 = this.composeRenderer.applyTransform(t, cp2);
        if (pointInTriangle(wx, wy, d0, d1, d2)) return region;
      }
    }
    return null;
  }

  /** Find the bone whose line segment is nearest to the region's world centroid. */
  _findNearestBone(region) {
    const t   = region.compositeTransform;
    const cvp = region.compositeVertexPositions;
    if (!cvp.length) return null;

    // Compute world centroid
    let cx = 0, cy = 0;
    for (const lp of cvp) {
      const wp = this.composeRenderer.applyTransform(t, lp);
      cx += wp.x; cy += wp.y;
    }
    cx /= cvp.length; cy /= cvp.length;
    const center = { x: cx, y: cy };

    let bestBone = null, bestDist = Infinity;
    for (const node of ProjectState.hierarchy.nodes.values()) {
      const origin = node.worldOrigin();
      const tip    = node.worldTip();
      const { dist } = Vec2.pointSegmentDist(center, origin, tip);
      if (dist < bestDist) { bestDist = dist; bestBone = node; }
    }
    return bestBone;
  }

  /** Bind region to nearest bone with 50% default weights on all vertices. */
  _autoBindRegion(region) {
    if (!ProjectState.hierarchy.nodes.size) {
      EventBus.emit('hint', 'Create a bone first, then click a region to bind it.');
      return;
    }

    const bone = this._findNearestBone(region);
    if (!bone) return;

    region.parentBoneId = bone.id;
    // Also update the data object so serialization includes it
    const regionData = ProjectState.project.regions.find(r => r.id === region.id);
    if (regionData) regionData.parentBoneId = bone.id;

    // Paint 50% weight on all vertices without normalizing
    // (remaining 50% blends back toward rest position in LBS)
    const skin = ProjectState.project.skin;
    for (const v of region.mesh.vertices) {
      SkinHelper.setWeight(skin, region.id, v.id, bone.id, 0.5, false);
    }
    ProjectState._syncMeshBuffer(region);

    SelectionState.selectRegion(region.id);
    EventBus.emit('regions:changed');
    EventBus.emit('hint', `Region "${region.name}" bound to bone "${bone.name}". Switch to Animate to see deformation. Use Weights tool to adjust influence.`);
  }

  get toolButtons() {
    return [
      { id: 'bone',   label: '🦴 Bone' },
      { id: 'weight', label: '🖌 Weights' },
    ];
  }
}
