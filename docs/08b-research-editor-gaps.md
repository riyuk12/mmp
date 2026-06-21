# 08b — Research: Editor-Side Authoring Gaps

> Companion to the runtime-SDK research. This doc surveys what *professional* 2D/character
> animation software offers on the **authoring** side — the editor features that make a character
> *controllable, reusable, and expressive* — and measures MMP against them. **No code was changed.**
>
> Scope reminder — MMP today (from [`01-current-state.md`](./01-current-state.md) +
> `src/core/Animation.js` + `src/ui/Timeline.js`):
> bone hierarchy with rigid parenting, per-vertex LBS skinning (`src/core/Skin.js`), keyframe
> tracks on bone **TRS only** (per-`(bone, property)` tracks), **6 hard-coded enum easings**
> (`linear / easeIn / easeOut / easeInOut / sineInOut / stepped`, `Animation.js:5-13`), 2-bone
> analytic + FABRIK IK (`src/core/IKSolver.js`), a breathing-idle preset, and a **single flat
> timeline** with diamond keyframes (`Timeline.js`). No per-key bezier handles, no events, no
> mesh-deform keys, no draw-order animation, no expressions/drivers, no reusable clips, no
> parameter/controller surface.

---

## 1. Executive summary

Across Spine, Live2D Cubism, After Effects, Rive, Toon Boom Harmony, Blender, Moho and Cavalry, the
authoring features that create *controllability and expressivity* cluster into **nine categories**:

| # | Category | One-line definition | Canonical exemplar |
|---|----------|---------------------|--------------------|
| 1 | **Curve / graph editing** | Per-keyframe bezier tangent handles + a graph view (value-vs-time) distinct from a dopesheet (timing-only) | Spine "Graph", AE "Graph Editor" |
| 2 | **Expressions / drivers** | One property procedurally drives another via a formula (`wheel.rotation = -x / radius`) | AE "expressions", Blender "drivers" |
| 3 | **Reusable clips / NLA** | A library of motions you can layer, sequence, loop and blend non-destructively | Blender "NLA", Spine track layering |
| 4 | **Constraints** | A rule that ties one transform to another (IK, path, transform, parent constraints) | Spine "transform/path constraints", Live2D "Glue" |
| 5 | **Parameters / controllers** | A named control surface (slider/joystick/null) that drives the rig; the editor-side "code handle" | Live2D "parameters", AE "Expression Controls", Rive data-bound props, Moho "Smart Bones" |
| 6 | **Events / markers** | Time-stamped, named, payload-carrying triggers fired during playback (footstep SFX, sync points) | Spine "events", AE "markers" |
| 7 | **Mesh-deform keys (FFD)** | Keyframing individual mesh **vertex offsets**, not just bone transforms | Spine "Deform"/FFD, Live2D "keyforms" |
| 8 | **Draw-order / slot animation** | Animating z-order and per-slot color/alpha/attachment over time | Spine "Draw Order" + slot color keys |
| 9 | **Blend modes / blend states** | Mixing/cross-fading multiple animations by weight or a numeric input | Spine animation mixing, Rive "Blend States" |

MMP has **partial** coverage of exactly one (constraints — only IK), and **none** of the other
eight. The single highest-leverage expressivity gap is **#1, the curve/graph editor** (see §4).

---

## 2. Feature-by-feature deep dive

