import { EventBus } from '../utils/EventBus.js';
// NOTE: ProjectState also imports this module. ES module cycles are safe as
// long as we don't reference the binding at module-load time — only inside
// methods/getters that run later. The `selectedIKChain` getter below is the
// sole consumer; by the time it's called both modules are fully initialised.
import { ProjectState } from './ProjectState.js';

class _SelectionState {
  constructor() {
    this.regionId = null;
    this.boneId = null;
    this.objectId = null;
    this.objectKind = null;
    this.vertexIds = new Set();
    this.animationId = null;
  }

  /**
   * Derived helper: returns the IK chain the currently selected bone
   * participates in, or null. An "IK chain" is the implicit triple
   * (parent, effector, target) for any bone whose `ikTargetBoneId` is set.
   *
   *   { effector, parent, target } — all BoneNode references.
   *
   * The selected bone can play any of the three roles; we walk the bone set
   * once to figure out which. ProjectState is required lazily to avoid a
   * module-load cycle (ProjectState imports SelectionState).
   */
  get selectedIKChain() {
    if (!this.boneId) return null;
    const bone = ProjectState.hierarchy.getBone(this.boneId);
    if (!bone) return null;
    // Role 1: this bone is the effector.
    if (bone.ikTargetBoneId) {
      return {
        effector: bone,
        parent: ProjectState.hierarchy.getParentNode(bone.id),
        target: ProjectState.hierarchy.getBone(bone.ikTargetBoneId),
      };
    }
    // Role 2 / 3: this bone is the parent or target of a chain. Scan.
    for (const node of ProjectState.hierarchy.nodes.values()) {
      if (!node.ikTargetBoneId) continue;
      if (node.parentId === bone.id) {
        return {
          effector: node,
          parent: bone,
          target: ProjectState.hierarchy.getBone(node.ikTargetBoneId),
        };
      }
      if (node.ikTargetBoneId === bone.id) {
        return {
          effector: node,
          parent: ProjectState.hierarchy.getParentNode(node.id),
          target: bone,
        };
      }
    }
    return null;
  }

  selectRegion(id) {
    this.regionId = id;
    this.objectId = null;
    this.objectKind = null;
    this.vertexIds.clear();
    EventBus.emit('selection:changed');
  }

  selectBone(id) {
    this.boneId = id;
    this.objectId = null;
    this.objectKind = null;
    EventBus.emit('selection:changed');
  }

  /**
   * Select a scene object (a region or a group) for direct object-transform
   * editing/animation. `kind` is 'region' | 'group'. Passing a null/empty id
   * clears the object slot (objectKind forced null). Selecting an object
   * clears the bone slot; for a region we also mirror into regionId so the
   * existing region-centric consumers (Inspector fields, mesh tooling) stay in
   * sync. Groups leave regionId untouched.
   */
  selectObject(id, kind) {
    this.objectId = id;
    this.objectKind = id ? kind : null;
    this.boneId = null;
    this.regionId = (kind === 'region') ? id : null;
    EventBus.emit('selection:changed');
  }

  selectAnimation(id) {
    this.animationId = id;
    EventBus.emit('selection:changed');
    EventBus.emit('animation:selected', id);
  }

  toggleVertex(id) {
    if (this.vertexIds.has(id)) this.vertexIds.delete(id);
    else this.vertexIds.add(id);
    EventBus.emit('selection:changed');
  }

  clearVertices() {
    this.vertexIds.clear();
    EventBus.emit('selection:changed');
  }

  clear() {
    this.regionId = null;
    this.boneId = null;
    this.objectId = null;
    this.objectKind = null;
    this.vertexIds.clear();
    EventBus.emit('selection:changed');
  }

  /**
   * Lock & hide gate. Used by Layout / Animate / Rig modes to decide whether
   * a region or bone should respond to taps, drags, and selection. A target
   * is interactable iff it is NOT locked AND IS visible. `isVisible`
   * defaults to true when the field is missing (e.g. legacy v1 projects).
   */
  isInteractable(regionOrBone) {
    return !regionOrBone?.isLocked && regionOrBone?.isVisible !== false;
  }
}

export const SelectionState = new _SelectionState();
