import { getGL } from './context.js';
import { DEBUG } from '../utils/debug.js';

/**
 * Atlas texture upload + scratch-canvas pool.
 *
 * P003/P004 (`docs/07a-risks-platform.md`): `createImageBitmap` allocates
 * GPU-backed memory invisible to the JS GC. `bitmap.close()` is largely a
 * no-op on iPadOS ≤ 17 (WebKit bug 229825, fixed late 2024) but it costs
 * nothing on platforms where it doesn't release.
 *
 * Today `ProjectState.atlasBitmap` is retained outside this module for
 * `ComposeRenderer`, `RegionPreview`, `serializer`, and `Persistence`'s
 * blob re-encode. So we cannot close the bitmap we just uploaded. What
 * we CAN do is track the previously-uploaded bitmap and close it when a
 * new one supersedes it — the old one is no longer referenced by GL,
 * and (once `ProjectState.atlasBitmap` is reassigned in main.js right
 * after this call) no longer referenced by the app either.
 *
 *   Future-work note: once `ComposeRenderer` and `RegionPreview` learn
 *   to draw from a cached blob or the GL texture rather than the
 *   ImageBitmap, we can close the bitmap immediately after upload. For
 *   now the supersession-close pattern below is the conservative fix.
 */

let atlasTexture = null;
let _lastUploadedBitmap = null;

export function uploadAtlas(imageBitmap) {
  const gl = getGL();
  if (atlasTexture) gl.deleteTexture(atlasTexture);
  atlasTexture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, atlasTexture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, imageBitmap);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindTexture(gl.TEXTURE_2D, null);

  if (DEBUG.enabled) {
    let firstPixel = 'unknown';
    try {
      // Read first pixel via the shared scratch canvas — this avoids
      // allocating an OffscreenCanvas on every atlas swap.
      firstPixel = withReusableCanvas(imageBitmap.width, imageBitmap.height, (_canvas, ctx) => {
        ctx.clearRect(0, 0, imageBitmap.width, imageBitmap.height);
        ctx.drawImage(imageBitmap, 0, 0);
        const px = ctx.getImageData(0, 0, 1, 1).data;
        return `rgba(${px[0]},${px[1]},${px[2]},${px[3]})`;
      });
    } catch (_) { /* swallow */ }
    console.log(`[mmp:atlas] uploaded w=${imageBitmap.width} h=${imageBitmap.height} firstPixel=${firstPixel}`);
  }

  // Close the previously-uploaded bitmap (now orphaned by GL and replaced
  // in `ProjectState.atlasBitmap` immediately after this call returns).
  // Skip the close if the caller is re-uploading the same bitmap (e.g.
  // after `webglcontextrestored`).
  if (_lastUploadedBitmap && _lastUploadedBitmap !== imageBitmap
      && typeof _lastUploadedBitmap.close === 'function') {
    try { _lastUploadedBitmap.close(); } catch (_) { /* swallow */ }
  }
  _lastUploadedBitmap = imageBitmap;

  return atlasTexture;
}

export function bindAtlas(unit = 0) {
  const gl = getGL();
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, atlasTexture);
}

export function hasAtlas() { return atlasTexture !== null; }

// ── Reusable scratch canvas ────────────────────────────────────────────────
//
// Magic Cut / alpha-cut and similar offline rasterisation paths need a
// scratch 2D canvas. Allocating one per region produces the
// `createImageBitmap` leak pattern documented in P003. Reusing a single
// module-private canvas keeps the resident memory cost flat.
//
// Contract:
//   - `fn(canvas, ctx)` is called synchronously (or its returned promise is
//     awaited by the caller — we just return whatever `fn` returns).
//   - Callers MUST consume the canvas/ctx during `fn`; do not retain
//     references afterwards — the next caller will resize and overwrite.

let _scratchCanvas = null;

export function withReusableCanvas(width, height, fn) {
  if (!_scratchCanvas) {
    _scratchCanvas = (typeof OffscreenCanvas !== 'undefined')
      ? new OffscreenCanvas(width, height)
      : document.createElement('canvas');
  }
  if (_scratchCanvas.width !== width)  _scratchCanvas.width  = width;
  if (_scratchCanvas.height !== height) _scratchCanvas.height = height;
  const ctx = _scratchCanvas.getContext('2d');
  return fn(_scratchCanvas, ctx);
}
