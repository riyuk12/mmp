import { ProjectState } from '../state/ProjectState.js';
import { SelectionState } from '../state/SelectionState.js';
import { createBone } from '../data/schema.js';
import { Mat3 } from '../math/Mat3.js';

const TIP_SNAP_PX = 14;

export class BoneTool {
  constructor(viewport, overlayCtx) {
    this.viewport = viewport;
    this.ctx = overlayCtx;
    this._dragStart = null;
    this._parentBone = null; // BoneNode if creating child
    this._preview = null;
  }

  onMouseDown(worldPos) {
    const node = ProjectState.hierarchy.boneAtPoint(worldPos.x, worldPos.y, this.viewport.zoom);
    if (node) {
      const tip = node.worldTip();
      const tipS = this.viewport.worldToScreen(tip.x, tip.y);
      const mS = this.viewport.worldToScreen(worldPos.x, worldPos.y);
      if (Math.hypot(tipS.x - mS.x, tipS.y - mS.y) < TIP_SNAP_PX) {
        // Drag from tip → create child bone
        this._dragStart = { x: tip.x, y: tip.y };
        this._parentBone = node;
        SelectionState.selectBone(node.id);
        return;
      }
      SelectionState.selectBone(node.id);
      return;
    }
    // Empty space → create root bone
    this._dragStart = { x: worldPos.x, y: worldPos.y };
    this._parentBone = null;
  }

  onMouseMove(worldPos) {
    if (this._dragStart) {
      this._preview = worldPos;
    }
  }

  onMouseUp(worldPos) {
    if (!this._dragStart) return;
    const dx = worldPos.x - this._dragStart.x;
    const dy = worldPos.y - this._dragStart.y;
    const len = Math.hypot(dx, dy);

    this._preview = null;

    if (len < 5) {
      this._dragStart = null;
      this._parentBone = null;
      return;
    }

    const bone = createBone('bone', this._parentBone?.id ?? null);

    if (this._parentBone) {
      const pw = this._parentBone.worldMatrix;
      const invPw = Mat3.invert(pw) ?? Mat3.identity();
      const lo = Mat3.transformPoint(invPw, this._dragStart.x, this._dragStart.y);
      const lt = Mat3.transformPoint(invPw, worldPos.x, worldPos.y);
      bone.localTransform.x = lo.x;
      bone.localTransform.y = lo.y;
      bone.localTransform.rotation = Math.atan2(-(lt.x - lo.x), lt.y - lo.y);
      bone.length = Math.hypot(lt.x - lo.x, lt.y - lo.y);
    } else {
      bone.localTransform.x = this._dragStart.x;
      bone.localTransform.y = this._dragStart.y;
      // Bone "up" direction: 0 rotation = points along -Y (upward)
      bone.localTransform.rotation = Math.atan2(-dx, dy);
      bone.length = len;
    }

    ProjectState.addBone(bone);
    SelectionState.selectBone(bone.id);

    this._dragStart = null;
    this._parentBone = null;
  }

  /**
   * P010 — `pointercancel` rollback. The bone being drawn is abandoned.
   * Crucial because the BoneTool was previously losing track of `_dragStart`
   * on orientation flip and the next pointerdown would create a zero-length
   * bone (or a bone from a stale parent).
   */
  onPointerCancel() {
    this._dragStart  = null;
    this._parentBone = null;
    this._preview    = null;
  }

  drawOnTop() {
    const ctx = this.ctx;
    if (this._dragStart && this._preview) {
      const s = this.viewport.worldToScreen(this._dragStart.x, this._dragStart.y);
      const e = this.viewport.worldToScreen(this._preview.x, this._preview.y);
      ctx.save();
      // Solid gold line from origin to cursor
      ctx.strokeStyle = 'rgba(232, 168, 74, 0.95)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(e.x, e.y);
      ctx.stroke();
      // Filled gold circle at the tip (cursor)
      ctx.beginPath();
      ctx.arc(e.x, e.y, 6, 0, Math.PI * 2);
      ctx.fillStyle = '#e8a84a';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      // Small white circle at the origin
      ctx.beginPath();
      ctx.arc(s.x, s.y, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.restore();
    }
  }
}
