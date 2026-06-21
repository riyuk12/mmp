# MMP — Current State

> Snapshot of the codebase at `/Users/rajatbose/Desktop/mmp/` on 2026-05-26. This document describes
> what is in the repository today, before any iPad work or onboarding rewrites. All references are
> `file.js:line` so future readers can navigate straight to the code.

---

## 1. Executive summary

MMP is a **browser-based 2D skeletal animation editor** in the Live2D / Spine lineage. The user
brings in a single PNG character sheet (an "atlas"), cuts polygonal parts out of it, arranges those
parts into a pose, attaches a bone skeleton, paints (or auto-binds) per-vertex weights, and finally
records keyframes onto bone tracks to produce a looping animation. The whole pipeline runs in WebGL
(`src/gl/Renderer.js`) plus 2D-canvas overlays, with all state held in memory in `ProjectState`
(`src/state/ProjectState.js`) and auto-saved to `localStorage` (`src/data/Persistence.js`).

The workflow is **linear and modal**: four numbered tabs (Cut → Pose → Rig → Animate) gate the
user through the steps (`index.html:585-591`, `src/main.js:65-85`). Each tab swaps the canvas
between a WebGL atlas-view (Cut) and a 2D compose-view (Pose / Rig / Animate). The right side of
the toolbar lets the user import a PNG, export a JSON project, or copy debug logs.

Input  → a single PNG (`#file-atlas` accepts `image/png,image/jpeg,image/webp`, `index.html:704`).
Output → a JSON project blob via `exportProject` (`src/data/serializer.js`, wired in
`src/main.js:139`). There is no video / sprite-sheet / spine-runtime export yet — the JSON is the
deliverable.

---

## 2. Screen layout (desktop)

The shell is a CSS Grid with **four rows × three columns** declared in `index.html:20-31`:

```
grid-template-rows:    44px  32px  1fr   180px
grid-template-columns: 220px 1fr   260px

  ┌──────────────────────────────────────────────────────────────────────────────┐
  │  TOOLBAR  (grid-area: toolbar)  44px tall, full width            #toolbar    │
  │ ┌─ #tab-bar ─────────────────────────────┐  ┌─ #toolbar-actions ──────────┐  │
  │ │ [1 Cut] › [2 Pose] › [3 Rig] › [4 Anim] │  │ ↑Import  ↓Export  ⚙Logs    │  │
  │ └─────────────────────────────────────────┘  └─────────────────────────────┘ │
  ├──────────────────────────────────────────────────────────────────────────────┤
  │  TIPBAR   (grid-area: tipbar)   32px tall, full width            #tipbar     │
  │ 💡 contextual one-liner ……………………………………………………  [Next: Pose →] [back] tip-btn  │
  ├────────────────────┬─────────────────────────────────┬───────────────────────┤
  │ LEFT PANEL  220px  │  CANVAS / COMPOSE  (1fr × 1fr)  │ RIGHT PANEL  260px    │
  │ #left-panel        │  #canvas-wrap                   │ #right-panel          │
  │                    │ ┌────────────────────────────┐  │ ┌───────────────────┐ │
  │ ┌─ Parts ────────┐ │ │ #gl-canvas  (WebGL, edit)  │  │ │ Part Previews     │ │
  │ │ ● region_1     │ │ │ #overlay-canvas (2D)       │  │ │ flex-basis: 180px │ │
  │ │ ● region_2     │ │ │ #compose-canvas (Pose/Rig) │  │ │ scroll-y          │ │
  │ │ max-h:160 ▲▼   │ │ │ #compose-overlay (2D)      │  │ │ thumb grid 72×72  │ │
  │ ├─ Bones ────────┤ │ │                            │  │ ├─ #panel-resizer ─┤ │
  │ │ ● hips      ×  │ │ │  ┌─#action-chips──┐ (top)  │  │ │ 4px ns-resize     │ │
  │ │   ● torso      │ │ │  ⚡Auto-Rig  🔗… │         │  │ ├─ Inspector ─────┤ │
  │ │ max-h:160 ▲▼   │ │ │                            │  │ │ rows w/ inputs    │ │
  │ ├─ Animations ──┤ │  │  ┌─#tool-dock── (bot-left) │  │ │ scroll-y, flex:1  │ │
  │ │ ● idle      +  │ │ │  │ 🦴  🖌  ↖           │   │  │ │                   │ │
  │ │ max-h:160 ▲▼   │ │ │  └────────────────┘        │  │ │                   │ │
  │ └────────────────┘ │ │ ┌─ #onboarding (overlay) ─┐│  │ └───────────────────┘ │
  │                    │ │ │ 🎨 Bring a character    ││  │                       │
  │  each section      │ │ │     to life ↑ Import…   ││  │                       │
  │  has its own       │ │ └─────────────────────────┘│  │                       │
  │  scrollable list   │ └────────────────────────────┘  │                       │
  ├────────────────────┼─────────────────────────────────┼───────────────────────┤
  │ left (continued)   │  TIMELINE  180px tall (cols 2)  │ right (continued)     │
  │                    │  #timeline                      │                       │
  │                    │ ┌─ #timeline-toolbar ─────────┐ │                       │
  │                    │ │ ▶  ↻  ◆ Keyframe  0.00s  D=2│ │                       │
  │                    │ ├─ #timeline-body ────────────┤ │                       │
  │                    │ │ #timeline-labels (150px)    │ │                       │
  │                    │ │ ───── #timeline-ruler (22)  │ │                       │
  │                    │ │   bone/prop   ◆──────◆──◆   │ │                       │
  │                    │ │   bone/rot    ◆──◆──◆       │ │                       │
  │                    │ │   scroll-y       ▲          │ │                       │
  │                    │ │  scrubber │ (red, pickable) │ │                       │
  │                    │ └─────────────────────────────┘ │                       │
  └────────────────────┴─────────────────────────────────┴───────────────────────┘
                                   │
                                   ▼
                              #toast — fixed bottom-center, fades after ~2.4s
```

