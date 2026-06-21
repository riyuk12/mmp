// "Load Example" — assembles + rigs + idle-animates a real layered Live2D character
// (Live2D's free "Mark-kun" sample), so a first-time user immediately has a finished,
// breathing character to explore instead of a blank canvas. The atlas + layout were
// pre-extracted from the PSD (spike/pack-psd.mjs) into public/mark-atlas.png +
// public/mark-manifest.json.
//
// Reuses the same primitives a user would: regions (pos = scene layout, uv = packed
// atlas), bones, skin weights, and an animation — nothing here is special-cased in the
// engine, so the example doubles as a worked reference for the whole pipeline.
import { ProjectState } from '../state/ProjectState.js';
import { SelectionState } from '../state/SelectionState.js';
import { uploadAtlas } from '../gl/TextureManager.js';
import { createRegion, createVertex, createBone, createAnimation } from './schema.js';
import { SkinHelper } from '../core/Skin.js';
import { AnimHelper } from '../core/Animation.js';
import { EventBus } from '../utils/EventBus.js';

/**
 * Build the example character into ProjectState (replacing the current project).
 * Returns { bbox:[minX,minY,maxX,maxY] } so the caller can frame the view.
 */
export async function loadExampleCharacter() {
  const [atlasBlob, manifest] = await Promise.all([
    fetch('/mark-atlas.png').then(r => { if (!r.ok) throw new Error('example atlas missing'); return r.blob(); }),
    fetch('/mark-manifest.json').then(r => { if (!r.ok) throw new Error('example manifest missing'); return r.json(); }),
  ]);
  const bmp = await createImageBitmap(atlasBlob);

  // ── reset project ──
  const P = ProjectState.project;
  P.regions.length = 0; P.bones.length = 0; P.animations.length = 0;
  if (P.groups) P.groups.length = 0;
  if (P.skin) P.skin.regionBindings = {};
  uploadAtlas(bmp);
  ProjectState.setAtlas(bmp, 'Mark (example)');

  // ── assemble parts: pos = PSD scene layout, uv = packed atlas ──
  const AW = manifest.atlasW, AH = manifest.atlasH;
  let mnx = 1e9, mny = 1e9, mxx = -1e9, mxy = -1e9;
  for (const p of manifest.parts) {
    const s = p.scene, a = p.atlas;
    const reg = createRegion(p.path);
    reg.mesh = { vertices: [
      createVertex(s.x, s.y, a.x / AW, a.y / AH),
      createVertex(s.x + s.w, s.y, (a.x + a.w) / AW, a.y / AH),
      createVertex(s.x + s.w, s.y + s.h, (a.x + a.w) / AW, (a.y + a.h) / AH),
      createVertex(s.x, s.y + s.h, a.x / AW, (a.y + a.h) / AH),
    ], indices: [0, 1, 2, 0, 2, 3] };
    reg.polygon = [{ x: s.x, y: s.y }, { x: s.x + s.w, y: s.y }, { x: s.x + s.w, y: s.y + s.h }, { x: s.x, y: s.y + s.h }];
    reg.drawOrder = p.drawOrder;
    ProjectState.addRegion(reg);
    mnx = Math.min(mnx, s.x); mny = Math.min(mny, s.y); mxx = Math.max(mxx, s.x + s.w); mxy = Math.max(mxy, s.y + s.h);
  }

  // ── rig: a small skeleton; each part skinned to one bone by its layer name ──
  const mk = (name, x, y, len) => {
    const b = createBone(name, null);
    b.localTransform.x = x; b.localTransform.y = y; b.localTransform.rotation = 0; b.length = len;
    ProjectState.addBone(b); return b;
  };
  const head = mk('head', 1200, 1490, 300);
  const torso = mk('torso', 1200, 1990, 260);
  const armR = mk('armR', 1110, 1620, 380);
  const armL = mk('armL', 1300, 1620, 380);
  const boneFor = (path) => /頭部|後ろ髪/.test(path) ? head : /右腕/.test(path) ? armR : /左腕/.test(path) ? armL : torso;
  const skin = ProjectState.project.skin;
  for (const reg of ProjectState.project.regions) {
    const b = boneFor(reg.name);
    for (const v of reg.mesh.vertices) SkinHelper.setWeight(skin, reg.id, v.id, b.id, 1, false);
  }

  // ── full idle: head bob + tilt, body breathe, arms sway (opposite phase) ──
  const anim = createAnimation('idle'); anim.duration = 2.6;
  ProjectState.project.animations.push(anim);
  const T = 2.6, STEPS = 12, w = t => (t / T) * Math.PI * 2;
  const key = (boneId, prop, fn) => {
    const tr = AnimHelper.getOrCreateTrack(anim, boneId, prop);
    for (let k = 0; k <= STEPS; k++) { const t = (k / STEPS) * T; AnimHelper.setKeyframe(tr, t, fn(t)); }
  };
  key(head.id, 'rotation', t => 0.05 * Math.sin(w(t)));
  key(head.id, 'y', t => 1490 - 6 * (0.5 - 0.5 * Math.cos(w(t))));
  key(torso.id, 'scaleY', t => 1 + 0.025 * (0.5 - 0.5 * Math.cos(w(t))));
  key(armR.id, 'rotation', t => 0.08 * Math.sin(w(t)));
  key(armL.id, 'rotation', t => -0.08 * Math.sin(w(t)));
  SelectionState.selectAnimation(anim.id);

  EventBus.emit('regions:changed');
  EventBus.emit('bones:changed');
  EventBus.emit('skin:changed');
  EventBus.emit('animations:changed');
  EventBus.emit('timeline:refresh');
  return { bbox: [mnx, mny, mxx, mxy] };
}
