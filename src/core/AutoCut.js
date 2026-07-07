/**
 * AutoCut — segment an atlas image into SHAPE-CONFORMING part cutouts by
 * background colour (the atlas here has no alpha, so alpha-contouring is out).
 *
 * Pure functions over an ImageData-like object { data:Uint8ClampedArray|number[],
 * width, height } (RGBA, row-major). No DOM — so the whole pipeline is unit-testable
 * in Node; only the caller's getImageData() is browser-side.
 *
 * Pipeline (AutoCut.cut):
 *   1. estimateBackground  — median of border pixels (the page margin).
 *   2. buildMask           — foreground = colour-distance(px, bg) > threshold.
 *   3. (optional) detect a large near-uniform rectangular "container" blob (e.g. a
 *      dark panel behind one character) and add its colour as a SECOND background so
 *      the character on top is segmented out of it instead of cut as the panel box.
 *   4. dilate              — close anti-alias / thin gaps so a character stays one blob.
 *   5. labelComponents     — 8-connected flood fill.
 *   6. filter              — drop blobs shorter/smaller than minHeight/minArea (text,
 *      captions, noise).
 *   7. traceContour        — Moore boundary following (outer silhouette).
 *   8. simplify            — Douglas–Peucker.
 * Returns [{ polygon:[{x,y}], bbox:{minX,minY,maxX,maxY,w,h}, area }] in atlas px,
 * ordered top→bottom then left→right for stable naming.
 */

function colorDist2(data, i, r, g, b) {
  const dr = data[i] - r, dg = data[i + 1] - g, db = data[i + 2] - b;
  return dr * dr + dg * dg + db * db;
}