Sizes and notes (all from `index.html`):

| Region          | grid-area | Size                       | Defined at        | Scrollable? |
|-----------------|-----------|----------------------------|-------------------|-------------|
| `#toolbar`      | toolbar   | 44 px tall                 | `index.html:34`   | no          |
| `#tipbar`       | tipbar    | 32 px tall                 | `index.html:119`  | no          |
| `#left-panel`   | left      | 220 px wide, 1fr tall      | `index.html:155`  | per-section |
| `#canvas-wrap`  | canvas    | 1fr × 1fr                  | `index.html:217`  | no (the canvas pans/zooms instead) |
| `#right-panel`  | right     | 260 px wide, 1fr tall      | `index.html:371`  | per-section |
| `#timeline`     | timeline  | 180 px tall, spans col 2   | `index.html:466`  | tracks pane |
| `#region-list`  |           | max-height 160 px          | `index.html:612`  | yes (`overflow-y: auto`) |
| `#bone-list`    |           | max-height 160 px          | `index.html:619`  | yes |
| `#anim-list`    |           | max-height 160 px          | `index.html:626`  | yes |
| `#region-previews` |        | flex 1 inside 180 px slot  | `index.html:388`  | yes |
| `#inspector-content` |      | flex 1, fills remainder    | `index.html:441`  | yes |
| `#timeline-labels` |        | 150 px wide                | `index.html:505`  | yes |
| `#timeline-tracks` |        | fills remainder            | `index.html:508`  | yes |

The split between **Part Previews** and **Inspector** inside the right panel can be dragged with
`#panel-resizer` (a 4 px `ns-resize` bar wired up in `src/main.js:404-422`; min 80 px each side).

Floating layers inside `#canvas-wrap` (all `position: absolute`, `z-index: 4-5`):

- `#action-chips` — top-center, pill-shaped chip rack rebuilt per mode (`src/main.js:251-324`).
- `#tool-dock` — bottom-left vertical 36×36 button column populated from `currentMode.toolButtons`
  (`src/main.js:326-349`).
- `#onboarding` — full-bleed empty-state overlay; hidden once an atlas is loaded
  (`index.html:237-290`, `src/main.js:172-177`).

Hidden file inputs `#file-atlas` and `#file-project` (`index.html:704-705`) are clicked
programmatically by the Import button and onboarding CTAs.

---

## 3. Mode flow

There are **four modes**, instantiated once in `src/main.js:47-50` and swapped by `switchMode`
(`src/main.js:65-85`). Switching also flips canvas visibility — Cut uses the WebGL `#gl-canvas`,
the other three use the 2D `#compose-canvas` (`src/main.js:70-74`).

