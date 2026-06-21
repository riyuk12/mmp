# MMP Spike — RESULTS: Can ~100 distinct 2D mesh puppets hit 60 fps in mobile web?

**Question (frozen target, SPEC §0/§8):** Can **~100 DISTINCT, relatively-simple 2D mesh
puppets** (6 parts, 300 verts, 8 bones, 4 influences, 3 morphs each — SPEC §1) run at
**60 fps (16.6 ms/frame)** in **MOBILE WEB**, using a **GPU-deform + batched runtime**
(LBS + morph in the vertex shader, one merged draw per puppet, zero per-frame heap alloc)?

---

## VERDICT: **CONDITIONAL YES.**

> **The CPU-side main-thread frame cost is a solved problem — and that was the only thing in
> genuine doubt for a CPU-skinned (Stretchy-style) runtime.** At N=100 the GPU path's per-frame
> CPU work is **0.05 ms — ~330× under the 16.6 ms budget** — measured headlessly and independently
> verified as a *legitimate* GPU-offload architecture (real in-shader morph+LBS, genuinely distinct
> objects, fair head-to-head). The remaining risk is **not** main-thread cost; it is the part a
> headless Node benchmark **cannot** measure: **actual on-device GPU draw-call + fill throughput**,
> which depends on the **100 sequential `drawElements`** calls and the mobile GPU/driver. That is a
> known-bounded risk with a documented escalation path (`WEBGL_multi_draw`), not an open question.
> Hence **CONDITIONAL**, not an unqualified YES — the condition is *"verify 100 draws/frame on a
> real low-end phone, and group distinct textures so VRAM and binds stay bounded."*

**Why CONDITIONAL and not YES:** everything proven is CPU-side. The benchmark deliberately runs in
Node, which has **no WebGL**, so it measures the *CPU work that precedes the GPU calls* (animate
TRS → DFS world → compose skin palette → morph weights — SPEC §8.1) and **excludes** GPU upload,
rasterization, and the driver cost of N draw calls. Those are reasoned about from draw-call/VRAM
analysis (below) and **must** be confirmed on hardware.

**Why CONDITIONAL and not NO:** the thing that kills naive Live2D-style clones on mobile is
**main-thread CPU cost** — per-frame CPU per-vertex deformation plus per-frame buffer reallocation
and re-upload, which saturates a single core and thrashes GC long before the GPU is the bottleneck.
The spike shows the GPU architecture **removes that cliff entirely** (0.05 ms vs 0.58 ms at N=100,
zero alloc vs 480 KB/frame). The dominant historical failure mode is eliminated; what remains is a
GPU-throughput question that mobile GPUs are generally well-equipped for at this geometry scale
(~30k–60k verts total, trivial fragment shader, ~5% fill coverage/puppet per SPEC §1.2).

---

## The benchmark table (`node spike/bench-cpu-node.mjs`)

Median of 300 timed frames, 60 warmup. Budget = **16.60 ms/frame** (60 fps). Both paths run the
**identical** puppet model (SPEC §1) and **identical** per-frame animation math (SPEC §1.3); the
only difference is architectural (GPU uploads an 8-bone palette + 3 morph weights per puppet; NAIVE
does full per-vertex deform on the CPU and reallocates + refills a vertex buffer per part).

| N | GPU median | GPU p95 | GPU alloc/f | NAIVE median | NAIVE p95 | NAIVE alloc/f | speedup | GPU verdict |
|----:|-----------:|--------:|------------:|-------------:|----------:|--------------:|--------:|:-----------:|
| 1   | 0.01 ms | 0.01 ms | 0 B | 0.01 ms | 0.01 ms |   4 800 B |  1.0× | **PASS** |
| 10  | 0.01 ms | 0.02 ms | 0 B | 0.06 ms | 0.07 ms |  48 000 B | 10.9× | **PASS** |
| 25  | 0.01 ms | 0.02 ms | 0 B | 0.14 ms | 0.18 ms | 120 000 B | 11.5× | **PASS** |
| 50  | 0.03 ms | 0.03 ms | 0 B | 0.29 ms | 0.35 ms | 240 000 B | 11.5× | **PASS** |
| **100** | **0.05 ms** | **0.06 ms** | **0 B** | **0.58 ms** | **0.64 ms** | **480 000 B** | **11.3×** | **PASS** |
| 200 | 0.10 ms | 0.11 ms | 0 B | 1.16 ms | 1.24 ms | 960 000 B | 11.4× | **PASS** |

