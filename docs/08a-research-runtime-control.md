# 08a — Research: Runtime Control Surfaces for 2D Animation

> **Purpose.** MMP today produces rigged characters with bone animations and exports `.mmp.json`, but has **no runtime control surface** — no way for external code to set a "happy" parameter, trigger a "wave" state, or react to events. The user wants controls they can "hook up to code like Live2D or Rive."
>
> This doc researches how the leading runtime-controllable 2D animation systems expose their characters to code, so we can design MMP's equivalent. Scope is the **runtime / SDK / code-facing API**, not the editors. Every claim is cited.
>
> **No code was changed.** This is a research corpus. The companion gap list (§8) feeds the roadmap in [`PLAN-v2.md`](./PLAN-v2.md).

---

## 1. Executive summary — the four archetypes of runtime control

Across the surveyed systems, "let code drive the character" reduces to four archetypes. Most mature systems combine two or more.

| # | Archetype | One-liner | Best for | Primary systems |
|---|---|---|---|---|
| **A** | **Parameter-driven** | Code writes named floats (`ParamAngleX = 30`) that deform the mesh continuously. | Continuous/analog control; **live input** (face tracking, audio amplitude). | **Live2D** (canonical); Character Animator (behaviors map live input → puppet); Rive number inputs / data-binding numbers. |
| **B** | **State-machine-driven** | Code sets **inputs** (number/bool/trigger); a graph of states + transition conditions decides which animation plays and blends. | **Interactive** characters/UI where logic lives in the asset, not the host. | **Rive** (canonical); Unity Mecanim (the conceptual ancestor). |
| **C** | **Animation-track-driven** | Code names a clip and plays/queues/crossfades it on a track. | Game characters with discrete actions (idle/run/jump) + procedural overrides. | **Spine** (`AnimationState`); **DragonBones**; Live2D motions (`CubismMotionManager`). |
| **D** | **Event / callback** | The asset fires named events back to code at specific times; code does the side effect. | Sync gameplay/audio/spawns to animation; report UI intent (open-url, ratings). | **Spine** (keyframe events); **Rive** (Rive Events incl. open-url). |

