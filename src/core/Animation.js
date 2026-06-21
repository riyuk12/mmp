/**
 * Easing functions — input/output both in [0, 1].
 * The easing of the LOW keyframe controls the curve to the next one.
 */
const EASINGS = {
  linear:     (t) => t,
  easeIn:     (t) => t * t,
  easeOut:    (t) => 1 - (1 - t) * (1 - t),
  easeInOut:  (t) => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2,
  // Cosine ease — smooth start AND end, like breathing
  sineInOut:  (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  stepped:    (t) => 0, // hold low value until reaching next kf
};

/**
 * Cubic-bezier easing, identical semantics to CSS `cubic-bezier(x1,y1,x2,y2)`.
 * P0=(0,0), P3=(1,1) are implicit; (x1,y1) and (x2,y2) are the handles in the
 * segment's normalised [0,1]×[0,1] space. Returns eased Y for a given X (=tRaw)
 * via Newton-Raphson with a bisection fallback (the standard WebKit approach).
 *
 * This is what unlocks bounce / overshoot / anticipation — motion shapes the
 * six named easings can't express (docs/08b §4).
 */
export function cubicBezierEase(x1, y1, x2, y2, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sampleX = (t) => ((ax * t + bx) * t + cx) * t;
  const sampleY = (t) => ((ay * t + by) * t + cy) * t;
  const sampleDX = (t) => (3 * ax * t + 2 * bx) * t + cx;

  // Newton-Raphson: solve sampleX(t) = x for t.
  let t = x;
  for (let i = 0; i < 8; i++) {
    const xEst = sampleX(t) - x;
    if (Math.abs(xEst) < 1e-6) return sampleY(t);
    const d = sampleDX(t);
    if (Math.abs(d) < 1e-6) break;
    t -= xEst / d;
  }
  // Bisection fallback.
  let lo = 0, hi = 1;
  t = x;
  while (lo < hi) {
    const xEst = sampleX(t);
    if (Math.abs(xEst - x) < 1e-6) return sampleY(t);
    if (x > xEst) lo = t; else hi = t;
    t = (lo + hi) / 2;
  }
  return sampleY(t);
}

/**
 * Animation evaluation helpers.
 */
export class AnimHelper {
  /**
   * Evaluate a single track at the given time.
   * Returns the interpolated value.
   *
   * For rotation tracks, `track.rotationMode` controls the interpolation:
   *   'shortest' (default) — take the shortest arc via {@link lerpAngle}.
   *                          Good for natural sways, head turns, idle motion.
   *   'linear'             — raw a + t*(b-a) lerp, preserving the signed
   *                          angular delta. Required for spins, head-shakes,
   *                          or any motion whose authored delta is > π.
   *
   * Future recipes (e.g. "spin", "head-shake", "wave-with-twirl") should set
   * rotationMode:'linear' on their rotation tracks so they survive a
   * round-trip through `lerpAngle`. See glTF Issue #2073 for the canonical
   * description of the multi-turn problem:
   * https://github.com/KhronosGroup/glTF/issues/2073
   */
  static evaluate(track, time) {
    const kfs = track.keyframes;
    if (!kfs || kfs.length === 0) return 0;
    if (time <= kfs[0].time) return kfs[0].value;
    if (time >= kfs[kfs.length - 1].time) return kfs[kfs.length - 1].value;

    // Binary search
    let lo = 0, hi = kfs.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (kfs[mid].time <= time) lo = mid; else hi = mid;
    }

    const tRaw = (time - kfs[lo].time) / (kfs[hi].time - kfs[lo].time);
    // Bezier handles win when present: low keyframe's tanOut + high keyframe's
    // tanIn define the segment curve. Otherwise fall back to the named easing.
    let t;
    const a = kfs[lo], b = kfs[hi];
    if (a.tanOut && b.tanIn) {
      t = cubicBezierEase(a.tanOut.x, a.tanOut.y, b.tanIn.x, b.tanIn.y, tRaw);
    } else {
      const easeFn = EASINGS[a.easing] || EASINGS.linear;
      t = easeFn(tRaw);
    }

    if (track.property === 'rotation') {
      // P040 fix: honour an explicit rotationMode so multi-turn animations
      // (whose authored delta exceeds π) don't get silently re-routed
      // through the shortest arc.
      if (track.rotationMode === 'linear') {
        return kfs[lo].value + t * (kfs[hi].value - kfs[lo].value);
      }
      return AnimHelper.lerpAngle(kfs[lo].value, kfs[hi].value, t);
    }
    return kfs[lo].value + t * (kfs[hi].value - kfs[lo].value);
  }

  static lerpAngle(a, b, t) {
    let diff = ((b - a) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
    return a + t * diff;
  }

  /**
   * Apply all tracks of an animation at `time` to the bone hierarchy.
   * @param {object} animation
   * @param {number} time
   * @param {BoneHierarchy} hierarchy
   * @param {object} restTransforms - {boneId: {x,y,rotation,scaleX,scaleY}} — default values
   */
  static apply(animation, time, hierarchy, restTransforms) {
    AnimHelper.applyRest(hierarchy, restTransforms);
    AnimHelper.applyTracks(animation, time, hierarchy);
  }

  /** Reset all bones to their captured rest pose. */
  static applyRest(hierarchy, restTransforms) {
    if (!restTransforms) return;
    for (const [boneId, rest] of Object.entries(restTransforms)) {
      const node = hierarchy.getBone(boneId);
      if (node) Object.assign(node.localTransform, rest);
    }
  }

  /** Apply only the animation's tracks (assumes rest already applied). */
  static applyTracks(animation, time, hierarchy) {
    if (!animation) return;
    for (const track of animation.tracks) {
      const node = hierarchy.getBone(track.boneId);
      if (!node) continue;
      node.localTransform[track.property] = AnimHelper.evaluate(track, time);
    }
  }

  /**
   * Collect events whose time falls in (fromTime, toTime]. Handles a single
   * loop wrap (when toTime < fromTime, the playhead wrapped past `duration`).
   * Returns events in fire order. Pure — caller does the side effects.
   */
  static eventsInWindow(animation, fromTime, toTime, duration) {
    if (!animation?.events?.length) return [];
    const evs = animation.events;
    const out = [];
    if (toTime >= fromTime) {
      for (const e of evs) if (e.time > fromTime && e.time <= toTime) out.push(e);
    } else {
      // wrapped: (fromTime, duration] ++ (0 (inclusive), toTime]
      for (const e of evs) if (e.time > fromTime && e.time <= duration) out.push(e);
      for (const e of evs) if (e.time >= 0 && e.time <= toTime) out.push(e);
    }
    return out;
  }

  /**
   * Find or create a track for (boneId, property) in an animation.
   */
  static getOrCreateTrack(animation, boneId, property) {
    let track = animation.tracks.find(t => t.boneId === boneId && t.property === property);
    if (!track) {
      track = { boneId, property, keyframes: [] };
      animation.tracks.push(track);
    }
    return track;
  }

  /**
   * Find or create an object track for (targetKind, targetId, property) in
   * animation.objectTracks (NOT animation.tracks). Parallel to getOrCreateTrack;
   * searches a different array and matches the targetKind discriminant.
   *
   * Object tracks reuse evaluate / setKeyframe / deleteKeyframe verbatim — those
   * are pure functions of a track + time and never look at `boneId`. (evaluate's
   * `property === 'rotation'` angle-lerp branch is exactly the desired behaviour
   * for object rotation tracks too.)
   *
   * @param {object} animation
   * @param {string} targetId   - region id or group id
   * @param {string} property   - x|y|rotation|scaleX|scaleY|opacity|anchorOffsetX|anchorOffsetY
   * @param {'region'|'group'} targetKind
   */
  static getOrCreateObjectTrack(animation, targetId, property, targetKind = 'region') {
    if (!animation.objectTracks) animation.objectTracks = [];
    let track = animation.objectTracks.find(
      t => t.targetKind === targetKind && t.targetId === targetId && t.property === property
    );
    if (!track) {
      track = { targetKind, targetId, property, keyframes: [] };
      animation.objectTracks.push(track);
    }
    return track;
  }

  /**
   * Find or create a mesh-vertex (shape/morph) track for one vertex+axis of a
   * region, in animation.objectTracks (a third targetKind alongside region/group).
   * Per-vertex, per-axis: property is 'x' | 'y' (local atlas-space coordinate), so
   * evaluate() lerps linearly — exactly right for vertex coordinates.
   *
   * @param {object} animation
   * @param {string} regionId  - region whose mesh is morphed
   * @param {string} vertexId  - mesh.vertices[i].id being keyed
   * @param {'x'|'y'} axis      - which local coordinate this track drives
   */
  static getOrCreateMeshVertsTrack(animation, regionId, vertexId, axis) {
    if (!animation.objectTracks) animation.objectTracks = [];
    let track = animation.objectTracks.find(
      t => t.targetKind === 'mesh_verts' && t.targetId === regionId
        && t.vertexId === vertexId && t.property === axis
    );
    if (!track) {
      track = { targetKind: 'mesh_verts', targetId: regionId, vertexId, property: axis, keyframes: [] };
      animation.objectTracks.push(track);
    }
    return track;
  }

  /**
   * Set (or replace) a keyframe at the given time.
   */
  static setKeyframe(track, time, value, easing = 'linear') {
    time = Math.round(time * 1000) / 1000; // round to ms
    const idx = track.keyframes.findIndex(k => Math.abs(k.time - time) < 0.001);
    if (idx >= 0) {
      track.keyframes[idx].value = value;
    } else {
      track.keyframes.push({ time, value, easing, tanOut: null, tanIn: null });
      track.keyframes.sort((a, b) => a.time - b.time);
    }
  }

  /** Delete keyframe nearest to time (within 5ms) */
  static deleteKeyframe(track, time) {
    const idx = track.keyframes.findIndex(k => Math.abs(k.time - time) < 0.005);
    if (idx >= 0) track.keyframes.splice(idx, 1);
  }
}
