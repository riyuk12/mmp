# MMP Runtime Control & Expressivity Plan

> **Goal.** Make MMP characters **controllable from code** like Live2D and Rive — a host page sets a parameter, fires a trigger, listens for an event — *and* close the biggest **authoring-side expressivity gaps** that currently make the animations feel canned.
>
> This is a planning doc — no code changed. It synthesizes two research docs:
> - [`08a-research-runtime-control.md`](./08a-research-runtime-control.md) — runtime/SDK surfaces (Live2D, Rive, Spine, DragonBones, Character Animator)
> - [`08b-research-editor-gaps.md`](./08b-research-editor-gaps.md) — editor-side features (curve editor, drivers, NLA, FFD, …)

---

## 1. The core insight

The research converged on one thing from two directions:

- The runtime agent's #1 primitive is the **Parameter** — a named float `{min, max, default, value}` that a slider, a face tracker, or `player.setParameter()` all drive identically (Live2D's whole model).
- The editor agent's #2 priority is **Parameters/controllers** — the *authoring* surface for that exact same named float.

**They are the same object seen from two sides.** A parameter is simultaneously the thing the artist drags in the editor and the thing code writes at runtime. Build it once, expose it both ways. That makes "parameter" the spine of this entire plan.

Stacked on top: **events** (the artist places them on the timeline; code reacts) and a **state machine** (the artist wires interactivity; code just sets inputs). Both follow the same author-once / drive-from-code duality.

```
   ARTIST (editor)                          CODE (runtime)
   ──────────────                           ──────────────
   drag "Happiness" slider  ───┐   ┌───►  player.setParameter("happy", 0.8)
   place "footstep" event   ───┤ P ├───►  player.on("event", e => sfx(e.name))
   wire trigger→Wave→Idle   ───┘   └───►  player.inputs("sm").wave.fire()
                              the .mmp.json schema is the contract
```

---

## 2. What MMP has vs. what it needs

| Layer | Has today | Needs |
|---|---|---|
| Deformation | bones, LBS skin, rigid parenting | — (sufficient) |
| Posing | 2-bone + FABRIK IK | move-IK-target-in-Animate (known bug) |
| Animation | keyframe tracks on bone TRS, 6 fixed easings | **bezier curve editor**, **events**, reusable clips |
| Control abstraction | **none** | **Parameters** (named float → rig) |
| Interactivity | **none** | **State machine** (inputs → transitions) |
| Runtime | editor-only; `.mmp.json` export | **headless `mmp-runtime` player + JS API** |
| Contract | unversioned-ish `.mmp.json` | **frozen, versioned schema** carrying all the above |

The four hard gaps, in dependency order: **(1) curve editor** (cheap, unblocks expressivity now), **(2) parameters**, **(3) events**, **(4) headless runtime + state machine**.

---

## 3. The five features, sequenced

Each feature is split into **User-end QoL** (what the creator experiences) and **System-end task quality** (what makes the implementation correct/maintainable), as requested.

### Feature 1 — Bezier curve / graph editor  ★ ship first

The single biggest expressivity gap (08b §4). Today every transition is one of 6 global easings; bounce/overshoot/anticipation are unauthorable.

- **Data:** keyframes are already `{time, value, easing}` (`schema.js:55`). Add optional per-keyframe tangent handles: `{time, value, easing, tanIn?:{x,y}, tanOut?:{x,y}}`. When `tanIn/tanOut` present, interpolate with a cubic Bézier solver; else fall back to the existing easing enum (100% backward compatible).
- **User-end QoL:** a graph-view toggle on the timeline; drag handles on a selected keyframe; presets ("ease", "bounce", "overshoot") that just *write* handle values, so beginners never see the math.
- **System-end:** one new function `AnimHelper.evaluateBezier()` next to the existing `evaluate()`; the curve solver is the standard Newton-iteration cubic-bezier-easing (same as CSS `cubic-bezier`). No schema break. Reuses the timeline you already have.
- **Effort:** M. **Files:** `core/Animation.js`, `ui/Timeline.js`.

### Feature 2 — Parameters (named float → rig)  ★ the keystone

The control abstraction above bones (08a §4, 08b feature 2).

