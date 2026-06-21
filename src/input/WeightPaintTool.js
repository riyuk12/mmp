import { ProjectState } from '../state/ProjectState.js';
import { SelectionState } from '../state/SelectionState.js';
import { SkinHelper } from '../core/Skin.js';

export class WeightPaintTool {
  constructor(viewport, overlayCtx) {
    this.viewport = viewport;
    this.ctx = overlayCtx;
    this.brushRadius = 40;
    this.strength = 0.05;
    this._painting = false;
    this._cursorPos = null;
  }

  onMouseDown(worldPos) {
    this._painting = true;
    this._paint(worldPos);
  }

  onMouseMove(worldPos) {
    this._cursorPos = worldPos;
    if (this._painting) this._paint(worldPos);
  }

  onMouseUp() {
    this._painting = false;
  }

  /**
   * P010 — `pointercancel`. Weight paint mutates skin weights in place, so
   * there is no undo state to roll back to here (project-level undo is a
   * separate Phase-1 deliverable). Just stop painting so the next gesture
   * starts clean — the brush won't keep applying on the next stray move.
   */
  onPointerCancel() {
    this._painting = false;
  }

  _paint(worldPos) {
    const boneId = SelectionState.boneId;
    if (!boneId) return;
    for (const region of ProjectState.project.regions) {
      SkinHelper.paintBrush(
        ProjectState.project.skin, region.id, region.mesh.vertices,
        boneId, worldPos, this.brushRadius, this.strength,
      );
      ProjectState._syncMeshBuffer(region);
    }
  }

  /** Draw brush cursor (no clearRect — handled by mode's drawOverlay). */
  drawOnTop() {
    if (!this._cursorPos) return;
    const ctx = this.ctx;
    const s = this.viewport.worldToScreen(this._cursorPos.x, this._cursorPos.y);
    const r = this.brushRadius * this.viewport.zoom;
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}
