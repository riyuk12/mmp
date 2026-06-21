# MMP Build Spec — Scene / Object Animation

> **Status:** BUILD SPEC (implement directly). Lead-architect synthesis of the four subsystem
> maps + verified source reads. Authoring goal: turn a page into a **scene of independent moving
> objects** (regions / groups) that can be parented, given editable + animatable anchors, and
> keyframed directly — so character bone-rigs combine into a multi-element scene.
>
> **HARD CONSTRAINT — backward compatibility.** Existing bone animations must play byte-identically,
> and old saved projects (no `groups`, bone-only tracks, no `objectTracks`) must load and behave
> unchanged. **Every change in this spec is additive or guarded by a missing-field default.** No
> existing field is removed, no existing function signature loses a parameter, and the bone
> evaluation path (`AnimHelper.applyTracks`, `_applyLBS`, `_applyRigidParenting`) is *not modified*.
>
> **SCOPE THIS PASS (BUILD):** object/group hierarchy + parenting + direct object-transform
> animation (`x, y, rotation, scaleX, scaleY, opacity`) + editable & animatable anchors
> (`anchorOffsetX/Y`) + the UI to author all of it.
> **DEFERRED (DESIGN ONLY, §8):** shape / mesh-vertex (morph) animation. Designed below; **not** in
> the build order.

---

## 0. Verified ground truth (the model we are extending)

Confirmed by reading the source. Everything in this spec is pinned to these facts.

- **Region** (`schema.js:3`): `{ id, name, drawOrder, polygon, mesh:{vertices,indices},
  compositeTransform|null, compositeVertexPositions|null, parentBoneId, meshGridSpacing, isLocked,
  isVisible }`. `compositeTransform = {x, y, dx, dy, rotation, scaleX, scaleY, anchorOffsetX,
  anchorOffsetY}` — lazy-init in `ProjectState.initCompositeData` (`ProjectState.js:143`). There is
  **no `opacity` and no `parentGroupId`** today.
- **Bone** (`schema.js:26`): `{ id, name, parentId, localTransform:{x,y,rotation,scaleX,scaleY},
  length, ikTargetBoneId, ... }`. `BoneHierarchy` (bones only) does DFS world-matrix propagation
  via `Mat3` (`BoneHierarchy.js:42`).
- **Track** (`schema.js:52`): `createTrack(boneId, property) → { boneId, property, keyframes:[] }`.
  Keyed by `boneId` only. `property ∈ {x,y,rotation,scaleX,scaleY}`. Rotation tracks also honour
  `track.rotationMode` (`Animation.js:100`).
- **`AnimHelper.applyTracks(animation, time, hierarchy)`** (`Animation.js:139`): for each track,
  `hierarchy.getBone(track.boneId).localTransform[track.property] = evaluate(track, time)`. **This
  function is FROZEN by this spec — we do not touch it.**
- **`AnimationState.applyToSkeleton()`** (`AnimationState.js:81`): `applyRest(_restTransforms)` →
  `ParamHelper.apply(...)` → `applyTracks(activeAnim, currentTime, hierarchy)`. Bone-only.
- **`AnimateMode.drawFrame`** (`AnimateMode.js:98`) — the canonical per-frame order:
  1. `AnimationState.applyToSkeleton()` (writes bone localTransforms)
  1b. re-stamp `_dragOverride` (the actively dragged bone)
  2. `solveIK` for nodes with `ikTargetBoneId`
  3. `hierarchy.updateAll()` (bone world matrices)
  4. `_applyLBS()` (CPU skinning → writes `compositeVertexPositions`; **zeroes**
     `compositeTransform.dx/dy/rotation/scaleX/scaleY/anchorOffsetX/anchorOffsetY` for weighted
     regions, `AnimateMode.js:179-186`)
  5. `_applyRigidParenting()` (for `parentBoneId` regions w/o weights: adds bone delta into
     `compositeTransform.dx/dy/rotation`)
  6. `ComposeRenderer.render(ctx, viewport)`
- **`ComposeRenderer.applyTransform(t, lp)`** (`ComposeRenderer.js:52`): pivot = `(t.x +
  anchorOffsetX, t.y + anchorOffsetY)`; `result = rotate_scale(lp - pivot) + pivot + (dx,dy)`. Also
  called by `LayoutMode`, `AnimateMode._drawMeshWireframe`. `render` sorts regions by global
  `drawOrder` and calls `_renderRegion` (`ComposeRenderer.js:64`). **No `ctx.save/restore` and no
  `globalAlpha` per region today.**
- **`SelectionState`** (`SelectionState.js:8`): `{ regionId, boneId, vertexIds:Set, animationId }`.
  No group/object slot. `AnimateMode.onMouseDown` (`AnimateMode.js:265`) only hit-tests bones.
- **`ProjectState.loadProject`** (`ProjectState.js:176`): backfills missing 3.0 fields with the
  `if (!this.project.X)` pattern, then `hierarchy.rebuild` / `updateAll` / `captureRestPose`.
- **Persistence:** `serializer.js:21` does `JSON.stringify({ ...project, _atlasDataUrl })` —
  serializes everything on `project` automatically; **no serializer change needed.**
  `deserializer.js:24` → `loadProject`. `UndoHistory` deep-clones via `JSON.parse(JSON.stringify)`
  (`UndoHistory.js:37`) and restores through `loadProject`. Autosave (`Persistence.js:240`) wires
  change events → debounce. `UndoHistory` snapshot events (`UndoHistory.js:112`).

### 0.1 Two decisions that shape the whole spec (justified up front)

**DECISION A — object tracks live in a SEPARATE `animation.objectTracks[]` array, NOT in
`animation.tracks[]`.** The four maps split between (a) adding a `targetKind`/`objectId`
discriminant onto the existing `tracks[]` and (b) a parallel `objectTracks[]`. **We choose the
parallel array.** Justification:
- `AnimHelper.applyTracks` (the hot bone loop) stays **literally unchanged** — it iterates
  `animation.tracks` and every element is still a pure bone track with `boneId`. Zero risk to bone
  playback. This is the single most important backward-compat guarantee and a separate array gives
  it to us for free.
- `Timeline._renderDopesheet` / `_renderGraph` iterate `anim.tracks`; old projects keep rendering
  exactly as before. Object tracks render in a *second*, clearly-labelled pass.
- No keyframe in any old project gains or loses a field. Old `tracks[]` elements are untouched even
  in memory.
- The cost — one extra array + one extra apply pass — is trivial and fully isolated.

> We still record a `targetKind` ('region' | 'group') discriminant **on each object track** so the
> apply pass and Timeline know how to resolve `targetId`. Object tracks are
> `{ targetKind, targetId, property, keyframes }`. They reuse `AnimHelper.evaluate / setKeyframe /
> deleteKeyframe / lerpAngle / cubicBezierEase` **verbatim** (those are pure functions of a track +
> time; they never look at `boneId`).

**DECISION B — object animation is applied as DELTA-ON-REST written directly into the live
`compositeTransform` / group `localTransform`, restored each frame by an object-rest snapshot —
exactly mirroring the bone `applyRest → applyTracks` pattern.** We do **not** introduce a separate
`_animDelta` accumulator (one of the maps proposed it). Justification: the bone pipeline already
proves the rest→tracks idiom; reusing it keeps one mental model, and it composes correctly with
`_applyLBS`/`_applyRigidParenting` which run *after* and already overwrite the fields they own.

---

## 1. The additive schema (file: `src/data/schema.js`)