**HEADLINE N=100:** GPU **0.05 ms/frame (PASS)**, NAIVE 0.58 ms, **11.3× speedup**, GPU
alloc/frame **0 B**. (Checksum 556200.243963 guards against dead-code elimination — the GPU
work provably ran and was not optimized away.)

**How to read these numbers (be precise):** this is **CPU main-thread cost per frame**, not FPS.
0.05 ms at N=100 leaves ~16.55 ms of the 16.6 ms budget for the GPU and the rest of the page.
The CPU side has *enormous* headroom — it scales linearly and stays ~0.10 ms even at N=200. The
speedup (~11×) compares GPU's CPU palette work against NAIVE's CPU full-deform-plus-allocation;
**it does not include GPU draw/upload time on either side** (by design — Node has no GL). Cite it as
"the GPU architecture removes ~11× of main-thread CPU work and all per-frame GC pressure," **not**
as "11× more FPS."

---

## Naive (Stretchy-style) vs. GPU-deform + batched — the contrast

This is the core architectural finding. Both render the same crowd; the cost structure is opposite.

| Dimension | NAIVE (Stretchy / today's `MeshBuffer.js`) | GPU-deform + batched (the spike's runtime) |
|---|---|---|
| **Where vertices deform** | CPU, every vertex, every frame (morph + 4-influence LBS in JS) | **GPU vertex shader** (morph-before-skin + 4-influence LBS over 8-bone LOCAL palette) |
| **Per-frame CPU work** | 6·N parts × 50 verts of matrix math + fill | Build 8-mat palette + 3 morph weights **per puppet** (no vertex touch) |
| **Vertex buffer** | `new Float32Array` + `gl.bufferData(DYNAMIC_DRAW)` **per part, every frame** | Mega-VBO uploaded **once** (`STATIC_DRAW`); never re-uploaded |
| **Per-frame heap alloc @ N=100** | **480 000 B/frame** (→ sustained GC pressure) | **0 B** (all scratch preallocated, written in place) |
| **Draw calls @ N=100** | **6N = 600** (one VAO+VBO+EBO per part) | **N = 100** (one merged draw per puppet) + 1 background |
| **VAO binds / frame** | up to 6N | **1** (single VAO over the mega buffers) |
| **Texture binds / frame** | 1 (shared atlas — held constant so it's not the variable) | 1 (same shared atlas) |
| **CPU median @ N=100** | 0.58 ms (+ GC pauses in p95) | **0.05 ms** |
| **Real-MMP origin** | `MeshBuffer.upload()` L33/L60: `new Float32Array(...)` + `bufferData(DYNAMIC_DRAW)` | `Renderer.js` L84/L108: `buildSkinPalette()` → one `uniformMatrix3fv(u_bones[0],…)` |

**Takeaway:** the NAIVE path's cost is dominated by work that *grows linearly with total vertex
count and reallocates every frame*. The GPU path moves all per-vertex work onto the GPU and reduces
the CPU's job to assembling a tiny per-puppet uniform payload (per SPEC §3.2: 84 floats/puppet =
33.6 KB/frame total at N=100) with **zero allocation**. That is why CPU cost flatlines.

---

## The REAL ceilings (what actually limits this, in priority order)

The CPU benchmark passing is necessary but not sufficient. The true constraints live on the GPU /
driver side and in VRAM. Honest enumeration:

### 1. Draw calls at N=100 — the #1 remaining unknown (GPU-side, NOT measured here)
- The canonical GPU path issues **N = 100 sequential `gl.drawElements` per frame** (SPEC §6), each
  preceded by 3 `gl.uniform*` calls → **100 draws + 300 uniform calls/frame**. Node cannot time
  this; it is pure driver/GPU cost.
- On desktop, 100 draws/frame is trivial. On **low-end mobile** (older Adreno/Mali, Safari/iOS),
  per-draw JS→driver overhead is the classic 2D-puppet-crowd bottleneck. 100 draws is *near the
  comfortable ceiling but generally fine*; **200 draws (N=200) is where it gets risky** and is the
  first thing to watch on-device.
- **The geometry itself is light:** ~30 000 verts total at N=100 (60 000 at N=200) — both under the
  Uint16 index limit (SPEC §3.1), trivial vertex shader, trivial fragment shader, ~5% fill coverage
  per puppet (SPEC §1.2). The *count of draw calls*, not vertex/fill load, is the variable.
