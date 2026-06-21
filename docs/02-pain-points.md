# MMP — Pain Points Audit (iPad / First-Time User)

> Step 2 of the iPad-readiness review. This document **diagnoses** problems only —
> fixes are scoped in a separate document. No code changes were made.

---

## 1. Audit scope

This audit targets two intertwined goals: **(a) touch / iPad usability** and **(b) first-time-user discoverability**. We are looking for interactions that are flat-out broken on a touch device (no mouse, no keyboard, no hover, fat fingers), and for design choices that ambush a non-animator who has never used a Live2D-style editor. **Out of scope:** desktop power-user features (keyboard shortcuts, multi-select micro-optimisations), WebGL/render performance, color theming, code architecture, and back-compat with existing exported projects. Edge cases around stylus (Apple Pencil) are noted but not treated as primary — the persona is "ANYONE", which means a finger.

---

## 2. Critical touch breakages

Interactions that are **broken or nearly unusable on iPad today**.

| # | Interaction | Why it breaks on touch | Where | Severity |
|---|---|---|---|---|
| T1 | Wheel zoom (Edit canvas) | iPad has no scroll wheel; trackpad/`wheel` events from a Magic Keyboard fire but a bare iPad in tablet mode never produces them. Zoom is **the** primary navigation gesture and has no fallback. | `MouseHandler.js:44-51` | **Blocker** |
| T2 | Wheel zoom (Compose canvas) | Same as T1, on the second viewport used by Layout / Rig / Animate modes. | `ComposeViewport.js:76-85` (`_handleWheel`) | **Blocker** |
| T3 | Middle-click pan | Touch has no concept of a middle mouse button. `e.button === 1` never fires. | `MouseHandler.js:54`, `ComposeViewport.js:89` | **Blocker** |
| T4 | Space + drag pan | Requires a physical keyboard. With Smart Keyboard attached it might work; in tablet-only mode it cannot. `_spaceDown` is never set. | `MouseHandler.js:54, 98-103`, `ComposeViewport.js:89, 132-141` | **Blocker** |
| T5 | Pan/zoom on iPad — **net effect** | Combined T1–T4: once you load a character there is **no way to move or zoom the canvas** on iPad. The user is stuck with whatever `fitRect` chose. | `MouseHandler.js`, `ComposeViewport.js` | **Blocker** |
| T6 | Hover-only dock labels | Tool-dock buttons reveal their text label *only* on `:hover`. On iPad there is no hover, so dock buttons appear as bare emoji with no name. | `index.html:354-368` (`.dock-btn .dock-label`, `.dock-btn:hover .dock-label`) | **High** |
| T7 | `title=` tooltips | Play, Loop, Add-Keyframe, Delete (×), and the gear button all rely on `title=` attributes for their meaning. iPad/Safari never shows these. | `index.html:596, 617, 624, 663, 681-683` | **High** |
| T8 | Hover-only feedback (tabs, panel items, chips, preview thumbs) | Subtle hover states are the only differentiation between hoverable controls and static text. Without hover, users have no preview of "this is tappable" before committing. | `index.html:63, 108, 203, 320, 352, 409, 493` (every `:hover` rule) | **Medium** |
| T9 | `.kf-diamond` 7 px keyframe handles | 7×7 CSS pixels, rotated 45° → effective hit target ~5 px wide. Far below Apple HIG (44×44 pt) and below any reasonable finger target (~32 px). | `index.html:527-536` (Timeline keyframe diamonds) | **High** |
| T10 | `.dock-btn` 36×36 px tool dock | Just under the 44 pt minimum. Marginal even for a stylus and crowded by neighbours (6 px gap). | `index.html:340` | **Medium** |
| T11 | `.tab-btn` mode switcher | Step-number circles 18 px; entire button height bound to `44px` toolbar row, but padding `0 18px 0 14px` keeps it narrow and the tap target collides with arrow separators. | `index.html:42-77` | **Medium** |
| T12 | Vertex dots 4–6 px (atlas mesh edit) | `VertexEditTool.drawOnTop` draws vertex circles at `r=4` (unselected) / `r=5` (selected). On a Retina iPad this is ~2–3 logical pixels. | `VertexEditTool.js:107-114` | **High** |
| T13 | Vertex dots 4–6 px (layout vertex sub-mode) | `LayoutMode._drawVertexHandles` draws `(isActive ? 6 : 4) / z`. Same problem. | `LayoutMode.js:432` | **High** |
| T14 | Anchor handle 6 px cross | The pivot-edit cross is drawn at `6 / z` — at default zoom that is well under finger-friendly size. Hit-test threshold `ANCHOR_HIT_R = 10 px` is also too small. | `LayoutMode.js:7, 92, 384` | **High** |
| T15 | Scale corner handles 7 px | `HANDLE_R = 7` screen px, hit threshold `HANDLE_R + 4 = 11 px`. | `LayoutMode.js:5, 289` | **High** |
| T16 | Polygon snap radius / first-vertex dot 5 px | `PolyDrawTool` first vertex circle drawn at `r=5`, snap radius `12 px`. Closing the polygon by tapping the first vertex with a finger is fiddly. | `PolyDrawTool.js:7, 138-145` | **Medium** |
| T17 | Tip-snap radius 14 px (bone tool) | The "drag from a bone's tip to create a child bone" gesture relies on touching within 14 px of the gold diamond — that gold diamond is itself 5 px wide. Acceptable for a mouse, terrible for a finger. | `BoneTool.js:6, 17-29` | **High** |
| T18 | Double-click to enter vertex sub-mode | Touch double-tap on iPad Safari is consumed by Safari's "double-tap to zoom"; even when it reaches our handler, the timing window collides with Safari's gesture detection. `LayoutMode.onDblClick` is the **only** entry to per-region mesh editing. | `LayoutMode.js:199-214` (also `EditMode.onDblClick`) | **Blocker** (cannot reach vertex mode) |
| T19 | Double-click to close polygon | Same issue: `PolyDrawTool.onDblClick` is one of two ways to finalise a region; the other (tap first vertex) is hampered by T16. | `PolyDrawTool.js:55-58` | **High** |
| T20 | Right-click | Not currently used in source — but worth recording: the codebase has zero `contextmenu` / `button === 2` handlers, so no right-click *features* exist. This is good (nothing to lose) but means no Mac-style "secondary tap" affordance has been considered for adding either. | (none) | Low (informational) |
| T21 | Animation name entry | Source uses an **auto-incremented name** (`animation_${existing + 1}` in `AnimList.js:15`). No `prompt()` is invoked today — but renaming/labeling is buried in the Inspector text input, which on iPad will summon the soft keyboard and cover ~50% of the screen. | `AnimList.js:12-18`, `Inspector.js:28, 72` | **Medium** |
| T22 | `<input type=file>` for atlas | Hidden input clicked by JS works on iPadOS Safari — but flow is awkward: opens Files app, no camera/photo-roll integration unless `accept` is broadened. Currently `accept="image/png,image/jpeg,image/webp"` so Photos is not offered. | `index.html:704-705`, `main.js:95-97` | **Medium** |
| T23 | Drag-and-drop image from another app | Pre-iPadOS 15 cannot drop files between apps at all; iPadOS 15+ supports it but the source app must opt in and `DataTransfer.files` is gated by user gesture. In *internal* split-screen drag the `dragover` listener at `main.js:148-159` will fire — but our onboarding overlay sits at `z-index: 5` and the canvas is hidden behind it until atlas loads, so the drop region only exists *during* onboarding. Confusing edge case. | `main.js:148-169` | **Medium** |
| T24 | Drag operations end on `window` mouseup | `MouseHandler` and `ComposeViewport` attach `mouseup` to `window`. On iPad the synthesized mouse event for a touch is local to the element; releasing a finger outside the canvas may not fire `mouseup` reliably, leaving `_dragState` / `_painting` stuck. | `MouseHandler.js:81-89`, `ComposeViewport.js:30, 113-123`, `WeightPaintTool.js:25` | **High** |
| T25 | Panel resizer (`#panel-resizer`) | Listens on `mousedown` only; `cursor: ns-resize` will not appear on touch and the 4 px-tall hit strip is invisible to a finger. | `index.html:423-432`, `main.js:405-422` | **Medium** |
| T26 | Timeline ruler scrub | `mousedown` on the ruler captures, then drives `mousemove`/`mouseup` on `window`. No `touchstart`/`pointerdown`. | `Timeline.js:45-52` | **High** |
| T27 | Inspector number inputs | `type="number"` summons the numeric keyboard on iPad but the inspector is in the right panel — when keyboard appears, viewport shrinks, layout collapses (no responsive rules). | `Inspector.js:133-146`, `index.html:451-462` | **Medium** |
| T28 | iOS gesture: pinch / double-tap-to-zoom on Safari | `meta viewport` is `width=device-width, initial-scale=1.0` — no `user-scalable=no` / `maximum-scale=1.0`. So Safari will happily double-tap-zoom the *page itself* and intercept our gestures. | `index.html:5` | **Blocker** for any canvas gesture work |
| T29 | iOS gesture: text selection long-press | `user-select: none` is set globally on body — good for canvas, but inputs in the Inspector still allow long-press → copy/paste loupe and might block our own long-press handler if we add one. | `index.html:17` | Low |

