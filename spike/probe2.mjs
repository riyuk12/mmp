import { readPsd, initializeCanvas } from 'ag-psd';
import { createCanvas } from '@napi-rs/canvas';
import { readFileSync } from 'fs';
initializeCanvas(createCanvas);
const buf=readFileSync('public/mark.psd');
const psd=readPsd(buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength),{skipCompositeImageData:true,skipThumbnail:true});
function first(ls){for(const l of ls||[]){if(l.children){const r=first(l.children);if(r)return r;}else if(!l.hidden)return l;}}
const l=first(psd.children);
console.log('layer',l.name,'canvas?',!!l.canvas, l.canvas&&(l.canvas.width+'x'+l.canvas.height));
if(l.canvas){ const d=l.canvas.getContext('2d').getImageData(0,0,Math.min(4,l.canvas.width),1).data; console.log('first px RGBA:', Array.from(d)); }
