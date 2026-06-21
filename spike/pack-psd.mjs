import { readPsd, initializeCanvas } from 'ag-psd';
import { createCanvas } from '@napi-rs/canvas';
import { readFileSync, writeFileSync } from 'fs';
initializeCanvas(createCanvas);
const buf = readFileSync('public/mark.psd');
const psd = readPsd(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), { skipCompositeImageData: true, skipThumbnail: true });

const parts = []; let order = 0;
(function walk(ls, names) {
  for (const l of ls || []) {
    if (l.children) walk(l.children, [...names, l.name]);
    else { if (l.hidden || !l.canvas) continue; const w = l.canvas.width, h = l.canvas.height; if (w <= 0 || h <= 0) continue;
      parts.push({ name: l.name, path: [...names, l.name].join('/'), left: l.left, top: l.top, w, h, drawOrder: order++, canvas: l.canvas }); }
  }
})(psd.children, []);

const ATLAS_W = 2048, pad = 2;
const sorted = [...parts].sort((a, b) => b.h - a.h);
let x = pad, y = pad, rowH = 0, usedH = 0;
for (const p of sorted) { if (x + p.w + pad > ATLAS_W) { x = pad; y += rowH + pad; rowH = 0; } p.ax = x; p.ay = y; x += p.w + pad; rowH = Math.max(rowH, p.h); usedH = Math.max(usedH, y + p.h + pad); }
const ATLAS_H = 1 << Math.ceil(Math.log2(usedH));
const atlas = createCanvas(ATLAS_W, ATLAS_H), actx = atlas.getContext('2d');
for (const p of sorted) actx.drawImage(p.canvas, p.ax, p.ay);
writeFileSync('public/mark-atlas.png', atlas.toBuffer('image/png'));
writeFileSync('public/mark-manifest.json', JSON.stringify({ atlasW: ATLAS_W, atlasH: ATLAS_H, docW: psd.width, docH: psd.height,
  parts: parts.map(p => ({ name: p.name, path: p.path, scene: { x: p.left, y: p.top, w: p.w, h: p.h }, atlas: { x: p.ax, y: p.ay, w: p.w, h: p.h }, drawOrder: p.drawOrder })) }));
console.log('atlas', ATLAS_W + 'x' + ATLAS_H, '| parts', parts.length, '| usedH', usedH);
