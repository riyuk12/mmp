# MMP — Research: Groups & Sub-Rig Hierarchy

> Step 4 of the redesign series. Research-and-proposal document for a missing primitive in MMP:
> the ability to group parts/bones into a named sub-rig (eye, mouth, hand) that can be attached as
> a unit to a parent (face, head, arm). No code is changed by this document; it ends with a
> concrete schema and UI sketch the implementation can use directly.
>
> Companions: [`01-current-state.md`](./01-current-state.md), [`02-pain-points.md`](./02-pain-points.md),
> [`03-redesign-proposal.md`](./03-redesign-proposal.md).

---

## 1. Why groups matter

The current MMP project is **three flat lists**: `regions[]`, `bones[]`, `animations[]`
(`src/data/schema.js:53-62`). The only nesting that exists is `bone.parentId` (bone-bone) and
`region.parentBoneId` (rigid region→bone parenting). There is no way to say:

> *"These two pupil regions, this iris region, and this eyelid bone together form an EYE.
>  This eye, mirrored, plus a mouth, plus a nose, together form a FACE.
>  The face is attached to the head bone."*

For a single arm-waving character the flat model works. The moment a user wants to **author one
eye and re-use it for the other side**, or **swap in a new mouth shape without losing the
animation**, or **drag-translate the entire face when the head turns**, they hit a wall — they
have to find every relevant region in a long flat list and re-parent them one-by-one to a head
bone, and there is no way to encapsulate "this is a sub-thing I can move as a unit." Every
professional 2D rig tool surveyed in §2 solves this with some form of hierarchy. MMP is the
outlier.

The proposal in this doc adds **one** new primitive — a `Group` — and shows what it costs the rest
of the system. The recommendation in §4 keeps groups optional (a project with zero groups behaves
exactly like MMP today) so the change is non-breaking.

---

## 2. Cross-tool comparison

Eight tools surveyed. Each row links to the canonical doc page; full URL list is in §9.