export const AutoCut = {
  /** Median RGB of the 1-px image border (the surrounding page colour). */
  estimateBackground(img) {
    const { data, width: w, height: h } = img;
    const rs = [], gs = [], bs = [];
    const push = (x, y) => { const i = (y * w + x) * 4; rs.push(data[i]); gs.push(data[i + 1]); bs.push(data[i + 2]); };
    const step = Math.max(1, Math.floor(w / 200));
    for (let x = 0; x < w; x += step) { push(x, 0); push(x, h - 1); }
    for (let y = 0; y < h; y += step) { push(0, y); push(w - 1, y); }
    const med = arr => { arr.sort((a, b) => a - b); return arr[arr.length >> 1]; };
    return { r: med(rs), g: med(gs), b: med(bs) };
  },

  /** Uint8Array foreground mask: 1 where px is far (>threshold) from EVERY bg colour. */
  buildMask(img, bgs, threshold) {
    const { data, width: w, height: h } = img;
    const list = Array.isArray(bgs) ? bgs : [bgs];
    const t2 = threshold * threshold;
    const mask = new Uint8Array(w * h);
    for (let p = 0; p < w * h; p++) {
      const i = p * 4;
      let fg = 1;
      for (const bg of list) {
        if (colorDist2(data, i, bg.r, bg.g, bg.b) <= t2) { fg = 0; break; }
      }
      mask[p] = fg;
    }
    return mask;
  },

  /** Binary dilation by `iters` (8-neighbour). Closes thin gaps & overshoots edges. */
  dilate(mask, w, h, iters = 1) {
    let cur = mask;
    for (let it = 0; it < iters; it++) {
      const next = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const p = y * w + x;
          if (cur[p]) { next[p] = 1; continue; }
          let on = 0;
          for (let dy = -1; dy <= 1 && !on; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const nx = x + dx, ny = y + dy;
              if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
              if (cur[ny * w + nx]) { on = 1; break; }
            }
          }
          next[p] = on;
        }
      }
      cur = next;
    }
    return cur;
  },

  /** Binary erosion by `iters` (8-neighbour). A fg pixel touching bg/border turns off. */
  erode(mask, w, h, iters = 1) {
    let cur = mask;
    for (let it = 0; it < iters; it++) {
      const next = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const p = y * w + x;
          if (!cur[p]) { next[p] = 0; continue; }
          let keep = 1;
          for (let dy = -1; dy <= 1 && keep; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const nx = x + dx, ny = y + dy;
              if (nx < 0 || ny < 0 || nx >= w || ny >= h) { keep = 0; break; }
              if (!cur[ny * w + nx]) { keep = 0; break; }
            }
          }
          next[p] = keep;
        }
      }
      cur = next;
    }
    return cur;
  },

  /** Morphological opening (erode then dilate) — removes specks and breaks thin
   *  bridges (e.g. caption text faintly connected to a character) while preserving
   *  masses thicker than the kernel. */
  open(mask, w, h, iters = 1) {
    return this.dilate(this.erode(mask, w, h, iters), w, h, iters);
  },

  /** 8-connected components. Returns {labels:Int32Array(0=bg), blobs:[{id,minX..,area}]}. */
  labelComponents(mask, w, h) {
    const labels = new Int32Array(w * h).fill(0);
    const blobs = [];
    const stack = [];
    let next = 0;
    for (let s = 0; s < w * h; s++) {
      if (!mask[s] || labels[s]) continue;
      next++;
      const blob = { id: next, minX: w, minY: h, maxX: 0, maxY: 0, area: 0 };
      stack.length = 0; stack.push(s); labels[s] = next;
      while (stack.length) {
        const p = stack.pop();
        const x = p % w, y = (p / w) | 0;
        blob.area++;
        if (x < blob.minX) blob.minX = x; if (x > blob.maxX) blob.maxX = x;
        if (y < blob.minY) blob.minY = y; if (y > blob.maxY) blob.maxY = y;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            const np = ny * w + nx;
            if (mask[np] && !labels[np]) { labels[np] = next; stack.push(np); }
          }
        }
      }
      blob.w = blob.maxX - blob.minX + 1;
      blob.h = blob.maxY - blob.minY + 1;
      blobs.push(blob);
    }
    return { labels, blobs };
  },

  /**
   * Moore-neighbour boundary following (clockwise) of the component `id` in `labels`.
   * Returns the ordered outer contour [{x,y}] (atlas px). Jacob's stopping criterion.
   */
  traceContour(labels, w, h, id, start, maxY = Infinity) {
    const at = (x, y) => (x >= 0 && y >= 0 && x < w && y < h && y <= maxY && labels[y * w + x] === id);
    // 8 neighbours clockwise from E.
    const N = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
    const contour = [];
    let cx = start.x, cy = start.y;
    // Backtrack pixel starts to the west (we found `start` scanning L→R, T→B).
    let bx = cx - 1, by = cy;
    const first = { x: cx, y: cy };
    let firstNext = null;
    let guard = 0, maxGuard = 8 * (w * h);
    do {
      contour.push({ x: cx, y: cy });
      // Direction from current to backtrack, then scan clockwise for next fg.
      let dirIdx = N.findIndex(d => cx + d[0] === bx && cy + d[1] === by);
      if (dirIdx < 0) dirIdx = 0;
      let found = false;
      for (let k = 1; k <= 8; k++) {
        const idx = (dirIdx + k) % 8;
        const nx = cx + N[idx][0], ny = cy + N[idx][1];
        if (at(nx, ny)) {
          bx = cx + N[(idx + 7) % 8][0]; by = cy + N[(idx + 7) % 8][1]; // prev neighbour = new backtrack
          cx = nx; cy = ny;
          found = true;
          break;
        }
      }
      if (!found) break; // isolated pixel
      if (firstNext == null) firstNext = { x: cx, y: cy };
      else if (cx === first.x && cy === first.y &&
               contour.length > 1 && contour[1] && contour[1].x === firstNext.x && contour[1].y === firstNext.y) break;
    } while (++guard < maxGuard);
    return contour;
  },

  /** Douglas–Peucker simplification of a closed-ish polyline. */
  simplify(points, eps = 2) {
    if (points.length < 3) return points.slice();
    const sqEps = eps * eps;
    const keep = new Uint8Array(points.length);
    keep[0] = keep[points.length - 1] = 1;
    const stack = [[0, points.length - 1]];
    const segDist2 = (p, a, b) => {
      const dx = b.x - a.x, dy = b.y - a.y;
      const len2 = dx * dx + dy * dy;
      let t = len2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = a.x + t * dx - p.x, py = a.y + t * dy - p.y;
      return px * px + py * py;
    };
    while (stack.length) {
      const [lo, hi] = stack.pop();
      let far = -1, fd = sqEps;
      for (let i = lo + 1; i < hi; i++) {
        const d = segDist2(points[i], points[lo], points[hi]);
        if (d > fd) { fd = d; far = i; }
      }
      if (far >= 0) { keep[far] = 1; stack.push([lo, far], [far, hi]); }
    }
    const out = [];
    for (let i = 0; i < points.length; i++) if (keep[i]) out.push(points[i]);
    return out;
  },

  /**
   * Find large rectangular background PANELS (a colour block with content drawn on
   * top, e.g. a dark frame behind one character) and return their median colours.
   * A panel is: big + high fill (≈rectangular) + HIGH internal colour variance
   * (something is drawn on it). The variance gate is what separates a panel from a
   * solid-colour shape — a uniform rectangle is a shape, not a background.
   */
  _detectContainerColors(img, labels, blobs, minArea, minVariance = 500) {
    const { data, width: w } = img;
    const found = [];
    for (const b of blobs) {
      const fill = b.area / (b.w * b.h);
      if (b.area < minArea || fill < 0.82) continue;            // big & rectangular
      // Sample ONLY the blob's own pixels (by label), never the bbox — otherwise
      // background around a concave/edge shape inflates the variance.
      const rs = [], gs = [], bs = [];
      const sx = Math.max(1, (b.w / 40) | 0), sy = Math.max(1, (b.h / 40) | 0);
      for (let y = b.minY; y <= b.maxY; y += sy)
        for (let x = b.minX; x <= b.maxX; x += sx) {
          if (labels[y * w + x] !== b.id) continue;
          const i = (y * w + x) * 4; rs.push(data[i]); gs.push(data[i + 1]); bs.push(data[i + 2]);
        }
      const n = rs.length;
      if (n < 8) continue;
      const mean = a => a.reduce((s, v) => s + v, 0) / n;
      const mr = mean(rs), mg = mean(gs), mb = mean(bs);
      let varSum = 0;
      for (let k = 0; k < n; k++) {
        const dr = rs[k] - mr, dg = gs[k] - mg, db = bs[k] - mb;
        varSum += dr * dr + dg * dg + db * db;
      }
      if (varSum / n < minVariance) continue;                   // uniform → a shape, skip
      const med = a => { a.sort((x, y) => x - y); return a[a.length >> 1]; };
      found.push({ r: med(rs), g: med(gs), b: med(bs) });
    }
    return found;
  },

  /**
   * Full pipeline → array of cutout descriptors.
   * @param {{data,width,height}} img  RGBA image data (atlas, native px)
   * @param {object} [opts]
   *   threshold   bg colour-distance cutoff (default 34)
   *   dilateIters mask dilation passes (default 2)
   *   minHeight   drop blobs shorter than this in px (default 90 — kills caption text)
   *   minAreaFrac drop blobs smaller than this fraction of the image (default 0.004)
   *   detectPanel try the second-background panel pass (default true)
   *   simplifyEps Douglas–Peucker epsilon px (default 2)
   */
  /** Heuristic: is this image alpha-keyed (transparent background)? Samples alpha. */
  _isTransparent(img) {
    const { data, width: w, height: h } = img;
    let clear = 0, n = 0;
    const step = Math.max(1, ((w * h) / 10000) | 0);
    for (let p = 0; p < w * h; p += step) { n++; if (data[p * 4 + 3] < 16) clear++; }
    return n > 0 && clear / n > 0.15;
  },

  cut(img, opts = {}) {
    const { width: w, height: h } = img;

    // Transparent (alpha-keyed) image → segment by ALPHA (cleaner). Else fall back to
    // background-colour segmentation (opaque sheets, e.g. a white-background sheet).
    const useAlpha = opts.useAlpha ?? this._isTransparent(img);

    // Defaults are ADAPTIVE. Alpha-keyed art (part sheets, exported cutouts): every
    // island is intentional — keep all but sub-dust, never bridge separate islands,
    // never crop "caption tails" (they're art). Colour-keyed photos/screenshots: keep
    // the aggressive filtering that strips captions, logos and noise.
    const threshold   = opts.threshold   ?? 34;
    const openIters   = opts.openIters   ?? 0;
    const dilateIters = opts.dilateIters ?? (useAlpha ? 0 : 2);
    const minHeight   = opts.minHeight   ?? (useAlpha ? 4 : 90);
    const minArea     = opts.minAreaFrac != null ? opts.minAreaFrac * w * h
                       : useAlpha ? 150 : 0.004 * w * h;
    const trimTails   = opts.trimTails ?? !useAlpha;
    const simplifyEps = opts.simplifyEps ?? 2;
    let mask;
    if (useAlpha) {
      mask = new Uint8Array(w * h);
      for (let p = 0; p < w * h; p++) mask[p] = img.data[p * 4 + 3] > 32 ? 1 : 0;
    } else {
      const bg = this.estimateBackground(img);
      const bgs = [bg];
      if (opts.detectPanel !== false) {            // find a coloured background panel
        const m0 = this.buildMask(img, bgs, threshold);
        const { labels: l0, blobs: b0 } = this.labelComponents(m0, w, h);
        for (const p of this._detectContainerColors(img, l0, b0, 0.04 * w * h)) {
          if (colorDist2([p.r, p.g, p.b, 255], 0, bg.r, bg.g, bg.b) > threshold * threshold) bgs.push(p);
        }
      }
      mask = this.buildMask(img, bgs, threshold);
    }
    if (openIters) mask = this.open(mask, w, h, openIters);     // break thin text bridges / specks
    if (dilateIters) mask = this.dilate(mask, w, h, dilateIters);
    const { labels, blobs } = this.labelComponents(mask, w, h);

    const kept = blobs
      .filter(b => b.h >= minHeight && b.area >= minArea)
      .sort((a, b) => (a.minY - b.minY) || (a.minX - b.minX));

    const out = [];
    for (const b of kept) {
      // Caption-tail trim: a near-empty horizontal GAP low in the blob, with only a
      // small mass beneath it, marks a detached caption fused to the character by a
      // thin bridge. Crop at the gap so the text is excluded — without the erosion
      // that would also sever thin character necks.
      let cropMaxY = b.maxY;
      if (trimTails) {
        const rc = new Int32Array(b.h);
        for (let y = b.minY; y <= b.maxY; y++) {
          let c = 0;
          for (let x = b.minX; x <= b.maxX; x++) if (labels[y * w + x] === b.id) c++;
          rc[y - b.minY] = c;
        }
        let maxRow = 0; for (const v of rc) if (v > maxRow) maxRow = v;
        const gapThresh = maxRow * 0.04;           // "near-empty" row
        let run = 0;
        for (let y = b.minY + ((b.h * 0.45) | 0); y <= b.maxY; y++) {
          if (rc[y - b.minY] <= gapThresh) {
            if (++run >= 3) {                       // a gap band of ≥3 rows
              const gapTop = y - run + 1;
              let below = 0; for (let yy = gapTop; yy <= b.maxY; yy++) below += rc[yy - b.minY];
              if (below < b.area * 0.25) cropMaxY = gapTop - 1;   // only a small tail below → crop
              break;
            }
          } else run = 0;
        }
      }

      // topmost-leftmost pixel of this blob = contour start
      let start = null;
      for (let y = b.minY; y <= cropMaxY && !start; y++)
        for (let x = b.minX; x <= b.maxX; x++)
          if (labels[y * w + x] === b.id) { start = { x, y }; break; }
      if (!start) continue;
      const raw = this.traceContour(labels, w, h, b.id, start, cropMaxY);
      const poly = this.simplify(raw, simplifyEps);
      if (poly.length < 3) continue;
      let mnX = Infinity, mnY = Infinity, mxX = -Infinity, mxY = -Infinity;
      for (const p of poly) { if (p.x < mnX) mnX = p.x; if (p.x > mxX) mxX = p.x; if (p.y < mnY) mnY = p.y; if (p.y > mxY) mxY = p.y; }
      out.push({
        polygon: poly,
        bbox: { minX: mnX, minY: mnY, maxX: mxX, maxY: mxY, w: mxX - mnX + 1, h: mxY - mnY + 1 },
        area: b.area,
      });
    }
    // Non-enumerable stats so callers can report coverage without a breaking return-shape change.
    Object.defineProperty(out, 'stats', {
      value: { totalBlobs: blobs.length, kept: out.length, skipped: blobs.length - out.length, usedAlpha: useAlpha },
      enumerable: false,
    });
    return out;
  },
};
