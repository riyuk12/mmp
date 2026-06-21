/**
 * Skin helpers — manage per-vertex bone weight tables.
 *
 * skin.regionBindings structure:
 *   { [regionId]: { [vertexId]: [{boneId, weight},...] } }
 */
export class SkinHelper {
  /**
   * Set (or add) a bone influence for a vertex.
   * Caps at 4 influences. Pass normalize=false to store sub-unity weights
   * (e.g. 0.5 for 50% influence with implicit rest-pose blending).
   */
  static setWeight(skin, regionId, vertexId, boneId, weight, normalize = true) {
    if (!skin.regionBindings[regionId]) skin.regionBindings[regionId] = {};
    const rb = skin.regionBindings[regionId];
    if (!rb[vertexId]) rb[vertexId] = [];

    const influences = rb[vertexId];
    const existing = influences.find(i => i.boneId === boneId);
    if (existing) {
      existing.weight = weight;
    } else {
      influences.push({ boneId, weight });
      if (influences.length > 4) {
        // P032 fix: drop the SMALLEST-weight influence so important bones
        // survive. The old code did `influences.shift()` which dropped the
        // OLDEST insertion — meaning auto-bind quality became dependent on
        // the order in which vertices/bones happened to be visited.
        let smallestIdx = 0;
        for (let i = 1; i < influences.length; i++) {
          if (influences[i].weight < influences[smallestIdx].weight) smallestIdx = i;
        }
        influences.splice(smallestIdx, 1);
      }
    }
    // Remove zero-weight entries
    rb[vertexId] = influences.filter(i => i.weight > 0.001);
    if (normalize) SkinHelper.normalize(rb[vertexId]);
  }

  static normalize(influences) {
    const total = influences.reduce((s, i) => s + i.weight, 0);
    if (total > 0.001) influences.forEach(i => i.weight /= total);
  }

  /** Get influences for a vertex; returns [] if none */
  static getWeights(skin, regionId, vertexId) {
    return skin.regionBindings[regionId]?.[vertexId] ?? [];
  }

  /** Paint bone weights with brush falloff onto nearby vertices */
  static paintBrush(skin, regionId, vertices, boneId, brushCenter, brushRadius, strength) {
    for (const v of vertices) {
      const dx = v.pos.x - brushCenter.x;
      const dy = v.pos.y - brushCenter.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist > brushRadius) continue;
      const falloff = 1 - dist / brushRadius;
      const delta = falloff * strength;
      const current = SkinHelper.getWeights(skin, regionId, v.id);
      const ex = current.find(i => i.boneId === boneId);
      const currentW = ex ? ex.weight : 0;
      SkinHelper.setWeight(skin, regionId, v.id, boneId, Math.min(1, currentW + delta));
    }
  }
}