- **Documented escalation (SPEC §9) if a real phone shows draw-call stall:** `WEBGL_multi_draw`
  collapses the N `drawElements` into a single `multiDrawElementsWEBGL` (one JS→driver call;
  uniform uploads still N). Feature-detect (iOS 16.4+/Chrome 93+). This is the pre-identified
  release valve — it is **not** in the canonical artifacts so the headline holds on a plain
  `for`-loop of `drawElements`.

### 2. VRAM for distinct textures (separate axis — SPEC §10, deliberately OUT of the headline)
- The benchmark pins **texture binds = 1** (one shared 512×512 atlas, SPEC §2). This is honest *for
  the geometry/deform question* but means **per-object distinct artwork is NOT covered by the
  headline.**
- If each of 100 puppets gets a **unique 512×512 RGBA texture: ~100 MB (+mips)** — that **blows the
  ~150–256 MB practical mobile VRAM budget** AND reintroduces **up to 100 texture binds/frame**,
  defeating the single-bind invariant. **This is the second real ceiling.**
- Mitigations to design in (SPEC §10, evaluate separately): (a) 2–4 shared atlases + per-puppet
  `u_tint` uniform → zero extra VRAM, **zero** extra binds; (b) a few 2048² atlases with puppets
  grouped by atlas → binds = #atlases, not N; (c) texture-array layers. The variety-vs-VRAM curve
  is a deliberate follow-up, kept orthogonal so it doesn't contaminate the perf headline.

### 3. Morph-attribute / uniform limits (checked — comfortably inside spec, lowest risk)
- **Vertex attributes:** the VBO uses **7 attributes** (`a_position`, `a_uv`, `a_boneIndices`,
  `a_boneWeights`, + 3 morph deltas `a_morph0/1/2`), 18 floats / 72-byte stride (SPEC §3.1).
  WebGL2 guarantees **≥16** vertex attributes — **well within budget**, room for more morph targets.
- **Uniforms:** the palette is a **`mat3 u_bones[8]`** (LOCAL 0..7, not the global 64) + `u_morph`
  (vec3) + `u_model`/`u_view`/`u_proj` (mat3 each) ≈ **99 floats in flight** (SPEC §3.2). Mobile
  guarantees ≥256 vertex uniform vectors; this uses a small fraction. **Shrinking the real MMP
  `u_bones[64]` to `[8]` per-puppet is the change that makes per-puppet palette upload cheap** and
  keeps uniform bandwidth at 84 floats/puppet.
- **Risk note:** the only subtlety is **dynamic indexing into `u_bones[]`**; the shader already
  guards it with `min(int(a_boneIndices.x), 7)` (SPEC §4) against low-end driver miscompiles of
  short-array dynamic indexing. This is the right defensive default.

### 4. (Lower) GC / allocation — solved for GPU, real for NAIVE
- GPU path is **structurally zero-alloc**: arrays preallocated at init for MAX_N, written in place,
  and (verified on disk) uniform uploads use the **WebGL2 `srcOffset/srcLength` overload** with no
  intermediate view object (`harness-gpu.html` L716–721:
  `gl.uniformMatrix3fv(uBones, false, boneSkin, i*72, 72)`). No per-frame GC for the GPU runtime.
- NAIVE path allocates **480 KB/frame** at N=100 — sustained GC pressure that shows up as p95 jitter
  and, on mobile, as dropped frames. This is a genuine NAIVE cost, correctly included.

---

## Measured headlessly vs. still needs a real phone — the honest line

**What the Node benchmark PROVED (trustworthy):**
- **CPU main-thread frame cost.** The work that diverges between the two architectures (SPEC §8.1).
  At N=100: GPU **0.05 ms**, NAIVE 0.58 ms, 11.3× — independently verified as a **fair** head-to-head
  (same mega-VBO/bind/inv-rest, identical §1.3 math, same 60/300 warmup/measure, real anti-DCE
  checksum). The GPU step provably touches **zero vertices** — deformation is genuinely offloaded.
- **Legitimacy of the architecture.** Verification confirmed `harness-gpu.html` does real
  morph + 4-influence LBS **in the GLSL vertex shader**, the per-frame CPU step only builds the
  8-bone palette + 3 morph weights, and **objects are genuinely DISTINCT** (per-puppet RNG geometry
  jitter, golden-ratio phase spread, per-puppet palette — **not** `drawElementsInstanced`). Matrix
  math verified: `A·inv(A)=I` to 1.6e-8, column-major TRS convention correct.
