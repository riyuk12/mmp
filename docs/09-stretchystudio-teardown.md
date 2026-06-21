# Stretchy Studio — Full Teardown (reference for MMP)

> Reverse-engineering of the cloned repo at `/Users/rajatbose/Desktop/stretchystudio`
> (MIT-licensed, internal milestone "M6 / ~v0.6", April 2026). Produced 2026-05-30 from a
> 6-agent parallel read of the entire codebase plus running it locally. All references are
> `file:line` into the stretchystudio repo unless noted. Purpose: decide what MMP can reuse vs.
> rebuild, given MMP's two goals — **(A) be like Live2D**, **(B) run ~100 distinct simple
> objects at 60 fps in a mobile browser**. See [[mmp-goal-100-objects-mobile]].

---

## 0. TL;DR for MMP

Stretchy Studio is a **near-complete, web-based, Live2D-*compatible* editor**. Its single most
valuable asset is a from-scratch **native Cubism exporter** (`.moc3` / `.cmo3` / `.model3.json` /
`.motion3.json` / `.can3`) — the hardest thing in this space, and it's mostly portable pure JS.
It also implements the full Live2D conceptual model: 41 standard parameters, bilinear **warp
deformers** (nested/chained), blend shapes, physics pendulum rules, and a DWPose-based auto-rig.

But it is an **editor, not a runtime.** Every deformation runs on the **CPU/JS main thread, per
frame, with heavy allocation**, and it issues **one draw call per part with no batching**. It is
architected to edit **one** character beautifully — not to play 100. The good news: the
**data model + warp math + exporter are cleanly separated** from the rendering, so MMP can lift
the Live2D *concepts and export* and pair them with MMP's existing **GPU-skinned** renderer.

**Net recommendation:** reuse Stretchy's *data schema, warp math, and `io/live2d/` exporter*;
do **not** reuse its render/deformation loop. Build MMP's runtime to do deformation on the GPU.

---

## 1. How to run it

```bash
cd /Users/rajatbose/Desktop/stretchystudio
npm install          # 508 pkgs, ~385 MB (pnpm recommended but corepack lacked perms here)
npm run dev          # Vite 5 → http://localhost:5173 (took 5174 here; 5173 was busy)
npm run build        # → dist/
npm run preview
```
- **Prereqs:** Node 18+ (tested on v22.21). No `.env` needed.
- **Currently running** in this session at **http://localhost:5174** (HTTP 200, React entry
  `/src/main.jsx` mounts, title "Stretchy Studio | Rig & Animate SOTA Character Models").
- `onnxruntime-web` (~25 MB WASM) is **lazy-loaded** only when you pick "Rig with DWPose" — no
  startup cost.
- No tests, no CI. `scripts/*.mjs|.py` are ad-hoc smoke/verification scripts for the exporter.

---

## 2. Architecture at a glance

| Layer | Tech | Notes |
|---|---|---|
| UI | React 18 + Radix/shadcn + Tailwind | 4-zone resizable layout (Layers · Canvas · Inspector · Timeline) |
| State | Zustand + Immer | 4 live stores + a pure-JS undo ring |
| Render | hand-rolled **WebGL2** (no lib) | VAO per part, passthrough vertex shader |
| Math | `gl-matrix` (mat3) | world matrices, warp math |
| Mesh | `delaunator`, Web Worker | alpha-contour → Delaunay triangulation off-thread |
| ML | `onnxruntime-web` (DWPose) | optional auto-rig |
| IO | `ag-psd`, `jszip` | PSD import; `.stretch` ZIP; Cubism/Spine export |

**The key structural fact:** the **renderer (`src/renderer/*`), the data schema (`src/store/
projectStore.js`), the interpolation engine (`animationEngine.js`), the warp math
(`buildWarpKeyframes`), and the exporters (`src/io/live2d/*`) are all framework-agnostic or
nearly so.** The React/Zustand layer is a thin shell on top. This is what makes selective reuse
feasible.

---

## 3. Data model (the schema — useful as a spec)

Top-level `project` (`projectStore.js:35`): `{ version, canvas{width,height,x,y,bgEnabled,
bgColor}, textures[], nodes[], parameters[], physicsRules[], animations[] }`.

**Nodes are a flat array; hierarchy is via `parent` id.** Three node types:

- **`part`** (leaf; `projectStore.js:41`) — `transform{x,y,rotation,scaleX,scaleY,pivotX,pivotY}`,
  `draw_order`, `opacity`, `visible`, `clip_mask`, `meshOpts`, and:
  - `mesh{ vertices:[{x,y,restX,restY}], uvs:Float32Array, triangles:number[],
    edgeIndices, boneWeights:number[]|null, jointBoneId:string|null }`
  - `blendShapes:[{id,name,deltas:[{dx,dy}]}]`, `blendShapeValues:{[id]:0..1}`
  - `imageWidth/Height`, `imageBounds`
  - **Texture lives in `textures[]` keyed by part id**, not on the node.
- **`group`** (`projectStore.js:58`) — hierarchy container, `transform`, optional **`boneRole`**
  (`head|torso|neck|leftArm|rightArm|leftElbow|rightElbow|leftKnee|rightKnee|root|...`). No
  `draw_order`.
- **`warpDeformer`** (`projectStore.js:108`) — `col,row,gridX,gridY,gridW,gridH,parameterId`.
  Its deformed grid is stored as **`mesh_verts` keyframes on an animation track**, not a static
  field. `(col+1)×(row+1)` control points.

**Parameter** (`projectStore.js:183`): `{id,name,min,max,default,bindings:[{animationId,nodeId,
property}]}`. Runtime *values* live separately in `parameterStore.js` (`{[id]:number}`, **not
persisted**) so slider drags don't hit the undo stack.

**Animation** (`projectStore.js:157`): `{id,name,duration(ms),fps,tracks[],audioTracks[]}`.
**Track**: `{nodeId,property,keyframes[]}`. **Keyframe**: `{time(ms),value,easing}` where easing
is `linear|ease-both|ease-in|ease-out|stepped|[cx1,cy1,cx2,cy2]`. Keyframeable **properties**:
`x,y,rotation,scaleX,scaleY,opacity,visible,mesh_verts,blendShape:{id}`.

**Persistence:** `.stretch` = ZIP of `project.json` + `textures/<id>.png` + `audios/<id>.<ext>`
(`io/projectFile.js`). Library = IndexedDB `stretchystudio-db` with thumbnails (`io/projectDb.js`).
No localStorage.

---

## 4. Subsystems

### 4.1 Renderer & deformation (`src/renderer/*`, render tick in `CanvasViewport.jsx`)
- `ScenePass.draw` (`scenePass.js:90`): build camera mat3 → `computeWorldMatrices` (depth-first)
  → sort parts by `draw_order` → **one `drawElements` per part** (`partRenderer.js:213`), with a
  per-part texture bind + uniform set, plus per-part stencil toggling for iris clipping.
- Deformation pipeline is **entirely CPU**, inside the rAF `tick` (`CanvasViewport.jsx:622–813`),
  in this order: keyframe interp → parameter-driven overrides → **blend-shape vertex sum** →
  **warp-deformer bilinear pass** → JS limb skinning → `uploadPositions` (`bufferSubData`).
- The **vertex shader is a 3-line passthrough** (`shaders/mesh.js`) — it receives already-cooked
  positions. **Zero GPU deformation.**
- Mesh gen runs **off-thread** in a Web Worker: alpha dilate → contour trace → resample → jitter
  interior sample → Delaunay (`src/mesh/*`).

### 4.2 Warp deformers + parameters (the Live2D heart; `CanvasViewport.jsx`)
- `LIVE_RIG_PARAMS` (`:109`) = the **41 standard Cubism params** (ParamAngleX/Y/Z, EyeLOpen,
  MouthOpenY, BodyAngleX/Y/Z, Breath, hair, brows, …).
- `WARP_SPECS` (`:171`) = 14 auto-generated warps; `buildWarpKeyframes` (`:212`) = **11 warp math
  types**:

  | type | motion | type | motion |
  |---|---|---|---|
  | `face_angle_x` | 2.5D head turn (parabolic shear + Z-scale) | `body_angle_z` | spine-axis roll |
  | `body_angle_x` | 2.5D body turn | `eye_open` | eyelid squish |
  | `neck_follow` | neck follows head @35% | `mouth_open` | jaw drop |
  | `face_angle_y` | head pitch | `brow_y` | brow raise/lower |
  | `body_angle_y` | body lean | `hair_sway` | tip-biased swing |
  | `breathing` | chest compression | | |

- **Binding/eval:** `computeParameterDrivenOverrides` (`animationEngine.js:221`) maps slider value
  → normalized `t` → time along the bound `mesh_verts` track → `interpolateMeshVerts`. The warp's
  grid points are then **bilinearly interpolated** onto every descendant vertex using `restX/restY`
  for stable UVs, **accumulating deltas through nested warps** (BodyWarp→Breath→BodyWarpY→Z).