**The pattern that matters most for a casual-creator tool:** Live2D's **Parameter** (A) is the cleanest hook for *both* code and live input — a named float with min/max/default is trivially driven by a slider, a face tracker, or an audio meter (§4). Rive's **State Machine** (B) is the cleanest model for *interactive* behavior because the logic lives in the asset, so the host code stays tiny (§5). These two are not mutually exclusive — Rive itself exposes number inputs (A) feeding a state machine (B), and modern Rive prefers **data binding** over imperative input setters ([Rive parameters API](https://rive.app/docs/runtimes/web/rive-parameters)).

---

## 2. Per-system deep dives

### 2.1 Live2D Cubism (Parameter archetype, canonical)

**Control primitive: the Parameter.** A model is updated by writing parameter values through the `CubismModel` interface and then calling `update()`. The SDK manual is explicit: *"The update process for a Cubism model is accomplished by setting the target model by passing the parameters and values to be updated through the `CubismModel` interface, such as `CubismModel.setParameterValueById()`, and calling `CubismModel.update()`"* ([Update Model Parameters](https://docs.live2d.com/en/cubism-sdk-manual/about-parameterupdating-of-model/)).

**Runtime API (Web / TypeScript)** — three write modes (overwrite, add, multiply) plus a getter ([Parameter Operation](https://docs.live2d.com/en/cubism-sdk-manual/parameters/)):

```ts
// overwrite, add, multiply, read
model.setParameterValueById(id, value, weight);
model.addParameterValueById(id, value, weight);
model.multiplyParameterValueById(id, value, weight);
model.getParameterValueById(id);

// IDs are interned; e.g. ParamAngleX set to 30 with full weight:
_model.setParameterValueById(
  CubismFramework.getIdManager().getId("ParamAngleX"), 30.0, 1.0
);
```

(Native C++ is `SetParameterValue` / `AddParameterValue` / `MultiplyParameterValue` / `GetParameterValue`; Java drops the capitalization.) ([Parameter Operation](https://docs.live2d.com/en/cubism-sdk-manual/parameters/))

Standard parameter IDs are conventional names like **`ParamAngleX`, `ParamAngleY`, `ParamAngleZ`, `ParamEyeLOpen`, `ParamEyeROpen`, `ParamMouthOpenY`** etc. Each carries a **min / max / default** defined in the model; mouth-open is a 0→1 range (*"mouth open/close is created with a parameter of 0 to 1"*) ([Lip-sync](https://docs.live2d.com/en/cubism-sdk-manual/lipsync/)).

**Critical update-loop semantic:** parameter writes after `update()` are *not* reflected until the next `update()`, and `update()` is expensive — *"Manipulation of parameter values after `CubismModel.update()` is not reflected… this process is highly burdensome, so we recommend that you combine them into one"* ([Parameter Operation](https://docs.live2d.com/en/cubism-sdk-manual/parameters/)). So the loop is: write all params → single `update()` → draw.

**How parameters drive deformation.** A parameter is an axis with **keyforms** at discrete parameter values; the runtime interpolates mesh vertices between keyforms based on the current value, and parameters feed deformers (warp/rotation) that move bound art. *"Calling `CubismModel.update()` causes Cubism Core to perform an update process, updating vertex information… based on the values of parameters and parts"* ([Parameter Operation](https://docs.live2d.com/en/cubism-sdk-manual/parameters/)). This is the blendshape model (§4).

**Motions (track-style, archetype C).** `.motion3.json` files key parameter values over time. Playback is managed by **`CubismMotionManager`** (extends `CubismMotionQueueManager`), which tracks a playing motion's **priority** and the priority of the upcoming motion; you call `CubismMotionManager.updateMotion()` each draw to apply the currently-playing motion's parameters ([About Motion](https://docs.live2d.com/en/cubism-sdk-manual/motion/)). A **separate `CubismMotionManager` instance** is used for **expressions** vs. normal motion so they layer ([Expression Motion](https://docs.live2d.com/en/cubism-sdk-manual/expression/), [Multi-motion management](https://docs.live2d.com/4.2/en/cubism-sdk-tutorials/multi-motion-management-web/)).

**Physics (`physics3.json`).** A pendulum/secondary-motion simulation that reads **input parameters** and writes **output parameters** (e.g., body angle → hair sway), referenced from `.model3.json` ([Json](https://docs.live2d.com/en/cubism-sdk-manual/json-unity/)).

**Lip-sync (live-input pattern).** The SDK resolves the lip-sync parameter via `GetLipSyncParameterId()`, then scales audio volume (0→1) into it: `model.addParameterValue(lipsyncParameterId, audioValue, 0.8f)` before `update()` ([Lip-sync](https://docs.live2d.com/en/cubism-sdk-manual/lipsync/)). This is the textbook "live input drives a parameter" loop.

**File format that carries control metadata.** `.model3.json` is the manifest: *"The path to facial expressions, physics, poses, eye blinking, lip-sync, user data, and motion can be obtained from .model3.json,"* parsed by `CubismModelSettingJson` ([Json](https://docs.live2d.com/en/cubism-sdk-manual/json-unity/)). Sidecars: `.cdi3.json` (display info: human-readable parameter/part names + groups for UI), `.physics3.json`, `.motion3.json`, expression `.exp3.json`. Hit areas are named regions declared in `.model3.json` for tap detection.

**Web embed (`pixi-live2d-display`).** A community PixiJS plugin; the low-level Live2D core model is reachable via `model.internalModel` for `setParameterValueById` ([pixi-live2d-display motions](https://guansss.github.io/pixi-live2d-display/motions_expressions/)):

```js
import * as PIXI from 'pixi.js';
import { Live2DModel } from 'pixi-live2d-display';
window.PIXI = PIXI;

const app = new PIXI.Application({ view: document.getElementById('canvas') });
const model = await Live2DModel.from('shizuku.model.json');
app.stage.addChild(model);

model.on('hit', (areas) => {
  if (areas.includes('body')) model.motion('tap_body');
  if (areas.includes('head')) model.expression();
});
```

---

### 2.2 Rive (State-machine archetype, canonical)

**Control primitives: State Machine + Inputs.** A **state machine** transitions between animation states *"in response to inputs such as triggers, booleans, and numbers"*; each runtime *"provides APIs for reading and updating these inputs at runtime"* ([State Machines](https://rive.app/docs/runtimes/state-machines)). Three input types ([Inputs](https://help.rive.app/editor/state-machine/inputs)):

| Input type | Code surface | Use |
|---|---|---|
| `Number` | `input.value` (get/set) | analog (e.g., scroll position, health) |
| `Boolean` | `input.value` (get/set) | toggles (e.g., `isOpen`) |
| `Trigger` | `input.fire()` | one-shot events (e.g., `onClick`) |

**Runtime API (`@rive-app/canvas`).** Initialize, then fetch inputs by state-machine name ([web state machines](https://rive.app/docs/runtimes/web/state-machines), [rive parameters](https://rive.app/docs/runtimes/web/rive-parameters)):

```js
const r = new rive.Rive({
  src: 'https://cdn.rive.app/animations/vehicles.riv',
  canvas: document.getElementById('canvas'),
  autoplay: true,
  stateMachines: 'bumpy',
  onLoad: () => {
    const inputs = r.stateMachineInputs('bumpy'); // StateMachineInput[]
    const level  = inputs.find(i => i.name === 'Level');
    level.value = 2;                 // number / boolean
    const press  = inputs.find(i => i.name === 'Press');
    press.fire();                    // trigger
  }
});
r.play(); r.pause(); r.stop();
```

The `StateMachineInput` interface is literally `{ type, name, value (get/set), fire(), delete() }` ([rive parameters](https://rive.app/docs/runtimes/web/rive-parameters)).

**Data binding (newer, preferred).** Rive now recommends **data binding over imperative input setters**: *"deprecated. Use Data binding for new work where possible"* ([rive parameters](https://rive.app/docs/runtimes/web/rive-parameters)). A **ViewModel** is a template of typed properties (Number, String, Boolean, Color, Enum, nested); a **ViewModelInstance** holds the values and is bound via `artboard.bindViewModelInstance(instance)` or `machine.bindViewModelInstance(instance)` ([Data Binding concepts](https://rive.app/blog/getting-started-with-data-binding), [ViewModel architecture](https://deepwiki.com/rive-app/rive-runtime/7.1-viewmodel-architecture)). The host reads/writes properties reactively (e.g., React hooks `useViewModelInstanceString`) instead of polling inputs ([rive-react data binding](https://thedocumentation.org/rive-react/data_binding/setup/)). Enums act as named mode switches ("success"/"fail") ([Data Binding concepts](https://rive.app/blog/getting-started-with-data-binding)).

**Events (archetype D).** The asset reports back via **Rive Events**. Subscribe with `on()` ([Rive Events](https://help.rive.app/runtimes/rive-events), [rive parameters](https://rive.app/docs/runtimes/web/rive-parameters)):

```js
rive.on(rive.EventType.RiveEvent, (event) => {
  const e = event.data;
  if (e.type === rive.RiveEventType.OpenUrl) window.open(e.url);
  if (e.type === rive.RiveEventType.General) console.log(e.properties);
});
```

Two types: `RiveEventType.General` (custom name + arbitrary properties like `rating`, `message`) and `RiveEventType.OpenUrl`. With `automaticallyHandleEvents: true` the runtime opens URLs for you; otherwise you handle every event manually ([rive parameters](https://rive.app/docs/runtimes/web/rive-parameters)). **Listeners** (pointer enter/exit/click areas) are authored in-editor and can set inputs or fire events ([Listeners](https://help.rive.app/editor/state-machine/listeners)).

**Nested artboards.** Artboards can embed other artboards; child state machines run inside parents, and data binding can drive nested instances ([ViewModel architecture](https://deepwiki.com/rive-app/rive-runtime/7.1-viewmodel-architecture)).

**File format.** Single binary `.riv` carries artboards, animations, state machines, inputs, view models, and events. **Conceptual lineage:** Rive's state machine is explicitly Mecanim-like (§2.6).

---

### 2.3 Spine (Animation-track archetype, canonical)

**Control primitive: `AnimationState` over tracks.** *"Setting the animation for a track is done by calling `setAnimation`, which replaces the current animation and any queued animations on that track… To queue animations to play in the future, call `addAnimation`"* ([Applying Animations](http://en.esotericsoftware.com/spine-applying-animations)).

```ts
// spine-ts / spine-webgl
state.setAnimation(0, "idle", true);          // track 0, loop
const entry = state.addAnimation(0, "jump", false, 0); // queue after idle
state.setAnimation(1, "shoot", false);        // track 1 layers on top
```

`setAnimation`/`addAnimation` return a **`TrackEntry`** that customizes that playback instance (mixDuration, timeScale, alpha, listeners) ([TrackEntry](https://nadako.github.io/hxspine/spine/TrackEntry.html)).

**Mixing / crossfade.** Default and pairwise mix durations live in **`AnimationStateData`**: `data.defaultMix = 0.2; data.setMix("walk", "run", 0.4)` ([Applying Animations](http://en.esotericsoftware.com/spine-applying-animations)). Per-frame, you call `state.update(deltaTime)` then `state.apply(skeleton)`.

**Events (archetype D).** User-defined **keyframe events** ("purple keys") fire to an `AnimationStateListener` with six callbacks — `start, interrupt, end, complete, dispose, event` — and the `event` carries a `Spine.Event` with `data.name`, `intValue`, `floatValue`, `stringValue` ([Spine events & callbacks](https://esotericsoftware.com/spine-unity-events)). Typical use: match `e.data.name === "footstep"` → play a sound; or spawn a particle at the bone position. **Warning from the docs:** don't call `setAnimation()` inside an `end` handler (infinite recursion); subscribe to a specific `TrackEntry.end` instead ([Spine events & callbacks](https://esotericsoftware.com/spine-unity-events)).

**Runtime bone manipulation (procedural override, archetype A-adjacent).** Code can set a bone's local rotation for aim/look-at, but **ordering matters**: apply the animation pose, set the bone's local transform, then recompute world transforms ([Runtime Skeletons](http://en.esotericsoftware.com/spine-runtime-skeletons), [issue #1803](https://github.com/EsotericSoftware/spine-runtimes/issues/1803)):

```ts
state.apply(skeleton);
head.rotation = head.worldToLocalRotation(angleToMouse); // local space
skeleton.updateWorldTransform();                          // re-solve + constraints
```

**Constraints at runtime.** Positioning an **IK target bone** lets IK adjust the chain; `updateWorldTransform()` solves IK/transform/path constraints in the correct order ([IK constraints](http://esotericsoftware.com/spine-ik-constraints), [Runtime Skeletons](http://en.esotericsoftware.com/spine-runtime-skeletons)).

**Skins (outfit/part swap).** `skeleton.setSkin(skin)` then `setSlotsToSetupPose()`; combine via an empty skin + `addSkin()`; skins can be built programmatically at runtime, not just in-editor ([Runtime Skins](http://en.esotericsoftware.com/spine-runtime-skins)).

**File format.** `.skel` (binary) / `.json` skeleton + atlas; events, skins, constraints all serialized. **Runtime:** `spine-ts` / `spine-webgl`.

---

### 2.4 DragonBones (Animation-track archetype, open-source)

Armature/animation API close to Spine, MIT-licensed ([DragonBonesJS LICENSE](https://github.com/DragonBones/DragonBonesJS/blob/master/LICENSE)). Core methods on `armature.animation` ([dragonBones.Animation](https://docs.egret.com/dragonbones/en/docs/api/dragonBones.Animation)):

```js
armature.animation.play("walk", -1);        // playTimes: -1 default, 0 loop, N times
armature.animation.fadeIn("run", 0.3);       // crossfade
armature.animation.gotoAndStopByTime("walk", 0.5);
// frame-accurate procedural control of e.g. an aiming bone:
armature.animation.gotoAndStopByProgress("aim", t);
```

Bones expose a transform (scale/rotation/translation) you can drive each frame — the docs cite *"moving a character's hand according to mouse movement"* via `gotoAndStopByProgress()` ([Armature](http://dragonbones.effecthub.com/asdoc/V2/dragonBones/Armature.html), [Animation](http://dragonbones.effecthub.com/asdoc/V2/dragonBones/animation/Animation.html)). **No first-class state machine or input model** — it is track-playback + bone access. JS runtime: `DragonBonesJS` (works with PixiJS/Phaser). File format: `*_ske.json` (skeleton) + `*_tex.json/png` (atlas).

---

### 2.5 Adobe Character Animator (live-input → parameter pattern)

Less code-facing; the relevant pattern is **live input mapped to puppet via Behaviors** ([Behaviors](https://helpx.adobe.com/adobe-character-animator/using/behaviors.html)):

- **Live inputs:** webcam (face tracking), microphone (lip sync), keyboard (trigger layers to hide/show), mouse (warp handles) ([Tips for streaming](https://helpx.adobe.com/adobe-character-animator/using/tips-and-tricks-for-streaming.html)).
- **Face behavior** drives head/eyes/eyebrows/nose/mouth from webcam — the parameter pattern, just authored visually instead of via a setter ([Behaviors](https://helpx.adobe.com/adobe-character-animator/using/behaviors.html)).
- **Lip Sync** moves the mouth from mic/webcam amplitude (same as Live2D's `ParamMouthOpenY` loop).
- **Triggers** are saved poses/artwork bound to **keyboard shortcuts** — discrete state changes, conceptually Rive triggers driven by a person instead of code.
- **Dangle** = physics secondary motion (sway/collision) — Live2D's `physics3.json` analog.

Takeaway for MMP: even a tool with **no scripting API** is "controllable" if its parameters/triggers are bound to live input streams. The control vocabulary is the same (parameters + triggers); only the *driver* differs (a human/webcam vs. code).

---

### 2.6 Unity Animator / Mecanim (conceptual grounding only)

Rive's model is explicitly Mecanim-inspired ([Rive state machine guide](https://rive.app/blog/how-state-machines-work-in-rive)). Mecanim parameters are **float / int / bool / trigger**; a state machine transitions between states whose conditions read those parameters; **blend trees** interpolate clips by a float parameter. The 1:1 mapping to Rive: Mecanim `float/int/bool/trigger` → Rive `Number/Number/Boolean/Trigger`; Mecanim blend tree → Rive blend state; Mecanim transition conditions → Rive transition conditions. This is the canonical state-machine vocabulary MMP should borrow names from.

---

## 3. Comparison matrix

| Capability | Live2D | Rive | Spine | DragonBones | Character Animator |
|---|---|---|---|---|---|
| **Parameters (named floats)** | ✅ canonical (`ParamX`, min/max/default) [1] | ✅ Number inputs / data-binding numbers [4] | ⚠️ via direct bone/constraint values, no named-float layer | ⚠️ via bone transforms | ✅ behavior params (live-driven) [13] |
| **State machine** | ❌ (motion priority only) [2] | ✅ canonical [3] | ❌ (track queue, not graph) | ❌ | ⚠️ triggers, no graph |
| **Events → code** | ⚠️ UserData/hit areas | ✅ Rive Events (General/OpenUrl) [5] | ✅ keyframe events + 6 callbacks [6] | ⚠️ frame events | ❌ (live perf, not callbacks) |
| **Data binding (reactive)** | ❌ | ✅ ViewModels [7] | ❌ | ❌ | ❌ |
| **Runtime bone access** | ⚠️ via parameters (not raw bones) | ⚠️ via inputs (not raw bones) | ✅ direct `bone.rotation` + `updateWorldTransform` [8] | ✅ bone transforms [9] | ❌ |
| **Blend / mix / crossfade** | ✅ weighted params + motion fade [2] | ✅ state blending | ✅ `setMix`/`AnimationStateData` [10] | ✅ `fadeIn` [9] | ✅ blended behaviors |
| **Physics / secondary motion** | ✅ `physics3.json` pendulum [11] | ✅ (built-in) | ✅ physics constraints (4.2) [12] | ⚠️ limited | ✅ Dangle [13] |
| **File format** | `.model3.json` + sidecars [11] | `.riv` (binary) | `.skel`/`.json` + atlas | `*_ske.json` + atlas | `.puppet` (proprietary) |
| **Web runtime package** | Cubism SDK for Web / `pixi-live2d-display` [14] | `@rive-app/canvas` [3] | `spine-ts` / `spine-webgl` | `DragonBonesJS` | none (desktop app) |
| **License** | SDK free; **Publication License** required to release (small biz exempt) [15] | **MIT** (runtimes open source) [16] | Editor **$70/$330**; runtime license tied to editor purchase [17] | **MIT** [18] | Adobe CC subscription |

*Citations keyed below in §9.*

---

## 4. The "parameter" concept distilled (Live2D's key idea)

**A parameter is a named float with `{ min, max, default }` that drives deformation.** That is the entire interface. `ParamMouthOpenY` ranges 0→1; `ParamAngleX` might range −30→30 with default 0 ([Parameter Operation](https://docs.live2d.com/en/cubism-sdk-manual/parameters/), [Lip-sync](https://docs.live2d.com/en/cubism-sdk-manual/lipsync/)).

**How a parameter maps to deformation (keyforms = blendshapes).** The artist authors **keyforms** at specific parameter values — e.g., mouth mesh at `ParamMouthOpenY=0` (closed) and at `=1` (open). At runtime the engine **interpolates mesh vertices between the keyforms** by the current value; parameters also feed deformers (rotation/warp) that move bound art. Setting the value + calling `update()` recomputes vertices ([Parameter Operation](https://docs.live2d.com/en/cubism-sdk-manual/parameters/)). Multiple parameters compose (additive/multiplicative weights), which is exactly the **blendshape** model from 3D.

**Why this is the cleanest hook for code and live input.**
1. **Trivial code surface:** one setter, `setParameterValueById(id, value)`. No graph, no clip names to know.
2. **Maps 1:1 to a slider** — a UI knob *is* a parameter. This is why a casual editor can expose "Happiness 0–100" with zero new concepts.
3. **Maps 1:1 to live signals** — face tracker yaw → `ParamAngleX`; audio RMS → `ParamMouthOpenY`. Live2D's own lip-sync is literally `addParameterValue(lipId, audioRMS, 0.8)` ([Lip-sync](https://docs.live2d.com/en/cubism-sdk-manual/lipsync/)). Character Animator's Face/Lip-Sync behaviors are the same idea authored visually ([Behaviors](https://helpx.adobe.com/adobe-character-animator/using/behaviors.html)).
4. **Continuous & composable** — additive weights let physics, animation, and code each contribute to the same parameter.

**MMP relevance:** MMP already has bones and Linear Blend Skinning. A **parameter is the missing abstraction layer above bones**: a named float whose value maps (via a curve / keyform set) to bone transforms and/or mesh offsets. That single addition turns MMP's rig into something a slider — or a face tracker — can drive.

---

## 5. The "state machine" concept distilled (Rive's key idea)

**Model:** `inputs → conditions → transitions → states (animations)`, with the **logic living in the asset, not the host** ([State Machines](https://rive.app/docs/runtimes/state-machines), [Inputs](https://help.rive.app/editor/state-machine/inputs)).

- **Inputs** are the only thing code touches: `Number`, `Boolean`, `Trigger`. Code never names a clip.
- **States** wrap animations; **transitions** between them carry **conditions** over inputs (`speed > 5`, `isJumping == true`, `onTap` fired).
- The runtime evaluates conditions each frame and **auto-blends** between states.

**Why this beats raw track playback for interactive characters:**

| Raw tracks (Spine/DragonBones) | State machine (Rive) |
|---|---|
| Host code decides *which* animation and *when* (`if grounded && moving → setAnimation("run")`). | Host sets `speed = 6`; the **asset** decides it's now "run". |
| Crossfade timing is host code's job. | Transitions own their blend durations. |
| Designer can't change behavior without a code change. | Designer rewires the graph in-editor; host code unchanged. |
| Easy to desync logic across platforms. | One graph, identical behavior on web/iOS/Unity. |

For a **casual-creator** tool this is decisive: the creator wires "when `wave` trigger fires, play wave then return to idle" *visually*, and the integrator writes one line: `inputs.find(i=>i.name==='wave').fire()`. Rive's newer **data binding** pushes this even further — the host mutates a typed ViewModel property and the machine reacts, no input-polling ([rive parameters](https://rive.app/docs/runtimes/web/rive-parameters)).

---

## 6. Events & callbacks

Two systems fire events back to code at precise animation times.

**Spine — keyframe events.** Designers place "purple key" events on the timeline. At runtime the `AnimationStateListener` gets six callbacks; the `event` callback receives `Spine.Event` with `data.name` + `intValue`/`floatValue`/`stringValue` ([Spine events & callbacks](https://esotericsoftware.com/spine-unity-events)):

```ts
state.addListener({
  event: (entry, e) => {
    if (e.data.name === "footstep") playSound("step", e.floatValue /* volume */);
    if (e.data.name === "spawn")    spawnAt(skeleton.x, skeleton.y);
  },
  complete: (entry) => { /* non-loop finished */ },
});
```

Code uses these for **audio sync, particle/object spawns, gameplay hooks** (apply damage on the exact "hit" frame). Docs warn against `setAnimation()` inside `end` (recursion) ([Spine events & callbacks](https://esotericsoftware.com/spine-unity-events)).

**Rive — Rive Events.** The asset reports intent back via `General` (named + arbitrary properties) and `OpenUrl` events ([Rive Events](https://help.rive.app/runtimes/rive-events)):

```js
rive.on(rive.EventType.RiveEvent, ({ data }) => {
  if (data.type === rive.RiveEventType.OpenUrl) window.open(data.url);
  else /* General */ analytics.track(data.name, data.properties);
});
```

Used for **UI intent** (a button animation reports "rating: 5"), **deep links** (open-url), and **decoupling**: the designer decides *when* the event fires on the timeline; the developer decides *what it does*. This is the same separation-of-concerns Spine provides, generalized to UI.

---

## 7. Embedding patterns

| System | Init | Render loop | Host → asset communication |
|---|---|---|---|
| **Live2D** | Load `.model3.json` via `CubismModelSettingJson`, build `CubismModel` + managers | each frame: **write params → single `update()` → draw** (writes after `update()` ignored) [1] | **Imperative setters** (`setParameterValueById`), plus `startMotion`/expression managers |
| **Rive** | `new rive.Rive({src, canvas, stateMachines, autoplay, onLoad})` [3] | runtime owns the loop (`play/pause/stop`) | **Imperative inputs** (`stateMachineInputs().value/.fire()`) → migrating to **reactive data binding** (ViewModel properties) [4] |
| **Spine** | Load skeleton+atlas, make `AnimationState` from `AnimationStateData` | each frame: `state.update(dt)` → `state.apply(skeleton)` → set bones → `skeleton.updateWorldTransform()` → draw [8] | `setAnimation`/`addAnimation` + direct **bone writes** + listeners |
| **DragonBones** | Build factory → `buildArmature` → add display to PixiJS/Phaser | runtime clock advances armatures | `animation.play/fadeIn` + bone transform writes [9] |
| **Character Animator** | Desktop app; no embed | live preview / Stream to OBS | **live input streams** (webcam/mic/keyboard) [13] |

**Two communication styles** to note for MMP:
- **Imperative setters** (Live2D, Spine, classic Rive): host pushes values each frame. Simple, explicit, but the host owns the clock and must poll.
- **Reactive data binding** (modern Rive): host mutates typed model properties; the asset observes and updates itself. Cleaner for app/UI integration; the asset can own its own loop ([rive parameters](https://rive.app/docs/runtimes/web/rive-parameters), [Data Binding concepts](https://rive.app/blog/getting-started-with-data-binding)).

---

## 8. What MMP would need (gap list)

MMP today: **bones + animation tracks + Linear Blend Skinning + `.mmp.json` export**, all driven from inside the editor. To be "hooked up to code like Live2D or Rive," it is missing:

- [ ] **A Parameter primitive (highest priority).** A named float `{ id, displayName, min, max, default, value }` whose value maps (via curve/keyform) onto bone transforms and/or mesh offsets. This is the single cleanest hook for both a UI slider and live input (face/audio). Mirror Live2D's `ParamMouthOpenY`-style 0→1 semantics. (§4)
  - Sub-need: **parameter → rig binding** (keyform model: store rig poses at parameter min/max/keys, interpolate at runtime).
  - Sub-need: a **physics/secondary-motion** option (parameter-in → parameter-out pendulum) for hair/cloth, à la `physics3.json`/Dangle. (Already on PLAN-v2 Phase 3 as "Springy bones".)
- [ ] **A State Machine (second priority).** States wrapping MMP's existing animation tracks, **inputs** (Number/Boolean/Trigger named like Mecanim/Rive), and **transition conditions**. Lets a creator wire "trigger `wave` → play Wave → return to Idle" visually; integrator writes one line. (§5) Note: PLAN-v2 already nods to Rive's "Solo/exclusive group" — the state machine is the natural superset.
- [ ] **An Events channel (third priority).** Named keyframe events on tracks that fire to a JS callback with `{ name, payload }` (Spine model), plus an open-url-style general event (Rive model). Enables audio sync, host reactions. (§6)
- [ ] **A headless runtime / player separate from the editor.** Today control lives *inside* the editor app. Need a small **`mmp-runtime`** that loads a `.mmp.json`, owns a render loop, and exposes the API below — usable on a page with no editor present. (Every surveyed system ships exactly this: `pixi-live2d-display`, `@rive-app/canvas`, `spine-webgl`, `DragonBonesJS`.)
- [ ] **A documented, stable JS API.** Minimal target surface, naming borrowed from the leaders:
  - `const player = await MMP.load(url|json, { canvas, autoplay })`
  - `player.setParameter(id, value)` / `player.getParameter(id)` (Live2D)
  - `player.inputs(stateMachineName)` → `{ value, fire() }` (Rive)
  - `player.setAnimation(track, name, loop)` / `player.addAnimation(...)` (Spine)
  - `player.setBone(id, { rotation })` for procedural override (Spine/DragonBones)
  - `player.on('event', cb)` (Spine/Rive events)
  - `player.play()/pause()/stop()`
- [ ] **A stable, versioned export schema for control metadata.** `.mmp.json` must carry parameters, their min/max/default + rig bindings, the state machine graph, named events, and a `schemaVersion`. This is the analog of `.model3.json` / `.riv` / `.skel` — the *contract* between editor output and runtime. Without a frozen schema the JS API can't be stable.
- [ ] **(Optional, future) Reactive data-binding layer.** Once imperative setters exist, a ViewModel-style reactive layer (modern Rive) would suit app/UI integrators. Lower priority than the imperative core.

---

## 9. Citations (grouped by system)

**Live2D Cubism**
- [1] Update Model Parameters (update loop): https://docs.live2d.com/en/cubism-sdk-manual/about-parameterupdating-of-model/
- Parameter Operation (set/add/multiply/get, IDs, "burdensome update"): https://docs.live2d.com/en/cubism-sdk-manual/parameters/
- [2] About Motion (`CubismMotionManager`, priority, `updateMotion`): https://docs.live2d.com/en/cubism-sdk-manual/motion/
- Expression Motion (separate motion manager): https://docs.live2d.com/en/cubism-sdk-manual/expression/
- Multi-motion management (Web): https://docs.live2d.com/4.2/en/cubism-sdk-tutorials/multi-motion-management-web/
- [11] Json formats (`.model3.json`, `physics3.json`, `CubismModelSettingJson`): https://docs.live2d.com/en/cubism-sdk-manual/json-unity/
- Lip-sync (audio→`ParamMouthOpenY`, `GetLipSyncParameterId`): https://docs.live2d.com/en/cubism-sdk-manual/lipsync/
- How to Use CubismWebFramework Directly: https://docs.live2d.com/en/cubism-sdk-manual/use-framework-web/
- [14] pixi-live2d-display (web embed, motions/expressions): https://guansss.github.io/pixi-live2d-display/motions_expressions/ ; repo: https://github.com/guansss/pixi-live2d-display
- [15] SDK Release / Publication License: https://www.live2d.com/en/sdk/license/

**Rive**
- [3] State Machines (overview + web init): https://rive.app/docs/runtimes/state-machines ; https://rive.app/docs/runtimes/web/state-machines
- Inputs (Number/Boolean/Trigger): https://help.rive.app/editor/state-machine/inputs
- [4][7] Rive Parameters API (`stateMachineInputs`, `fire()`, `.value`, data-binding deprecation note): https://rive.app/docs/runtimes/web/rive-parameters
- Data Binding concepts (ViewModel/ViewModelInstance, enums): https://rive.app/blog/getting-started-with-data-binding
- ViewModel architecture (`bindViewModelInstance`, nested): https://deepwiki.com/rive-app/rive-runtime/7.1-viewmodel-architecture
- rive-react data binding setup: https://thedocumentation.org/rive-react/data_binding/setup/
- [5] Rive Events (General/OpenUrl, `onRiveEventReceived`): https://help.rive.app/runtimes/rive-events
- Listeners: https://help.rive.app/editor/state-machine/listeners
- State machine guide (Mecanim lineage): https://rive.app/blog/how-state-machines-work-in-rive
- [16] Runtimes MIT / open source: https://rive.app/runtimes ; https://github.com/rive-app/rive-runtime/blob/main/LICENSE

**Spine**
- [10] Applying Animations (`setAnimation`/`addAnimation`/`setMix`/`AnimationStateData`): http://en.esotericsoftware.com/spine-applying-animations
- TrackEntry: https://nadako.github.io/hxspine/spine/TrackEntry.html
- [6] Events & AnimationState callbacks (6 callbacks, `Spine.Event`, recursion warning): https://esotericsoftware.com/spine-unity-events
- [8] Runtime Skeletons (bone rotation order, `updateWorldTransform`): http://en.esotericsoftware.com/spine-runtime-skeletons ; local-rotation issue: https://github.com/EsotericSoftware/spine-runtimes/issues/1803
- [12] IK constraints: http://esotericsoftware.com/spine-ik-constraints
- Runtime Skins (`setSkin`, `addSkin`): http://en.esotericsoftware.com/spine-runtime-skins
- [17] Purchase / runtime license: https://esotericsoftware.com/spine-purchase ; http://en.esotericsoftware.com/spine-runtimes-license

**DragonBones**
- [9] Animation API (`play`/`fadeIn`/`gotoAndStopByTime`/`gotoAndStopByProgress`): https://docs.egret.com/dragonbones/en/docs/api/dragonBones.Animation
- Armature (bone transforms): http://dragonbones.effecthub.com/asdoc/V2/dragonBones/Armature.html
- [18] DragonBonesJS MIT license: https://github.com/DragonBones/DragonBonesJS/blob/master/LICENSE

**Adobe Character Animator**
- [13] Behaviors (Face, Lip Sync, Dangle, Triggers): https://helpx.adobe.com/adobe-character-animator/using/behaviors.html
- Tips for streaming (live inputs: webcam/mic/keyboard/mouse): https://helpx.adobe.com/adobe-character-animator/using/tips-and-tricks-for-streaming.html
- Body (directly controlled): https://helpx.adobe.com/adobe-character-animator/using/behaviors/body-directly-controlled.html

**Unity Mecanim (conceptual)**
- Referenced via Rive's own comparison: https://rive.app/blog/how-state-machines-work-in-rive