```mermaid
flowchart LR
    start([Import PNG\nor restore<br/>auto-saved session]) --> edit

    subgraph CUT [1. Cut · EditMode.js]
      edit[/"Atlas view (WebGL)<br/>✏ Draw Poly<br/>⬡ Edit Mesh<br/>↖ Select<br/>+ New Part chip"/]
    end
    subgraph POSE [2. Pose · LayoutMode.js]
      layout[/"Compose view (2D)<br/>Drag parts<br/>Rotation handle (gold dot)<br/>Corner scale handles<br/>Anchor cross (orange)<br/>dbl-click → vertex sub-mode"/]
    end
    subgraph RIG [3. Rig · RigMode.js]
      rig[/"Compose view (2D)<br/>🦴 Bone, 🖌 Weights<br/>⚡ Auto-Rig chip<br/>🔗 Auto-Bind All chip<br/>🔗 Bind X→Y chip"/]
    end
    subgraph ANIM [4. Animate · AnimateMode.js]
      anim[/"Compose view (2D)<br/>↖ Select/Rotate bone<br/>⚡ Breathing Idle chip<br/>🦴 Show Bones toggle<br/>▦ Show Mesh toggle<br/>Timeline scrub & ◆"/]
    end

    edit -->|tipbar 'Next: Pose →'| layout
    layout -->|tipbar 'Next: Rig →'| rig
    rig -->|tipbar 'Next: Animate →'| anim
    anim -.->|back chip / Digit3| rig
    rig -.->|back chip / Digit2| layout
    layout -.->|back chip / Digit1| edit

    edit -.attention pulse.-> nextHint{{Tab bar pulses\nthe next mode\n(updateStepAttention)}}
```

**Mode roles**

| Tab          | `data-mode` | Class                                   | Canvas             | Purpose |
|--------------|-------------|-----------------------------------------|--------------------|---------|
| 1 Cut        | `edit`      | `EditMode` (`src/modes/EditMode.js:9`)  | WebGL atlas        | outline polygonal parts on the source atlas, edit per-region mesh density |
| 2 Pose       | `layout`    | `LayoutMode` (`src/modes/LayoutMode.js:27`) | Compose (2D)   | drag/rotate/scale each cut part into its rest pose; anchor pivot; per-vertex tweak |
| 3 Rig        | `rig`       | `RigMode` (`src/modes/RigMode.js:28`)   | Compose (2D)       | draw bones freehand, parent chains from tips, bind parts to bones (rigid or LBS), paint weights |
| 4 Animate    | `animate`   | `AnimateMode` (`src/modes/AnimateMode.js:11`) | Compose (2D) | rotate bones at the playhead → records keyframes via "◆ Keyframe"; presets for instant idle |

**Attention pulse** (`src/main.js:351-364`): on every state change, the tab bar inspects what is
missing and adds the `.attention` class to the *next-recommended* tab. The pulse only shows on
tabs other than the current one. Logic:

1. no atlas yet → highlight **Cut**
2. no regions  → highlight **Cut**
3. no region has a `compositeTransform` (heuristic for "user has actually arranged parts") → highlight **Pose**
4. no bones    → highlight **Rig**
5. no animations → highlight **Animate**

The CSS animation is `@keyframes pulse` (`index.html:79`): an orange ring breathing around the
step-number bubble every 1.6 s.

---

## 4. Interaction inventory

### 4.1 Common — viewport & global

| Trigger                                           | What it does                                        | Code |
|---------------------------------------------------|-----------------------------------------------------|------|
| Mouse wheel on canvas                             | Zoom in/out, anchored at cursor (clamp 0.05–20×)    | `MouseHandler.js:44-51`, `ComposeViewport.js:76-85` |
| Middle-mouse drag                                 | Pan canvas                                          | `MouseHandler.js:53-59`, `ComposeViewport.js:87-94` |
| Hold Space + left-drag                            | Pan canvas (same as middle-mouse)                   | `MouseHandler.js:53-65`, `ComposeViewport.js:87-94` |
| Tab `[1 Cut][2 Pose][3 Rig][4 Animate]` click     | Switch mode                                         | `Toolbar.js:7-12`, `main.js:65-85` |
| Header `↑ Import Image`                           | Open file picker, load PNG as atlas                 | `main.js:95, 127-136` |
| Header `↓ Export`                                 | Download JSON project                               | `main.js:139` → `serializer.js` |
| Header `⚙` (Copy debug logs)                      | `dumpLogsToClipboard(200)`                          | `main.js:142-143` |
| Drag PNG onto `#canvas-wrap`                      | Load as atlas; rejects non-image with toast         | `main.js:146-169` |
| `#onboard-import` button                          | Same as Import                                      | `main.js:96` |
| `#onboard-load` button                            | Open file picker, load project JSON                 | `main.js:97, 106-125` |
| Drag `#panel-resizer`                             | Resize Part-Previews vs Inspector split (min 80 px) | `main.js:404-422` |