All edits in `createRegion`, `createProject`, plus three new factories. **Version bumps to `'4.0'`**
(new projects only; load is gated on field presence, never on version — see §2).

### 1.1 `createRegion` — add two fields

```javascript
export function createRegion(name = 'region') {
  return {
    id: newId('rgn'),
    name,
    drawOrder: 0,
    polygon: [],
    mesh: { vertices: [], indices: [] },
    compositeTransform: null,
    compositeVertexPositions: null,
    parentBoneId: null,
    parentGroupId: null,        // NEW — object hierarchy parent (a group id) or null = scene root
    opacity: 1,                 // NEW — per-region opacity, animatable; 1 = unchanged behavior
    meshGridSpacing: 24,
    isLocked: false,
    isVisible: true,
  };
}
```

> `opacity` is stored on the **region**, not on `compositeTransform`. Reason: `_applyLBS` zeroes the
> whole `compositeTransform` for skinned regions every frame; opacity must survive that, so it lives
> one level up. Group opacity lives on the group node (§1.3).

### 1.2 `createGroup` — NEW factory (the scene/object node)

Matches `docs/04-research-groups.md §4.1`, plus `opacity` for scene animation and a `pivot` so a
group can rotate/scale around an editable, animatable anchor (parallel to a region's anchor).

```javascript
// A Group is a transform-parent node that owns regions, bones, and child groups.
// A project with zero groups behaves exactly like MMP today (every region is a
// child of the implicit scene root with identity transform).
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
    anchorOffsetX: 0,           // NEW
    anchorOffsetY: 0,           // NEW
    opacity: 1,                 // animatable; multiplies into children at render
    childOrder: [],             // [{kind:'group'|'region'|'bone', id}] — TREE ORDER ONLY.
                                // NOTE: does NOT drive rendering this pass. Draw order is the
                                // global region.drawOrder. childOrder is for the Layers tree UI.
    isVisible: true,
    isLocked: false,
    color: null,                // optional stripe colour in the tree (UI hint)
  };
}
```

### 1.3 `createObjectTrack` — NEW factory (object/group animation track)

```javascript
// Object-transform animation track. Lives in animation.objectTracks (NOT animation.tracks).
// targetKind: 'region' | 'group'. property ∈
//   {x, y, rotation, scaleX, scaleY, opacity, anchorOffsetX, anchorOffsetY}.
// Reuses AnimHelper.evaluate/setKeyframe verbatim (pure fn of track + time).
export function createObjectTrack(targetId, property, targetKind = 'region') {
  return { targetKind, targetId, property, keyframes: [] };
}
```

### 1.4 `createAnimation` — add `objectTracks`

```javascript
export function createAnimation(name = 'animation') {
  return {
    id: newId('anim'),
    name,
    duration: 2.0,
    tracks: [],         // bone tracks — UNCHANGED shape & semantics
    objectTracks: [],   // NEW — region/group transform tracks
    events: [],
  };
}
```

### 1.5 `createProject` — add `groups`, bump version

```javascript
export function createProject() {
  return {
    version: '4.0',     // 4.0 = adds groups[] + region.parentGroupId/opacity + animation.objectTracks.
                        //       All additive & optional; 1.x/2.0/3.0 load unchanged (presence-gated).
    atlas: { filename: '', width: 0, height: 0 },
    regions: [],
    bones: [],
    groups: [],         // NEW — scene/object hierarchy nodes
    skin: { regionBindings: {} },
    animations: [],
    parameters: [],
    parameterBindings: [],
  };
}
```

> **No `parentGroupId` on bones this pass.** The research doc allows bones in groups, but BUILD scope
> is regions + groups. Adding `parentGroupId` to bones is forward-compatible (the field can appear
> later) and `ObjectHierarchy` ignores bone containment entirely this pass. We keep `createBone`
> untouched to minimize surface.

---

## 2. ProjectState — registry, mutations, load/migration (file: `src/state/ProjectState.js`)

### 2.1 Constructor — instantiate the ObjectHierarchy

```javascript
import { ObjectHierarchy } from '../core/ObjectHierarchy.js';
// ...
constructor() {
  this.project = createProject();
  this.atlasBitmap = null;
  this.hierarchy = new BoneHierarchy();
  this.objectHierarchy = new ObjectHierarchy();   // NEW — group scene graph
  this.meshBuffers = new Map();
}
```

### 2.2 `initCompositeData` — backfill `opacity` lazily

Add to the existing migration branch (`ProjectState.js:162`, the `dx === undefined` block also
covers `opacity`):

```javascript
// inside initCompositeData, after compositeTransform is ensured:
if (region.opacity === undefined) region.opacity = 1;     // NEW
```

(Cheap and idempotent; keeps a region created before this change valid even if `loadProject`
backfill is somehow bypassed.)

### 2.3 NEW methods — `addGroup` / `deleteGroup` / `updateGroupTransform`

Mirror `addBone`/`deleteBone` (`ProjectState.js:68-95`). Emit a new `'groups:changed'` event.

```javascript
// ── Groups (object/scene hierarchy) ─────────────────────────────────────────
addGroup(group) {
  this.project.groups.push(group);
  this.objectHierarchy.rebuild(this.project.groups, this.project.regions);
  EventBus.emit('groups:changed');
  return group;
}

/**
 * Delete a group. Default: re-parent its direct children (regions + child groups)
 * up to this group's parentGroupId so nothing is orphaned (the "ungroup + remove
 * shell" rule, docs/04 §8). withContents:true deletes contained regions too.
 */
deleteGroup(groupId, { withContents = false } = {}) {
  const grp = this.project.groups.find(g => g.id === groupId);
  if (!grp) return;
  const newParent = grp.parentGroupId ?? null;

  if (withContents) {
    // collect descendant group ids (DFS) and delete their regions + the groups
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
    for (const r of [...this.project.regions]) {
      if (toKill.has(r.parentGroupId)) this.deleteRegion(r.id); // reuse existing cleanup
    }
    this.project.groups = this.project.groups.filter(g => !toKill.has(g.id));
  } else {
    // re-parent direct children up one level
    for (const r of this.project.regions) if (r.parentGroupId === groupId) r.parentGroupId = newParent;
    for (const g of this.project.groups) if (g.parentGroupId === groupId) g.parentGroupId = newParent;
    this.project.groups = this.project.groups.filter(g => g.id !== groupId);
  }

  this.objectHierarchy.rebuild(this.project.groups, this.project.regions);
  EventBus.emit('groups:changed');
}

/** Re-parent a node (region or group) into newParentGroupId (or null = root). Rejects cycles. */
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

updateGroupTransform(groupId, props) {
  const g = this.project.groups.find(x => x.id === groupId);
  if (g) Object.assign(g.localTransform, props);
}
```

> `addRegion`/`deleteRegion` need **no functional change** (regions stay in `project.regions`); the
> `ObjectHierarchy` reads regions by `parentGroupId` at `rebuild` time. For cleanliness, append
> `this.objectHierarchy.rebuild(this.project.groups, this.project.regions)` to the end of both so a
> newly added/removed region is reflected if it already carries a `parentGroupId`. This is optional
> and side-effect-free when there are no groups.

### 2.4 `loadProject` — migration / backfill (the backward-compat keystone)

Insert into the existing backfill block (`ProjectState.js:178`, presence-gated, **never** version-
gated):

```javascript
// 4.0 backfill — additive, presence-gated (older projects load unchanged).
if (!this.project.groups) this.project.groups = [];
for (const region of this.project.regions) {
  if (region.parentGroupId === undefined) region.parentGroupId = null;
  if (region.opacity === undefined)       region.opacity = 1;
}
for (const anim of this.project.animations ?? []) {
  if (!anim.objectTracks) anim.objectTracks = [];   // alongside the existing `if (!anim.events)`
}
```

Then, after `this.hierarchy.rebuild(...)` / `updateAll()` / `captureRestPose()`:

```javascript
this.objectHierarchy.rebuild(this.project.groups, this.project.regions);   // NEW
```

> No migration of existing `tracks[]` is needed (they stay bone tracks; nothing reads `targetKind`
> on them). Old projects emerge structurally identical to a new project with zero groups and zero
> object tracks. `UndoHistory` restores through this same path, so group/object state round-trips
> through undo automatically.

---

## 3. ObjectHierarchy — the group scene graph (NEW file: `src/core/ObjectHierarchy.js`)

A flat map of group nodes that computes a `Mat3` world matrix per group via DFS, mirroring
`BoneHierarchy` (`BoneHierarchy.js`). Uses the existing `Mat3` (`src/math/Mat3.js`, column-major,
`fromTRS / translate / multiply / transformPoint`). Bone-attached groups multiply in the bone's
`worldMatrix`, so this must run **after** `BoneHierarchy.updateAll()` each frame (see §5).

```javascript
import { Mat3 } from '../math/Mat3.js';

const MAX_DEPTH = 64;   // cycle safeguard

export class ObjectHierarchy {
  constructor() {
    /** @type {Map<string, object>} groupId → group data ref */
    this.groups = new Map();
    /** @type {Map<string, Float32Array>} groupId → cached world Mat3 (per frame) */
    this.worldMatrices = new Map();
    this._groupsData = [];
  }

  /** Wire group id → data. Regions are read live at worldMatrixForRegion time. */
  rebuild(groupsData = [], _regionsData = []) {
    this.groups.clear();
    this.worldMatrices.clear();
    this._groupsData = groupsData;
    for (const g of groupsData) this.groups.set(g.id, g);
  }

  getGroup(id) { return this.groups.get(id) ?? null; }

  /** Cycle check for re-parent: walk up from candidate parent; bail if we hit nodeId. */
  wouldCycle(nodeId, candidateParentId) {
    let cur = candidateParentId, n = 0;
    while (cur && n++ < MAX_DEPTH) {
      if (cur === nodeId) return true;
      cur = this.groups.get(cur)?.parentGroupId ?? null;
    }
    return false;
  }

  /** Local pivot-based TRS of one group as a Mat3 (same math as ComposeRenderer pivot). */
  _localMat(g) {
    const lt = g.localTransform;
    const px = lt.x + (g.anchorOffsetX ?? 0);
    const py = lt.y + (g.anchorOffsetY ?? 0);
    // world = T(px+dx?, py+dy?) * R * S * T(-px,-py); groups have no dx/dy, so:
    const Tneg = Mat3.translate(-px, -py);
    const RS   = Mat3.fromTRS(0, 0, lt.rotation ?? 0, lt.scaleX ?? 1, lt.scaleY ?? 1);
    const Tpos = Mat3.translate(px, py);
    return Mat3.multiply(Tpos, Mat3.multiply(RS, Tneg));
  }

  /**
   * DFS-compute every group's world Mat3 for this frame.
   * world(g) = world(parentGroup) * (g.parentBoneId ? bone.worldMatrix : I) * local(g)
   * MUST be called AFTER boneHierarchy.updateAll().
   */
  updateAll(boneHierarchy) {
    this.worldMatrices.clear();
    const visiting = new Set();
    const resolve = (g, depth) => {
      if (this.worldMatrices.has(g.id)) return this.worldMatrices.get(g.id);
      if (depth > MAX_DEPTH || visiting.has(g.id)) {        // cycle guard → identity
        const I = Mat3.identity(); this.worldMatrices.set(g.id, I); return I;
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

  /** Accumulated group-chain world Mat3 for a region (identity if ungrouped). */
  worldMatrixForRegion(region) {
    if (!region.parentGroupId) return null;          // null = identity = today's behavior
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

  /** Visibility gate: a region is hidden if any ancestor group isVisible === false. */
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
```

> **World-transform model (matches `docs/04 §6.1`):**
> `world(region) = groupChain(region.parentGroupId) · (region.parentBoneId ? bone.world : I) ·
> compositeTransform`, where `groupChain(g) = groupChain(g.parentGroupId) · (g.parentBoneId ?
> bone.world : I) · g.localTransform`. The group chain is **pre-computed once per group per frame**
> (not re-walked per vertex). The region's own `compositeTransform` + per-bone LBS/rigid is applied
> by the existing renderer path; the group matrix is left-multiplied on top (§6).

---

## 4. Animation — object track find/create (file: `src/core/Animation.js`)

**`AnimHelper.applyTracks` is NOT touched.** Add ONE static method (the apply pass itself lives in
`AnimationState`, §5, so it can reach `project.regions` + `objectHierarchy` cleanly):

```javascript
/**
 * Find or create an object track for (targetKind, targetId, property) in animation.objectTracks.
 * Parallel to getOrCreateTrack; searches a different array and matches the discriminant.
 */
static getOrCreateObjectTrack(animation, targetId, property, targetKind = 'region') {
  if (!animation.objectTracks) animation.objectTracks = [];
  let track = animation.objectTracks.find(
    t => t.targetKind === targetKind && t.targetId === targetId && t.property === property
  );
  if (!track) {
    track = { targetKind, targetId, property, keyframes: [] };
    animation.objectTracks.push(track);
  }
  return track;
}
```

`evaluate`, `setKeyframe`, `deleteKeyframe`, `lerpAngle`, `cubicBezierEase` are reused **verbatim**.
(Note: `evaluate` special-cases `track.property === 'rotation'` for angle-lerp — this is exactly the
desired behavior for object `rotation` tracks too, no change.)

---

## 5. AnimationState — object rest capture + apply pass (file: `src/state/AnimationState.js`)

The object apply pass uses **DECISION B** (rest→tracks, mirroring bones). It writes the animated
value directly into the live `region.compositeTransform` / `region.opacity` / `group.localTransform`
/ `group.opacity`, after first restoring rest. Property→field mapping:

| `property`        | region target field                | group target field            |
|-------------------|-------------------------------------|-------------------------------|
| `x`               | `compositeTransform.dx`             | `localTransform.x`            |
| `y`               | `compositeTransform.dy`             | `localTransform.y`            |
| `rotation`        | `compositeTransform.rotation`       | `localTransform.rotation`     |
| `scaleX`          | `compositeTransform.scaleX`         | `localTransform.scaleX`       |
| `scaleY`          | `compositeTransform.scaleY`         | `localTransform.scaleY`       |
| `anchorOffsetX`   | `compositeTransform.anchorOffsetX`  | `anchorOffsetX`               |
| `anchorOffsetY`   | `compositeTransform.anchorOffsetY`  | `anchorOffsetY`               |
| `opacity`         | `region.opacity`                    | `opacity`                     |

> **Why `x`→`dx` for regions:** a region's *base* placement is `compositeTransform.x/y` (mesh
> centroid, set in `initCompositeData`); the animatable translation is the offset `dx/dy` (this is
> exactly how `LayoutMode` translate and `_applyRigidParenting` already work — they write `dx/dy`).
> Keying object "x/y" therefore drives `dx/dy`, leaving the pivot base `x/y` stable. For **groups**,
> `localTransform.x/y` *is* the translation (groups have no `dx/dy`), so `x`→`x`.