---

## 3. Discoverability problems

Where a first-time user, opening MMP cold, gets stuck or misroutes.

| # | Discoverability gap | Why first-timers miss it | Where | Severity |
|---|---|---|---|---|
| D1 | Dock icons (Bone vs Weights) | RigMode dock has 🦴 and 🖌, but their labels are hidden until hover (T6). A new user sees two anonymous emoji and must guess. There's no tip-bar mention of which tool is active. | `RigMode.js:223-228`, `main.js:326-349`, `index.html:354-368` | **High** |
| D2 | Edit-mode dock icons (Draw / Edit Mesh / Select) | Same hidden-label problem; ✏ ⬡ ↖ side-by-side with no in-flow caption. New user has no way to know which is which without trial. | `EditMode.js:75-81` | **High** |
| D3 | "🔗 Bind" chip appears only when **both** a region and a bone are selected | The chip is the documented way to attach a part to a bone, but it materialises silently. A first-timer who clicks a part, then clicks Bind looking for it, won't find anything. The tip-bar tells you to "select a part then click a bone" — but the multi-step prerequisite is easy to forget. | `main.js:278-294` | **High** |
| D4 | Vertex sub-mode entry = double-click | Pure tribal knowledge. Nothing in the tip bar, dock, or chip strip mentions that double-tapping a region in Pose enters per-vertex editing. | `LayoutMode.js:199-214` | **High** |
| D5 | "Drag from tip to create child bone" | Mentioned nowhere in UI. The gold diamond at the bone tip doesn't even have a tooltip or hint. Discoverable only by reading source or accidentally dragging from the tip. | `BoneTool.js:17-36` | **High** |
| D6 | Mesh density slider hides until you click a Part | The slider is the way to make a smoother deformation. It's only visible inside the Inspector after selecting a Part. Cut mode never mentions it — beginners will finish "Cut" with default density and not know mesh resolution is adjustable. | `Inspector.js:87-131` | **Medium** |
| D7 | Anchor / pivot cross | The orange `+` cross at the pivot is unlabeled. Users won't know it's draggable or what "pivot" means. | `LayoutMode.js:381-390` | **High** |
| D8 | Rotation handle (gold dot above bbox) | Tipbar mentions "the rotate handle (gold dot)" in Layout — but only when no rotate handle is visible because nothing is selected. Once selected, the tip bar shifts focus. Visual affordance (dot stem + dot) is small. | `LayoutMode.js:363-379`, `main.js:198` | **Medium** |
| D9 | Auto-Rig prerequisite (must Pose first) | The chip exists in Rig mode unconditionally; clicking it before parts have a `compositeTransform` will succeed (it initialises them) but the *intent* — placing bones over an arranged character — is lost if the user hasn't moved any parts. There's no warning. | `main.js:264-271`, `RigMode.activate` `RigMode.js:44-50` | **Medium** |
| D10 | "Add Keyframe" affordance | The keyframe button is in the timeline toolbar (`◆ Keyframe`). But a user must first: have an animation, select a bone, drag it, then click the button — a 4-step ritual with no nudging tip. | `Timeline.js:34-36`, `AnimateMode.js:273-287` | **High** |
| D11 | What "playing" does without selecting a bone | Playing an empty animation does literally nothing visible. No empty-state hint in the canvas / overlay. | `AnimateMode.js:90-110` | **Medium** |
| D12 | The IK target button | A button in the Inspector labelled "Add IK Target" appears for any selected bone. IK is an advanced concept; no explanation, no preview, no undo. | `Inspector.js:36-66` | **Medium** |
| D13 | Weight paint tool has no visible weight heatmap | After clicking 🖌, brushed weights are invisible. User can't tell which bone they are painting *for* (selection state) nor what weights have been laid down. | `WeightPaintTool.js`, `RigMode.js:65-72` | **High** |
| D14 | Step-attention pulse | The orange-pulsing tab is a clever hint, but its meaning is ambient — many users will not realise the pulse means "go here next" and may treat it as decoration or an error indicator (orange typically = warning). | `index.html:78-79`, `main.js:351-364` | Low |
| D15 | Tools persist across mode switches but selection doesn't | Switching modes preserves `currentMode.activeTool` but **also** dumps `_dragState`, `_selectedId`, and selection state is mode-internal (`LayoutMode._selectedId`). The selected bone/region in the *side panels* survives, but the inline canvas selection visuals don't. Confusing. | `LayoutMode.activate` `LayoutMode.js:40-49`, `RigMode.activate` `RigMode.js:44-50` | **Medium** |
| D16 | Onboarding card disappears after import — no return path | Once `hideOnboarding()` is called, the card has `display:none`. If a user wants to start over or reload a different project, the only way back is to refresh the page or use Export → File menu workflow. The header has "↑ Import Image" so this is recoverable, but loses the project. | `main.js:172-177` | Low |

