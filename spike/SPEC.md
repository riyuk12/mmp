# MMP GPU 2D-Puppet Runtime — Canonical Frozen Build Spec (v1.0, FROZEN)

Status: **FROZEN.** This is the single source of truth. All artifacts (GPU HTML demo,
NAIVE HTML demo, Node benchmark `.mjs`) MUST conform exactly so results are comparable.
Do not "improve" the spec while building; deviations make benchmarks non-comparable.
Anything not pinned here is left to the implementer **only** where this doc says "implementer's choice".

Target: mobile web, **100 distinct simple puppets @ 60 fps (16.6 ms/frame)**.
Headline number: **N=100**. Sweep: **N ∈ [1, 10, 25, 50, 100, 200]**.

Grounding: this spec is an evolution of the existing MMP GL stack, confirmed by reading
`src/gl/shaders/mesh.vert.glsl` (LBS with `u_bones[64]`, float-encoded `a_boneIndices`),
`src/gl/MeshBuffer.js` (the real per-region `new Float32Array` + `bufferData` upload =
the NAIVE pattern), `src/gl/Renderer.js` (`buildSkinPalette()` →
`skinMat = worldCurrent * inverseRest`, one `drawElements` per sorted region), and
`src/math/Mat3.js` (column-major 9-float mat3). The GPU path keeps these conventions and
adds: 3 morph-delta attributes, a **per-object LOCAL 8-bone palette** (0..7, not the global
64), and **one merged draw call per puppet**.

---

## 0. Decision log (the synthesis, and why)

Three designs were submitted. The frozen choices:

1. **Batching strategy — ADOPT "one merged draw per object" (Designs A & C). REJECT the
   instanced data-texture path (Design B) for the canonical comparison.**
   Reason: the pinned definition of *distinct* = "each puppet is procedurally varied
   (geometry jitter + independent animation phase), NOT the same object instanced
   identically." Hardware instancing (`drawElementsInstanced`) shares one geometry across
   instances; with per-puppet geometry jitter the rest positions differ per puppet, so
   instancing is **excluded by definition**. Design B's data-texture/`texelFetch` palette
   and 6-draws-regardless-of-N result are therefore **out of scope** for the headline
   comparison. They are recorded in §9 as the documented escalation path for a *future*
   "identical-geometry crowd" mode only.
2. **Bone palette feeding — ADOPT per-object `uniformMatrix3fv` of an 8-entry mat3 palette
   (Designs A & C).** No UBO, no data texture at N≤200. This is the smallest delta from the
   existing `Renderer.js` (which already uploads one `u_bones[0]` palette per frame) and
   keeps the shader a 1-line change from today's `mesh.vert.glsl`.