### 5.1 Fields + rest capture

```javascript
constructor() {
  // ...existing...
  this._restTransforms = null;
  this._restObjectTransforms = null;   // NEW
}

/**
 * Snapshot region compositeTransform (+opacity) and group localTransform (+anchors,+opacity)
 * as the object rest reference. Mirrors captureRestTransforms for bones.
 * MUST be captured from the Layout-time values, BEFORE any LBS zeroing (see AnimateMode.activate).
 */
captureObjectRestTransforms() {
  const o = { regions: {}, groups: {} };
  for (const r of ProjectState.project.regions) {
    if (!r.compositeTransform) continue;
    const t = r.compositeTransform;
    o.regions[r.id] = {
      dx: t.dx ?? 0, dy: t.dy ?? 0, rotation: t.rotation ?? 0,
      scaleX: t.scaleX ?? 1, scaleY: t.scaleY ?? 1,
      anchorOffsetX: t.anchorOffsetX ?? 0, anchorOffsetY: t.anchorOffsetY ?? 0,
      opacity: r.opacity ?? 1,
    };
  }
  for (const g of ProjectState.project.groups) {
    const lt = g.localTransform;
    o.groups[g.id] = {
      x: lt.x, y: lt.y, rotation: lt.rotation, scaleX: lt.scaleX, scaleY: lt.scaleY,
      anchorOffsetX: g.anchorOffsetX ?? 0, anchorOffsetY: g.anchorOffsetY ?? 0,
      opacity: g.opacity ?? 1,
    };
  }
  this._restObjectTransforms = o;
}
```