---

## 4. Density / cognitive load

The grid devotes a lot of space to chrome and very little to canvas.

### Layout math

```
#app grid-template-rows:    44 + 32 + 1fr + 180   →   chrome = 256 px fixed
#app grid-template-columns: 220 + 1fr + 260       →   chrome = 480 px fixed
```

iPad screen sizes vs available canvas:

| Device / orientation | Viewport | Canvas region (after chrome) | % of screen for canvas |
|---|---|---|---|
| iPad Pro 12.9″ landscape | 1366 × 1024 | 886 × 768 | **48.7%** |
| iPad Pro 12.9″ portrait  | 1024 × 1366 | 544 × 1110 | **43.2%** |
| iPad Pro 11″  landscape  | 1194 × 834  | 714 × 578  | **41.4%** |
| iPad Pro 11″  portrait   | 834 × 1194  | 354 × 938  | **33.4%** |
| iPad 10th gen landscape  | 1180 × 820  | 700 × 564  | **40.7%** |
| iPad mini portrait       | 744 × 1133  | 264 × 877  | **27.5%** |

On an iPad mini or 11″ portrait, **less than a third of the screen is canvas** — and that's before the soft keyboard pops up for any text input.

### Competing controls (counted on a single screen, post-import, Rig mode)

1. **Top toolbar** — 4 mode tabs + 3 header buttons
2. **Tip bar** — 1 sentence + 1-2 action buttons
3. **Left panel** — 3 sections (Parts, Bones, Animations), each with header buttons
4. **Right panel — top** — Region Previews (grid of thumbnails) with delete button
5. **Right panel — bottom** — Inspector (variable rows of name/x/y/rot/scale/length/IK)
6. **Floating action chips** (top centre over canvas) — Auto-Rig + Auto-Bind All + conditional Bind
7. **Floating tool dock** (bottom left over canvas) — Bone / Weights
8. **Timeline toolbar + ruler + labels + tracks** — 180 px tall