3. **Bone index scope — LOCAL 0..7 per puppet (Design C's explicit call-out).** The shader's
   `int(a_boneIndices.x)` indexes into *this puppet's own* 8-bone palette, reset every draw.
   This is the single most error-prone divergence from the existing global-`u_bones[64]`
   code; it is pinned hard in §4 and §6.
4. **Morph feeding — ADOPT baked per-vertex morph-delta attributes, blended by weight
   uniforms (all three designs agree).** K=3 deltas baked into the VBO at load → zero CPU
   morph work, zero per-frame morph upload.
5. **Geometry residence — ADOPT a single preallocated mega-VBO + mega-EBO uploaded once
   (Design C), drawn with per-puppet base-vertex/offset sub-ranges.** One VAO over the mega
   buffers (not N VAOs) to avoid the iOS VAO-bind cost flagged in Design A's risks.
6. **Zero per-frame heap allocation — ADOPT (all three).** Float32Array SoA, preallocated at
   init for max N, written in place, uploaded via `.subarray()` views (views allocate no
   heap object).
7. **`WEBGL_multi_draw` — NOT used in the canonical artifacts.** The headline must hold on a
   plain `for`-loop of `drawElements`. (Recorded as an optional accelerator in §9.) This
   keeps all three artifacts on one comparable code path.
8. **Morph-before-skinning ordering — ADOPT (all three agree).** Deltas live in rest/local
   space; LBS carries the morphed shape into world space (glTF / Live2D / Spine convention).

---

## 1. Puppet model (PINNED — identical in GPU, NAIVE, and Node artifacts)

Every puppet, every artifact, uses these exact numbers. No artifact may use richer or
poorer puppets.

| Quantity | Value | Notes |
|---|---|---|
| Mesh parts per puppet | **6** | torso, head, upperArmL, lowerArmL, upperArmR, lowerArmR |
| Total vertices per puppet | **300** | distributed **50 verts/part** (6 × 50 = 300) |
| Total triangles per puppet | **~540 indices / 3 = 180 tris** | **90 indices/part** (30 tris/part); EBO uses these |
| Bones per puppet | **8** | small spine + 2 limb chains (see topology below) |
| Bone influences per vertex | **4** (`vec4` idx + `vec4` weight) | weights sum to 1.0; unused slots = bone 0, weight 0 |
| Morph targets per puppet | **K = 3** | `breathe`, `blink`, `lookX` |
| Per-vertex morph delta | `vec2` each (Δx, Δy) | 3 × vec2 = 6 floats baked into VBO |

### 1.1 Bone topology (the 8-bone skeleton, LOCAL indices 0..7)

```
0 root/hip        (parent: none)        — drives torso
1 spine           (parent 0)            — drives torso + head blend
2 head            (parent 1)            — drives head
3 upperArmL       (parent 1)            — limb chain L
4 lowerArmL       (parent 3)
5 upperArmR       (parent 1)            — limb chain R
6 lowerArmR       (parent 5)
7 (reserved/util) (parent 0)            — keeps palette a tidy 8; weight rarely nonzero
```
- DFS order for world-matrix evaluation is the index order 0→7 (every parent index < child
  index, so a single forward pass is a valid topological order — pin this so the JS DFS is a
  trivial `for` loop, not a recursive tree walk).
- Bone-0 of **every** puppet is that puppet's own hip. **Indices are LOCAL: 0..7 always**,
  regardless of the puppet's position in the global array. (Contrast: existing MMP code uses
  a single global `u_bones[64]`. The spike resets the 8-slot palette per draw.)

### 1.2 Procedural variation = "distinct" (PINNED)

Each puppet `i ∈ [0, N)` is seeded by `i` and varied so no two are identical:

- **Geometry jitter (baked once at load, into the mega-VBO):** every rest vertex position is
  perturbed by `±3%` of the puppet's local extent, using a deterministic PRNG seeded by
  `(i, vertexIndex)`. Pin the PRNG so all artifacts produce the same geometry:
  ```
  // mulberry32 — deterministic, allocation-free
  function rng(seed){ return function(){ seed|=0; seed=seed+0x6D2B79F5|0;
    let t=Math.imul(seed^seed>>>15,1|seed); t=t+Math.imul(t^t>>>7,61|t)^t;
    return ((t^t>>>14)>>>0)/4294967296; }; }
  // per-puppet jitter:  jitterAmt = (rng()*2 - 1) * 0.03 * localExtent
  ```
  Bone bind poses and morph deltas are likewise jittered per puppet (small, ±5%) so the
  baked attribute data genuinely differs per object. This forbids the trivially-shareable
  case and forces the runtime to treat each puppet as unique geometry.
- **Independent animation phase (per frame, read-only state):** each puppet has a fixed
  `phase[i] = i * 0.61803398875 * TAU` (golden-ratio spread) added to all sinusoidal
  drivers, so the crowd is desynchronized. This defeats any JS-engine SIMD/loop-hoist and is
  representative of a real crowd. `phase[]` is a `Float32Array(N)` written once at init.
- **Placement:** puppets laid on a grid (`ceil(sqrt(N))` columns), each `u_model` =
  translate(gridX, gridY) × scale(0.9..1.1 jitter). Background pixel coverage per puppet ≈
  5% of a 1080p screen at N=100 (so fill rate is not artificially saturated — see §7 note).

### 1.3 Animation drivers (PINNED — identical formula in all artifacts)

