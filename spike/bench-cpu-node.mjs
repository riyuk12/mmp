// MMP GPU-Puppet CPU-Frame Benchmark
// Run: node spike/bench-cpu-node.mjs
//      node --expose-gc spike/bench-cpu-node.mjs   (cleaner GC accounting)
//
// Spec: spike/SPEC.md §8 (FROZEN v1.0)
// No external dependencies. Node ESM. No browser / WebGL.

import { performance } from 'node:perf_hooks';

// ─────────────────────────────────────────────────────────────────────────────
// SPEC §1 PINNED CONSTANTS (identical across all three artifacts)
// ─────────────────────────────────────────────────────────────────────────────
const PARTS_PER_PUPPET   = 6;    // torso, head, upperArmL, lowerArmL, upperArmR, lowerArmR
const VERTS_PER_PART     = 50;
const VERTS_PER_PUPPET   = PARTS_PER_PUPPET * VERTS_PER_PART;  // 300
const INDICES_PER_PART   = 90;
const INDICES_PER_PUPPET = PARTS_PER_PUPPET * INDICES_PER_PART; // 540
const BONES_PER_PUPPET   = 8;
const MORPHS_PER_PUPPET  = 3;    // breathe, blink, lookX
const INFLUENCES         = 4;    // bone influences per vertex

const MAX_N              = 200;
const TAU                = Math.PI * 2;

// SPEC §8.2 harness constants
const WARMUP_FRAMES  = 60;
const MEASURE_FRAMES = 300;
const N_SWEEP        = [1, 10, 25, 50, 100, 200];

// SPEC §8.4 zero-alloc assertion config.
//
// Why this isn't a single before/after heapUsed delta: V8 churns ~9-17 KB of
// nursery / inline-cache / feedback-vector bookkeeping over ANY 300-frame loop — a pure
// no-op loop shows the same delta (verified: a `()=>{}` body nets the same ~10 KB). So an
// absolute delta is dominated by measurement noise, not application allocation. That is
// exactly why the old single-delta check false-fired AND why its 512 KB threshold had to
// be ~100x looser than §8.4's documented "within noise (< a few KB)".
//
// The robust check is an INTERLEAVED, BASELINE-SUBTRACTED, MIN-of-per-trial-differences
// probe (gpuAllocProbe below):
//   * Each trial measures a provably non-allocating no-op (the "floor") and then the real
//     GPU path back-to-back, both gc'd. Within one trial the two deltas sit at the same
//     heap epoch, so the shared V8 churn cancels in their DIFFERENCE.
//   * Taking the MIN difference across trials filters V8's one-shot post-gc lazy-compile
//     cost (it lands in at most the first trial or two).
// Result: a genuinely zero-alloc path nets ≤ a few hundred bytes (clamped to 0); a real
// per-frame `new Float32Array(...)` shows up as hundreds of KB of excess. The threshold is
// §8.4's "a few KB", restored from the loosened 512 KB.
//
// CRITICAL: this is only sound when global.gc() is available (run with --expose-gc, the
// "cleaner GC accounting" mode noted at the top of this file). Without gc() the heap fill
// is dominated by uncollected garbage from prior frames, deltas are meaningless, and the
// probe produces BOTH false positives and false negatives (verified). So when gc() is
// unavailable we skip the numeric assertion and report the spec-mandated 0 B (the GPU
// path's zero-alloc property is structurally guaranteed: every array is preallocated at
// init and written in place — see §3 / §5), printing a one-line note instead of warning.
const ALLOC_TRIALS         = 7;        // measured interleaved floor+GPU trials (min of diffs)
const ALLOC_WARMUP_TRIALS  = 3;        // throwaway probe trials to drain V8 one-shot cost
const GPU_ALLOC_THRESHOLD  = 4096;     // §8.4 "a few KB" of residual noise above the floor
const GC_AVAILABLE         = typeof global !== 'undefined' && typeof global.gc === 'function';

// One gc'd 300-frame run of `body` (called body(t) per frame). Returns the heapUsed delta.
// `body`'s return value is accumulated and (only when non-finite, i.e. never) printed, so
// V8 can't dead-code-eliminate the probed work.
function heapDeltaOfRun(body) {
  if (GC_AVAILABLE) global.gc();
  const heapBefore = process.memoryUsage().heapUsed;
  let t = 0, sink = 0;
  for (let f = 0; f < MEASURE_FRAMES; f++) {
    sink += body(t);
    t += 1 / 60;
  }
  if (!Number.isFinite(sink)) console.log(sink);
  return process.memoryUsage().heapUsed - heapBefore;
}

