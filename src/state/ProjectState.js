import { EventBus } from '../utils/EventBus.js';
import { createProject } from '../data/schema.js';
import { BoneHierarchy } from '../core/BoneHierarchy.js';
import { ObjectHierarchy } from '../core/ObjectHierarchy.js';
import { MeshBuffer } from '../gl/MeshBuffer.js';
import { SelectionState } from './SelectionState.js';

/**
 * Central project state + runtime GPU buffer management.
 */
class _ProjectState {
  constructor() {
    this.project = createProject();
    this.atlasBitmap = null;   // ImageBitmap
    this.referenceBitmap = null;   // ImageBitmap of the assembled-character reference (Pose ghost)
    this.hierarchy = new BoneHierarchy();
    this.objectHierarchy = new ObjectHierarchy();   // 4.0: group/object scene graph
    /** @type {Map<string, MeshBuffer>} regionId → MeshBuffer */
    this.meshBuffers = new Map();
  }

  // ── Atlas ──────────────────────────────────────────────────────────────────

  setAtlas(bitmap, filename) {
    this.atlasBitmap = bitmap;
    this.project.atlas = { filename, width: bitmap.width, height: bitmap.height };
    EventBus.emit('atlas:changed');
  }

  // ── Assembly reference (ghost image) ───────────────────────────────────────