### 5.2 Restore-rest + apply, as part of `applyToSkeleton`

`applyToSkeleton` keeps its name (other call sites depend on it). Append the object phase **after**
the bone phase. The two phases are independent except that group world matrices (computed later in
`AnimateMode`) may read animated bone positions — which is fine because bones are already settled
here.

```javascript
applyToSkeleton() {
  const hierarchy = ProjectState.hierarchy;
  const project   = ProjectState.project;

  // ── Bone phase (UNCHANGED) ──
  AnimHelper.applyRest(hierarchy, this._restTransforms);
  ParamHelper.apply(project.parameters, project.parameterBindings, hierarchy);
  const anim = this.activeAnimation;
  if (anim) AnimHelper.applyTracks(anim, this.currentTime, hierarchy);

  // ── Object phase (NEW; no-op when there are no groups & no object tracks) ──
  this._applyObjectRest();
  if (anim) this._applyObjectTracks(anim, this.currentTime);
}

/** Reset region compositeTransform/opacity + group localTransform/anchors/opacity to rest. */
_applyObjectRest() {
  const o = this._restObjectTransforms;
  if (!o) return;
  for (const r of ProjectState.project.regions) {
    const rest = o.regions[r.id];
    if (!rest || !r.compositeTransform) continue;
    const t = r.compositeTransform;
    t.dx = rest.dx; t.dy = rest.dy; t.rotation = rest.rotation;
    t.scaleX = rest.scaleX; t.scaleY = rest.scaleY;
    t.anchorOffsetX = rest.anchorOffsetX; t.anchorOffsetY = rest.anchorOffsetY;
    r.opacity = rest.opacity;
  }
  for (const g of ProjectState.project.groups) {
    const rest = o.groups[g.id];
    if (!rest) continue;
    Object.assign(g.localTransform, {
      x: rest.x, y: rest.y, rotation: rest.rotation, scaleX: rest.scaleX, scaleY: rest.scaleY,
    });
    g.anchorOffsetX = rest.anchorOffsetX; g.anchorOffsetY = rest.anchorOffsetY;
    g.opacity = rest.opacity;
  }
}

/** Evaluate objectTracks → write into region/group fields per the §5 mapping. */
_applyObjectTracks(animation, time) {
  if (!animation.objectTracks?.length) return;
  const regionField = { x:'dx', y:'dy', rotation:'rotation', scaleX:'scaleX', scaleY:'scaleY',
                        anchorOffsetX:'anchorOffsetX', anchorOffsetY:'anchorOffsetY' };
  for (const track of animation.objectTracks) {
    const val = AnimHelper.evaluate(track, time);
    if (track.targetKind === 'region') {
      const r = ProjectState.project.regions.find(x => x.id === track.targetId);
      if (!r || !r.compositeTransform) continue;
      if (track.property === 'opacity') { r.opacity = val; continue; }
      const f = regionField[track.property];
      if (f) r.compositeTransform[f] = val;
    } else { // 'group'
      const g = ProjectState.project.groups.find(x => x.id === track.targetId);
      if (!g) continue;
      if (track.property === 'opacity')        { g.opacity = val; continue; }
      if (track.property === 'anchorOffsetX')  { g.anchorOffsetX = val; continue; }
      if (track.property === 'anchorOffsetY')  { g.anchorOffsetY = val; continue; }
      g.localTransform[track.property] = val;   // x,y,rotation,scaleX,scaleY
    }
  }
}
```

> **No-op guarantee:** with zero groups and zero object tracks, `_restObjectTransforms` only contains
> region entries equal to current rest, so `_applyObjectRest` writes back identical values, and
> `_applyObjectTracks` returns immediately. Net effect vs today: nothing.

---

## 6. AnimateMode — wiring object animation into drawFrame + interaction (file: `src/modes/AnimateMode.js`)

### 6.1 `activate()` — capture object rest BEFORE the LBS snapshot

`captureObjectRestTransforms()` must read the **Layout-time** `compositeTransform` (not the
LBS-zeroed one), so call it **before** the per-region LBS snapshot loop (`AnimateMode.js:53`). Add
right after `AnimationState.captureRestTransforms()` (`AnimateMode.js:47`):

```javascript
AnimationState.captureRestTransforms();
AnimationState.captureObjectRestTransforms();   // NEW — before LBS snapshots below
ProjectState.objectHierarchy.rebuild(ProjectState.project.groups, ProjectState.project.regions); // NEW
```

> The `EventBus.on('project:restored')` handler (`AnimateMode.js:26`) already re-calls `activate()`,
> so undo/redo re-captures object rest automatically.

### 6.2 `drawFrame()` — new steps, exact order

The hazard (flagged in two maps): group world matrices depend on **animated** bone world matrices,
so they must be computed **after** `hierarchy.updateAll()` (step 3). But the object *track values*
(which set `group.localTransform`) are written in step 1 by `applyToSkeleton`. Order resolves
cleanly: tracks write local transforms first; world matrices bake last.

Revised `drawFrame`:

```javascript
drawFrame(ctx) {
  // 1. Bone tracks + Object tracks (writes bone localTransforms AND region/group local fields)
  AnimationState.applyToSkeleton();

  // 1b. Re-stamp actively dragged BONE (unchanged)
  if (this._dragOverride) { /* ...unchanged... */ }

  // 1c. NEW — re-stamp actively dragged OBJECT (region/group), surviving _applyObjectRest reset.
  this._stampObjectDragOverride();

  // 2. IK (unchanged)
  for (const node of ProjectState.hierarchy.nodes.values())
    if (node.ikTargetBoneId) solveIK(ProjectState.hierarchy, node);

  // 3. Bone world matrices (unchanged)
  ProjectState.hierarchy.updateAll();

  // 3b. NEW — group world matrices (depends on bone world from step 3).
  ProjectState.objectHierarchy.updateAll(ProjectState.hierarchy);

  // 4. LBS (unchanged — still zeroes compositeTransform for weighted regions)
  this._applyLBS();

  // 5. Rigid parenting (unchanged)
  this._applyRigidParenting();

  // 6. Render — now group-aware (see §7)
  this.composeRenderer.render(ctx, this.viewport);
}
```