### 4.2 Cut mode (`EditMode`)

Active tool starts as `'poly'`. `setTool` cancels the in-progress polygon when switching
(`EditMode.js:19-24`).

| Trigger                                                    | What it does                                                                                  | Code |
|------------------------------------------------------------|------------------------------------------------------------------------------------------------|------|
| Left-click empty (with **Poly** tool)                      | Place a vertex                                                                                 | `PolyDrawTool.js:34-49` |
| Left-click near first vertex (≥3 verts, < 12 px)           | Close polygon, create region, auto-mesh, select it                                             | `PolyDrawTool.js:39-46, 60-92` |
| Double-click (with **Poly** tool, ≥2 verts)                | Close polygon (`_finalize`)                                                                    | `PolyDrawTool.js:55-58` |
| Mouse-move (with **Poly** tool)                            | Live preview line + snap-circle when near first vertex                                         | `PolyDrawTool.js:51-53, 95-148` |
| Left-click vertex (with **Edit Mesh** tool)                | Select & start dragging that vertex                                                            | `VertexEditTool.js:16-23` |
| Left-click empty inside selected region (Edit Mesh)        | Insert a new interior vertex; re-triangulate                                                   | `VertexEditTool.js:24-34, 55-64` |
| Drag (Edit Mesh)                                           | Move selected vertex; updates UV from atlas-space coords                                       | `VertexEditTool.js:37-49` |
| Left-click region body (with **Select** tool)              | Select that region (top-most polygon containing point)                                         | `EditMode.js:65-73` |
| Left-click empty (with Select tool)                        | Deselect                                                                                       | `EditMode.js:71-72` |
| Tool-dock `✏ Draw Poly` / `⬡ Edit Mesh` / `↖ Select`       | Switch active tool                                                                             | `EditMode.js:75-81`, `main.js:326-349` |
| Chip `+ New Part (Draw)`                                   | Same as picking Poly tool                                                                      | `main.js:319-323` |
| Click region row in left **Parts** list                    | `SelectionState.selectRegion(id)`                                                              | `RegionList.js:25` |
| Click thumb in right **Part Previews**                     | Select region (also visually highlights thumb)                                                 | `RegionPreview.js:49` |
| Click `×` in **Parts** or right-panel preview header       | Delete the selected region                                                                     | `RegionList.js:11-16`, `RegionPreview.js:16-21` |

### 4.3 Pose mode (`LayoutMode`)

Hit testing uses front-to-back draw order; vertices, anchor, and corner handles are tested in that
priority (`LayoutMode.js:86-142`).

| Trigger                                                    | What it does                                                                                  | Code |
|------------------------------------------------------------|------------------------------------------------------------------------------------------------|------|
| Left-click region body                                     | Select region; begin translate-drag                                                            | `LayoutMode.js:124-137` |
| Left-click empty space                                     | Deselect                                                                                       | `LayoutMode.js:139-142` |
| Drag selected region body                                  | Translate (writes `compositeTransform.dx/dy`)                                                  | `LayoutMode.js:161-166` |
| Drag rotation handle (gold dot, 30 px above bbox)          | Rotate around anchor pivot                                                                     | `LayoutMode.js:291-294, 173-179` |
| Drag any of 4 corner handles                               | Uniform scale relative to pivot (X & Y both ×ratio)                                            | `LayoutMode.js:296-306, 181-191` |
| Drag the orange anchor cross                               | Move pivot of rotation/scale (anchorOffsetX/Y)                                                 | `LayoutMode.js:86-101, 168-171` |
| Double-click region                                        | Enter **vertex sub-mode** (per-region wireframe + draggable dots)                              | `LayoutMode.js:199-214` |
| Double-click again (in vertex sub-mode)                    | Exit vertex sub-mode                                                                           | `LayoutMode.js:209-213` |
| **Esc** (in vertex sub-mode)                               | Exit vertex sub-mode                                                                           | `LayoutMode.js:216-222` |
| Drag a vertex dot (vertex sub-mode)                        | Move vertex in *local atlas-space* via inverse-TRS                                             | `LayoutMode.js:242-257` |
| Click row in **Parts** list or **Part Preview** thumb      | Select region; transform handles appear                                                        | `RegionList.js:25`, `RegionPreview.js:49` |