  /**
   * Store the assembled-character reference. Downscaled + re-encoded so it can
   * ride inside the project JSON without blowing the localStorage quota.
   * World placement: worldPos = (reference.x, reference.y) + refPx * reference.scale.
   */
  async setReference(bitmap) {
    const MAX = 1280;
    const s = Math.min(1, MAX / Math.max(bitmap.width, bitmap.height));
    const cv = new OffscreenCanvas(Math.round(bitmap.width * s), Math.round(bitmap.height * s));
    cv.getContext('2d').drawImage(bitmap, 0, 0, cv.width, cv.height);
    const blob = await cv.convertToBlob({ type: 'image/webp', quality: 0.85 });
    const dataUrl = await new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob); });
    const img = await createImageBitmap(blob);
    this.referenceBitmap = img;

    // Default ghost placement: centered on the current parts cloud (or atlas),
    // scaled so its height matches — user/auto-assemble adjusts from there.
    const aw = this.project.atlas.width || img.width, ah = this.project.atlas.height || img.height;
    const scale = (ah / img.height) || 1;
    this.project.reference = {
      dataUrl, width: img.width, height: img.height,
      x: aw / 2 - (img.width * scale) / 2,
      y: ah / 2 - (img.height * scale) / 2,
      scale,
      opacity: 0.5,
      visible: true,
    };
    EventBus.emit('reference:changed');
  }

  clearReference() {
    this.referenceBitmap = null;
    this.project.reference = null;
    EventBus.emit('reference:changed');
  }

  // ── Regions ────────────────────────────────────────────────────────────────

  addRegion(region) {
    region.drawOrder = this.project.regions.length;
    this.project.regions.push(region);
    this._syncMeshBuffer(region);
    // Reflect any pre-set parentGroupId in the object hierarchy. Side-effect-free
    // (rebuild over the same group set) when there are no groups.
    this.objectHierarchy.rebuild(this.project.groups, this.project.regions);
    EventBus.emit('regions:changed');
    return region;
  }

  updateRegionMesh(region) {
    this._syncMeshBuffer(region);
    EventBus.emit('regions:changed');
  }

  deleteRegion(regionId) {
    const idx = this.project.regions.findIndex(r => r.id === regionId);
    if (idx < 0) return;
    this.project.regions.splice(idx, 1);
    this.meshBuffers.get(regionId)?.destroy();
    this.meshBuffers.delete(regionId);
    delete this.project.skin.regionBindings[regionId];
    this.objectHierarchy.rebuild(this.project.groups, this.project.regions);
    EventBus.emit('regions:changed');
  }

  _syncMeshBuffer(region) {
    if (!this.meshBuffers.has(region.id)) {
      this.meshBuffers.set(region.id, new MeshBuffer());
    }
    const skinBindings = this.project.skin.regionBindings[region.id] ?? {};
    this.meshBuffers.get(region.id).upload(region, skinBindings, this.hierarchy.indexMap);
  }

  rebuildAllBuffers() {
    for (const region of this.project.regions) {
      this._syncMeshBuffer(region);
    }
  }

  // ── Bones ──────────────────────────────────────────────────────────────────

  addBone(bone) {
    this.project.bones.push(bone);
    this.hierarchy.rebuild(this.project.bones);
    this.hierarchy.updateAll();
    // Capture rest immediately so unrigged meshes don't snap to bone 0's
    // position before the user reaches Animate mode.
    this.hierarchy.captureRestPose();
    EventBus.emit('bones:changed');
    return bone;
  }

  deleteBone(boneId) {
    // Remove bone and detach children (make them root)
    this.project.bones = this.project.bones.filter(b => b.id !== boneId);
    for (const b of this.project.bones) {
      if (b.parentId === boneId) b.parentId = null;
    }
    this.hierarchy.rebuild(this.project.bones);
    this.hierarchy.updateAll();
    this.hierarchy.captureRestPose();
    EventBus.emit('bones:changed');
  }

  updateBoneTransform(boneId, props) {
    const boneData = this.project.bones.find(b => b.id === boneId);
    if (boneData) Object.assign(boneData.localTransform, props);
    this.hierarchy.setBoneTransform(boneId, props);
  }

  // ── Groups (object / scene hierarchy) ───────────────────────────────────────
  // Mirror the Bones section: mutate project.groups, rebuild the ObjectHierarchy
  // registry, and emit 'groups:changed'. With zero groups these paths never run.

  addGroup(group) {
    this.project.groups.push(group);
    this.objectHierarchy.rebuild(this.project.groups, this.project.regions);
    EventBus.emit('groups:changed');
    return group;
  }

  /**
   * Delete a group. Default ("ungroup + remove shell", docs/04 §8): re-parent its
   * direct children (regions + child groups) up to this group's parentGroupId so
   * nothing is orphaned. withContents:true also deletes every contained region and
   * descendant group.
   */
  deleteGroup(groupId, { withContents = false } = {}) {
    const grp = this.project.groups.find(g => g.id === groupId);
    if (!grp) return;
    const newParent = grp.parentGroupId ?? null;

    if (withContents) {
      // Collect this group + all descendant groups (DFS over parentGroupId).
      const toKill = new Set([groupId]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const g of this.project.groups) {
          if (g.parentGroupId && toKill.has(g.parentGroupId) && !toKill.has(g.id)) {
            toKill.add(g.id); grew = true;
          }
        }
      }
      // Delete regions contained anywhere in the killed subtree (reuse cleanup).
      for (const r of [...this.project.regions]) {
        if (toKill.has(r.parentGroupId)) this.deleteRegion(r.id);
      }
      this.project.groups = this.project.groups.filter(g => !toKill.has(g.id));
    } else {
      // Re-parent direct children up one level, then drop just this group.
      for (const r of this.project.regions) {
        if (r.parentGroupId === groupId) r.parentGroupId = newParent;
      }
      for (const g of this.project.groups) {
        if (g.parentGroupId === groupId) g.parentGroupId = newParent;
      }
      this.project.groups = this.project.groups.filter(g => g.id !== groupId);
    }

    this.objectHierarchy.rebuild(this.project.groups, this.project.regions);
    EventBus.emit('groups:changed');
  }

  /**
   * Re-parent a node (region or group) into newParentGroupId (or null = scene root).
   * Rejects cycles for groups. Returns false if the move was rejected.
   */
  reparentNode(nodeId, kind, newParentGroupId) {
    if (kind === 'group') {
      if (this.objectHierarchy.wouldCycle(nodeId, newParentGroupId)) return false;
      const g = this.project.groups.find(x => x.id === nodeId);
      if (g) g.parentGroupId = newParentGroupId ?? null;
    } else {
      const r = this.project.regions.find(x => x.id === nodeId);
      if (r) r.parentGroupId = newParentGroupId ?? null;
    }
    this.objectHierarchy.rebuild(this.project.groups, this.project.regions);
    EventBus.emit('groups:changed');
    return true;
  }

  /** Update a group's local transform (from inspector or animation). */
  updateGroupTransform(groupId, props) {
    const g = this.project.groups.find(x => x.id === groupId);
    if (g) Object.assign(g.localTransform, props);
  }

  // ── Skin ───────────────────────────────────────────────────────────────────

  updateSkin() {
    // Re-upload all buffers with new weight data
    this.rebuildAllBuffers();
    EventBus.emit('skin:changed');
  }

  // ── Animations ────────────────────────────────────────────────────────────

  addAnimation(anim) {
    this.project.animations.push(anim);
    EventBus.emit('animations:changed');
    return anim;
  }

  // ── Parameters (runtime control surface) ───────────────────────────────────

  addParameter(param) {
    if (!this.project.parameters) this.project.parameters = [];
    this.project.parameters.push(param);
    EventBus.emit('parameters:changed');
    return param;
  }

  deleteParameter(paramId) {
    if (!this.project.parameters) return;
    this.project.parameters = this.project.parameters.filter(p => p.id !== paramId);
    if (this.project.parameterBindings) {
      this.project.parameterBindings =
        this.project.parameterBindings.filter(b => b.parameterId !== paramId);
    }
    EventBus.emit('parameters:changed');
  }

  /** Find (or create) the binding for a parameter. */
  getOrCreateBinding(parameterId) {
    if (!this.project.parameterBindings) this.project.parameterBindings = [];
    let b = this.project.parameterBindings.find(x => x.parameterId === parameterId);
    if (!b) { b = { parameterId, targets: [] }; this.project.parameterBindings.push(b); }
    return b;
  }

  // ── Compose ───────────────────────────────────────────────────────────────

  /** Lazy-initialize compositeTransform and compositeVertexPositions for a region. */
  initCompositeData(region) {
    if (!region.mesh.vertices.length) return;
    // Reset if stale (vertex count changed since last layout activation)
    if (region.compositeVertexPositions !== null &&
        region.compositeVertexPositions.length !== region.mesh.vertices.length) {
      region.compositeVertexPositions = null;
    }
    // Compute centroid of mesh vertices in atlas px space
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const v of region.mesh.vertices) {
      if (v.pos.x < minX) minX = v.pos.x; if (v.pos.x > maxX) maxX = v.pos.x;
      if (v.pos.y < minY) minY = v.pos.y; if (v.pos.y > maxY) maxY = v.pos.y;
    }
    if (region.compositeTransform === null) {
      region.compositeTransform = {
        x: (minX + maxX) / 2, y: (minY + maxY) / 2,
        dx: 0, dy: 0, rotation: 0, scaleX: 1, scaleY: 1,
        anchorOffsetX: 0, anchorOffsetY: 0,
      };
    } else if (region.compositeTransform.dx === undefined) {
      // Migrate from old format
      region.compositeTransform.dx = 0;
      region.compositeTransform.dy = 0;
      region.compositeTransform.anchorOffsetX = 0;
      region.compositeTransform.anchorOffsetY = 0;
    }
    if (region.compositeVertexPositions === null) {
      region.compositeVertexPositions = region.mesh.vertices.map(v => ({ x: v.pos.x, y: v.pos.y }));
    }
    // 4.0: per-region opacity lives on the region (not compositeTransform, which
    // _applyLBS zeroes each frame). Backfill lazily + idempotently so a region
    // created before 4.0 stays valid even if loadProject's backfill is bypassed.
    if (region.opacity === undefined) region.opacity = 1;
  }

  // ── Serialization ─────────────────────────────────────────────────────────

  loadProject(projectData, atlasBitmap) {
    this.project = projectData;
    // Backfill 3.0 fields so older (1.x / 2.0) projects load unchanged.
    if (!this.project.parameters)        this.project.parameters = [];
    if (!this.project.parameterBindings) this.project.parameterBindings = [];
    for (const anim of this.project.animations ?? []) {
      if (!anim.events) anim.events = [];
    }
    // 4.0 backfill — additive, presence-gated (never version-gated), so projects
    // with no groups / no parentGroupId / no opacity / no objectTracks emerge
    // structurally identical to a fresh zero-group project and behave unchanged.
    if (!this.project.groups) this.project.groups = [];
    for (const region of this.project.regions) {
      if (region.parentGroupId === undefined) region.parentGroupId = null;
      if (region.opacity === undefined)       region.opacity = 1;
    }
    for (const anim of this.project.animations ?? []) {
      if (!anim.objectTracks) anim.objectTracks = [];
    }
    this.atlasBitmap = atlasBitmap;
    // Rebuild the assembly-reference ghost bitmap (presence-gated, async — the
    // ghost pops in when decoded; nothing else depends on it synchronously).
    this.referenceBitmap = null;
    if (this.project.reference?.dataUrl) {
      fetch(this.project.reference.dataUrl).then(r => r.blob()).then(createImageBitmap)
        .then(bmp => { this.referenceBitmap = bmp; EventBus.emit('reference:changed'); })
        .catch(() => { /* stale/corrupt data URL — ghost simply absent */ });
    }
    this.hierarchy.rebuild(this.project.bones);
    this.hierarchy.updateAll();
    // Capture rest pose so meshes don't deform until an animation drives them.
    // The saved bones' localTransforms ARE the rest pose by convention.
    this.hierarchy.captureRestPose();
    // 4.0: wire the object hierarchy from the (now-backfilled) groups + regions.
    this.objectHierarchy.rebuild(this.project.groups, this.project.regions);
    this.rebuildAllBuffers();
    EventBus.emit('project:loaded');
    EventBus.emit('atlas:changed');
    EventBus.emit('regions:changed');
    EventBus.emit('bones:changed');
    EventBus.emit('animations:changed');
    // Auto-select the first animation so users see the timeline tracks
    // and can hit play immediately.
    if (this.project.animations.length > 0) {
      SelectionState.selectAnimation(this.project.animations[0].id);
    }
  }
}

export const ProjectState = new _ProjectState();
