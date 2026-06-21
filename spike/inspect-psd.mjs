import { readPsd } from 'ag-psd';
import { readFileSync } from 'fs';
const buf = readFileSync('public/mark.psd');
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const psd = readPsd(ab, { skipLayerImageData: true, skipCompositeImageData: true, skipThumbnail: true });
console.log('DOC', psd.width + 'x' + psd.height, '| top-level children:', psd.children?.length);
let leaf = 0;
function walk(layers, d = 0) {
  for (const l of layers || []) {
    const w = (l.right ?? 0) - (l.left ?? 0), h = (l.bottom ?? 0) - (l.top ?? 0);
    const tag = l.children ? '{group}' : `${w}x${h} @(${l.left},${l.top})`;
    if (!l.children) leaf++;
    console.log('  '.repeat(d) + `${l.hidden ? '·hidden· ' : ''}${JSON.stringify(l.name)}  ${tag}  op=${l.opacity ?? 255}`);
    if (l.children) walk(l.children, d + 1);
  }
}
walk(psd.children);
console.log('TOTAL leaf image layers:', leaf);