- **Auto-rig:** `PsdImportWizard` 4 steps (review → reorder → adjust joints → live-rig). DWPose
  ONNX (133-pt whole-body, `armatureOrganizer.js:276`) **or** bbox heuristic
  (`estimateSkeletonFromBounds:135`) → `buildArmatureNodes` → `autoGenerateWarpDeformers`
  (`CanvasViewport.jsx:1422`) creates warps + all 41 params + an idle animation.

### 4.3 Live2D / Cubism export (`src/io/live2d/*` — the crown jewel)
- **Pure-binary writers, no Live2D library used.** Targets Cubism 5.0.
- `.moc3` (`moc3writer.js`, 921 ln) — V4.00 binary runtime model; custom `BinaryWriter`,
  little-endian, 70+ sections, layout verified against py-moc3 + the Hiyori sample. Production-
  grade for basic models; no rotation deformers / masks / glues in the binary.
- `.cmo3` (`cmo3writer.js`, **4493 ln**) — full Cubism **Editor project**: CAFF archive (XOR-
  obfuscated, big-endian, deflate) + Java-object-graph XML. Emits mesh hierarchy, rotation
  deformers, warp deformers, **eye-closure parabola shapekeys**, baked bone keyforms, structural
  body-warp chain, **physics**, parameter groups matching Cubism's Random-Pose UUIDs. Opens in
  Cubism Editor 5.0 without "recovered" status.
- `.can3` (animation, Bezier curves), `.model3.json`, `.motion3.json` (4 segment types),
  `.cdi3.json` (display names), MaxRects texture atlas (`textureAtlas.js`).
- **Also exports Spine 4.0 JSON** (`exportSpine.js`) — bones/slots/attachments/timelines (no IK,
  no warp baking yet), and PNG/WEBP/JPG frame sequences.
- **Fidelity gaps** (`WARP_EXPORT_AUDIT.md`): ~20/41 params and ~7/11 warp types fully wired to
  `.cmo3`; `.motion3.json` bezier tangents are a crude ⅓–⅔ approximation; all motions grouped as
  "Idle".

### 4.4 UI / features (`src/app`, `src/components/*`)
Two modes: **Staging** (layout, mesh, joints, blend shapes, params) and **Animation** (timeline
keyframing). Full feature set: PSD/PNG/`.stretch` import with a 4-step wizard (tagging, L/R split,
joint adjust, DWPose); per-part **mesh generation** (worker, tunable density); **blend-shape**
brush sculpting; **warp-deformer** lattice editing; **parameter** sliders + bindings; **physics**
panel (7 pendulum rules); AE-style **timeline** (keyframes, 5 easings + custom bezier, box-select,
copy/paste, loop window, **audio tracks** with trim); **undo/redo** (Ctrl+Z/Y); IndexedDB project
library with thumbnails; theme/font preferences; export modal (5 formats).

### 4.5 State / undo (`src/store/*`)
4 Zustand stores (project/animation/editor/parameter) + a **pure-JS snapshot undo ring**
(`undoHistory.js`, MAX 50, `structuredClone` of the whole project, `beginBatch`/`endBatch` to group
drags). `historyStore.js` is dead code. Undo excludes animation/parameter/editor state.

### 4.6 Build/docs (`docs/` is rich)
22 `docs/` + 14 `olddocs/` files. Notable: `PROJECT_STATUS.md` (milestone tracker),
`warp_deform_implementation.md`, `live2d_export_implementation.md`, `REVISED_ROADMAP.md`
(documents the pivot **away** from Live2D params toward AE-style keyframing — then the codebase
pivoted **back** to params+warps specifically to feed the Cubism exporter). `inochi_basics.md`
(researched Inochi2D `.inp`, not built).

---

## 5. Why it will NOT do 100 objects on mobile (verified, with specifics)

Everything below is per-frame, on the JS main thread, whenever the scene is dirty
(`CanvasViewport.jsx` tick + `scenePass.js`):

- **One draw call per part, no batching/instancing** (`scenePass.js:165`). 100 objects × ~20
  parts ≈ **2000 `drawElements` + 2000 texture binds per frame** — fatal on mobile GPUs.
- **All deformation on CPU:** blend-shape sum O(parts×verts×shapes), warp bilinear
  O(warps×descendants×verts) ≈ ~11k bilinear evals/frame *for one character*, param eval ~50
  track evals/frame. Multiply by 100.