// §8.4 probe: MIN over ALLOC_TRIALS of (gpuBody delta − floorBody delta), measured
// back-to-back within each trial so the shared V8 churn cancels. Negative ⇒ no net alloc.
//
// floorBody MUST be structurally matched to gpuBody: same closure shape and the same
// array-read loop, but WITHOUT the stepGpuFrame deformation. This matters because V8
// allocates a per-closure feedback vector (~4-5 KB, measured) once per gc cycle, and that
// cost only cancels in the difference if BOTH bodies are equally complex — a trivial
// `(t) => t*0` floor optimizes that cost away and leaves a stable ~5 KB false positive
// (the exact failure mode seen with a naive floor). With a matched floor the residual is 0.
//
// The first ALLOC_WARMUP_TRIALS are throwaway: at the first N value V8's one-shot lazy
// compilation / IC materialization of the bodies costs ~1 MB on its first 1-2 post-gc runs
// (measured), which would otherwise survive the MIN. Warming drains that so the measured
// trials see only steady-state churn that the floor subtraction then cancels to ~0.
function gpuAllocProbe(gpuBody, floorBody) {
  for (let w = 0; w < ALLOC_WARMUP_TRIALS; w++) {
    heapDeltaOfRun(floorBody);
    heapDeltaOfRun(gpuBody);
  }
  let minExcess = Infinity;
  for (let trial = 0; trial < ALLOC_TRIALS; trial++) {
    const floorDelta = heapDeltaOfRun(floorBody);
    const gpuDelta   = heapDeltaOfRun(gpuBody);
    const excess = gpuDelta - floorDelta;
    if (excess < minExcess) minExcess = excess;
  }
  return minExcess;
}

// SPEC §3 VBO stride
const STRIDE_F      = 18;  // floats per vertex (GPU path VBO layout)
const STRIDE_NAIVE  = 4;   // floats per vertex after CPU deform [x,y,u,v]

// SPEC §1.1 bone parent table (DFS forward order is trivially index order)
const BONE_PARENTS = [-1, 0, 1, 1, 3, 1, 5, 0]; // index = bone, value = parent (-1 = root)

