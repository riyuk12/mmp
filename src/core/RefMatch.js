/**
 * RefMatch — place atlas parts onto a reference image of the assembled character.
 *
 * v2: matching combines masked color correlation (ZNCC over RGB) with gradient-
 * ORIENTATION correlation (line-art edges are the stable signal in illustrated
 * references; raw color is diluted by soft shading and busy backgrounds). Each
 * part returns its top-K candidate positions so the caller can run a global
 * assignment (parts compete for reference territory) instead of trusting
 * per-part argmax blindly.
 *
 * All coordinates returned are FULL reference-image pixels of the part's
 * polygon-bbox top-left corner.
 */

const SEARCH_W  = 256;   // coarse reference width for the global scan
const REFINE_W  = 640;   // finer reference width for local refinement
const N_SAMPLES = 180;   // masked sample points per part (coarse)
const N_REFINE  = 280;   // sample points at refine stage
const W_COLOR   = 0.50;  // blend: color ZNCC weight
const W_ORIENT  = 0.35;  // blend: gradient-orientation weight
const W_CAT     = 0.15;  // blend: palette-category histogram agreement
const K_PAL     = 8;     // palette clusters (learned per image pair)
const CAT_PRUNE = 0.30;  // skip positions whose category mix matches the part worse than this

function scaled(bitmap, w) {
  const s = w / bitmap.width;
  const cv = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * s)), Math.max(1, Math.round(bitmap.height * s)));
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.drawImage(bitmap, 0, 0, cv.width, cv.height);
  const img = cx.getImageData(0, 0, cv.width, cv.height);
  return withGradients({ d: img.data, w: cv.width, h: cv.height, s });
}

/** Central-difference luma gradients, Int16 per pixel. */
function withGradients(im) {
  const { d, w, h } = im;
  const gx = new Int16Array(w * h), gy = new Int16Array(w * h);
  const L = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) L[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    gx[i] = L[i + 1] - L[i - 1];
    gy[i] = L[i + w] - L[i - w];
  }
  im.gx = gx; im.gy = gy;
  return im;
}

/**
 * Masked, typed-array sample set for one region at atlas working-scale `s`.
 * Returns { n, ox, oy, bw, bh, px, py, r, g, b, gx, gy } — px/py are offsets
 * from the bbox top-left; gx/gy the part's own gradients at those points.
 */
function regionSamples(A, region, nWanted) {
  const poly = region.polygon;
  if (!poly || poly.length < 3) return null;
  const s = A.s;   // atlas px → working px
  let mnx = Infinity, mny = Infinity, mxx = -Infinity, mxy = -Infinity;
  for (const p of poly) { if (p.x < mnx) mnx = p.x; if (p.x > mxx) mxx = p.x; if (p.y < mny) mny = p.y; if (p.y > mxy) mxy = p.y; }
  const bx = Math.max(0, Math.floor(mnx * s)), by = Math.max(0, Math.floor(mny * s));
  const bw = Math.min(A.w - 1, Math.ceil(mxx * s)) - bx + 1;
  const bh = Math.min(A.h - 1, Math.ceil(mxy * s)) - by + 1;
  if (bw < 2 || bh < 2) return null;

  const mcv = new OffscreenCanvas(bw, bh);
  const mcx = mcv.getContext('2d', { willReadFrequently: true });
  mcx.translate(-bx, -by); mcx.scale(s, s);
  mcx.beginPath();
  mcx.moveTo(poly[0].x, poly[0].y);
  for (let i = 1; i < poly.length; i++) mcx.lineTo(poly[i].x, poly[i].y);
  mcx.closePath(); mcx.fillStyle = '#fff'; mcx.fill();
  const mask = mcx.getImageData(0, 0, bw, bh).data;

  const idxs = [];
  const { d, w } = A;
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    if (mask[(y * bw + x) * 4 + 3] < 120) continue;
    const ai = (by + y) * w + (bx + x);
    if (d[ai * 4 + 3] < 16) continue;
    idxs.push(y * bw + x);
  }
  if (idxs.length < 8) return null;

  const gmag = (li) => {
    const ai = (by + ((li / bw) | 0)) * w + (bx + (li % bw));
    return Math.abs(A.gx[ai]) + Math.abs(A.gy[ai]);
  };
  let chosen;
  if (idxs.length > nWanted) {
    const half = nWanted >> 1;
    const byGrad = idxs.slice().sort((a, b) => gmag(b) - gmag(a)).slice(0, half);
    const uni = []; const step = idxs.length / (nWanted - half);
    for (let k = 0; k < nWanted - half; k++) uni.push(idxs[Math.floor(k * step)]);
    chosen = byGrad.concat(uni);
  } else chosen = idxs;

  const n = chosen.length;
  const smp = {
    n, ox: bx, oy: by, bw, bh,
    px: new Int16Array(n), py: new Int16Array(n),
    r: new Uint8Array(n), g: new Uint8Array(n), b: new Uint8Array(n),
    gx: new Int16Array(n), gy: new Int16Array(n),
  };
  for (let k = 0; k < n; k++) {
    const li = chosen[k], x = li % bw, y = (li / bw) | 0;
    const ai = (by + y) * w + (bx + x);
    smp.px[k] = x; smp.py[k] = y;
    smp.r[k] = d[ai * 4]; smp.g[k] = d[ai * 4 + 1]; smp.b[k] = d[ai * 4 + 2];
    smp.gx[k] = A.gx[ai]; smp.gy[k] = A.gy[ai];
  }
  return smp;
}