| Tool | Grouping primitive | Groups what? | Transform inheritance | Visibility / lock toggle | Skin / swap support | UI affordance |
|---|---|---|---|---|---|---|
| **Live2D Cubism** — *Deformer* | **Warp/Rotation Deformer** | ArtMeshes + child Deformers | Yes — parent deformer warps/rotates all children; child motion does NOT affect parent ([docs](https://docs.live2d.com/en/cubism-editor-manual/system-of-parent-child-relation/)) | Per-row eye + lock buttons; drag across rows toggles many at once ([docs](https://docs.live2d.com/en/cubism-editor-manual/deformerpalatte/)) | Not in deformer; see Parameters | Tree in **Deformer palette**, drag-onto-row to re-parent; orange highlight on hover-drop |
| **Live2D Cubism** — *Part* | **Part folder** | ArtMeshes (visual / draw-order only) | **No** — Parts only set draw order and visibility ([docs](https://docs.live2d.com/en/cubism-editor-manual/partspalatte/)) | Yes, per-Part | No | Tree in **Parts palette** — folder icon; parallel to the Deformer palette |
| **Spine** — *Slot* | **Slot** | One visible Attachment at a time | Slot is parented to a bone — inherits bone transform; slot is conceptual, not drawn ([docs](http://esotericsoftware.com/spine-slots)) | Per-slot visibility key on timeline | Slot is the swap point — switch which attachment is visible ([docs](http://esotericsoftware.com/spine-slots)) | Tree view under the bone; expand to see attachments |
| **Spine** — *Skin* | **Skin** | Slot→attachment mappings + skin-specific bones + skin-specific constraints | Skins can carry their own bones and IK/transform constraints ([blog](https://esotericsoftware.com/blog/Skin-constraints-for-different-proportions)) | Active-skin toggle; can show several simultaneously ([docs](https://en.esotericsoftware.com/spine-skins)) | **Yes — the canonical sub-rig swap mechanism.** Skin folders (e.g. `hair/long/brown`) prepend at runtime | "Skins" section of tree; placeholders shown as ghost rows under slots |
| **DragonBones** | **Slot** | One visible display object (texture / child armature / mesh) at a time | Slot parented to a bone; slot order is independent of bone hierarchy ([docs](https://docs.egret.com/dragonbones/en/docs/dbPro/basicConcept/slot)) | Per-slot in hierarchy panel | A slot can contain a **child armature** — a whole sub-rig as one display ([docs](https://docs.egret.com/dragonbones/en/docs/dbPro/basicConcept/slot)) | Hierarchy panel — order in panel is draw order |
| **Adobe Character Animator** | **Group (= Photoshop/Illustrator group)** | Layers and sublayers | Yes when **Warp Independent** (the `+` suffix); without `+` the group warps with the mesh ([docs](https://helpx.adobe.com/adobe-character-animator/using/puppet-layers.html)) | Per-group eye | "Blink" sibling-hide pattern — a group named `Blink` shown causes its siblings to hide ([article](https://www.animationguides.com/eye-rigging-adobe-character-animator/)) | Puppet panel — Photoshop-style tree; `+` and `*` suffixes carry semantics |
| **Rive** | **Group** + **Solo** + **Nested Artboard** | Shapes, bones, other groups | Group: yes — full transform inheritance ([docs](https://rive.app/docs/editor/interface-overview/hierarchy)). Nested artboard: yes; isolation otherwise | Per-node eye/lock | **Solo** is a radio-button container — exactly one child visible at a time; canonical skin mechanism ([docs](https://rive.app/docs/editor/manipulating-shapes/solos)) | Hierarchy panel — drag-onto to nest, infinite depth |
| **Rive** — *Nested Artboard / Component* | **Component** | Anything an artboard contains | Yes; component instances are placed and transformed as a unit | Per-instance | Same source updates all instances; expose inputs/events to parent ([docs](https://rive.app/docs/editor/fundamentals/nested-artboards)) | Component tool (`N`); listed as a regular hierarchy node when instanced |
| **Toon Boom Harmony** | **Peg** | One or more layers below it | Yes — peg transforms its children; pegs nest into peg chains ([docs](https://docs.toonboom.com/help/harmony-22/premium/cut-out-animation/select-parent-child.html)) | Per-layer | Master controllers swap drawings under a peg | Network/Timeline view — `-P` suffix on auto-created pegs |
| **Adobe Animate** | **Movie Clip Symbol** | Layers, frames, and nested symbols | Yes; parent symbol tween affects nested children ([docs](https://helpx.adobe.com/animate/using/multiple-timelines.html)) | Per-layer; whole symbol is one instance on parent | Symbol library — same symbol re-used anywhere | Library + Timeline; nested symbols have their own timeline tab |
| **Unity 2D Animation** | **Sprite Library + Category** | Sprite variants per category label | Inherit from skinned mesh + bones | Per-sprite | **Sprite Swap** — change a category's active label to swap an asset on a live rig ([docs](https://docs.unity3d.com/Packages/com.unity.2d.animation@10.1/manual/SpriteSwapIntro.html)) | Sprite Library asset (project asset); Sprite Resolver component on the rig |
| **Photoshop** | **Layer Group (folder)** | Layers + sub-groups | Free-Transform (Cmd+T) on the group transforms the whole group ([docs](https://helpx.adobe.com/photoshop/desktop/create-manage-layers/get-started-layers/organize-layers-with-layer-groups.html)) | Per-group eye + lock; opacity and blend on the group | None (purely visual) | Layers panel — folder icon, twirl-down, indent |

**Patterns visible across the table:**
- Every tool except Spine-Slot has *some* form of transform inheritance on the group.
- Spine and DragonBones uniquely treat the group as a **socket** (one attachment visible) rather
  than a container.
- Rive and Animate let groups themselves be **reusable instances** (Components / Symbols).
- All eight tools surface the hierarchy as a **tree-view in a side panel** with drag-to-reparent.

---

## 3. Mental models

Distilling the table, four archetypes emerge. Each has different cognitive cost and capability.

### 3.1 Folder model — Photoshop / Live2D Parts palette

```
Layers
  ▼ 📁 face
       ▼ 📁 eye_left
            • pupil_l
            • iris_l
            • lid_l
       ▼ 📁 eye_right
            • pupil_r
            • iris_r
            • lid_r
       • nose
       • mouth
```

- **What it does:** organises items in a tree. Visibility / lock / opacity inherit.
- **Transform:** none, or only on explicit "Free Transform" gesture (Photoshop).
- **Strengths:** zero new mental load — every casual user has seen Photoshop / Files. Cheap to
  implement (purely structural). Composable.
- **Weaknesses:** doesn't solve "make the eyes follow the head when the head turns" — the user
  still has to bind every region to a bone.

### 3.2 Slot model — Spine / DragonBones

```
bone: head
   └ slot: mouth
        ├ attachment: smile  (visible)
        ├ attachment: open
        └ attachment: ow
   └ slot: eye_right
        ├ attachment: open  (visible)
        ├ attachment: closed
        └ attachment: wink
```

- **What it does:** a slot is a *named socket* attached to a bone; it holds N attachments but
  shows exactly one.
- **Strengths:** trivially supports swap. Excellent for game characters with many variants. Clear
  separation of concerns (skeleton vs visuals).
- **Weaknesses:** confusing for first-timers ("what's the difference between a slot and an
  attachment?"). Two extra layers of indirection for the simple case. Doesn't naturally express
  "this group of regions" — a slot is one visible thing, not a collection.

### 3.3 Deformer model — Live2D / Toon Boom Peg / Rive Group

```
Deformer: head            (Rotation parent)
   ├ Deformer: face       (Warp parent)
   │     ├ Deformer: eye_l (Warp)
   │     │      └ ArtMesh: pupil_l
   │     │      └ ArtMesh: iris_l
   │     └ Deformer: eye_r (Warp)
   │            └ ArtMesh: ...
   │     └ ArtMesh: mouth
   └ ArtMesh: hair
```

- **What it does:** a deformer is a *transform parent* that warps or rotates everything inside.
  Children inherit transforms; child transforms don't bubble up.
- **Strengths:** matches how artists already think — "the eye is part of the face." Powerful: one
  drag of the parent moves and warps the whole sub-rig. Composable to any depth.
- **Weaknesses:** more concepts to teach (parent vs child, the directionality of inheritance).
  In Live2D the user needs both Parts AND Deformers because deformer order doesn't control draw
  order — extra cognitive surface.

### 3.4 Constraint model — Maya / Rive listeners / Spine transform constraints

```
group: eye_template
   • pupil, iris, lid …
constraint: "eye_template follows head_bone (rot 100%, pos 100%)"
```

- **What it does:** the group lives in a flat space; a *constraint* declares a relationship like
  "follow this bone." Mix sliders, partial inheritance, multiple targets.
- **Strengths:** maximum flexibility; same group can follow different bones in different
  animations. Game-engine native.
- **Weaknesses:** way too much rope for the MMP target user (Anna, 11, on iPad, §03 §1).
  Constraints are a tool for riggers, not for someone making a character wave.

### 3.5 Picking one — cognitive cost vs capability

| Archetype | Conceptual load | Solves "eye → face → head"? | Solves "swap eye open/closed"? | Fits MMP's existing bone model? |
|---|---|---|---|---|
| Folder | very low | no (organisational only) | no | yes (parallel) |
| Slot | high | partial (slot follows bone) | yes, natively | adds two new primitives |
| **Deformer** | medium | **yes, directly** | partial (via visibility) | yes (extends bone hierarchy) |
| Constraint | very high | yes (with effort) | yes | yes but adds a 2nd graph |

The Deformer model wins on the central use case the user raised ("rig the eye, attach it to the
face") while being only one extra concept beyond what users already cope with. The Folder model is
strictly weaker; the Slot model is conceptually heavier; the Constraint model is over-built for
the audience.

---

## 4. Recommendation for MMP

**Pick: a hybrid that leans deformer-style.**

> **A `Group` is a transform-parent node that owns regions, bones, and child groups.
>  It is rendered in a single unified tree (same panel as bones today, replacing the separate
>  Bones + Parts lists). Groups carry an optional `parentBoneId` so a sub-rig can be attached to a
>  bone; the bone hierarchy is unchanged.**

Concretely:

- A group is **not** a bone (no length, no rotation handle on canvas). It has a transform offset
  (`x, y, rotation, scaleX, scaleY`) that multiplies into everything inside it.
- A group can contain `regions`, `bones`, and child `groups`. The current flat lists become
  "implicit children of the project root group."
- A group can carry an optional `parentBoneId` — exactly like `region.parentBoneId` today
  (`schema.js:15`). When set, the group's transform is *additionally* multiplied by the bone's
  world transform. This is how "the eye group follows the head bone" works without needing
  constraints.
- Visibility (`hidden: false`) and lock (`locked: false`) flags on the group cascade to children
  (overridable per-child).

**Why this and not the alternatives:**

| Alternative | Why rejected |
|---|---|
| "Groups ARE bones with `isGroup: true`" | Conflates two unrelated affordances; bone tool would have to know to draw groups invisibly; weight painting against a "group bone" is meaningless. |
| Separate parallel hierarchy (groups own regions, bones stay flat) | Forces the user to maintain two trees that mirror each other. Live2D shows the cost of this (Parts palette vs Deformer palette). |
| Slot-style indirection (group as named socket) | Adds two concepts (slot + attachment) for a single use case (sub-rig). Mismatches MMP's already-existing rigid-parent and skinned-weight models. |
| Pure Photoshop folders | Doesn't solve the headline use case ("eye follows face"). Would still leave the user to bind every region to a bone manually. |

The hybrid wins because:
1. **Backward-compatible.** Today's projects with zero groups behave identically — they're just
   children of the implicit root group with `transform = identity`.
2. **Single tree, single mental model.** No "which palette is canonical?" question.
3. **Composable with the existing bone hierarchy.** Bones still own skin-deformation;
   groups own structural/organizational containment + an optional offset.
4. **Cheap to draw.** The group's world transform is `parentGroup.world * (parentBone?.world ?? I)
   * local`. Standard scene-graph math; no constraint solver needed.

### 4.1 Data-schema change (sketch — not implemented)

Additions to `src/data/schema.js`. None of this is committed; the document is research.

```javascript
// NEW
export function createGroup(name = 'group') {
  return {
    id: newId('grp'),
    name,
    parentGroupId: null,        // null => implicit root group
    parentBoneId: null,         // optional bone attachment (mirrors region.parentBoneId)
    childOrder: [],             // [{kind:'group'|'region'|'bone', id}] — explicit ordering
    localTransform: {           // identical shape to bone.localTransform for muscle memory
      x: 0, y: 0,
      rotation: 0,
      scaleX: 1, scaleY: 1,
    },
    hidden: false,
    locked: false,
    color: null,                // optional stripe colour in the tree (UI hint)
  };
}

// MODIFIED — add parentGroupId to regions and bones (default null = root)
export function createRegion(name = 'region') {
  return {
    // ...existing fields unchanged...
    parentGroupId: null,        // NEW
  };
}

export function createBone(name = 'bone', parentId = null) {
  return {
    // ...existing fields unchanged...
    parentGroupId: null,        // NEW
  };
}

// MODIFIED — project gains a groups[] array
export function createProject() {
  return {
    version: '1.1',             // bumped from '1.0'
    atlas: { filename: '', width: 0, height: 0 },
    regions: [],
    bones: [],
    groups: [],                 // NEW
    skin: { regionBindings: {} },
    animations: [],
  };
}
```

Migration: a v1.0 project loads with all regions/bones at `parentGroupId = null` and an empty
`groups[]`. Indistinguishable from current behaviour.

### 4.2 UI affordance

- **Replace the current three lists** (Parts / Bones / Animations) with **one unified tree** in
  the left panel (`#left-panel`, `index.html:155`). Animations stay as a separate flat list at the
  bottom of the same panel — they don't belong in the spatial hierarchy.
- Tree items are: groups (folder icon, expand chevron, optional colour stripe), regions (region
  thumbnail at 24×24 px), bones (bone icon).
- Selection highlights the parent group's stripe in a darker shade so the user always knows what
  group is active.
- iPad: a swipe-up bottom sheet variant (see §7) replaces the side tree.

### 4.3 Create / assign user gestures

| Gesture | What it does |
|---|---|
| Long-press on any item → "Group with…" | Opens a picker; picks N items (or "Selected items"); creates a group, moves them in. |
| Drag item onto a group row | Re-parents the item into that group. Same gesture as Live2D / Rive. |
| Drag item onto a non-group item, hold 600 ms | Auto-creates a new group containing both and drops them in (the "make a folder" gesture from iOS Files). |
| Long-press on a group → "Attach to bone…" | Sets `group.parentBoneId`. Bone picker uses a tap-on-canvas mode. |
| Long-press on a group → "Ungroup" | Promotes children up one level; deletes the empty group. |
| Pinch / two-finger-rotate when group selected | Edits `group.localTransform.scaleX/Y` and `rotation` directly on canvas. |
| Drag group bbox handle on canvas | Edits `group.localTransform.x/y`. Visual: the same dashed bbox as `LayoutMode.js:329-393` but in a different colour (purple) to distinguish it from a region selection. |

These map cleanly onto the touch model from `03-redesign-proposal.md §3`.

---

## 5. Schema sketch — example project file

A character with face / left eye / right eye groups, both eyes attached to the head bone via the
face group:

```json
{
  "version": "1.1",
  "atlas": { "filename": "kitten.png", "width": 1024, "height": 1024 },
  "regions": [
    { "id": "rgn_pupilL", "name": "pupil_l", "parentGroupId": "grp_eyeL", "parentBoneId": null,
      "polygon": [], "mesh": { "vertices": [], "indices": [] }, "drawOrder": 30 },
    { "id": "rgn_irisL",  "name": "iris_l",  "parentGroupId": "grp_eyeL", "parentBoneId": null,
      "drawOrder": 29 },
    { "id": "rgn_lidL",   "name": "lid_l",   "parentGroupId": "grp_eyeL", "parentBoneId": null,
      "drawOrder": 31 },
    { "id": "rgn_pupilR", "name": "pupil_r", "parentGroupId": "grp_eyeR", "drawOrder": 30 },
    { "id": "rgn_irisR",  "name": "iris_r",  "parentGroupId": "grp_eyeR", "drawOrder": 29 },
    { "id": "rgn_lidR",   "name": "lid_r",   "parentGroupId": "grp_eyeR", "drawOrder": 31 },
    { "id": "rgn_mouth",  "name": "mouth",   "parentGroupId": "grp_face", "drawOrder": 20 },
    { "id": "rgn_nose",   "name": "nose",    "parentGroupId": "grp_face", "drawOrder": 21 },
    { "id": "rgn_hair",   "name": "hair",    "parentGroupId": null,       "drawOrder": 50 }
  ],
  "bones": [
    { "id": "bone_hips",  "name": "hips",  "parentId": null,        "parentGroupId": null },
    { "id": "bone_torso", "name": "torso", "parentId": "bone_hips", "parentGroupId": null },
    { "id": "bone_head",  "name": "head",  "parentId": "bone_torso","parentGroupId": null }
  ],
  "groups": [
    { "id": "grp_face",
      "name": "face",
      "parentGroupId": null,
      "parentBoneId": "bone_head",
      "localTransform": { "x": 0, "y": 0, "rotation": 0, "scaleX": 1, "scaleY": 1 },
      "childOrder": [
        { "kind": "group",  "id": "grp_eyeL" },
        { "kind": "group",  "id": "grp_eyeR" },
        { "kind": "region", "id": "rgn_nose"  },
        { "kind": "region", "id": "rgn_mouth" }
      ],
      "hidden": false, "locked": false, "color": "#7fb3d5"
    },
    { "id": "grp_eyeL",
      "name": "eye_left",
      "parentGroupId": "grp_face",
      "parentBoneId": null,
      "localTransform": { "x": -42, "y": 18, "rotation": 0, "scaleX": 1, "scaleY": 1 },
      "childOrder": [
        { "kind": "region", "id": "rgn_lidL"   },
        { "kind": "region", "id": "rgn_irisL"  },
        { "kind": "region", "id": "rgn_pupilL" }
      ],
      "color": "#f5b7b1"
    },
    { "id": "grp_eyeR",
      "name": "eye_right",
      "parentGroupId": "grp_face",
      "parentBoneId": null,
      "localTransform": { "x":  42, "y": 18, "rotation": 0, "scaleX": -1, "scaleY": 1 },
      "childOrder": [
        { "kind": "region", "id": "rgn_lidR"   },
        { "kind": "region", "id": "rgn_irisR"  },
        { "kind": "region", "id": "rgn_pupilR" }
      ],
      "color": "#f5b7b1"
    }
  ],
  "skin":       { "regionBindings": { } },
  "animations": [ ]
}
```

Observations:
- `grp_eyeR` reuses `grp_eyeL`'s structure (mirrored with `scaleX: -1`) — a future "duplicate as
  mirror" gesture is a one-line operation on a group.
- The `face` group's `parentBoneId = "bone_head"` is the entire mechanism for "face follows head."
- `childOrder` is the explicit local draw order inside the group — sibling groups/regions still
  use the global `drawOrder` for cross-group resolution. (Alternative: collapse to global
  drawOrder only; depends on how complex the user expects "an eye behind a strand of hair" to be.
  See §8 gotchas.)

---

## 6. Group-aware operations

Each existing operation has to answer: *does it act on the group, on each member, or both?*

| Operation | When applied to a Group | When applied to a member of a group |
|---|---|---|
| **Select** | Selects the group node (no member individually selected). Cmd/double-tap drills in. | Selects that member; the containing group is highlighted (stripe) but not selected. |
| **Translate (drag)** | Updates `group.localTransform.x/y`. Children visually translate together. No member's own transform changes. | Updates member's own `compositeTransform.dx/dy` (region) or `localTransform.x/y` (bone). Group transform untouched. |
| **Rotate** | Updates `group.localTransform.rotation`. Rotation is around the group's own pivot (default = bbox centre of children at creation time; editable). | Member only; group is not affected. |
| **Scale** | Updates `group.localTransform.scaleX/Y`. Children visually scale; their own scale untouched. | Member only. |
| **Draw order** | Group has no draw order itself; it inherits its position in `childOrder` of its parent. | Member's `drawOrder` controls cross-group order; `childOrder` controls within-group order. (Or pick one — see §8.) |
| **Bone binding (`region.parentBoneId`)** | N/A — groups bind via `group.parentBoneId` instead. | Unchanged from today. A region in a group can still be skin-weighted to any bone, including bones in a different group. |
| **Skin weight (`skin.regionBindings`)** | N/A — groups don't deform vertices. | Unchanged from today. |
| **Breathing recipe** | Picks a torso group if available, else a torso bone (current logic, `Presets.js:240+`). | Unchanged. |
| **Copy / paste** | Copies the whole group including all members & their relative transforms; pastes as a new group with new IDs (deep clone). | Copies just that member. |
| **Mirror duplicate (new)** | Deep-clone group, flip `localTransform.scaleX` and offset .x. Common gesture for "make the other eye." | n/a |
| **Hide** | Sets `group.hidden = true`. All children visually hidden; their own `hidden` flag is unchanged. | Member only. |
| **Lock** | Sets `group.locked = true`. All children unselectable on canvas; tree-row still works. | Member only. |
| **Delete** | Default: move children up one level (ungroup-and-delete-shell). Modifier: long-press → "Delete with contents." | Member only. |
| **Export** | Serialised as a group object; same `childOrder` preserved. | Unchanged. |
| **Animation tracks** | A track can target a group's `localTransform` properties (translate / rotate / scale). | A track can target a bone's `localTransform`. Mix freely. |

### 6.1 Transform composition

The world transform of a vertex is now:

```
world(vtx) = world(region) * localUV(vtx)

world(region) = group_chain(region.parentGroupId)
              * (region.parentBoneId ? world(parentBone) : identity)
              * region.compositeTransform

group_chain(g) =
   if g == null:      identity
   else:              group_chain(g.parentGroupId)
                    * (g.parentBoneId ? world(parentBone) : identity)
                    * g.localTransform
```

In the example schema, the left-pupil's world transform unfolds as:

```
world(pupil_l)
 = group_chain(grp_eyeL) * region.transform
 = group_chain(grp_face)  * eyeL.localTransform        * region.transform
 = ( identity * head.world * face.localTransform )
   * eyeL.localTransform * region.transform
```

i.e. *the face follows the head bone; the eye sits inside the face at a local offset; the pupil
sits inside the eye.* Exactly the user's mental model.

### 6.2 Animation targeting

A track today is `{boneId, property, keyframes[]}` (`schema.js:46`). With groups, extend to:

```javascript
{ targetKind: 'bone' | 'group', targetId, property, keyframes: [...] }
```

- Existing tracks have implicit `targetKind: 'bone'` (migration).
- A track on a group's `rotation` is identical in shape to a track on a bone's `rotation`.
- Recipes (Breathing Idle, Wave, Blink) can target groups when present — e.g. Blink becomes "set
  `grp_eyeL.localTransform.scaleY` 1 → 0.05 → 1 over 0.18 s on both eye groups."

---

## 7. UI mockup

### 7.1 Desktop — left panel becomes a unified tree

```
┌─ Hierarchy ─────────────────────┐
│ ▼ 📁 character           ▣ 🔒  │  ← root (always there, can rename)
│ │  ▼ 🦴 hips                    │
│ │  │   ▼ 🦴 torso               │
│ │  │     ▼ 🦴 head              │
│ │  │       └ ↪ attached groups: │
│ │  │           ▼ 📁 face ▣ 🔒  │  ← purple stripe down left edge
│ │  │           │   ▼ 📁 eye_l ▣│  ← pink stripe (different colour)
│ │  │           │   │   ◇ lid_l │  ← region row, 24×24 thumb
│ │  │           │   │   ◇ iris_l│
│ │  │           │   │   ◇ pupil_l
│ │  │           │   ▼ 📁 eye_r ▣│
│ │  │           │   │   ◇ lid_r │
│ │  │           │   │   ◇ iris_r│
│ │  │           │   │   ◇ pupil_r
│ │  │           │   ◇ nose      │
│ │  │           │   ◇ mouth     │
│ │  ◇ hair (no group)           │
│                                 │
│ ⨁ New group                    │  ← persistent affordance
└─────────────────────────────────┘
```

Visual conventions:
- **Folder icon `📁`** for groups, **bone icon `🦴`** for bones, **diamond `◇`** for regions.
- **Coloured 3 px vertical stripe** down the left of every group block (and indented children).
  Colour is the `group.color` field; same group always lights up everywhere on the canvas with
  this stripe.
- **Expand / collapse chevron** at the left of each group; persisted in the project so reload
  keeps your tree state.
- **Eye `▣` + lock `🔒`** buttons appear on hover at the right of each row.
- **`↪ attached groups`** is a synthetic sub-list shown under a bone when one or more groups have
  `parentBoneId` set to that bone. It's just a UI affordance — the data lives on the group, not
  the bone. (This mirrors the Live2D pattern of "this object is here because of this relationship.")
- **Drag** any row onto another row → re-parent. Onto a group row → into that group at the bottom.
  Onto a non-group row, holding 600 ms → auto-create a group containing both.

### 7.2 iPad — bottom sheet variant

The bottom sheet at mid-detent (`03-redesign-proposal.md §4`) hosts the same tree, but as a
horizontally-paged list to keep depth navigable on a small surface:

```
┌─────────────────────────────────────────────────────────────────────┐
│  ━━━ (drag handle)                                                  │
│                                                                     │
│  ◀ face                                                       ⨁    │  ← back to parent group; New group button
│  ┌──────┐  ┌──────┐  ┌──────┐  ┌──────┐  ┌──────┐                  │
│  │ 📁eye│  │ 📁eye│  │ ◇nose│  │ ◇mouth│  │      │                  │
│  │  _l  │  │  _r  │  │      │  │       │  │  +   │                  │
│  └──────┘  └──────┘  └──────┘  └──────┘  └──────┘                  │
│   ▲ tap to drill in       ↑drag onto another → group                │
│                                                                     │
│  ━━━━━ (selected: face) ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━  │
│   ⤿ attached to: head     [change]    [unattach]                  │
│   x: 0   y: 0    rot 0°    scale 1.00                              │
└─────────────────────────────────────────────────────────────────────┘
```

Conventions:
- **Horizontal scroll** of children of the *currently-selected group*. Tap a group tile → that
  group becomes the current parent (push transition).
- **Top-left back chevron** pops up a level, same gesture model as iOS Files.
- **Long-press a tile** → quick actions (rename, mirror, ungroup, delete).
- **The bottom strip** of the sheet shows the inspector for the currently-selected group, mirroring
  the desktop inspector.
- **`◇` thumbnails are live previews** rendered from the region mesh (already produced by
  `RegionPreview.js`). For a group, the thumbnail is the composited bbox of all children.

---

## 8. Edge cases & gotchas

| Issue | Resolution |
|---|---|
| **Cycle (group inside itself or its ancestor)** | Reject the re-parent operation; toast "Can't put a group inside itself." Cheap check: walk up `parentGroupId` from the target and bail if you see the source. |
| **Orphaned regions on group delete** | Default delete = "ungroup + remove shell": children get re-parented to the deleted group's parent (with `parentGroupId` updated). Their `localTransform` is multiplied by the deleted group's `localTransform` before write-back so they don't visually jump. A modifier ("Delete with contents") removes children too. |
| **Group transform vs bone transform — do they multiply?** | Yes, see §6.1. Order is: bone-world × group-local × child. The group's transform is *additional* on top of any bone the group is attached to. If both are animated, both apply. |
| **A region's `parentBoneId` is in a different group than its `parentGroupId`** | Allowed — the deformation graph and the containment graph are orthogonal. The world calc still works because `parentBoneId` is looked up globally, not within the group. This is necessary for e.g. a single skin-weighted region that spans the face/body boundary. |
| **A bone has `parentGroupId` set but its parent bone is in a different group** | Allowed — bone parenting is independent of group containment. Group is purely an organisational + transform-offset overlay. |
| **A group has `parentBoneId` but the bone is later deleted** | Set `group.parentBoneId = null` on bone delete (the same fixup `RegionList.js` does for regions when their parent bone is deleted today — `src/state/ProjectState.js` likely has the patch point). Group keeps working, just no longer follows a bone. |
| **Animation track on a group whose transform conflicts with track on parent group** | They compose. The tracks are independent; both run; both contribute to `localTransform`. (Same model as today's bone tracks where head rotation and torso rotation can both animate.) |
| **Draw order: global `drawOrder` vs in-group `childOrder`** | Two viable models:<br>**(A)** Local `childOrder` inside each group; cross-group sorts by parent's position in its own group. Like Photoshop / Files. Best for casual users.<br>**(B)** Global `drawOrder` wins everywhere; `childOrder` is ignored. Simplest. Backward-compatible with today.<br>**Recommendation: start with B**, defer A unless users complain. Today's `drawOrder` field already exists on regions (`schema.js:8`) and is sufficient for a single eye-in-face case if the user sets the integers correctly. |
| **Mirroring a group with `scaleX: -1`** | Two consequences:<br>(1) Child regions visually mirror correctly because the negative scale propagates through the world transform.<br>(2) Animation tracks on children that key `rotation` will appear inverted in the mirrored side — that's actually usually what you want (left-arm wave becomes right-arm wave). If not, the user can flip via "Mirror animation" recipe.<br>(3) Texture sampling: regions still sample atlas-space UVs unaffected. |
| **Performance — does the extra matrix multiply hurt?** | Per-vertex cost adds one mat3 multiply per group depth. Typical character: depth ≤ 4. Practically negligible vs the per-vertex skin LBS already computed in `ComposeRenderer`. Memo `world(group)` per-frame; invalidate on transform change. |
| **Group bbox / hit-test on canvas** | Bbox = union of children's world-bbox. Hit test: only when the group is selected (its own dashed outline + handles appear); otherwise hit-test falls through to children. Avoids the "I can't click my pupil because the eye group is on top" trap. |
| **Empty group** | Allowed (a placeholder). Inspector shows a "+ Add part" affordance. |
| **Renaming clashes** | Names are user-facing only; IDs are canonical (`newId('grp')`). Two `eye_l` groups in different parents are fine. |
| **Undo / redo of group operations** | Group create / re-parent / ungroup are first-class undo actions on the undo stack from `PLAN.md` Phase 1. Each is a single coalesced action; tree never gets stuck in a partially-grouped state. |

---

## 9. Citations

Grouped by tool. All fetched / searched for this document.

### Live2D Cubism

- [Parent-Child Hierarchy Structure (Editor Manual)](https://docs.live2d.com/en/cubism-editor-manual/system-of-parent-child-relation/)
- [Combination of Parent-Child Hierarchy (Editor Manual)](https://docs.live2d.com/en/cubism-editor-manual/combintion-of-parent-child-relation/)
- [Setting Up Parent-Child Hierarchies](https://docs.live2d.com/en/cubism-editor-manual/setting-of-parent-child-relation/)
- [Deformer palette](https://docs.live2d.com/en/cubism-editor-manual/deformerpalatte/)
- [Parts palette](https://docs.live2d.com/en/cubism-editor-manual/partspalatte/)
- [About Deformers](https://docs.live2d.com/en/cubism-editor-manual/deformer/)
- [Auto Generation of Deformer](https://docs.live2d.com/en/cubism-editor-manual/auto-generation-of-deformer/)
- [Inspector palette](https://docs.live2d.com/en/cubism-editor-manual/inspector-palette/)
- [Eye Blinking Setting](https://docs.live2d.com/en/cubism-editor-manual/eye-blink-settings/)
- [Parameter palette](https://docs.live2d.com/en/cubism-editor-manual/palametorpalatte/)
- [CDI3 JSON specification (GitHub)](https://github.com/Live2D/CubismSpecs/blob/master/FileFormats/cdi3.json.md)
- [About supplementary view files](https://docs.live2d.com/en/cubism-sdk-manual/cdi3json/)

### Spine (Esoteric Software)

- [Tree view](http://esotericsoftware.com/spine-tree)
- [Slots](http://esotericsoftware.com/spine-slots)
- [Skins](https://en.esotericsoftware.com/spine-skins)
- [Transform constraints](http://esotericsoftware.com/spine-transform-constraints)
- [Skin constraints for different proportions (blog)](https://esotericsoftware.com/blog/Skin-constraints-for-different-proportions)
- [Mesh attachments — Linked meshes](https://esotericsoftware.com/spine-meshes)
- [Mix and Match example](https://esotericsoftware.com/spine-examples-mix-and-match)
- [Need help understanding slots/attachments/skins (Forum)](https://en.esotericsoftware.com/forum/d/914-need-help-understanding-slotsattachmentsskins)
- [Spine Breakdowns — 3 Skins Shark (NotSlot tutorial)](https://notslot.com/tutorials/2020/01/spine-animation-breakdown-shark)

### DragonBones

- [Slot — basic concept](https://docs.egret.com/dragonbones/en/docs/dbPro/basicConcept/slot)
- [dragonBones.Slot API](https://docs.egret.com/dragonbones/en/docs/api/dragonBones.Slot)
- [dragonBones.Armature API](https://docs.egret.com/dragonbones/en/docs/api/dragonBones.Armature)
- [DragonBones ArmatureDisplay Component (Cocos Creator)](https://docs.cocos.com/creator/3.8/manual/en/editor/components/dragonbones.html)
- [Slot source — DragonBonesJS (GitHub)](https://github.com/DragonBones/DragonBonesJS/blob/master/DragonBones/src/dragonBones/armature/Slot.ts)

### Adobe Character Animator

- [Puppet panel](https://helpx.adobe.com/adobe-character-animator/using/puppet-panel.html)
- [Layers in Character Animator](https://helpx.adobe.com/adobe-character-animator/using/puppet-layers.html)
- [Tags and behaviors](https://helpx.adobe.com/adobe-character-animator/using/behaviors-and-tags.html)
- [Mesh, attachments, and handles](https://helpx.adobe.com/adobe-character-animator/using/attachment-and-handles.html)
- [Triggering and controlling puppets](https://helpx.adobe.com/adobe-character-animator/using/triggering-and-controlling-puppets.html)
- [Behaviors in Character Animator](https://helpx.adobe.com/id_en/adobe-character-animator/using/behaviors.html)
- [How to Make and Animate Expressive Eyes in Adobe Puppets (community)](https://www.animationguides.com/eye-rigging-adobe-character-animator/)
- [Character Animator Tutorials Part 3: Basic Puppet in Photoshop (GraphicMama)](https://graphicmama.com/blog/character-animator-photoshop/)

### Rive

- [Hierarchy](https://rive.app/docs/editor/interface-overview/hierarchy)
- [Solos](https://rive.app/docs/editor/manipulating-shapes/solos)
- [Components (Nested Artboards)](https://rive.app/docs/editor/fundamentals/nested-artboards)
- [Nested Artboards (Help Center mirror)](https://help.rive.app/editor/fundamentals/nested-artboards)
- [Listeners](https://rive.app/community/doc/listeners/doceaiA9rRW1)
- [Rive Changelog](https://rive.app/changelog)

### Toon Boom Harmony

- [Selecting Parent and Children (Harmony 22 Premium)](https://docs.toonboom.com/help/harmony-22/premium/cut-out-animation/select-parent-child.html)
- [Adding Pegs (Harmony 20 Premium)](https://docs.toonboom.com/help/harmony-20/premium/rigging/add-peg.html)
- [Creating Hierarchies (Harmony 17 Premium)](https://docs.toonboom.com/help/harmony-17/premium/rigging/create-hierarchy.html)
- [About Peg Hierarchy Rigs](https://docs.toonboom.com/help/harmony-20/premium/rigging/about-peg-hierarchy-rig.html)
- [How to Rig a Cut-out Character (Harmony 22)](https://docs.toonboom.com/help/harmony-22/advanced/getting-started/character-building.html)

### Adobe Animate

- [Nested movie clips and parent-child hierarchy](https://helpx.adobe.com/animate/using/multiple-timelines.html)
- [Create and duplicate symbols in Animate](https://helpx.adobe.com/animate/using/symbols.html)
- [Stacking and arranging objects in Animate](https://helpx.adobe.com/animate/using/arranging-objects.html)
- [Elements in Animate](https://helpx.adobe.com/animate/using/elements.html)
- [Create timeline layers with Animate](https://helpx.adobe.com/in/animate/using/timeline-layers.html)

### Photoshop layer groups

- [Group and ungroup layers in Photoshop](https://helpx.adobe.com/photoshop/desktop/create-manage-layers/transform-manipulate-layers/group-and-ungroup-layers.html)
- [Organize layers with layer groups](https://helpx.adobe.com/photoshop/desktop/create-manage-layers/get-started-layers/organize-layers-with-layer-groups.html)
- [Create and manage layers and groups](https://helpx.adobe.com/photoshop/using/create-layers-groups.html)
- [Manage layers and groups](https://helpx.adobe.com/photoshop/using/layers.html)

### Unity 2D Animation (for context)

- [Introduction to Sprite Swap](https://docs.unity3d.com/Packages/com.unity.2d.animation@10.1/manual/SpriteSwapIntro.html)
- [Sprite Swap examples](https://docs.unity3d.com/Packages/com.unity.2d.animation@7.0/manual/ex-sprite-swap.html)
- [Swapping individual Sprites](https://docs.unity3d.com/Packages/com.unity.2d.animation@9.0/manual/CharacterParts.html)
- [Unity 2D Animation, Part 2 — Skin Swapping (NotSlot tutorial)](https://notslot.com/tutorials/2020/12/unity-2d-animation-part-2)

---

*End of document.* Next step (out of scope here): when the implementation phase begins, this doc
maps directly to a `src/data/schema.js` patch + a `src/state/GroupState.js` module + a
`src/ui/HierarchyTree.js` replacing `RegionList.js` + `BoneTree.js`.
