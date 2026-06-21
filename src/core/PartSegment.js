/**
 * PartSegment — split ONE character's silhouette into separate PART meshes by
 * colour, so each part (hair / face / clothing / …) becomes an independent region
 * that can be animated WITHOUT deforming the others. (A single mesh can't do this:
 * bone/morph weights always blend across it. Live2D uses one ArtMesh per part for
 * exactly this reason.)
 *
 * Pure functions over an ImageData-like { data, width, height } plus a Uint8Array
 * `mask` (1 = inside the character). Reuses AutoCut's contour/label/morphology.
 * Pipeline: collect masked pixels → k-means in RGB (deterministic farthest-point
 * init) → assign every masked pixel to a cluster → per cluster: binary mask → close
 * → connected components → filter tiny → trace contour → simplify. Returns one
 * descriptor per part blob (a colour cluster may yield several, e.g. hair on both
 * sides of a face → two hair parts).
 */
import { AutoCut } from './AutoCut.js';

function dist2(r, g, b, c) { const dr = r - c[0], dg = g - c[1], db = b - c[2]; return dr * dr + dg * dg + db * db; }

export const PartSegment = {
  /**
   * k-means on an array of [r,g,b] samples. Deterministic: first centroid = mean,
   * each next = the sample farthest from all chosen centroids (k-means++ argmax,
   * no RNG → reproducible). Returns { centroids:[[r,g,b]..], assign:Int32Array }.
   */
  kmeans(samples, K, iters = 12) {
    const n = samples.length;
    K = Math.min(K, n);
    // ── deterministic init ──
    const mean = [0, 0, 0];
    for (const s of samples) { mean[0] += s[0]; mean[1] += s[1]; mean[2] += s[2]; }
    mean[0] /= n; mean[1] /= n; mean[2] /= n;
    const centroids = [mean.slice()];
    while (centroids.length < K) {
      let far = 0, farD = -1;
      for (let i = 0; i < n; i++) {
        let dmin = Infinity;
        for (const c of centroids) { const d = dist2(samples[i][0], samples[i][1], samples[i][2], c); if (d < dmin) dmin = d; }
        if (dmin > farD) { farD = dmin; far = i; }
      }
      centroids.push(samples[far].slice());
    }
    // ── Lloyd iterations ──
    const assign = new Int32Array(n);
    for (let it = 0; it < iters; it++) {
      let moved = false;
      for (let i = 0; i < n; i++) {
        let best = 0, bd = Infinity;
        for (let k = 0; k < K; k++) { const d = dist2(samples[i][0], samples[i][1], samples[i][2], centroids[k]); if (d < bd) { bd = d; best = k; } }
        if (assign[i] !== best) { assign[i] = best; moved = true; }
      }
      const sum = Array.from({ length: K }, () => [0, 0, 0, 0]);
      for (let i = 0; i < n; i++) { const k = assign[i], s = samples[i]; sum[k][0] += s[0]; sum[k][1] += s[1]; sum[k][2] += s[2]; sum[k][3]++; }
      for (let k = 0; k < K; k++) if (sum[k][3]) { centroids[k] = [sum[k][0] / sum[k][3], sum[k][1] / sum[k][3], sum[k][2] / sum[k][3]]; }
      if (!moved && it > 0) break;
    }
    return { centroids, assign };
  },

  /**
   * Segment the masked region into parts.
   * @param {{data,width,height}} img
   * @param {Uint8Array} mask  length w*h, 1 inside the character
   * @param {object} [opts] K(=5) clusters, minPartFrac(=0.02) of the masked area,
   *   closeIters(=1), simplifyEps(=2)
   * @returns {Array<{polygon, color:[r,g,b], area, bbox, cluster}>}
   */
  segment(img, mask, opts = {}) {
    const { data, width: w, height: h } = img;
    const K = opts.K ?? 5;
    const closeIters = opts.closeIters ?? 1;
    const simplifyEps = opts.simplifyEps ?? 2;

    // collect masked pixel colours + their flat index
    const idxs = [], samples = [];
    for (let p = 0; p < w * h; p++) {
      if (!mask[p]) continue;
      const i = p * 4;
      samples.push([data[i], data[i + 1], data[i + 2]]);
      idxs.push(p);
    }
    if (samples.length < K) return [];
    const minPartArea = (opts.minPartFrac ?? 0.02) * samples.length;

    const { centroids, assign } = this.kmeans(samples, K, opts.iters ?? 12);

    const parts = [];
    for (let k = 0; k < centroids.length; k++) {
      // binary mask of this cluster
      const cm = new Uint8Array(w * h);
      let any = false;
      for (let s = 0; s < idxs.length; s++) if (assign[s] === k) { cm[idxs[s]] = 1; any = true; }
      if (!any) continue;
      const closed = closeIters ? AutoCut.open(cm, w, h, closeIters) : cm;   // de-speckle
      const { labels, blobs } = AutoCut.labelComponents(closed, w, h);
      for (const b of blobs) {
        if (b.area < minPartArea) continue;
        let start = null;
        for (let y = b.minY; y <= b.maxY && !start; y++)
          for (let x = b.minX; x <= b.maxX; x++) if (labels[y * w + x] === b.id) { start = { x, y }; break; }
        if (!start) continue;
        const poly = AutoCut.simplify(AutoCut.traceContour(labels, w, h, b.id, start), simplifyEps);
        if (poly.length < 3) continue;
        parts.push({
          polygon: poly,
          color: centroids[k].map(Math.round),
          area: b.area,
          bbox: { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY, w: b.w, h: b.h },
          cluster: k,
        });
      }
    }
    parts.sort((a, b) => b.area - a.area);
    return parts;
  },

  /** Rasterize a polygon (atlas px) to a Uint8Array mask of size w*h (1 inside). */
  polygonMask(polygon, w, h) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of polygon) { if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x; if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y; }
    minX = Math.max(0, Math.floor(minX)); minY = Math.max(0, Math.floor(minY));
    maxX = Math.min(w - 1, Math.ceil(maxX)); maxY = Math.min(h - 1, Math.ceil(maxY));
    const mask = new Uint8Array(w * h);
    const N = polygon.length;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        let inside = false;
        for (let i = 0, j = N - 1; i < N; j = i++) {
          const xi = polygon[i].x, yi = polygon[i].y, xj = polygon[j].x, yj = polygon[j].y;
          if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
        }
        if (inside) mask[y * w + x] = 1;
      }
    }
    return mask;
  },
};
