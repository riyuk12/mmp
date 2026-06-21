import { createBone, createAnimation } from '../data/schema.js';
import { ProjectState } from '../state/ProjectState.js';
import { SelectionState } from '../state/SelectionState.js';
import { AnimationState } from '../state/AnimationState.js';
import { AnimHelper } from './Animation.js';
import { EventBus } from '../utils/EventBus.js';
import { SkinHelper } from './Skin.js';
import { Vec2 } from '../math/Vec2.js';

/**
 * P049 fix: shared helpers so recipes don't clobber each other.
 *
 * Each recipe (breathing idle, waving, blinking, ...) targets a fixed set of
 * bones. The previous implementation inlined a `filter` that removed tracks
 * matching ONE bone id at a time. When two recipes targeted the same bone,
 * the second would clear the first; when a single recipe targeted multiple
 * bones, only the last was actually cleared. Routing all recipes through
 * {@link clearTracksFor} + {@link getOrCreateAnimation} makes the semantics
 * consistent and lets future recipes reuse the same animation cleanly.
 */

/** Remove all tracks targeting any of `boneIds` from `animation`. */
export function clearTracksFor(animation, boneIds) {
  const set = new Set(boneIds);
  animation.tracks = animation.tracks.filter(t => !set.has(t.boneId));
}

/** Find an animation by case-insensitive name, or create one. */
export function getOrCreateAnimation(name) {
  let anim = ProjectState.project.animations.find(a => a.name.toLowerCase() === name.toLowerCase());
  if (!anim) {
    anim = createAnimation(name);
    ProjectState.addAnimation(anim);
  }
  return anim;
}

/**
 * Compute the AABB of all region composite positions in world space.
 * Returns null if there are no regions.
 */
function regionsBounds() {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let found = false;
  for (const region of ProjectState.project.regions) {
    if (!region.compositeTransform || !region.compositeVertexPositions) continue;
    const t = region.compositeTransform;
    for (const lp of region.compositeVertexPositions) {
      const cos = Math.cos(t.rotation), sin = Math.sin(t.rotation);
      const dx = (lp.x - t.x) * t.scaleX;
      const dy = (lp.y - t.y) * t.scaleY;
      const x = t.x + (t.dx ?? 0) + (cos * dx - sin * dy);
      const y = t.y + (t.dy ?? 0) + (sin * dx + cos * dy);
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      found = true;
    }
  }
  if (!found) {
    // Fall back to atlas bounds if regions exist but have no composite data yet
    const a = ProjectState.project.atlas;
    if (a && a.width) return { minX: 0, minY: 0, maxX: a.width, maxY: a.height };
    return null;
  }
  return { minX, minY, maxX, maxY };
}

/**
 * Create a simple humanoid-style skeleton centered on the regions.
 * Generates: root → hips → torso → neck/head, with optional shoulders.
 * If skeleton already has bones, no-op.
 */
export function applyAutoRig({ autoBind = true } = {}) {
  if (ProjectState.project.bones.length > 0) {
    return { ok: false, reason: 'Skeleton already exists. Delete bones first to re-rig.' };
  }
  const b = regionsBounds();
  if (!b) return { ok: false, reason: 'Place parts in Pose mode first.' };

  const cx = (b.minX + b.maxX) / 2;
  const h = b.maxY - b.minY;
  const w = b.maxX - b.minX;

  // Bone vertical layout. For LBS deformation to be visible, the bones must
  // OVERLAP the parts vertically — otherwise every vertex ends up nearer to
  // the same bone and gets a uniform rigid transform.
  //   hips: short anchor near the very bottom (stays put on breathing)
  //   torso: long bone that extends UP through the body region into the chest
  //   neck/head: above
  const hipsY     = b.maxY - h * 0.02;   // very bottom of parts
  const hipsLen   = h * 0.10;             // short anchor
  const torsoLen  = h * 0.55;             // long — covers chest down to belly
  const neckLen   = h * 0.05;
  const headLen   = h * 0.25;

  // Mat3.fromTRS: Y basis at rotation r is (-sin r, cos r). At r=π the Y
  // basis points (0, -1) — upward in screen (-Y world). So we use π on the
  // root so the chain extends UP from the hips, then children inherit it
  // by setting their own local rotation to 0 (no additional twist).

  // 1. Hips at the bottom, points UP (the anchor that breathing leaves alone)
  const root = createBone('hips', null);
  root.localTransform.x = cx;
  root.localTransform.y = hipsY;
  root.localTransform.rotation = Math.PI;
  root.length = hipsLen;
  ProjectState.addBone(root);

  // 2. Torso — at hips' tip, extending up through the chest
  const torso = createBone('torso', root.id);
  torso.localTransform.x = 0;
  torso.localTransform.y = hipsLen;
  torso.localTransform.rotation = 0;
  torso.length = torsoLen;
  ProjectState.addBone(torso);

  // 3. Neck — at torso's tip
  const neck = createBone('neck', torso.id);
  neck.localTransform.x = 0;
  neck.localTransform.y = torsoLen;
  neck.localTransform.rotation = 0;
  neck.length = neckLen;
  ProjectState.addBone(neck);

  // 4. Head — at neck's tip
  const head = createBone('head', neck.id);
  head.localTransform.x = 0;
  head.localTransform.y = neckLen;
  head.localTransform.rotation = 0;
  head.length = headLen;
  ProjectState.addBone(head);

  ProjectState.hierarchy.rebuild(ProjectState.project.bones);
  ProjectState.hierarchy.updateAll();

  if (autoBind) {
    autoBindAll();
  }

  EventBus.emit('bones:changed');
  EventBus.emit('regions:changed');
  return { ok: true, bonesCreated: 4 };
}