/** Blended color-ZNCC + orientation score of a sample set at ref offset (ox,oy). */
function scoreAt(smp, R, ox, oy) {
  const { n, px, py, r, g, b, gx, gy } = smp;
  const rd = R.d, rw = R.w, rh = R.h, Rgx = R.gx, Rgy = R.gy;
  let sr = 0, sg = 0, sb = 0, tr = 0, tg = 0, tb = 0;
  let srr = 0, sgg = 0, sbb = 0, trr = 0, tgg = 0, tbb = 0, srt = 0, sgt = 0, sbt = 0;
  let oAcc = 0, oW = 0, m = 0;
  for (let k = 0; k < n; k++) {
    const x = ox + px[k], y = oy + py[k];
    if (x < 0 || y < 0 || x >= rw || y >= rh) continue;
    const i = y * rw + x, i4 = i * 4;
    const R1 = rd[i4], G1 = rd[i4 + 1], B1 = rd[i4 + 2];
    const ar = r[k], ag = g[k], ab = b[k];
    sr += ar; srr += ar * ar; tr += R1; trr += R1 * R1; srt += ar * R1;
    sg += ag; sgg += ag * ag; tg += G1; tgg += G1 * G1; sgt += ag * G1;
    sb += ab; sbb += ab * ab; tb += B1; tbb += B1 * B1; sbt += ab * B1;
    // orientation term: cos(2Δθ) = (dot² − cross²) / (|a|²|b|²), weighted by min magnitude
    const ax = gx[k], ay = gy[k], bx2 = Rgx[i], by2 = Rgy[i];
    const a2 = ax * ax + ay * ay, b2 = bx2 * bx2 + by2 * by2;
    if (a2 > 64 && b2 > 64) {
      const dot = ax * bx2 + ay * by2, crs = ax * by2 - ay * bx2;
      const wgt = Math.min(a2, b2) > 4096 ? 2 : 1;
      oAcc += wgt * (dot * dot - crs * crs) / (a2 * b2);
      oW += wgt;
    }
    m++;
  }
  if (m < n * 0.55) return -2;
  let cTot = 0, cCh = 0;
  const acc = (sa, saa, sb2, sbb2, sab) => {
    const ma = sa / m, mb = sb2 / m;
    const va = saa / m - ma * ma, vb = sbb2 / m - mb * mb;
    if (va < 1 || vb < 1) return;
    cTot += (sab / m - ma * mb) / Math.sqrt(va * vb); cCh++;
  };
  acc(sr, srr, tr, trr, srt); acc(sg, sgg, tg, tgg, sgt); acc(sb, sbb, tb, tbb, sbt);
  const cScore = cCh ? cTot / cCh : 0;
  const oScore = oW > n * 0.08 ? oAcc / oW : 0;   // needs enough mutual edges to count
  return W_COLOR * cScore + W_ORIENT * oScore;
}

