import { newId } from '../utils/IdGen.js';

export function createRegion(name = 'region') {
  return {
    id: newId('rgn'),
    name,
    drawOrder: 0,
    polygon: [],  // [{x,y},...] atlas pixel coords
    mesh: {
      vertices: [],  // [{id,pos:{x,y},uv:{u,v}}]
      indices: [],   // [i0,i1,i2,...]
    },
    compositeTransform: null,         // {x,y,dx,dy,rotation,scaleX,scaleY,anchorOffsetX,anchorOffsetY} — lazy init
    compositeVertexPositions: null,   // [{x,y},...] parallel to mesh.vertices — lazy init
    parentBoneId: null,               // rigid parenting — whole region follows this bone
    parentGroupId: null,              // 4.0: object/scene hierarchy parent (a group id) or null = scene root
    opacity: 1,                       // 4.0: per-region opacity, animatable; 1 = unchanged behavior
    meshGridSpacing: 24,              // interior grid spacing for subdivision (px)
    isLocked: false,                  // user-toggled; respected by Layout/Compose for drag + auto-bind
    isVisible: true,                  // user-toggled; respected by ComposeRenderer
  };
}

export function createVertex(x, y, u, v) {
  return { id: newId('vtx'), pos: { x, y }, uv: { u, v } };
}

export function createBone(name = 'bone', parentId = null) {
  return {
    id: newId('bone'),
    name,
    parentId,
    localTransform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
    length: 80,
    ikTargetBoneId: null,
    ikBendDir: 1,
    ikChainLength: 2,   // # of bones the IK chain spans, counting from the effector up. 2 → analytic law-of-cosines; ≥3 → FABRIK
    chainColor: null,   // per-chain colour override; null → BoneGizmo2D uses constant violet halo
    isLocked: false,    // user-toggled; respected by BoneGizmo2D / AnimateMode
    isVisible: true,    // user-toggled; respected by BoneGizmo2D / ComposeRenderer
  };
}

// ── Groups (object / scene hierarchy) ────────────────────────────────────────
// A Group is a transform-parent node that owns regions and child groups. It is
// the scene/object analogue of a bone: a project with ZERO groups behaves exactly
// like MMP today (every region is an implicit child of the scene root with an
// identity transform). Groups are kept in project.groups[]; a region/group joins
// a group via its parentGroupId. ObjectHierarchy computes per-frame world Mat3s.
export function createGroup(name = 'group') {
  return {
    id: newId('grp'),
    name,
    parentGroupId: null,        // null => scene root
    parentBoneId: null,         // optional bone attachment (mirrors region.parentBoneId)
    localTransform: {           // same shape as bone.localTransform for muscle memory
      x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1,
    },
    // Rotation/scale pivot in scene space, animatable via anchorOffsetX/Y tracks.
    // Group world TRS rotates/scales about (localTransform.x + anchorOffsetX, ...).
    anchorOffsetX: 0,
    anchorOffsetY: 0,
    opacity: 1,                 // animatable; multiplies into children at render
    childOrder: [],             // [{kind:'group'|'region'|'bone', id}] — TREE ORDER ONLY.
                                // NOTE: does NOT drive rendering this pass. Draw order is the
                                // global region.drawOrder; childOrder is for the Layers tree UI.
    isVisible: true,
    isLocked: false,
    color: null,                // optional stripe colour in the tree (UI hint)
  };
}

export function createAnimation(name = 'animation') {
  return {
    id: newId('anim'),
    name,
    duration: 2.0,
    tracks: [],        // [{boneId, property, keyframes:[{time,value,easing,tanOut,tanIn}]}] — BONE tracks, unchanged
    objectTracks: [],  // 4.0: [{targetKind,targetId,property,keyframes}] — region/group transform tracks
    events: [],        // [{time, name, payload}] — fired to host code on playhead crossing
  };
}

export function createTrack(boneId, property) {
  return { boneId, property, keyframes: [] };
}

// 4.0: Object-transform animation track. Lives in animation.objectTracks (NOT
// animation.tracks, so the bone apply path stays untouched). targetKind is
// 'region' | 'group'; property ∈ {x,y,rotation,scaleX,scaleY,opacity,
// anchorOffsetX,anchorOffsetY}. Reuses AnimHelper.evaluate/setKeyframe verbatim
// (those are pure functions of a track + time; they never read boneId).
export function createObjectTrack(targetId, property, targetKind = 'region') {
  return { targetKind, targetId, property, keyframes: [] };
}

export function createKeyframe(time, value, easing = 'linear') {
  // tanOut / tanIn are optional cubic-bezier handles in the [0,1]×[0,1]
  // segment space (same meaning as CSS cubic-bezier control points). When
  // present they override `easing`; when null the named easing is used.
  // This keeps every pre-3.0 keyframe valid (handles simply absent).
  return { time, value, easing, tanOut: null, tanIn: null };
}

// ── Parameters (runtime control surface) ─────────────────────────────────────
// A parameter is a named float {min,max,default,value} that drives the rig.
// The SAME object is dragged by a slider in the editor and written by code at
// runtime (player.setParameter). See docs/08-runtime-control-plan.md.
export function createParameter(name = 'param', min = 0, max = 1, def = 0) {
  return { id: newId('param'), name, min, max, default: def, value: def };
}

// A binding maps one parameter onto rig targets. Each target lerps a bone
// property between `atMin` (param=min) and `atMax` (param=max).
export function createParameterBinding(parameterId) {
  return { parameterId, targets: [] }; // targets: [{ boneId, property, atMin, atMax }]
}

// A named event fired to host code when the playhead crosses `time`.
export function createEvent(time, name, payload = null) {
  return { time, name, payload };
}

export function createProject() {
  return {
    // 4.0 = adds groups[] (object/scene hierarchy) + region.parentGroupId/opacity
    // + animation.objectTracks[]. All additive & optional; 1.x/2.0/3.0 projects load
    // unchanged (load is presence-gated per field, never version-gated).
    // 3.0 = adds parameters / parameterBindings / animation.events / keyframe
    // bezier handles. All additive & optional, so 2.0 (and 1.x) projects load
    // unchanged — Persistence migration just leaves the new fields empty.
    version: '4.0',
    atlas: { filename: '', width: 0, height: 0 },
    regions: [],
    bones: [],
    groups: [],              // 4.0: scene/object hierarchy nodes
    skin: { regionBindings: {} },
    animations: [],
    parameters: [],          // [{id,name,min,max,default,value}]
    parameterBindings: [],   // [{parameterId, targets:[{boneId,property,atMin,atMax}]}]
    reference: null,         // assembly ghost: {dataUrl,width,height,x,y,scale,opacity,visible}
  };
}