Per puppet, per frame, given `t` (seconds) and `phase[i]`:
```
// morph weights (the 3 morph uniforms), each in [0,1]
w_breathe = 0.5 + 0.5*sin(t*2.0  + phase)            // slow body breathe
w_blink   = pow(0.5 + 0.5*sin(t*5.0  + phase*1.7), 16) // sharp periodic blink
w_lookX   = 0.5 + 0.5*sin(t*0.8  + phase*0.5)         // slow horizontal look

// bone LOCAL TRS animation (drives the 8-mat palette), per bone b:
spine sway:      bone1.rot = 0.08*sin(t*1.5 + phase)
head bob:        bone2.rot = 0.05*sin(t*2.0 + phase + 0.5)
armL swing:      bone3.rot = 0.30*sin(t*1.2 + phase)
                 bone4.rot = 0.20*sin(t*1.2 + phase + 0.4)
armR swing:      bone5.rot = 0.30*sin(t*1.2 + phase + PI)
                 bone6.rot = 0.20*sin(t*1.2 + phase + PI + 0.4)
// translation/scale parts of TRS stay at bind values; only rot animates.
```
This is the **identical per-frame CPU math** both the GPU path and the NAIVE path must
perform (the difference is only *what happens after*: GPU uploads a palette; NAIVE skins on
CPU + re-uploads vertices). The Node benchmark times exactly this work per path (see §8).

---

## 2. Shared texture / atlas approach (PINNED — texture is NOT the variable under test)

- A **single shared atlas** texture is bound **once** before the draw loop, on texture
  unit 0, and **never rebound** for the entire frame in either GPU or NAIVE artifacts. Both
  artifacts use the *same* atlas so texture binds are constant (=1) across N and across paths.
- Canonical content: a **procedurally generated 512×512 RGBA atlas** drawn into a `<canvas>`
  at init (a 4×4 grid of flat-color cells with a 1px border), uploaded once. No external
  image files (artifacts must be self-contained). UVs of the 6 parts index into distinct
  cells. **Equivalently allowed:** solid vertex color (no texture) — but if used, it MUST be
  used identically in both HTML artifacts. Default: the generated atlas.
- The fragment shader is the existing trivial one (`texture(u_atlas, v_uv) * u_alpha`); no
  per-fragment ALU, so fill cost is identical between paths.
- **Per-object unique textures / VRAM is a SEPARATE analysis point — see §10. It is
  explicitly out of the headline benchmark.** The headline holds texture binds = 1.

---

## 3. CPU-side data layout — Float32Array SoA, ZERO per-frame allocation (PINNED, GPU path)

All arrays allocated **once** at init, sized for `MAX_N` (= 200, the top of the sweep), and
written **in place** every frame. Nothing in the RAF/hot path calls `new`, `{}`, `[]`,
`.map`, `.slice`, `.filter`, or any allocator. Uploads use `.subarray(...)` (returns a view,
no heap object). All arrays are module-level (or class-field) globals.

```
// ---- STATIC (written once at load) ----
megaVBO   : Float32Array(MAX_N * 300 * STRIDE_F)   // STRIDE_F = 18 floats = 72 bytes/vert
megaEBO   : Uint16Array (MAX_N * 540)              // 540 indices/puppet; 200*60000<65535? see note
baseVert  : Int32Array  (MAX_N)                    // first vertex of puppet i in megaVBO
drawFirst : Int32Array  (MAX_N)                    // BYTE offset of puppet i's indices in EBO
drawCount : Int32Array  (MAX_N)                    // index count per puppet (=540)
phase     : Float32Array(MAX_N)                    // per-puppet anim phase (write once)
modelMat  : Float32Array(MAX_N * 9)                // per-puppet placement mat3 (write once)
boneBind  : Float32Array(MAX_N * 8 * 5)            // bind TRS (tx,ty,rot,sx,sy) per bone (once)
invRest   : Float32Array(MAX_N * 8 * 9)            // inverse rest mat3 per bone (baked once)

// ---- PER-FRAME SCRATCH (preallocated; overwritten in place every frame) ----
boneLocal : Float32Array(MAX_N * 8 * 5)   // animated TRS this frame (tx,ty,rot,sx,sy)
boneWorld : Float32Array(MAX_N * 8 * 9)   // world mat3 per bone (DFS output)
boneSkin  : Float32Array(MAX_N * 8 * 9)   // skinMat = worldCurrent * invRest  (UPLOADED)
morphW    : Float32Array(MAX_N * 3)       // [breathe, blink, lookX] per puppet (UPLOADED)
uModelScratch / tmpMat3 ...               // tiny fixed scratch for matrix multiplies
```

