// Deterministic test for shape/mesh-vertex (morph) animation — proves the two
// composition cases at the math level (AnimationState/AnimateMode can't be
// imported in Node: ProjectState → MeshBuffer pulls in WebGL). The formulas here
// are copied verbatim from the real code, with a comment pointing at the source:
//   • UNSKINNED morph flows through compositeTransform (ComposeRenderer.applyTransform)
//   • SKINNED morph re-skins the MORPHED local rest (AnimateMode._applyLBS fix) — the
//     spec §11 "morph the rest, then skin it" precedence the build had to resolve.
// Run: node spike/test-shape-morph.mjs
import { Mat3 } from '../src/math/Mat3.js';

let pass = 0, fail = 0;
const approx = (a, b, eps = 1e-4) => Math.abs(a - b) <= eps;
function check(name, got, want) {
  const ok = approx(got.x, want.x) && approx(got.y, want.y);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  got(${got.x.toFixed(3)},${got.y.toFixed(3)}) want(${want.x},${want.y})`);
  ok ? pass++ : fail++;
}
function checkNe(name, got, notWant) {
  const differs = !(approx(got.x, notWant.x) && approx(got.y, notWant.y));
  console.log(`${differs ? 'PASS' : 'FAIL'}  ${name}  got(${got.x.toFixed(3)},${got.y.toFixed(3)}) must differ from (${notWant.x},${notWant.y})`);
  differs ? pass++ : fail++;
}

// ── verbatim from ComposeRenderer.applyTransform (src/ui/ComposeRenderer.js:57) ──
function applyTransform(t, lp) {
  const pivotX = t.x + (t.anchorOffsetX ?? 0);
  const pivotY = t.y + (t.anchorOffsetY ?? 0);
  const lx = (lp.x - pivotX) * t.scaleX;
  const ly = (lp.y - pivotY) * t.scaleY;
  const cos = Math.cos(t.rotation), sin = Math.sin(t.rotation);
  return {
    x: cos * lx - sin * ly + pivotX + (t.dx ?? 0),
    y: sin * lx + cos * ly + pivotY + (t.dy ?? 0),
  };
}
// ── verbatim skin of one vertex from AnimateMode._applyLBS (src/modes/AnimateMode.js) ──
function skinVertex(restPos, influences, getBone) {
  let sx = 0, sy = 0, totalW = 0;
  for (const { boneId, weight } of influences) {
    const bone = getBone(boneId);
    const skinMat = Mat3.multiply(bone.worldMatrix, bone.inverseRestMatrix);
    const tp = Mat3.transformPoint(skinMat, restPos.x, restPos.y);
    sx += tp.x * weight; sy += tp.y * weight; totalW += weight;
  }
  const rem = Math.max(0, 1 - totalW);
  return { x: sx + restPos.x * rem, y: sy + restPos.y * rem };
}

// ── 1. UNSKINNED morph: write local CVP, renderer applies compositeTransform ──
{
  const t = { x: 0, y: 0, dx: 5, dy: 0, rotation: 0, scaleX: 2, scaleY: 1, anchorOffsetX: 0, anchorOffsetY: 0 };
  const restLocal = { x: 10, y: 0 };
  check('1a rest vertex world', applyTransform(t, restLocal), { x: 25, y: 0 });
  // _applyObjectTracks wrote cvp[idx].y = 3 (morph). Renderer transforms morphed local:
  const morphedLocal = { x: 10, y: 3 };
  check('1b morphed vertex world (dy=3, scaleY=1)', applyTransform(t, morphedLocal), { x: 25, y: 3 });
}

// ── 2. SKINNED morph: the precedence fix (re-skin the morphed local rest) ─────
{
  // Bone rest = identity (origin, no rotation); posed world = rotate 90° about origin.
  const bone = { worldMatrix: Mat3.rotate(Math.PI / 2), inverseRestMatrix: Mat3.identity() };
  const getBone = () => bone;
  const influences = [{ boneId: 'b1', weight: 1 }];
  const restCT = { x: 0, y: 0, dx: 0, dy: 0, rotation: 0, scaleX: 1, scaleY: 1, anchorOffsetX: 0, anchorOffsetY: 0 };
  const restLocal = { x: 10, y: 0 };
  const lbsRestWorld = applyTransform(restCT, restLocal); // captured once at activate = (10,0)

  // Baseline (no morph): restPos = static world rest → skinned.
  const baseline = skinVertex(lbsRestWorld, influences, getBone);
  check('2a baseline skinned (R90 · (10,0))', baseline, { x: 0, y: 10 });

  // OLD broken behavior: morph ignored (restPos stays static) → morph has NO effect.
  const morphedLocal = { x: 10, y: 4 };           // _applyObjectTracks moved local y +4
  const oldBroken = skinVertex(lbsRestWorld, influences, getBone);
  check('2b OLD path ignores morph (= baseline)', oldBroken, { x: 0, y: 10 });

  // NEW fixed behavior: restPos = applyTransform(restCT, morphedLocal) → skin THAT.
  const restPosMorphed = applyTransform(restCT, morphedLocal);     // = (10,4)
  const fixed = skinVertex(restPosMorphed, influences, getBone);   // = R90 · (10,4) = (-4,10)
  check('2c FIXED skinned carries morph (R90 · (10,4))', fixed, { x: -4, y: 10 });
  checkNe('2d FIXED differs from broken (morph is visible)', fixed, oldBroken);

  // Bind-pose sanity: bone at rest (skinMat = I) → morphed vertex shows morph directly.
  const boneRest = { worldMatrix: Mat3.identity(), inverseRestMatrix: Mat3.identity() };
  const atRest = skinVertex(applyTransform(restCT, morphedLocal), influences, () => boneRest);
  check('2e bind-pose: morph shows directly', atRest, { x: 10, y: 4 });
}

// ── 3. Backward-compat: an un-morphed skinned region is byte-identical to before
{
  const bone = { worldMatrix: Mat3.rotate(Math.PI / 2), inverseRestMatrix: Mat3.identity() };
  const influences = [{ boneId: 'b1', weight: 1 }];
  const lbsRestWorld = { x: 7, y: 0 };
  // isMorphed=false → restPos = lbsRestWorld (unchanged code path)
  check('3  un-morphed skinned unchanged (R90 · (7,0))',
    skinVertex(lbsRestWorld, influences, () => bone), { x: 0, y: 7 });
}

console.log(`\n${fail === 0 ? '✅ ALL PASS' : '❌ FAILURES'} — ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