> **Composition with LBS / rigid parenting (the key correctness argument):**
> - **Ungrouped region (no `parentGroupId`):** `worldMatrixForRegion` returns null → renderer
>   behaves exactly as today. Bone-only rigs are byte-identical.
> - **Grouped region, NOT skinned, NO `parentBoneId`:** object tracks set its `compositeTransform`;
>   `_applyLBS` skips it (no weights); `_applyRigidParenting` skips it (no `parentBoneId`); renderer
>   left-multiplies the group matrix. Clean.
> - **Grouped region WITH `parentBoneId` (rigid):** object tracks set rest offset; `_applyRigidParenting`
>   adds the bone delta into `dx/dy/rotation` on top; renderer then applies the group matrix. The
>   bone moves the region within its group, the group moves the whole sub-rig — exactly the
>   "face follows head" model.
> - **Grouped region WITH skin weights:** `_applyLBS` zeroes `compositeTransform` and writes absolute
>   world `compositeVertexPositions`. The group matrix is *still* correctly applied at render time
>   (left-multiplied onto those world points), so a skinned region inside an animated group follows
>   the group. **Limitation (documented):** object-transform *tracks* on a skinned region's
>   `compositeTransform` are discarded by LBS zeroing (LBS wins, same precedence as today). The UI
>   must warn when keying object x/y/rot/scale on a skinned region (§7.5 / §9). Group-level animation
>   of a skinned region works fine; per-region object tracks on it do not.

### 6.3 `_stampObjectDragOverride()` — NEW (drag survives the rest reset)

Parallel to the bone `_dragOverride` (`AnimateMode.js:107`). Holds the field-level override stamped
after `_applyObjectRest` but before group world matrices bake.

```javascript
// state added in constructor: this._objectDragOverride = null;
_stampObjectDragOverride() {
  const ov = this._objectDragOverride;
  if (!ov) return;
  if (ov.kind === 'region') {
    const r = ProjectState.project.regions.find(x => x.id === ov.id);
    if (r?.compositeTransform) Object.assign(r.compositeTransform, ov.compositeTransform);
  } else {
    const g = ProjectState.project.groups.find(x => x.id === ov.id);
    if (g) {
      Object.assign(g.localTransform, ov.localTransform);
      if (ov.anchorOffsetX !== undefined) g.anchorOffsetX = ov.anchorOffsetX;
      if (ov.anchorOffsetY !== undefined) g.anchorOffsetY = ov.anchorOffsetY;
    }
  }
}
```

### 6.4 `onMouseDown` — bone first, then object hit-test

Bones keep priority (existing rigs unaffected). After `boneAtPoint` misses, hit-test region bodies
(reuse the polygon test). Add a `_selectMode` toggle (`'auto' | 'object'`) so the user can force
object selection over an overlapping bone (chip in §7.6 / Shift modifier).

```javascript
onMouseDown(worldPos, e) {
  const forceObject = this._selectMode === 'object' || e?.shiftKey;
  const node = forceObject ? null
             : ProjectState.hierarchy.boneAtPoint(worldPos.x, worldPos.y, this.viewport.zoom);
  if (node) {
    SelectionState.selectBone(node.id);
    this._movingBone = node;
    this._objectDragOverride = null;
    return;
  }
  // Object hit-test (region body). Group selection is driven from the Layers panel (§7.4).
  const region = this._regionAtPoint(worldPos.x, worldPos.y);
  if (region) {
    SelectionState.selectObject(region.id, 'region');   // see §7.1 — also sets regionId
    this._movingBone = null;
    this._beginObjectDrag(region, worldPos);
  } else {
    SelectionState.selectBone(null);
    SelectionState.selectObject(null, null);
    this._movingBone = null;
    this._objectDragOverride = null;
  }
}

/** Front-to-back triangle hit-test (mirror of LayoutMode._hitTestRegionBody). */
_regionAtPoint(wx, wy) {
  const regions = [...ProjectState.project.regions].sort((a,b) => b.drawOrder - a.drawOrder);
  for (const region of regions) {
    if (!region.compositeTransform || !region.compositeVertexPositions) continue;
    if (!SelectionState.isInteractable(region)) continue;
    if (!ProjectState.objectHierarchy.isRegionVisible(region)) continue;
    const t = region.compositeTransform, cvp = region.compositeVertexPositions;
    const groupMat = ProjectState.objectHierarchy.worldMatrixForRegion(region);
    const { indices } = region.mesh;
    for (let i = 0; i < indices.length; i += 3) {
      const a = this._regionWorldPoint(t, cvp[indices[i]],   groupMat);
      const b = this._regionWorldPoint(t, cvp[indices[i+1]], groupMat);
      const c = this._regionWorldPoint(t, cvp[indices[i+2]], groupMat);
      if (a && b && c && pointInTriangle(wx, wy, a, b, c)) return region;
    }
  }
  return null;
}
```

`_regionWorldPoint(t, lp, groupMat)` = `applyTransform(t, lp)` then, if `groupMat`,
`Mat3.transformPoint(groupMat, w.x, w.y)`. (Same helper the renderer uses, §7.1 — factor it onto
`ComposeRenderer` and call it from both.) `pointInTriangle` is copied from `LayoutMode.js:19` (or
extracted to `src/utils/HitTest.js` and imported by both).

### 6.5 `_beginObjectDrag` / `onMouseMove` / `onMouseUp` — object translate

```javascript
_beginObjectDrag(region, worldPos) {
  this._objectDrag = {
    kind: 'region', id: region.id,
    startX: worldPos.x, startY: worldPos.y,
    startDx: region.compositeTransform.dx ?? 0,
    startDy: region.compositeTransform.dy ?? 0,
  };
}

onMouseMove(worldPos, e) {
  if (this._movingBone) { /* ...existing bone branch unchanged... */ return; }
  if (!this._objectDrag) return;
  const d = this._objectDrag;
  const region = ProjectState.project.regions.find(x => x.id === d.id);
  if (!region?.compositeTransform) return;
  // Translate in SCENE space. If the region is inside a group, convert the scene-space mouse
  // delta into the group's local space so dragging tracks the cursor under group rotation/scale.
  let ddx = worldPos.x - d.startX, ddy = worldPos.y - d.startY;
  const groupMat = ProjectState.objectHierarchy.worldMatrixForRegion(region);
  if (groupMat) {
    const inv = Mat3.invert(groupMat);
    if (inv) {
      const p0 = Mat3.transformPoint(inv, d.startX, d.startY);
      const p1 = Mat3.transformPoint(inv, worldPos.x, worldPos.y);
      ddx = p1.x - p0.x; ddy = p1.y - p0.y;
    }
  }
  region.compositeTransform.dx = d.startDx + ddx;
  region.compositeTransform.dy = d.startDy + ddy;
  this._objectDragOverride = { kind:'region', id: region.id,
                               compositeTransform: { ...region.compositeTransform } };
  EventBus.emit('inspector:refresh');
}

onMouseUp(worldPos, e) {
  this._movingBone = null;
  this._dragOverride = null;
  this._objectDrag = null;
  // keep _objectDragOverride so the pose persists into the next frame's reset until re-keyed
}
```

