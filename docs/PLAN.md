# MMP iPad-First UX Plan

> **Goal:** make MMP so simple that anyone can open it on an iPad and animate an anime character end-to-end.
>
> **Status:** planning only — no code has been changed. This document is the index over the three section documents below.

| # | Section | Doc | Purpose |
|---|---|---|---|
| 1 | Current state | [`01-current-state.md`](./01-current-state.md) | What exists today: layout, modes, interactions, helpers, shortcuts |
| 2 | Pain points & fallacies | [`02-pain-points.md`](./02-pain-points.md) | 75 ranked findings: where iPad breaks, where users get stuck |
| 3 | iPad-first redesign | [`03-redesign-proposal.md`](./03-redesign-proposal.md) | Opinionated proposal: 2 modes, recipes, bottom sheet, gestures, mockups |

---

## Executive summary

MMP today is a competent desktop tool with four modes (Cut → Pose → Rig → Animate) and a generous set of auto-helpers (Auto-Rig, Auto-Bind, Breathing Idle, mesh density, auto-save). Almost none of it works on an iPad: the entire input model is wheel + middle-click + Space-drag + 7-pixel handles, none of which a finger can touch. The redesign collapses to **two visible modes (Parts / Animate)**, hides the rest behind an Advanced toggle, replaces explicit keyframe authoring with **live "REC and decimate"**, and ships **one-tap "recipes" (Magic Animate, Wave, Blink, Look around)** that run the full cut → rig → animate pipeline in one button.

---

## The five highest-leverage moves

These are the changes with the largest "anyone-can-use-it" impact relative to effort. Pulled from the three docs.

| Rank | Move | Source | Why it matters |
|---|---|---|---|
| 1 | **Pointer Events + multi-touch in `MouseHandler` and `ComposeViewport`** (pinch zoom, two-finger pan, long-press) | 02 §T1–T5, S1–S3 / 03 Phase 1 | App is literally non-functional on iPad without this — every other improvement is downstream |
| 2 | **Magic Animate recipe** (auto-cut from alpha → auto-rig → idle, one button) | 02 §D9, W1 / 03 §1–2, §8 | Collapses 4 modes × N taps into one button for the target user; ~80 % of plumbing already exists in `Presets.js` |
| 3 | **Four modes → two modes (Parts / Animate)** with progress pips replacing the tab bar | 02 §W1–W2 / 03 §2 | Pose & Rig blur together for beginners; merging removes the entire "what mode am I in" problem |
| 4 | **Bottom sheet replaces left + right panels** (three detents: 56 / 320 / 720 px); inspector + timeline fold inside | 02 §Density / 03 §4, §9 | Roughly doubles canvas surface area on iPad; gives a single, predictable place to look for context |
| 5 | **Undo stack + two-finger-tap undo / three-finger-tap redo** | 02 §general / 03 Phase 1 | No undo exists today; this is a safety prerequisite for direct manipulation on touch (users WILL fat-finger) |

---

## Severity heat-map (from §02)

```
Blocker    ████████░░  9
High       ████████████████████████████░░  28
Medium     ██████████████████████████░░  25
Low        █████████████░  13
```

All 9 blockers are touch / Safari foundation issues. **Until they're fixed, nothing else in the plan is testable on iPad.** They cluster in `MouseHandler.js`, `ComposeViewport.js`, and `index.html:5` (the viewport `<meta>`).

---

## Phased roadmap

Three phases, each independently shippable.

### Phase 1 — Make it work on iPad at all (Blockers)

| Item | File(s) | Complexity |
|---|---|---|
| Pointer Events rewrite | `src/input/MouseHandler.js`, `src/ui/ComposeViewport.js` | M |
| Pinch zoom (2-pointer centroid + distance) | same | M |
| Two-finger pan | same | S |
| Long-press detection (500 ms hold, < 8 px movement) | same | S |
| `touch-action: none` on canvases + lock viewport (`user-scalable=no`) | `index.html:5`, canvas CSS | S |
| Inflate every touch target to ≥ 44 pt (handles, dots, chips, tab buttons) | `index.html` CSS + handle constants in `LayoutMode.js`, `BoneTool.js`, `VertexEditTool.js`, `Timeline.js` | M |
| Project-level undo stack | new `src/state/UndoStack.js` | L |
| Two-finger-tap undo, three-finger-tap redo | input handlers | S |
| `localStorage` quota notification (visible toast instead of silent disable) | `src/data/Persistence.js:40-43` | S |

**Exit criterion:** A first-time user can import a PNG on an iPad and pan/zoom/select on the canvas without ever wishing for a keyboard or wheel.