/** Deterministic k-means over RGB samples (seeded from luma quantiles). */
function kmeansPalette(samples, k = K_PAL, iters = 10) {
  const n = samples.length / 3;
  if (!n) return null;
  const luma = new Float32Array(n);
  for (let i = 0; i < n; i++) luma[i] = 0.299 * samples[i * 3] + 0.587 * samples[i * 3 + 1] + 0.114 * samples[i * 3 + 2];
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => luma[a] - luma[b]);
  const cent = new Float32Array(k * 3);
  for (let c = 0; c < k; c++) {
    const i = order[Math.min(n - 1, Math.floor((c + 0.5) * n / k))];
    cent[c * 3] = samples[i * 3]; cent[c * 3 + 1] = samples[i * 3 + 1]; cent[c * 3 + 2] = samples[i * 3 + 2];
  }
  const assign = new Uint8Array(n);
  for (let it = 0; it < iters; it++) {
    const sum = new Float64Array(k * 4);
    for (let i = 0; i < n; i++) {
      const r = samples[i * 3], g = samples[i * 3 + 1], b = samples[i * 3 + 2];
      let bc = 0, bd = Infinity;
      for (let c = 0; c < k; c++) {
        const dr = r - cent[c * 3], dg = g - cent[c * 3 + 1], db = b - cent[c * 3 + 2];
        const d = dr * dr + dg * dg + db * db;
        if (d < bd) { bd = d; bc = c; }
      }
      assign[i] = bc;
      sum[bc * 4] += r; sum[bc * 4 + 1] += g; sum[bc * 4 + 2] += b; sum[bc * 4 + 3]++;
    }
    for (let c = 0; c < k; c++) if (sum[c * 4 + 3] > 0) {
      cent[c * 3] = sum[c * 4] / sum[c * 4 + 3];
      cent[c * 3 + 1] = sum[c * 4 + 1] / sum[c * 4 + 3];
      cent[c * 3 + 2] = sum[c * 4 + 2] / sum[c * 4 + 3];
    }
  }
  return cent;
}

function classify(cent, r, g, b) {
  let bc = 0, bd = Infinity;
  for (let c = 0; c < cent.length / 3; c++) {
    const dr = r - cent[c * 3], dg = g - cent[c * 3 + 1], db = b - cent[c * 3 + 2];
    const d = dr * dr + dg * dg + db * db;
    if (d < bd) { bd = d; bc = c; }
  }
  return bc;
}

/** Human word for a palette centroid — for auto-naming parts. */
export function centroidLabel(cent, c) {
  const r = cent[c * 3], g = cent[c * 3 + 1], b = cent[c * 3 + 2];
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const v = mx / 255, s = mx ? (mx - mn) / mx : 0;
  let h = 0;
  if (mx !== mn) {
    if (mx === r) h = 60 * (((g - b) / (mx - mn)) % 6);
    else if (mx === g) h = 60 * ((b - r) / (mx - mn) + 2);
    else h = 60 * ((r - g) / (mx - mn) + 4);
    if (h < 0) h += 360;
  }
  if (v < 0.22) return 'dark';
  if (s < 0.14) return v > 0.82 ? 'white' : 'gray';
  if (h >= 20 && h < 70) return 'gold';
  if (h >= 70 && h < 165) return 'green';
  if (h >= 165 && h < 215) return v > 0.65 ? 'lightblue' : 'teal';
  if (h >= 215 && h < 262) return 'blue';
  if (h >= 262 && h < 320) return 'purple';
  return (s < 0.45 && v > 0.72) ? 'skin' : 'pink';
}