### 3.1 Per-vertex VBO layout — STRIDE = 18 floats (72 bytes), interleaved (PINNED)

Extends the existing 12-float MeshBuffer layout (`[x,y, u,v, b0..3, w0..3]`) by appending
the 3 morph deltas:

| offset (floats) | bytes | attribute | type | loc |
|---|---|---|---|---|
| 0  | 0   | `a_position`    | vec2  | 0 |
| 2  | 8   | `a_uv`          | vec2  | 1 |
| 4  | 16  | `a_boneIndices` | vec4 (float-encoded, **LOCAL 0..7**) | 2 |
| 8  | 32  | `a_boneWeights` | vec4  | 3 |
| 12 | 48  | `a_morph0`      | vec2 (breathe Δ) | 4 |
| 14 | 56  | `a_morph1`      | vec2 (blink Δ)   | 5 |
| 16 | 64  | `a_morph2`      | vec2 (lookX Δ)   | 6 |
| **18** | **72** | (stride) | | |

VBO total at N=100 = 100 × 300 × 72 B = **2.16 MB** (uploaded once, `STATIC_DRAW`).
EBO at N=100 = 100 × 540 × 2 B = **105.5 KB** (uploaded once, `STATIC_DRAW`).

> **Index-buffer note (PINNED):** total vertices at N=100 = 30,000; at N=200 = 60,000 —
> both < 65,536, so **`Uint16Array` / `UNSIGNED_SHORT` is valid across the entire sweep.**
> The mega-EBO stores **per-puppet-local** indices PLUS a per-puppet base vertex applied via
> the draw call's `baseVertex`-style offset. WebGL2 `drawElements` has no `baseVertex` param,
> so pin the simpler rule: **store ABSOLUTE vertex indices in the mega-EBO** (puppet i's
> indices = local index + `baseVert[i]`), all of which are < 65,536 at N≤200. One VAO over
> the mega buffers; per puppet, draw via byte offset `drawFirst[i]` for `drawCount[i]`
> indices. This keeps a single VAO bind for the whole frame.

### 3.2 Uniform upload per puppet (PINNED, GPU path)

Per puppet `i`, three uniform calls, each fed by a **`.subarray` view** (no allocation):
```
gl.uniformMatrix3fv(u_bones,  false, boneSkin.subarray(i*72, i*72+72)); // 8 mat3 = 72 floats
gl.uniform3fv      (u_morph,         morphW.subarray  (i*3,  i*3 +3 )); // 3 floats
gl.uniformMatrix3fv(u_model,  false, modelMat.subarray(i*9,  i*9 +9 )); // 9 floats (static)
```
`u_view` / `u_proj` set **once** before the loop. Per-frame uniform bytes at N=100 =
100 × (72+3+9)×4 = **33.6 KB**. Total mat3 floats in flight per program = 8 (palette) + 3
(model/view/proj) + vec3 ≈ 99 floats — safely inside all mobile uniform limits.

---

## 4. GPU vertex-shader plan (PINNED — `#version 300 es`, the canonical deformation)

One-line-family change from the existing `mesh.vert.glsl`: same LBS structure, palette
shrunk 64→8, plus the morph add. Bone indices stay **float-encoded** (matches existing MMP
convention; avoids integer-attribute driver paths on low-end mobile).