There are **no tool-dock buttons in Pose** (`LayoutMode.js:69`: `get toolButtons() { return []; }`).

### 4.4 Rig mode (`RigMode`)

Active tool starts as `'bone'` (`RigMode.js:37`). The tool-dock shows `🦴 Bone` and `🖌 Weights`.

| Trigger                                                    | What it does                                                                                  | Code |
|------------------------------------------------------------|------------------------------------------------------------------------------------------------|------|
| Left-drag in empty space (Bone tool)                       | Draw a new **root** bone from press → release                                                  | `BoneTool.js:32-36, 44-77` |
| Left-drag from within ~14 px of a bone's tip               | Draw a **child** bone parented to that bone                                                    | `BoneTool.js:18-29, 60-75` |
| Left-click a bone (not on tip)                             | Select that bone                                                                               | `BoneTool.js:30-32` |
| Drag with length < 5 px                                    | Cancel (treated as a click, no bone created)                                                   | `BoneTool.js:52-56` |
| Chip `⚡ Auto-Rig`                                          | Generate humanoid hips→torso→neck→head + auto-bind                                              | `main.js:263-271`, `Presets.js:45-115` |
| Chip `🔗 Auto-Bind All`                                    | Per-vertex 2-bone inverse-distance weighting across all regions                                | `main.js:272-276`, `Presets.js:125-212` |
| Chip `🔗 Bind <region> → <bone>` (shown when both selected)| Bind selected region to selected bone @ 50 % weight on every vertex                            | `main.js:279-294` |
| Left-click & drag (Weights tool, with bone selected)       | Paint additive weight (strength 0.05) on every region's vertices in 40 wu brush                | `WeightPaintTool.js:15-39` |
| Click row in **Bones** tree                                | `SelectionState.selectBone(id)`                                                                | `BoneTree.js:33` |
| Click `×` in **Bones** header                              | Delete selected bone                                                                           | `BoneTree.js:11-16` |
| Inspector ScaleX/Y, X, Y, Rot°, Length number fields       | Edit selected bone's local transform (commits on `change`)                                     | `Inspector.js:28-34` |
| Inspector **Add IK Target** / **Remove IK Target**         | Create an `ik_target` companion bone at the tip, store `ikTargetBoneId`                        | `Inspector.js:37-66` |
| Inspector **Parent Bone** dropdown (on a region)           | Set `region.parentBoneId`                                                                      | `Inspector.js:77-79, 155-177` |
| Inspector **Mesh density** slider (region selected)        | Re-mesh region, wipe old skin bindings, re-paint 50 % weights on parent bone                   | `Inspector.js:87-131` |

### 4.5 Animate mode (`AnimateMode`)

Tool dock has a single `↖ Select/Rotate` button (`AnimateMode.js:289-293`). Bones and mesh are
**hidden by default** (`AnimateMode.js:19-20`) so the user sees a clean playback.

| Trigger                                                    | What it does                                                                                  | Code |
|------------------------------------------------------------|------------------------------------------------------------------------------------------------|------|
| Left-click bone                                            | Select; begin rotate-drag                                                                      | `AnimateMode.js:246-255` |
| Drag selected bone                                         | Rotate bone toward cursor; updates `localTransform.rotation`; pose updates live               | `AnimateMode.js:257-264` |
| Click empty                                                | Deselect bone                                                                                  | `AnimateMode.js:251-254` |
| Chip `⚡ Breathing Idle`                                   | Create/replace `idle` animation w/ 2.4 s torso Y & rotation sine track, play                  | `main.js:296-303`, `Presets.js:220-287` |
| Chip `🦴 Show/Hide Bones`                                  | Toggle bone gizmo visibility (label flips, chip turns active)                                  | `main.js:304-310`, `AnimateMode.js:23-26` |
| Chip `▦ Show/Hide Mesh`                                    | Toggle triangle wireframe over each region                                                    | `main.js:312-318`, `AnimateMode.js:27-30, 210-239` |
| Timeline `▶ / ⏸`                                           | `AnimationState.toggle()`                                                                      | `Timeline.js:21-24` |
| Timeline `↻ Loop`                                          | Toggle `AnimationState.loop`                                                                   | `Timeline.js:28-32` |
| Timeline `◆ Keyframe`                                      | Snapshot selected bone's local transform onto every track at playhead                          | `Timeline.js:34-36`, `AnimateMode.js:273-287` |
| Timeline `Duration` input                                  | Sets `activeAnimation.duration`                                                               | `Timeline.js:38-42` |
| Click / drag on `#timeline-ruler`                          | Scrub playhead                                                                                 | `Timeline.js:44-52, 145-150` |
| Click a `.kf-diamond`                                       | Jump playhead to that keyframe's time                                                          | `Timeline.js:107-110` |
| Click row in **Animations** list                           | `SelectionState.selectAnimation(id)`                                                           | `AnimList.js:27` |
| Click `+` in Animations header                             | Create `animation_N`, select it                                                                | `AnimList.js:12-18` |
| **Space** anywhere                                         | Play/pause (skipped if focus is in an input)                                                   | `main.js:395-397` |