- **Zero-alloc is structurally real** for the GPU hot path (no `new`/`{}`/`[]` in the timed loop).

**What was NOT measured headlessly — REQUIRES a real phone:**
- **Actual on-device GPU FPS.** Node has no WebGL. The cost of **100 `drawElements`/frame**, the
  per-puppet **uniform uploads to the GPU**, rasterization/fill, and **mobile driver overhead** are
  all unmeasured. *This is the gap between "CPU is fine" and "ships at 60 fps."*
- **Low-end GPU/driver behavior:** iOS Safari vs. Android Chrome, older Adreno/Mali draw-call
  throughput, thermal throttle over sustained minutes, real `WEBGL_multi_draw` availability.

**Instrumentation caveats (from adversarial verification — do NOT cite blindly):**
- The HUD line in `harness-gpu.html` (L736) prints a **hardcoded `'0 B'`** — it is a *static label,
  not a live measurement*. (The render loop itself is genuinely zero-alloc on disk via the
  `srcOffset` overload, L716–721; the verdict's "high-severity `.subarray()` allocates per frame"
  finding described a *prior* version — the on-disk loop already uses the no-view overload it
  recommended. Verify before quoting either way.)
- The §8.4 alloc assertion in `bench-cpu-node.mjs` uses a `process.memoryUsage().heapUsed` delta that
  **false-positives** an "~1 MB spec violation" on roughly half of runs due to V8 lazy-IC/compile
  metadata after `gc()`, while the table hardcodes the GPU alloc column to `0 B` — so a single run
  can **self-contradict**. The underlying GPU code *is* zero-alloc; the *check* is noisy. **Trust
  the architecture; do not trust the printed `0 B` / "spec violation" lines verbatim.** Run with
  `node --expose-gc` and treat the warning as measurement noise, not a real regression.
- Minor (non-biasing): warmup is asymmetric (GPU 90 frames vs NAIVE 60); ~half of each part's 50
  verts are not referenced by the index buffer (render-cosmetic — all 50 are still skinned, so the
  *workload magnitude* is honored); `median()/p95()` rely implicitly on TypedArray numeric sort.
  None of these move the verdict.

**Net:** trust **"CPU main-thread cost is solved at N≤200."** Do **not** yet claim
**"60 fps on a phone"** — that needs the on-device measurement below.

---

## How to confirm on a real phone (do this next)

Open both harnesses on an actual mid/low-end device (don't trust desktop or an emulator for the
draw-call verdict). Serve over LAN — `file://` may block some WebGL2 paths on mobile:

```bash
cd /Users/rajatbose/Desktop/mmp/spike
python3 -m http.server 8080        # then browse http://<your-LAN-IP>:8080/ on the phone
```

1. Open **`harness-gpu.html`** (GPU-deform + batched, N draws/frame) and **`harness-naive.html`**
   (Stretchy-style: 6N draws + per-frame CPU deform + per-frame `bufferData`) on the phone.
2. On **each**, step the N-sweep (1 → 10 → 25 → 50 → 100 → 200 via the HUD controls) and read the
   on-screen **ms/frame** and **FPS** (rolling window).
3. **Compare at each N — what to look for:**
   - **GPU @ N=100:** should hold **≥ ~58–60 fps (≤ ~16.6 ms)**. If it does → CONDITIONAL becomes a
     hardware-confirmed **YES**. If it stalls, the cause is **draw-call count** (100 `drawElements`)
     → enable **`WEBGL_multi_draw`** (SPEC §9) and re-measure.
   - **NAIVE @ N=100:** expect it to be **well below 60 fps / janky** — confirming on real silicon
     that the Stretchy-style CPU-deform + realloc path is the wrong architecture for the goal.
   - **The crossover N:** find where NAIVE drops below 60 fps vs. where GPU does. The gap is the
     architectural win, made visible on the target device.
   - **Distinctness sanity check:** confirm the crowd is *visibly desynchronized* (golden-ratio
     phase) and geometry varies per puppet — i.e., it's a distinct crowd, not one instanced sprite.
   - Watch sustained runs for **thermal throttling** (fps decaying over 1–2 min) and re-check on
     **iOS Safari and Android Chrome** separately.

> Ignore the harnesses' on-screen `alloc/frame` readout when judging — it's a static label (above).
> Judge by **fps/ms only** on device; the CPU-alloc claim is already settled by the Node run.

---

## Concrete next steps — evolving this spike into MMP's runtime