Eight zones competing for attention. Three of them (chips, dock, tip bar) all describe what to do *now*. The user has to mentally merge them.

### Specific density issues

- **Timeline is always 180 px tall** — even in Cut/Pose/Rig modes where it's irrelevant. It steals canvas space and shows "No animation" — purely informational chrome that does nothing in 3 of 4 modes.
- **Left panel always shows Parts + Bones + Animations** — Cut mode only needs Parts. Animate mode probably needs Animations + Bones but not Parts. This is "all panels for all modes" which is a desktop convention.
- **Region Previews + Bone Tree + Animation List + Inspector + Timeline** — all visible simultaneously. Five list-like surfaces. For a non-animator this is "spreadsheet of stuff I don't understand".
- **Tip bar uses one short sentence to do a lot of work** — it must explain context, the next step, current selection state, and surface action buttons. Often the message changes faster than the user can read it (e.g., as soon as a part is selected the tip mutates).
- **Action chips overlap the canvas top-centre** — on a smaller iPad they shade over the imported character.

---

## 5. Workflow fallacies

Conceptual model issues, not just touch.

### Mode model

```mermaid
flowchart LR
  A["Cut (Edit)<br/>atlas → polygon parts"] --> B["Pose (Layout)<br/>arrange parts in world"]
  B --> C["Rig<br/>place bones, bind parts"]
  C --> D["Animate<br/>keyframe bone transforms"]
  D -.gotcha.-> C
  B -.gotcha.-> A
  C -.gotcha.-> B
```

- **W1. Four modes is one too many.** "Pose" (LayoutMode) and "Rig" (RigMode) feel distinct to a rigger but to a beginner they overlap: in Pose you *position* parts; in Rig you *bind* them to bones — but the canvas looks identical in both. Both render `ComposeRenderer` over the same scene. The split exists because of internal state machines (`LayoutMode` owns transform handles, `RigMode` owns bone gizmos) but the user sees only "two screens with my character on them".
- **W2. Auto-Rig depends on Pose having happened.** `applyAutoRig` (called from `main.js:264`) inspects `region.compositeTransform`. If the user clicked through Cut → skipped Pose → Rig → Auto-Rig, every part is at default world position (0,0 with rest CVPs from atlas) and the auto-rig will lay bones over the *atlas layout* rather than the intended pose. The button does not detect or warn about this.
- **W3. Naming inconsistency: "Cut" vs "Atlas" vs "Edit" vs "Pose" vs "Layout".** The user sees Cut/Pose/Rig/Animate in the tabs. The code calls them `edit`/`layout`/`rig`/`animate`. The "Atlas" terminology appears in code (`AtlasOverlay`, `atlas:changed`, `atlasBitmap`, "Atlas" in tip bar implicit references). The onboarding overlay says "Import a PNG of your character, cut it into parts" — using "cut" but not "atlas". Pick one metaphor.
- **W4. "Cut" mode shows two visual stacks at once.** EditMode renders the WebGL atlas underneath (`renderer.render(false)` `main.js:432-435`) **plus** every region polygon overlay on top (`AtlasOverlay.draw` `AtlasOverlay.js:13-83`) **plus** mesh wireframes for completed regions. So a user mid-cut sees the original PNG dimmed beneath their drawn polygons with mesh triangles inside each polygon — three layers of "what is real". No toggle to hide either layer.
- **W5. Selection state lives in two places.** `SelectionState.regionId` / `SelectionState.boneId` is the global truth; but `LayoutMode._selectedId` and `LayoutMode._dragState` are mode-local. Switching modes throws away the inline visual selection (`activate()` resets `this._selectedId = null` in LayoutMode `LayoutMode.js:46`) even though `SelectionState.regionId` may still be set. The right-panel Inspector keeps showing the old selection. **Two sources of truth.**
- **W6. Bind chip requires *both* selections, but selecting in the canvas changes which thing you select.** In Rig mode, clicking on a region body in the canvas does **not** select the region (RigMode `onMouseDown` only does bone hit-tests and bone creation — there is no region picker). The user must select the region in the *Part Previews* panel, then click a bone in the canvas, then click the chip. The tip bar describes this but it's a non-obvious cross-panel dance.
- **W7. Skin weights are invisible by default.** After binding, the user can't tell which bone is driving which vertices. There's no weight heatmap, no per-bone region highlight beyond the gold dashed outline in Rig mode (`RigMode._drawBoundRegionHighlights`). In Animate mode this is even worse — weights influence motion but you cannot see them.
- **W8. "Auto-Bind All" vs "Bind X → Y" — non-obvious difference.** `🔗 Auto-Bind All` and `🔗 Bind <region> → <bone>` use the same icon. New users won't notice that the first is a batch operation that uses centroid-to-bone-segment proximity (`RigMode._findNearestBone`), while the second is explicit. Both write 50% weights, so the result *looks* the same in animate mode initially.
- **W9. "Bones default to hidden in Animate."** `AnimateMode.showBones = false` and `showMesh = false` (`AnimateMode.js:19-20`). When a user enters Animate mode for the first time, drags a bone, and nothing visible happens — they cannot see the bone they're trying to drag.
- **W10. Tip bar "Next: X →" buttons let the user skip steps without doing them.** A user can be told to "Cut some parts first" and the tip bar offers `← Back to Cut` — but the *forward* button is always shown too even when the previous step is incomplete. No hard gating; this could be deliberate but is footgun-prone for a beginner.
- **W11. Restore-from-localStorage is silent.** On reload, `tryRestore` runs and toasts "Restored last session" (`main.js:494-512`). For a sharing scenario (an iPad passed between users), one person's work appears on another's session. No prompt, no "start fresh" button.

