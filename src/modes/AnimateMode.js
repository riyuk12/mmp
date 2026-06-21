import { ProjectState } from '../state/ProjectState.js';
import { SelectionState } from '../state/SelectionState.js';
import { AnimationState } from '../state/AnimationState.js';
import { AnimHelper } from '../core/Animation.js';
import { EventBus } from '../utils/EventBus.js';
import { ComposeRenderer } from '../ui/ComposeRenderer.js';
import { BoneGizmo2D } from '../ui/BoneGizmo2D.js';
import { solveIK } from '../core/IKSolver.js';
import { Mat3 } from '../math/Mat3.js';

// Object transform-handle sizing (screen px, divided by zoom at draw / hit-test).
// Mirrors LayoutMode's constants so object editing in Animate feels identical.
const OBJ_HANDLE_R  = 14;  // scale corner handle half-size
const OBJ_ROT_DIST  = 40;  // distance above bbox top for the rotation handle
const OBJ_ANCHOR_R  = 22;  // anchor handle hit-test radius

// ── Geometry helpers (duplicated from LayoutMode per spec §6.4) ────────────────
function _sign(px, py, ax, ay, bx, by) {
  return (px - bx) * (ay - by) - (ax - bx) * (py - by);
}
function pointInTriangle(px, py, a, b, c) {
  const d1 = _sign(px, py, a.x, a.y, b.x, b.y);
  const d2 = _sign(px, py, b.x, b.y, c.x, c.y);
  const d3 = _sign(px, py, c.x, c.y, a.x, a.y);
  const hasNeg = (d1 < 0) || (d2 < 0) || (d3 < 0);
  const hasPos = (d1 > 0) || (d2 > 0) || (d3 > 0);
  return !(hasNeg && hasPos);
}

export class AnimateMode {
  constructor(viewport, overlayCtx) {
    this.viewport        = viewport;
    this.ctx             = overlayCtx;
    this.composeRenderer = new ComposeRenderer();
    this.boneGizmo       = new BoneGizmo2D();
    this.activeTool      = 'select';
    this._movingBone     = null;
    this._dragOverride   = null;  // { boneId, localTransform } stash while dragging
    this.showBones       = false; // hidden by default — clean view of the animation
    this.showMesh        = false; // hide mesh wireframe by default too

    // ── Object/scene animation state (4.0) ──────────────────────────────────
    // _objectDrag         : live gesture descriptor (translate / rotate / scale / anchor).
    // _objectDragOverride : field-level pose re-stamped each frame AFTER _applyObjectRest
    //                       resets to rest but BEFORE group world matrices bake, so a
    //                       dragged-but-not-yet-keyed object stays put (mirrors _dragOverride).
    // _selectMode         : 'auto' (bones win) | 'object' (force object hit-test). Driven by
    //                       the "Select Objects" chip (main.js) or a Shift modifier.
    // _anchorEditMode     : when true, the next object drag moves the anchor (pivot) instead
    //                       of translating. Driven by the Inspector "Pick in viewport" button.
    this._objectDrag        = null;
    this._objectDragOverride = null;
    this._selectMode        = 'auto';
    this._anchorEditMode    = false;
    // Shape / mesh-vertex (morph) editing — the Deform tool. _vertexDrag holds the
    // mesh vertex currently being dragged: { regionId, vertexId, idx }.
    this._vertexDrag        = null;

    // After an undo/redo restore (UndoHistory._restore → 'project:restored'),
    // re-capture rest transforms + LBS snapshots against the restored project so
    // applyRest()/LBS don't overwrite the restored pose with stale rest data.
    EventBus.on('project:restored', () => {
      if (this.viewport.activeTool === this) this.activate();
    });
  }

  toggleBones() {
    this.showBones = !this.showBones;
    return this.showBones;
  }
  toggleMesh() {
    this.showMesh = !this.showMesh;
    return this.showMesh;
  }

  /** Toggle forced object selection (over an overlapping bone). Returns new mode. */
  toggleSelectMode() {
    this._selectMode = this._selectMode === 'object' ? 'auto' : 'object';
    return this._selectMode;
  }

  activate() {
    // Ensure all regions have composite data
    for (const region of ProjectState.project.regions) {
      ProjectState.initCompositeData(region);
    }

    // Capture rest transforms for animation and skinning
    AnimationState.captureRestTransforms();
    // Object rest MUST be captured from Layout-time compositeTransform values,
    // BEFORE the LBS snapshot loop below zeroes compositeTransform for skinned
    // regions. Group world matrices are rebuilt so the first frame is correct.
    AnimationState.captureObjectRestTransforms();
    ProjectState.objectHierarchy.rebuild(ProjectState.project.groups, ProjectState.project.regions);

    ProjectState.hierarchy.updateAll();
    ProjectState.hierarchy.captureRestPose();
    ProjectState.rebuildAllBuffers();

    // Snapshot rest state for LBS and rigid parenting
    for (const region of ProjectState.project.regions) {
      if (!region.compositeTransform || !region.compositeVertexPositions) continue;

      const t = region.compositeTransform;

      // World-space rest positions (compositeTransform baked in) — used by LBS each frame
      region._lbsRestWorldCVP = region.compositeVertexPositions.map(lp =>
        this.composeRenderer.applyTransform(t, lp)
      );

      // Snapshot of local CVP and compositeTransform so we can restore on deactivate
      region._lbsRestCVP = region.compositeVertexPositions.map(p => ({ x: p.x, y: p.y }));
      region._lbsRestCompositeTransform = { ...t };

      // Rigid parenting rest snapshot
      if (region.parentBoneId) {
        const bone = ProjectState.hierarchy.getBone(region.parentBoneId);
        if (bone) {
          region._restBoneWorld = {
            x: bone.worldOrigin().x,
            y: bone.worldOrigin().y,
            r: bone.worldRotation(),
          };
          region._restCompositeTransform = { ...t };
        }
      }
    }

    this.viewport.activeTool = this;
    EventBus.emit('toolChanged', this.activeTool);
  }