```glsl
#version 300 es
precision highp float;

in vec2 a_position;     // rest pos (jittered, baked)
in vec2 a_uv;
in vec4 a_boneIndices;  // LOCAL 0..7, float-encoded
in vec4 a_boneWeights;  // sums to 1
in vec2 a_morph0;       // breathe delta (rest space)
in vec2 a_morph1;       // blink   delta
in vec2 a_morph2;       // lookX   delta

uniform mat3  u_bones[8];   // LOCAL skin palette: skinMat[b] = worldCurrent[b]*invRest[b]
uniform vec3  u_morph;      // [w_breathe, w_blink, w_lookX] in [0,1]
uniform mat3  u_model;      // per-puppet world placement (translate + scale jitter)
uniform mat3  u_view;       // shared (set once/frame)
uniform mat3  u_proj;       // shared (set once/frame)

out vec2 v_uv;

void main() {
  // (1) MORPH BEFORE SKIN — deltas are rest-space; LBS carries morphed shape to world.
  vec2 morphed = a_position
               + u_morph.x * a_morph0
               + u_morph.y * a_morph1
               + u_morph.z * a_morph2;

  // (2) LINEAR-BLEND SKINNING over 4 influences, LOCAL palette indices.
  //     min(...,7) guards against driver miscompiles of dynamic short-array indexing.
  vec3 p = vec3(morphed, 1.0);
  vec3 skinned =
      a_boneWeights.x * (u_bones[min(int(a_boneIndices.x),7)] * p) +
      a_boneWeights.y * (u_bones[min(int(a_boneIndices.y),7)] * p) +
      a_boneWeights.z * (u_bones[min(int(a_boneIndices.z),7)] * p) +
      a_boneWeights.w * (u_bones[min(int(a_boneIndices.w),7)] * p);

  // (3) world -> clip
  vec3 clip = u_proj * u_view * u_model * skinned;
  gl_Position = vec4(clip.xy, 0.0, 1.0);
  v_uv = a_uv;
}
```

Fragment shader (UNCHANGED from existing `mesh.frag.glsl`):
```glsl
#version 300 es
precision mediump float;
uniform sampler2D u_atlas;
uniform float u_alpha;
in vec2 v_uv;
out vec4 fragColor;
void main(){ vec4 c = texture(u_atlas, v_uv) * u_alpha; if (c.a < 0.01) discard; fragColor = c; }
```
(`discard` on near-zero alpha is the only fragment addition — early-out for transparent
atlas borders; identical in both HTML artifacts so it doesn't bias the comparison.)

Matrix convention: column-major 9-float mat3 (matches `src/math/Mat3.js`,
`uniformMatrix3fv(..., false, ...)`). `skinMat = worldCurrent × inverseRest`, inverse-rest
baked at init (matches `BoneHierarchy.buildSkinPalette()`).

---

## 5. Per-frame CPU pipeline (PINNED, GPU path) — zero allocation

Every RAF frame, in order:
1. `t = (now - t0) / 1000`.
2. **Animate bone TRS** into `boneLocal` in place: for each puppet, write the §1.3 rot
   values onto the bind TRS (8 bones × write). No allocation.
3. **DFS world matrices** into `boneWorld` in place: forward pass bone 0→7 (parent index <
   child index), `world[b] = world[parent] × local[b]` (`local[b]` built from TRS via the
   `Mat3.fromTRS` formula, into fixed scratch). Bone 0: `world[0] = local[0]`.
4. **Compose skin palette** into `boneSkin` in place: `skinMat[b] = world[b] × invRest[b]`.
5. **Evaluate morph weights** into `morphW` in place (§1.3 formulas).
6. **Render** (§6): one `useProgram`, set view/proj + bind atlas once, then per puppet upload
   3 uniforms + `drawElements`.

No step allocates. Steps 2–5 are the work the Node benchmark times for the GPU path (§8).

---

## 6. Batching / draw-call strategy (PINNED)

**GPU path = exactly N draw calls/frame (one merged draw per puppet) + 1 background quad.**

```
gl.useProgram(meshProg);
bindAtlas(unit 0);                         // ONCE
gl.uniform1i(u_atlas, 0); gl.uniform1f(u_alpha, 1.0);
gl.uniformMatrix3fv(u_view, false, view);  // ONCE
gl.uniformMatrix3fv(u_proj, false, proj);  // ONCE
gl.bindVertexArray(megaVAO);               // ONCE (single VAO over mega buffers)
for (let i = 0; i < N; i++) {
  gl.uniformMatrix3fv(u_bones, false, boneSkin.subarray(i*72, i*72+72));
  gl.uniform3fv      (u_morph,        morphW.subarray  (i*3,  i*3 +3));
  gl.uniformMatrix3fv(u_model, false, modelMat.subarray(i*9,  i*9 +9));
  gl.drawElements(gl.TRIANGLES, drawCount[i], gl.UNSIGNED_SHORT, drawFirst[i]);
}
```
Per-frame totals at N=100: **100 draws**, 300 `gl.uniform*` calls, **1 texture bind, 0
program switches, 1 VAO bind, 0 `bufferData`.** Draw order: puppets are pre-sorted by
world-Z (placement order) **once at init** (no per-frame sort, since placement is static);
each puppet's 6 parts are contiguous in the EBO so a puppet draws atomically (no cross-puppet
part interleaving — a pinned design constraint, per Design C).