/**
 * Effective distance from a world point to a bone segment: the along-segment
 * overshoot plus 0.15× the perpendicular distance. Heavily favouring the
 * along-bone component keeps a vertex bound to the bone whose segment range it
 * sits in, regardless of how wide the region is sideways.
 */
function boneDist(bone, wx, wy) {
  const o = bone.worldOrigin();
  const tp = bone.worldTip();
  const bdx = tp.x - o.x, bdy = tp.y - o.y;
  const lenSq = bdx * bdx + bdy * bdy;
  if (lenSq < 1e-6) return { bone, dist: Math.hypot(wx - o.x, wy - o.y) };
  const param = ((wx - o.x) * bdx + (wy - o.y) * bdy) / lenSq;
  const px = o.x + param * bdx, py = o.y + param * bdy;
  const perp = Math.hypot(wx - px, wy - py);
  let along = 0;
  if (param < 0) along = -param * Math.sqrt(lenSq);
  else if (param > 1) along = (param - 1) * Math.sqrt(lenSq);
  return { bone, dist: along + perp * 0.15 };
}

/**
 * Per-vertex multi-bone auto-bind. For each vertex we find the 2 nearest
 * bone segments (in world space) and assign inverse-distance weights that
 * sum to 1. This produces a deformation gradient across each region:
 * vertices closer to the torso bone follow the torso when it animates,
 * vertices closer to the hips stay anchored — so the body actually
 * stretches on breathing instead of rigidly translating.
 */