---

## 5. Affordances and feedback

**Hover & active states** (CSS in `index.html`):
- Tab buttons darken on hover, gain `#4a90d9` blue under-line when `.active` (`index.html:63-77`).
- Header buttons (Import/Export/⚙) shift background on hover; Import is `.primary` green
  (`index.html:108-114`).
- Chips and dock buttons highlight on hover; the *active* tool's dock button gets a blue
  background + border (`index.html:320-322, 352-353`).
- Panel items invert text on hover; selected items use a dark-blue background + blue text
  (`index.html:203-204`).
- Preview thumbs gain a blue border when selected (`index.html:410`).

**Tooltips**:
- Dock buttons reveal a floating `.dock-label` to the right on hover (built per-tool from
  `t.label`, `main.js:340-343`, CSS `index.html:354-368`).
- Header `⚙` button has `title="Copy debug logs"` (`index.html:596`).
- Bone-delete `×`, region-delete `×`, new-animation `+`, play/loop/keyframe buttons all have
  `title=…` (`index.html:617, 624, 663, 681-683`).
- Keyframe diamonds set `title=\`t=… v=…\`` so hovering reveals time + value
  (`Timeline.js:106`).

**Toast** (`src/ui/Toast.js`): bottom-center pill, 12.5 px text, fades after `durationMs`
(default 2400 ms). Three colors via `kind`: `info` (blue border), `success` (green), `error` (red)
(`index.html:554-576`). Fired by import success/failure, auto-rig results, auto-bind summary,
breathing idle confirmation, etc. (`main.js:119, 122, 135, 267-274, 291, 298`).

**Tipbar** (`#tipbar`, blue background; flips to warning amber via `.warning` class).
Re-evaluated on every state change by `updateContextualUI` (`main.js:230-249`). The `TIPS`
dictionary returns `[text, kind, actions[]]` per mode (`main.js:185-228`). Actions render as small
`.tip-btn` chips on the right side of the bar.

Per-mode tip text:
- **Cut** — "Import an image first." → "Use ✏ Draw to outline each part…" → "N parts cut. Move to Pose…" (`main.js:186-193`)
- **Pose** — warns if no parts; otherwise "Drag parts to assemble your character. Use the rotate handle (gold dot)…" (`main.js:194-200`)
- **Rig** — branches: no parts / no bones / no region selected / no bone selected / both selected (`main.js:201-218`)
- **Animate** — warns if no bones; otherwise "Click ⚡ Breathing Idle for an instant animation…" → "Drag the playhead, then move bones to record poses." (`main.js:219-227`)

**Attention pulse** — see Section 3. Orange glow on the next-recommended step bubble.

**Action chips** (rebuilt per mode by `updateActionChips`, `main.js:251-324`):

| Mode    | Chips                                                                                  |
|---------|----------------------------------------------------------------------------------------|
| Cut     | `+ New Part (Draw)` (green accent)                                                     |
| Pose    | *(none)*                                                                                |
| Rig     | `⚡ Auto-Rig` (green), `🔗 Auto-Bind All`, and conditionally `🔗 Bind <r>→<b>` when both region & bone are selected |
| Animate | `⚡ Breathing Idle` (green), `🦴 Show/Hide Bones` (active when on), `▦ Show/Hide Mesh` |

**Bone gizmos** (`src/ui/BoneGizmo2D.js`, drawn from Rig/Animate `drawOverlay`): each bone is a
line from origin to tip with a circle at the origin; selected bone uses a different color. Gold
(`#e8a84a`) is the bone-creation preview color in `BoneTool.drawOnTop` (`BoneTool.js:91-110`).

**Binding outline** (Rig mode only): each bound region's full vertex chain is stroked with a
dashed gold polyline (`rgba(232, 196, 122, 0.8)`, dash `[3, 2] / z`), and at the centroid a label
reads `↔ <boneName>` (`RigMode.js:74-110`).