> Rotation/scale of the selected object in Animate is done via the on-canvas handles in `drawOverlay`
> (§7.7) reusing `LayoutMode`'s handle math, OR via the Inspector numeric fields (§7.5). Translate is
> the primary direct-manipulation gesture; handles are the secondary path. Group transform editing on
> canvas is optional this pass — groups are primarily transformed via the Inspector + keyed there.

### 6.6 `recordKeyframe()` — branch on selection (object vs bone)

```javascript
recordKeyframe() {
  const anim = AnimationState.activeAnimation;
  if (!anim) return;
  const t = AnimationState.currentTime;

  // Object selection takes precedence when set (AnimateMode selects objects via selectObject).
  if (SelectionState.objectId) {
    const kind = SelectionState.objectKind; // 'region' | 'group'
    const id   = SelectionState.objectId;
    let values;
    if (kind === 'region') {
      const r = ProjectState.project.regions.find(x => x.id === id);
      if (!r?.compositeTransform) return;
      const ct = r.compositeTransform;
      values = { x: ct.dx ?? 0, y: ct.dy ?? 0, rotation: ct.rotation ?? 0,
                 scaleX: ct.scaleX ?? 1, scaleY: ct.scaleY ?? 1,
                 anchorOffsetX: ct.anchorOffsetX ?? 0, anchorOffsetY: ct.anchorOffsetY ?? 0,
                 opacity: r.opacity ?? 1 };
    } else {
      const g = ProjectState.project.groups.find(x => x.id === id);
      if (!g) return;
      const lt = g.localTransform;
      values = { x: lt.x, y: lt.y, rotation: lt.rotation, scaleX: lt.scaleX, scaleY: lt.scaleY,
                 anchorOffsetX: g.anchorOffsetX ?? 0, anchorOffsetY: g.anchorOffsetY ?? 0,
                 opacity: g.opacity ?? 1 };
    }
    for (const prop of ['x','y','rotation','scaleX','scaleY','opacity','anchorOffsetX','anchorOffsetY']) {
      const track = AnimHelper.getOrCreateObjectTrack(anim, id, prop, kind);
      AnimHelper.setKeyframe(track, t, values[prop]);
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
  for (const prop of ['x','y','rotation','scaleX','scaleY']) {
    const track = AnimHelper.getOrCreateTrack(anim, boneId, prop);
    AnimHelper.setKeyframe(track, t, lt[prop]);
  }
  EventBus.emit('timeline:refresh');
}
```

> Records all eight object channels at once (matching the bone "key all five" convention). The
> Inspector "Key channel" affordances (§7.5) can key a single property when finer control is wanted.

---

## 7. Renderer — parent-inherited transforms + opacity + anchors (file: `src/ui/ComposeRenderer.js`)

### 7.1 `applyTransform` — add optional `parentMat` (backward-compatible)

Existing zero-arg callers (`LayoutMode`, `AnimateMode._drawMeshWireframe`, `_renderRegion`) are
unaffected because the new third param defaults to `null` and the null branch is the current code.

```javascript
applyTransform(t, lp, parentMat = null) {
  const pivotX = t.x + (t.anchorOffsetX ?? 0);
  const pivotY = t.y + (t.anchorOffsetY ?? 0);
  const lx = (lp.x - pivotX) * t.scaleX;
  const ly = (lp.y - pivotY) * t.scaleY;
  const cos = Math.cos(t.rotation), sin = Math.sin(t.rotation);
  const w = {
    x: cos * lx - sin * ly + pivotX + (t.dx ?? 0),
    y: sin * lx + cos * ly + pivotY + (t.dy ?? 0),
  };
  if (!parentMat) return w;                              // identical to today
  return Mat3.transformPoint(parentMat, w.x, w.y);       // group chain left-multiplied
}
```

(Import `Mat3` at the top of `ComposeRenderer.js`.)

### 7.2 `render` — resolve group matrix + opacity + visibility per region

```javascript
render(ctx, viewport) {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  this._drawCheckerboard(ctx);
  const bitmap = ProjectState.atlasBitmap;
  if (!bitmap) return;

  const oh = ProjectState.objectHierarchy;   // present always (constructed in ProjectState)
  const regions = [...ProjectState.project.regions].sort((a,b) => a.drawOrder - b.drawOrder);

  for (const region of regions) {
    if (!region.compositeTransform || !region.compositeVertexPositions) continue;
    if (!region.mesh.indices.length) continue;
    if (region.isVisible === false) continue;                 // existing intent, now explicit
    if (oh && !oh.isRegionVisible(region)) continue;          // NEW — group visibility cascade

    const parentMat = oh ? oh.worldMatrixForRegion(region) : null;   // null = ungrouped = today
    const alpha = (region.opacity ?? 1) * (oh ? oh.opacityForRegion(region) : 1);

    if (alpha >= 1) {
      this._renderRegion(ctx, bitmap, region, viewport, parentMat);
    } else if (alpha > 0) {
      ctx.save();
      ctx.globalAlpha = alpha;
      this._renderRegion(ctx, bitmap, region, viewport, parentMat);
      ctx.restore();
    } // alpha <= 0 → skip entirely
  }
}
```

> **Opacity correctness:** `drawTexturedTriangle` already does its own `ctx.save()/restore()` per
> triangle (`ComposeRenderer.js:29,38`) but those calls preserve the *outer* `globalAlpha` (save/
> restore snapshots the full state including alpha). Setting `globalAlpha` once on the outer
> save and restoring after the region's triangle loop is therefore correct and avoids per-triangle
> alpha churn. For `alpha >= 1` we skip the save/restore wrap entirely to keep the common path
> allocation-free (mobile budget — 100 objects).

### 7.3 `_renderRegion` — thread `parentMat` through

```javascript
_renderRegion(ctx, bitmap, region, viewport, parentMat = null) {
  const t = region.compositeTransform;
  const cvp = region.compositeVertexPositions;
  const { vertices, indices } = region.mesh;
  for (let i = 0; i < indices.length; i += 3) {
    // ...unchanged source-coord setup...
    const w0 = this.applyTransform(t, cp0, parentMat);   // parentMat threaded in
    const w1 = this.applyTransform(t, cp1, parentMat);
    const w2 = this.applyTransform(t, cp2, parentMat);
    // ...unchanged worldToScreen + drawTexturedTriangle...
  }
}
```

> **Anchors:** already first-class in `applyTransform` (pivot = `t.x + anchorOffsetX`). No renderer
> change is needed to *honour* anchors; the only new work is making them **editable** (handle, §7.7
> / `LayoutMode` already has the gizmo at `LayoutMode.js:384`) and **animatable** (object track
> `property:'anchorOffsetX'/'anchorOffsetY'`, handled in §5). Group anchors are baked into the group
> Mat3 (`ObjectHierarchy._localMat`).

### 7.4 Scene / Layers panel (file: `src/ui/RegionList.js` — extend in place)

Keep the existing `#region-list` element and the flat render as the zero-groups fallback. When
`project.groups.length > 0`, render a tree: groups (folder, indent, optional colour stripe) and
their child regions (by `region.parentGroupId`), then ungrouped regions at root. Each row
`draggable=true`; `dragover` highlights a drop target; `drop` calls
`ProjectState.reparentNode(nodeId, kind, targetGroupId)`. A "+ Group" button calls
`ProjectState.addGroup(createGroup())`. Clicking a region row calls `SelectionState.selectObject(id,
'region')` when `currentMode === 'animate'`, else `selectRegion(id)` (so Layout/Edit are unaffected).
Clicking a group row calls `SelectionState.selectObject(id, 'group')`. Listen to `'groups:changed'`
and `'regions:changed'`. (This realizes `docs/04 §7.1`; full infinite-depth tree + iPad bottom sheet
are polish, not required for the pass.)