---

## 7. NAIVE baseline (PINNED) — mirrors Stretchy Studio's real pipeline

The NAIVE artifact must faithfully reproduce the anti-pattern confirmed in MMP's own
`MeshBuffer.upload()` (allocates `new Float32Array`, `gl.bufferData`, one VAO+draw per
region) and Stretchy Studio's `animationEngine.js` (CPU per-vertex deform, per-frame alloc).
**Same shared atlas, same puppet model, same §1.3 animation math.** Differences (all
required):

1. **One draw call per PART → 6N draws/frame** (600 at N=100). Each part has its own
   VAO/VBO/EBO (as `MeshBuffer` does today).
2. **CPU-side deformation every frame.** For every vertex of every part: compute morphed
   position (`pos + Σ w_k·delta_k`) **and** 4-influence LBS **in JS** (multiply the bone skin
   mat3s on the CPU), producing final world-space `(x,y)` per vertex. The vertex shader for
   the NAIVE path is a trivial pass-through (`gl_Position = u_proj*u_view*vec3(a_position,1)`;
   no bones, no morphs) — all deformation already done on CPU.
3. **New array allocated + full `bufferData` re-upload every frame, per part.** Per part per
   frame: `const data = new Float32Array(50*STRIDE_NAIVE); /* fill */ gl.bufferData(...,
   data, gl.DYNAMIC_DRAW)`. NAIVE stride = 4 floats `[x,y,u,v]` (deform already applied), so
   per-frame allocation at N=100 = 100 × 6 × 50 × 4 floats × 4 B = **0.48 MB of fresh
   Float32Array per part-batch**; matching Designs' "~1.37 MB/frame" when counting the
   intermediate per-vertex deform scratch the CPU LBS also allocates (allocate a fresh
   per-part scratch too, to mirror Stretchy Studio honestly). The point is **nonzero,
   growing, GC-pressuring allocation every frame** — the opposite of the GPU path's zero.
4. **No batching, no atlas rebind avoidance trick beyond binding once** (keep atlas bind = 1
   so the *only* studied variables are draws + CPU deform + realloc/reupload).

The Node benchmark times, for NAIVE: the CPU deform + the `new Float32Array` allocation +
the data-fill (the work that would precede each `bufferData`). It does **not** call WebGL
(headless Node has no GL) — see §8.

---

## 8. Node benchmark methodology (PINNED, EXACT) — `bench.mjs`, plain `node`, no deps

