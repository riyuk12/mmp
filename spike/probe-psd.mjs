import { readPsd, initializeCanvas } from 'ag-psd';
import { readFileSync } from 'fs';
const fakeCtx = { createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4),width:w,height:h}), getImageData:(x,y,w,h)=>({data:new Uint8ClampedArray(w*h*4),width:w,height:h}), putImageData(){},drawImage(){},fillRect(){},clearRect(){},save(){},restore(){},scale(){},translate(){},setTransform(){} };
const fakeCanvas=(w,h)=>({width:w,height:h,getContext:()=>fakeCtx});
initializeCanvas(fakeCanvas,(img)=>fakeCanvas(img.width,img.height));
const buf=readFileSync('public/mark.psd');
const psd=readPsd(buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength),{useImageData:true,skipCompositeImageData:true,skipThumbnail:true});
function first(layers){ for(const l of layers||[]){ if(l.children){const r=first(l.children); if(r)return r;} else if(!l.hidden) return l; } }
const l=first(psd.children);
console.log('layer name', l.name, 'bounds', l.left,l.top,l.right,l.bottom);
console.log('keys:', Object.keys(l));
console.log('canvas?', !!l.canvas, 'imageData?', !!l.imageData);
if(l.imageData) console.log('imageData keys:', Object.keys(l.imageData), 'data type:', l.imageData.data?.constructor?.name, 'len:', l.imageData.data?.length, 'wh:', l.imageData.width, l.imageData.height);
if(l.canvas) console.log('canvas wh:', l.canvas.width, l.canvas.height);