---

## 6. Visual hierarchy problems

What doesn't pop on a 4 K display, let alone an iPad with reflections in a coffee shop.

| # | Issue | Where | Severity |
|---|---|---|---|
| V1 | Active tool indication in dock = thin 1 px border + dim blue tint | `index.html:353` (`.dock-btn.active`). Background `#1e3a5f` over canvas `rgba(20,20,20,0.9)` panel is low-contrast against active state. | **High** |
| V2 | Selected region in panel list = `#1a2e45` background with `#7ab3e8` text | `index.html:204` (`.panel-item.selected`). Faint; in a list of 8 parts the selected one barely stands apart. | **Medium** |
| V3 | Currently-playing animation has no timeline indicator | The play button changes ▶ → ⏸ (`Timeline.js:67-70`), but the timeline ruler itself, the scrubber, and the track rows give no "playing" affordance. A user looking at the timeline can't tell the animation is running. | `Timeline.js:67-70` | **Medium** |
| V4 | Mesh wireframe + bone gizmos default OFF in Animate | `AnimateMode.js:19-20`. New users land in Animate with no bones visible. They drag the canvas, nothing rotates, they think it's broken. | **High** |
| V5 | Step-attention pulse colour = orange `#e8a84a` | `index.html:78-79`. Same orange as the warning tip bar (`#302418` border `#5a4023` text `#e8b97a`). So orange means both "warning" and "next step here". Easy to confuse. | **Medium** |
| V6 | Region polygon outline uses palette per-region | `AtlasOverlay.js:4-7`. Eight muted colors cycling; in busy atlases two adjacent regions can pick visually similar colours. Selection state is `#4a90d9` blue — same blue as a palette entry. | Low |
| V7 | Bone label visible only at zoom > 0.4 | `BoneGizmo2D.js:42`. On iPad with finger pan-less navigation, users may not be zoomed in enough to see bone names ever. | **Medium** |
| V8 | Region label visible only at zoom > 0.25 | `AtlasOverlay.js:66`. Same issue. | Low |
| V9 | Bound-region indicator is a dashed gold outline only visible in Rig mode | `RigMode.js:74-110`. Not visible in Animate; so users can't audit their bindings while animating. | **Medium** |
| V10 | The 1 px-wide red timeline scrubber line | `index.html:509-518`. Easy to miss on a bright tablet display. The triangle handle is only 5 px tall. | **Medium** |
| V11 | Onboarding overlay disappears completely once an atlas is loaded | No persistent "?" / help indicator anywhere in the UI to re-summon it. | Low |
| V12 | Toast messages auto-dismiss | `Toast.js`. For a first-time user, important confirmations (e.g., "Bound X → Y") vanish before they can read them with their cursor a foot from the canvas. | Low |
| V13 | Inspector empty state is small grey italic text | `index.html:209-214`, `Inspector.js:21`. Doesn't tell the user what to do, just that nothing is selected. | Low |

---

## 7. iOS Safari-specific concerns

