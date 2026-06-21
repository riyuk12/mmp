// Deterministic test for PartSegment: a character (rect mask) with 3 colour bands
// — hair (blue, top), face (skin, middle), body (dark, bottom) — must split into
// ≥3 separate parts whose colours + positions match. Proves parts are independent
// meshes (the fix for "hair animation deforms the face").
// Run: node spike/test-partsegment.mjs
import { PartSegment } from '../src/core/PartSegment.js';

const W = 120, H = 140;
const data = new Uint8ClampedArray(W * H * 4);
const set = (x, y, r, g, b) => { const i = (y * W + x) * 4; data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255; };
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) set(x, y, 250, 250, 250);     // white bg
const HAIR = [40, 60, 200], SKIN = [240, 200, 180], BODY = [60, 60, 64];
for (let y = 20; y < 120; y++) for (let x = 20; x < 100; x++) {
  const c = y < 55 ? HAIR : y < 80 ? SKIN : BODY;
  set(x, y, c[0], c[1], c[2]);
}
const mask = new Uint8Array(W * H);
for (let y = 20; y < 120; y++) for (let x = 20; x < 100; x++) mask[y * W + x] = 1;

const img = { data, width: W, height: H };
const parts = PartSegment.segment(img, mask, { K: 4, minPartFrac: 0.05, closeIters: 1, simplifyEps: 1.5 });

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`); cond ? pass++ : fail++; };
const near = (c, t, tol = 40) => Math.hypot(c[0] - t[0], c[1] - t[1], c[2] - t[2]) <= tol;

console.log(`Found ${parts.length} parts:`);
for (const p of parts) console.log(`  color(${p.color}) bbox y${p.bbox.minY}-${p.bbox.maxY} area ${p.area} verts ${p.polygon.length}`);

check('at least 3 parts (hair/face/body)', parts.length >= 3, `got ${parts.length}`);
const hair = parts.find(p => near(p.color, HAIR));
const skin = parts.find(p => near(p.color, SKIN));
const body = parts.find(p => near(p.color, BODY));
check('hair part found (blue)', !!hair, hair ? `y${hair.bbox.minY}-${hair.bbox.maxY}` : '');
check('face part found (skin)', !!skin, skin ? `y${skin.bbox.minY}-${skin.bbox.maxY}` : '');
check('body part found (dark)', !!body, body ? `y${body.bbox.minY}-${body.bbox.maxY}` : '');
if (hair && skin && body) {
  check('hair is above face is above body', hair.bbox.minY < skin.bbox.minY && skin.bbox.minY < body.bbox.minY);
  check('hair & face are SEPARATE meshes (independent)', hair !== skin && !near(hair.color, SKIN, 30));
}

console.log(`\n${fail === 0 ? '✅ ALL PASS' : '❌ FAILURES'} — ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