### Phase 2 — Workflow simplification

| Item | File(s) | Complexity |
|---|---|---|
| Merge `EditMode` + `LayoutMode` → new `PartsMode` | `src/modes/PartsMode.js` (new); delete merged ones from default surface | M |
| Hide `RigMode` from default UI; keep accessible via Advanced toggle | `src/modes/RigMode.js`, `src/main.js` | S |
| Replace 4 tabs with **progress pip bar** (Image → Parts → Skeleton → Motion) | `src/ui/Toolbar.js`, `index.html` | S |
| **Magic Animate** recipe | `src/core/Presets.js` (`magicAnimate()` orchestrator) | M |
| **Alpha-channel `magicCut()`** auto-part detection | `src/core/Mesh.js` or new file | L |
| **Live record-and-decimate** REC button in Animate | `src/modes/AnimateMode.js` | L |
| Bottom sheet container (3 detents) hosting Inspector + Timeline | new `src/ui/BottomSheet.js`, `src/ui/Inspector.js`, `src/ui/Timeline.js` | M |
| Side rail = thumbnail-only auto-hide Parts list | `src/ui/RegionList.js`, `src/ui/RegionPreview.js` | M |
| Recipes row (Wave, Blink, Look around, Surprise, Bounce) | `src/core/Presets.js` extensions | M |
| Auto-name animations, tap-to-rename | `src/ui/AnimList.js` (already auto-names — just remove any latent prompt paths) | S |

**Exit criterion:** A first-time iPad user can produce a breathing-animated character with **one tap** ("Magic Animate") after import — and with zero taps in the worst case if a demo character is bundled.

### Phase 3 — Polish, coach marks, finish

| Item | File(s) | Complexity |
|---|---|---|
| Coach-mark engine (first-time overlays, `localStorage` "seen" flag, replay in Settings) | new `src/ui/CoachMarks.js` | M |
| Always-visible chain-coloured bone gizmos with 44 px hit halos | `src/ui/BoneGizmo2D.js`, `AnimateMode.js:19-20` defaults | S |
| Skin-weight heatmap on long-press of a bone | `src/ui/BoneGizmo2D.js`, `src/ui/ComposeRenderer.js` | M |
| iMovie-style frame-thumbnail timeline (default); per-track diamonds become Advanced | `src/ui/Timeline.js` | M |
| Touch ripple feedback on overlay canvas | overlay layer | S |
| Settings sheet (reduced motion, dark/light, coach marks toggle) | new | M |
| Bundled demo character in `public/` so empty-state has a "Try this" path | `public/` + `index.html` | S |
| Long-press radial menus (Refine / Physics / Recipe context) | input handlers | M |

**Exit criterion:** A user who has never used animation software produces something they want to share within 60 seconds.

---

## Explicitly out of scope

Pulled from §03 Appendix and supplemented:

- Customisable gestures (splits muscle memory)
- Manual weight-paint brush (heatmap + Re-bind replaces it)
- Apple Pencil-only "draft" mode (splits the design language)
- Multi-user / collaborative editing
- Audio tracks, lipsync, face-tracking mocap
- iPhone companion / sidecar
- Per-vertex FFD keyframes (out of MVP — LBS only)
- Multi-bone IK (FABRIK) — current 2-bone IK is enough and hidden under Advanced anyway

---

## Open questions for the next planning round

1. **Bundled demo character** — do we ship a public-domain or commissioned one, and at what resolution? Affects `localStorage` quota math.
2. **Apple Pencil precision support** — defer to Phase 3 or invest earlier? Pencil users overlap heavily with the target audience.
3. **Sharing format** — does export stay as `.mmp.json`, or do we add a video / Lottie / GIF export? The latter would massively help iPad users who can't easily read JSON.
4. **Server-side `magicCut`** — should alpha-channel part detection run in-browser (slower, easier) or via a small WASM helper (faster, harder to ship)?
5. **Persistence per project** — today there's one auto-saved project. iPad users will want named projects. Where does the project picker live?

---

## How to use this plan

- Start with **Phase 1**. Nothing else can ship until iPad input works.
- Within Phase 1, the **Pointer Events rewrite** and the **viewport lock** unblock everything else in parallel — do them first as a single PR.
- Phase 2 has one critical dependency chain: `magicCut` → `Magic Animate` → Recipes row. If `magicCut` proves harder than expected, fall back to "ship Magic Animate using user-drawn polygons only, gate it on ≥1 region existing."
- Treat the three section docs as the canonical reference; this PLAN is just the steering wheel.