export const RefMatch = {
  prepare(refBitmap, atlasBitmap) {
    const Rsearch = scaled(refBitmap, Math.min(SEARCH_W, refBitmap.width));
    const Rrefine = scaled(refBitmap, Math.min(REFINE_W, refBitmap.width));
    const ctx = { refBitmap, atlasBitmap, Rsearch, Rrefine, Acache: new Map() };

    // Joint palette from reference + atlas foreground → per-pixel category map
    // on the reference + integral images so any window's category histogram is
    // O(k). Parts then only score positions whose local category mix resembles
    // theirs (blue hair can't land on skin; skin can't land on dress).
    const As = scaled(atlasBitmap, Math.min(SEARCH_W, atlasBitmap.width));
    const samp = [];
    for (let p = 0; p < Rsearch.w * Rsearch.h; p += 2) {
      samp.push(Rsearch.d[p * 4], Rsearch.d[p * 4 + 1], Rsearch.d[p * 4 + 2]);
    }
    for (let p = 0; p < As.w * As.h; p += 2) {
      if (As.d[p * 4 + 3] < 16) continue;
      samp.push(As.d[p * 4], As.d[p * 4 + 1], As.d[p * 4 + 2]);
    }
    ctx.palette = kmeansPalette(Float32Array.from(samp));
    if (ctx.palette) {
      const { w, h, d } = Rsearch;
      ctx.refCat = new Uint8Array(w * h);
      for (let p = 0; p < w * h; p++) ctx.refCat[p] = classify(ctx.palette, d[p * 4], d[p * 4 + 1], d[p * 4 + 2]);
      // per-category summed-area tables, (w+1)×(h+1)
      ctx.refSAT = [];
      for (let c = 0; c < K_PAL; c++) {
        const S = new Int32Array((w + 1) * (h + 1));
        for (let y = 0; y < h; y++) {
          let row = 0;
          for (let x = 0; x < w; x++) {
            row += ctx.refCat[y * w + x] === c ? 1 : 0;
            S[(y + 1) * (w + 1) + (x + 1)] = S[y * (w + 1) + (x + 1)] + row;
          }
        }
        ctx.refSAT.push(S);
      }
    }
    return ctx;
  },

  /** Normalized category histogram of a part's sample set. */
  _partHist(ctx, smp) {
    if (!ctx.palette) return null;
    const hist = new Float32Array(K_PAL);
    for (let k = 0; k < smp.n; k++) hist[classify(ctx.palette, smp.r[k], smp.g[k], smp.b[k])]++;
    for (let c = 0; c < K_PAL; c++) hist[c] /= smp.n;
    return hist;
  },

  /** Histogram intersection of a part hist vs the reference window at (x,y,bw,bh). */
  _catScore(ctx, hist, x, y, bw, bh) {
    const R = ctx.Rsearch, w = R.w, h = R.h;
    const x0 = Math.max(0, x), y0 = Math.max(0, y);
    const x1 = Math.min(w, x + bw), y1 = Math.min(h, y + bh);
    const area = (x1 - x0) * (y1 - y0);
    if (area < bw * bh * 0.4) return 0;
    let inter = 0;
    for (let c = 0; c < K_PAL; c++) {
      if (hist[c] < 0.01) continue;
      const S = ctx.refSAT[c];
      const cnt = S[y1 * (w + 1) + x1] - S[y0 * (w + 1) + x1] - S[y1 * (w + 1) + x0] + S[y0 * (w + 1) + x0];
      inter += Math.min(hist[c], cnt / area);
    }
    return inter;
  },

  /** Dominant palette-category word for a part, e.g. 'skin', 'white', 'dark'. */
  labelRegion(ctx, region, g) {
    if (!ctx.palette) return null;
    const A = this._atlasAt(ctx, ctx.Rsearch.s * g);
    const smp = regionSamples(A, region, 300);
    if (!smp) return null;
    const hist = this._partHist(ctx, smp);
    let top = 0, second = 0, ti = 0;
    for (let c = 0; c < K_PAL; c++) {
      if (hist[c] > top) { second = top; top = hist[c]; ti = c; }
      else if (hist[c] > second) second = hist[c];
    }
    const label = centroidLabel(ctx.palette, ti);
    return top > 0.4 || top > second * 1.6 ? label : `mixed-${label}`;
  },

  _atlasAt(ctx, s) {
    const key = Math.round(s * 1000);
    if (!ctx.Acache.has(key)) {
      const A = scaled(ctx.atlasBitmap, Math.max(1, Math.round(ctx.atlasBitmap.width * s)));
      ctx.Acache.set(key, A);
    }
    return ctx.Acache.get(key);
  },

  /**
   * Match one region against the reference around base scale g (reference px per
   * atlas px). Sheets pack parts at DIFFERENT resolutions (detail parts larger),
   * so each part is swept over relative scales; every candidate carries the
   * per-part scale that won it as `gPart`.
   * Returns up to `topK` candidates [{refX, refY, score, gPart}], best first,
   * non-max suppressed in reference space, the best locally refined.
   */
  match(ctx, region, g, { topK = 4, fine = true, scaleSweep = [0.6, 0.75, 0.9, 1, 1.15, 1.4, 1.7] } = {}) {
    const R = ctx.Rsearch;
    const all = [];
    for (const rel of scaleSweep) {
      const gp = g * rel;
      // Part appears in the reference at atlas×gp px → in the search image at
      // atlas×gp×R.s px, so the atlas working copy is scaled by gp×R.s.
      const A = this._atlasAt(ctx, R.s * gp);
      const smp = regionSamples(A, region, N_SAMPLES);
      if (!smp) continue;
      const hist = this._partHist(ctx, smp);
      const minSep = Math.max(4, Math.hypot(smp.bw, smp.bh) * 0.5);
      const cands = [];
      const consider = (x, y, s2) => {
        if (s2 <= -2) return;
        for (let i = 0; i < cands.length; i++) {
          const c = cands[i];
          if (Math.hypot(x - c.x, y - c.y) < minSep) {
            if (s2 > c.s) { c.x = x; c.y = y; c.s = s2; cands.sort((a, b) => b.s - a.s); }
            return;
          }
        }
        cands.push({ x, y, s: s2 });
        cands.sort((a, b) => b.s - a.s);
        if (cands.length > 2) cands.pop();
      };
      const y0 = -((smp.bh / 2) | 0), x0 = -((smp.bw / 2) | 0);
      for (let y = y0; y < R.h - smp.bh / 2; y += 2)
        for (let x = x0; x < R.w - smp.bw / 2; x += 2) {
          let cat = 0;
          if (hist) {
            cat = this._catScore(ctx, hist, x, y, smp.bw, smp.bh);
            if (cat < CAT_PRUNE) continue;      // wrong palette territory — don't even score
          }
          const s2 = scoreAt(smp, R, x, y);
          consider(x, y, s2 <= -2 ? s2 : s2 + W_CAT * cat);
        }
      for (const c of cands) all.push({ refX: c.x / R.s, refY: c.y / R.s, score: c.s, gPart: gp, _sep: minSep / R.s });
    }
    if (!all.length) return [];

    // Cross-scale NMS in reference space: same spot at two scales → keep the better.
    all.sort((a, b) => b.score - a.score);
    const out = [];
    for (const c of all) {
      if (out.length >= topK) break;
      if (out.some(o => Math.hypot(o.refX - c.refX, o.refY - c.refY) < c._sep * 0.9)) continue;
      out.push(c);
    }

    if (fine && out.length) {
      const Rf = ctx.Rrefine;
      for (const c of out.slice(0, 2)) {           // refine only the top picks
        const Af = this._atlasAt(ctx, Rf.s * c.gPart);
        const smpF = regionSamples(Af, region, N_REFINE);
        if (!smpF) continue;
        const cx0 = Math.round(c.refX * Rf.s), cy0 = Math.round(c.refY * Rf.s);
        const win = Math.max(3, Math.round(3 * Rf.s / R.s));
        let best = -2, bx = cx0, by = cy0;
        for (let y = cy0 - win; y <= cy0 + win; y++) for (let x = cx0 - win; x <= cx0 + win; x++) {
          const s2 = scoreAt(smpF, Rf, x, y);
          if (s2 > best) { best = s2; bx = x; by = y; }
        }
        if (best > -2) { c.refX = bx / Rf.s; c.refY = by / Rf.s; c.score = best; }
      }
      out.sort((a, b) => b.score - a.score);
    }
    return out.map(({ _sep, ...c }) => c);
  },

  /**
   * Reconstruct reference layering: for every overlapping pair of placements,
   * the part whose pixels AGREE with the reference in the overlap is in front.
   * placements: [{region, refX, refY, gPart, bw, bh}] (bw/bh = bbox in atlas px).
   * Returns Map(regionId → drawOrder), back (0) → front.
   */
  inferLayers(ctx, placements) {
    const R = ctx.Rsearch;
    const items = [];
    for (const p of placements) {
      const A = this._atlasAt(ctx, R.s * p.gPart);
      const smp = regionSamples(A, p.region, 400);
      if (!smp) continue;
      items.push({ ...p, smp, x: p.refX * R.s, y: p.refY * R.s, w: p.bw * p.gPart * R.s, h: p.bh * p.gPart * R.s });
    }
    const agree = (it, px, py) => {   // how close is this part's pixel to the ref pixel here?
      // nearest sample of it at (px,py) in ref-search px
      let best = -1, bd = 9;         // within 3px
      for (let k = 0; k < it.smp.n; k++) {
        const dx = it.x + it.smp.px[k] - px, dy = it.y + it.smp.py[k] - py;
        const d2 = dx * dx + dy * dy;
        if (d2 < bd) { bd = d2; best = k; }
      }
      if (best < 0) return null;
      const xi = Math.round(px), yi = Math.round(py);
      if (xi < 0 || yi < 0 || xi >= R.w || yi >= R.h) return null;
      const i4 = (yi * R.w + xi) * 4;
      const dr = R.d[i4] - it.smp.r[best], dg = R.d[i4 + 1] - it.smp.g[best], db = R.d[i4 + 2] - it.smp.b[best];
      return -(dr * dr + dg * dg + db * db);
    };
    const wins = new Map(items.map(it => [it.region.id, 0]));
    for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
      const a = items[i], b = items[j];
      const x0 = Math.max(a.x, b.x), y0 = Math.max(a.y, b.y);
      const x1 = Math.min(a.x + a.w, b.x + b.w), y1 = Math.min(a.y + a.h, b.y + b.h);
      if (x1 - x0 < 3 || y1 - y0 < 3) continue;
      let aWins = 0, bWins = 0;
      for (let s = 0; s < 12; s++) {
        const px = x0 + Math.abs(Math.sin(s * 12.9898 + i * 78.233)) % 1 * (x1 - x0);
        const py = y0 + Math.abs(Math.sin(s * 39.425 + j * 11.135)) % 1 * (y1 - y0);
        const ga = agree(a, px, py), gb = agree(b, px, py);
        if (ga == null || gb == null) continue;
        if (ga > gb + 400) aWins++; else if (gb > ga + 400) bWins++;
      }
      if (aWins > bWins + 2) wins.set(a.region.id, wins.get(a.region.id) + 1);
      else if (bWins > aWins + 2) wins.set(b.region.id, wins.get(b.region.id) + 1);
    }
    // frontness = win count; ties broken by size (big → back)
    const order = items.slice().sort((p, q) =>
      (wins.get(p.region.id) - wins.get(q.region.id)) || (q.w * q.h - p.w * p.h));
    const map = new Map();
    order.forEach((it, i) => map.set(it.region.id, i));
    return map;
  },

  /** Score-weighted-median global scale from the K largest parts. */
  estimateScale(ctx, regions, onProgress) {
    const bboxArea = (r) => {
      const p = r.polygon; if (!p || p.length < 3) return 0;
      let mnx = 1e9, mny = 1e9, mxx = -1e9, mxy = -1e9;
      for (const q of p) { if (q.x < mnx) mnx = q.x; if (q.x > mxx) mxx = q.x; if (q.y < mny) mny = q.y; if (q.y > mxy) mxy = q.y; }
      return (mxx - mnx) * (mxy - mny);
    };
    const cands = regions.slice().sort((a, b) => bboxArea(b) - bboxArea(a)).slice(0, 6);
    const gs = [];
    for (let g = 0.55; g <= 1.35; g += 0.08) gs.push(+g.toFixed(3));
    const votes = [];
    let done = 0;
    for (const r of cands) {
      let bestG = null, bestS = -2;
      for (const g of gs) {
        const m = this.match(ctx, r, g, { topK: 1, fine: false, scaleSweep: [1] });
        if (m.length && m[0].score > bestS) { bestS = m[0].score; bestG = g; }
      }
      if (bestG != null) votes.push({ g: bestG, s: Math.max(0.01, bestS) });
      onProgress?.(++done / cands.length);
    }
    if (!votes.length) return 1;
    votes.sort((a, b) => a.g - b.g);
    let acc = 0; const half = votes.reduce((t, v) => t + v.s, 0) / 2;
    for (const v of votes) { acc += v.s; if (acc >= half) return v.g; }
    return votes[votes.length - 1].g;
  },
};