### 1. Curve / graph editing — Difficulty: **M**
**What it is.** Two paired views. The *dopesheet* shows only the **timing** of keys (diamonds along a
time axis, many properties at once); the *graph* plots **value on Y vs time on X** and lets you drag
**bezier tangent handles** on each side of every key to shape acceleration ([Spine — Graph](https://en.esotericsoftware.com/spine-graph),
[Spine — Dopesheet](http://en.esotericsoftware.com/spine-dopesheet)). Spine offers per-key
**Stepped / Linear / Bezier** interpolation, **automatic vs separate (cusped) handles**, and handle
presets (Flat / Ease In / Ease Out / Bounce) ([Spine — Graph](https://en.esotericsoftware.com/spine-graph)).
AE's Graph Editor offers both a **value graph** and a **speed graph**, with weighted handles
([Adobe — Expression basics](https://helpx.adobe.com/after-effects/using/expression-basics.html)).
Toon Boom calls the equivalent the **Function Editor**.
**Best-in-class.** Spine (clean 2D-skeletal model), AE (speed graph + weighted tangents).
**Why it matters.** Snap, anticipation, overshoot, follow-through, and "ease that feels alive" all
come from custom tangents. Six fixed easings cannot express a bounce or a settle. This is the
difference between "robotic" and "characterful." It is the **#1 controllability/expressivity gap**.

### 2. Expressions / drivers — Difficulty: **L**
**What it is.** A formula attached to a property that reads other properties. AE expressions are
**JavaScript** authored via the **pick whip** (drag to link) with helpers like `wiggle(freq, amp)`,
`loopOut()`, and links to **Expression Controls**
([Adobe — Expression basics](https://helpx.adobe.com/after-effects/using/expression-basics.html),
[Adobe — Expression examples](https://helpx.adobe.com/after-effects/using/expression-examples.html)).
Blender's **Drivers** link a property to another via a scripted/expression channel
([Blender — Animation editors](https://docs.blender.org/manual/en/latest/animation/animation_editors.html)).
**Best-in-class.** AE (richest library, pickwhip UX), Blender (driver variables + modifiers).
**Why it matters.** This is the *editor-side bridge to code-controllability*: "mouth openness = audio
amplitude", "wheel rotation = -x / radius", "blink = noise". One relationship replaces hundreds of
keys and survives edits. For MMP's "code-controllable mascot" goal this is the most strategically
aligned feature — but `eval` is unsafe in a browser (see §5), so cost is **L**.

### 3. Reusable clips / NLA — Difficulty: **L**
**What it is.** Blender's **Nonlinear Animation (NLA) Editor** turns Actions into **strips** that
**reference** (not copy) the action and can be layered, looped, time-scaled and blended
non-destructively ([Blender — NLA editing](https://docs.blender.org/manual/en/latest/editors/nla/editing.html)).
Spine does the runtime equivalent with **animation mixing / track layering** (apply "walk" on track
0, "shoot" on track 1) ([Spine — In Depth](http://en.esotericsoftware.com/spine-in-depth)).
**Best-in-class.** Blender NLA (authoring), Spine tracks (layering model).
**Why it matters.** Builds a *motion library* — "wave", "blink", "bounce" become composable bricks.
Maps directly onto MMP's recipe ambitions (§6).

### 4. Constraints — Difficulty: **M** (partly present)
**What it is.** Declarative rules: **IK**, **path constraints** (follow a curve), **transform
constraints** (copy/offset another bone's TRS) ([Spine — In Depth](http://en.esotericsoftware.com/spine-in-depth)).
Live2D's **Glue** binds overlapping mesh vertices between two ArtMeshes
([Live2D — Glue](https://docs.live2d.com/en/cubism-editor-manual/glue/)). Toon Boom layers
**Bone / Curve / Envelope** deformers ([Toon Boom — Deformers](https://docs.toonboom.com/help/harmony-24/premium/getting-started/deformation.html)).
**Best-in-class.** Spine (clean constraint set), Toon Boom (curve/envelope deformers).
**Why it matters.** Constraints make rigs *controllable with few handles*. MMP has IK only; transform
& path constraints would add huge expressivity for low conceptual weight.

### 5. Parameters / controllers — Difficulty: **M**
**What it is.** A named, bounded control surface that drives the rig. Live2D **parameters** (e.g.
`Angle X`, `Mouth Open/Close`) hold **keyforms** that interpolate as the param sweeps
([Live2D — About Parameters](https://docs.live2d.com/en/cubism-editor-manual/parameter/),
[Live2D — Edit parameters](https://docs.live2d.com/en/cubism-editor-manual/edit-parameters/)). AE
**Expression Controls** (Slider/Checkbox/Angle/Color) are dummy effects that *are* a parameter
surface. Rive exposes **data-bound properties** via a View Model + **joysticks**
([Rive — Data binding](https://rive.app/blog/getting-started-with-data-binding),
[Rive — Listeners](https://help.rive.app/editor/state-machine/listeners)). Moho **Smart Bones**
are driven-key levers — one bone drives a whole expression/turn
([Moho — Features](https://moho.lostmarble.com/pages/features)).
**Best-in-class.** Live2D (parameter-driven blending is its core paradigm), Rive (data binding).
**Why it matters.** A parameter surface is *literally* the editor counterpart to a runtime API: the
SDK sets `mouthOpen = 0.7` and the rig poses itself. Strongest alignment with MMP's casual +
code-controllable goal alongside §2.

### 6. Events / markers — Difficulty: **S**
**What it is.** Named, time-stamped triggers on the timeline carrying a payload (int/float/string),
fired at runtime ([Spine — Keys](http://esotericsoftware.com/spine-keys)). Spine also supports
**audio events**. AE has comp/layer **markers**.
**Best-in-class.** Spine (typed events + audio).
**Why it matters.** The hook for sound, particle spawns, and runtime callbacks ("on `footstep`, play
SFX"). Cheap to add (a time-sorted list per animation) and a clean SDK seam.

### 7. Mesh-deform keys (FFD) — Difficulty: **L**
**What it is.** Keyframing **individual mesh vertex offsets**, so a mesh can squash/stretch/bend
beyond what bones allow. Spine calls it **Deform / Free-Form Deformation (FFD)**
([Spine — In Depth](http://en.esotericsoftware.com/spine-in-depth)); Live2D bakes vertex deltas into
parameter **keyforms** via warp/rotation **deformers**
([Live2D — About Deformers](https://docs.live2d.com/en/cubism-editor-manual/deformer/)).
**Best-in-class.** Spine (FFD), Live2D (warp deformers + keyforms).
**Why it matters.** Soft, organic, "Live2D-feel" motion (a smile curving, cloth rippling). MMP
animates bone TRS only. Data + UI cost is real (see §7).

### 8. Draw-order / slot animation — Difficulty: **M**
**What it is.** Animating **z-order** over time plus per-slot **color/alpha** and **attachment swap**
keys ([Spine — In Depth](http://en.esotericsoftware.com/spine-in-depth)).
**Best-in-class.** Spine.
**Why it matters.** A hand passing in front of/behind a body, a blink via attachment swap, a fade.
MMP has a static draw order with no keyable z / color / alpha.

### 9. Blend modes / blend states — Difficulty: **M**
**What it is.** Mixing animations by weight (Spine **mixing**) or by a numeric input (Rive **1D /
Direct Blend States** ramp one timeline up as another ramps down)
([Rive — States](https://rive.app/docs/editor/state-machine/states),
[Spine — In Depth](http://en.esotericsoftware.com/spine-in-depth)).
**Best-in-class.** Rive (1D blend), Spine (track mixing).
**Why it matters.** Smooth idle→walk→run transitions and parameter-driven blends; pairs with §3 & §5.

---

## 3. Gap table

| Feature | Has it today? | Spine | Live2D | AE | Rive | Toon Boom | Blender | Difficulty (MMP) | Why it matters |
|---------|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|---|
| Per-key bezier curve/graph editor | **No** (6 enum easings) | ✅ Graph | ✅ (curve handles) | ✅ Graph Editor | ✅ | ✅ Function Editor | ✅ Graph/F-Curve | **M** | #1 expressivity lever; ease/snap/overshoot |
| Expressions / drivers | **No** | ~ | ~ | ✅ JS expr | ✅ data-bind | ~ | ✅ Drivers | **L** | property-drives-property; code bridge |
| Reusable clips / NLA | **No** (flat anim list) | ✅ tracks | ✅ motions | ~ | ✅ states | ~ | ✅ NLA | **L** | composable motion library |
| Transform / path constraints | **No** | ✅ | ✅ Glue | ✅ parent/expr | ✅ | ✅ deformers | ✅ | **M** | few-handle control |
| IK | **Partial** (2-bone + FABRIK) | ✅ | ✅ | ~ | ✅ | ✅ | ✅ | — | reach/foot-plant |
| Parameters / controllers | **No** | ~ | ✅ params | ✅ Expr Controls | ✅ data-bind | ✅ Master Ctrl | ✅ custom props | **M** | the SDK's pose surface |
| Events / markers (+ audio) | **No** | ✅ events+audio | ~ | ✅ markers | ✅ events | ~ | ✅ markers | **S** | SFX / callbacks / sync |
| Mesh-deform keys (FFD) | **No** (TRS only) | ✅ FFD | ✅ keyforms | ✅ puppet | ✅ | ✅ envelope | ✅ shape keys | **L** | organic squash/stretch |
| Draw-order animation | **No** (static) | ✅ | (z via deformer) | ✅ index | ✅ | ✅ | ✅ | **M** | front/behind, blink swap |
| Slot color / alpha keys | **No** | ✅ | ✅ opacity | ✅ | ✅ | ✅ | ✅ | **S** | fades, tints, flashes |
| Blend modes / blend states | **No** | ✅ mixing | ✅ param blend | ✅ | ✅ 1D/Direct | ~ | ✅ NLA blend | **M** | idle↔walk transitions |

`~` = possible but not a first-class named feature.

---

## 4. The graph / curve editor gap (the #1 expressivity gap)

**Today.** MMP interpolates with **6 hard-coded enum easings** (`Animation.js:5-13`) and stores
keys as `{time, value, easing}` (`Animation.js:112-121`). The timeline is **diamonds only**
(`Timeline.js:101-112`) — a *dopesheet with no graph*. There are **no per-keyframe tangent handles**,
so every transition between two keys is one of six global shapes. You cannot author a bounce, an
overshoot/settle, anticipation, or any asymmetric ease.

**What a real curve/graph editor provides:**

| Capability | Spine name | AE name | MMP has? |
|---|---|---|:-:|
| Value-vs-time **graph view** | Graph | Value Graph | No |
| Timing-only multi-property view | Dopesheet | Layer bars | ~ (diamonds) |
| **Speed** (derivative) view | — | Speed Graph | No |
| Per-key **bezier handles** (in + out) | Bezier curve handles | Bezier handles | No |
| **Weighted** tangents | (handle length) | weighted handles | No |
| **Auto vs separate (cusp)** handles | Automatic / Separate | auto / continuous / separate | No |
| Handle presets (Ease In/Out, Flat, Bounce) | Handle presets | keyframe assistants | ~ (6 enums) |
| **Stepped** hold | Stepped | Hold | ✅ |

Sources: [Spine — Graph](https://en.esotericsoftware.com/spine-graph),
[Spine — Dopesheet](http://en.esotericsoftware.com/spine-dopesheet),
[Spine v4 curve-editor blog](http://en.esotericsoftware.com/blog/Spine-v4-beta-it-has-a-curve-editor),
[Adobe — Expression basics (Graph Editor)](https://helpx.adobe.com/after-effects/using/expression-basics.html).

**Why it's #1.** The keyframe data model is already 90% there. Replace the `easing` enum with an
optional cubic-bezier control-point pair (`{cx1,cy1,cx2,cy2}` in the normalized 0–1 segment space —
exactly how Spine/CSS `cubic-bezier()` encode it) and add a graph canvas where each diamond grows
two draggable handles. The six presets become bezier presets, so old projects are forward-compatible.
This is the cheapest path (**M**) to the largest expressivity jump.

---

## 5. The expressions / drivers gap

**The idea.** Let one property be *computed* from others: `mouthOpen = audioAmplitude`,
`wheel.rotation = -root.x / radius`, `tail.rotation = wiggle(2, 15)`. AE does this with JavaScript
expressions + a **pick whip** to author the property link, plus helpers like `wiggle()` and
`loopOut()` ([Adobe — Expression basics](https://helpx.adobe.com/after-effects/using/expression-basics.html)).
Blender does it with **Drivers** (a target property + variables + a scripted expression)
([Blender — Animation editors](https://docs.blender.org/manual/en/latest/animation/animation_editors.html)).
Moho's **Smart Bones** are the no-code version: one bone drives a baked action
([Moho — Features](https://moho.lostmarble.com/pages/features)).

**Why it's the editor-side bridge to "controllable by code."** A driver/parameter is a *contract*:
the SDK writes one number, the rig recomputes itself. That is the same surface the runtime exposes.

**Safe implementation in a browser (NO `eval`, NO `new Function`):** two viable approaches —
1. **Tiny formula parser** — a shunting-yard/Pratt expression evaluator supporting `+ - * / %`,
   parentheses, a whitelisted function set (`sin`, `cos`, `clamp`, `lerp`, `wiggle`, `noise`,
   `loop`) and a whitelisted variable namespace (other tracks' values, `time`, parameters). No
   arbitrary code; the parser only emits known AST nodes. ~300–500 LOC.
2. **Node graph (no-code)** — Rive-style boxes (Property → Math → Property) wired visually; safest
   and most casual-friendly, but more UI. Maps to Rive's data-binding + converter model
   ([Rive — Data binding](https://rive.app/blog/getting-started-with-data-binding)).

For MMP's casual audience, start with a curated **driver picker** ("drive *Mouth Open* from *Audio
Amplitude / a Slider / another bone*") backed by the tiny parser — not a free-text JS field.

---

## 6. Reusable clips / NLA

**Today.** MMP has a **flat animation list** (`AnimList`, one active animation at a time,
`AnimationState.activeAnimation`). Animations are siloed — no layering, no sequencing, no blending.
"Breathing idle" cannot run *under* a "wave" without re-keying both.

**The model to adopt.** Blender's **NLA** treats each animation as a **strip that references** the
underlying action and can be **layered, looped, time-scaled and blended** non-destructively; you
"Push Down" an action to make a strip ([Blender — NLA editing](https://docs.blender.org/manual/en/latest/editors/nla/editing.html)).
Spine reaches the same end via **track layering / mixing** (idle on track 0, wave on track 1,
cross-faded) ([Spine — In Depth](http://en.esotericsoftware.com/spine-in-depth)).

**What MMP would need:**
- A **track stack** above the current single timeline (track index + blend weight per clip).
- Animations become **referenceable clips** (already are — just stop treating the list as exclusive).
- A **mixer** in `AnimHelper.apply`: instead of "reset to rest, apply one animation", accumulate
  weighted contributions across active clips (additive vs override per track).
- Time remap per strip (offset, scale, loop count).

This is the natural home for the §6 "recipes" idea in [`PLAN-v2.md`](./PLAN-v2.md) — recipes become
NLA strips you stack.

---

## 7. Mesh-deform keyframes (FFD)

**Today.** MMP skins meshes with LBS (`Skin.js`) and animates **bone TRS only**. A vertex can only
move because a bone moved. There is *no* channel to nudge a single vertex over time.

**What Spine/Live2D add.** Spine **Deform/FFD** keys store, per keyframe, an **array of per-vertex
offsets** for a mesh, interpolated like any other track
([Spine — In Depth](http://en.esotericsoftware.com/spine-in-depth)). Live2D bakes equivalent vertex
deltas into parameter **keyforms** driven by **warp/rotation deformers**
([Live2D — About Deformers](https://docs.live2d.com/en/cubism-editor-manual/deformer/)).

**Data cost (MMP).** A new track type `{ type:'deform', regionId, keyframes:[{time, offsets:Float32Array(2*N), easing}] }`.
For an N-vertex mesh each key is 2·N floats — fine for tens of vertices, heavier for hundreds.
Evaluation: lerp each component, add the deformed offset *after* LBS in the render path.

**UI cost.** A "deform" sub-mode where, at a given time, you drag mesh vertices and a key captures
the delta vector field; the curve editor (§4) then governs interpolation. Plus per-vertex selection,
multi-vertex transforms, and the wireframe already exists (`AnimateMode.js:210-239`). Real cost; this
is why it's **L** and arguably a v3 feature for a casual tool (it's on the explicit out-of-scope list
in `PLAN-v2.md`).

---

## 8. Recommendation — the 5 highest-leverage editor features

Ranked for MMP's **casual-creator + code-controllable** goal:

| Rank | Feature | Difficulty | One-paragraph justification |
|---|---|:-:|---|
| **1** | **Per-key bezier curve/graph editor** | **M** | Biggest expressivity-per-dollar in the doc. The data model is already `{time,value,easing}`; swap `easing` for an optional `cubic-bezier(cx1,cy1,cx2,cy2)`, keep the 6 presets as named beziers (zero-migration), add a graph canvas where diamonds grow handles. Turns every motion from "robotic" to "characterful" and unblocks bounce/overshoot/settle that 6 enums can never express. |
| **2** | **Parameters / controllers** | **M** | The editor-side mirror of the runtime API. A named, bounded control (slider/joystick) that drives bones via keyforms is *exactly* what "code sets `mouthOpen=0.7` and the rig poses itself" needs. Live2D proves casual users grok parameters. Doubles as the UI for §3 and the target of §5. |
| **3** | **Events / markers (incl. audio)** | **S** | Cheapest real feature here — a time-sorted `{time, name, payload}` list per animation. Immediately enables SFX, particle spawns, lipsync sync points, and a clean SDK callback seam ("on `footstep`…"). High value, tiny surface. |
| **4** | **Reusable clips / NLA (track stack + mixer)** | **L** | Converts the flat animation list into a composable motion library — the technical substrate for "recipes" (`PLAN-v2.md`). Layer breathing-idle under a wave; blend idle→walk. Larger because it touches the evaluation core (`AnimHelper.apply` must become a weighted mixer), but it multiplies the value of every preset MMP ships. |
| **5** | **Safe driver picker (lightweight expressions)** | **L** | The strategic bridge to code-controllability. Ship as a *curated picker* ("drive Mouth Open from Audio / Slider / bone") over a tiny no-`eval` formula parser, not a free-text JS box. Lower casual risk, full SDK alignment. Sequence it after #2 (parameters are its inputs/outputs). |

**Deliberately deferred:** **Mesh-deform keyframes (FFD)** — highest organic-motion payoff but **L**
data+UI cost, and already flagged out-of-scope for the casual product in `PLAN-v2.md`. Defer to v3.
Likewise **draw-order animation** is lower priority than the five above for a single-character tool.

---

## 9. Citations

**Spine**
- Graph editor — https://en.esotericsoftware.com/spine-graph
- Dopesheet — http://en.esotericsoftware.com/spine-dopesheet
- Keys (events, stepped) — http://esotericsoftware.com/spine-keys
- In Depth (mixing, constraints, FFD, draw order, slots) — http://en.esotericsoftware.com/spine-in-depth
- v4 curve-editor blog — http://en.esotericsoftware.com/blog/Spine-v4-beta-it-has-a-curve-editor

**Live2D Cubism**
- About Parameters — https://docs.live2d.com/en/cubism-editor-manual/parameter/
- Add/Delete Keys (keyforms) — https://docs.live2d.com/en/cubism-editor-manual/edit-parameters/
- About Deformers (warp/rotation) — https://docs.live2d.com/en/cubism-editor-manual/deformer/
- Glue — https://docs.live2d.com/en/cubism-editor-manual/glue/

**Adobe After Effects**
- Expression basics (pickwhip, Graph Editor) — https://helpx.adobe.com/after-effects/using/expression-basics.html
- Expression examples (wiggle, loopOut, controls) — https://helpx.adobe.com/after-effects/using/expression-examples.html

**Rive**
- Data binding (core concepts) — https://rive.app/blog/getting-started-with-data-binding
- Data binding (shared language) — https://rive.app/blog/data-binding-in-rive-a-shared-language-for-designers-and-developers
- States / blend states — https://rive.app/docs/editor/state-machine/states
- Listeners — https://help.rive.app/editor/state-machine/listeners
- State machine intro — https://rive.app/blog/how-state-machines-work-in-rive

**Toon Boom Harmony**
- How to Use Deformers (bone/curve/envelope) — https://docs.toonboom.com/help/harmony-24/premium/getting-started/deformation.html
- Master Controller → Deformers — https://learn.toonboom.com/modules/master-controllers/topic/applying-the-coordinates-of-a-master-controller-widget-to-deformers
- Deformer on Deformer Wizard — https://docs.toonboom.com/help/harmony-24/premium/master-controller/about-deformer-on-deformer.html

**Blender**
- Animation editors (drivers, graph) — https://docs.blender.org/manual/en/latest/animation/animation_editors.html
- NLA editing (strips, push down, blend) — https://docs.blender.org/manual/en/latest/editors/nla/editing.html

**Moho / Cavalry**
- Moho features (Smart Bones) — https://moho.lostmarble.com/pages/features
- Moho Pro 14 — https://moho.lostmarble.com/products/moho-pro-14
