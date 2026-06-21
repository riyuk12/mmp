// Deterministic unit test for the 4.0 scene graph (ObjectHierarchy) — validates
// the two HIGH review fixes at the math level, with no browser/RAF flakiness:
//   • group TRANSLATION actually moves children (the _localMat regression)
//   • nesting / bone-attach / anchor-as-pivot compose correctly
//   • backward-compat guarantees (ungrouped region == identity == today)
// Run: node spike/test-objecthierarchy.mjs
import { ObjectHierarchy } from '../src/core/ObjectHierarchy.js';
import { Mat3 } from '../src/math/Mat3.js';

let pass = 0, fail = 0;
const approx = (a, b, eps = 1e-4) => Math.abs(a - b) <= eps;
function check(name, got, want) {
  const ok = approx(got.x, want.x) && approx(got.y, want.y);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  got(${got.x.toFixed(3)},${got.y.toFixed(3)}) want(${want.x},${want.y})`);
  ok ? pass++ : fail++;
}
function checkEq(name, got, want) {
  const ok = approx(got, want);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  got=${got} want=${want}`);
  ok ? pass++ : fail++;
}
const grp = (id, x, y, extra = {}) => ({
  id, parentGroupId: null, parentBoneId: null,
  anchorOffsetX: 0, anchorOffsetY: 0, opacity: 1, isVisible: true,
  localTransform: { x, y, rotation: 0, scaleX: 1, scaleY: 1 },
  ...extra,
});
// world point of a region = worldMatrixForRegion(region) applied to a local point
function worldPt(oh, region, px, py) {
  const m = oh.worldMatrixForRegion(region);
  return m ? Mat3.transformPoint(m, px, py) : { x: px, y: py };
}

// ── 1. Pure-translate group moves its child (THE HIGH #2 regression) ──────────
{
  const g1 = grp('g1', 100, 0);
  const oh = new ObjectHierarchy();
  oh.rebuild([g1]); oh.updateAll(null);
  check('1a translate(100,0) · point(0,0)', worldPt(oh, { parentGroupId: 'g1' }, 0, 0), { x: 100, y: 0 });
  check('1b translate(100,0) · point(10,5)', worldPt(oh, { parentGroupId: 'g1' }, 10, 5), { x: 110, y: 5 });
}

// ── 2. Nested groups compose (100,0) ∘ (0,50) = (100,50) ─────────────────────
{
  const g1 = grp('g1', 100, 0);
  const g2 = grp('g2', 0, 50, { parentGroupId: 'g1' });
  const oh = new ObjectHierarchy();
  oh.rebuild([g1, g2]); oh.updateAll(null);
  check('2  nested translate', worldPt(oh, { parentGroupId: 'g2' }, 0, 0), { x: 100, y: 50 });
}

// ── 3. Rotation about zero anchor: T(100,0)·R90 applied to (10,0) = (100,10) ──
{
  const g3 = grp('g3', 100, 0, { localTransform: { x: 100, y: 0, rotation: Math.PI / 2, scaleX: 1, scaleY: 1 } });
  const oh = new ObjectHierarchy();
  oh.rebuild([g3]); oh.updateAll(null);
  check('3  translate+rot90 (review case)', worldPt(oh, { parentGroupId: 'g3' }, 10, 0), { x: 100, y: 10 });
}

// ── 4. Anchor IS the pivot: a point AT the anchor is unmoved by rotation ─────
{
  const g4 = grp('g4', 0, 0, {
    anchorOffsetX: 10, anchorOffsetY: 0,
    localTransform: { x: 0, y: 0, rotation: Math.PI / 2, scaleX: 1, scaleY: 1 },
  });
  const oh = new ObjectHierarchy();
  oh.rebuild([g4]); oh.updateAll(null);
  check('4  point at anchor is rotation-invariant', worldPt(oh, { parentGroupId: 'g4' }, 10, 0), { x: 10, y: 0 });
}

// ── 5. Group attached to a bone folds in bone.worldMatrix ────────────────────
{
  const g5 = grp('g5', 100, 0, { parentBoneId: 'b1' });
  const fakeBoneHierarchy = { getBone: id => id === 'b1' ? { worldMatrix: Mat3.translate(5, 5) } : null };
  const oh = new ObjectHierarchy();
  oh.rebuild([g5]); oh.updateAll(fakeBoneHierarchy);
  check('5  bone-attached group (bone T(5,5) · local T(100,0))', worldPt(oh, { parentGroupId: 'g5' }, 0, 0), { x: 105, y: 5 });
}

// ── 6. Opacity multiplies down the chain ─────────────────────────────────────
{
  const g1 = grp('g1', 0, 0, { opacity: 0.5 });
  const g2 = grp('g2', 0, 0, { parentGroupId: 'g1', opacity: 0.5 });
  const oh = new ObjectHierarchy();
  oh.rebuild([g1, g2]); oh.updateAll(null);
  checkEq('6  opacity 0.5 × 0.5', oh.opacityForRegion({ parentGroupId: 'g2' }), 0.25);
}

// ── 7. Ancestor hidden → region hidden ───────────────────────────────────────
{
  const g1 = grp('g1', 0, 0, { isVisible: false });
  const g2 = grp('g2', 0, 0, { parentGroupId: 'g1' });
  const oh = new ObjectHierarchy();
  oh.rebuild([g1, g2]); oh.updateAll(null);
  checkEq('7  hidden ancestor hides region', oh.isRegionVisible({ parentGroupId: 'g2' }) ? 1 : 0, 0);
}

// ── 8. Backward-compat: ungrouped region == identity == today's behavior ─────
{
  const oh = new ObjectHierarchy();
  oh.rebuild([]); oh.updateAll(null);
  const ungrouped = { parentGroupId: null };
  checkEq('8a ungrouped worldMatrixForRegion is null', oh.worldMatrixForRegion(ungrouped) === null ? 1 : 0, 1);
  checkEq('8b ungrouped opacity is 1', oh.opacityForRegion(ungrouped), 1);
  checkEq('8c ungrouped is visible', oh.isRegionVisible(ungrouped) ? 1 : 0, 1);
}

// ── 9. Cycle guard for reparent ──────────────────────────────────────────────
{
  const g1 = grp('g1', 0, 0);
  const g2 = grp('g2', 0, 0, { parentGroupId: 'g1' });
  const oh = new ObjectHierarchy();
  oh.rebuild([g1, g2]);
  checkEq('9a reparent g1 under its descendant g2 would cycle', oh.wouldCycle('g1', 'g2') ? 1 : 0, 1);
  checkEq('9b reparent g2 under unrelated is fine', oh.wouldCycle('g2', 'gX') ? 1 : 0, 0);
}

console.log(`\n${fail === 0 ? '✅ ALL PASS' : '❌ FAILURES'} — ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