| # | Concern | Detail | Where | Severity |
|---|---|---|---|---|
| S1 | Viewport scaling | `meta viewport` lacks `maximum-scale`/`user-scalable=no` (`index.html:5`). Safari will double-tap zoom the *page* during the user's two-finger zoom of the canvas, and pinch-to-zoom both Safari UI and our app together. **Must lock viewport before any touch work.** | `index.html:5` | **Blocker** |
| S2 | Touch / Pointer / Mouse event model | The app listens to **only** `mousedown`/`mousemove`/`mouseup`/`wheel`/`dblclick`. iOS Safari synthesises mouse events from a *single* touch for compat — but multi-touch (pinch, two-finger pan) **does not** synthesise; those gestures fire only `touchstart`/`touchmove`/`touchend` or `pointerdown` with `pointerType==='touch'`. So today you get effectively single-finger tap & drag with no pan/zoom. Wheel is dead. | `MouseHandler.js`, `ComposeViewport.js`, `Timeline.js`, `main.js:415-422` | **Blocker** |
| S3 | iOS double-tap-to-zoom intercepts `dblclick` | Even without S1 fix, the gesture timing on iOS double-tap is owned by Safari. `dblclick` can fire but the *first* tap is sometimes preceded by a `touchend` with a `preventDefault`-less zoom kicking in. Our `dblclick` handlers in `EditMode` and `LayoutMode` are at risk. | `EditMode.js:61-63`, `LayoutMode.js:199-214` | **Blocker** |
| S4 | iOS native gestures | 4-finger swipe to switch apps, pinch-from-edge for Notification Center / Control Center, edge swipe up for Home — all overlap with canvas multi-finger gestures we may want to add (pinch-zoom, two-finger pan, three-finger undo). Must design canvas gestures to coexist (no full-screen edge gestures, use 1- and 2-finger touches centered on canvas). | (design constraint) | **High** |
| S5 | `localStorage` 5 MB quota | `Persistence.js` stores the atlas as a webp/png data URL plus full project JSON. A single 2048×2048 PNG character at base64-webp is ~300–800 KB. Loading several projects across sessions exceeds quota → `QuotaExceededError` → silent disable (`Persistence.js:40-43`). User gets no UI feedback that auto-save died. | `Persistence.js:28-44` | **High** |
| S6 | WebGL2 support on iPad | OK in iOS Safari ≥ 15.4 — but the renderer is currently WebGL1-ish (no explicit version check visible from a quick scan). Need to verify `getContext('webgl2')` succeeds and gracefully fall back. `OES_*` extension availability varies on iPad GPUs (PowerVR-based older models may lack float texture extensions). | `gl/context.js`, `gl/Renderer.js` | **Medium** |
| S7 | File API — `<input type=file>` | Works on iPad Safari, opens iOS Files / Photos picker. Currently `accept="image/png,image/jpeg,image/webp"` — Photos library tab *is* offered, but flow is "tap import → modal → tap Files → tap Photos → ...". | `index.html:704-705`, `main.js:95-104` | **Medium** |
| S8 | Drag-and-drop from another app | Pre-iPadOS 15 cannot drop files between apps. iPadOS 15+ supports it but requires the source app to opt into NSItemProvider for files; Safari web targets receive `DataTransfer.files` only when the user explicitly drags from Files or Photos. Our `drop` handler at `main.js:160-169` works for the *internal* case (file dragged from Finder during dev) but practically zero iPad users will discover external drag-import. | `main.js:148-169` | Low |
| S9 | iOS soft keyboard collapses layout | Any input focus (Inspector text/number fields, Duration input) brings up keyboard. Our grid uses `100vh` — `vh` doesn't shrink for keyboard on iOS, so the layout is partly *covered* by keyboard rather than reflowed. Inspector becomes unreachable. | `index.html:11, 31`, `Inspector.js` | **High** |
| S10 | iOS WebKit `passive: true` default for touch listeners | If we add `touchstart`/`touchmove`, they default to `{passive: true}` which means `preventDefault` is silently ignored. We must use `{passive: false}` (and accept the scroll-blocking warning) for canvas gesture handling. | (design constraint) | **High** |
| S11 | `requestAnimationFrame` throttling | iOS Safari throttles RAF when battery is low or device is hot. Our render loop assumes 60 fps (`Math.min(dt, 0.05)` `main.js:427`). On thermal throttling, animation playback will speed-skip. | `main.js:425-441` | Low |
| S12 | Stylus (Apple Pencil) | Pencil emits `pointerType === 'pen'` (not `touch`) and is far more precise; if we move to PointerEvents we can give Pencil users tighter hit-tests. Not a blocker but a quality lever. | (design constraint) | Low |

---

## 8. Severity-ranked findings (master table)

Categories: **Touch / Discoverability / Density / Workflow / Visual / Safari**.

