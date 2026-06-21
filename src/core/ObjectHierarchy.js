import { Mat3 } from '../math/Mat3.js';

const MAX_DEPTH = 64;   // cycle safeguard

/**
 * The object / scene transform hierarchy (4.0).
 *
 * A flat registry of group nodes (project.groups) that computes a column-major
 * Mat3 world matrix per group via DFS, mirroring BoneHierarchy. Regions are NOT
 * stored here — they join a group via region.parentGroupId and are resolved live
 * (worldMatrixForRegion / opacityForRegion / isRegionVisible) at render/hit-test
 * time. A group may optionally attach to a bone (group.parentBoneId), so its
 * world matrix folds in the bone's worldMatrix; therefore updateAll(boneHierarchy)
 * MUST run AFTER BoneHierarchy.updateAll() each frame.
 *
 * World-transform model (matches docs/04 §6.1):
 *   world(group)  = world(parentGroup) · (parentBoneId ? bone.world : I) · local(group)
 *   world(region) = world(region.parentGroupId-chain) · (existing per-region path)
 * The group chain is pre-computed once per group per frame (not re-walked per
 * vertex); the region's own compositeTransform (+ LBS / rigid parenting) is
 * applied by the existing renderer path and the group matrix is left-multiplied
 * on top.
 *
 * Backward compatibility: with zero groups every region has parentGroupId === null,
 * so worldMatrixForRegion returns null (== identity == today's exact behavior),
 * opacityForRegion returns 1, and isRegionVisible returns true.
 */
export class ObjectHierarchy {
  constructor() {
    /** @type {Map<string, object>} groupId → group data ref */
    this.groups = new Map();
    /** @type {Map<string, Float32Array>} groupId → cached world Mat3 (per frame) */
    this.worldMatrices = new Map();
    /** @type {object[]} live reference to project.groups */
    this._groupsData = [];
  }

  /**
   * Wire group id → data. Regions are read live (by parentGroupId) at
   * worldMatrixForRegion time, so the regions array is accepted for signature
   * parity / future use but not indexed here.
   */
  rebuild(groupsData = [], _regionsData = []) {
    this.groups.clear();
    this.worldMatrices.clear();
    this._groupsData = groupsData;
    for (const g of groupsData) this.groups.set(g.id, g);
  }

  getGroup(id) { return this.groups.get(id) ?? null; }

  /**
   * Cycle check for re-parent: walk up from the candidate parent and bail if we
   * reach nodeId (which would make nodeId its own ancestor).
   */
  wouldCycle(nodeId, candidateParentId) {
    let cur = candidateParentId, n = 0;
    while (cur && n++ < MAX_DEPTH) {
      if (cur === nodeId) return true;
      cur = this.groups.get(cur)?.parentGroupId ?? null;
    }
    return false;
  }

  /**
   * Local TRS of one group as a Mat3. lt.x/lt.y is the group's TRANSLATION;
   * anchorOffsetX/Y is the pivot OFFSET that rotation/scale turn about (same
   * intent as ComposeRenderer.applyTransform: rotate/scale about the anchor).
   * Position must translate the children, so the position is a plain translate
   * and only the anchor is sandwiched as the pivot:
   *   local = T(x,y) · [ T(ax,ay) · R·S · T(-ax,-ay) ]
   */
  _localMat(g) {
    const lt = g.localTransform;
    const ax = g.anchorOffsetX ?? 0;
    const ay = g.anchorOffsetY ?? 0;
    const T = Mat3.translate(lt.x, lt.y);
    const pivot = Mat3.multiply(
      Mat3.translate(ax, ay),
      Mat3.multiply(
        Mat3.fromTRS(0, 0, lt.rotation ?? 0, lt.scaleX ?? 1, lt.scaleY ?? 1),
        Mat3.translate(-ax, -ay),
      ),
    );
    return Mat3.multiply(T, pivot);
  }

  /**
   * DFS-compute every group's world Mat3 for this frame.
   *   world(g) = world(parentGroup) · (g.parentBoneId ? bone.worldMatrix : I) · local(g)
   * Memoized per call; cycle-guarded to identity. MUST be called AFTER
   * boneHierarchy.updateAll() so bone world matrices are current.
   */
  updateAll(boneHierarchy) {
    this.worldMatrices.clear();
    const visiting = new Set();
    const resolve = (g, depth) => {
      const cached = this.worldMatrices.get(g.id);
      if (cached) return cached;
      if (depth > MAX_DEPTH || visiting.has(g.id)) {   // cycle guard → identity
        const I = Mat3.identity();
        this.worldMatrices.set(g.id, I);
        return I;
      }
      visiting.add(g.id);
      let m = this._localMat(g);
      if (g.parentBoneId) {
        const bone = boneHierarchy?.getBone(g.parentBoneId);
        if (bone?.worldMatrix) m = Mat3.multiply(bone.worldMatrix, m);
      }
      if (g.parentGroupId) {
        const parent = this.groups.get(g.parentGroupId);
        if (parent) m = Mat3.multiply(resolve(parent, depth + 1), m);
      }
      visiting.delete(g.id);
      this.worldMatrices.set(g.id, m);
      return m;
    };
    for (const g of this._groupsData) resolve(g, 0);
  }

  /**
   * Accumulated group-chain world Mat3 for a region, or null when the region is
   * ungrouped (null === identity === today's behavior, so callers skip the
   * left-multiply entirely on the common path).
   */
  worldMatrixForRegion(region) {
    if (!region.parentGroupId) return null;
    return this.worldMatrices.get(region.parentGroupId) ?? null;
  }

  /** Product of opacity down the group chain for a region (1 if ungrouped). */
  opacityForRegion(region) {
    let a = 1, cur = region.parentGroupId, n = 0;
    while (cur && n++ < MAX_DEPTH) {
      const g = this.groups.get(cur);
      if (!g) break;
      a *= (g.opacity ?? 1);
      cur = g.parentGroupId ?? null;
    }
    return a;
  }

  /** Visibility gate: a region is hidden if any ancestor group has isVisible === false. */
  isRegionVisible(region) {
    let cur = region.parentGroupId, n = 0;
    while (cur && n++ < MAX_DEPTH) {
      const g = this.groups.get(cur);
      if (!g) break;
      if (g.isVisible === false) return false;
      cur = g.parentGroupId ?? null;
    }
    return true;
  }
}