**Mesh wireframe** appears in three places:
- Cut/Edit-Mesh tool: per-region triangle wireframe (`VertexEditTool.js:86-103`).
- Pose vertex sub-mode: triangle wireframe + vertex dots (`LayoutMode.js:395-438`).
- Animate `▦ Show Mesh` toggle: low-opacity wireframe on top of every region
  (`AnimateMode.js:210-239`).

**Weight paint brush cursor**: a thin white circle (`rgba(255,255,255,0.5)`) at the cursor sized to
40 wu × zoom — shown only while the tool is active (`WeightPaintTool.js:42-54`).

**Pose handles** (`LayoutMode.js:329-393`):
- Dashed blue AABB rect around the selected region.
- Four white square corner-handles with a blue border.
- A vertical stem from the bbox-top center up to a **gold dot** (rotation handle).
- An **orange cross** (`#ff8c00`) drawn at the current pivot (anchor) position.

**Timeline scrubber**: a 1 px red line with a downward-pointing triangle at the top
(`#timeline-scrubber`, CSS `index.html:509-518`).

---

## 6. Smart helpers

Auto-features available today:

| Helper                          | What it does                                                                                                                                  | Code |
|---------------------------------|-----------------------------------------------------------------------------------------------------------------------------------------------|------|
| Drag-and-drop atlas import      | Drop a PNG anywhere on `#canvas-wrap`; rejects non-image with toast. Onboarding overlay flashes blue while drag is held.                       | `main.js:146-169`, CSS `index.html:250` |
| `+ New Part (Draw)` chip        | Cut-mode shortcut to immediately re-enter the Poly tool after creating a region.                                                              | `main.js:319-323` |
| Auto mesh density on cut        | When closing a polygon, grid spacing = clamp(12, longestEdge/8, 48) so small parts still get interior verts and huge parts don't explode.     | `PolyDrawTool.js:71-82` |
| ⚡ Auto-Rig (humanoid spine)    | Computes AABB of all posed regions, builds hips → torso → neck → head with proportions (10%/55%/5%/25% of bbox height); root rotated π so chain points up. Calls `autoBindAll` after. | `Presets.js:45-115` |
| 🔗 Auto-Bind All                | For every region vertex, picks the 2 nearest bone *segments* (with along-bone distance heavily favored, perp damped to 0.15×). Inverse-distance normalized weights; dominant-bone wins `parentBoneId`. | `Presets.js:125-212` |
| 🔗 Bind (region → bone) chip    | Manual fallback: when both a region and bone are selected, one-click 50 % weight on every vertex.                                              | `main.js:279-294` |
| ⚡ Breathing Idle (anim preset) | Creates/reuses an `idle` animation; picks "torso" / "chest" / "spine" / non-root bone; sets 4-keyframe Y track (amp ≈ 1.5 % of bbox height) + ~1.5° rotation sway, sineInOut easing; auto-plays. | `Presets.js:220-287` |
| Mesh density slider (Inspector) | 8–80 px grid; re-meshes region, drops stale composite/skin data, repaints 50 % weights on parent bone.                                         | `Inspector.js:87-131` |
| Auto-save                       | Debounced 600 ms after any `regions/bones/animations/atlas/skin/timeline` change; also on `beforeunload`. Suspends itself on QuotaExceededError.| `Persistence.js:14-103` |
| Auto-restore on reload          | On boot, if both project JSON and atlas data-URL are in `localStorage`, rehydrate, refit viewports, hide onboarding, toast the restore summary.| `main.js:493-512`, `Persistence.js:67-81` |
| Programmatic API (power users)  | `window.MMP = { ProjectState, loadAtlasFile, switchMode, applyAutoRig, autoBindAll, applyBreathingIdle, cutPolygon, cutRect, toast, clearSaved }` | `main.js:476-484, 514` |

---

## 7. State persistence

`src/data/Persistence.js` writes to `localStorage` under three keys:

| Key                  | Contents                                              |
|----------------------|-------------------------------------------------------|
| `mmp.project.v1`     | `JSON.stringify(ProjectState.project)` — atlas meta, regions, bones, skin bindings, animations |
| `mmp.atlas.v1`       | Atlas bitmap re-encoded as a data-URL (WebP @ 0.9 quality, PNG fallback) |
| `mmp.atlas.v1.key`   | Sentinel `"<filename>|<w>x<h>"` so the bitmap is only re-encoded when the source actually changes |