Goal: isolate and compare the **per-frame CPU cost** of each path's hot loop across the N
sweep, with zero allocation (GPU path) vs growing allocation (NAIVE path). Node has no
WebGL, so the benchmark times the **CPU work that precedes the GPU calls** — which is exactly
where the two paths diverge and where the NAIVE path blows the budget. (Draw-call / GPU cost
is reasoned about separately in the HTML demos and §11; the Node harness measures the
CPU-side frame cost that the spec's invariants govern.)

### 8.1 What is timed per path, per frame (PINNED)

- **GPU path (`stepGpuFrame(t)`):** steps §5.2–§5.5 — animate TRS → DFS world → compose skin
  palette → morph weights — writing **in place** into the preallocated scratch arrays.
  Explicitly NOT timed: any allocation (there is none). Output consumed via a checksum
  (sum a few floats of `boneSkin`/`morphW`) so the optimizer can't dead-code-eliminate it.
- **NAIVE path (`stepNaiveFrame(t)`):** for every part of every puppet — compute morphed +
  CPU-LBS world position per vertex, **allocating a fresh `new Float32Array` per part each
  frame** and filling it (the data that `bufferData` would upload). Same checksum trick.
  This deliberately includes the allocation (it is the cost under test).

Both paths run the **identical §1.3 animation math** and the **identical puppet model
(§1)** so the delta is purely architectural.

### 8.2 Harness (PINNED)

```
WARMUP_FRAMES   = 60      // discarded (JIT warm-up)
MEASURE_FRAMES  = 300     // timed; report MEDIAN of per-frame ms
N_SWEEP         = [1, 10, 25, 50, 100, 200]
```
For each `N` in `N_SWEEP`, for each path:
1. (Re)build the preallocated state for this N at init of the N-iteration (allocation here is
   fine — it's setup, not a timed frame).
2. Run `WARMUP_FRAMES` calling the path's `stepXxxFrame(t)`, advancing `t` by 1/60 each call.
   Discard timings.
3. Run `MEASURE_FRAMES`, timing **each** frame with `performance.now()` (import
   `{ performance } from 'node:perf_hooks'`). Store per-frame ms in a preallocated
   `Float64Array(MEASURE_FRAMES)`.
4. Report the **median** per-frame ms (sort the copy; take middle element). Also compute p95
   and an allocation proxy (bytes allocated/frame: 0 for GPU; computed for NAIVE).
5. Force a `global.gc?.()` between (N, path) runs if `--expose-gc`, else just proceed
   (document that GC pauses are part of NAIVE's real cost and may inflate its p95 — that is
   intentional and representative).

Run command (pin in a comment at top of file):
`node bench.mjs`  (optionally `node --expose-gc bench.mjs` for cleaner GC accounting).

### 8.3 Printed table format (PINNED — exact columns, so outputs are diffable)

Print one table. Median is the headline; `verdict` compares GPU median to the 16.6 ms budget.

```
MMP GPU-Puppet CPU-Frame Benchmark  (median of 300 frames, 60 warmup)
budget = 16.60 ms/frame (60 fps)

   N |  GPU median | GPU p95 | GPU alloc/f |  NAIVE median | NAIVE p95 | NAIVE alloc/f | speedup | GPU verdict
-----+-------------+---------+-------------+---------------+-----------+---------------+---------+------------
   1 |      0.00ms |  0.00ms |        0 B  |        0.00ms |    0.00ms |       1234 B  |   1.0x  | PASS
  10 |      ...     |   ...   |    ...      |        ...    |     ...   |       ...     |   ...   | PASS
  25 |      ...     |
  50 |
 100 |   <number>  |         |        0 B  |    <number>   |           |   <number> B  |  <x>x   | PASS|FAIL
 200 |
```
- Columns: `N`, `GPU median ms`, `GPU p95 ms`, `GPU alloc/frame bytes` (must print `0 B`),
  `NAIVE median ms`, `NAIVE p95 ms`, `NAIVE alloc/frame bytes`, `speedup` (NAIVE median ÷ GPU
  median, 1 decimal), `GPU verdict` (`PASS` if GPU median ≤ 16.60 ms else `FAIL`).
- ms printed to 2 decimals with a trailing `ms`; bytes as integer with a trailing `B`.
- After the table, print one summary line:
  `HEADLINE N=100: GPU <median>ms (<PASS|FAIL>), NAIVE <median>ms, speedup <x>x, GPU alloc/frame 0 B.`

### 8.4 Allocation assertion (PINNED)

The GPU path's `alloc/frame` MUST be `0 B`. Enforce in-harness: wrap the GPU measure loop so
that any `new`/array growth is a spec violation. A lightweight check: record
`process.memoryUsage().heapUsed` before/after the 300-frame GPU run; assert the delta is
within noise (< a few KB). Print `WARN: GPU path allocated N bytes — spec violation` if not.

---

## 9. Documented escalation paths (NOT in the canonical artifacts; for the record)

These are the converged "if profiling demands it" upgrades. They change the comparison and
so are **excluded from v1.0 artifacts**; listed so engineers don't re-derive them:
- **`WEBGL_multi_draw`** (Design C): collapse the N `drawElements` JS→driver calls into one
  `multiDrawElementsWEBGL`; uniform uploads still N. Feature-detect; iOS 16.4+/Chrome 93+.
- **Data-texture bone palette + `texelFetch`** (Designs B & C escalation): RGBA32F state
  texture, per-vertex `a_puppetId`, vertex texture fetch. Worth it only when per-object
  uniform upload dominates (≈ N≥300) — and pairs naturally with the next item.
- **Hardware instancing for an *identical-geometry* crowd mode** (Design B): only valid when
  the "distinct" constraint is dropped (same geometry, per-instance pose). Then 6 draws
  regardless of N. This is a *different product mode*, not this spec's headline.
- **mat3→2D-affine palette compression** (6 floats vs 9): halves uniform/fetch bandwidth;
  only meaningful alongside the data-texture path on low-end Adreno 5xx.

---

## 10. SEPARATE analysis point — per-object distinct textures / VRAM (OUT of headline)

The headline pins texture binds = 1 (one shared atlas). Distinct per-object artwork is a
separate study with its own findings, NOT mixed into the N-sweep benchmark:
- 100 unique 512×512 RGBA = ~100 MB (+mips) → blows the ~150–256 MB practical mobile budget,
  and adds up to 100 texture binds/frame (defeating the single-bind invariant).
- Mitigations to evaluate separately: (a) 2–4 base atlases + per-puppet `u_tint` uniform
  (zero extra VRAM, no extra binds), (b) a small number of 2048² atlases with puppets grouped
  by atlas (binds = number of atlases, not N), (c) texture array layers.
- Deliverable for this point (future): VRAM vs visual-variety curve, and binds/frame vs
  grouping strategy — kept orthogonal to the perf headline so neither contaminates the other.

---

## 11. Artifacts to build (all self-contained, no libs, no build step)

1. `spike/gpu.html` — opens directly in a browser. WebGL2. Implements §1–§6 exactly: mega
   VBO/EBO built once with jittered/distinct geometry + baked morph deltas, per-frame
   zero-alloc CPU pipeline (§5), N merged draws (§6). On-screen HUD: current N (with
   keys/buttons to step the N-sweep), measured ms/frame (median over a rolling window), draw
   count, "alloc/frame" (must read 0). Renders the desynchronized crowd.
2. `spike/naive.html` — opens directly in a browser. Same puppet model + atlas + §1.3 math,
   but the §7 anti-pattern: 6N draws, CPU deform, per-frame `new Float32Array` + `bufferData`.
   Same HUD so the two HTML demos are visually/numerically comparable.
3. `spike/bench.mjs` — runs via plain `node bench.mjs`. Implements §8 exactly: both
   `stepGpuFrame`/`stepNaiveFrame`, warmup 60, median of 300, N-sweep, the §8.3 table, the
   §8.4 zero-alloc assertion. No WebGL, no external deps.

Shared constants (puppet model §1, animation §1.3, PRNG §1.2, layouts §3) SHOULD be inlined
identically into each artifact (no shared module, to keep each file standalone). Pin the
constants block verbatim across all three so the puppets are provably identical.

---

## 12. Acceptance criteria (what "done & comparable" means)

- [ ] All three artifacts use the identical §1 puppet model, §1.2 PRNG/jitter, §1.3 animation
      math, and §2 shared atlas. (Provably distinct puppets: differing baked geometry +
      golden-ratio phase spread.)
- [ ] GPU path: zero per-frame heap allocation (Node `alloc/frame` prints `0 B`; §8.4 passes).
- [ ] GPU path: exactly N merged draws/frame, 1 texture bind, 0 program switches, 1 VAO bind,
      0 `bufferData` (verify in `gpu.html` HUD / code).
- [ ] NAIVE path: 6N draws, CPU deform, per-frame `new Float32Array` + `bufferData`
      (nonzero, growing `alloc/frame`).
- [ ] `bench.mjs` prints the §8.3 table for N ∈ [1,10,25,50,100,200] with the exact columns,
      plus the HEADLINE line. GPU verdict at N=100 is the headline result.
- [ ] Deformation is in the vertex shader (GPU path): LBS over an 8-entry LOCAL mat3 palette
      + K=3 morph-delta attributes blended by `u_morph`, morph-before-skin.

— END OF FROZEN SPEC v1.0 —
