# MMP iPad-First UX Plan — v2

> **v1** ([`PLAN.md`](./PLAN.md)) covered the touch foundation and a 2-mode redesign.
> **v2** folds in three things v1 missed: a **groups / hierarchy model** (the user's specific ask: rig an eye → group it → attach to the face), **patterns to steal from iPad-native animation apps**, and **~100 brainstormed quality-of-life additions**.
>
> No code changed. This is the steering wheel; the six section docs are the canonical reference.

## Document index

| # | Doc | Purpose | Lines |
|---|---|---|---|
| 1 | [`01-current-state.md`](./01-current-state.md) | Inventory of today's UI, modes, interactions, helpers, shortcuts | 468 |
| 2 | [`02-pain-points.md`](./02-pain-points.md) | 75 ranked findings (9 blockers / 28 high / 25 medium / 13 low) | 313 |
| 3 | [`03-redesign-proposal.md`](./03-redesign-proposal.md) | Opinionated iPad-first redesign: 2 modes, recipes, bottom sheet, gestures | 634 |
| **4** | **[`04-research-groups.md`](./04-research-groups.md)** | **Cross-tool grouping research → Deformer-hybrid recommendation + schema** | **632** |
| **5** | **[`05-research-ipad-ux.md`](./05-research-ipad-ux.md)** | **Procreate Dreams / ToonSquid / FlipaClip / Rive benchmark + 10 patterns to steal** | **947** |
| **6** | **[`06-extra-ideas.md`](./06-extra-ideas.md)** | **~100 QoL additions across 30 categories with prioritization table** | **1,911** |
| 7 | [`PLAN.md`](./PLAN.md) | v1 plan — supersedes by this doc | 132 |
| 8 | **this** | v2 synthesis + revised roadmap | — |

---

## The shape of the v2 vision

Two-line summary if you read nothing else:

> **MMP becomes the iPad app for "let an anime character breathe in 60 seconds without learning rigging."** Users land on a canvas, pick a demo character or import their own, hit **Magic Animate**, and start posing with their fingers. Everything else — groups, IK, weight painting, multi-character scenes — lives behind a calm "Advanced" door.

Three commitments that ripple through every Phase below:

1. **Touch is the only first-class input model.** Mouse + keyboard keep working; they no longer drive the design.
2. **Recipes beat modes.** Each new feature ships as a one-tap action *before* it's exposed as a manual tool.
3. **Templates beat tutorials.** The fastest way to teach a flow is to ship a worked example users can edit.

---

## What v2 adds over v1

### A. Groups & hierarchy ([§04](./04-research-groups.md))

**Recommended primitive:** a **Deformer-style group** — a transform-parent node that owns regions, bones, and child groups, with an optional `parentBoneId` so a sub-rig can latch onto a bone in another group.

**Why this archetype** (vs. the four candidates we considered):

| Archetype | Verdict |
|---|---|
| Folder model (Photoshop) | ❌ Insufficient — Live2D *proves* this by maintaining a separate Deformer palette alongside its Parts palette |
| Slot model (Spine) | ❌ Over-engineered — Spine needs both Slot *and* Skin to express "swap this sub-rig" |
| **Deformer model (Live2D / Maya / Rive)** | ✅ Single primitive, transform inheritance + organization in one tree |
| Constraint model (Maya / Rive) | ❌ Powerful but conceptually heavy for casual users |

**Schema delta** (additions to `src/data/schema.js`):

```js
// new
createGroup(name) -> {
  id, name,
  parentGroupId: null,          // null = top-level
  parentBoneId:  null,          // optional latch to a bone outside the group
  localTransform: { x, y, rotation, scaleX, scaleY },
  isExclusive:    false,        // future: Rive-style "Solo" radio container
  isLocked:       false,
  isVisible:      true,
  drawOrder:      0,
}

// region gains:                groupId: null | string
// bone gains:                  groupId: null | string
// project gains:               groups: []
```

**Backward-compat:** zero-group projects behave identically. Auto-Rig grows a `groups: true` flag that emits semantic groups (`face`, `body`, `left_arm`, `right_arm`) — this also fixes the **mirror / auto-name bottleneck** flagged by §06.

**Group-aware UI:** the side-rail parts thumbnails become an indentable tree; long-press → "Group with…" / "Ungroup" / "Move to group". Inspector for a group exposes transform + visibility + lock toggles. ASCII tree mock-up in [§04.7](./04-research-groups.md).

**Future-proof:** flipping `group.isExclusive = true` turns a group into a Rive-style **Solo** (radio container — exactly one child visible at a time). Zero schema cost; ship in Phase 3 when "skins" / outfit-swap becomes a real ask.

---

### B. Patterns to steal from iPad-native apps ([§05](./05-research-ipad-ux.md))

Five highest-leverage steals, all confirmed missing-or-weak in `PLAN.md` v1:

| # | Pattern | Source | Status in v1 | Status in v2 |
|---|---|---|---|---|
| 1 | **Perform mode + motion-smoothing slider** | Procreate Dreams | live REC was there; smoothing knob missed | **Add smoothing slider (0-100%) to REC** |
| 2 | **Pre-rigged demo gallery (6-10 characters)** | FaceApp, FlipaClip, ToonSquid | "1 demo character" | **Promote to a real gallery — empty-state shows 6-10 chibi / person / dog / abstract templates** |
| 3 | **Onion-skinning toggle** in Animate | FlipaClip, RoughAnimator, Callipeg | **completely missing** | **Phase 2 must-add** — ghost frame ±1 at 30% opacity, toggleable from timeline |
| 4 | **Procreate-style QuickMenu radial** (long-press → 6 buttons) | Procreate / Dreams | Phase 3 | **Promote to Phase 2** — replaces permanent toolbar real estate, paying for itself by removing chrome |
| 5 | **One-tap social export with 1:1 / 9:16 / 16:9 presets** + native share sheet | FlipaClip, CapCut, ToonSquid | "Share" listed, not enumerated | **Phase 2 must-add** — GIF / WebM / MP4 + portrait/square/landscape + iPad native share sheet |

**Competitive positioning** — three apps MMP should benchmark against, in priority order:

| Benchmark | Why | Where MMP differentiates |
|---|---|---|
| **Procreate Dreams** | Defines iPad animation UX vocabulary | MMP is rigged-character-first; Dreams is frame/cel-first. Different lane |
| **ToonSquid** ($14.99) | Closest feature scope on iPad (bones + IK + mesh deform). The realistic competitor | MMP's **Magic Animate** path is a strictly easier on-ramp than ToonSquid's manual rigging |
| **FlipaClip** | Largest "anyone" creator base; defines casual UX expectations | MMP delivers rigged motion that frame-by-frame apps physically cannot |

**Two open competitive lanes** the research uncovered:

- **Adobe Character Animator has no iPad version.**
- **Live2D Cubism Editor has no iPad version.** Their casual users are stuck with the live-only VTube Studio.

**Anti-patterns** worth highlighting (Procreate Dreams reviews specifically): users complain bitterly about hidden gestures. The minimalism we're pursuing has a documented dark side. **Coach marks + a Settings → "Gesture cheat-sheet" panel are non-optional**, not Phase 3 polish.

---

### C. Quality-of-life additions ([§06](./06-extra-ideas.md))

~100 ideas catalogued across 30 categories. The 10 highest-leverage (all from §06's own ranking):

| # | Idea | Why it's top-tier | Phase |
|---|---|---|---|
| 1 | **GIF / WebM / MP4 export** | "Share" is the payoff. JSON helps no one | **2** |
| 2 | **Native iPad share sheet** | One-tap AirDrop / Messages | **2** |
| 3 | **Bundled rigged template gallery** | Fixes the cold-start void (also #2 in §05) | **2** |
| 4 | **Multiple projects in IndexedDB** | One save slot today; iPad users have many WIPs | **2** |
| 5 | **Inspector "Add mouth/eye bone?" suggestions** | Surfaces next step without modes | **3** |
| 6 | **Lock & hide per region/group** | Accidental drags are constant on touch | **1** |
| 7 | **Onion skinning** | Biggest authoring-quality lever missing (also #3 in §05) | **2** |
| 8 | **Mirror-aware Auto-Rig** | Current auto-rig produces *armless* characters. Fixing this alone makes Magic Animate's output usable | **2** |
| 9 | **Bone tip snap to part centroid** | Bones currently feel random; one snap rule cleans up the whole gesture | **1** |
| 10 | **Auto-naming bones by position** | Unlocks mirror, symmetry, pose library, lipsync | **2** |

Five ideas the brainstorm explicitly cut (out of scope or too niche): cross-character bone links, project diff view, RTL layout, multi-shot timeline, "bring your own stickers". Keep these on a parking-lot list for v3.

---

## Revised three-phase roadmap

(Diff against [`PLAN.md`](./PLAN.md). New rows are **bold**.)

### Phase 1 — Make it work on iPad at all (Blockers)

Touch correctness + safety. Nothing else is testable on iPad until this lands.

| Item | Source | Complexity |
|---|---|---|
| Pointer Events rewrite (`MouseHandler`, `ComposeViewport`) | v1 | M |
| Pinch zoom (2-pointer centroid + distance) | v1 | M |
| Two-finger pan | v1 | S |
| Long-press detection (500 ms hold, <8 px movement) | v1 | S |
| `touch-action: none` + viewport lock | v1 | S |
| Inflate every touch target to ≥ 44 pt | v1 | M |
| Project-level undo stack | v1 | L |
| Two-finger-tap undo, three-finger-tap redo | v1 | S |
| `localStorage` quota notification | v1 | S |
| **Bone tip snap to part centroid** | §06 #5.4 | S |
| **Lock & hide per region** (touch fat-finger safety) | §06 #24 | S |
| **Soft-keyboard layout fix** (`100vh` → reflow on focus) | §02 S9 | S |

**Exit criterion:** A first-time user can import a PNG on an iPad and pan / zoom / select / draw a polygon without ever wishing for a keyboard or wheel.

### Phase 2 — Workflow simplification + groups + recipes

The "anyone can animate" payoff. Everything in this phase should ship behind the iPad-first Magic Animate front door.

| Item | Source | Complexity |
|---|---|---|
| **Groups schema + parts tree view** (`createGroup`, `groupId` on region/bone) | §04 | M |
| **Auto-Rig emits semantic groups** (`face`, `body`, `left_arm`, `right_arm`) | §04 + §06 #23 | M |
| **Mirror-aware Auto-Rig** (armed characters; mirrored bones get matching names) | §06 #2.3 | M |
| Merge `EditMode` + `LayoutMode` → `PartsMode` | v1 | M |
| Hide `RigMode` behind Advanced | v1 | S |
| Progress pip bar (Image → Parts → Skeleton → Motion) | v1 | S |
| `magicCut()` from alpha channel | v1 | L |
| **Magic Animate orchestrator** (`magicCut` → `applyAutoRig` → `applyBreathingIdle`) | v1 + §04 | M |
| Live record-and-decimate REC button | v1 | L |
| **Motion-smoothing slider** on REC | §05 | S |
| **Onion-skinning toggle** in Animate (±1 frame, 30% opacity) | §05 + §06 #4 | M |
| Bottom sheet (3 detents) consolidating Inspector + Timeline | v1 | M |
| Side rail = thumbnail-only auto-hide Parts list (with group indents) | v1 + §04 | M |
| **Pre-rigged template gallery (6-10 characters)** | §05 + §06 #6 | M |
| Recipes row (Wave, Blink, Look around, Surprise, Bounce) | v1 | M |
| Auto-name animations & bones; tap-to-rename | v1 + §06 #23 | S |
| **Multiple projects in IndexedDB + project picker** | §06 #15 | M |
| **GIF / WebM / MP4 export with aspect-ratio presets** | §05 + §06 #13 | L |
| **Native iPad share sheet** (`navigator.share`) | §05 + §06 #14 | S |
| **QuickMenu radial (long-press → 6 buttons)** — promoted from Phase 3 | §05 | M |
| **Settings → Gesture cheat-sheet** panel | §05 (anti-pattern fix) | S |

**Exit criterion:** A first-time iPad user with no source image can pick a template, hit Magic Animate, and share a GIF to Messages in under 60 seconds.

### Phase 3 — Polish, intelligence, finishing

| Item | Source | Complexity |
|---|---|---|
| Coach-mark engine (first-time overlays, replay in Settings) | v1 | M |
| Always-visible chain-coloured bone gizmos with 44 px hit halos | v1 + §06 #26 | S |
| Skin-weight heatmap on long-press of a bone | v1 | M |
| iMovie-style frame-thumbnail timeline (default) | v1 + §05 | M |
| Touch ripple feedback | v1 | S |
| Settings sheet (reduced motion, dark/light, coach marks toggle, **left-handed mode**) | v1 + §05 | M |
| Tutorial replay | v1 | S |
| Bundled demo character → expanded into the Phase 2 gallery | v1 | S |
| **Inspector intelligence** ("Add mouth bone?", "Bind to head?") | §06 #22 | M |
| **Pose library** (save/apply named poses) | §06 #3 | M |
| **Springy bones** (auto-wobble hair / earrings / dress) | §06 #9 | L |
| **Audio import + waveform on timeline** (manual lipsync) | §06 #8 | L |
| **Auto-lipsync from speech** (phoneme detection) | §06 #8 | XL — defer to v3 if needed |
| **Solo-style "exclusive" groups** (`group.isExclusive`) — outfit / skin swap | §04 | S |
| **Effects layer** (sparkles, motion lines, shake) | §06 #10 | M |
| **Camera / shot system** (animatable pan-zoom for export) | §06 #11 | M |
| **Multi-character scenes** | §06 #29 | L |
| **Cloud sync (iCloud Drive)** | §06 #16 | M |
| **Diagnostics & opt-in telemetry** | §06 #21 | S |

**Exit criterion:** A user who has never used animation software produces something they want to share within 60 seconds *and* discovers, on a second session, that the depth is there when they want it.

---

## Explicitly out of scope (still)

From v1, reaffirmed:

- Customisable gestures (splits muscle memory)
- Manual weight-paint brush (heatmap + Re-bind replaces it)
- Apple Pencil "draft" mode (splits the design language)
- Per-vertex FFD keyframes
- Multi-bone IK (FABRIK)

Newly cut by v2 brainstorm (§06):

- Cross-character bone links
- Project diff view
- RTL layout (revisit when there's localisation demand)
- Multi-shot timeline (single-shot is enough for v1)
- "Bring your own stickers" (Phase 3 if at all)

---

## Open questions for v3 planning

1. **Bundled demo characters** — origin (commissioned? CC0?), count (6-10), file size budget (affects IndexedDB quota math).
2. **`magicCut` execution model** — pure JS in-browser (slower, easier ship) vs WASM helper (faster, more to maintain).
3. **Sharing format priority** — GIF first (universal), WebM (better quality), MP4 (most-asked, hardest to ship in-browser).
4. **Monetisation stance** — if/when we monetise, the §05 research strongly suggests one-time-buy beats subscription on trust.
5. **Pencil pressure precision** — Phase 3 polish or invest earlier? Pencil users overlap with the target audience.

---

## How to read this plan

- Skim *this doc*'s **Phase 1 / 2 / 3** tables to decide what to build next.
- For *why* anything is on the list, drill into the cited section (`§04` → groups research, `§05` → iPad UX research, `§06` → QoL ideas).
- For *what's broken today* drill into `§02`.
- Treat `PLAN.md` (v1) as historical context — superseded by this doc.
- No code changes have been made anywhere. This is a planning corpus; turning it into a roadmap is the next, separate step.