- **Per-frame allocation everywhere:** `new Float32Array(n*4)` per deformed part in
  `uploadPositions` (`partRenderer.js:131`); `computeWorldMatrices` allocates Maps +
  `Float32Array(9)` per node per frame; `scenePass.js:133` does `project.nodes.map(...)` (copies
  the whole node array) each frame; blend/warp passes `.map()` new `{x,y}` arrays. → GC stutter.
- **Linear scans:** `computePoseOverrides` scans all tracks; warp pass walks each part's ancestor
  chain every frame; node lookups are `.find()` on the flat array.
- **Undo `structuredClone`s the entire project** per edit — expensive at 100 objects.
- **Mitigation it does have:** a dirty flag means an *idle* scene costs ~0. But 100 *animating*
  objects is the target, so that doesn't save us.

The fix space (what a real runtime needs): GPU deformation (warp deltas + blend shapes as **morph
targets in the vertex shader**, bones via **GPU skinning**), **draw-call batching / texture atlas /
instancing**, typed-array SoA with **zero per-frame allocation**, track-by-nodeId indexing.

---

## 6. Reuse vs. rebuild (the actionable matrix)

| Asset | File(s) | Portable? | For MMP |
|---|---|---|---|
| **Cubism exporter** | `io/live2d/*` (moc3/cmo3/can3/model3/motion3/cdi3, caffPacker, textureAtlas) | ✅ mostly pure `(project, images)` | **Lift it.** Biggest win. Adapt input struct to MMP's schema. |
| **Warp math** | `buildWarpKeyframes`, `WARP_SPECS`, `LIVE_RIG_PARAMS` | ✅ pure data/functions | Lift — gives instant Live2D-style deformers. |
| **Interp engine** | `animationEngine.js` | ✅ pure functions | Lift; but index tracks by nodeId for scale. |
| **Auto-rig logic** | `estimateSkeletonFromBounds`, `buildArmatureNodes`, `matchTag` | ✅ pure | Optional; DWPose path needs onnxruntime. |
| **Physics rules** | `cmo3/physics.js` `PHYSICS_RULES` | ✅ data (export-only; not simulated) | Reference for a future physics layer. |
| **Data schema** | `projectStore.js`, `projectFile.js` | ✅ plain JSON | Strong reference for MMP's `.mmp` schema. |
| **PSD import** | `io/psd.js`, `psdOrganizer.js`, `splitLR.js` | ✅ (needs ag-psd) | Optional, if MMP wants PSD input. |
| **WebGL renderer** | `renderer/scenePass.js`, `partRenderer.js` | ⚠️ portable but **single-model, CPU-deform, no batch** | **Do NOT reuse for runtime.** MMP's GPU-skinned renderer is the better base. |
| **Per-frame deform loop** | inside `CanvasViewport.jsx` | ❌ React-coupled + CPU + allocating | Rebuild on GPU. |
| **UI** | `components/*` | ❌ React/Radix | Not relevant to MMP (vanilla JS). |

---

## 7. Strategic implications for MMP

1. **The two goals still pull apart, and this codebase proves it.** Stretchy gets Live2D
   expressiveness *by paying CPU per vertex per frame* — exactly what breaks at 100 objects.
   MMP's existing **GPU bone-skinning** is the right base for goal B; the move is to add Live2D-
   style **warp/morph deformation on the GPU**, not to copy Stretchy's CPU pipeline.
2. **Highest-leverage borrow = the Cubism exporter.** If "be like Live2D" includes *producing
   real Live2D models* (usable in Cubism Editor / VTube Studio / the optimized Cubism runtime),
   Stretchy's `io/live2d/` saves months. This also gives a credible perf path: author in MMP →
   export `.moc3` → run on the **native Cubism SDK** (heavily optimized C++), sidestepping the JS
   render ceiling entirely.
3. **Borrow the warp math + param model** to make MMP's parameters deform the *mesh* (its current
   gap — MMP params only move bones), but implement the evaluation as **GPU morph targets**.
4. **Don't inherit its scale limits.** Index tracks by nodeId, kill per-frame allocation, batch
   draws. These are the same items in MMP's own `docs/08-runtime-control-plan.md`.

**Suggested next step:** a Phase-1 perf spike in MMP — extend the vertex shader to blend a couple
of morph targets + bones on the GPU, batch draws, and benchmark 100 simple objects on a real
phone. If that hits 60 fps, layer on the warp/param authoring (borrowing Stretchy's math) and the
Cubism exporter. If it can't, the target needs rescoping before any feature work.
