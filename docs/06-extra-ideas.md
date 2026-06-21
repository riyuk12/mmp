# MMP — Extra Ideas (Beyond the Four Existing Docs)

> Step 6 of the planning series. Companion to `01-current-state.md`, `02-pain-points.md`,
> `03-redesign-proposal.md`, and `PLAN.md`. Brainstorm of quality-of-life features and
> workflow simplifications that are **not** already in those four documents.
>
> Explicitly out of scope here (handled elsewhere):
> - Grouping / hierarchy ("rig an eye, mark as group, assign to face") — separate agent.
> - Pinch zoom, two-finger pan, Pointer Events — covered in `03-redesign-proposal.md` §3.
> - Magic Animate, recipes row, bottom sheet, mode merge — covered in `03` §2, §4, §8.
> - Undo stack, coach marks, side rail, REC button — covered in `03` §5, §6, `PLAN.md` §1.
>
> Every idea below is opinionated. No "maybe" entries.

---

## Table of contents

1. [Smart selection](#1-smart-selection)
2. [Mirror & symmetry](#2-mirror--symmetry)
3. [Pose library](#3-pose-library)
4. [Onion skinning](#4-onion-skinning)
5. [Smart guides & snapping](#5-smart-guides--snapping)
6. [Templates / starter characters](#6-templates--starter-characters)
7. [Asset / sticker library](#7-asset--sticker-library)
8. [Audio & lipsync](#8-audio--lipsync)
9. [Physics / wobble / spring](#9-physics--wobble--spring)
10. [Effects layer](#10-effects-layer)
11. [Camera / shot system](#11-camera--shot-system)
12. [Layer effects](#12-layer-effects)
13. [Export formats](#13-export-formats)
14. [Sharing](#14-sharing)
15. [Project management](#15-project-management)
16. [Cloud sync](#16-cloud-sync)
17. [Tutorial gamification](#17-tutorial-gamification)
18. [Help & docs](#18-help--docs)
19. [Accessibility](#19-accessibility)
20. [Performance](#20-performance)
21. [Diagnostics & telemetry](#21-diagnostics--telemetry)
22. [Inspector intelligence](#22-inspector-intelligence)
23. [Bone rename / batch rename](#23-bone-rename--batch-rename)
24. [Lock & visibility](#24-lock--visibility)
25. [Numeric input redesign](#25-numeric-input-redesign)
26. [Color coding / labels](#26-color-coding--labels)
27. [Quick-action overlay](#27-quick-action-overlay)
28. [Auto-save & versioning](#28-auto-save--versioning)
29. [Multi-character scenes](#29-multi-character-scenes)
30. [Sprite sheet input](#30-sprite-sheet-input)
31. [Prioritization table](#prioritization-table-all-ideas-sorted-by-leverage)

---

## 1. Smart selection

The current selection model (per `LayoutMode._selectedId`, `SelectionState.regionId`,
`SelectionState.boneId`) holds at most one region, one bone, and an inert `vertexIds` Set
that nothing in the codebase actually iterates. Power-user selection is impossible today.

### 1.1 Marquee / lasso multi-select

A dragged rectangle (two-finger pinch-out into a stretch on iPad, or shift-drag on desktop)
selects every region or bone whose AABB intersects the rect. The same gesture with one
finger held inside an existing selection adds; outside, replaces.

```
   ┌ ─ ─ ─ ─ ─ ─ ─ ─ ┐
   │   ╭───╮  ╭───╮   │      ← dashed marquee box;
   │   │ A │  │ B │   │        A and B end up selected,
   │   ╰───╯  ╰───╯   │        C is grazed but not (intersects vs.
   │             ╭─╮  │        contains — toggleable in settings)
   │             │C│  │
   └ ─ ─ ─ ─ ─ ─ ╰─╯─ ┘
```

- **User-visible behavior:** every selected region renders with the chain-color halo
  proposed in `03 §7.2`. The bottom-sheet collapsed-line summarises "3 parts selected —
  head, hair, body". Inspector switches to a *multi-edit* card that shows only fields
  common to all selected items (Rot, ScaleX, ScaleY for regions; bulk-edit applies a
  delta, not an absolute).
- **Data/state change:** `SelectionState.regionId` → `SelectionState.regionIds: Set<string>`;
  same for `boneIds`. Add a `SelectionState.primaryRegionId` for the "anchor" of the
  selection that future actions key off (e.g., the part whose properties are shown in the
  Inspector default).
- **Files:** `src/state/SelectionState.js` (whole rewrite, breaking change but small),
  `src/ui/Inspector.js`, `src/ui/RegionList.js`, `src/ui/BoneTree.js`, every mode's
  `drawOverlay` so the halo iterates the Set, `src/modes/LayoutMode.js` (`_selectedId`
  becomes `_selectedIds`), `src/main.js` chip-visibility checks.
- **Complexity:** **M**. Touches almost every UI file but each touch is mechanical.

### 1.2 Lasso (freehand select)

Long-press an empty area in Parts mode → lasso tool. Drag a closed loop. Any region whose
centroid (or, with a setting, full bbox) lies inside the closed lasso is selected.

- **Visual feedback:** dashed pink polyline tracks the finger; on lift, the polyline
  auto-closes (straight segment from last to first point), points inside are
  selected with the standard halo, polyline fades in 200 ms.
- **Data/state change:** none beyond `selectedIds`. Implementation reuses
  `Vec2.pointInPolygon` (already in `src/math/Vec2.js`).
- **Files:** new `src/input/LassoSelectTool.js`, wired into `PartsMode` (the merged mode
  from `03 §2`) via long-press dispatch.
- **Complexity:** **S**.

### 1.3 Tap-and-hold to multi-select

On a tap on a part, after 250 ms still pressed (and < 8 px movement), toggle into
multi-select mode: subsequent taps on parts add/remove from the set, with the active set
visualized by haloes. A floating "Done" chip top-right exits multi-select.

```
    user holds region A 250 ms
              ↓
       multi-select ON
              ↓
       tap B → B added
              ↓
       tap A → A removed
              ↓
       tap "Done" → exit
```

- **Data/state change:** transient mode flag in `PartsMode`. Persisted only as the
  `SelectionState.regionIds` Set.
- **Files:** `src/modes/LayoutMode.js` (or its successor `PartsMode.js`),
  `src/state/SelectionState.js`.
- **Complexity:** **S**.

### 1.4 "Select all parts touching this bone"

Right-click (or long-press) a bone → context menu has *Select bound parts*. Iterates
`ProjectState.project.skin.regionBindings` and adds every region whose vertex bindings
include this bone to `selectedRegionIds`.

- **User-visible behavior:** instant haloing of every region influenced by the bone; the
  bottom sheet collapses to "torso → 4 parts (body, left_arm, right_arm, hair)".
- **Data/state change:** none new; reads `skin.regionBindings`.
- **Files:** `src/ui/BoneTree.js` (context menu), `src/state/SelectionState.js`.
- **Complexity:** **S**.

### 1.5 "Select all vertices with weight > X to this bone"

In the future Advanced inspector pane: a slider `Weight ≥ [────●──] 0.3` filters the
vertex-edit view to highlight only vertices whose weight to the current bone meets the
threshold. Useful for debugging auto-bind results and (when paint is exposed via Advanced)
for surgical re-weighting.

- **User-visible behavior:** in the vertex-edit overlay, qualifying vertices draw at 2×
  size in the bone's chain color; non-qualifying are dimmed to 30 % alpha. Selection set
  becomes draggable as a group (e.g., to translate them in atlas-space, which is what
  `_vertexMouseMove` already supports per-vertex).
- **Data/state change:** `SelectionState.vertexIds` Set (already exists, currently
  unused). New `Inspector` slider state.
- **Files:** `src/ui/Inspector.js`, `src/modes/LayoutMode.js`
  (`_drawVertexHandles`), `src/state/SelectionState.js`.
- **Complexity:** **M**.

---

## 2. Mirror & symmetry

The existing codebase has no concept of mirroring. `Presets.applyAutoRig` builds a single
spine — there's no `left_arm`/`right_arm` pairing logic, no name conventions, nothing.

### 2.1 "Mirror once" command

A button in the bottom sheet's per-part context: **Mirror to opposite side**. For a
selected part, compute the global X centerline (median of all regions' centroid X), then
either:
- **Duplicate-and-mirror:** clone the region, mirror its CVPs around centerline, flip
  `scaleX`, rename `arm_left` → `arm_right`.
- **In-place flip:** just negate `compositeTransform.scaleX`.

The user picks via a small modal: *Mirror & duplicate / Just flip*. For bones,
"Mirror to opposite side" duplicates the bone subtree, mirrors origins/tips, retargets
parent IDs.

```
         centerline
              │
       ╭──────│──────╮
       │  ◀── │ ──▶  │     left becomes right around the
       │      │      │     median-X axis; orientation flips,
       │  ╲   │   ╱  │     transforms negate scaleX.
       ╰──────│──────╯
              │
```

- **User-visible behavior:** new region appears with a 250 ms slide-in from the original's
  position to its mirrored position. Toast: "Mirrored head → head_mirror". The
  duplicate respects `drawOrder`: stacked just above the source.
- **Data/state change:** `createRegion` reused, new CVPs computed via x' = 2*Cx - x for
  every entry. Skin bindings re-pointed to mirror-named bones if they exist (`_left` ↔
  `_right` heuristic — see §23 for the naming scheme this depends on).
- **Files:** new `src/core/Mirror.js`, `src/ui/Inspector.js`, `src/main.js` (chip),
  `src/core/Presets.js` (helper reuse).
- **Complexity:** **M**.

### 2.2 "Symmetry: ON" mode while posing

A toggle in the bottom sheet's Settings or as a top-right chip. While ON:
1. Identify pairs of mirrored regions via name suffix (`_l`/`_r`, `_left`/`_right`) or via
   nearest-mirror centroid match if names don't pair.
2. Any drag/rotate/scale on a paired region also applies the mirror operation to its
   sibling, in real time.
3. Bone rotations propagate too: dragging `arm_left` to 30° also drags `arm_right` to -30°
   (mirror around the parent bone's local +Y axis).

```
              │ centerline                  Symmetry ON:
       ┌──────│──────┐
       │  ╲   │   ╱  │   ← user pulls left arm down 20°
       │      │      │     right arm auto-pulls 20° too
       │      │      │     (mirrored sign).
       └──────│──────┘
              │
```

- **User-visible behavior:** mirrored counterpart shows a subtle pink "ghost halo" while
  the source is being dragged, signaling the linkage. Toggle pill in the bottom sheet
  shows `⤢ Symmetry`.
- **Data/state change:** a per-region/per-bone `mirrorPartnerId: string|null` field —
  computed lazily on first symmetry-mode entry. New `ProjectState._symmetryMap`. No
  persistence change (the map is derived from names + centroids).
- **Files:** new `src/state/SymmetryState.js`, `src/modes/LayoutMode.js`
  (`onMouseMove` calls a `mirrorDelta()` helper), `src/modes/AnimateMode.js`
  (`onMouseMove` likewise), `src/data/schema.js` adds `mirrorPartnerId` to region & bone.
- **Complexity:** **M**.

### 2.3 Mirror-aware autorig

A natural extension of `applyAutoRig`: detect symmetry in the input character (compare
opacity / outline of left half vs. right half), and if symmetric, generate `arm_left`,
`arm_right`, `leg_left`, `leg_right` bone pairs with naming + `mirrorPartnerId` set. The
existing `applyAutoRig` only generates 4 spine bones — leaving every iPad-rigged character
armless. This *finally* makes auto-rig produce limbs.

- **User-visible behavior:** the 4-bone hipsel/torso/neck/head becomes
  hips/torso/neck/head/arm_left/arm_right/leg_left/leg_right. Symmetry is auto-ON for the
  paired bones.
- **Data/state change:** `Presets.applyAutoRig` returns `{ ok, bonesCreated: 8 }` instead
  of 4.
- **Files:** `src/core/Presets.js` (`applyAutoRig` extension), uses image analysis on
  `ProjectState.atlasBitmap`.
- **Complexity:** **M**.

---

## 3. Pose library

Today, the only way to revisit a pose is to scrub the timeline. There's no "save this
silhouette as a template". On iPad, this is the difference between "I made a wave once"
and "I can apply *my* wave to any character".

### 3.1 Named poses

A pose is a snapshot of every bone's `localTransform` at the time of capture. Saved to
`project.poseLibrary: Array<{id, name, thumbnail, bones: {[boneId]: TRS}}>`. Each pose has
a name and a thumbnail (rendered once at capture by snapshotting the compose canvas).

```
   Pose library:
   ┌────────┐ ┌────────┐ ┌────────┐ ┌────────┐
   │ 😊 idle │ │ 😀 wave │ │ 🏃 run  │ │ ➕ Save │
   │  ╭──╮  │ │  ╭──╮  │ │  ╭──╮  │ │ current │
   │  │  │  │ │  │ \\ │ │ │ /  │ │ │  pose   │
   │  ╰──╯  │ │  ╰──╯  │ │  ╰──╯  │ │         │
   └────────┘ └────────┘ └────────┘ └────────┘
       tap to apply (250 ms cross-fade)
```

- **User-visible behavior:** a "Poses" tab in the bottom sheet's expanded state. Tap a
  pose → bones tween toward that pose over 250 ms with sineInOut. Long-press →
  *Rename / Delete / Apply at playhead / Set as rest pose*. "Apply at playhead" inserts a
  keyframe per bone/property at the current time using the snapshot values.
- **Data/state change:** `project.poseLibrary` added; serialization picks it up
  automatically. Bone TRS snapshot is exactly `node.localTransform` per bone. Thumbnail
  stored as a 96×96 base64 webp data URL.
- **Files:** `src/data/schema.js` (add `poseLibrary: []` to `createProject()`),
  new `src/core/PoseLibrary.js`, new `src/ui/PoseGrid.js`, `src/ui/Inspector.js` (the
  "Save current pose" button).
- **Complexity:** **M**.

### 3.2 Pose interpolation

Between two named poses, an *Animate from pose A to pose B over N seconds* command
generates a complete animation by inserting two keyframes per bone/property: A's values at
t=0, B's values at t=N. Same easing on every keyframe (default `easeInOut`).

- **User-visible behavior:** in the Poses tab, long-press a pose → *Animate from here*.
  Then the user taps a second pose → a new animation is created and played.
- **Data/state change:** uses existing `AnimHelper.getOrCreateTrack` + `setKeyframe`.
- **Files:** `src/core/PoseLibrary.js`.
- **Complexity:** **S** (given §3.1 is in place).

### 3.3 Built-in pose pack

Ship 8 starter poses with the app (saved as JSON in `public/poses.json`): *idle,
wave, jump, sit, crouch, surprised, sad, victory*. They're skeleton-agnostic — they store
*bone names* (not IDs), so they apply to any character whose auto-rig has matching names.

- **Files:** new `public/poses.json`, `src/core/PoseLibrary.js` loader on first run.
- **Complexity:** **S**.

---

## 4. Onion skinning

Critical missing feature for any keyframe authoring. In traditional animation, you draw
between previous and next frames; in MMP today, you tween blindly.

### 4.1 Before/after frame ghosts

Toggle in the timeline toolbar (a small `◐` chip). When ON, render the previous and next
keyframe positions of each bone as semi-transparent gizmos in the canvas. Distance falls
off by ghost age (more recent = more visible).

```
                  ←──── playhead time ────→
   t-2  t-1     [t]      t+1   t+2
   ░░░  ░░░    ███       ░░░   ░░░
   12%  30%   100%       30%   12%
   alpha alpha          alpha alpha
```

- **User-visible behavior:** the character (or selected part / bone) renders as up to 5
  ghosts ahead and 5 behind, decreasing in alpha (12/24/40/65 % for the 4 previous; future
  ghosts in a slightly different hue — desaturated blue past, desaturated orange future).
- **Data/state change:** none. Just an additional `_drawOnionGhosts` pass in
  `AnimateMode` that temporarily sets `AnimationState.currentTime` to neighbouring
  keyframe times, applies LBS, draws region triangles at low alpha, restores time.
- **Files:** `src/modes/AnimateMode.js` (new `_drawOnionGhosts`),
  `src/ui/Timeline.js` (toggle button), `src/ui/ComposeRenderer.js` (alpha parameter
  threaded through `_renderRegion`).
- **Complexity:** **M**. Performance is the concern — sample 10 frames per RAF tick at
  full mesh detail is expensive. Mitigation: cache ghost framebuffers, invalidate only on
  keyframe edit.

### 4.2 Adjustable ghost count and opacity

Settings sheet has *Onion: [─●──────] 5 frames, opacity peak 0.4*. Live preview as you
slide.

- **Files:** `src/ui/Settings.js`, `src/modes/AnimateMode.js`.
- **Complexity:** **S**.

### 4.3 Keyframe-aligned onion vs. uniform-time onion

Two modes:
- **Keyframe-aligned** (default): ghosts sample at neighbouring *keyframe* times of the
  selected bone's tracks — gives the user a clear sense of where they've locked motion.
- **Uniform-time**: ghosts sample every (duration / count) seconds — gives a sense of
  cadence.

Toggle in the `◐` chip's long-press menu.

- **Complexity:** **S** (given §4.1 is in place).

---

## 5. Smart guides & snapping

`LayoutMode` translates/rotates with no snap at all. Designer pain.

### 5.1 Centroid alignment snap

While dragging a part, if its centroid crosses within 6 px screen-space of:
- The centroid of any other region,
- The vertical midline of the canvas, or
- The horizontal midline of the canvas,

…then snap and draw a 1 px magenta guide line for 200 ms.

```
                                           drag a part:
                                           when its centroid
   ░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░       crosses the vertical
   ░░░░░░░░░░░░░░╳░░░░░░░░░░░░░░░░░░       midline of another
   ░░░░░░░░░░░░░░│░░░░░░░░░░░░░░░░░░       part's bbox, snap
   ░░░░░░░░░░░░░░│░░░░░░░░░░░░░░░░░░       and flash a magenta
   ░░░░░░░░░░╔═══│════╗░░░░░░░░░░░░░░       guide.
   ░░░░░░░░░░║   ╳   ║░░░░░░░░░░░░░░
   ░░░░░░░░░░╚════════╝░░░░░░░░░░░░░░
```

- **User-visible behavior:** snap is "sticky" — to release without snapping, drag through
  with momentum (delta-per-frame > 12 px). Subtle haptic-tick equivalent on desktop
  (50 ms 1-px highlight pulse on the guide).
- **Data/state change:** none persisted; transient `_activeGuides: Array<Line>` in
  `LayoutMode`.
- **Files:** `src/modes/LayoutMode.js` (`onMouseMove` reads other regions' centroids and
  applies snap), `src/ui/ComposeRenderer.js` or a new `GuideOverlay.js`.
- **Complexity:** **S**.

### 5.2 Rotation snap to 15° increments

While dragging the rotation handle (or two-finger-rotating), if the angle delta from the
start is within 1.5° of a multiple of 15°, snap. Hold Shift on desktop to suppress, or tap
a "free" toggle on iPad's bottom sheet.

- **Files:** `src/modes/LayoutMode.js` (the `case 'rotate'` block).
- **Complexity:** **S**.

### 5.3 Scale snap to integer ratios

While pinch-scaling, snap to 0.5×, 1×, 1.5×, 2×, 3× when within 3 % of those values. Show
"1.0×" floating chip in the corner of the bbox while snapped.

- **Files:** `src/modes/LayoutMode.js` (the scale-handle drag block).
- **Complexity:** **S**.

### 5.4 Bone tip snap to part centroid

When drawing or moving a bone, if the tip ends within 12 px screen-space of any region's
world centroid, snap. Draws a small "+" at the centroid that pulses.

- **User-visible behavior:** after Auto-Rig, manually adding an arm bone naturally lands
  on the hand region's centroid. Bones feel intentional, not haphazard.
- **Files:** `src/input/BoneTool.js`.
- **Complexity:** **S**.

### 5.5 Snap toggle UI

A single multi-state chip in the canvas overlay (top-right): `⊞ Snap: All / Rot only /
Off`. Persists in localStorage. Per-snap-type fine-grained toggles in Settings (§10 of
`03`).

- **Complexity:** **S**.

---

## 6. Templates / starter characters

Today's empty state is a 64 px paint-emoji and a "drop a PNG" prompt. Users without a PNG
of their own bounce. `PLAN.md` open question #1 acknowledges this gap.

### 6.1 Bundled rigged characters

Ship 4 pre-rigged characters in `public/templates/`: **Chibi person**, **Cat**, **Robot**,
**Abstract creature** (geometric shapes — eyes, mouth, body). Each is a complete
`.mmp.json` (atlas + regions + bones + skin + a "wave" and "idle" animation).

```
    Template picker (Empty state):
   ┌──────────────────────────────────────────┐
   │  🎨  Bring a character to life           │
   │  ┌─────────────────────────────────────┐ │
   │  │     Drop your PNG  or  Pick file    │ │
   │  └─────────────────────────────────────┘ │
   │                                          │
   │  …or start with a template:              │
   │  ┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐    │
   │  │ 🧒  │ │ 🐈  │ │ 🤖  │ │ 🎭  │    │
   │  │chibi│ │ cat │ │robot│ │ ✨  │    │
   │  └──────┘ └──────┘ └──────┘ └──────┘    │
   └──────────────────────────────────────────┘
```

- **User-visible behavior:** tap a template → loads the project as if the user had run
  `importProject` on that JSON. Onboarding clears, character is on canvas with breathing
  idle already playing.
- **Data/state change:** none — uses existing `importProject` path.
- **Files:** new `public/templates/{chibi,cat,robot,abstract}.mmp.json`,
  new `public/templates/index.json` (manifest with thumbnail paths),
  `index.html` (empty-state HTML), `src/main.js` (template-pick handler).
- **Complexity:** **M**. The templates themselves need *making* (rigging by hand once
  each), which is the bulk of the work. Code is trivial.

### 6.2 "Fit my image to a skeleton" — template-driven rig

After importing a PNG, instead of (or alongside) Magic Animate, offer **Fit to template**:
the user picks one of the bundled templates' skeletons, and `magicCut` plus a position
solver places the user's parts onto the template's bone layout (head region anchored to
head bone, body region to torso, etc.).

This is structurally different from Magic Animate: the *output skeleton structure* is
fixed by the template (so it's predictable), and the *deformation behavior* (which bones
control what) is inherited from the template.

- **User-visible behavior:** "Match my drawing to a chibi" — drops in arms even if the
  user's PNG doesn't clearly show them, because the template's `arm_left`/`arm_right`
  bones exist with hand-region binding defaults.
- **Data/state change:** template-skeleton import path; bone IDs regenerated, bindings
  re-pointed to user's regions by *name match* (`head` → user's `head` region, fallback to
  centroid-nearest region).
- **Files:** new `src/core/TemplateFit.js`.
- **Complexity:** **L**.

### 6.3 Random "surprise me"

A button next to the templates: **Surprise me** picks a random template, applies a random
recipe (Wave / Look around / Bounce), then a random palette tint. Pure dopamine, but it
gets the user to a moving character in zero decisions.

- **Files:** `index.html`, `src/main.js`.
- **Complexity:** **S**.

---

## 7. Asset / sticker library

A faster path to a character than "draw your own". The user starts with a blank canvas,
drags pre-built parts onto it, and the app rigs them together.

### 7.1 Sticker grid

A drawer accessible from the side rail (proposed in `03 §4.1`): tabs for **Eyes, Mouths,
Eyebrows, Hair, Hands, Feet, Accessories**. Each is a tile grid of pre-cut PNG sprites
with built-in regions, bones, and bindings.

```
   Sticker drawer (slides up over canvas):
   ┌─────────────────────────────────────────┐
   │ [Eyes] [Mouths] [Brows] [Hair] [Hands]  │
   │ ─────                                    │
   │  ╭──╮ ╭──╮ ╭──╮ ╭──╮ ╭──╮ ╭──╮          │
   │  │👁 │ │👀 │ │o○│ │^o^│ │×x│ │@@│       │
   │  ╰──╯ ╰──╯ ╰──╯ ╰──╯ ╰──╯ ╰──╯          │
   │  ╭──╮ ╭──╮ ╭──╮ ╭──╮ ╭──╮ ╭──╮          │
   │  │…  │ │…  │ │…  │ │…  │ │…  │ │…  │   │
   │  ╰──╯ ╰──╯ ╰──╯ ╰──╯ ╰──╯ ╰──╯          │
   │           drag any sticker onto canvas   │
   └─────────────────────────────────────────┘
```

- **User-visible behavior:** drag a sticker out → as soon as the finger drops on the
  canvas, the sticker becomes a region at that point; its built-in bone (e.g., `eye_l`)
  attaches as a child to the nearest parent bone (head). The sticker's pre-built
  *micro-animation* (blink for eyes, smile-shift for mouths) is added to the project's
  active animation as additional tracks.
- **Data/state change:** stickers are stored on the server (or bundled) as small
  `.mmp.json` fragments containing a single region, optional bones, optional animation
  tracks. Loaded and *merged* into the project; IDs remapped.
- **Files:** new `src/core/StickerLibrary.js`, new `public/stickers/{category}/...`,
  new `src/ui/StickerDrawer.js`. Merging logic: a `mergeProject` function adjacent to
  `loadProject` in `ProjectState`.
- **Complexity:** **L**. The content (the actual sticker library) is most of the cost.

### 7.2 Auto-snap to face

When dragging an eye sticker, if released near (within ~80 px) the centroid of a region
whose name contains "face" or "head", snap to a sensible position (e.g., for eyes:
parent.cy - parent.height * 0.1). Heuristic: x = parent.cx ± 0.18 * parent.width for L/R
eyes.

- **Complexity:** **S** (helper inside `StickerDrawer`).

### 7.3 Bring your own stickers

The user can drag a PNG from Photos into the sticker drawer to *save* it (instead of just
adding it to the current scene). Builds a personal sticker library in localStorage /
IndexedDB. Power-user accelerator.

- **Files:** `src/ui/StickerDrawer.js` + `src/data/StickerStore.js`.
- **Complexity:** **M**.

---

## 8. Audio & lipsync

Out of scope per `03 §12` and `PLAN.md`. But it would massively bump engagement — a video
with sound is shareable in a way a silent loop is not.

### 8.1 Audio import + waveform on the timeline

Add an audio track (just one, for MVP) to the project schema. Drop an MP3/M4A onto the
timeline area → it imports, decodes to a Float32 waveform, and renders as a bar graph at
the top of the timeline. Scrubbing the playhead plays the audio too.

```
  Timeline bottom sheet:
  ┌────────────────────────────────────────────┐
  │ Audio: dog_bark.m4a    [×]                 │
  │ ▁▂▆█▇▅▃▁▁▂▅▆█▇▆▄▂▁▁▁▂▆█▇▅▃▂▁▁ waveform     │
  │ ───────────────────────────────────────    │
  │ [F1][F2][F3]…              iMovie strip    │
  │             ▲ playhead                     │
  └────────────────────────────────────────────┘
```

- **User-visible behavior:** play button plays audio in sync with animation; loop wraps
  both. Timeline duration auto-extends to the audio length if longer.
- **Data/state change:** `project.audio: { filename, dataUrl?, durationSec, sampleRate }`.
  Audio bytes are *not* serialized to JSON by default (file size); a "Bundle audio" toggle
  on Export makes them inline.
- **Files:** `src/data/schema.js`, `src/state/AnimationState.js` (drive HTMLAudioElement),
  `src/ui/Timeline.js` (waveform render — sample-down to N bars).
- **Complexity:** **M**.

### 8.2 Auto-lipsync (phoneme detection)

Run an in-browser phoneme detector on the audio: existing JS libraries (e.g., a Vosk WASM
build or the Web Speech API for phoneme-grained transcription) emit time-aligned phonemes;
map each phoneme to a mouth-shape (Preston Blair / 10-visemes mapping); insert keyframes
on the user's mouth region's `scaleY` and `scaleX` (or, if a `mouth_shape` bone exists, on
its `localTransform.x` to index into a sprite atlas — sprite swap).

- **User-visible behavior:** chip in the audio toolbar: ⚡ **Auto-lipsync**. Click → 1-3 s
  processing toast → mouth keyframes appear; play preview.
- **Data/state change:** new tracks on the mouth bone/region only.
- **Files:** new `src/core/Lipsync.js`, `src/core/Presets.js` extension.
- **Complexity:** **L**.

### 8.3 Sound effects on keyframes

Long-press a keyframe diamond → *Attach sound*. Picks from a small bundled library (whoosh,
pop, ding) or user-imported clip. The sound plays when the playhead crosses that frame.

- **Files:** `src/state/AnimationState.js`, `src/ui/Timeline.js`.
- **Complexity:** **S**.

---

## 9. Physics / wobble / spring

`03 §5.4` mentions "tap-to-add-physics" with on/soft/springy presets, but doesn't detail
the engine. Here's the rest.

### 9.1 Spring solver on rigid-parent bones

Per-bone flag `physics: { enabled: bool, stiffness: 0..1, damping: 0..1 }`. Each animation
tick:
1. Compute the bone's *target* world rotation from `applyToSkeleton`.
2. Run a damped-spring step on a separate `currentRotation` state:
   `accel = stiffness * (target - current) - damping * velocity; velocity += accel * dt;
   current += velocity * dt`.
3. Render with `current`, not `target`.

This makes hair / earrings / dress hems lag behind the head, swing past, and settle —
without keyframes.

```
   head rotates instantly:        spring eases:
       ░░░  ░░░                       ░░░  ░░░
       ░ ╲░ ░ ╲░                      ░╱ ░ ░╱ ░
       ░ │ ░ ░ │ ░                    ░ │ ░ ░ │ ░
       hair stiff,                    hair swings, settles
       head-locked                    a few frames behind
```

- **User-visible behavior:** the user marks a bone as *springy* via the Advanced
  inspector. Choose presets (soft / firm / loose) or open custom sliders. While playing
  an animation, the marked bone visibly oscillates.
- **Data/state change:** `bone.physics` added to schema. Per-frame transient
  `bone._springState: {currentRot, velRot, currentPos, velPos}` in `BoneNode`.
- **Files:** `src/data/schema.js` (add `physics` to `createBone`),
  `src/core/Bone.js` (init spring state),
  `src/core/BoneHierarchy.js` (step springs in `_updateNode` after applying local matrix),
  `src/ui/Inspector.js` (controls).
- **Complexity:** **M**.

### 9.2 Auto-detect "springy" bones from name

If a bone is named `hair`, `tail`, `ear`, `earring`, `dress`, `skirt`, `bow`, default
`physics.enabled = true` with soft preset. The user can disable from the inspector.

- **Files:** `src/core/Presets.js` (autorig & template-fit setting the flag).
- **Complexity:** **S**.

### 9.3 Per-vertex wobble (for ponytails, cloth)

A more advanced mode where each vertex along a bone has its own spring state, lerping
toward the LBS-computed position. Produces wave-like motion along a chain. Cost: O(V) per
frame.

- **Complexity:** **L**. Defer to a "v2 physics" pass.

---

## 10. Effects layer

Particle bursts, motion lines, sparkles, screen shake. Live2D editors don't really have
this — it's a TikTok-era expectation, not a Live2D-era one. We can be the app that does.

### 10.1 Effect attachments

A separate `project.effects: Array<EffectInstance>`. Each effect has a `type`
(`burst`, `motionLine`, `sparkle`, `screenShake`, `flash`), parameters
(color, count, duration, scale), and an *attachment* (`{ boneId, time }` or
`{ regionId, time }` or no attachment, just timed). The runtime adds an effects renderer
pass on top of the compose render.

```
      ╭─────╮
      │ ◐_◐ │     ✨   particle sparkles
      ╰─┬─┬─╯       ✨   attached to the head bone
       ╱ ╲          ✨   at t=1.2s for 0.6s
   ───╯   ╰───
```

- **User-visible behavior:** in Animate mode, long-press a bone → context menu has
  *Add effect* → submenu of types. Drop one → an EffectInstance is created at the
  playhead time, plays immediately. Each effect renders as ~30 small primitives on the
  overlay canvas with a CPU particle simulation.
- **Data/state change:** `project.effects` added. EffectInstance is a small POJO.
- **Files:** new `src/core/EffectsEngine.js`, new `src/data/schema.js` `createEffect`,
  new overlay pass in `AnimateMode.drawOverlay`, new `src/ui/EffectPicker.js`.
- **Complexity:** **M**.

### 10.2 Screen shake

Special effect — modifies the `viewport.panX/Y` over time. Decaying sinusoidal jitter.
Doesn't affect persisted state, only the live render.

- **Files:** `src/core/EffectsEngine.js`, `src/ui/ComposeViewport.js` (read a
  `shakeOffset` and add to its pan).
- **Complexity:** **S**.

### 10.3 Bundled effect presets

Six bundled: **burst, sparkle, motionLine, screenShake, flash, ripple**. Each has 1–3
parameters and a 32×32 thumbnail. UI: picker grid in the bottom sheet.

- **Complexity:** **S**.

---

## 11. Camera / shot system

Today the user's only camera is the viewport's pan/zoom, which is *not* animatable. To
make a 3-second story instead of a single loop, you need a camera.

### 11.1 Animatable camera

Add `project.camera: { x, y, zoom, rotation }` plus `cameraTracks: Track[]` that animate
those four values. Render time pipeline: AnimateMode's `drawFrame` reads the camera at the
current time, builds a viewport transform, applies it to `composeRenderer.render`. The
existing viewport's manual pan/zoom acts as a *workspace* view; the camera is what
actually renders for export.

```
  Workspace view (what the user edits):                    Camera view (what gets exported):
  ┌──────────────────────────────────────┐                 ┌──────────────────────────────────────┐
  │     ░░░░ wide character ░░░░░░░░     │     ──▶          │   ╭─────╮                            │
  │     ░░ with arms spread out ░░░      │     ──▶          │   │ ◐_◐ │     close-up on head       │
  │  ░░░░░░░░░░░░░░░░░░░░░░░░░░░         │     ──▶          │   ╰─┬─┬─╯                            │
  └──────────────────────────────────────┘                 └──────────────────────────────────────┘
```

- **User-visible behavior:** a "Camera" toggle in the bottom sheet. While ON, the user
  pans/zooms the **camera** (the canvas shows the cropped camera view with letterboxing).
  A REC mode for camera: 'Record camera path' enables capturing pan/zoom as keyframes
  over time. While playing, the camera follows the path.
- **Data/state change:** `project.camera` field, `project.cameraTracks` (same Track
  shape as bone tracks but `boneId === '__camera__'`).
- **Files:** `src/data/schema.js`, `src/state/AnimationState.js` (special-case camera
  tracks), `src/modes/AnimateMode.js`, `src/ui/ComposeViewport.js` (overlay letterboxing).
- **Complexity:** **M**.

### 11.2 Camera presets

Long-press the canvas → Camera presets → *Wide, Medium, Close, Detail*. Each is a pan/zoom
target. Tap a preset, the camera tweens to that position over 600 ms.

- **Files:** `src/core/CameraPresets.js`.
- **Complexity:** **S**.

### 11.3 Multi-shot timeline

Each "shot" is a Camera-track keyframe pair with a cut to the next. Render order applies
shots sequentially: shot 1 plays from t=0 to t=2s, shot 2 from t=2s to t=4s. UI: shot tabs
above the timeline.

- **Complexity:** **L**. Probably defer.

---

## 12. Layer effects

Per-region animatable visual properties beyond TRS.

### 12.1 Tint / opacity / brightness

Each region gets `effects: { tint: {r,g,b,a}, opacity: 0..1, brightness: -1..1 }`. Default
identity. Each is animatable (a Track with `boneId === region.id` and
`property === 'tint.a'`, etc.). The compose renderer multiplies the bitmap sampling
result by tint and alpha.

```
    Original              Tinted red,           Opacity 30%,           Brightness +0.4
    region                opacity 1              tint identity         (overexposed)
    ░░░░░                 ░░░░░                  ░ ░ ░ ░               ▒▒▒▒▒
    ░ ◔ ░                 ░ ▓ ░                  ░  ◔ ░                ▒ ◕ ▒
    ░░░░░                 ░░░░░                  ░ ░ ░ ░               ▒▒▒▒▒
```

- **User-visible behavior:** in the Inspector for a selected region, three sliders. Their
  values are keyframe-able (long-press a slider → Add keyframe).
- **Data/state change:** `region.effects` added; `Track` extended to support these
  properties; `ComposeRenderer._renderRegion` reads them.
- **Files:** `src/data/schema.js`, `src/ui/ComposeRenderer.js` (apply
  `ctx.globalAlpha = opacity` + use canvas filter for tint), `src/core/Animation.js`
  (`AnimHelper.apply` extended).
- **Complexity:** **M**.

### 12.2 Region blend modes

Per-region `blendMode: 'normal' | 'multiply' | 'screen' | 'overlay' | 'add'`. The compose
renderer sets `ctx.globalCompositeOperation` per region. Useful for
*aura-around-character*, *highlight-pop*, *glow-eye* effects.

- **Files:** `src/data/schema.js`, `src/ui/ComposeRenderer.js`.
- **Complexity:** **S**.

### 12.3 Drop shadow

Per-region `dropShadow: { offsetX, offsetY, blur, color }`. Implementation:
`ctx.shadowBlur = blur; ctx.shadowColor = color; ctx.shadowOffsetX = x; ...` set before
the region renders. Adds depth at almost no cost.

- **Files:** `src/ui/ComposeRenderer.js`.
- **Complexity:** **S**.

---

## 13. Export formats

`exportProject` (`src/data/serializer.js`) currently emits only `.mmp.json`. The whole
*payoff* of animating something is sharing the result — JSON helps nobody.

### 13.1 GIF export

Animated GIF via `gif.js` (or `gifenc`, smaller). Sample N frames evenly over the
animation duration, render each off-screen to a temporary canvas, push to encoder, save.
For a 2-second animation at 24 fps that's 48 frames; encoder runs ~2-5 seconds in browser.

- **User-visible behavior:** Export menu → **Animated GIF** → frame-rate picker (12/24/30)
  → size picker (256/512/1024 longest side) → "Render" → 3-second progress bar → download
  prompt. iPad → AirDrop directly via Web Share API (see §14).
- **Data/state change:** none.
- **Files:** new `src/core/Export.js`, `src/main.js` (Export menu),
  `npm install gifenc` (small dep).
- **Complexity:** **M**.

### 13.2 WebM / MP4 export

Use `MediaRecorder` on a captured canvas stream. Native browser API; produces WebM on most
browsers, MP4 on Safari. Roughly: render the animation in real-time to an offscreen
canvas, `canvas.captureStream(fps)`, `new MediaRecorder(stream)`, collect blobs,
download. Cleaner output than GIF for long animations.

- **Complexity:** **M**. Safari quirks; some users may have a fallback to GIF.

### 13.3 PNG sequence

Render N frames as individual PNGs, zip them, download. Useful for further editing in
real video tools.

- **Files:** `src/core/Export.js`, JSZip dep (~20 KB gz).
- **Complexity:** **S**.

### 13.4 Lottie JSON

Map MMP tracks to Lottie's JSON structure — bones become layers, regions become shape
layers with mesh deformation animations. Lottie 5.5+ supports mesh deformations as a
beta. *Output is web/iOS-renderable via Lottie players at near-zero CPU.* Massive win for
embedding in TikTok-style platforms.

- **Complexity:** **L**. Schema mapping is fiddly; mesh support in Lottie players is
  still rough.

### 13.5 Sprite sheet output

Render N frames into a single big PNG grid + a JSON file with frame coordinates and
durations. Drop-in compatible with Phaser, PixiJS, Unity.

- **Files:** `src/core/Export.js`.
- **Complexity:** **S**.

### 13.6 SVG (single frame)

Export the *current* posed character as an SVG (paths for each region's outline, image
fills for each region's bitmap data). Single-frame only — no animation. Useful for
sketch-style stickers.

- **Complexity:** **M**.

### 13.7 Aspect ratios + frame range

Every export type respects a global *output settings* sheet:
- **Aspect:** 1:1, 9:16, 16:9, 4:3, free.
- **Frame range:** `from [0.0s] to [duration]`. Lets the user export "just the wave part".
- **Background:** transparent, color, current scene background.

- **Files:** new `src/ui/ExportPanel.js`, `src/core/Export.js`.
- **Complexity:** **S**.

---

## 14. Sharing

Browser apps have a sharing superpower: a URL. MMP uses none of it.

### 14.1 Hash-encoded "view-only" link

Encode the entire project (including atlas) as gzipped base64 in the URL hash. Open the
URL → a stripped-down "viewer" page (no toolbar, no inspector, no timeline — just the
playing character) loads it. Caveat: URLs are limited (browsers handle up to ~2 MB, but
2 KB is typical for portability). Use a quick lz-string compression; for atlases > 200 KB,
prompt the user to **export instead**.

- **User-visible behavior:** Share button → "Get viewer link" → URL copied to clipboard,
  toast "Link copied — anyone can play this".
- **Data/state change:** none.
- **Files:** new `src/data/UrlCodec.js`, new `viewer.html` (simpler shell),
  `src/data/serializer.js` (alt encoding path).
- **Complexity:** **M**.

### 14.2 QR code preview

When the user wants to preview on a different device (iPad → iPhone), surface a QR code
containing the hash-encoded view link in the Share sheet. The companion device scans it,
opens the viewer URL, sees the animation.

- **Files:** new `src/ui/QrCode.js` (use the small `qrcode-generator` lib),
  `src/ui/ShareSheet.js`.
- **Complexity:** **S**.

### 14.3 Native share sheet (`navigator.share`)

When the user exports a GIF on iPad Safari, instead of a download, open the iOS Share
sheet — letting them save to Photos, AirDrop, Messages, Mail in one tap. Detected via
`navigator.share && navigator.canShare({files: [blob]})`.

- **User-visible behavior:** Export → GIF → "Share…" sheet pops up with all destinations.
- **Files:** `src/core/Export.js` (Share API path), fallback to existing download.
- **Complexity:** **S**.

### 14.4 Server-hosted gallery (deferred)

Optional: an MMP gallery URL the user can opt into ("Publish to the gallery") where their
character animation is hosted and a permanent short URL is generated. Out of MVP because
it needs a server. Documented here for completeness.

- **Complexity:** **L** (server).

---

## 15. Project management

Today `Persistence.js` writes exactly one project to localStorage. There is *no project
picker, no multi-project state, no list, no rename, no trash*. iPad users will inevitably
make a second character.

### 15.1 Multiple projects in IndexedDB

Move persistence from localStorage to IndexedDB. Each project is a row in a `projects`
table with `{id, name, atlasBitmap, projectJson, createdAt, updatedAt, thumbnail}`.
`Persistence.installAutoSave()` scopes to the *active* project.

```
   Project picker (Settings → Open Project):
   ┌──────────────────────────────────────────┐
   │  ┌──────────┐ ┌──────────┐ ┌──────────┐  │
   │  │ Catgirl  │ │  Dragon  │ │   Demo   │  │
   │  │ 🎨       │ │ 🐉       │ │ test_    │  │
   │  │ 5p, 2a   │ │ 12p, 4a  │ │ char.png │  │
   │  │ today    │ │ Tue      │ │ today    │  │
   │  └──────────┘ └──────────┘ └──────────┘  │
   │  ┌──────────┐                            │
   │  │  ➕ New   │                            │
   │  └──────────┘                            │
   └──────────────────────────────────────────┘
```

- **User-visible behavior:** Settings sheet has *Open Project*. Grid of thumbnails. Tap
  to switch. Long-press → *Rename / Duplicate / Delete*. Active project marked with a
  blue dot.
- **Data/state change:** new `src/data/IDBStore.js`. Old localStorage migrated on first
  IDB run.
- **Files:** `src/data/Persistence.js` (rewrite), new `src/data/IDBStore.js`,
  new `src/ui/ProjectPicker.js`.
- **Complexity:** **M**. IDB is verbose but standard.

### 15.2 Duplicate / rename / delete (trash)

Long-press a project tile → *Duplicate* clones to "Catgirl copy"; *Rename* opens inline
editor; *Delete* moves to a Trash table (kept for 7 days, then auto-purged). Trash
viewable from settings.

- **Files:** `src/data/IDBStore.js`, `src/ui/ProjectPicker.js`.
- **Complexity:** **S** (given §15.1).

### 15.3 Project bundle export/import

Export the whole project as `.mmp.json` (already exists via `serializer.js`). Add an
*Import .mmp.json* that creates a new project from the file instead of replacing the
current. Already half-implemented (`importProject`); add the multi-project routing.

- **Files:** `src/data/deserializer.js`, `src/main.js`.
- **Complexity:** **S**.

### 15.4 Auto-thumbnail

When a project's autosave fires, also render a 256×256 thumbnail by composing the canvas
at half scale and downsampling. Saved alongside the project record. Reused by the picker.

- **Complexity:** **S**.

---

## 16. Cloud sync

iPad → iPhone → Mac without thinking. The user is one person.

### 16.1 iCloud Drive (`<input webkitdirectory>` + Files API)

On iPadOS, the Files app can access iCloud Drive. Add an *iCloud folder* setting: pick a
folder in iCloud Drive once; subsequent saves write `.mmp.json` (with embedded base64
atlas) to that folder *as well as* IDB. Other devices reading the same folder pick up the
updates. No server.

- **User-visible behavior:** Settings → *Sync to iCloud Drive* → pick folder. Toast on
  every successful sync. A subtle cloud icon on each project tile indicating "synced /
  not synced / dirty".
- **Data/state change:** background `requestIdleCallback`-driven sync queue.
- **Files:** new `src/data/CloudSync.js`. Browser-only API; folder picking via File System
  Access API (Chrome / Edge — limited Safari).
- **Complexity:** **L**. Safari's File System Access support is partial; expect a path
  where Safari falls back to manual import/export only.

### 16.2 Conflict resolution

Two devices edit the same project offline → on next sync, two versions exist. Prompt the
user: *Keep iPad version / Keep Mac version / Keep both*. "Keep both" forks the project.

- **Files:** `src/data/CloudSync.js`, `src/ui/ConflictDialog.js`.
- **Complexity:** **M**.

### 16.3 Quick AirDrop alternative

Until §16.1 ships, a "Send to my other device" button that creates a temporary 24-hour
QR-encoded view-link (§14.1) so the user can scan on another device. Lower-friction than
syncing.

- **Complexity:** **S** (given §14.2).

---

## 17. Tutorial gamification

The target user is Anna, 11. Streaks, XP, and unlocks work on her.

### 17.1 Achievements

10–15 small achievements: *First Cut, First Bone, First Animation, Magic Animator (used
Magic Animate), Recipe Chef (used 3 different recipes), Onion Master (used onion skinning),
Cinematographer (used camera), Sharer (exported anything), Symmetrical (used symmetry
mode), Showoff (exported & shared 3 things)*. Each unlocks a small icon in the user
profile menu.

- **User-visible behavior:** an unobtrusive toast top-right with the achievement icon and
  name. Persistent badge grid in Settings → Profile.
- **Data/state change:** `localStorage.mmp_achievements: string[]`. Each achievement is
  fired by an event listener on the relevant EventBus event.
- **Files:** new `src/core/Achievements.js`, `src/ui/AchievementToast.js`.
- **Complexity:** **S**.

### 17.2 Levels / XP

Each achievement awards XP (10–50 pts). Sum-of-XP determines level (1–10). Higher levels
unlock the *Advanced* features (IK, custom rig, weight paint, layer effects). Gates the
firehose for new users; lets engaged users discover depth.

- **User-visible behavior:** a small XP bar in the corner of the settings sheet. Unlock
  toasts on level-ups: "Level 3 unlocked! Custom rig now available."
- **Data/state change:** `localStorage.mmp_xp`.
- **Files:** `src/core/Achievements.js`, `src/ui/Settings.js`.
- **Complexity:** **S**.

### 17.3 Challenge scaffolds

A *Challenges* tab in the empty state: "Make a dog wave" / "Animate the catgirl's blink"
/ "Make a 4-second story". Each loads a preset, sets a goal, and on completion fires an
achievement. Educational scaffold.

```
   Challenges:
   ┌────────────────────────────────────────────┐
   │  🎯 Today's challenge:                     │
   │  ───────────────────────                   │
   │  Make the catgirl wave in 30 seconds.      │
   │  [ Start ]    [ Skip ]                     │
   │                                            │
   │  Other challenges:                         │
   │  ◔ Blink the eye 3 times                  │
   │  ◔ Add audio + lipsync                    │
   │  ◔ Make a 4-shot story                    │
   └────────────────────────────────────────────┘
```

- **Files:** new `public/challenges.json`, new `src/ui/ChallengePanel.js`.
- **Complexity:** **M**.

---

## 18. Help & docs

Today there is no help — `02 §V11` flags "no return path to onboarding". Adding inline
help is a slam dunk.

### 18.1 Per-panel `?` button

Every panel header (Parts, Bones, Animations, Inspector sections) gets a 16 px `?` icon.
Tap → a popover with 2-3 sentences of help and a "Watch demo" link.

- **Files:** `index.html` (header markup), new `src/ui/HelpPopover.js`,
  new `public/help.json` (text + demo refs).
- **Complexity:** **S**.

### 18.2 "Show me how" mini-recordings

Each major feature has a 5-second screen-recording GIF (or, lighter, a JSON-replay format:
a sequence of `{action, target, time}` events that the app *replays* live on a phantom
overlay character). Tap "Show me how" on a `?` popover → the demo plays in a
picture-in-picture top-right.

- **Files:** new `src/ui/DemoPlayer.js`, `public/demos/*.json`.
- **Complexity:** **M**.

### 18.3 Glossary

A dictionary of MMP terms: *bone, region, weight, rig, IK, mesh, anchor, keyframe, pose,
loop, easing*. Each term, when hovered/tapped, shows a 1-2 sentence definition. Embedded
in the help popovers automatically (regex-detect terms).

- **Files:** new `public/glossary.json`, used by `src/ui/HelpPopover.js`.
- **Complexity:** **S**.

### 18.4 Empty-state contextual hint

In the Animations panel, if zero animations exist: "Animations are looping motions. Tap
the +  to add one, or use a recipe ⚡." Each empty list has a 1-sentence pointer to the
relevant recipe / docs.

- **Files:** the empty-state divs in `index.html`, the panel-render functions.
- **Complexity:** **S**.

---

## 19. Accessibility

`03 §10` mentions reduced motion + contrast + VoiceOver labels in broad strokes. Here's
the specific build-out.

### 19.1 Color-blind palette

The chain colors proposed in `03 §7.1` (`#4ec3ff, #ff8a5b, #ffd05b, #a4ff5b, #5bffc8,
#c47aff`) include red/green pairs that fail Deuteranopia (4-7 % of male users). Provide
a second palette tuned to Color Universal Design (`#0072B2, #E69F00, #F0E442, #009E73,
#56B4E9, #CC79A7`). User picks in Settings → *Color palette: Default / Color-blind*.

- **Files:** `src/ui/BoneGizmo2D.js`, `src/ui/ComposeRenderer.js`, palette table in
  `src/ui/Settings.js`.
- **Complexity:** **S**.

### 19.2 Larger touch target mode

Settings → *Touch target size: Default / Large*. Large mode bumps every handle from 44 px
to 60 px, every chip from 36 px to 48 px, every bone-tip diamond from 10 px to 14 px.
Honored everywhere via CSS variables driven by a `body.large-touch` class.

- **Files:** `index.html` (CSS variables for sizes), `src/ui/Settings.js`.
- **Complexity:** **S**.

### 19.3 VoiceOver / screen reader

ARIA labels on every interactive control. The canvas exposes its current selection via a
visually-hidden `<div role="status" aria-live="polite">` that gets updated whenever
selection or playback state changes ("Selected: head bone. Rotation 14 degrees.").
Keyboard navigation: Tab/Shift-Tab cycles selection through parts/bones; arrow keys nudge
selected by 1 px (Shift = 10 px).

- **Files:** every `src/ui/*.js` file (ARIA labels), new
  `src/ui/Live.js` to manage the live region, `src/main.js` (keyboard nav handlers).
- **Complexity:** **L**. Touches a lot of files.

### 19.4 Reduced motion

Settings → *Reduce motion* disables: idle auto-play on first character creation, recipe
cinematic effects, coach-mark pulse, screen-shake effects (clamped to 0 amplitude), and
any UI tween > 200 ms (collapse to instant). Persists in localStorage; respects
`prefers-reduced-motion: reduce` CSS query as the default.

- **Files:** `src/ui/Settings.js`, every `transition:` rule in CSS guarded by
  `@media (prefers-reduced-motion: no-preference)`, `src/core/Presets.js`
  (no auto-play in reduced motion).
- **Complexity:** **M**.

### 19.5 RTL layout

Settings → *Text direction: Auto / LTR / RTL*. Sets `<html dir="rtl">`. Side rail flips
to right side. Inspector labels and panels respect logical (`inline-start/end`) properties
in CSS instead of left/right. Numbers stay LTR (CSS `unicode-bidi: plaintext`).

- **Files:** `index.html` (CSS rewrite using logical props), `src/ui/Settings.js`.
- **Complexity:** **M**.

---

## 20. Performance

The current render pipeline is solid but has several easy wins.

### 20.1 WebGL2 hardening

`gl/context.js` likely uses `webgl` (WebGL1). Modern iPads have WebGL2 since iOS 15.4.
Switch to `webgl2` with explicit feature detection; fall back to WebGL1 gracefully. WebGL2
gives `OES_vertex_array_object` (already), `EXT_color_buffer_float`, `WEBGL_compressed_texture_*`
for atlas textures (smaller GPU memory on iPad), and `transform_feedback` for
GPU-side skinning later.

- **User-visible behavior:** none directly; battery life ↑ on iPad.
- **Files:** `src/gl/context.js`, `src/gl/Renderer.js` shader version (`#version 300 es`).
- **Complexity:** **M**.

### 20.2 Viewport throttling when idle

The RAF loop runs at 60 fps even when nothing changes. Add an `idle` detector: if
selection unchanged, no input, no animation playing → render at 6 fps instead. When *any*
input or state change fires, re-pin to 60 fps for the next 1 s.

- **User-visible behavior:** no observable change. iPad CPU temp ↓ ~30 % at rest.
- **Files:** `src/main.js` (RAF loop), wire to `EventBus`.
- **Complexity:** **S**.

### 20.3 Deferred mesh rebuild on density slider

`Inspector._meshDensityRow` rebuilds the mesh on every `change` event (release). That's
already debounced but still O(V) on a 300-vertex region. Instead: while the user holds the
slider, render the *current* mesh with a translucent overlay showing the *target*
density's vertex count and a "release to apply" hint. Only run the heavy rebuild on
release.

- **Files:** `src/ui/Inspector.js` (`_meshDensityRow`).
- **Complexity:** **S** (already 95 % there).

### 20.4 Lazy thumbnail generation

Region preview thumbnails (`RegionPreview.js`) render at 72×72 on every `regions:changed`
event for *every* region — even ones the user hasn't scrolled to. Use `IntersectionObserver`
on the thumbnail grid; only render when the thumbnail is on-screen.

- **Files:** `src/ui/RegionPreview.js`.
- **Complexity:** **S**.

### 20.5 Mesh buffer pooling

`MeshBuffer.upload` (in `gl/MeshBuffer.js`) appears to create new GPU buffers on each
`updateRegionMesh` call. Reuse buffers across rebuilds by `bufferSubData` instead of
`bufferData` when size doesn't change. Cuts GC pressure during weight-paint.

- **Files:** `src/gl/MeshBuffer.js`.
- **Complexity:** **M**.

### 20.6 LBS-on-GPU

`AnimateMode._applyLBS` runs per-vertex CPU LBS each frame. For a 500-vertex character with
5 regions, that's 2500 matrix multiplies per RAF — modest, but adds up with onion
skinning (§4). Move LBS to a vertex shader: store rest-position + weight + boneIndex in
the vertex buffer; bone matrices uniform-buffer-object updated once per frame.

- **User-visible behavior:** none, but enables 60-fps onion skinning and larger
  characters.
- **Files:** `src/gl/Renderer.js`, `src/gl/shaders/*`, `src/modes/AnimateMode.js`.
- **Complexity:** **L**.

---

## 21. Diagnostics & telemetry

The "what's making the app slow on this user's device" question is unanswerable today.
*Privacy-first* telemetry — opt-in, anonymous, off by default — is fine.

### 21.1 Anonymous usage counters

Once per session, in a localStorage-bucketed counter, increment:
- mode_switches.{edit,layout,rig,animate}
- recipe_used.{magic_animate, wave, blink, look_around, surprise, bounce}
- import_method.{file, drop, template, demo}
- export_method.{json, gif, mp4, png_seq, lottie}
- error.{quota_exceeded, atlas_decode_failed, ...}

Once per week (or on user-triggered "Send anonymous usage stats"), POST counters to an
endpoint. Counters do *not* include any per-project data, file names, or content.

- **User-visible behavior:** Settings → *Help us improve* → toggle. Off by default. Banner
  on first launch (after onboarding clears) asks once. Replay opt-in from settings.
- **Data/state change:** `localStorage.mmp_telemetry: {counters, lastSentAt}`.
- **Files:** new `src/core/Telemetry.js`, hooks across `src/main.js`.
- **Complexity:** **S** (counter logic), **L** if you include the server. Likely build
  the client-side counters as if there's a server but no-op until one exists.

### 21.2 In-app error reporting

`utils/debug.js` already captures console logs (`installLogCapture`). When an unhandled
exception fires, surface a small bottom-right toast: *"Something went wrong — Send report?"*.
Tapping bundles the last 200 log lines + project hash into the telemetry endpoint.

- **Files:** `src/utils/debug.js`, `src/main.js` (`window.addEventListener('error', ...)`).
- **Complexity:** **S**.

### 21.3 "Send feedback" form

In Settings → Help → *Send feedback*: a textarea (free text) + optional checkbox "Attach
project + logs". POST to the same endpoint. The simplest engagement loop.

- **Files:** `src/ui/Feedback.js`.
- **Complexity:** **S**.

---

## 22. Inspector intelligence

The Inspector today is a dumb form. Make it *suggest* the next action based on context.

### 22.1 "Add a mouth bone?" / "Add an eye bone?" suggestions

When the user selects the **head** region in Animate mode, the Inspector shows (next to
the standard fields) a contextual *Suggestions* card:

```
   ╭─ Suggestions ───────────────────╮
   │  ✨ Add a mouth bone for blinks │
   │     and lipsync?  [Add]         │
   │                                 │
   │  ✨ Add eye bones for blinking? │
   │     [Add left] [Add right]      │
   ╰─────────────────────────────────╯
```

The suggestions are heuristic: head region selected + no child bones named `mouth`/`eye_*`
→ offer to create them. Tapping *Add* creates a sub-bone at a sensible offset (mouth: x=0,
y=head.length*0.5; eyes: x=±head.length*0.2, y=head.length*0.7) with a 50 % auto-bind to
nearby head vertices.

- **Data/state change:** none new; uses existing bone creation + auto-bind.
- **Files:** new `src/ui/InspectorSuggestions.js`, `src/ui/Inspector.js`.
- **Complexity:** **M**.

### 22.2 "Bind this to nearest bone?"

Region selected, no `parentBoneId`, ≥1 bone exists → Inspector card: *"Not bound yet —
bind to head?"* with a single-tap action. Uses `RigMode._findNearestBone` (already in
codebase) for the suggestion.

- **Files:** `src/ui/InspectorSuggestions.js`, lifts logic out of `RigMode`.
- **Complexity:** **S**.

### 22.3 "Make this physics-enabled?"

Bone selected, name matches `hair|tail|skirt|earring|bow` and `physics.enabled` is false →
*"Springs make this look natural — enable physics?"*.

- **Files:** `src/ui/InspectorSuggestions.js`.
- **Complexity:** **S**.

### 22.4 "This region has no weights — apply auto-bind?"

After a manual bone draw, if any region has `parentBoneId === null` and the user opens
Animate mode, surface a global suggestion banner: *"Some parts aren't bound — animate
will skip them. [Auto-bind all]"*. Tap → runs `autoBindAll`. Subtle; doesn't block.

- **Files:** `src/ui/InspectorSuggestions.js`, `src/modes/AnimateMode.js` activate hook.
- **Complexity:** **S**.

---

## 23. Bone rename / batch rename

`createBone(name = 'bone')` — every bone is named "bone" until renamed by hand. Symmetry
(§2) and mirror (§2.2) and pose-name-mapping (§3.3) all *depend* on coherent names.

### 23.1 Auto-naming after position + topology

After `applyAutoRig` or `BoneTool` creates a bone:
1. If it's a root, name it `hips` (or `root` if non-humanoid).
2. If it has a parent named `hips`, name it `torso`.
3. If above the torso bone (`bone.worldOrigin().y < torso.worldOrigin().y`), name `neck`,
   then `head`.
4. If positioned to the left of the spine centerline, prefix `left_`; right, `right_`.
5. Increment numeric suffix if name collides (`left_arm_2`).

The user can always rename — but the default is rarely wrong.

- **Files:** `src/input/BoneTool.js` (post-creation name pass), `src/core/Presets.js`
  (already mostly does this for the 4 humanoid bones).
- **Complexity:** **M**.

### 23.2 Batch rename via pattern

Inspector → with multiple bones selected (via §1.1): *Batch rename* dialog. Pattern:
`{prefix}_{index}` or regex find-and-replace (e.g., `r/Bone_(\d+)/finger_\1/`). Live
preview of the changes before commit.

```
   Batch rename:
   ┌──────────────────────────────────────────┐
   │ Find:     Bone_(\d+)                     │
   │ Replace:  finger_$1                      │
   │                                          │
   │ Preview (4 bones will be renamed):       │
   │   Bone_1 → finger_1                      │
   │   Bone_2 → finger_2                      │
   │   Bone_3 → finger_3                      │
   │   Bone_4 → finger_4                      │
   │                                          │
   │              [Cancel] [Apply]            │
   └──────────────────────────────────────────┘
```

- **Files:** new `src/ui/BatchRenameDialog.js`, `src/ui/Inspector.js`.
- **Complexity:** **S**.

### 23.3 Same for regions

Region naming today is `region_${n}` (`main.js:451`). Auto-rename after Magic Cut based on
position (top-most region → `head`, leftmost → `left_arm`, etc.) and apply the same batch
rename UI.

- **Files:** new logic in `src/core/Presets.js` `magicCut` (when it ships).
- **Complexity:** **S**.

---

## 24. Lock & visibility

When you have 20 parts, you accidentally move the body when reaching for the arm. Lock
solves this. Visibility solves the "I need to see what's behind this" problem.

### 24.1 Lock / hide per region

Each region: `locked: bool, visible: bool` fields. Sidebar thumbnails show a small
padlock icon (locked) or eye-off icon (hidden). Tap-toggle each.

Locked: region cannot be selected by canvas tap (still selectable from sidebar). Drags
through it. Inspector shows fields read-only.

Hidden: region not rendered. Bones bound to it still exist. Animation tracks still
play (the region just doesn't show).

```
   Parts panel:
   ┌──────────────────────────────────────────┐
   │  ☑ 👁 🔓  head                            │
   │  ☐ 👁 🔓  hair                            │
   │  ☑ 👁 🔒  body          ← locked         │
   │  ☑ 🙈 🔓  arms          ← hidden         │
   │  ☐ 👁 🔓  legs                            │
   └──────────────────────────────────────────┘
```

- **Files:** `src/data/schema.js` (add fields to `createRegion`), `src/ui/RegionList.js`
  (icons), `src/ui/ComposeRenderer.js` (skip hidden), `src/modes/LayoutMode.js`
  (`_hitTestRegionBody` filters locked).
- **Complexity:** **S**.

### 24.2 Per-bone lock / hide

Same for bones. Locked bone cannot be selected in canvas. Hidden bone gizmo not rendered.
Animation still applies (so animated children still move).

- **Files:** `src/data/schema.js` (add fields to `createBone`), `src/ui/BoneTree.js`,
  `src/modes/AnimateMode.js` (`onMouseDown` filters), `src/ui/BoneGizmo2D.js`.
- **Complexity:** **S**.

### 24.3 Solo mode

Long-press a region's eye icon → *Solo*: hides every other region (and their bones).
Tap the eye-off chip in the canvas to exit solo. Same for bones (solo a bone hides every
other bone's gizmo, but doesn't change rendering of regions).

- **Files:** transient `_soloRegionId`/`_soloBoneId` in `ProjectState` (not persisted),
  `ComposeRenderer`, `BoneGizmo2D`.
- **Complexity:** **S**.

---

## 25. Numeric input redesign

`Inspector._row` uses `<input type="number">` with step 0.1. On iPad, summons the numpad,
covers half the screen (`02 §T27, S9`). Touch-friendly numeric editing is solvable.

### 25.1 Stepper + drag-to-scrub fields

Replace each numeric input with a custom control:

```
   ┌──────────────────────────────┐
   │  Rot°  [  −  ]  45  [  +  ]  │
   │        ←─ horizontal drag ─→ │
   └──────────────────────────────┘
```

- **−/+ steppers:** tap to change by 1 (Shift for 10). Long-press to repeat.
- **Drag-to-scrub:** dragging horizontally on the number itself scrubs the value (like
  Blender / Figma fields). 1 px = 0.1 unit by default; 1 px = 1 unit with Shift.
- **Tap once:** enters edit mode with on-screen number keypad (custom, not the OS
  keyboard) sized at the bottom 240 px of the screen.

- **Files:** new `src/ui/NumericField.js`, replaces `Inspector._row` `type='number'`
  branches.
- **Complexity:** **M**.

### 25.2 Quick-preset chips

Below each numeric field, a row of preset chips:
- Rotation: `0° 45° 90° 180° -45° -90°`
- Scale: `0.5× 1× 1.5× 2×`
- Position: `Center, Top, Bottom`

Tap to instantly set; useful for stylized rounded poses.

- **Files:** `src/ui/NumericField.js`, presets defined per-property in `src/ui/Inspector.js`.
- **Complexity:** **S**.

### 25.3 Custom on-screen keypad

For when text entry *is* needed (e.g., bone name, animation name), provide a 240-px-tall
keypad sheet at the bottom — instead of iOS's variable-height keyboard. Predictable
layout, doesn't reflow the app.

- **Files:** new `src/ui/Keypad.js`.
- **Complexity:** **M**.

---

## 26. Color coding / labels

`03 §7.1` proposes chain colors for bones. Extending to regions / labels / palettes.

### 26.1 Per-bone color override

Each bone: `color: string | null`. Defaults to chain color (computed by the algorithm in
`03 §7.1`). User can override per-bone via Inspector → color swatch. Useful when the user
has a non-humanoid creature (e.g., octopus with 8 arms) where the heuristic palette
collides.

- **Files:** `src/data/schema.js` (`createBone` adds `color`), `src/ui/BoneGizmo2D.js`,
  `src/ui/Inspector.js`.
- **Complexity:** **S**.

### 26.2 Region-inherits-bone-color

A region's halo / outline in Rig/Layout modes colored to match its bound bone's chain
color. Makes "what's bound to what" visible at a glance.

- **Files:** `src/ui/AtlasOverlay.js`, `src/modes/RigMode.js`.
- **Complexity:** **S**.

### 26.3 Bone tagging / labels

Each bone can have arbitrary `tags: string[]` (e.g., `["physics", "expressive", "rare"]`).
Tags filter the bone-tree view (a search box: "show only bones tagged 'physics'").

- **Files:** `src/data/schema.js`, `src/ui/BoneTree.js` (search bar).
- **Complexity:** **S**.

---

## 27. Quick-action overlay

Procreate's "+" floating quick-add button is the most-used UI in the app. MMP has a
floating tool-dock today; replace with a quick-action overlay.

### 27.1 Universal `+` button

Bottom-right floating action button. Always present. Tap → semicircle of options anchored
to the FAB, sized for thumb-reach:

```
                       ┌───────────────┐
                       │ Audio          │
                       └───────────────┘
                  ┌───────────────┐
                  │ Effect          │
                  └───────────────┘
              ┌───────────────┐
              │ Bone            │
              └───────────────┘
          ┌───────────────┐
          │ Part (Draw)     │
          └───────────────┘
      ┌───────────────┐
      │ Image (Import)  │
      └───────────────┘
                                            ╭───╮
                                            │ + │
                                            ╰───╯
```

Contextual: in Parts mode it offers *Part/Image/Sticker/Magic Cut*. In Animate mode it
offers *Animation/Recipe/Effect/Audio/Camera*. Long-press shows secondary options.

- **Files:** new `src/ui/QuickActionFAB.js`, wired into `src/main.js`.
- **Complexity:** **M**.

### 27.2 Paste from clipboard

When the FAB is tapped, check the clipboard for an image (`navigator.clipboard.read`). If
present, the menu's top item changes to *Paste image as part*. Tap → image becomes a new
region pasted at the canvas center.

- **Files:** `src/ui/QuickActionFAB.js`, `src/core/PartFromImage.js`.
- **Complexity:** **M**.

### 27.3 Recent actions

The FAB remembers the user's last 3 invoked actions and shows them as the top 3 quick
options (sized larger), with the full menu below. Saves taps for repetitive workflows
("add bone, add bone, add bone").

- **Files:** `src/ui/QuickActionFAB.js`, localStorage cache.
- **Complexity:** **S**.

---

## 28. Auto-save & versioning

`Persistence.js` writes one project. No history. The user cannot undo across reloads.

### 28.1 Snapshot history

Every N edits (or every 60 s of activity), write a *snapshot* — a full project JSON — to
IDB. Keep the last 20 snapshots, ring-buffer. Plus an *named save* option (the user can
push "Save snapshot as 'Before colour change'").

```
   History panel:
   ┌──────────────────────────────────────────┐
   │  Now  ●●●●●●●●●●●●●●●●●●●●●●  20 saves   │
   │                                          │
   │  → 14:23   Before colour change  [Open]  │
   │    14:20   auto                           │
   │    14:15   auto                           │
   │    14:10   auto                           │
   │    14:00   auto                           │
   │    13:45   Before mirror fix    [Open]   │
   │    ...                                    │
   └──────────────────────────────────────────┘
```

- **User-visible behavior:** Settings → *History* shows the list. Each snapshot has a
  64×64 thumbnail. "Open" reverts the project to that snapshot, putting the *current*
  state into a fresh `auto` entry first (no data loss).
- **Data/state change:** IDB `snapshots` table keyed by `{projectId, timestamp}`.
- **Files:** `src/data/Persistence.js`, `src/data/IDBStore.js`, new
  `src/ui/HistoryPanel.js`.
- **Complexity:** **M**.

### 28.2 Diff view (advanced)

When opening a snapshot, show a side-by-side: *what changed since this snapshot*. Visual
diff of regions added/removed/moved, bones changed, animations modified. Useful for
"what did I accidentally do?".

- **Files:** new `src/core/ProjectDiff.js`, `src/ui/HistoryPanel.js`.
- **Complexity:** **L**. Probably defer.

### 28.3 Auto-save quota guard

`02 §S5` notes the localStorage 5 MB quota dies silently. After migrating to IDB (§15.1),
quota is 50+ MB but eventually fills with snapshot history. Add a *Storage* panel in
Settings: shows current usage, allows manual *Clear old snapshots* and *Clear trash*.

- **Files:** `src/ui/Settings.js`, `src/data/IDBStore.js`.
- **Complexity:** **S**.

---

## 29. Multi-character scenes

`PLAN.md` defers multi-user / collab. But *multi-character* (two rigs on the same canvas)
is single-user and a huge creative unlock.

### 29.1 Multiple atlases per project

Allow `project.characters: Array<{id, name, atlas, regions, bones, skin, animations}>`. A
canvas-level z-order specifies stacking. Each character is independently selectable
(tap a character to "enter" it, with the others greyed out).

```
   Canvas with two characters:
   ┌──────────────────────────────────────────────┐
   │                                              │
   │    ╭──────╮              ╭──────╮            │
   │    │ ◐_◐  │              │ -_-  │            │
   │    │      │              │      │            │
   │    │  /\  │              │  ||  │            │
   │    ╰┬┬─┬┬╯              ╰─┬──┬─╯            │
   │                                              │
   │   Catgirl                  Robot              │
   │   (selected,                                  │
   │   inspector                                   │
   │   shows her)                                  │
   └──────────────────────────────────────────────┘
```

- **User-visible behavior:** the Parts list (or a new *Characters* list) shows each
  character. Tap → that character is active for editing. The rest dim to 50 % opacity.
- **Data/state change:** project schema major rev. Bone IDs / region IDs scoped per
  character.
- **Files:** `src/data/schema.js` (big change),
  `src/state/ProjectState.js` (entire), `src/ui/CharacterList.js`.
- **Complexity:** **L**.

### 29.2 Per-character animation list

Each character has its own animations. A *master timeline* coordinates plays across all
characters with start-time offsets ("Catgirl wave starts at t=0; Robot blink starts at
t=1.2"). Master timeline plays in Animate mode.

- **Complexity:** **L**.

### 29.3 Cross-character bone link

Bone A in character X can have its rotation animated *based on* bone B in character Y
(via a constraint: `{type: 'mirror_rotation', target: 'char_Y.bone_B'}`). Useful for
high-five or hand-holding scenes.

- **Complexity:** **L**. Probably out of MVP.

---

## 30. Sprite sheet input

Many game-asset PNGs are sprite sheets (e.g., 4×8 grid of frames). Today MMP would import
the *whole sheet* as one image, with no per-frame split.

### 30.1 Auto-split a sprite sheet

After loading a PNG, the user can declare *This is a sprite sheet*. Choose rows × cols
(autodetect via alpha edges as a default). Each cell becomes its own region with the
appropriate UV bounds. No mesh density slider (each region is rectangular).

```
   Sprite sheet input:
   ┌──┬──┬──┬──┐         ┌──┐ ┌──┐ ┌──┐ ┌──┐
   │  │  │  │  │         │  │ │  │ │  │ │  │  ← each cell becomes a
   ├──┼──┼──┼──┤  ──▶    └──┘ └──┘ └──┘ └──┘    separately-managed region
   │  │  │  │  │         ┌──┐ ┌──┐ ┌──┐ ┌──┐
   ├──┼──┼──┼──┤         │  │ │  │ │  │ │  │
   │  │  │  │  │         └──┘ └──┘ └──┘ └──┘
   └──┴──┴──┴──┘
```

- **User-visible behavior:** In the import dialog: a checkbox *Treat as sprite sheet* →
  spinbox *Rows × Cols*. Preview shows the split with red gridlines. Confirm → 16 (or
  whatever) regions created.
- **Data/state change:** uses existing `createRegion`.
- **Files:** new `src/core/SpriteSheetImport.js`, `src/main.js` (import flow extension).
- **Complexity:** **S**.

### 30.2 Frame-cycle animation from sprite cells

After sprite sheet import, an action *Animate as frame cycle* creates an animation that
cycles which region is *visible* (using §24.1 `visible` field) over time. Each frame is
shown for 1/fps seconds, all others hidden. Classic frame-by-frame animation on a
skeletal app.

- **User-visible behavior:** import a 4-frame walk cycle → tap *Animate as frame cycle* →
  fps picker (8/12/24) → looping walk animation created.
- **Data/state change:** a per-region `visible` keyframe track.
- **Files:** `src/core/SpriteSheetImport.js`, `src/core/Animation.js` (handle the
  `visible` property in `AnimHelper.apply`).
- **Complexity:** **M**.

### 30.3 Mixed mode: skeletal + frame swap

For the mouth: a "shape swap" approach — one bone (`mouth_shape`), several visible-only
mouth regions. The animation cycles which region is visible based on a phoneme index.
Composes with §8.2 lipsync naturally.

- **Complexity:** **M** (given §30.2 + §8.2).

---

## Prioritization table (all ideas, sorted by leverage)

Leverage rated 1–5 stars based on impact on the "anyone-can-use-it-on-iPad" target.
Phase suggestions align with `PLAN.md`'s three phases. Dependencies listed where a feature
needs another to be useful.

| Idea                                          | Category               | Complexity | Leverage | Phase | Dependencies |
|-----------------------------------------------|------------------------|:----------:|:--------:|:-----:|--------------|
| 13.1 GIF export                               | Export                 | M          | ★★★★★    | 2     | —            |
| 14.3 Native share sheet                       | Sharing                | S          | ★★★★★    | 2     | 13.1         |
| 6.1 Bundled rigged characters (templates)     | Templates              | M          | ★★★★★    | 2     | —            |
| 15.1 Multiple projects in IndexedDB           | Project mgmt           | M          | ★★★★★    | 2     | —            |
| 22.1 "Add a mouth/eye bone?" suggestions      | Inspector intel        | M          | ★★★★★    | 3     | —            |
| 24.1 Lock / hide per region                   | Lock & visibility      | S          | ★★★★★    | 2     | —            |
| 4.1 Onion skinning (before/after ghosts)      | Onion skinning         | M          | ★★★★½    | 3     | —            |
| 2.3 Mirror-aware autorig                      | Mirror                 | M          | ★★★★½    | 2     | 23.1         |
| 18.1 Per-panel `?` button                     | Help & docs            | S          | ★★★★½    | 3     | —            |
| 5.4 Bone tip snap to part centroid            | Snapping               | S          | ★★★★½    | 1     | —            |
| 23.1 Auto-naming bones by position            | Bone rename            | M          | ★★★★½    | 2     | —            |
| 13.7 Aspect ratios + frame range              | Export                 | S          | ★★★★½    | 2     | 13.1         |
| 27.1 Universal `+` quick-action FAB           | Quick-action           | M          | ★★★★½    | 2     | —            |
| 9.1 Spring solver on rigid-parent bones       | Physics                | M          | ★★★★     | 2     | —            |
| 11.1 Animatable camera                        | Camera                 | M          | ★★★★     | 3     | —            |
| 1.1 Marquee / lasso multi-select              | Smart selection        | M          | ★★★★     | 2     | —            |
| 3.1 Named poses (pose library)                | Pose library           | M          | ★★★★     | 3     | —            |
| 25.1 Stepper + drag-to-scrub numeric fields   | Numeric input          | M          | ★★★★     | 1     | —            |
| 2.1 Mirror once command                       | Mirror                 | M          | ★★★★     | 2     | 23.1         |
| 5.1 Centroid alignment snap                   | Snapping               | S          | ★★★★     | 1     | —            |
| 5.2 Rotation snap to 15°                      | Snapping               | S          | ★★★★     | 1     | —            |
| 24.3 Solo mode                                | Lock & visibility      | S          | ★★★★     | 2     | 24.1, 24.2   |
| 28.1 Snapshot history                         | Auto-save              | M          | ★★★★     | 2     | 15.1         |
| 9.2 Auto-detect springy bones                 | Physics                | S          | ★★★★     | 2     | 9.1, 23.1    |
| 14.1 Hash-encoded view-only link              | Sharing                | M          | ★★★★     | 3     | —            |
| 8.1 Audio import + waveform                   | Audio                  | M          | ★★★★     | 3     | —            |
| 20.2 Viewport throttling when idle            | Performance            | S          | ★★★★     | 1     | —            |
| 19.4 Reduced motion                           | Accessibility          | M          | ★★★★     | 1     | —            |
| 6.3 "Surprise me" random template + recipe    | Templates              | S          | ★★★★     | 2     | 6.1          |
| 26.2 Region-inherits-bone-color halo          | Color coding           | S          | ★★★½     | 3     | —            |
| 22.2 "Bind to nearest bone?" suggestion       | Inspector intel        | S          | ★★★½     | 2     | —            |
| 13.2 WebM / MP4 export                        | Export                 | M          | ★★★½     | 2     | —            |
| 1.2 Lasso freehand select                     | Smart selection        | S          | ★★★½     | 2     | 1.1          |
| 12.1 Tint / opacity / brightness animatable   | Layer effects          | M          | ★★★½     | 3     | —            |
| 24.2 Per-bone lock / hide                     | Lock & visibility      | S          | ★★★½     | 2     | —            |
| 4.2 Adjustable ghost count + opacity          | Onion skinning         | S          | ★★★½     | 3     | 4.1          |
| 13.3 PNG sequence export                      | Export                 | S          | ★★★½     | 2     | —            |
| 13.5 Sprite sheet output                      | Export                 | S          | ★★★½     | 3     | —            |
| 17.1 Achievements                             | Gamification           | S          | ★★★½     | 3     | —            |
| 1.4 Select all parts touching this bone       | Smart selection        | S          | ★★★½     | 2     | —            |
| 14.2 QR code preview                          | Sharing                | S          | ★★★½     | 3     | 14.1         |
| 30.1 Auto-split sprite sheet                  | Sprite sheet           | S          | ★★★½     | 2     | —            |
| 15.2 Duplicate / rename / delete (trash)      | Project mgmt           | S          | ★★★½     | 2     | 15.1         |
| 28.3 Auto-save quota guard                    | Auto-save              | S          | ★★★½     | 2     | 15.1         |
| 18.4 Empty-state contextual hint              | Help & docs            | S          | ★★★½     | 2     | —            |
| 7.1 Sticker grid                              | Assets                 | L          | ★★★½     | 3     | —            |
| 21.2 In-app error reporting                   | Diagnostics            | S          | ★★★½     | 2     | —            |
| 2.2 Symmetry: ON mode                         | Mirror                 | M          | ★★★      | 2     | 23.1, 2.3    |
| 19.2 Larger touch target mode                 | Accessibility          | S          | ★★★      | 1     | —            |
| 19.1 Color-blind palette                      | Accessibility          | S          | ★★★      | 2     | —            |
| 23.2 Batch rename via pattern                 | Bone rename            | S          | ★★★      | 3     | 1.1          |
| 25.2 Quick-preset chips                       | Numeric input          | S          | ★★★      | 2     | 25.1         |
| 5.3 Scale snap to integer ratios              | Snapping               | S          | ★★★      | 1     | —            |
| 8.2 Auto-lipsync                              | Audio                  | L          | ★★★      | 3     | 8.1          |
| 10.1 Effect attachments                       | Effects layer          | M          | ★★★      | 3     | —            |
| 17.3 Challenge scaffolds                      | Gamification           | M          | ★★★      | 3     | 6.1          |
| 11.2 Camera presets                           | Camera                 | S          | ★★★      | 3     | 11.1         |
| 22.3 "Make this physics-enabled?"             | Inspector intel        | S          | ★★★      | 2     | 9.1, 9.2     |
| 6.2 Fit-my-image-to-template skeleton         | Templates              | L          | ★★★      | 3     | 6.1          |
| 13.4 Lottie JSON                              | Export                 | L          | ★★★      | 3     | —            |
| 16.1 iCloud Drive sync                        | Cloud sync             | L          | ★★★      | 3     | 15.1         |
| 20.4 Lazy thumbnail generation                | Performance            | S          | ★★★      | 2     | —            |
| 22.4 Auto-bind suggestion banner              | Inspector intel        | S          | ★★★      | 2     | —            |
| 26.1 Per-bone color override                  | Color coding           | S          | ★★★      | 3     | —            |
| 27.2 Paste from clipboard                     | Quick-action           | M          | ★★★      | 2     | 27.1         |
| 27.3 Recent actions                           | Quick-action           | S          | ★★★      | 3     | 27.1         |
| 5.5 Snap toggle UI                            | Snapping               | S          | ★★★      | 2     | 5.1–5.4      |
| 1.3 Tap-and-hold to multi-select              | Smart selection        | S          | ★★★      | 2     | 1.1          |
| 21.1 Anonymous usage counters                 | Diagnostics            | S          | ★★★      | 3     | —            |
| 8.3 Sound effects on keyframes                | Audio                  | S          | ★★★      | 3     | —            |
| 12.3 Drop shadow                              | Layer effects          | S          | ★★★      | 3     | —            |
| 18.3 Glossary                                 | Help & docs            | S          | ★★★      | 3     | —            |
| 12.2 Region blend modes                       | Layer effects          | S          | ★★½      | 3     | —            |
| 10.2 Screen shake                             | Effects layer          | S          | ★★½      | 3     | 10.1         |
| 23.3 Same auto-rename for regions             | Bone rename            | S          | ★★½      | 2     | —            |
| 3.2 Pose interpolation                        | Pose library           | S          | ★★½      | 3     | 3.1          |
| 3.3 Built-in pose pack                        | Pose library           | S          | ★★½      | 3     | 3.1          |
| 17.2 Levels / XP                              | Gamification           | S          | ★★½      | 3     | 17.1         |
| 20.3 Deferred mesh rebuild on density slider  | Performance            | S          | ★★½      | 1     | —            |
| 26.3 Bone tagging / labels                    | Color coding           | S          | ★★½      | 3     | —            |
| 30.2 Frame-cycle animation                    | Sprite sheet           | M          | ★★½      | 3     | 30.1         |
| 4.3 Keyframe-aligned vs uniform onion         | Onion skinning         | S          | ★★½      | 3     | 4.1          |
| 28.2 Diff view                                | Auto-save              | L          | ★★½      | 3     | 28.1         |
| 18.2 "Show me how" mini-recordings            | Help & docs            | M          | ★★½      | 3     | 18.1         |
| 1.5 Vertex weight-threshold select            | Smart selection        | M          | ★★½      | 3     | 1.1          |
| 19.3 VoiceOver / screen reader                | Accessibility          | L          | ★★½      | 3     | —            |
| 25.3 Custom on-screen keypad                  | Numeric input          | M          | ★★½      | 2     | 25.1         |
| 11.3 Multi-shot timeline                      | Camera                 | L          | ★★       | 3     | 11.1         |
| 29.1 Multiple atlases per project             | Multi-character        | L          | ★★       | 3     | 15.1         |
| 16.2 Conflict resolution                      | Cloud sync             | M          | ★★       | 3     | 16.1         |
| 16.3 Quick AirDrop alternative                | Cloud sync             | S          | ★★       | 3     | 14.1, 14.2   |
| 20.1 WebGL2 hardening                         | Performance            | M          | ★★       | 3     | —            |
| 20.6 LBS-on-GPU                               | Performance            | L          | ★★       | 3     | 20.1         |
| 13.6 SVG (single-frame) export                | Export                 | M          | ★★       | 3     | —            |
| 21.3 Send-feedback form                       | Diagnostics            | S          | ★★       | 2     | —            |
| 30.3 Mixed skeletal + frame swap              | Sprite sheet           | M          | ★★       | 3     | 30.2, 8.2    |
| 15.3 Project bundle export / import          | Project mgmt           | S          | ★★       | 2     | 15.1         |
| 15.4 Auto-thumbnail                           | Project mgmt           | S          | ★★       | 2     | 15.1         |
| 19.5 RTL layout                               | Accessibility          | M          | ★★       | 3     | —            |
| 20.5 Mesh buffer pooling                      | Performance            | M          | ★★       | 3     | —            |
| 29.2 Per-character animation list             | Multi-character        | L          | ★★       | 3     | 29.1         |
| 29.3 Cross-character bone link                | Multi-character        | L          | ★★       | 3     | 29.2         |
| 9.3 Per-vertex wobble                         | Physics                | L          | ★★       | 3     | 9.1          |
| 7.2 Auto-snap sticker to face                 | Assets                 | S          | ★★       | 3     | 7.1          |
| 7.3 Bring your own stickers                   | Assets                 | M          | ★★       | 3     | 7.1          |

---

## Notes on what was deliberately omitted

A handful of common ideas were considered and dropped:

1. **AI face generation (input a description, get a character).** Too far from the iPad
   target audience's expectations and a heavy server cost. Defer indefinitely.
2. **Real-time face mocap to drive bones (TrueDepth on iPad).** Already excluded by
   `PLAN.md` out-of-scope. Listed there; not duplicated.
3. **Voice commands ("Make her wave").** Underwhelming UX surface and battery-heavy.
4. **Customisable gestures.** `03 Appendix A` argues against this; we agree.
5. **A "pro mode" tab switcher (toggle the desktop layout back on).** Adds two design
   languages where one will do. The Advanced toggle in §10 of `03` is enough.

These are mentioned only to forestall their being re-proposed by a future agent.

---

*End of extra-ideas brainstorm. The four existing docs remain canonical; this is a list
of candidates for selective adoption beyond the agreed plan.*