- **Data:** new `project.parameters: [{ id, name, min, max, default, value }]`. Binding model (Live2D "keyform" style): `project.parameterBindings: [{ parameterId, targets: [{ boneId, property, atMin, atMax }] }]` — at runtime, `value` lerps each target between its `atMin`/`atMax` pose. (Start linear; later allow a curve per binding, reusing Feature 1.)
- **User-end QoL:** a **Parameters panel** with sliders. Authoring is "record-at-extremes": set the slider to min, pose the rig, hit *Set Min*; slide to max, pose, *Set Max*. Done — exactly the mental model from the breathing-idle work, generalized. A param named "Happiness 0–100" needs zero new concepts (08a §4).
- **System-end:** parameters evaluate **before** animation tracks in the frame loop, so animation can also key a parameter (a track whose "boneId" is a parameterId). One evaluation order: `parameters → animation tracks → IK → world matrices → LBS`. Slots cleanly into `AnimateMode.drawFrame`'s existing pipeline.
- **Effort:** M–L. **Files:** new `core/Parameters.js`, `schema.js`, new `ui/ParameterPanel.js`, `modes/AnimateMode.js`, `state/AnimationState.js`.

### Feature 3 — Events channel

Author-once / react-from-code, near-free (08a §6, 08b feature 3).

- **Data:** `animation.events: [{ time, name, payload? }]`, sorted by time. (Sits beside `tracks` in `createAnimation`.)
- **User-end QoL:** a thin event track under the timeline ruler; tap to add a marker, name it, optional string/number payload. Visible as flags on the playhead lane.
- **System-end:** during playback, when the playhead crosses an event time, the runtime emits `player.on('event', {name, payload, time})`. In the **editor** the same emit can preview-trigger a sound. Guard against double-fire on loop wrap and on scrub (only fire on forward play, like Spine which warns about re-entrancy).
- **Effort:** S. **Files:** `schema.js`, `state/AnimationState.js`, `ui/Timeline.js`, runtime.

### Feature 4 — Headless runtime + JS API  ★ the actual "hook up to code"

Every surveyed system ships this; MMP's control lives trapped in the editor (08a §8).

- **Deliverable:** a separate entry `src/runtime/index.js` → built to `dist/mmp-runtime.js`, loadable on any page with **no editor present**. It reuses the pure core (`BoneHierarchy`, `AnimHelper`, `Skin`, `IKSolver`, the new `Parameters`) + a minimal WebGL/Canvas2D renderer, and owns its own RAF loop.
- **JS API (names borrowed from the leaders, 08a §8):**
  ```js
  const player = await MMP.load(urlOrJson, { canvas, autoplay });
  player.setParameter("happy", 0.8);        // Live2D
  player.getParameter("happy");
  player.play("idle", { loop: true });      // Spine AnimationState
  player.setBone("head", { rotation });     // Spine/DragonBones procedural
  player.inputs("sm").wave.fire();          // Rive state-machine input (Feature 5)
  player.on("event", e => sfx(e.name));     // Spine/Rive events
  player.play(); player.pause(); player.stop();
  ```
- **User-end QoL:** an editor **"Embed" button** → copies a 5-line `<script>` snippet + the exported `.mmp.json`, so a creator can paste their character into a webpage immediately. (This is the payoff moment — the same role as Rive's embed code.)
- **System-end task quality:** this forces a clean split — **pure core (no DOM)** vs **editor UI**. Audit `core/*` for editor imports and sever them. Freeze the export schema (`schemaVersion`) as the contract. Write the API against the schema, not against editor internals, so editor refactors never break embeds. Imperative setters first; reactive data-binding (modern Rive) is a later optional layer.
- **Effort:** L. **Files:** new `src/runtime/`, `data/serializer.js` (schema freeze), build config.

### Feature 5 — State machine

Interactivity where the logic lives in the asset, not the host (08a §5).

- **Data:** `project.stateMachines: [{ id, name, inputs: [{name, type:'number'|'boolean'|'trigger', default}], states: [{id, animationId, ...}], transitions: [{from, to, conditions:[{input, op, value}]}] }]`. Vocabulary borrowed from Mecanim/Rive (08a §2.6).
- **User-end QoL:** a node-graph mini-editor (states as nodes, transitions as arrows, a condition row per arrow). Ships *after* parameters + events so creators already understand inputs. Note PLAN-v2's "Solo/exclusive group" is a degenerate state machine — this is its superset.
- **System-end:** a small evaluator: each frame, read inputs → check active state's outgoing transition conditions → on match, crossfade to target animation (reuses Feature 1's blending). Triggers auto-reset after consumption (Mecanim semantics).
- **Effort:** L–XL. **Files:** new `core/StateMachine.js`, new `ui/StateMachineEditor.js`, runtime.

---

## 4. Schema evolution (the contract)

`.mmp.json` becomes the analog of `.model3.json` / `.riv` / `.skel`. Bump `version` per layer; the loader migrates upward (the Phase-1 IndexedDB migration already established this discipline).