export function autoBindAll() {
  const hierarchy = ProjectState.hierarchy;
  if (hierarchy.nodes.size === 0) {
    return { ok: false, reason: 'No bones to bind to.' };
  }
  const allBones = [...hierarchy.nodes.values()];
  if (allBones.length === 0) return { ok: false, reason: 'No bones.' };

  let bound = 0;
  const skin = ProjectState.project.skin;

  for (const region of ProjectState.project.regions) {
    if (!region.compositeTransform || !region.compositeVertexPositions) continue;
    if (!region.compositeVertexPositions.length) continue;
    // Lock & hide: skip locked regions so auto-bind doesn't re-bind a part
    // the user has explicitly pinned. (Respected by ComposeRenderer /
    // LayoutMode for drag/select gating.)
    if (region.isLocked) continue;

    const t = region.compositeTransform;
    // Wipe any existing weights for this region so we start clean.
    delete skin.regionBindings[region.id];

    // Tally weights per-bone so we can derive a dominant bone for parentBoneId.
    const boneSums = new Map();

    for (let i = 0; i < region.mesh.vertices.length; i++) {
      const v  = region.mesh.vertices[i];
      const lp = region.compositeVertexPositions[i];
      // Local → world via compositeTransform (matches ComposeRenderer.applyTransform)
      const cosT = Math.cos(t.rotation), sinT = Math.sin(t.rotation);
      const ldx = (lp.x - t.x) * t.scaleX;
      const ldy = (lp.y - t.y) * t.scaleY;
      const wx = t.x + (t.dx ?? 0) + (cosT * ldx - sinT * ldy);
      const wy = t.y + (t.dy ?? 0) + (sinT * ldx + cosT * ldy);

      // Effective distance to each bone:
      //   along-bone distance + 0.15 * perpendicular distance.
      // Heavily favoring the along-bone component means a vertex inside
      // a bone's segment range strongly prefers that bone, regardless of
      // how wide the region extends sideways. Without this dampening, a
      // wide region (like a body) gets nearly-uniform weights across all
      // its bones because the perpendicular x-distance dominates.
      const dists = allBones.map(bone => {
        const o  = bone.worldOrigin();
        const tp = bone.worldTip();
        const bdx = tp.x - o.x, bdy = tp.y - o.y;
        const lenSq = bdx * bdx + bdy * bdy;
        if (lenSq < 1e-6) {
          return { bone, dist: Math.hypot(wx - o.x, wy - o.y) };
        }
        const param = ((wx - o.x) * bdx + (wy - o.y) * bdy) / lenSq;
        const px = o.x + param * bdx, py = o.y + param * bdy;
        const perp = Math.hypot(wx - px, wy - py);
        let along = 0;
        if (param < 0) along = -param * Math.sqrt(lenSq);
        else if (param > 1) along = (param - 1) * Math.sqrt(lenSq);
        return { bone, dist: along + perp * 0.15 };
      });
      dists.sort((a, b) => a.dist - b.dist);

      // Top-2 with inverse-distance (not squared) so falloff is gentler and
      // a vertex sitting BETWEEN two bones gets a meaningful blend instead
      // of snapping to the closest one.
      const top = dists.slice(0, 2);
      const w0 = 1 / Math.max(top[0].dist, 0.5);
      const w1 = top.length > 1 ? 1 / Math.max(top[1].dist, 0.5) : 0;
      const total = w0 + w1;
      const norm0 = w0 / total;
      const norm1 = w1 / total;

      SkinHelper.setWeight(skin, region.id, v.id, top[0].bone.id, norm0, false);
      boneSums.set(top[0].bone.id, (boneSums.get(top[0].bone.id) || 0) + norm0);

      if (top.length > 1 && norm1 > 0.02) {
        SkinHelper.setWeight(skin, region.id, v.id, top[1].bone.id, norm1, false);
        boneSums.set(top[1].bone.id, (boneSums.get(top[1].bone.id) || 0) + norm1);
      }
    }

    // ── Strict 2-bone cap ───────────────────────────────────────────────────
    // The per-vertex top-2 metric, summed over a region whose vertices span a
    // nearly-collinear spine, can leave a region bound to EVERY bone (e.g. a
    // face bound to the hips). Restrict the region to its 2 dominant bones and
    // RE-WEIGHT every vertex across only those two — so a bone only deforms
    // regions it actually anchors, with no stranded vertices.
    const ranked = [...boneSums.entries()].sort((a, b) => b[1] - a[1]);
    if (ranked.length > 2) {
      const keptBones = ranked.slice(0, 2)
        .map(([id]) => allBones.find(bb => bb.id === id))
        .filter(Boolean);
      delete skin.regionBindings[region.id];
      for (let i = 0; i < region.mesh.vertices.length; i++) {
        const v = region.mesh.vertices[i];
        const lp = region.compositeVertexPositions[i];
        const cosT = Math.cos(t.rotation), sinT = Math.sin(t.rotation);
        const ldx = (lp.x - t.x) * t.scaleX, ldy = (lp.y - t.y) * t.scaleY;
        const wx = t.x + (t.dx ?? 0) + (cosT * ldx - sinT * ldy);
        const wy = t.y + (t.dy ?? 0) + (sinT * ldx + cosT * ldy);
        const ds = keptBones.map(bone => boneDist(bone, wx, wy));
        const w0 = 1 / Math.max(ds[0].dist, 0.5);
        const w1 = ds.length > 1 ? 1 / Math.max(ds[1].dist, 0.5) : 0;
        const total = w0 + w1;
        SkinHelper.setWeight(skin, region.id, v.id, ds[0].bone.id, w0 / total, false);
        if (ds.length > 1 && w1 / total > 0.02) {
          SkinHelper.setWeight(skin, region.id, v.id, ds[1].bone.id, w1 / total, false);
        }
      }
    }

    // Dominant bone (now among the kept set) → rigid-parent fallback target.
    region.parentBoneId = ranked.length ? ranked[0][0] : null;

    ProjectState._syncMeshBuffer(region);
    bound++;
  }
  return { ok: true, bound };
}