### 7.5 Inspector — object transform + anchor + group parent (file: `src/ui/Inspector.js`)

Extend `_renderRegion` (`Inspector.js:194`): after the existing rows add numeric inputs bound to
`compositeTransform.dx` ("X"), `dy` ("Y"), `rotation` (deg), `scaleX`, `scaleY`, `region.opacity`
(0..1), and `anchorOffsetX/Y` ("Anchor X/Y") with a "Pick in viewport" button that flips
`animateMode._anchorEditMode = true`. Add a **group-parent `<select>`** populated from
`project.groups` (reuse the `_boneSelect` pattern → new `_groupSelect`) writing `region.parentGroupId`
via `ProjectState.reparentNode`. Add a "Key object" button → `animateMode.recordKeyframe()`. Add a
new `_renderGroup(groupId)` branch (gated on a future `SelectionState.objectKind === 'group'`) with
`localTransform` x/y/rot/scaleX/scaleY, `opacity`, `anchorOffsetX/Y`, a `parentGroupId` select, and a
`parentBoneId` select (reuse `_boneSelect`). Show a one-line warning when the selected region is
skinned (has entries in `skin.regionBindings[id]`): *"Skinned region — its own transform is driven
by bones; animate the group instead."* (See §9.)

### 7.6 Timeline — render object tracks (file: `src/ui/Timeline.js`)

In `_renderDopesheet` (`Timeline.js:197`), after the bone-tracks loop add a second loop over
`anim.objectTracks ?? []`. Resolve the label name from `project.regions` / `project.groups`:
`label = \`${objName} / ${track.property}\``. Give object rows a distinct left-border colour (teal
`#2fb3a3`) vs bone rows, and a small icon (◇ region, 📁 group) so they read differently. Keyframe
diamonds are rendered identically (same `kf-diamond` + click → `setTime` flow). In `_renderGraph`
(`Timeline.js:255`), change the collection line to
`const tracks = anim.tracks.concat(anim.objectTracks ?? []).filter(t => t.keyframes.length > 0);`
so object curves appear in graph mode (the curve/handle code is generic over `keyframes`). The
`_selKf` validity check (`Timeline.js:170`) must also accept object tracks:
`if (!anim.tracks.includes(t) && !(anim.objectTracks ?? []).includes(t)) this._selKf = null;`.

### 7.7 AnimateMode overlay handles + action chips (files: `AnimateMode.js`, `main.js`)

- `AnimateMode.drawOverlay` (`AnimateMode.js:219`): when `SelectionState.objectKind === 'region'`
  and `!showBones`, draw the selected region's transform handles (bbox, corner scale, rotation,
  orange anchor cross). Reuse `LayoutMode._drawTransformHandles` math — extract it to a shared
  helper (`src/utils/TransformHandles.js`) imported by both, or duplicate the ~40 lines. Bounds must
  be computed with the group matrix applied (use `_regionWorldPoint`).
- `main.js` `updateActionChips` animate branch (`main.js:395`): add a **"🖱 Select Objects"** toggle
  chip flipping `animateMode._selectMode` between `'auto'` and `'object'`; add a **"⊕ New Group"**
  chip → `ProjectState.addGroup(createGroup())`; when `SelectionState.objectId` is set, add a
  **"◆ Key Object"** chip → `animateMode.recordKeyframe()`. Update `TIPS.animate` to mention object
  selection + keying when the rig has no bones.

### 7.8 SelectionState — object slot (file: `src/state/SelectionState.js`)

```javascript
constructor() {
  this.regionId = null;
  this.boneId = null;
  this.vertexIds = new Set();
  this.animationId = null;
  this.objectId = null;     // NEW — selected object (region or group) in Animate
  this.objectKind = null;   // NEW — 'region' | 'group'
}

// NEW. For regions, ALSO set regionId so the existing Inspector region path + RegionList highlight
// light up (avoids the objectId/regionId divergence flagged in the maps). Clears bone selection.
selectObject(id, kind) {
  this.objectId = id;
  this.objectKind = id ? kind : null;
  this.boneId = null;
  this.regionId = (kind === 'region') ? id : null;
  EventBus.emit('selection:changed');
}
```

Also clear the object slot inside `selectBone` and `clear` (`this.objectId = null; this.objectKind =
null;`) so selecting a bone or clearing drops any object selection.

---

## 8. Persistence, Undo, Autosave (files: `Persistence.js`, `UndoHistory.js`)

- **Serializer / deserializer:** **no change.** `JSON.stringify({ ...project, ... })`
  (`serializer.js:21`) already serializes `groups[]`, `region.parentGroupId/opacity`, and
  `animation.objectTracks[]`. `deserializer.js` → `loadProject` (§2.4 backfill) handles old files.
- **Autosave** (`Persistence.js:240` `installAutoSave`): add
  `EventBus.on('groups:changed', scheduleSave);` so group/parent edits autosave. (Object-track edits
  already trigger save via `timeline:refresh`, which is wired.)
- **Undo** (`UndoHistory.js:112` `EVENTS` array): add `'groups:changed'` so group create / reparent /
  delete are undoable. Object-track edits already enqueue via `timeline:refresh`. `_deepClone`
  (`JSON.parse(JSON.stringify)`) handles the new plain-data fields transparently; `_restore` →
  `loadProject` → `objectHierarchy.rebuild` + the `'project:restored'` handler re-runs
  `AnimateMode.activate()` (re-capturing object rest). No further change.

---

## 9. Backward-compatibility checklist (must all hold)

1. **Bone playback identical.** `AnimHelper.applyTracks` and `animation.tracks[]` are untouched. The
   object phase is a separate array + separate pass; with no object tracks it returns immediately.
2. **Old project load.** `loadProject` backfills `groups=[]`, `region.parentGroupId=null`,
   `region.opacity=1`, `anim.objectTracks=[]` (presence-gated, never version-gated). Result is
   structurally identical to a new zero-group project.
3. **Renderer identical when ungrouped.** `worldMatrixForRegion` returns `null` for ungrouped
   regions → `applyTransform` takes the null branch = today's exact scalar math. `opacityForRegion`
   returns 1; `alpha >= 1` path skips the save/restore wrap. All existing `applyTransform` callers
   pass zero args (default `parentMat=null`).
4. **LBS / rigid parenting untouched.** `_applyLBS` and `_applyRigidParenting` are not modified; the
   group matrix is applied only at render time, leaving the per-region deformation math intact. LBS
   continues to win over per-region object tracks on skinned regions (same precedence as today).