```jsonc
{
  "version": "3.0",                    // was "2.0"
  "atlas": { ... }, "regions": [...], "bones": [...], "skin": {...},
  "animations": [                      // tracks gain bezier handles + events
    { "id", "name", "duration",
      "tracks":[{ "boneId","property","keyframes":[
                  {"time","value","easing","tanIn?","tanOut?"}]}],
      "events":[{ "time","name","payload?" }] }      // Feature 3
  ],
  "parameters":        [ {"id","name","min","max","default","value"} ],   // Feature 2
  "parameterBindings": [ {"parameterId","targets":[...]} ],               // Feature 2
  "stateMachines":     [ {"id","name","inputs","states","transitions"} ]  // Feature 5
}
```

Every field is additive and optional → a v2.0 project loads unchanged. Freeze this as **schemaVersion 3** and treat it as the public API the runtime reads.

---

## 5. Recommended build order

```mermaid
graph LR
  A[1. Curve editor] --> B[2. Parameters]
  B --> C[3. Events]
  C --> D[4. Headless runtime + JS API]
  D --> E[5. State machine]
  A -.cheap, immediate win.-> A
  D -.the payoff: embed in a page.-> D
```

1. **Curve editor** — cheapest, biggest immediate quality jump, no new concepts, unblocks blending used by 2 & 5.
2. **Parameters** — the keystone control abstraction; reuses curve evaluation.
3. **Events** — small, slots beside parameters, needed before runtime callbacks.
4. **Headless runtime + JS API** — the actual "hook up to code"; forces the pure-core/schema discipline. Ship parameters + events + track playback in v1 of the runtime.
5. **State machine** — interactivity layer on top, once creators grok inputs.

This sequence front-loads expressivity (1) and the embeddable payoff (4), and defers the heaviest conceptual piece (5) to last.

---

## 6. The pure-core discipline (system-end quality, applies throughout)

The runtime's correctness hinges on one rule: **`src/core/*` and `src/math/*` must not import editor/UI/DOM code.** Today they're already close (math is pure; `Animation`, `Skin`, `BoneHierarchy`, `IKSolver`, `Parameters` are logic-only). Action items:

- Audit core modules for stray `EventBus`/DOM imports; move side effects to the caller.
- The runtime depends on **core + a thin renderer + the schema**, nothing else.
- The editor depends on core too — so a fix in IK or skinning improves both editor and every embedded character automatically.
- Lock the schema with a version constant + a tiny validator; the JS API reads the schema, never editor state.

---

## 7. Explicitly deferred

| Feature | Why deferred | Revisit |
|---|---|---|
| Mesh-deform / FFD keyframes (per-vertex offsets) | Highest organic payoff but heavy data+UI; already out-of-scope in PLAN-v2 | v3+ |
| Reactive data-binding (ViewModels, modern Rive) | Imperative setters cover the need first; add once integrators ask | after runtime ships |
| Free-text JS expressions/drivers | `eval` is unsafe; a curated no-eval formula picker is the safe version, and it's lower-leverage than parameters | after parameters |
| Reusable clips / NLA track stack | Powerful but large; parameters + state machine cover most "reuse" needs sooner | v3 |
| Physics / springy secondary motion | Already on PLAN-v2 Phase 3; pairs naturally with parameters (param-in → param-out) | PLAN-v2 Phase 3 |

---

## 8. Open questions

1. **Renderer for the runtime** — reuse the editor's WebGL2 path (fast, but pulls in shader code) or ship a lean Canvas2D fallback for tiny embeds? Likely both, feature-detected.
2. **Bundle size budget** — Rive's `@rive-app/canvas` is the benchmark; what's our ceiling for `mmp-runtime.js`?
3. **Parameter→bone binding curve** — linear lerp at min/max first, or per-binding curve (reusing Feature 1) from day one?
4. **Distribution** — npm package (`@mmp/runtime`), single-file CDN script, or both?
5. **Schema freeze owner** — who signs off that schemaVersion 3 is stable enough to be a public contract?

---

## 9. How this fits the existing plan

- Extends **PLAN-v2** with a new pillar (runtime control) it didn't cover.
- Honors the **07-implementation-risks** discipline: additive schema + versioned migration, pure-core separation, no `eval`.
- The **parameter** primitive is also the cleanest driver for PLAN-v2's live-input ambitions (face tracking, audio lipsync) and its "springy bones" (param-in → param-out physics).
- Net new top-level concepts for the creator: exactly **two** (Parameter, Event) before the optional State Machine — deliberately minimal, per the casual-creator north star.