/**
 * Bind a single region's vertices across the two *deforming* bones of an IK
 * chain — the effector and its parent. The free-standing target bone is the
 * IK goal, not a deformer, so it's excluded from weighting.
 *
 * The weighting math mirrors {@link autoBindAll}'s along+0.15×perp metric
 * so the resulting deformation gradient is consistent with the global
 * auto-bind. We compute world-space vertex positions via compositeTransform,
 * then derive inverse-distance weights for the two bones, normalised to 1.
 *
 * Honours `region.isLocked` (skip), wipes prior weights for the region, and
 * picks the dominant bone for `region.parentBoneId` — same conventions as
 * autoBindAll so the rigid-parent fallback path keeps working.
 *
 * @param {string} regionId      target region
 * @param {string} effectorBoneId  the bone whose `ikTargetBoneId` defines the chain
 * @returns {{ok: boolean, reason?: string, region?: string, effector?: string, parent?: string}}
 */
export function bindRegionToIKChain(regionId, effectorBoneId) {
  const region = ProjectState.project.regions.find(r => r.id === regionId);
  if (!region) return { ok: false, reason: 'Region not found.' };
  if (region.isLocked) return { ok: false, reason: `"${region.name}" is locked.` };
  if (!region.compositeTransform || !region.compositeVertexPositions) {
    return { ok: false, reason: 'Region has no layout yet — visit Pose mode first.' };
  }
  if (!region.compositeVertexPositions.length) {
    return { ok: false, reason: 'Region has no vertices.' };
  }

  const hierarchy = ProjectState.hierarchy;
  const effector  = hierarchy.getBone(effectorBoneId);
  if (!effector) return { ok: false, reason: 'Effector bone not found.' };
  const parent = hierarchy.getParentNode(effector.id);
  if (!parent) return { ok: false, reason: 'Effector bone has no parent.' };
  if (!effector.ikTargetBoneId) {
    return { ok: false, reason: 'Selected bone is not the effector of an IK chain.' };
  }
  // (The target bone is intentionally NOT used as a deformer.)

  const chainBones = [effector, parent];
  const skin = ProjectState.project.skin;
  // Wipe existing weights for this region so we start clean — same as autoBindAll.
  delete skin.regionBindings[region.id];

  const t = region.compositeTransform;
  const boneSums = new Map();

  // Pre-compute each chain bone's segment so we don't recompute per vertex.
  const segs = chainBones.map(bone => {
    const o  = bone.worldOrigin();
    const tp = bone.worldTip();
    const bdx = tp.x - o.x, bdy = tp.y - o.y;
    return { bone, o, bdx, bdy, lenSq: bdx * bdx + bdy * bdy };
  });

  for (let i = 0; i < region.mesh.vertices.length; i++) {
    const v  = region.mesh.vertices[i];
    const lp = region.compositeVertexPositions[i];
    // Local → world via compositeTransform (matches autoBindAll / ComposeRenderer).
    const cosT = Math.cos(t.rotation), sinT = Math.sin(t.rotation);
    const ldx = (lp.x - t.x) * t.scaleX;
    const ldy = (lp.y - t.y) * t.scaleY;
    const wx = t.x + (t.dx ?? 0) + (cosT * ldx - sinT * ldy);
    const wy = t.y + (t.dy ?? 0) + (sinT * ldx + cosT * ldy);

    // Effective distance to each chain bone — same formula as autoBindAll.
    const dists = segs.map(s => {
      if (s.lenSq < 1e-6) {
        return { bone: s.bone, dist: Math.hypot(wx - s.o.x, wy - s.o.y) };
      }
      const param = ((wx - s.o.x) * s.bdx + (wy - s.o.y) * s.bdy) / s.lenSq;
      const px = s.o.x + param * s.bdx, py = s.o.y + param * s.bdy;
      const perp = Math.hypot(wx - px, wy - py);
      let along = 0;
      if (param < 0) along = -param * Math.sqrt(s.lenSq);
      else if (param > 1) along = (param - 1) * Math.sqrt(s.lenSq);
      return { bone: s.bone, dist: along + perp * 0.15 };
    });

    // Inverse-distance weights across exactly two bones, normalised to 1.
    const w0 = 1 / Math.max(dists[0].dist, 0.5);
    const w1 = 1 / Math.max(dists[1].dist, 0.5);
    const total = w0 + w1;
    const norm0 = w0 / total;
    const norm1 = w1 / total;

    SkinHelper.setWeight(skin, region.id, v.id, dists[0].bone.id, norm0, false);
    boneSums.set(dists[0].bone.id, (boneSums.get(dists[0].bone.id) || 0) + norm0);

    if (norm1 > 0.02) {
      SkinHelper.setWeight(skin, region.id, v.id, dists[1].bone.id, norm1, false);
      boneSums.set(dists[1].bone.id, (boneSums.get(dists[1].bone.id) || 0) + norm1);
    }
  }

  // Dominant bone → region.parentBoneId (same rigid-fallback semantics).
  let domId = null, domSum = -Infinity;
  for (const [id, s] of boneSums) {
    if (s > domSum) { domSum = s; domId = id; }
  }
  region.parentBoneId = domId;

  ProjectState._syncMeshBuffer(region);
  EventBus.emit('regions:changed');
  return { ok: true, region: region.name, effector: effector.name, parent: parent.name };
}