| ID | Title | Severity | Category | Brief | Code |
|---|---|---|---|---|---|
| T1 | Wheel zoom Edit canvas | Blocker | Touch | Mouse wheel never fires on bare iPad | `MouseHandler.js:44-51` |
| T2 | Wheel zoom Compose canvas | Blocker | Touch | Same, second viewport | `ComposeViewport.js:76-85` |
| T3 | Middle-click pan | Blocker | Touch | No middle button on touch | `MouseHandler.js:54`, `ComposeViewport.js:89` |
| T4 | Space+drag pan | Blocker | Touch | No physical Space key in tablet mode | `MouseHandler.js:98-103`, `ComposeViewport.js:132-141` |
| T5 | Net: no pan/zoom on iPad | Blocker | Touch | Combined effect of T1–T4 | (composite) |
| T18 | Double-click → vertex sub-mode | Blocker | Touch | Only entry point, fights Safari double-tap zoom | `LayoutMode.js:199-214` |
| S1 | Viewport meta unlocked | Blocker | Safari | Safari double-tap-zooms our app | `index.html:5` |
| S2 | Mouse-event-only model | Blocker | Safari | Multi-touch never reaches handlers | `MouseHandler.js`, `ComposeViewport.js` |
| S3 | Safari intercepts dblclick | Blocker | Safari | iOS owns double-tap gesture | `EditMode.js:61`, `LayoutMode.js:199` |
| T6 | Hover dock labels | High | Touch | Labels invisible on iPad | `index.html:354-368` |
| T7 | `title=` tooltips | High | Touch | Never shown on iPad | `index.html:596, 617, 624, 663, 681-683` |
| T9 | 7 px keyframe diamonds | High | Touch | Below 44 pt target | `index.html:527-536` |
| T12 | 4–6 px vertex dots (atlas) | High | Touch | Way below finger target | `VertexEditTool.js:107-114` |
| T13 | 4–6 px vertex dots (layout) | High | Touch | Same | `LayoutMode.js:432` |
| T14 | 6 px anchor handle | High | Touch | Hit radius 10 px | `LayoutMode.js:92, 384` |
| T15 | 7 px scale handles | High | Touch | Hit radius 11 px | `LayoutMode.js:5, 289` |
| T17 | 14 px tip-snap (BoneTool) | High | Touch | Drag from tip too fiddly | `BoneTool.js:6` |
| T19 | Double-click to close polygon | High | Touch | Only alternative to fiddly first-vertex tap | `PolyDrawTool.js:55` |
| T24 | mouseup-outside leaks drag state | High | Touch | Drag state stuck if release off-canvas | `MouseHandler.js:81`, `ComposeViewport.js:30` |
| T26 | Timeline ruler scrub mouse-only | High | Touch | No touch/pointer | `Timeline.js:45-52` |
| D1 | Bone vs Weight dock icons | High | Discoverability | Hidden labels make tools anonymous | `RigMode.js:223`, `main.js:326` |
| D2 | Edit mode dock icons | High | Discoverability | Same | `EditMode.js:75` |
| D3 | Bind chip materialises silently | High | Discoverability | Two-selection prerequisite invisible | `main.js:278-294` |
| D4 | Double-click → vertex mode undocumented | High | Discoverability | Pure tribal knowledge | `LayoutMode.js:199` |
| D5 | Drag-from-tip child bone undocumented | High | Discoverability | Nothing in UI explains it | `BoneTool.js:17-36` |
| D10 | Add-Keyframe ritual unhinted | High | Discoverability | 4 steps with no nudge | `Timeline.js:34`, `AnimateMode.js:273` |
| D13 | No weight visualisation | High | Discoverability + Workflow | Weight paint operates invisibly | `WeightPaintTool.js` |
| W1 | 4 modes → user model has 2 | High | Workflow | Pose & Rig blur together | (architecture) |
| W4 | Cut shows 3 visual stacks | High | Workflow | Atlas + polygons + mesh — no toggle | `EditMode.js:37-44`, `AtlasOverlay.js` |
| W5 | Selection split across mode-local + global | High | Workflow | Two sources of truth | `LayoutMode.js:40, 46`, `state/SelectionState.js` |
| W6 | Bind requires cross-panel dance | High | Workflow | Region selection lives in side panel only | `RigMode.js:112-130` |
| W9 | Bones default hidden in Animate | High | Workflow + Visual | New users see nothing | `AnimateMode.js:19-20` |
| V1 | Active tool indication faint | High | Visual | Border + tint barely visible | `index.html:353` |
| V4 | Mesh/bones default off in Animate | High | Visual + Workflow | (see W9) | `AnimateMode.js:19-20` |
| S4 | iOS gesture conflicts | High | Safari | Multi-finger gestures we want clash with Apple's | (design) |
| S5 | localStorage 5 MB quota silent | High | Safari | Auto-save dies without UI feedback | `Persistence.js:40-43` |
| S9 | Soft keyboard covers layout | High | Safari | `100vh` doesn't reflow | `index.html:11, 31` |
| S10 | `passive: true` default | High | Safari | Cannot preventDefault on touch | (design) |
| T8 | Hover-only feedback misc | Medium | Touch | No pre-tap affordance | `index.html` `:hover` rules |
| T10 | 36 px dock buttons | Medium | Touch | Just under 44 pt | `index.html:340` |
| T11 | tab-btn target small | Medium | Touch | Step-num collides with arrows | `index.html:42-77` |
| T16 | 5 px first-vertex / 12 px snap (PolyDraw) | Medium | Touch | Fiddly polygon close | `PolyDrawTool.js:7, 138-145` |
| T21 | Auto-named animations + Inspector keyboard | Medium | Touch | Soft keyboard covers UI | `AnimList.js:12-18`, `Inspector.js:28` |
| T22 | `<input type=file>` flow on iPad | Medium | Touch | Several taps deep, no camera | `main.js:95-104` |
| T23 | DnD external file edge case | Medium | Touch | Drop region exists only during onboarding | `main.js:148-169` |
| T25 | Panel resizer 4 px touch-blind | Medium | Touch | `mousedown` only, ns-resize cursor hidden | `index.html:423-432` |
| T27 | Inspector number inputs collapse layout | Medium | Touch | Soft keyboard | `Inspector.js:133-146` |
| D6 | Mesh density hidden until Part selected | Medium | Discoverability | Cut never mentions density | `Inspector.js:87-131` |
| D7 | Anchor pivot cross unlabeled | High | Discoverability | Doesn't read as draggable | `LayoutMode.js:381-390` |
| D8 | Rotation handle small + transient tip | Medium | Discoverability | Stem+dot subtle | `LayoutMode.js:363-379` |
| D9 | Auto-Rig assumes Pose done | Medium | Discoverability + Workflow | No warning if regions un-posed | `main.js:264-271` |
| D11 | Empty-anim play silent | Medium | Discoverability | No empty-state hint | `AnimateMode.js:90-110` |
| D12 | IK button unexplained | Medium | Discoverability | Advanced concept, no preview | `Inspector.js:36-66` |
| D15 | Mode-local selection lost on switch | Medium | Discoverability + Workflow | Inline visuals disappear | `LayoutMode.js:40` |
| W2 | Auto-Rig prereq | Medium | Workflow | Silent dependency on Pose | `main.js:264`, `RigMode.js:44` |
| W3 | "Cut/Atlas/Edit" naming mix | Medium | Workflow | Pick one metaphor | (all sources) |
| W7 | Skin weights invisible | Medium | Workflow + Visual | (see D13) | (all sources) |
| W8 | Auto-Bind vs Bind X→Y same icon | Medium | Workflow | Easy to conflate | `main.js:272-294` |
| W10 | Tip-bar "Next" lets you skip | Medium | Workflow | No hard gating | `main.js:185-228` |
| V2 | Selected region in list faint | Medium | Visual | Low contrast | `index.html:204` |
| V3 | No timeline "playing" indicator | Medium | Visual | Only play button updates | `Timeline.js:67-70` |
| V5 | Orange = warning AND attention | Medium | Visual | Two meanings, one colour | `index.html:78` |
| V7 | Bone label hidden at low zoom | Medium | Visual | Zoom > 0.4 only | `BoneGizmo2D.js:42` |
| V9 | Bound-region indicator only in Rig | Medium | Visual | Can't audit binds in Animate | `RigMode.js:74-110` |
| V10 | 1 px timeline scrubber | Medium | Visual | Easy to lose | `index.html:509-518` |
| S6 | WebGL2 + extension variance | Medium | Safari | Verify version + extensions on iPad | `gl/context.js`, `gl/Renderer.js` |
| S7 | File picker flow depth | Medium | Safari | Several taps from Photos | `main.js:95-104` |
| T20 | Right-click | Low | Touch | None used today — informational | (none) |
| T28 | (merged into S1) | — | — | — | — |
| T29 | Long-press text selection | Low | Touch | Could conflict with custom long-press | `index.html:17` |
| D14 | Attention pulse meaning unclear | Low | Discoverability | Ambient cue + warning-colour overlap | `index.html:78` |
| D16 | Onboarding has no return path | Low | Discoverability | Refresh required | `main.js:172-177` |
| V6 | Palette collisions on outlines | Low | Visual | 8 cycling colours | `AtlasOverlay.js:4-7` |
| V8 | Region label zoom > 0.25 | Low | Visual | Names hide when zoomed out | `AtlasOverlay.js:66` |
| V11 | No "?" / help reopener | Low | Visual | Onboarding gone forever | `main.js:172-177` |
| V12 | Toasts auto-dismiss | Low | Visual | Important confirmations vanish | `ui/Toast.js` |
| V13 | Empty Inspector unhelpful text | Low | Visual | Doesn't direct user | `Inspector.js:21` |
| W11 | Silent restore-from-localStorage | Low | Workflow | Surprise content on shared iPad | `main.js:494-512` |
| S8 | External DnD pre-iPadOS 15 | Low | Safari | Practically nobody uses this | `main.js:148-169` |
| S11 | RAF thermal throttling | Low | Safari | dt clamp papers over but playback skews | `main.js:425-441` |
| S12 | Apple Pencil precision | Low | Safari | Quality lever, not blocker | (design) |