5. **Signatures preserved.** `createTrack`, `getOrCreateTrack`, `applyToSkeleton` keep their existing
   signatures. New behavior is in new functions (`createObjectTrack`, `getOrCreateObjectTrack`,
   `_applyObjectRest`, `_applyObjectTracks`) and new optional params (`applyTransform`'s 3rd arg).
6. **Selection compatibility.** `selectObject` for a region also sets `regionId`, so Layout/Edit
   Inspector + RegionList highlighting keep working. Other modes never read `objectId`.
7. **Undo / autosave.** New plain-data fields round-trip through `JSON.parse/JSON.stringify` and
   `loadProject`. `'groups:changed'` added to both autosave + undo event lists.
8. **`childOrder` is not load-bearing for rendering** this pass (commented in `createGroup`); draw
   order remains global `region.drawOrder`. Prevents a future implementer from assuming it sorts.
9. **Documented limitation:** a region that is BOTH skin-weighted AND given its own object-transform
   track has the object track discarded (LBS zeroes `compositeTransform`). The Inspector warns; the
   supported path for skinned regions is to animate their **containing group**. Group transform of a
   skinned region works (group matrix applies post-LBS).

---

## 10. SEQUENCED, FILE-OWNED BUILD ORDER

Each step owns specific file(s) and lists the exact edits. Build in this order; each step compiles
and runs (no behavior change until the UI lands, by design).

**STEP 1 — Schema (owns: `src/data/schema.js`)**
- `createRegion`: add `parentGroupId: null`, `opacity: 1`.
- Add `createGroup(name)` (§1.2).
- Add `createObjectTrack(targetId, property, targetKind='region')` (§1.3).
- `createAnimation`: add `objectTracks: []`.
- `createProject`: add `groups: []`, bump `version` to `'4.0'`.

**STEP 2 — ObjectHierarchy (owns: NEW `src/core/ObjectHierarchy.js`)**
- Implement the full class per §3 (`rebuild`, `getGroup`, `wouldCycle`, `_localMat`, `updateAll`,
  `worldMatrixForRegion`, `opacityForRegion`, `isRegionVisible`). Imports `Mat3`.

**STEP 3 — ProjectState (owns: `src/state/ProjectState.js`)**
- Import `ObjectHierarchy`; add `this.objectHierarchy = new ObjectHierarchy()` (§2.1).
- `initCompositeData`: backfill `region.opacity` (§2.2).
- Add `addGroup`, `deleteGroup`, `reparentNode`, `updateGroupTransform` (§2.3); append
  `objectHierarchy.rebuild(...)` to `addRegion`/`deleteRegion`.
- `loadProject`: add the 4.0 backfill + `objectHierarchy.rebuild(...)` (§2.4).

**STEP 4 — SelectionState (owns: `src/state/SelectionState.js`)**
- Add `objectId`, `objectKind`; add `selectObject(id, kind)`; clear them in `selectBone` + `clear`
  (§7.8).

**STEP 5 — Animation + AnimationState (owns: `src/core/Animation.js`, `src/state/AnimationState.js`)**
- `Animation.js`: add `AnimHelper.getOrCreateObjectTrack` (§4). **Do not touch `applyTracks`.**
- `AnimationState.js`: add `_restObjectTransforms`; add `captureObjectRestTransforms`,
  `_applyObjectRest`, `_applyObjectTracks`; append the object phase to `applyToSkeleton` (§5).

**STEP 6 — AnimateMode (owns: `src/modes/AnimateMode.js`)**
- `activate`: call `captureObjectRestTransforms()` + `objectHierarchy.rebuild(...)` before LBS
  snapshot (§6.1).
- `drawFrame`: insert step 1c (`_stampObjectDragOverride`) and step 3b
  (`objectHierarchy.updateAll(hierarchy)`) (§6.2).
- Add `_objectDrag` / `_objectDragOverride` / `_selectMode` / `_anchorEditMode` state;
  `_stampObjectDragOverride`, `_regionAtPoint`, `_regionWorldPoint`, `_beginObjectDrag` (§6.3–6.5).
- `onMouseDown` / `onMouseMove` / `onMouseUp`: add the object branches (§6.4–6.5).
- `recordKeyframe`: add the object branch before the bone branch (§6.6).
- `drawOverlay`: draw selected-region handles when `objectKind === 'region'` (§7.7).

**STEP 7 — ComposeRenderer (owns: `src/ui/ComposeRenderer.js`)**
- Import `Mat3`. `applyTransform`: add optional `parentMat` (§7.1).
- `render`: resolve group matrix + opacity + visibility per region; wrap sub-1 alpha in
  save/restore (§7.2).
- `_renderRegion`: thread `parentMat` into the three `applyTransform` calls (§7.3).

**STEP 8 — UI: Layers panel, Inspector, Timeline, chips
(owns: `src/ui/RegionList.js`, `src/ui/Inspector.js`, `src/ui/Timeline.js`, `src/main.js`)**
- `RegionList.js`: tree render when groups exist + drag-to-reparent + "+ Group"; mode-aware click
  (§7.4).
- `Inspector.js`: object transform/anchor/opacity rows, group-parent select, "Key object", group
  branch, skinned-region warning (§7.5).
- `Timeline.js`: second dopesheet loop for `objectTracks`, graph-view concat, `_selKf` validity fix
  (§7.6).
- `main.js`: "Select Objects" toggle, "New Group", "Key Object" chips + `TIPS.animate` (§7.7).

**STEP 9 — Persistence + Undo (owns: `src/data/Persistence.js`, `src/state/UndoHistory.js`)**
- `Persistence.installAutoSave`: add `'groups:changed'` listener.
- `UndoHistory.initUndoHistory` `EVENTS`: add `'groups:changed'`.

> Steps 1–7 are invisible at runtime (no UI to create groups/object tracks yet, and zero-group
> projects render identically). Step 8 turns the feature on. Step 9 makes it durable. After Step 9,
> verify: (a) an old bone-only project loads and plays unchanged; (b) a region dragged in Animate +
> "Key Object" produces an object track that plays back; (c) a region parented into a group with an
> animated group transform follows the group; (d) opacity + anchor tracks evaluate.

---

## 11. DEFERRED — shape / mesh-vertex (morph) animation (DESIGN ONLY — NOT in the build order)

Sketch for the next pass. **Do not implement now.** It slots into the same `objectTracks[]`
machinery with a third `targetKind`.

- **Track shape:** `createMeshVertsTrack(regionId, vertexId, axis)` →
  `{ targetKind: 'mesh_verts', targetId: regionId, vertexId, property: axis /* 'x'|'y' */,
  keyframes:[] }`. (Per-vertex, per-axis — simplest; a later optimization can pack a whole vertex or
  a morph-target delta into one track.)
- **Rest:** `captureObjectRestTransforms` also snapshots `region.compositeVertexPositions` (local
  atlas-space) into `_restObjectTransforms.meshVerts[regionId]`. `_applyObjectRest` restores CVP from
  it for regions that have mesh_verts tracks.
- **Apply:** in `_applyObjectTracks`, a `'mesh_verts'` branch writes
  `region.compositeVertexPositions[idxOf(vertexId)][axis] = evaluate(track, time)`. This must run
  **before** `_applyLBS` consumes CVP — i.e. it stays inside `applyToSkeleton` (step 1), which is
  already before LBS (step 4). For skinned regions, LBS overwrites CVP (morph vs skin precedence
  must be decided then — likely "morph the rest CVP, then skin it," which requires LBS to read a
  morphed `_lbsRestWorldCVP`; out of scope now).
- **Renderer:** **no change** — the renderer already reads `compositeVertexPositions` per triangle;
  morphed positions flow through `applyTransform` (and the group `parentMat`) exactly like rest
  positions.
- **UI:** a vertex-keying sub-mode in Animate (reuse `LayoutMode` vertex drag at `LayoutMode.js:245`)
  + a Timeline group-row that collapses many per-vertex tracks under one "mesh" label.
- **Why deferred:** per-vertex tracks explode track count and interact non-trivially with LBS rest
  snapshots; the transform-level scene animation in this pass delivers the headline value
  (multi-object scenes, parenting, anchors) without that complexity. The schema (`objectTracks` +
  `targetKind`) is intentionally future-proof so adding `mesh_verts` is purely additive.

*End of spec.*