  deactivate() {
    this.viewport.activeTool = null;
    // Restore CVPs and compositeTransforms to pre-animation state
    for (const region of ProjectState.project.regions) {
      if (region._lbsRestCVP) {
        region.compositeVertexPositions = region._lbsRestCVP.map(p => ({ x: p.x, y: p.y }));
      }
      if (region._lbsRestCompositeTransform && region.compositeTransform) {
        Object.assign(region.compositeTransform, region._lbsRestCompositeTransform);
      }
    }
    // Restore object rest too: the loop above covers region CVP/compositeTransform
    // but NOT region.opacity or group localTransform/anchors/opacity, so an
    // opacity/group track left mid-playback would otherwise leak its last value
    // into Layout/Rig/Edit (which also read region.opacity).
    AnimationState.restoreObjectRest();
    // Drop any in-flight object gesture so it can't leak into the next mode.
    this._objectDrag = null;
    this._objectDragOverride = null;
  }

  drawFrame(ctx) {
    // 1. Apply animation keyframes to bone local transforms AND object (region/group)
    //    local fields (applyToSkeleton runs the bone phase then the object phase).
    AnimationState.applyToSkeleton();

    // 1b. Re-stamp the bone being actively dragged — applyRest() (inside
    //     applyToSkeleton) resets every bone to the rest snapshot, wiping the
    //     rotation set by onMouseMove. Re-applying it here, after the reset but
    //     before world-matrix propagation, makes the drag visible and keeps
    //     recordKeyframe reading the correct value.
    if (this._dragOverride) {
      const node = ProjectState.hierarchy.getBone(this._dragOverride.boneId);
      if (node) Object.assign(node.localTransform, this._dragOverride.localTransform);
    }

    // 1c. Re-stamp the object (region/group) being actively dragged. Same idiom as
    //     1b: _applyObjectRest (inside applyToSkeleton) just reset it to rest, so
    //     stamp the live pose back in before group world matrices bake (step 3b).
    this._stampObjectDragOverride();

    // 2. Solve IK chains before world-matrix propagation.
    //    solveIK dispatches: 2-bone → analytic law-of-cosines, 3+ → FABRIK.
    for (const node of ProjectState.hierarchy.nodes.values()) {
      if (node.ikTargetBoneId) solveIK(ProjectState.hierarchy, node);
    }

    // 3. Propagate world matrices (bones)
    ProjectState.hierarchy.updateAll();

    // 3b. Propagate group world matrices. Depends on the just-settled bone world
    //     matrices (a bone-attached group folds in bone.worldMatrix) and on group
    //     localTransforms written by the object phase / drag override above.
    ProjectState.objectHierarchy.updateAll(ProjectState.hierarchy);

    // 4. CPU LBS — update compositeVertexPositions based on bone weights
    this._applyLBS();

    // 5. Rigid parenting fallback (only for regions without weights)
    this._applyRigidParenting();

    // 6. Render assembled character (group-aware: ComposeRenderer left-multiplies
    //    each region's group world matrix and applies group/region opacity).
    this.composeRenderer.render(ctx, this.viewport);
  }

  /** Linear blend skinning — deforms compositeVertexPositions per bone weights. */
  _applyLBS() {
    const skinBindings = ProjectState.project.skin.regionBindings;
    const hierarchy    = ProjectState.hierarchy;

    for (const region of ProjectState.project.regions) {
      if (!region._lbsRestWorldCVP || !region.compositeTransform) continue;

      const bindings = skinBindings[region.id] ?? {};
      const vertices = region.mesh.vertices;
      const cvp      = region.compositeVertexPositions;

      // Check if this region has any bone weights painted
      const hasWeights = Object.keys(bindings).length > 0;
      if (!hasWeights) continue;

      // Shape/morph precedence: for a morphed region, CVP currently holds the
      // morphed LOCAL rest (AnimationState restored local rest, then applied
      // mesh_verts tracks, before we got here). Re-derive each vertex's world rest
      // from that morphed local so morph and skin compose as "morph the rest, then
      // skin it" (spec §11). Each iteration reads cvp[i] before overwriting it, and
      // restPos depends only on cvp[i], so no clone is needed.
      const isMorphed = !!region._lbsRestCompositeTransform
        && AnimationState._morphedRegionIds?.has(region.id);

      for (let i = 0; i < vertices.length; i++) {
        const v          = vertices[i];
        const restPos    = isMorphed
          ? this.composeRenderer.applyTransform(region._lbsRestCompositeTransform, cvp[i])
          : region._lbsRestWorldCVP[i];
        const influences = bindings[v.id] ?? [];

        if (influences.length === 0) {
          // No weights on this vertex — stays at rest position
          cvp[i] = { x: restPos.x, y: restPos.y };
          continue;
        }

        let sx = 0, sy = 0, totalW = 0;
        for (const { boneId, weight } of influences) {
          const bone = hierarchy.getBone(boneId);
          if (!bone?.inverseRestMatrix) continue;
          const skinMat = Mat3.multiply(bone.worldMatrix, bone.inverseRestMatrix);
          const tp = Mat3.transformPoint(skinMat, restPos.x, restPos.y);
          sx += tp.x * weight;
          sy += tp.y * weight;
          totalW += weight;
        }

        // Blend remaining weight toward rest position (handles sub-unity totals like 50%)
        const rem = Math.max(0, 1.0 - totalW);
        cvp[i] = {
          x: sx + restPos.x * rem,
          y: sy + restPos.y * rem,
        };
      }

      // CVP now holds absolute world positions → make compositeTransform a no-op
      // (applyTransform with identity scale/rotation/dx/dy returns lp unchanged)
      const t = region.compositeTransform;
      t.dx             = 0;
      t.dy             = 0;
      t.rotation       = 0;
      t.scaleX         = 1;
      t.scaleY         = 1;
      t.anchorOffsetX  = 0;
      t.anchorOffsetY  = 0;
    }
  }