---

## Where users get stuck (state diagram)

```mermaid
stateDiagram-v2
  [*] --> Cold
  Cold --> ImportedAtlas: tap Import / drop PNG
  ImportedAtlas --> StuckNoNav: cannot pan/zoom on iPad (T1–T5)
  ImportedAtlas --> CutMode: implicit, mode 1 active
  CutMode --> StuckOnDoubleClick: try to close poly with double-tap (T19, S3)
  CutMode --> Cut: tap-first-vertex succeeds (T16)
  Cut --> Pose: tab Pose
  Pose --> StuckOnHandles: try to grab tiny handles (T14, T15)
  Pose --> StuckOnVertexMode: double-tap fails (T18)
  Pose --> Posed: drag bodies, ignore handles
  Posed --> Rig: tab Rig
  Rig --> StuckOnBindChip: bind chip never appears (D3, W6)
  Rig --> StuckOnDockIcons: cannot tell Bone from Weights (D1)
  Rig --> Rigged: Auto-Rig chip (D9 caveat)
  Rigged --> Animate: tab Animate
  Animate --> StuckBlankCanvas: bones hidden (W9, V4)
  Animate --> StuckNoSelection: tap, nothing happens, no hint
  Animate --> Animating: enable bones manually + drag
  Animating --> StuckOnKeyframe: forgot to add keyframe (D10)
  Animating --> [*]
```

---

*End of audit. See subsequent docs for proposed remediation.*