/**
 * Create a 2.4s "breathing idle" loop on the torso bone (or root if no torso).
 * Applies a smooth Y-translation that subtly raises the upper body on
 * inhale, returns on exhale. Uses 5 keyframes per cycle so the linear
 * interpolation approximates a sine wave.
 */
export function applyBreathingIdle({
  duration = 2.4,
  amplitude = null,   // auto-derived from bounds if null
  boneName = 'torso',
} = {}) {
  const bones = ProjectState.project.bones;
  if (bones.length === 0) {
    return { ok: false, reason: 'Create a skeleton first (try Auto-Rig).' };
  }

  // Pick the breathing bone: prefer one named "torso", "chest", "spine",
  // else the second-deepest bone, else root.
  const byName = (n) => bones.find(b => b.name.toLowerCase() === n.toLowerCase());
  let bone = byName(boneName) ?? byName('chest') ?? byName('spine');
  if (!bone) {
    // Fallback: pick any non-root bone, else the only bone
    bone = bones.find(b => b.parentId !== null) ?? bones[0];
  }

  // Auto-amplitude: ~1.5% of overall height
  let amp = amplitude;
  if (amp === null) {
    const b = regionsBounds();
    amp = b ? Math.max(2, (b.maxY - b.minY) * 0.015) : 4;
  }

  // Create the animation (or reuse if one named "idle" exists)
  const anim = getOrCreateAnimation('idle');
  anim.duration = duration;
  // Clear any prior tracks on the bones this recipe owns so re-running the
  // recipe (or running a sibling recipe that touches the same bone) doesn't
  // leave stale keyframes behind.
  clearTracksFor(anim, [bone.id]);

  const baseY = bone.localTransform.y;
  // Inhale (~40% of cycle) lifts chest, hold, exhale. After applyAutoRig the
  // root has rotation=π so the torso's parent-Y axis maps to world -Y (up).
  // Increasing the torso's local-Y therefore pushes the chest further UP.
  const inhalePeak = duration * 0.40;
  const startExhale = duration * 0.50;
  const peakY = baseY + amp;

  const yTrack = AnimHelper.getOrCreateTrack(anim, bone.id, 'y');
  yTrack.keyframes = [];
  AnimHelper.setKeyframe(yTrack, 0,           baseY,  'sineInOut');
  AnimHelper.setKeyframe(yTrack, inhalePeak,  peakY,  'sineInOut');
  AnimHelper.setKeyframe(yTrack, startExhale, peakY,  'sineInOut');
  AnimHelper.setKeyframe(yTrack, duration,    baseY,  'sineInOut');

  // Subtle rotation sway (~1.5°) for the "shoulders lift" feel
  const swayAmp = 0.025;
  const rotTrack = AnimHelper.getOrCreateTrack(anim, bone.id, 'rotation');
  rotTrack.keyframes = [];
  const baseR = bone.localTransform.rotation;
  AnimHelper.setKeyframe(rotTrack, 0,           baseR,           'sineInOut');
  AnimHelper.setKeyframe(rotTrack, inhalePeak,  baseR + swayAmp, 'sineInOut');
  AnimHelper.setKeyframe(rotTrack, startExhale, baseR + swayAmp, 'sineInOut');
  AnimHelper.setKeyframe(rotTrack, duration,    baseR,           'sineInOut');

  SelectionState.selectAnimation(anim.id);
  AnimationState.setTime(0);
  AnimationState.play();
  EventBus.emit('animations:changed');
  EventBus.emit('timeline:refresh');

  return { ok: true, animation: anim.name, bone: bone.name, amplitude: amp };
}