  /** Rigid parenting — moves whole region (translation + rotation) with its bone. */
  _applyRigidParenting() {
    const hierarchy    = ProjectState.hierarchy;
    const skinBindings = ProjectState.project.skin.regionBindings;

    for (const region of ProjectState.project.regions) {
      if (!region.parentBoneId || !region._restBoneWorld || !region._restCompositeTransform) continue;

      // Skip regions handled by LBS (they have weights)
      const hasWeights = Object.keys(skinBindings[region.id] ?? {}).length > 0;
      if (hasWeights) continue;

      const bone = hierarchy.getBone(region.parentBoneId);
      if (!bone || !region.compositeTransform) continue;

      const curr = {
        x: bone.worldOrigin().x,
        y: bone.worldOrigin().y,
        r: bone.worldRotation(),
      };
      const rest = region._restBoneWorld;
      const rt   = region._restCompositeTransform;

      region.compositeTransform.dx       = (rt.dx ?? 0) + (curr.x - rest.x);
      region.compositeTransform.dy       = (rt.dy ?? 0) + (curr.y - rest.y);
      region.compositeTransform.rotation = (rt.rotation ?? 0) + (curr.r - rest.r);
    }
  }

  drawOverlay(ctx) {
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);

    if (this.showMesh) this._drawMeshWireframe(ctx);
    if (this.showBones) {
      this.boneGizmo.draw(ctx, ProjectState.hierarchy, this.viewport, SelectionState.boneId);
    }

    // Selected-object transform handles (only when not in the bone-gizmo view, and
    // not while the Deform tool is active — deform shows vertex dots instead, so the
    // two handle sets don't fight for the same screen space).
    if (!this.showBones && this.activeTool !== 'deform'
        && SelectionState.objectKind === 'region' && SelectionState.objectId) {
      this._drawObjectHandles(ctx, SelectionState.objectId);
    }

