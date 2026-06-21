// Deterministic test for AutoCut against a synthetic 200×200 atlas:
//   • a filled DISK   → should trace as a many-vertex silhouette (NOT a 4-pt box)
//   • a filled SQUARE → a few-vertex box (correct — it really is a box)
//   • a thin TEXT bar → filtered out by minHeight
//   • a dark PANEL containing a small red square → the panel is detected as a 2nd
//     background and the red square is cut out (mirrors the dark-box character).
// Run: node spike/test-autocut.mjs
import { AutoCut } from '../src/core/AutoCut.js';

const W = 200, H = 200;
const data = new Uint8ClampedArray(W * H * 4);
const set = (x, y, r, g, b) => {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 4; data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
};
// white background
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) set(x, y, 250, 250, 250);
// DISK: center (50,50) r=28, dark teal
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++)
  if ((x - 50) ** 2 + (y - 50) ** 2 <= 28 * 28) set(x, y, 30, 90, 90);
// SQUARE: (120..170, 30..80), brown
for (let y = 30; y <= 80; y++) for (let x = 120; x <= 170; x++) set(x, y, 120, 80, 40);
// TEXT bar: thin, (20..150, 185..191) — should be filtered (h=7)
for (let y = 185; y <= 191; y++) for (let x = 20; x <= 150; x++) set(x, y, 40, 40, 40);
// PANEL: dark gray (40..130, 110..180), with inner RED square (70..100, 130..160)
for (let y = 110; y <= 180; y++) for (let x = 40; x <= 130; x++) set(x, y, 60, 60, 64);
for (let y = 130; y <= 160; y++) for (let x = 70; x <= 100; x++) set(x, y, 200, 40, 40);

const img = { data, width: W, height: H };
const cuts = AutoCut.cut(img, { threshold: 38, dilateIters: 1, minHeight: 18, minAreaFrac: 0.003, simplifyEps: 1.5 });

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`); cond ? pass++ : fail++; };

console.log(`Found ${cuts.length} cutouts:`);
for (const c of cuts) console.log(`  bbox(${c.bbox.minX},${c.bbox.minY})–(${c.bbox.maxX},${c.bbox.maxY})  ${c.polygon.length} verts  area ${c.area}`);

// Expect exactly 3 character cutouts: disk, square, red-inner-square. (text filtered, panel = bg)
check('3 cutouts (disk, square, red-inner) — text filtered, panel is bg', cuts.length === 3, `got ${cuts.length}`);

const byPos = (minX, minY) => cuts.find(c => Math.abs(c.bbox.minX - minX) < 8 && Math.abs(c.bbox.minY - minY) < 8);
const disk = byPos(22, 22);   // r28 around (50,50) → bbox ~ (22,22)
const square = byPos(120, 30);
const red = byPos(70, 130);

check('disk found', !!disk, disk ? `bbox h=${disk.bbox.h}` : '');
check('disk is a SILHOUETTE not a box (>8 verts)', !!disk && disk.polygon.length > 8, disk ? `${disk.polygon.length} verts` : '');
check('square found', !!square);
check('square is boxy (<= 8 verts)', !!square && square.polygon.length <= 8, square ? `${square.polygon.length} verts` : '');
check('red inner square cut out of the dark panel (container handled)', !!red, red ? `bbox h=${red.bbox.h}` : '');
check('no giant panel-sized blob returned as a char', !cuts.some(c => c.bbox.w > 80 && c.bbox.h > 80));

console.log(`\n${fail === 0 ? '✅ ALL PASS' : '❌ FAILURES'} — ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
