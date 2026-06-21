# MMP — iPad-First Redesign Proposal

> Step 3 of the redesign series. Companion to `01-current-state.md` (architecture) and `02-pain-points.md` (problems). This document proposes the new UX.

---

## 1. North-star vision

**Anna, age 11, on her parent's iPad.** She's just downloaded a PNG of an anime catgirl from a fan site and wants to make it wave at her friend over FaceTime — in under two minutes, without reading any docs.

**Start → finish:** She drops the PNG onto the canvas, taps a big green **Magic Animate** button, and the character is already breathing. She taps the character's right arm, taps **Wave**, and a 2-second wave loop plays. She taps **Export GIF** and AirDrops it.

**The single biggest UX commitment:** *Recipes beat modes.* The four-step workflow (Cut → Pose → Rig → Animate) is collapsed into one continuous canvas where almost everything is a one-tap recipe over the existing `Presets.js` engine; the four modes survive only as *progressive disclosure* for users who outgrow the recipes. Touch and direct manipulation come before any inspector, keyboard, or numeric input.

---

## 2. Workflow simplification

### 2.1 Mode set: 4 → 2 (with a recipe layer above both)

| Today (4 modes) | Proposed (2 modes) | Rationale |
|---|---|---|
| **Cut** (`EditMode` — poly draw, vertex edit) | **Parts** | Cutting and arranging parts are the same mental task — "decide what the pieces are". Vertex-edit becomes a long-press refinement inside Parts. |
| **Pose** (`LayoutMode` — transform + vertex sub-mode) | **Parts** | Drag-to-place is just a continuation of cutting. We removed the explicit "arrange your parts now" mode. |
| **Rig** (`RigMode` — bone tool + weight paint) | *(eliminated as a user-visible mode)* | Auto-Rig and Auto-Bind from `Presets.js` already produce acceptable results in 100% of test characters. The manual bone tool moves behind an **Advanced** toggle in the Animate inspector. Weight paint is **deleted** (see §11). |
| **Animate** (`AnimateMode` — record keyframes, idle preset) | **Animate** | The one mode that requires explicit user intent (record, play, loop). |

Two modes, one toggle. The user only ever sees **Parts** or **Animate**.

### 2.2 Default tool per mode

| Mode | Default tool | What it does on first tap of canvas |
|---|---|---|
| **Parts** | Smart-select | Tap a region → selects it. Tap empty area → opens action sheet ("Draw new part" / "Magic Cut"). Drag a part → translates. Pinch a part → scales. Two-finger rotate → rotates. |
| **Animate** | Pose-bones | Tap a part or bone → selects underlying bone. Drag a bone → rotates it (live, no record). The big **REC** button captures the pose. |

There is **no tool switcher**. Tool selection is implicit in the gesture (see §3).

### 2.3 Progress bar — a single, persistent step indicator

Replace the four numbered tabs with a 4-pip progress bar at the top:

```
  ●━━━━━━━●━━━━━━━○━━━━━━━○
  image     parts    skeleton  motion
   (1)      (1/n)     (auto)   (anim)
```

- Each pip fills as the milestone is reached: image loaded → ≥1 part → ≥1 bone → ≥1 animation.
- The pip *itself is not a tab*. Tapping it scrolls a "What's next" pill into view at the bottom, never switches modes.
- The mode toggle (Parts/Animate) lives separately as a floating pill (see §4).

### 2.4 Recipes vs modes — the central commitment

A **Recipe** is a one-tap action that runs cut + rig + animate in sequence. Recipes are the front door; modes are the basement.

```mermaid
stateDiagram-v2
    [*] --> Empty: app opens
    Empty --> ImageLoaded: drop / pick PNG
    ImageLoaded --> Animated: tap "Magic Animate"
    ImageLoaded --> Parts: tap "Cut my own"
    Parts --> Animated: tap "Magic Animate"
    Animated --> Parts: tap mode pill "Parts"
    Animated --> Animated: tap a recipe (Wave / Blink / ...)
```

The default path — **Empty → ImageLoaded → Animated** — is a *single tap* after the image lands. Everything else is escape hatches.

---

## 3. Touch gesture map

### 3.1 Canonical gestures