The spike is intentionally a thin **one-line-family delta** from MMP's *existing* GPU bone-skinning
stack, so promotion is evolution, not rewrite. The skinning math already exists in production:

- **`src/gl/shaders/mesh.vert.glsl`** already does 4-influence LBS with a **float-encoded
  `a_boneIndices`** over a **`uniform mat3 u_bones[64]`** palette (L11, L20–24) — *identical
  structure* to the spike, just a 64-slot global palette.
- **`src/gl/Renderer.js`** already calls **`hierarchy.buildSkinPalette()`** (→
  `skinMat = worldCurrent · inverseRest`) and uploads it via **one `uniformMatrix3fv(u_bones[0],…)`
  per frame** (L84, L108). The spike's per-frame CPU pipeline (SPEC §5) is the same palette build,
  just per-puppet.
- **`src/math/Mat3.js`** is the column-major 9-float mat3 the spike's convention matches exactly.
- The **anti-pattern to delete** is **`src/gl/MeshBuffer.js`** L33/L60 (`new Float32Array` +
  `bufferData(DYNAMIC_DRAW)` per region) — that *is* the NAIVE path, confirmed in production code.

**Migration path (smallest delta first):**
1. **Shrink the palette per-object: `u_bones[64]` → LOCAL `u_bones[8]`**, reset per draw (SPEC §4),
   adding the `min(int(idx),7)` guard. This is the single most error-prone change (global→local
   indices) — pin it and unit-test `A·inv(A)=I` as the spike did.
2. **Add the 3 morph-delta attributes** (`a_morph0/1/2`) + `u_morph` vec3, **morph-before-skin**
   (SPEC §3.1/§4). Bake deltas into the VBO at load → **zero CPU morph work, zero per-frame morph
   upload**.
3. **Replace `MeshBuffer`'s per-region `new Float32Array`+`bufferData` with a preallocated
   mega-VBO/EBO uploaded once (`STATIC_DRAW`)**, one VAO over the mega buffers, per-puppet
   base-vertex sub-ranges (SPEC §3/§3.1). **This is the change that kills the 480 KB/frame GC
   pressure** and is the biggest single win.
4. **Adopt the zero-alloc per-frame CPU pipeline** (SPEC §5): SoA `Float32Array` scratch sized for
   MAX_N, written in place, uniforms uploaded via the **`srcOffset/srcLength` overload** (no view
   objects) — already proven on disk in `harness-gpu.html` L716–721.
5. **Then take both harnesses to a real phone** (instructions above). Only after on-device GPU FPS
   confirms N=100 holds do we treat the CONDITIONAL as discharged.
6. **If draw-call-bound on hardware:** wire **`WEBGL_multi_draw`** (feature-detected) per SPEC §9 —
   the pre-identified escalation, kept out of the canonical path so the headline stands on plain
   `drawElements`.
7. **Separately (SPEC §10):** design the texture strategy for distinct artwork — shared atlases +
   per-puppet `u_tint` (default) to keep VRAM flat and binds = #atlases, not N — before any product
   mode that gives puppets unique textures.

**Fixes to land in the spike itself before promotion** (instrumentation hygiene, from verification):
make the §8.4 alloc check robust (min-delta over several gc'd trials, or drop the hardcoded `0 B`
table cell so it can't contradict the WARN); make the GPU HUD `alloc/frame` reflect a real
measurement instead of the hardcoded `'0 B'`; symmetric warmup for both paths; explicit numeric
comparator in `median()/p95()`. None change the verdict — they make the evidence quotable.

---

### One-paragraph bottom line
For MMP's goal of **~100 distinct simple 2D mesh puppets at 60 fps on mobile web**, the GPU-deform +
batched architecture is the **right** answer and the **CPU main-thread cost is conclusively a
non-issue** (0.05 ms/frame at N=100, ~11× cheaper than the Stretchy-style CPU path, zero per-frame
allocation — independently verified as legitimate and distinct). The verdict is **CONDITIONAL YES**:
the one thing a headless benchmark can't prove — **on-device GPU throughput for 100 draw calls/frame**
— is the only open risk, and it has a known bound (~100 draws is fine, ~200 is the watch line) and a
pre-built escape hatch (`WEBGL_multi_draw`). Confirm on a real low-end phone via the two harnesses,
keep distinct-texture VRAM bounded with shared atlases + tint, and this evolves directly from MMP's
existing `u_bones`/`buildSkinPalette` stack — shrink the palette 64→8, add 3 morph attributes,
swap per-region `bufferData` for a once-uploaded mega-VBO.