**When it saves** — `scheduleSave` is wired to every domain event
(`Persistence.js:94-103`):
`regions:changed`, `bones:changed`, `animations:changed`, `atlas:changed`, `skin:changed`,
`timeline:refresh`. Each call resets a 600 ms debounce timer (`Persistence.js:14-21`). A final
`save()` runs on `beforeunload` (`Persistence.js:102`).

**Failure mode** — on `QuotaExceededError` it logs a warning and sets a `suspended` flag so the
session keeps working in memory but stops trying to write; Export-JSON still works
(`Persistence.js:38-44`).

**On reload** — `tryRestore` reads both keys, reconstructs the `ImageBitmap` from the data URL,
calls `uploadAtlas`, then `ProjectState.loadProject(project, bitmap)`. If either key is missing,
no restore happens and the user lands on the onboarding overlay. `main.js:493-512` handles the
post-restore reflow (refit viewport, hide onboarding, pin the GL canvas as active, fire a
"Restored last session — N parts, M bones" toast).

**Reset** — `window.MMP.clearSaved()` (`main.js:514`) clears all three keys and reloads.

---

## 8. Onboarding state

The empty-state overlay is `#onboarding` (`index.html:644-655`), a full-bleed flexbox child of
`#canvas-wrap`:

- Background: radial-gradient (`#1a1a1a` → `#141414`); flips to a blue gradient while a file is
  being dragged via `.dragover` (`index.html:250`, set/cleared on dragenter/dragleave/drop in
  `main.js:148-159`).
- Content (centered):
  - `🎨` icon, 64 px, 40 % opacity.
  - Title: **"Bring a character to life"** (20 px, `#ccc`).
  - Subtitle: *"Import a PNG of your character, cut it into parts, rig with bones, then animate.
    Drop a file here or click below to start."*
  - Two CTA buttons: `↑ Import Image` (green primary) and `Load Project (.json)` (gray secondary).

**Hiding logic** (`main.js:172-177`): the overlay is hidden by adding `.hidden` (`display: none`)
whenever `ProjectState.atlasBitmap` is set — i.e., immediately after either:

1. `import-btn` / `onboard-import` → `<input type="file" id="file-atlas">` → `loadAtlasFile`
   (`main.js:127-136`).
2. `onboard-load` → `<input type="file" id="file-project">` → `importProject` (which itself sets
   the atlas, `main.js:106-125`).
3. PNG drop on `#canvas-wrap` → `loadAtlasFile` (`main.js:160-169`).
4. Auto-restore from `localStorage` on boot (`main.js:493-512`).

The overlay **stays visible** until an atlas exists. There is no separate "tour" or "checklist"
overlay — once dismissed, the user is on their own with the tipbar.

The tipbar default before any import (`index.html:602`): *"Click 'Import Image' or drop a PNG to
get started."* This is later overwritten by the `TIPS.edit` function once the atlas loads.

---

## 9. Keyboard shortcuts

All shortcuts are registered in `src/main.js:394-402`. They are ignored when focus is in an
`INPUT` or `TEXTAREA`.

| Key       | Action                                  | Code                         |
|-----------|-----------------------------------------|------------------------------|
| **Space** | Toggle animation play/pause             | `main.js:397`                |
| **1**     | Switch to **Cut** mode                  | `main.js:398`                |
| **2**     | Switch to **Pose** mode                 | `main.js:399`                |
| **3**     | Switch to **Rig** mode                  | `main.js:400`                |
| **4**     | Switch to **Animate** mode              | `main.js:401`                |

Mode-local keys (registered by `ComposeViewport` / `MouseHandler`):

| Key            | Where                       | Action                                    | Code |
|----------------|-----------------------------|-------------------------------------------|------|
| **Hold Space** | any canvas                  | Pan-mode while held; left-drag pans       | `ComposeViewport.js:132-141`, `MouseHandler.js:98-103` |
| **Escape**     | Pose mode (vertex sub-mode) | Exit vertex sub-mode                      | `LayoutMode.js:216-222` |

That is the entire keyboard surface today — there are **no shortcuts** for Undo/Redo (no undo
system), Delete (deleting a region/bone requires clicking its `×`), copy/paste, frame-step,
add-keyframe, save, export, or new-animation. This is one of the more obvious gaps when planning
the iPad / general-user version, since touch users will have *fewer* substitutes than today's
desktop users.

---