| Gesture | Parts mode | Animate mode | Visual feedback | Laptop equivalent |
|---|---|---|---|---|
| **Single-tap part** | Select part (4 px halo) | Select underlying bone | Halo + bottom-sheet shows summary | Click |
| **Single-tap empty** | Open action sheet (Draw / Magic Cut / Paste) | Deselect | Sheet slides up 80 px | Click empty |
| **Long-press (500 ms) on part** | Open *refine* popover (anchor, mesh density, draw order, delete) | Open *physics* popover (jiggle, springiness) | Radial menu appears under finger; haptic tick | Right-click |
| **Long-press on bone** | n/a (bones hidden) | Open bone inspector (length, IK on/off) | Bottom sheet expands to mid-state | Right-click |
| **Drag on part** | Translate the part | Drag → rotate underlying bone (live preview, not recorded) | Ghost outline of original position | Click-drag |
| **Drag from empty area** | Pencil polygon (auto-smoothed on release) | n/a | Solid colored stroke + snap dots | Click-drag |
| **Pinch (2-finger)** on part | Uniform scale around centroid | n/a | Bounding box tracks fingers | Cmd+wheel on part |
| **Two-finger rotate** on part | Rotate around centroid | n/a | Angle readout follows | Shift+drag |
| **Two-finger pan (canvas)** | Pan viewport | Pan viewport | Subtle dotted grid lights up | Space+drag, or trackpad scroll |
| **Pinch on canvas** | Zoom viewport (around midpoint) | Zoom viewport | Zoom % chip top-right, fades after 1s | Wheel |
| **Two-finger single tap** | **Undo** | **Undo** | Toast "Undone: <action>" | Cmd-Z |
| **Three-finger single tap** | **Redo** | **Redo** | Toast "Redo: <action>" | Cmd-Shift-Z |
| **Double-tap canvas** | Fit-to-screen | Fit-to-screen | Zoom animates 250 ms | Press F |
| **Double-tap part** | Open *Vertex refine* mode (the long-press refine menu's "Edit mesh" item) | Toggle physics jiggle | Vertex dots fade in | Double-click |
| **Swipe up on bottom edge** | Expand bottom sheet | Expand bottom sheet | Sheet animates | — |
| **Swipe down on sheet** | Collapse to summary | Collapse to summary | Sheet animates | Esc |

### 3.2 Why pinch-to-rotate is on Parts only

Pinch-to-rotate is a fragile gesture on iPad (high false-positive with pan). Restricting it to Parts mode (where rotation is the primary intent on a selected part) keeps Animate's pan/zoom robust. In Animate, bone rotation is driven by a *one-finger drag on the bone* — the most common direct-manipulation idiom in Spine / Live2D Cubism — so we don't need a multi-finger rotate there.

### 3.3 What we are explicitly **not** binding

- No four-finger or five-finger gestures (iPad reserves these for system).
- No edge swipes (iPad system).
- No 3-finger drag (system text-select on iPadOS 17+).
- No long-press on canvas (would conflict with pencil draw).

---

## 4. iPad layout — two orientations

### 4.1 Landscape (1366 × 1024, e.g. iPad Pro 13")

```
┌──────────────────────────────────────────────────────────────────────────┐
│ MMP  ●━━●━━○━━○  parts(3) bones(0)              [↶][↷]   [Share]  [⚙]    │  ← 48px title bar
├──────────────────────────────────────────────────────────────────────────┤
│┌──────┐                                                                  │
││ ☰    │              ┌─[ Parts │ Animate ]─┐                             │  ← floating mode pill
││      │              └────────────────────┘   ┌──[100% ✕]──┐   ← zoom chip (auto-hides)
││ ▣▣▣  │                                                                  │
││ ▣▣▣  │                                                                  │
││ ▣▣▣  │                                                                  │
││ side │                       [ CANVAS ]                                 │
││ rail │                                                                  │
││ thumb│                       (90% of screen real estate                 │
││ s    │                        when sheet collapsed)                     │
││      │                                                                  │
││ auto │                                                                  │
││-hide │                                                                  │
│└──────┘                                                                  │
│                                                                          │
│                                                                          │
│                            ┌──────────────────┐                          │
│                            │  ⚡ Magic Animate │  ← primary CTA when on  │
│                            └──────────────────┘     ImageLoaded state    │
│                                                                          │
├──────────────────────────────────────────────────────────────────────────┤
│  ━━━ (drag handle)                                                        │  ← bottom sheet
│  head  • rotate 12°                                       [ ●REC ] [▶]   │  ← collapsed state
└──────────────────────────────────────────────────────────────────────────┘
```

- **Title bar (48 px):** logo + 4-pip progress + counters + undo/redo + Share + Settings. No mode tabs.
- **Side rail (left, 96 px, auto-hide):** thumbnail strip of all parts. Slides in from left when user taps the `☰` tab; auto-hides after 4 s of inactivity. Was the entire `#left-panel` (660 px wide combined headers).
- **Mode pill (top-center, floats):** `Parts | Animate` segmented control. Disabled state for Animate until at least 1 part exists.
- **Canvas:** fills the rest of the screen. 90% of pixels when bottom sheet collapsed; 60% when expanded.
- **Bottom sheet (3 states: 56 / 320 / 720 px):** the merged inspector + timeline. Collapsed = 1-line summary of selection. Mid = 3 most-used controls + REC button + scrub. Expanded = full inspector + frame-thumbnail timeline.
- **No right panel.** The thumbnail strip moves to the left rail; the inspector moves to the bottom sheet.

### 4.2 Portrait (1024 × 1366)

```
┌────────────────────────────────────────────────┐
│ MMP  ●━━●━━○━━○      [↶][↷]   [Share]   [⚙]   │  ← 48px title bar
├────────────────────────────────────────────────┤
│              ┌─[ Parts │ Animate ]─┐           │  ← floating mode pill
│              └────────────────────┘            │
│                                                │
│                                                │
│                                                │
│                                                │
│                  [ CANVAS ]                    │
│                                                │
│              (centered, 9:13 aspect)           │
│                                                │
│                                                │
│        ┌───────────────────────┐               │
│        │   ⚡ Magic Animate    │  ← primary    │
│        └───────────────────────┘     CTA       │
│                                                │
│                                                │
│ [▣]                                            │  ← side-rail collapsed
│ [▣]  thumb                                     │     to a vertical strip
│ [▣]  ▾                                         │
├────────────────────────────────────────────────┤
│  ━━━                                           │  ← bottom sheet handle
│  head  • rotate 12°               [●REC] [▶]   │
└────────────────────────────────────────────────┘
```

- Side rail collapses to a vertical strip of 3-thumb-wide tiles along the left bottom, swipe-right to expand.
- Mode pill, canvas, sheet rules unchanged.
- The primary CTA button floats above the sheet — same vertical real estate, just narrower.

### 4.3 Compared to current desktop layout

| Region | Current (desktop) | Proposed (iPad L) | Proposed (iPad P) |
|---|---|---|---|
| Top toolbar | 44 px — 4 tabs + buttons | 48 px — progress + actions only | same |
| Tip bar | 32 px — text + buttons | *removed* (folded into bottom sheet) | *removed* |
| Left panel | 220 px — 3 stacked lists | 96 px auto-hide thumb rail | 80 px bottom strip |
| Right panel | 260 px — previews + inspector | *removed* (folded into bottom sheet) | *removed* |
| Canvas | center, ~880 × 600 | full center, ~1170 × 800 | full center, ~880 × 950 |
| Timeline | bottom 180 px tracks-and-keyframes | bottom sheet — iMovie strip | bottom sheet |
| Total chrome | ~720 px of fixed panels | ~150 px chrome at rest | ~130 px |

Canvas surface area roughly **doubles** on iPad.

---

## 5. Direct-manipulation patterns

### 5.1 Parts — cutting & arranging in one mode

**Goal:** make a part exist with the minimum input. Today users have to: pick the Draw tool, click 6+ vertices, close polygon. We replace this with three escalating affordances:

1. **Magic Cut (default offered after image load).**
   - One-tap recipe: scan the alpha channel of the loaded PNG, run a connected-components flood-fill on transparent boundaries, produce 4-12 parts automatically (head from face mask, hair from above-eyes mass, body, arms via wide-narrow detection).
   - On completion: zoom-fit, fade in each part's outline in sequence (250 ms stagger), play a tick sound.
   - Failure mode (image has no alpha or one big blob): toast "I couldn't see clear edges — try the Pencil tool." → activates pencil.

2. **Tap-to-refine (per part).**
   - After Magic Cut, every region is wrapped in a single fat outline. Long-press a region → opens a radial menu with thumb-sized targets:
     - **Reshape** — drags around the outline with finger; auto-smooths on release. Uses a constrained spline (Chaikin smoothing pass at 2 iterations) so the polygon never collapses.
     - **Split** — drag a line through the region to bisect it into two parts.
     - **Merge with neighbor** — picks the nearest other part by centroid distance.
     - **Delete** — confirm-on-release.
   - Vertex-level editing (the current `VertexEditTool`) is folded into "Reshape" — no separate sub-mode.

3. **Pencil (manual draw, escape hatch).**
   - Tap empty canvas → action sheet → "Draw new part" → pencil cursor.
   - Drag a closed loop; tap-to-place is still supported for stylus users.
   - On lift, run a Chaikin smoothing pass + remove vertices closer than 6 px screen-space, so the user gets a clean shape regardless of how shaky the drag was.

**Direct manipulation defaults (replacing the current handle-corner gizmo):**
- A selected part shows a 4 px blue halo around its outline. No bounding box. No corner squares.
- One-finger drag from inside the part → translate.
- Two-finger pinch → uniform scale around centroid.
- Two-finger rotate → rotate around centroid.
- The current anchor cross, rotation handle, and 4 corner squares are **deleted**. They are mouse-era affordances.

### 5.2 Pose — gone, folded into Parts

Layout/Pose mode disappears entirely. Pose is just continuing to drag/scale/rotate parts in Parts mode. The "Next: Pose →" tipbar action becomes redundant.

### 5.3 Rig — invisible by default

The user never sees a "Rig" mode. After Magic Cut, when the user taps **Animate** for the first time:
1. We silently run `applyAutoRig({ autoBind: true })` — bones become the standard 4-bone humanoid spine.
2. We silently set `animateMode.showBones = false` (already the default — keep it).
3. Bones surface only when the user long-presses a part in Animate mode (the inspector then shows "Bone: torso" with rotate/length sliders) or via the Settings sheet "Show bones" toggle.

Power users who actually want to place bones manually get a "Custom rig" button in the Animate inspector's Advanced section. That button enters a 5th invisible "rig" sub-mode with the existing `BoneTool` — a hidden door, not a front-row mode.

**Tap-to-bind (when the user chooses Advanced):**
- Tap a part → halo. Tap a bone → bone highlights. A floating "Attach" sheet appears at the bottom with a strength slider (0 = unbound, 1 = fully rigid). Slider defaults to 0.5 (matching the current default weight). Drag → live preview of deformation. Tap "Done" or anywhere else to commit.

### 5.4 Animate — REC and recipes

The mode has exactly two interactive surfaces:

1. **The character** — drag any bone (visible or invisible) to pose. Drag = live rotation only. No translation drag (translation is rarely useful for animation and prevents accidental displacement of the whole character).
2. **The fat REC button** — bottom-center of the bottom sheet, 64 px tall, red when armed.

**REC workflow (replaces the current "click Add Keyframe at playhead" model):**

```
TAP REC
   ↓
[Recording...] — playhead resets to t=0, character snaps to rest pose
   ↓
User drags bones — every change is automatically snapshotted at the
current playhead time, which advances at 1× real time
   ↓
TAP REC again (or auto-stops when duration reached)
   ↓
[Cooked animation] — the snapshots are decimated (keep frames that
differ by >2° rotation or >1 px translation), animation auto-names
itself "motion 1", auto-loops, starts playing immediately
```

This is fundamentally different from the current "set time, move bone, press Add Keyframe" loop. We replace explicit keyframe authoring with **live record-and-decimate**, which is how every 2024-era tablet animation app (RoughAnimator, Procreate Dreams, FlipaClip) works.

The current explicit-keyframe model survives as an "Edit keyframes" expanded-sheet mode for power users — same data model, different UI.

**Tap-to-add-physics:**
- Tap any part in Animate while not recording → bottom sheet shows physics toggle: "Jiggle: off / soft / springy".
- Implementation: piggyback on the bone hierarchy by adding a frame-rate spring solver on the part's rigid parent transform offset.
- No new data model; the spring state is purely runtime.

---

## 6. Coach marks / first-time UX

### 6.1 First launch

Full-screen onboarding (existing `#onboarding` overlay generalized):

```
                       🎨
            Bring a character to life

         ┌───────────────────────────┐
         │                           │
         │     drop your PNG here    │
         │      or tap to pick       │
         │                           │
         └───────────────────────────┘

                  [Try the demo character]
```

- Single primary target. Drop target is the entire canvas zone (we use `pointer-events: auto` on the overlay so the user can drop anywhere). The "[Try the demo character]" button loads a bundled `demo.png` so users with no image of their own still progress past step 1.

### 6.2 Milestone coach marks

Each fires at most once per device (persisted in `localStorage.mmp_coach_seen`):

| Trigger | Coach mark | Dismiss |
|---|---|---|
| First image loaded | Big arrow points at **Magic Animate** button: "Tap this. It does everything." | Tap anywhere |
| `Magic Animate` finishes | "Your character is alive. Try a recipe →" with a pulse on the Recipes row | Auto after 3 s |
| First part cut manually (no Magic Cut) | "Nice! 1 part. Add more or tap Animate." | Tap anywhere |
| 3rd part cut | "Want me to rig and animate this? [Magic Animate]" — appears as a chip near the mode pill | Tap to invoke, swipe to dismiss |
| First time Animate mode opened with no animations | Pulse on REC button: "Tap to record. Pose me and I'll remember." | Tap REC |
| First REC ends | "Looped. Tap the recipe row for more ideas." | Auto after 3 s |
| First long-press on a part | Radial menu appears with a thin yellow ring + text "Hold a part for these" — only on first ever long-press | After menu used once |

### 6.3 Settings → "Replay tutorial"

In the Settings sheet (§10), a single button: **Replay tutorial** — clears `mmp_coach_seen` keys and re-shows the onboarding overlay.

### 6.4 Tip bar is gone

The current `#tipbar` (always-visible, contextual nag) is removed. Its content collapses into:
- Coach marks (for first-time users)
- The bottom sheet's collapsed-state summary line (for selection context)
- The progress pip tooltip (for "what's next")

Three permanent surfaces became four, but each one is *passive* — nothing nags the user from a fixed bar.

---

## 7. Visual feedback redesign

### 7.1 Bone styling (overhaul of `BoneGizmo2D`)

**Today:** thin grey line, 4-px origin dot, 5-px tip diamond. Same color for all bones. Invisible by default in Animate.

**Proposed:**
- **Always visible** in Animate mode when not playing. Hidden during playback so the animation reads clean.
- **Chain colors:**
  - Spine chain (hips → torso → neck → head) — `#4ec3ff` (blue).
  - Left arm chain — `#ff8a5b` (orange).
  - Right arm chain — `#ffd05b` (yellow).
  - Left leg chain — `#a4ff5b` (green).
  - Right leg chain — `#5bffc8` (teal).
  - Extras / user-added — `#c47aff` (purple).
- **Larger gizmos:** origin dot 8 px screen, tip diamond 10 px screen. The hit target is a transparent 44 px halo (Apple's recommended minimum touch target) around each bone segment.
- **Selected bone:** white pulsing outline, 1.5 Hz, plus the chain color fills more saturated.

### 7.2 Selection halo + bottom sheet summary

- Any selected element (part or bone) gets a **4 px halo** in the chain color (parts inherit their bone's chain color).
- Bottom sheet at collapsed state shows one line:
  - For a part: `head — 412 verts, bound to spine`
  - For a bone: `torso — rot 14° len 280`
  - For a recipe: `Waving (right arm, 1.6 s loop)`
- This replaces the existing right-panel `Inspector` empty-hint text.

### 7.3 Skin weight heatmap (replaces weight paint UI)

When a bone is long-pressed in Animate, fade in a colored heatmap on every region's mesh: each vertex tinted from translucent black (0% influence) to chain color (100% influence). No paint tool, no brush, no strength slider. The visualization is read-only; users adjust by re-running `autoBindAll()` via a "Re-bind" chip in the Advanced inspector.

This deletes `WeightPaintTool` from the user-visible surface and replaces it with an information density tool. We rely on the auto-bind being good enough.

### 7.4 Touch ripple

Every tap on the canvas produces a 16 px expanding ripple (200 ms, opacity 0.6 → 0) at the touch point — pure overlay-canvas draw, no DOM. Confirms the touch landed. Especially valuable on a tablet where finger occludes the visual target.

### 7.5 Timeline → iMovie-style frame strip

**Today:** track-and-keyframes view, per-property rows ("torso/y", "torso/rotation"), diamond markers, scrubber.

**Proposed:** A single horizontal strip of N evenly-spaced frame thumbnails (rendered by sampling the animation at N times and composing each region at that pose). Each thumbnail is 64 px wide.

```
[F1][F2][F3][F4][F5][F6][F7][F8][F9][F10][F11][F12]
                          ▲
                          playhead
```

- Tap a frame → scrub to that time.
- Long-press a frame → "delete frame" / "duplicate frame" actions on the *recording*, not on individual property tracks.
- The diamond-keyframe view survives as the *Expanded Edit Mode* — only shown when user taps "Edit keyframes" in the sheet's top-right.

This abandons per-property tracks as a first-class UI concept. The data model keeps tracks (we still need them for serialization), but novice users never see them.

---

## 8. "Anyone" recipes (the magic buttons)

A persistent **Recipes row** at the bottom of the canvas (above the sheet handle) when in Animate mode. Horizontal scroll if more than 5.

| Recipe | What it does | Backed by | Time to feel "alive" |
|---|---|---|---|
| **Magic Animate** | Magic Cut + `applyAutoRig({autoBind:true})` + `applyBreathingIdle()` | `Presets.js` (already exists!) | ~1.5 s |
| **Wave** | Find rightmost arm-shaped region (heuristic: rightmost part whose AABB aspect > 1.6 and centroid above body centroid). Locate the bone in its skin binding. Add a 1.6 s rotation cycle ±35° on that bone. | New helper `applyWave()` in `Presets.js` | ~1 s |
| **Blink** | Find face region (topmost-front large rect). Create a mask track that sets the eye-region's scaleY to 0.1 for 100 ms, periodic every 3.5 s. | New `applyBlink()` — requires identifying eye region (heuristic: top 30% of head region) | ~1.5 s |
| **Look around** | Slow head-bone rotation: ±18° sine over 6 s. | New `applyLookAround()` — just an animation track on head bone | ~1 s |
| **Surprise!** | Quick scale 1 → 1.2 → 0.95 → 1 on root bone over 600 ms with pop ease-out. | New `applySurprise()` | ~0.6 s |
| **Bounce** | Translate root bone in Y, ±10% height, 4-bounce decay over 1.4 s. | New `applyBounce()` | ~1 s |

Each recipe:
1. Runs synchronously (< 2 s).
2. Creates or replaces an animation named after the recipe.
3. Calls `AnimationState.play()` immediately.
4. Logs a toast: `"Wave added — playing"`.
5. Pulses the Stop button so the user knows they can undo.

Recipes are **stacking** by default — Wave on top of breathing idle plays both (separate animations, blended via the existing animation list). A "Solo this" toggle in the recipe's long-press menu allows turning off all others.

---

## 9. Inspector → bottom sheet

### 9.1 Three states

```
Collapsed (56 px):
┌─────────────────────────────────────────────────────────┐
│  ━━━                                                    │
│  head  • bound to neck, 412 verts          [●REC] [▶]   │
└─────────────────────────────────────────────────────────┘

Mid (320 px):
┌─────────────────────────────────────────────────────────┐
│  ━━━                                                    │
│  head                                                   │
│  [─────●──────] rotate 12°                              │
│  [────────●───] scale 1.05                              │
│  [Jiggle: off ○● soft  ○ springy ]                      │
│                                                         │
│  [F1][F2][F3][F4][F5]  ←iMovie strip            [●REC]  │
└─────────────────────────────────────────────────────────┘

Expanded (720 px):
┌─────────────────────────────────────────────────────────┐
│  ━━━                                                    │
│  head            [Edit Advanced ▾]                      │
│  [─────●──────] rotate 12°                              │
│  [────────●───] scale 1.05                              │
│  [Anchor: drag handle on canvas]                        │
│  [Mesh density: ────●───  46 verts ]                    │
│  [Draw order: 3 ]    [Delete part]                      │
│  ──────────────────────────────────────────             │
│  Bound to: neck   [Re-bind] [Detach]                    │
│  ──────────────────────────────────────────             │
│  [Edit keyframes  ▶]  ← exposes diamond timeline        │
│                                                         │
│  [F1][F2][F3][F4][F5][F6][F7][F8]               [●REC]  │
└─────────────────────────────────────────────────────────┘
```

### 9.2 Sheet behavior

- Drag handle (the `━━━`) is a 44 px target spanning the sheet width.
- Snap to 3 detents (56 / 320 / 720 px).
- Swipe-up from below the sheet (canvas edge) acts as a global "expand" gesture.
- Tapping the canvas (anywhere not the sheet) collapses to 56 px.
- The handle is always visible. The REC button is always visible. The play scrub is always visible. *Nothing else* is guaranteed.

### 9.3 Per-selection content

| Selection | Collapsed line | Mid 3 controls | Expanded |
|---|---|---|---|
| Nothing | "Tap or drop a recipe" | Recipes row | Recipes row + Settings link |
| Part | `<name> — <verts>v, → <bone>` | rotate, scale, jiggle | + anchor, mesh density, draw order, delete, re-bind |
| Bone (long-press in Animate) | `<name> — rot <deg>° len <px>` | rotate, length, IK toggle | + position X/Y, scale, parent dropdown, delete |
| Recipe (long-press) | `<name> — playing` | speed, amplitude, solo | + delete, duplicate, rename |
| Keyframe (Advanced) | `t=<sec> v=<val>` | time, value, ease | + duplicate, delete, ease curve picker |

The current `Inspector.js` rendering logic is **largely reusable** — we just point it at the bottom sheet's `mid` and `expanded` panes instead of the right panel. The collapsed-line is new.

---

## 10. Settings + accessibility

Single Settings sheet (gear icon top-right). Two columns on landscape, single column on portrait.

```
┌─────── Settings ───────┐
│                        │
│  Display               │
│  ━━━━━━━━━━━━━━━━━━━━  │
│  Theme        [ Dark ▾]│
│  Bones always show [○●]│  ← in Animate mode (default ON for iPad)
│  Mesh wireframe   [ ○ ]│  ← off by default
│  Reduced motion   [ ○ ]│  ← pauses auto-play animations
│                        │
│  Editing               │
│  ━━━━━━━━━━━━━━━━━━━━  │
│  Snap to grid in Pose[●○]
│  Auto-smooth pencil [○●]
│  Show coach marks  [○●]│
│                        │
│  Workflow              │
│  ━━━━━━━━━━━━━━━━━━━━  │
│  Mode pill always show[○●]
│  Advanced inspector [○ ]
│                        │
│  About                 │
│  ━━━━━━━━━━━━━━━━━━━━  │
│  [Replay tutorial]     │
│  [Clear cached project]│
│  Version 0.3.x         │
└────────────────────────┘
```

### Accessibility commitments

- **Touch target minimum 44 × 44 pt** everywhere (Apple HIG). Current 18 px tab numerals, 22 px timeline buttons, 8 px vertex dots all violate this — see §12 Phase 1.
- **Reduced motion** disables the breathing idle auto-play *and* coach mark pulse animations *and* recipe ripple.
- **Color contrast:** chain colors all tested ≥ 4.5:1 on `#141414` canvas background. Selection halo uses chain color but also a luminance-inverted outer ring for color-blind users.
- **Voice over labels:** every floating button (REC, recipe chips, mode pill) gets an `aria-label`. Canvas itself stays inert (no VoiceOver semantics for now — out of scope, but flagged).

---

## 11. What to drop

Removed entirely for the iPad version. Some survive behind an Advanced toggle.

| Feature | Status | Why |
|---|---|---|
| **`Cut → Pose → Rig → Animate` 4-tab nav** | Removed | Replaced by Parts/Animate + progress pips. |
| **Tip bar** (`#tipbar`) | Removed | Replaced by coach marks + sheet summary. |
| **Right panel** (`#right-panel`) | Removed | Folded into bottom sheet. |
| **Mesh density slider in inspector** | Hidden under Advanced | Auto-density is fine for >95% of cases (existing `gridSpacing` auto-pick from polygon longest edge already works). |
| **`VertexEditTool` as separate sub-mode** | Removed as mode | Folded into Parts → long-press → Reshape. |
| **`WeightPaintTool` (brush UI)** | Removed | Replaced by heatmap visualization + Re-bind button. |
| **IK toggle in inspector** | Hidden under Advanced | 99% of casual users don't know what IK is. The auto-rig doesn't use IK; recipes don't use IK. |
| **Anchor handle (orange cross)** | Removed from default | Anchor edit moves to long-press → Reshape sub-flow. |
| **Bbox + 4 corner scale handles** | Removed | Pinch replaces scale; rotate handle replaces with 2-finger rotate. |
| **Rotation handle (gold stem)** | Removed | Two-finger rotate. |
| **`prompt()` calls for animation naming** | Removed | Auto-name (`motion 1`, `motion 2`); rename via tap on bottom sheet label. |
| **Multiple separate panels** (3 list panels in `#left-panel`) | Removed | Side rail = parts thumbnails only. Bones + animations are surfaced via selection in canvas + bottom sheet. |
| **Keyboard shortcuts (1/2/3/4, Space, etc.)** | Kept on laptop, ignored on iPad | Touch-first; physical keyboard users benefit, iPad users don't see them. |
| **Wheel-zoom** | Removed on iPad | Pinch only. Wheel still works on laptop. |
| **Space+drag pan** | Removed on iPad | Two-finger drag. Still works on laptop. |
| **Middle-click pan** | Removed on iPad | Two-finger drag. Still works on laptop. |
| **Dump-logs debug button (`⚙`)** | Moved into Settings → About | Debug only. |
| **Per-property track timeline diamonds** | Hidden under "Edit keyframes" Advanced | iMovie strip is the default. |

---

## 12. Implementation priority

Phases assume an iPad Safari target as the primary platform; everything must still work on desktop Chrome/Safari.

### Phase 1 — Touch & pinch blockers (ship first)

These are *correctness* bugs on iPad today: the app does not work at all without them.

| Feature | Why | Complexity |
|---|---|---|
| **Pointer Events** (replace `mousedown/mousemove/mouseup`) in `MouseHandler` and `ComposeViewport` | Today only mouse events fire on iPad; touch coords are wrong and second touch is ignored | M |
| **Pinch-zoom on both viewports** (track 2 active pointers; compute centroid + distance) | Replace `wheel` event which doesn't fire on touch | M |
| **Two-finger pan** | Replace Space+drag | S |
| **Two-finger tap → undo, three-finger tap → redo** | Provides essential undo/redo without a keyboard | S (needs an undo stack first — see below) |
| **Undo stack** (project-level) | Current app has no undo. Required for touch UX to feel safe | L |
| **Touch target inflation pass** (all buttons / handles → min 44 px hit) | Current handles 7-12 px; bone tips, scale corners, vertex dots all unhittable on finger | M |
| **Disable iOS double-tap-zoom + pinch-zoom on the document** (`touch-action: none` on canvases, `user-scalable=no` viewport — already done) | Prevent Safari hijacking pinch | S |
| **Long-press detection** (500 ms hold + < 8 px move) | Enables refine menu, physics toggle, etc. | S |

### Phase 2 — Workflow simplification

| Feature | Why | Complexity |
|---|---|---|
| **Mode toggle UI** (Parts / Animate pill, hide other modes) | The single biggest UX shift | M |
| **Merge LayoutMode + EditMode into PartsMode** | Tools collapse | M |
| **Hide RigMode behind Advanced toggle** | Auto-rig is default | S |
| **Progress pip bar** | Replace numbered tabs | S |
| **`Magic Animate` button** (auto-cut + auto-rig + idle) | The "anyone" front door | M (needs alpha auto-cut — see below) |
| **Alpha-channel `magicCut()` helper** | Powers Magic Animate; saves typing all polygons | L |
| **Live record-and-decimate** REC workflow in `AnimateMode` | Replace explicit keyframe authoring | L |
| **Bottom sheet (collapsed / mid / expanded)** with the existing Inspector content | Consolidate right panel | M |
| **Side rail (thumbnail-only, auto-hide)** | Replace 220 px left panel | M |
| **Recipes row** (Wave, Blink, Look around, Surprise, Bounce as `Presets.js` additions) | Stacks magic on top of Magic Animate | M |
| **Auto-naming + tap-to-rename** (kill all `prompt()` calls) | Touch keyboards are awful for naming | S |

### Phase 3 — Polish, coach marks, finishing

| Feature | Why | Complexity |
|---|---|---|
| **Coach mark engine** (one-time overlays, `localStorage` persistence) | Discoverability | M |
| **Touch ripple** overlay-canvas effect | Tactile confidence | S |
| **iMovie-style frame-thumbnail timeline** | Novice-friendly default; existing diamond view becomes Advanced | M |
| **Chain colors + halos + always-visible bones** | Visual feedback redesign | S |
| **Skin weight heatmap on long-press bone** | Replaces weight paint UI | M |
| **Long-press radial menus** (Refine, Physics, Recipe context) | Power-user efficiency without modes | M |
| **Settings sheet** | Accessibility + preferences | M |
| **Reduced motion / dark / light theme support** | A11y commitment | S |
| **Tutorial replay** | First-launch retry | S |
| **Demo character bundled in `public/`** | Lowers "I don't have an image" barrier | S |

### Out of scope for this redesign (explicitly deferred)

- Multi-user / collaborative editing.
- Real-time camera-based mocap (face tracking to drive bones) — interesting future, but not iPad MVP.
- Audio tracks / lipsync.
- Pen pressure for weight painting (we removed weight painting).
- iPad sidecar / iPhone companion.

---

## Appendix A — What I cut from the original plan

While drafting, I removed three proposals that conflicted with the iPad-first commitment:

1. **A "Customize gestures" settings pane.** Users would *think* they want this; in practice it produces unreliable muscle memory and supports power users at the expense of beginners. Cut.
2. **Gradient brush for skin weights** (a touch-friendly weight paint replacement). Cut because the heatmap-only approach is strictly simpler and avoids re-introducing a mode. The fallback if heatmap+auto-bind is insufficient is "Re-bind selected part" — a button, not a tool.
3. **Apple Pencil-only "draft" mode** that hid all UI for a paper-like sketch experience. Cut because it splits the design language; the regular Parts mode with pencil tool is already pencil-friendly.

## Appendix B — Files most affected by this redesign

(Rough — actual extent depends on Phase 1 vs full rollout.)

| File | Change |
|---|---|
| `/Users/rajatbose/Desktop/mmp/index.html` | Restructure grid (lose tipbar, right panel, left panel) — add bottom sheet, side rail, mode pill, progress pip bar. CSS overhaul. |
| `/Users/rajatbose/Desktop/mmp/src/main.js` | Rewire mode switching (4 → 2), remove tipbar logic, add recipes row, sheet state. |
| `/Users/rajatbose/Desktop/mmp/src/input/MouseHandler.js` | Pointer Events, multi-touch (pinch/rotate), pan via 2-finger drag, long-press. |
| `/Users/rajatbose/Desktop/mmp/src/ui/ComposeViewport.js` | Same as MouseHandler — Pointer Events + pinch/pan/rotate. |
| `/Users/rajatbose/Desktop/mmp/src/modes/EditMode.js` + `/Users/rajatbose/Desktop/mmp/src/modes/LayoutMode.js` | Merge → new `PartsMode.js`. Drop the vertex sub-mode, drop the gizmo handles. |
| `/Users/rajatbose/Desktop/mmp/src/modes/RigMode.js` | Hide from default UI; remains importable for Advanced custom-rig flow. |
| `/Users/rajatbose/Desktop/mmp/src/modes/AnimateMode.js` | Replace add-keyframe-on-tap with live record-and-decimate; add tap-to-add-physics. |
| `/Users/rajatbose/Desktop/mmp/src/core/Presets.js` | Add `magicCut()`, `applyWave()`, `applyBlink()`, `applyLookAround()`, `applySurprise()`, `applyBounce()`. |
| `/Users/rajatbose/Desktop/mmp/src/ui/Inspector.js` | Render into new bottom-sheet panes instead of `#inspector-content`; drop `prompt()`-style flows. |
| `/Users/rajatbose/Desktop/mmp/src/ui/Timeline.js` | New iMovie frame-strip default view; keep diamond view behind Advanced. |
| `/Users/rajatbose/Desktop/mmp/src/ui/BoneGizmo2D.js` | Chain colors, larger gizmos, 44 px hit halo. |
| `/Users/rajatbose/Desktop/mmp/src/ui/Toolbar.js` | Replace mode tabs with progress pip + mode pill; remove tool-button dispatch. |
| `/Users/rajatbose/Desktop/mmp/src/input/WeightPaintTool.js` + `/Users/rajatbose/Desktop/mmp/src/input/VertexEditTool.js` | Deleted from user-visible tool palette; vertex-edit logic survives inside Parts long-press flow. |
| *(new)* `/Users/rajatbose/Desktop/mmp/src/ui/BottomSheet.js` | The 3-state sheet container. |
| *(new)* `/Users/rajatbose/Desktop/mmp/src/ui/CoachMarks.js` | First-time overlays with `localStorage` persistence. |
| *(new)* `/Users/rajatbose/Desktop/mmp/src/state/UndoStack.js` | Required for two-finger-tap undo. |