    // Deform tool: draw the selected region's mesh vertices as draggable dots.
    if (this.activeTool === 'deform'
        && SelectionState.objectKind === 'region' && SelectionState.objectId) {
      const region = ProjectState.project.regions.find(r => r.id === SelectionState.objectId);
      if (region) this._drawDeformHandles(ctx, region);
    }
  }

  /** Draw triangle edges over each region so the user can see mesh deformation. */
  _drawMeshWireframe(ctx) {
    const z = this.viewport.zoom;
    ctx.save();
    this.viewport.setTransformCtx(ctx);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.lineWidth   = 0.8 / z;

    const oh = ProjectState.objectHierarchy;
    for (const region of ProjectState.project.regions) {
      if (!region.compositeTransform || !region.compositeVertexPositions) continue;
      const t   = region.compositeTransform;
      const cvp = region.compositeVertexPositions;
      const { indices } = region.mesh;
      if (!indices.length) continue;
      const groupMat = oh ? oh.worldMatrixForRegion(region) : null;

      for (let i = 0; i < indices.length; i += 3) {
        const i0 = indices[i], i1 = indices[i + 1], i2 = indices[i + 2];
        const cp0 = cvp[i0], cp1 = cvp[i1], cp2 = cvp[i2];
        if (!cp0 || !cp1 || !cp2) continue;
        const d0 = this.composeRenderer.applyTransform(t, cp0, groupMat);
        const d1 = this.composeRenderer.applyTransform(t, cp1, groupMat);
        const d2 = this.composeRenderer.applyTransform(t, cp2, groupMat);
        ctx.beginPath();
        ctx.moveTo(d0.x, d0.y); ctx.lineTo(d1.x, d1.y);
        ctx.lineTo(d2.x, d2.y); ctx.closePath();
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  setTool(name) {
    this.activeTool = name;
    EventBus.emit('toolChanged', name);
  }

  // ── Object selection / hit-testing (4.0) ──────────────────────────────────

  /**
   * Select an object (region or group). Delegates to SelectionState.selectObject
   * when present (STEP 4 of the build) so regionId is also set for Inspector /
   * RegionList highlighting; falls back to selectRegion for forward/backward
   * safety if that API hasn't landed yet. Bone selection is cleared.
   */
  _selectObject(id, kind) {
    if (typeof SelectionState.selectObject === 'function') {
      SelectionState.selectObject(id, kind);
    } else {
      // Defensive fallback: keep things working if selectObject isn't built yet.
      SelectionState.selectBone(null);
      if (kind === 'region') SelectionState.selectRegion(id);
      else SelectionState.selectRegion(null);
    }
  }

  /** World point for a region-local vertex under its compositeTransform + group matrix. */
  _regionWorldPoint(t, lp, groupMat) {
    return this.composeRenderer.applyTransform(t, lp, groupMat);
  }

  /**
   * Front-to-back triangle hit-test over region bodies (mirror of
   * LayoutMode._hitTestRegionBody, but group-matrix aware). Returns the region
   * or null. Respects lock/visibility and the group visibility cascade.
   */
  _regionAtPoint(wx, wy) {
    const oh = ProjectState.objectHierarchy;
    const regions = [...ProjectState.project.regions].sort((a, b) => b.drawOrder - a.drawOrder);
    for (const region of regions) {
      if (!region.compositeTransform || !region.compositeVertexPositions) continue;
      if (!SelectionState.isInteractable(region)) continue;
      if (oh && !oh.isRegionVisible(region)) continue;
      const t = region.compositeTransform;
      const cvp = region.compositeVertexPositions;
      const groupMat = oh ? oh.worldMatrixForRegion(region) : null;
      const { indices } = region.mesh;
      for (let i = 0; i < indices.length; i += 3) {
        const ca = cvp[indices[i]], cb = cvp[indices[i + 1]], cc = cvp[indices[i + 2]];
        if (!ca || !cb || !cc) continue;
        const a = this._regionWorldPoint(t, ca, groupMat);
        const b = this._regionWorldPoint(t, cb, groupMat);
        const c = this._regionWorldPoint(t, cc, groupMat);
        if (pointInTriangle(wx, wy, a, b, c)) return region;
      }
    }
    return null;
  }

  onMouseDown(worldPos, e) {
    // Deform tool intercepts everything: drag mesh vertices, not bones/objects.
    if (this.activeTool === 'deform') { this._onDeformMouseDown(worldPos, e); return; }

    // If an object is already selected, its on-canvas handles (rotate / scale /
    // anchor) take priority so they're clickable even over a bone.
    if (SelectionState.objectKind === 'region' && SelectionState.objectId) {
      if (this._beginObjectHandleDrag(SelectionState.objectId, worldPos.x, worldPos.y)) {
        this._movingBone = null;
        this._dragOverride = null;
        return;
      }
    }

    const forceObject = this._selectMode === 'object' || e?.shiftKey;
    const node = forceObject
      ? null
      : ProjectState.hierarchy.boneAtPoint(worldPos.x, worldPos.y, this.viewport.zoom);

    if (node) {
      SelectionState.selectBone(node.id);
      this._movingBone = node;
      this._objectDrag = null;
      this._objectDragOverride = null;
      return;
    }

    // Object hit-test (region body). Group selection is driven from the Layers panel.
    const region = this._regionAtPoint(worldPos.x, worldPos.y);
    if (region) {
      this._selectObject(region.id, 'region');
      this._movingBone = null;
      this._dragOverride = null;
      this._beginObjectDrag(region, worldPos);
    } else {
      SelectionState.selectBone(null);
      this._selectObject(null, null);
      this._movingBone = null;
      this._objectDrag = null;
      this._objectDragOverride = null;
    }
  }

  /** Begin a translate (or anchor-pick) gesture on a region body. */
  _beginObjectDrag(region, worldPos) {
    const t = region.compositeTransform;
    if (!t) { this._objectDrag = null; return; }
    // One un-keyed posed object at a time: if we're starting a drag on a different
    // object than the one currently held by the override, drop the stale override so
    // the previous object snaps back to rest (its pose only persists via keyframes).
    if (this._objectDragOverride && this._objectDragOverride.id !== region.id) {
      this._objectDragOverride = null;
    }
    if (this._anchorEditMode) {
      this._objectDrag = {
        kind: 'region', id: region.id, type: 'anchor',
        startX: worldPos.x, startY: worldPos.y,
        startTransform: { ...t },
      };
      return;
    }
    this._objectDrag = {
      kind: 'region', id: region.id, type: 'translate',
      startX: worldPos.x, startY: worldPos.y,
      startDx: t.dx ?? 0, startDy: t.dy ?? 0,
      startTransform: { ...t },
    };
  }

  /**
   * Hit-test the selected region's transform handles (rotate / scale corners).
   * Returns true (and arms a rotate/scale gesture) if a handle was grabbed.
   * Bounds + handle math mirror LayoutMode, computed in group-world space.
   */
  _beginObjectHandleDrag(regionId, wx, wy) {
    const region = ProjectState.project.regions.find(r => r.id === regionId);
    if (!region?.compositeTransform || !region.compositeVertexPositions) return false;
    const bb = this._objectBounds(region);
    if (!bb) return false;
    const t = region.compositeTransform;
    const wR = (OBJ_HANDLE_R + 4) / this.viewport.zoom;

    // Pivot in group-world space (rotation/scale center).
    const pivot = this._objectPivotWorld(region);

    // Rotation handle (above bbox top, in group-world space)
    const rotDistW = OBJ_ROT_DIST / this.viewport.zoom;
    const rotHX = bb.cx, rotHY = bb.minY - rotDistW;
    if (Math.hypot(wx - rotHX, wy - rotHY) < wR) {
      this._objectDrag = {
        kind: 'region', id: regionId, type: 'rotate',
        startTransform: { ...t },
        clickAngle: Math.atan2(wy - pivot.y, wx - pivot.x),
        pivotX: pivot.x, pivotY: pivot.y,
      };
      return true;
    }

    // Corner scale handles
    const corners = [
      ['scale-tl', bb.minX, bb.minY], ['scale-tr', bb.maxX, bb.minY],
      ['scale-bl', bb.minX, bb.maxY], ['scale-br', bb.maxX, bb.maxY],
    ];
    for (const [type, hx, hy] of corners) {
      if (Math.hypot(wx - hx, wy - hy) < wR) {
        this._objectDrag = {
          kind: 'region', id: regionId, type,
          startTransform: { ...t },
          startX: wx, startY: wy,
          pivotX: pivot.x, pivotY: pivot.y,
        };
        return true;
      }
    }
    return false;
  }

  onMouseMove(worldPos, e) {
    if (this.activeTool === 'deform') { this._onDeformMouseMove(worldPos, e); return; }

    // Bone branch (unchanged behaviour).
    if (this._movingBone) {
      const node = this._movingBone;
      const isIKTarget = ProjectState.project.bones.some(b => b.ikTargetBoneId === node.id);
      if (isIKTarget) {
        let lx = worldPos.x, ly = worldPos.y;
        const parent = ProjectState.hierarchy.getParentNode(node.id);
        if (parent) {
          const inv = Mat3.invert(parent.worldMatrix);
          if (inv) { const p = Mat3.transformPoint(inv, worldPos.x, worldPos.y); lx = p.x; ly = p.y; }
        }
        ProjectState.updateBoneTransform(node.id, { x: lx, y: ly });
      } else {
        const origin = node.worldOrigin();
        const angle  = Math.atan2(-(worldPos.x - origin.x), worldPos.y - origin.y);
        ProjectState.updateBoneTransform(node.id, { rotation: angle });
      }
      this._dragOverride = {
        boneId: node.id,
        localTransform: { ...node.localTransform },
      };
      ProjectState.hierarchy.updateAll();
      EventBus.emit('inspector:refresh');
      return;
    }

    // Object branch.
    if (!this._objectDrag) return;
    const d = this._objectDrag;
    if (d.kind !== 'region') return;
    const region = ProjectState.project.regions.find(x => x.id === d.id);
    if (!region?.compositeTransform) return;
    const t = region.compositeTransform;
    const groupMat = ProjectState.objectHierarchy.worldMatrixForRegion(region);

    switch (d.type) {
      case 'translate': {
        // Translate in scene space; if grouped, convert the scene-space delta into
        // the group's local space so dragging tracks the cursor under group rot/scale.
        let ddx = worldPos.x - d.startX, ddy = worldPos.y - d.startY;
        if (groupMat) {
          const inv = Mat3.invert(groupMat);
          if (inv) {
            const p0 = Mat3.transformPoint(inv, d.startX, d.startY);
            const p1 = Mat3.transformPoint(inv, worldPos.x, worldPos.y);
            ddx = p1.x - p0.x; ddy = p1.y - p0.y;
          }
        }
        t.dx = d.startDx + ddx;
        t.dy = d.startDy + ddy;
        break;
      }
      case 'anchor': {
        // Move the anchor (pivot) to the cursor, in region-local space (pre-group).
        let lx = worldPos.x, ly = worldPos.y;
        if (groupMat) {
          const inv = Mat3.invert(groupMat);
          if (inv) { const p = Mat3.transformPoint(inv, worldPos.x, worldPos.y); lx = p.x; ly = p.y; }
        }
        t.anchorOffsetX = lx - t.x - (t.dx ?? 0);
        t.anchorOffsetY = ly - t.y - (t.dy ?? 0);
        break;
      }
      case 'rotate': {
        const angle = Math.atan2(worldPos.y - d.pivotY, worldPos.x - d.pivotX);
        t.rotation = d.startTransform.rotation + angle - d.clickAngle;
        break;
      }
      default: { // scale-*
        const startDist = Math.hypot(d.startX - d.pivotX, d.startY - d.pivotY);
        const curDist   = Math.hypot(worldPos.x - d.pivotX, worldPos.y - d.pivotY);
        if (startDist < 1e-3) break;
        const ratio = curDist / startDist;
        t.scaleX = d.startTransform.scaleX * ratio;
        t.scaleY = d.startTransform.scaleY * ratio;
        break;
      }
    }

    // Stash the live pose so drawFrame re-stamps it after _applyObjectRest reset.
    this._objectDragOverride = {
      kind: 'region', id: region.id,
      compositeTransform: { ...t },
    };
    EventBus.emit('inspector:refresh');
  }

  onMouseUp(worldPos, e) {
    if (this.activeTool === 'deform') { this._onDeformMouseUp(worldPos, e); return; }

    this._movingBone   = null;
    this._dragOverride = null;
    this._objectDrag   = null;
    // Anchor picking is a one-shot: drop back to translate after the pick.
    if (this._anchorEditMode) this._anchorEditMode = false;
    // Keep _objectDragOverride so the posed object persists into the next frame's
    // rest reset until it is re-keyed (mirrors the bone drag-override lifetime
    // being cleared only on the next selection / mousedown).
  }

  onDblClick() {}

  /**
   * Re-stamp the actively dragged object's fields after _applyObjectRest reset it
   * to rest (inside applyToSkeleton) but before group world matrices bake. Mirrors
   * the bone _dragOverride re-stamp at drawFrame step 1b.
   */
  _stampObjectDragOverride() {
    const ov = this._objectDragOverride;
    if (!ov) return;
    if (ov.kind === 'region') {
      const r = ProjectState.project.regions.find(x => x.id === ov.id);
      if (r?.compositeTransform) Object.assign(r.compositeTransform, ov.compositeTransform);
    } else {
      const g = (ProjectState.project.groups ?? []).find(x => x.id === ov.id);
      if (g) {
        Object.assign(g.localTransform, ov.localTransform);
        if (ov.anchorOffsetX !== undefined) g.anchorOffsetX = ov.anchorOffsetX;
        if (ov.anchorOffsetY !== undefined) g.anchorOffsetY = ov.anchorOffsetY;
      }
    }
  }

  // ── Object handle geometry (group-world space) ─────────────────────────────

  /** World-space pivot (rotation/scale center) of a region, group matrix applied. */
  _objectPivotWorld(region) {
    const t = region.compositeTransform;
    const local = {
      x: t.x + (t.anchorOffsetX ?? 0) + (t.dx ?? 0),
      y: t.y + (t.anchorOffsetY ?? 0) + (t.dy ?? 0),
    };
    const groupMat = ProjectState.objectHierarchy.worldMatrixForRegion(region);
    if (groupMat) return Mat3.transformPoint(groupMat, local.x, local.y);
    return local;
  }

  /** AABB of a region's transformed vertices in group-world space. */
  _objectBounds(region) {
    if (!region.compositeTransform || !region.compositeVertexPositions) return null;
    const t = region.compositeTransform;
    const groupMat = ProjectState.objectHierarchy.worldMatrixForRegion(region);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const lp of region.compositeVertexPositions) {
      const dp = this._regionWorldPoint(t, lp, groupMat);
      if (dp.x < minX) minX = dp.x; if (dp.x > maxX) maxX = dp.x;
      if (dp.y < minY) minY = dp.y; if (dp.y > maxY) maxY = dp.y;
    }
    if (minX === Infinity) return null;
    return { minX, minY, maxX, maxY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
  }

  /** Draw selected-region transform handles (bbox, scale corners, rotate, anchor). */
  _drawObjectHandles(ctx, regionId) {
    const region = ProjectState.project.regions.find(r => r.id === regionId);
    if (!region?.compositeTransform || !region.compositeVertexPositions) return;
    const bb = this._objectBounds(region);
    if (!bb) return;
    const z = this.viewport.zoom;

    ctx.save();
    this.viewport.setTransformCtx(ctx);

    // Dashed bounding box (teal — the scene-object accent, distinct from Layout blue).
    ctx.strokeStyle = 'rgba(47, 179, 163, 0.9)';
    ctx.lineWidth   = 1 / z;
    ctx.setLineDash([4 / z, 3 / z]);
    ctx.strokeRect(bb.minX, bb.minY, bb.maxX - bb.minX, bb.maxY - bb.minY);
    ctx.setLineDash([]);

    // Corner scale handles
    const corners = [
      { x: bb.minX, y: bb.minY }, { x: bb.maxX, y: bb.minY },
      { x: bb.minX, y: bb.maxY }, { x: bb.maxX, y: bb.maxY },
    ];
    const hr = OBJ_HANDLE_R / z;
    ctx.fillStyle   = '#fff';
    ctx.strokeStyle = '#2fb3a3';
    ctx.lineWidth   = 1.5 / z;
    for (const { x, y } of corners) {
      ctx.beginPath();
      ctx.rect(x - hr, y - hr, hr * 2, hr * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Rotation handle stem + circle
    const rotDistW = OBJ_ROT_DIST / z;
    const rotHX = bb.cx, rotHY = bb.minY - rotDistW;
    ctx.strokeStyle = '#2fb3a3';
    ctx.lineWidth   = 1.5 / z;
    ctx.beginPath();
    ctx.moveTo(bb.cx, bb.minY);
    ctx.lineTo(rotHX, rotHY);
    ctx.stroke();

    ctx.fillStyle   = '#e8c47a';
    ctx.strokeStyle = '#2fb3a3';
    ctx.beginPath();
    ctx.arc(rotHX, rotHY, OBJ_HANDLE_R / z, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Anchor cross (orange) at the group-world pivot.
    const pivot = this._objectPivotWorld(region);
    const ar = 6 / z;
    ctx.strokeStyle = '#ff8c00';
    ctx.lineWidth   = 1.5 / z;
    ctx.beginPath();
    ctx.moveTo(pivot.x - ar, pivot.y); ctx.lineTo(pivot.x + ar, pivot.y);
    ctx.moveTo(pivot.x, pivot.y - ar); ctx.lineTo(pivot.x, pivot.y + ar);
    ctx.stroke();

    ctx.restore();
  }

  /**
   * Record keyframes at the current playhead time. Object selection takes
   * precedence (AnimateMode selects objects via _selectObject); otherwise records
   * the selected bone exactly as before.
   */
  recordKeyframe() {
    const anim = AnimationState.activeAnimation;
    if (!anim) return;
    const time = AnimationState.currentTime;

    // ── Deform branch: snapshot the selected region's current mesh pose by
    //    duplicating every keyed vertex's evaluated value at the playhead. Lets you
    //    HOLD a morph across time (a second keyframe with the same value) without
    //    re-dragging each vertex. Reads track values, so no world→local inversion. ──
    if (this.activeTool === 'deform' && SelectionState.objectKind === 'region' && SelectionState.objectId) {
      let n = 0;
      for (const tk of anim.objectTracks ?? []) {
        if (tk.targetKind === 'mesh_verts' && tk.targetId === SelectionState.objectId) {
          AnimHelper.setKeyframe(tk, time, AnimHelper.evaluate(tk, time));
          n++;
        }
      }
      EventBus.emit('timeline:refresh');
      if (n) EventBus.emit('animations:changed');
      else EventBus.emit('hint', 'Drag a mesh vertex first to start a deformation.');
      return;
    }

    // ── Object branch (region / group) ──
    if (SelectionState.objectId) {
      const kind = SelectionState.objectKind; // 'region' | 'group'
      const id   = SelectionState.objectId;
      let values;
      if (kind === 'region') {
        const r = ProjectState.project.regions.find(x => x.id === id);
        if (!r?.compositeTransform) return;
        const ct = r.compositeTransform;
        values = {
          x: ct.dx ?? 0, y: ct.dy ?? 0, rotation: ct.rotation ?? 0,
          scaleX: ct.scaleX ?? 1, scaleY: ct.scaleY ?? 1,
          anchorOffsetX: ct.anchorOffsetX ?? 0, anchorOffsetY: ct.anchorOffsetY ?? 0,
          opacity: r.opacity ?? 1,
        };
      } else {
        const g = (ProjectState.project.groups ?? []).find(x => x.id === id);
        if (!g) return;
        const lt = g.localTransform;
        values = {
          x: lt.x, y: lt.y, rotation: lt.rotation, scaleX: lt.scaleX, scaleY: lt.scaleY,
          anchorOffsetX: g.anchorOffsetX ?? 0, anchorOffsetY: g.anchorOffsetY ?? 0,
          opacity: g.opacity ?? 1,
        };
      }
      for (const prop of ['x', 'y', 'rotation', 'scaleX', 'scaleY', 'opacity', 'anchorOffsetX', 'anchorOffsetY']) {
        const track = AnimHelper.getOrCreateObjectTrack(anim, id, prop, kind);
        AnimHelper.setKeyframe(track, time, values[prop]);
      }
      EventBus.emit('timeline:refresh');
      return;
    }

    // ── Bone branch (UNCHANGED) ──
    const boneId = SelectionState.boneId;
    if (!boneId) return;
    const node = ProjectState.hierarchy.getBone(boneId);
    if (!node) return;
    const lt = node.localTransform;
    for (const prop of ['x', 'y', 'rotation', 'scaleX', 'scaleY']) {
      const track = AnimHelper.getOrCreateTrack(anim, boneId, prop);
      AnimHelper.setKeyframe(track, time, lt[prop]);
    }
    EventBus.emit('timeline:refresh');
  }

  // ── Deform tool: mesh-vertex (shape/morph) editing ─────────────────────────

  /** Nearest mesh vertex of `region` to a world point, within a screen-px radius. */
  _vertexAtPoint(region, worldPos) {
    if (!region.compositeTransform || !region.compositeVertexPositions) return null;
    const t = region.compositeTransform;
    const groupMat = ProjectState.objectHierarchy?.worldMatrixForRegion(region) ?? null;
    const rad = 11 / this.viewport.zoom;
    let best = null, bestD = rad;
    const cvp = region.compositeVertexPositions;
    for (let i = 0; i < cvp.length; i++) {
      const wp = this.composeRenderer.applyTransform(t, cvp[i], groupMat);
      const d = Math.hypot(worldPos.x - wp.x, worldPos.y - wp.y);
      if (d < bestD) { bestD = d; best = { idx: i, v: region.mesh.vertices[i] }; }
    }
    return best;
  }

  /** vertexIds of `regionId` that already have a mesh_verts track in `anim`. */
  _keyedVertexIds(anim, regionId) {
    const s = new Set();
    for (const tk of anim?.objectTracks ?? []) {
      if (tk.targetKind === 'mesh_verts' && tk.targetId === regionId) s.add(tk.vertexId);
    }
    return s;
  }

  /** Invert a pivot-TRS compositeTransform: world → region-local (pre-transform). */
  _inverseCompositeTransform(t, w) {
    const pivotX = t.x + (t.anchorOffsetX ?? 0);
    const pivotY = t.y + (t.anchorOffsetY ?? 0);
    const x = w.x - pivotX - (t.dx ?? 0);
    const y = w.y - pivotY - (t.dy ?? 0);
    const cos = Math.cos(t.rotation ?? 0), sin = Math.sin(t.rotation ?? 0);
    const rx =  cos * x + sin * y;   // inverse rotation [cos sin; -sin cos]
    const ry = -sin * x + cos * y;
    return { x: rx / (t.scaleX || 1) + pivotX, y: ry / (t.scaleY || 1) + pivotY };
  }

  /**
   * Map a world-space drag point to the region-LOCAL atlas-space position to store
   * in a mesh_verts track. Strips the group matrix, then:
   *  • unskinned/rigid region → invert the live compositeTransform (recovers local
   *    even when the region also has an animated transform, since CVP is pre-transform).
   *  • skinned region → CVP is world (LBS-baked) and CT is zeroed, so strip the
   *    dominant-weight bone's skin matrix, then invert the REST compositeTransform.
   *    Exact for single-bone vertices; a close approximation for multi-bone ones
   *    (the stored value is local and playback re-skins it correctly either way).
   */
  _worldToRegionLocal(region, worldPos, idx) {
    const oh = ProjectState.objectHierarchy;
    const groupMat = oh ? oh.worldMatrixForRegion(region) : null;
    let w = { x: worldPos.x, y: worldPos.y };
    if (groupMat) {
      const inv = Mat3.invert(groupMat);
      if (inv) w = Mat3.transformPoint(inv, w.x, w.y);
    }
    const bindings = ProjectState.project.skin.regionBindings[region.id] ?? {};
    const skinned = Object.keys(bindings).length > 0 && region._lbsRestCompositeTransform;
    if (skinned) {
      const v = region.mesh.vertices[idx];
      const influences = bindings[v.id] ?? [];
      let restWorld = w;
      if (influences.length) {
        const dom = influences.reduce((a, b) => (b.weight > a.weight ? b : a));
        const bone = ProjectState.hierarchy.getBone(dom.boneId);
        if (bone?.inverseRestMatrix) {
          const skinMat = Mat3.multiply(bone.worldMatrix, bone.inverseRestMatrix);
          const invSkin = Mat3.invert(skinMat);
          if (invSkin) restWorld = Mat3.transformPoint(invSkin, w.x, w.y);
        }
      }
      return this._inverseCompositeTransform(region._lbsRestCompositeTransform, restWorld);
    }
    return this._inverseCompositeTransform(region.compositeTransform, w);
  }

  _onDeformMouseDown(worldPos, e) {
    // Prefer dragging a vertex of the already-selected region.
    let region = (SelectionState.objectKind === 'region')
      ? ProjectState.project.regions.find(r => r.id === SelectionState.objectId)
      : null;
    let hit = region ? this._vertexAtPoint(region, worldPos) : null;
    if (!hit) {
      // Missed (or nothing selected) — select the region under the cursor and retry.
      const r2 = this._regionAtPoint(worldPos.x, worldPos.y);
      if (r2) {
        this._selectObject(r2.id, 'region');
        region = r2;
        hit = this._vertexAtPoint(region, worldPos);
      }
    }
    this._vertexDrag = (region && hit)
      ? { regionId: region.id, vertexId: hit.v.id, idx: hit.idx }
      : null;
    if (!region) this._selectObject(null, null);
  }

  _onDeformMouseMove(worldPos, e) {
    const vd = this._vertexDrag;
    if (!vd) return;
    const region = ProjectState.project.regions.find(r => r.id === vd.regionId);
    if (!region?.compositeVertexPositions) return;
    const anim = AnimationState.activeAnimation;
    if (!anim) { EventBus.emit('hint', 'Select an animation first to key mesh deformation.'); return; }
    const local = this._worldToRegionLocal(region, worldPos, vd.idx);
    // Instant feedback for UNSKINNED regions only: their CVP is local atlas space, so
    // writing `local` is correct. Skinned regions keep world-space CVP post-LBS, so
    // writing local there would flicker — they refresh via the keyframe next drawFrame.
    const skinned = Object.keys(ProjectState.project.skin.regionBindings[region.id] ?? {}).length > 0;
    if (!skinned) {
      region.compositeVertexPositions[vd.idx].x = local.x;
      region.compositeVertexPositions[vd.idx].y = local.y;
    }
    // Authoritative keyframe (created on first move → region becomes morphed).
    const v = region.mesh.vertices[vd.idx];
    AnimHelper.setKeyframe(AnimHelper.getOrCreateMeshVertsTrack(anim, region.id, v.id, 'x'), AnimationState.currentTime, local.x);
    AnimHelper.setKeyframe(AnimHelper.getOrCreateMeshVertsTrack(anim, region.id, v.id, 'y'), AnimationState.currentTime, local.y);
    EventBus.emit('inspector:refresh');
  }

  _onDeformMouseUp(worldPos, e) {
    if (this._vertexDrag) {
      this._vertexDrag = null;
      EventBus.emit('timeline:refresh');
      EventBus.emit('animations:changed');   // undo snapshot
    }
  }

  /**
   * Draw the selected region's mesh as a teal wireframe + per-vertex dots
   * (vertices already keyed in the active animation are amber). The dots are the
   * Deform tool's drag handles.
   */
  _drawDeformHandles(ctx, region) {
    if (!region.compositeTransform || !region.compositeVertexPositions) return;
    const z = this.viewport.zoom;
    const t = region.compositeTransform;
    const oh = ProjectState.objectHierarchy;
    const groupMat = oh ? oh.worldMatrixForRegion(region) : null;
    const cvp = region.compositeVertexPositions;
    const { indices } = region.mesh;

    ctx.save();
    this.viewport.setTransformCtx(ctx);

    // Wireframe (visible even when the global mesh overlay is off).
    ctx.strokeStyle = 'rgba(47, 179, 163, 0.45)';
    ctx.lineWidth = 0.8 / z;
    for (let i = 0; i < indices.length; i += 3) {
      const a = cvp[indices[i]], b = cvp[indices[i + 1]], c = cvp[indices[i + 2]];
      if (!a || !b || !c) continue;
      const d0 = this.composeRenderer.applyTransform(t, a, groupMat);
      const d1 = this.composeRenderer.applyTransform(t, b, groupMat);
      const d2 = this.composeRenderer.applyTransform(t, c, groupMat);
      ctx.beginPath();
      ctx.moveTo(d0.x, d0.y); ctx.lineTo(d1.x, d1.y); ctx.lineTo(d2.x, d2.y);
      ctx.closePath(); ctx.stroke();
    }

    // Vertex dots — amber if keyed, teal otherwise.
    const keyed = this._keyedVertexIds(AnimationState.activeAnimation, region.id);
    const r = 4 / z;
    ctx.lineWidth = 1 / z;
    ctx.strokeStyle = '#0a0a0a';
    for (let i = 0; i < cvp.length; i++) {
      const wp = this.composeRenderer.applyTransform(t, cvp[i], groupMat);
      ctx.beginPath();
      ctx.arc(wp.x, wp.y, r, 0, Math.PI * 2);
      ctx.fillStyle = keyed.has(region.mesh.vertices[i].id) ? '#e8c47a' : '#2fb3a3';
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();
  }

  get toolButtons() {
    return [
      { id: 'select', label: '↖ Select/Rotate' },
      { id: 'deform', label: '◇ Deform Mesh' },
    ];
  }
}