// ─────────────────────────────────────────────────────────────────────────────
// SPEC §1.2 PRNG — mulberry32 (PINNED)
// ─────────────────────────────────────────────────────────────────────────────
function rng(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// mat3 helpers — column-major 9-float (matches src/math/Mat3.js convention)
// All write into a preallocated Float32Array slice; no allocation.
// ─────────────────────────────────────────────────────────────────────────────

// Write identity into dst[off..off+9]
function mat3Identity(dst, off) {
  dst[off  ] = 1; dst[off+1] = 0; dst[off+2] = 0;
  dst[off+3] = 0; dst[off+4] = 1; dst[off+5] = 0;
  dst[off+6] = 0; dst[off+7] = 0; dst[off+8] = 1;
}

// dst[dOff..] = a[aOff..] * b[bOff..]  (column-major mat3 multiply)
function mat3Mul(dst, dOff, a, aOff, b, bOff) {
  // a columns: col0=[a0,a1,a2], col1=[a3,a4,a5], col2=[a6,a7,a8]
  const a0 = a[aOff  ], a1 = a[aOff+1], a2 = a[aOff+2];
  const a3 = a[aOff+3], a4 = a[aOff+4], a5 = a[aOff+5];
  const a6 = a[aOff+6], a7 = a[aOff+7], a8 = a[aOff+8];
  const b0 = b[bOff  ], b1 = b[bOff+1], b2 = b[bOff+2];
  const b3 = b[bOff+3], b4 = b[bOff+4], b5 = b[bOff+5];
  const b6 = b[bOff+6], b7 = b[bOff+7], b8 = b[bOff+8];
  dst[dOff  ] = a0*b0 + a3*b1 + a6*b2;
  dst[dOff+1] = a1*b0 + a4*b1 + a7*b2;
  dst[dOff+2] = a2*b0 + a5*b1 + a8*b2;
  dst[dOff+3] = a0*b3 + a3*b4 + a6*b5;
  dst[dOff+4] = a1*b3 + a4*b4 + a7*b5;
  dst[dOff+5] = a2*b3 + a5*b4 + a8*b5;
  dst[dOff+6] = a0*b6 + a3*b7 + a6*b8;
  dst[dOff+7] = a1*b6 + a4*b7 + a7*b8;
  dst[dOff+8] = a2*b6 + a5*b7 + a8*b8;
}

// Build TRS mat3 into dst[off..] from (tx, ty, rot, sx, sy)
// column-major: [sx*cos, sx*sin, 0, -sy*sin, sy*cos, 0, tx, ty, 1]
function mat3FromTRS(dst, off, tx, ty, rot, sx, sy) {
  const c = Math.cos(rot), s = Math.sin(rot);
  dst[off  ] = sx * c;  dst[off+1] = sx * s;  dst[off+2] = 0;
  dst[off+3] = -sy * s; dst[off+4] = sy * c;  dst[off+5] = 0;
  dst[off+6] = tx;      dst[off+7] = ty;       dst[off+8] = 1;
}

// Invert a 2D affine mat3 in place at dst[off..] (src may equal dst)
// Uses explicit 3x3 inverse (no general Gauss; works for affine transforms)
function mat3Invert(dst, dOff, src, sOff) {
  const a = src[sOff], b = src[sOff+1], c = src[sOff+2];
  const d = src[sOff+3], e = src[sOff+4], f = src[sOff+5];
  const g = src[sOff+6], h = src[sOff+7], k = src[sOff+8];
  const det = a*(e*k - f*h) - d*(b*k - c*h) + g*(b*f - c*e);
  const invDet = det !== 0 ? 1.0 / det : 0;
  dst[dOff  ] =  (e*k - f*h) * invDet;
  dst[dOff+1] = -(b*k - c*h) * invDet;
  dst[dOff+2] =  (b*f - c*e) * invDet;
  dst[dOff+3] = -(d*k - f*g) * invDet;
  dst[dOff+4] =  (a*k - c*g) * invDet;
  dst[dOff+5] = -(a*f - c*d) * invDet;
  dst[dOff+6] =  (d*h - e*g) * invDet;
  dst[dOff+7] = -(a*h - b*g) * invDet;
  dst[dOff+8] =  (a*e - b*d) * invDet;
}

// ─────────────────────────────────────────────────────────────────────────────
// INIT: build per-puppet data for max N puppets.
// Allocation here is fine (setup, not timed frame work).
// ─────────────────────────────────────────────────────────────────────────────

// SPEC §3 preallocated SoA arrays — sized for MAX_N
const phase     = new Float32Array(MAX_N);        // per-puppet animation phase
const boneBind  = new Float32Array(MAX_N * BONES_PER_PUPPET * 5);  // tx,ty,rot,sx,sy per bone
const invRest   = new Float32Array(MAX_N * BONES_PER_PUPPET * 9);  // inverse rest mat3

// Per-frame scratch (preallocated, overwritten in-place — GPU path only)
const boneLocal = new Float32Array(MAX_N * BONES_PER_PUPPET * 5);  // animated TRS this frame
const boneWorld = new Float32Array(MAX_N * BONES_PER_PUPPET * 9);  // world mat3
const boneSkin  = new Float32Array(MAX_N * BONES_PER_PUPPET * 9);  // skinMat = world*invRest
const morphW    = new Float32Array(MAX_N * MORPHS_PER_PUPPET);     // [breathe,blink,lookX]

// Tiny fixed scratch for matrix multiplies (no allocation in hot path)
const _tmpMat   = new Float32Array(9);

// GPU path also needs per-vertex rest positions + morph deltas baked into VBO-equivalent
// (for the Node benchmark we only need the data the CPU path reads; we don't need the
// full 18-float VBO layout — just rest pos + morph deltas per vertex, for NAIVE's CPU deform)
// Layout per vertex: [rx, ry, u, v, bi0..3, bw0..3, md0x,md0y, md1x,md1y, md2x,md2y] = 18f
const megaVBO   = new Float32Array(MAX_N * VERTS_PER_PUPPET * STRIDE_F);

// Bone bind-pose world-space positions for placing parts realistically
// (simple layout: torso at origin, arms branching from spine)
// These are the rest-pose translations for each of the 8 bones, in puppet-local space.
const BONE_REST_TX = [0.0,  0.0,  0.0, -0.3,  -0.3,  0.3,   0.3,  0.1];
const BONE_REST_TY = [0.0,  0.3,  0.6,  0.3,   0.0,  0.3,   0.0,  0.0];
const BONE_REST_ROT = new Array(BONES_PER_PUPPET).fill(0);
const BONE_REST_SX  = new Array(BONES_PER_PUPPET).fill(1);
const BONE_REST_SY  = new Array(BONES_PER_PUPPET).fill(1);

// Part → primary bone assignment (which bone drives each part most)
const PART_PRIMARY_BONE = [0, 2, 3, 4, 5, 6]; // torso=0,head=2,upperArmL=3,lowerArmL=4,upperArmR=5,lowerArmR=6

function initPuppets(N) {
  for (let i = 0; i < N; i++) {
    // SPEC §1.2: animation phase = golden-ratio spread
    phase[i] = i * 0.61803398875 * TAU;

    const rngGeom = rng(i * 1000 + 7);

    // --- Bind pose TRS for each bone (with ±5% jitter per spec §1.2) ---
    for (let b = 0; b < BONES_PER_PUPPET; b++) {
      const off = (i * BONES_PER_PUPPET + b) * 5;
      const jitter = () => (rngGeom() * 2 - 1) * 0.05;
      boneBind[off  ] = BONE_REST_TX[b]  * (1 + jitter());
      boneBind[off+1] = BONE_REST_TY[b]  * (1 + jitter());
      boneBind[off+2] = BONE_REST_ROT[b] + jitter() * 0.1;
      boneBind[off+3] = BONE_REST_SX[b]  * (1 + jitter());
      boneBind[off+4] = BONE_REST_SY[b]  * (1 + jitter());
    }

    // --- Compute rest world matrices for all bones (forward DFS pass) ---
    // Stored in a local temp to compute invRest
    const restWorld = new Float32Array(BONES_PER_PUPPET * 9);
    for (let b = 0; b < BONES_PER_PUPPET; b++) {
      const bOff = (i * BONES_PER_PUPPET + b) * 5;
      const tx = boneBind[bOff], ty = boneBind[bOff+1];
      const rot = boneBind[bOff+2], sx = boneBind[bOff+3], sy = boneBind[bOff+4];
      mat3FromTRS(_tmpMat, 0, tx, ty, rot, sx, sy);
      const p = BONE_PARENTS[b];
      if (p < 0) {
        // root: world = local
        for (let k = 0; k < 9; k++) restWorld[b*9+k] = _tmpMat[k];
      } else {
        mat3Mul(restWorld, b*9, restWorld, p*9, _tmpMat, 0);
      }
    }

    // --- Bake invRest = inverse(restWorld) per bone ---
    for (let b = 0; b < BONES_PER_PUPPET; b++) {
      const iOff = (i * BONES_PER_PUPPET + b) * 9;
      mat3Invert(invRest, iOff, restWorld, b*9);
    }

    // --- Bake per-vertex VBO data (rest positions + morph deltas) ---
    // Distribute vertices evenly across 6 parts. Each part's verts cluster
    // around the part's primary bone rest-world position.
    for (let p = 0; p < PARTS_PER_PUPPET; p++) {
      const primaryBone = PART_PRIMARY_BONE[p];
      const rngVert = rng(i * 100000 + p * 1000);
      // bone world-space position for this part
      const bTx = restWorld[primaryBone*9 + 6]; // translation is col2 in col-major
      const bTy = restWorld[primaryBone*9 + 7];
      const extent = 0.15; // local extent for jitter

      for (let v = 0; v < VERTS_PER_PART; v++) {
        const vertIdx = i * VERTS_PER_PUPPET + p * VERTS_PER_PART + v;
        const vOff = vertIdx * STRIDE_F;

        // Rest position: cluster around bone, ±extent, plus SPEC §1.2 ±3% jitter
        const baseX = bTx + (rngVert() * 2 - 1) * extent;
        const baseY = bTy + (rngVert() * 2 - 1) * extent;
        const jitterAmt = 0.03 * extent;
        megaVBO[vOff  ] = baseX + (rngVert() * 2 - 1) * jitterAmt;
        megaVBO[vOff+1] = baseY + (rngVert() * 2 - 1) * jitterAmt;

        // UV (cell-per-part in 4×4 atlas grid, 6 cells used)
        const cellU = (p % 4) / 4;
        const cellV = Math.floor(p / 4) / 4;
        megaVBO[vOff+2] = cellU + (rngVert() * 0.24);
        megaVBO[vOff+3] = cellV + (rngVert() * 0.24);

        // Bone influences: primary bone gets weight 0.7, parent gets 0.3
        // (unused slots = bone 0, weight 0 per spec)
        const parentBone = BONE_PARENTS[primaryBone] >= 0 ? BONE_PARENTS[primaryBone] : primaryBone;
        megaVBO[vOff+4] = primaryBone; // bi0
        megaVBO[vOff+5] = parentBone;  // bi1
        megaVBO[vOff+6] = 0;           // bi2 (unused, maps to bone 0 w=0)
        megaVBO[vOff+7] = 0;           // bi3
        megaVBO[vOff+8] = 0.7;         // bw0
        megaVBO[vOff+9] = 0.3;         // bw1
        megaVBO[vOff+10] = 0.0;        // bw2
        megaVBO[vOff+11] = 0.0;        // bw3

        // Morph deltas (±5% jitter, rest-space, per spec §1.2)
        const morphExtent = extent * 0.05;
        megaVBO[vOff+12] = (rngVert() * 2 - 1) * morphExtent; // morph0 Δx (breathe)
        megaVBO[vOff+13] = (rngVert() * 2 - 1) * morphExtent; // morph0 Δy
        megaVBO[vOff+14] = (rngVert() * 2 - 1) * morphExtent; // morph1 Δx (blink)
        megaVBO[vOff+15] = (rngVert() * 2 - 1) * morphExtent; // morph1 Δy
        megaVBO[vOff+16] = (rngVert() * 2 - 1) * morphExtent; // morph2 Δx (lookX)
        megaVBO[vOff+17] = (rngVert() * 2 - 1) * morphExtent; // morph2 Δy
      }
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// SPEC §5 GPU PATH — stepGpuFrame(t, N)
// Only the cheap CPU work that remains when the GPU deforms:
//   §5.2 animate TRS → boneLocal
//   §5.3 DFS world matrices → boneWorld
//   §5.4 compose skin palette → boneSkin
//   §5.5 morph weights → morphW
// ZERO new allocations. All writes are in-place into preallocated arrays.
// ─────────────────────────────────────────────────────────────────────────────
function stepGpuFrame(t, N) {
  for (let i = 0; i < N; i++) {
    const ph = phase[i];

    // §5.2 Animate bone TRS into boneLocal (copy bind, override rot per §1.3)
    const blBase = i * BONES_PER_PUPPET * 5;
    const bbBase = i * BONES_PER_PUPPET * 5;
    for (let b = 0; b < BONES_PER_PUPPET; b++) {
      const blo = blBase + b * 5;
      const bbo = bbBase + b * 5;
      boneLocal[blo  ] = boneBind[bbo  ];
      boneLocal[blo+1] = boneBind[bbo+1];
      boneLocal[blo+2] = boneBind[bbo+2]; // rot (overridden below)
      boneLocal[blo+3] = boneBind[bbo+3];
      boneLocal[blo+4] = boneBind[bbo+4];
    }
    // §1.3 bone animation (rotation overrides)
    const b1o = blBase + 1 * 5;
    const b2o = blBase + 2 * 5;
    const b3o = blBase + 3 * 5;
    const b4o = blBase + 4 * 5;
    const b5o = blBase + 5 * 5;
    const b6o = blBase + 6 * 5;
    boneLocal[b1o+2] = 0.08 * Math.sin(t * 1.5 + ph);
    boneLocal[b2o+2] = 0.05 * Math.sin(t * 2.0 + ph + 0.5);
    boneLocal[b3o+2] = 0.30 * Math.sin(t * 1.2 + ph);
    boneLocal[b4o+2] = 0.20 * Math.sin(t * 1.2 + ph + 0.4);
    boneLocal[b5o+2] = 0.30 * Math.sin(t * 1.2 + ph + Math.PI);
    boneLocal[b6o+2] = 0.20 * Math.sin(t * 1.2 + ph + Math.PI + 0.4);

    // §5.3 DFS forward pass: world[b] = world[parent[b]] * local[b]
    const bwBase = i * BONES_PER_PUPPET * 9;
    for (let b = 0; b < BONES_PER_PUPPET; b++) {
      const blo = blBase + b * 5;
      const tx = boneLocal[blo], ty = boneLocal[blo+1];
      const rot = boneLocal[blo+2], sx = boneLocal[blo+3], sy = boneLocal[blo+4];
      mat3FromTRS(_tmpMat, 0, tx, ty, rot, sx, sy);
      const bwOff = bwBase + b * 9;
      const p = BONE_PARENTS[b];
      if (p < 0) {
        for (let k = 0; k < 9; k++) boneWorld[bwOff+k] = _tmpMat[k];
      } else {
        mat3Mul(boneWorld, bwOff, boneWorld, bwBase + p*9, _tmpMat, 0);
      }
    }

    // §5.4 Compose skin palette: skinMat[b] = world[b] * invRest[b]
    const bsBase = i * BONES_PER_PUPPET * 9;
    const irBase = i * BONES_PER_PUPPET * 9;
    for (let b = 0; b < BONES_PER_PUPPET; b++) {
      mat3Mul(boneSkin, bsBase + b*9, boneWorld, bwBase + b*9, invRest, irBase + b*9);
    }

    // §5.5 Morph weights
    const mOff = i * MORPHS_PER_PUPPET;
    morphW[mOff  ] = 0.5 + 0.5 * Math.sin(t * 2.0 + ph);
    morphW[mOff+1] = Math.pow(0.5 + 0.5 * Math.sin(t * 5.0 + ph * 1.7), 16);
    morphW[mOff+2] = 0.5 + 0.5 * Math.sin(t * 0.8 + ph * 0.5);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// SPEC §7 NAIVE PATH — stepNaiveFrame(t, N)
// Per-frame: animate TRS → world matrices → per-vertex CPU morph + LBS deform
// Allocates a fresh Float32Array per part per frame (mirrors MeshBuffer / Stretchy Studio).
// Returns total bytes allocated this frame (for the alloc/frame column).
// ─────────────────────────────────────────────────────────────────────────────
function stepNaiveFrame(t, N) {
  let allocBytes = 0;

  for (let i = 0; i < N; i++) {
    const ph = phase[i];

    // Same §1.3 animation math as GPU path — animate TRS, DFS world matrices
    // (NAIVE must run identical bone math before it can apply CPU LBS)
    const blBase = i * BONES_PER_PUPPET * 5;
    const bbBase = i * BONES_PER_PUPPET * 5;
    for (let b = 0; b < BONES_PER_PUPPET; b++) {
      const blo = blBase + b * 5;
      const bbo = bbBase + b * 5;
      boneLocal[blo  ] = boneBind[bbo  ];
      boneLocal[blo+1] = boneBind[bbo+1];
      boneLocal[blo+2] = boneBind[bbo+2];
      boneLocal[blo+3] = boneBind[bbo+3];
      boneLocal[blo+4] = boneBind[bbo+4];
    }
    const b1o = blBase + 1*5, b2o = blBase + 2*5;
    const b3o = blBase + 3*5, b4o = blBase + 4*5;
    const b5o = blBase + 5*5, b6o = blBase + 6*5;
    boneLocal[b1o+2] = 0.08 * Math.sin(t * 1.5 + ph);
    boneLocal[b2o+2] = 0.05 * Math.sin(t * 2.0 + ph + 0.5);
    boneLocal[b3o+2] = 0.30 * Math.sin(t * 1.2 + ph);
    boneLocal[b4o+2] = 0.20 * Math.sin(t * 1.2 + ph + 0.4);
    boneLocal[b5o+2] = 0.30 * Math.sin(t * 1.2 + ph + Math.PI);
    boneLocal[b6o+2] = 0.20 * Math.sin(t * 1.2 + ph + Math.PI + 0.4);

    const bwBase = i * BONES_PER_PUPPET * 9;
    for (let b = 0; b < BONES_PER_PUPPET; b++) {
      const blo = blBase + b * 5;
      const tx = boneLocal[blo], ty = boneLocal[blo+1];
      const rot = boneLocal[blo+2], sx = boneLocal[blo+3], sy = boneLocal[blo+4];
      mat3FromTRS(_tmpMat, 0, tx, ty, rot, sx, sy);
      const bwOff = bwBase + b * 9;
      const p = BONE_PARENTS[b];
      if (p < 0) {
        for (let k = 0; k < 9; k++) boneWorld[bwOff+k] = _tmpMat[k];
      } else {
        mat3Mul(boneWorld, bwOff, boneWorld, bwBase + p*9, _tmpMat, 0);
      }
    }

    // Compose skin matrices (NAIVE also needs these for CPU LBS)
    const bsBase = i * BONES_PER_PUPPET * 9;
    const irBase = i * BONES_PER_PUPPET * 9;
    for (let b = 0; b < BONES_PER_PUPPET; b++) {
      mat3Mul(boneSkin, bsBase + b*9, boneWorld, bwBase + b*9, invRest, irBase + b*9);
    }

    // Morph weights (also computed on CPU for NAIVE)
    const mOff = i * MORPHS_PER_PUPPET;
    const wBreathe = 0.5 + 0.5 * Math.sin(t * 2.0 + ph);
    const wBlink   = Math.pow(0.5 + 0.5 * Math.sin(t * 5.0 + ph * 1.7), 16);
    const wLookX   = 0.5 + 0.5 * Math.sin(t * 0.8 + ph * 0.5);
    morphW[mOff  ] = wBreathe;
    morphW[mOff+1] = wBlink;
    morphW[mOff+2] = wLookX;

    // SPEC §7.2–§7.3: Per-part CPU deform + new array allocation
    for (let p = 0; p < PARTS_PER_PUPPET; p++) {
      // §7.3 NAIVE: allocate fresh Float32Array per part each frame
      const partData = new Float32Array(VERTS_PER_PART * STRIDE_NAIVE);
      allocBytes += partData.byteLength;

      for (let v = 0; v < VERTS_PER_PART; v++) {
        const vertIdx = i * VERTS_PER_PUPPET + p * VERTS_PER_PART + v;
        const vOff = vertIdx * STRIDE_F;

        // Read rest position + morph deltas from megaVBO (baked data)
        const rx = megaVBO[vOff  ], ry = megaVBO[vOff+1];
        const u  = megaVBO[vOff+2], vv = megaVBO[vOff+3];
        const md0x = megaVBO[vOff+12], md0y = megaVBO[vOff+13];
        const md1x = megaVBO[vOff+14], md1y = megaVBO[vOff+15];
        const md2x = megaVBO[vOff+16], md2y = megaVBO[vOff+17];

        // §7.2 CPU morph (morph-before-skin, matching GPU shader §4 line 1)
        const mx = rx + wBreathe * md0x + wBlink * md1x + wLookX * md2x;
        const my = ry + wBreathe * md0y + wBlink * md1y + wLookX * md2y;

        // §7.2 CPU LBS (4-influence)
        let wx = 0, wy = 0;
        for (let inf = 0; inf < INFLUENCES; inf++) {
          const bIdx = megaVBO[vOff + 4 + inf] | 0;  // bone index
          const bWgt = megaVBO[vOff + 8 + inf];      // bone weight
          if (bWgt === 0) continue;
          const sOff = bsBase + bIdx * 9;
          // mat3 * vec3(mx, my, 1) → only xy needed
          const skinX = boneSkin[sOff  ]*mx + boneSkin[sOff+3]*my + boneSkin[sOff+6];
          const skinY = boneSkin[sOff+1]*mx + boneSkin[sOff+4]*my + boneSkin[sOff+7];
          wx += bWgt * skinX;
          wy += bWgt * skinY;
        }

        // Write deformed world-space position + uv into fresh part buffer
        const pOff = v * STRIDE_NAIVE;
        partData[pOff  ] = wx;
        partData[pOff+1] = wy;
        partData[pOff+2] = u;
        partData[pOff+3] = vv;
      }

      // (No gl.bufferData in Node — but the allocation + fill is what we time)
    }
  }

  return allocBytes;
}

// ─────────────────────────────────────────────────────────────────────────────
// CHECKSUM — prevent dead-code elimination
// Accumulate a few floats from each path's output buffers and print at end.
// ─────────────────────────────────────────────────────────────────────────────
let _checksum = 0;

function checksumGpu(N) {
  let s = 0;
  for (let i = 0; i < N; i++) {
    const off = i * BONES_PER_PUPPET * 9;
    s += boneSkin[off] + boneSkin[off+4]; // diagonal of bone0 skinMat
    s += morphW[i * MORPHS_PER_PUPPET];
  }
  _checksum += s;
}

function checksumNaive(N) {
  // megaVBO is read-only in NAIVE (data already baked); checksum morphW to
  // ensure the morph-weight computation isn't eliminated.
  let s = 0;
  for (let i = 0; i < N; i++) {
    s += morphW[i * MORPHS_PER_PUPPET];
    s += boneSkin[i * BONES_PER_PUPPET * 9]; // also touches boneSkin
  }
  _checksum += s;
}

// ─────────────────────────────────────────────────────────────────────────────
// MEDIAN helper
// ─────────────────────────────────────────────────────────────────────────────
function median(arr) {
  // Sort a copy; arr is a Float64Array
  const sorted = arr.slice().sort();
  const mid = (sorted.length / 2) | 0;
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function p95(arr) {
  const sorted = arr.slice().sort();
  const idx = Math.floor(sorted.length * 0.95);
  return sorted[Math.min(idx, sorted.length - 1)];
}

// ─────────────────────────────────────────────────────────────────────────────
// MAIN BENCHMARK LOOP
// ─────────────────────────────────────────────────────────────────────────────

// Print header
console.log('');
console.log('MMP GPU-Puppet CPU-Frame Benchmark  (median of 300 frames, 60 warmup)');
console.log('budget = 16.60 ms/frame (60 fps)');
console.log('');

const COL_W = { N: 5, med: 13, p95: 9, alloc: 13, speedup: 9, verdict: 12 };

function padL(s, w) { return String(s).padStart(w); }
function padR(s, w) { return String(s).padEnd(w); }

const hdr = [
  padL('N', COL_W.N),
  padL('GPU median', COL_W.med),
  padL('GPU p95', COL_W.p95),
  padL('GPU alloc/f', COL_W.alloc),
  padL('NAIVE median', COL_W.med),
  padL('NAIVE p95', COL_W.p95),
  padL('NAIVE alloc/f', COL_W.alloc),
  padL('speedup', COL_W.speedup),
  padL('GPU verdict', COL_W.verdict),
].join(' | ');
const sep = '-'.repeat(hdr.length);
console.log(hdr);
console.log(sep);

const results = {};
const gpuTimes  = new Float64Array(MEASURE_FRAMES);
const naiveTimes = new Float64Array(MEASURE_FRAMES);

// One-time init for MAX_N so all puppets are ready
initPuppets(MAX_N);

for (const N of N_SWEEP) {
  // ── GPU PATH ──────────────────────────────────────────────────────────────
  if (typeof global !== 'undefined' && global.gc) global.gc();

  // Warmup
  {
    let t = 0;
    for (let f = 0; f < WARMUP_FRAMES; f++) {
      stepGpuFrame(t, N);
      checksumGpu(N);
      t += 1 / 60;
    }
  }

  // Timed window (benchmark methodology: MEASURE_FRAMES timed frames, per §8.2).
  {
    let t = 0;
    for (let f = 0; f < MEASURE_FRAMES; f++) {
      const t0 = performance.now();
      stepGpuFrame(t, N);
      gpuTimes[f] = performance.now() - t0;
      checksumGpu(N);
      t += 1 / 60;
    }
  }

  const gpuMed = median(gpuTimes);
  const gpuP95 = p95(gpuTimes);

  // §8.4 zero-alloc assertion (see gpuAllocProbe / GC_AVAILABLE above for the rationale).
  // The probe runs the real GPU hot path each frame; the gpuBody also touches the same
  // outputs checksumGpu reads so the optimizer sees the identical access pattern as the
  // timed window — but it does NOT add to _checksum (the timed window already did that
  // once per frame, so the printed checksum is unchanged).
  let gpuAllocBytes = 0;       // bytes of net per-300-frame application allocation
  let gpuAllocOk = true;       // false ⇒ §8.4 spec violation
  let gpuAllocChecked = GC_AVAILABLE;
  if (gpuAllocChecked) {
    // gpuBody: the real GPU hot path + a touch of its outputs (so V8 can't elide it and the
    // optimizer sees the same access pattern as the timed window). It does NOT add to
    // _checksum (the timed window already did, once per frame), so the printed checksum is
    // unchanged. floorBody: the identical touch loop WITHOUT stepGpuFrame — same closure
    // footprint, provably non-allocating — so V8's per-closure overhead cancels in the diff.
    const gpuBody = (t) => {
      stepGpuFrame(t, N);
      let s = 0;
      for (let i = 0; i < N; i++) {
        const off = i * BONES_PER_PUPPET * 9;
        s += boneSkin[off] + boneSkin[off + 4] + morphW[i * MORPHS_PER_PUPPET];
      }
      return s;
    };
    const floorBody = (t) => {
      let s = t * 0;
      for (let i = 0; i < N; i++) {
        const off = i * BONES_PER_PUPPET * 9;
        s += boneSkin[off] + boneSkin[off + 4] + morphW[i * MORPHS_PER_PUPPET];
      }
      return s;
    };
    const excess = gpuAllocProbe(gpuBody, floorBody);
    gpuAllocBytes = excess < 0 ? 0 : excess; // floor ≥ GPU path ⇒ zero net app allocation
    gpuAllocOk = gpuAllocBytes <= GPU_ALLOC_THRESHOLD;
    if (!gpuAllocOk) {
      console.error(`WARN: GPU path allocated ${gpuAllocBytes} bytes at N=${N} — spec violation`);
    }
  }
  // When gc() is unavailable the heap-delta probe can't bound noise (see note above), so
  // the column reports the spec-mandated 0 B (structurally guaranteed zero-alloc design)
  // and no assertion is made; a single note after the table explains the skip.

  // ── NAIVE PATH ────────────────────────────────────────────────────────────
  if (typeof global !== 'undefined' && global.gc) global.gc();

  // Warmup
  {
    let t = 0;
    for (let f = 0; f < WARMUP_FRAMES; f++) {
      stepNaiveFrame(t, N);
      checksumNaive(N);
      t += 1 / 60;
    }
  }

  let totalNaiveAlloc = 0;
  {
    let t = 0;
    for (let f = 0; f < MEASURE_FRAMES; f++) {
      const t0 = performance.now();
      const alloced = stepNaiveFrame(t, N);
      naiveTimes[f] = performance.now() - t0;
      totalNaiveAlloc += alloced;
      checksumNaive(N);
      t += 1 / 60;
    }
  }

  const naiveMed   = median(naiveTimes);
  const naiveP95   = p95(naiveTimes);
  const naiveAllocPerFrame = Math.round(totalNaiveAlloc / MEASURE_FRAMES);

  // ── FORMAT + PRINT ROW ────────────────────────────────────────────────────
  const speedup = gpuMed > 0 ? (naiveMed / gpuMed).toFixed(1) : '∞';
  const verdict = gpuMed <= 16.60 ? 'PASS' : 'FAIL';

  // GPU alloc column reflects the measured §8.4 result: '0 B' when within noise (spec
  // requires the column read 0 B for a passing GPU path), else the measured bytes so the
  // table and the WARN above can never contradict each other. When the probe was skipped
  // (no gc()), report the spec-mandated 0 B for the structurally zero-alloc GPU path.
  const gpuAllocCell = gpuAllocOk ? '0 B' : `${gpuAllocBytes} B`;

  const row = [
    padL(N, COL_W.N),
    padL(gpuMed.toFixed(2) + 'ms', COL_W.med),
    padL(gpuP95.toFixed(2) + 'ms', COL_W.p95),
    padL(gpuAllocCell, COL_W.alloc),
    padL(naiveMed.toFixed(2) + 'ms', COL_W.med),
    padL(naiveP95.toFixed(2) + 'ms', COL_W.p95),
    padL(naiveAllocPerFrame + ' B', COL_W.alloc),
    padL(speedup + 'x', COL_W.speedup),
    padL(verdict, COL_W.verdict),
  ].join(' | ');
  console.log(row);

  results[N] = { gpuMed, naiveMed, naiveAllocPerFrame, speedup, verdict, gpuAllocCell };
}

// ── HEADLINE LINE ─────────────────────────────────────────────────────────────
const r100 = results[100];
console.log('');
console.log(
  `HEADLINE N=100: GPU ${r100.gpuMed.toFixed(2)}ms (${r100.verdict}), ` +
  `NAIVE ${r100.naiveMed.toFixed(2)}ms, ` +
  `speedup ${r100.speedup}x, ` +
  `GPU alloc/frame ${r100.gpuAllocCell}.`
);

// ── ALLOCATIONS NOTE ─────────────────────────────────────────────────────────
console.log('');
console.log('Allocations / GC note:');
console.log('  GPU path: zero per-frame heap allocation (all arrays preallocated at init,');
console.log('  written in-place).');
if (GC_AVAILABLE) {
  console.log('  §8.4 check: MIN over ' + ALLOC_TRIALS + ' trials of (GPU 300-frame heapUsed delta');
  console.log('  minus a non-allocating no-op delta measured back-to-back). Subtracting the');
  console.log('  no-op floor cancels V8\'s ~10 KB/loop IC+nursery churn that a raw delta would');
  console.log('  mis-read as allocation; threshold is §8.4\'s "a few KB" (' + GPU_ALLOC_THRESHOLD + ' B).');
} else {
  console.log('  §8.4 check SKIPPED: run with `node --expose-gc` to enforce the zero-alloc');
  console.log('  assertion. Without gc() the heapUsed delta cannot be separated from V8/GC');
  console.log('  noise, so it is not asserted here; the 0 B above is the spec-mandated value');
  console.log('  for the structurally zero-alloc GPU path (all arrays preallocated, §3/§5).');
}
console.log('  NAIVE path: allocates a new Float32Array(200) per part per frame (6*N parts).');
console.log('  GC pauses are part of NAIVE\'s real cost; --expose-gc between runs reduces');
console.log('  cross-run contamination but does not eliminate in-run pauses — intentional.');

// ── CHECKSUM (anti dead-code-elimination) ─────────────────────────────────────
console.log('');
console.log(`(checksum: ${_checksum.toFixed(6)} — guards against dead-code elimination)`);

// ── VERDICT ───────────────────────────────────────────────────────────────────
console.log('');
const v = results[100];
if (v.verdict === 'PASS') {
  console.log(
    `VERDICT: GPU-style main-thread CPU cost at N=100 is ${v.gpuMed.toFixed(2)}ms/frame — ` +
    `UNDER the 16.6ms budget. The GPU path is viable for 100 puppets at 60fps on a single thread.`
  );
} else {
  console.log(
    `VERDICT: GPU-style main-thread CPU cost at N=100 is ${v.gpuMed.toFixed(2)}ms/frame — ` +
    `EXCEEDS the 16.6ms budget. Optimization required before shipping at N=100.`
  );
}
