import { ProjectState } from '../state/ProjectState.js';
import { Mat3 } from '../math/Mat3.js';

/**
 * Per-triangle affine warp: maps a source triangle in the atlas bitmap
 * to a destination triangle on the compose canvas.
 *
 * Uses ctx.setTransform + clip to achieve texture-correct affine mapping.
 * Math: solve the 3x3 linear system S*T = D for the 2×3 affine matrix T,
 * where S = source points (atlas px), D = dest points (canvas px).
 */
function drawTexturedTriangle(
  ctx, bitmap,
  sx0, sy0, sx1, sy1, sx2, sy2,   // source coords in atlas bitmap (px)
  dx0, dy0, dx1, dy1, dx2, dy2    // dest coords on compose canvas (px)
) {
  const denom = sx0*(sy1-sy2) + sx1*(sy2-sy0) + sx2*(sy0-sy1);
  if (Math.abs(denom) < 1e-8) return; // degenerate triangle
  const inv = 1 / denom;

  // Forward affine coefficients: ctx.setTransform(a,b,c,d,e,f)
  // maps bitmap pixel (px,py) → canvas pixel (a*px+c*py+e, b*px+d*py+f)
  const a = (dx0*(sy1-sy2) + dx1*(sy2-sy0) + dx2*(sy0-sy1)) * inv;
  const c = (dx0*(sx2-sx1) + dx1*(sx0-sx2) + dx2*(sx1-sx0)) * inv;
  const e = (dx0*(sx1*sy2-sx2*sy1) + dx1*(sx2*sy0-sx0*sy2) + dx2*(sx0*sy1-sx1*sy0)) * inv;
  const b = (dy0*(sy1-sy2) + dy1*(sy2-sy0) + dy2*(sy0-sy1)) * inv;
  const d = (dy0*(sx2-sx1) + dy1*(sx0-sx2) + dy2*(sx1-sx0)) * inv;
  const f = (dy0*(sx1*sy2-sx2*sy1) + dy1*(sx2*sy0-sx0*sy2) + dy2*(sx0*sy1-sx1*sy0)) * inv;

  ctx.save();
  // Clip to destination triangle to prevent bleeding outside
  ctx.beginPath();
  ctx.moveTo(dx0, dy0); ctx.lineTo(dx1, dy1); ctx.lineTo(dx2, dy2);
  ctx.closePath();
  ctx.clip();
  // Apply forward transform and draw entire bitmap (clip restricts visible area)
  ctx.setTransform(a, b, c, d, e, f);
  ctx.drawImage(bitmap, 0, 0);
  ctx.restore();
}

export class ComposeRenderer {
  /**
   * Apply compositeTransform (pivot-based TRS) to a local position.
   * The pivot is (t.x, t.y) in atlas-space coords.
   * Pipeline: offset from pivot → scale → rotate → translate back to pivot.
   */
  /**
   * Apply compositeTransform (pivot-based TRS + translation offset) to a local position.
   * pivot = (t.x + t.anchorOffsetX, t.y + t.anchorOffsetY) — rotation/scale center.
   * result = rotate_scale(lp - pivot) + pivot + (t.dx, t.dy)
   *
   * Optional parentMat (group-chain world Mat3) is left-multiplied onto the result,
   * realizing object/group parenting. Defaults to null → byte-identical to the
   * pre-4.0 path, so existing zero-arg callers are unaffected.
   */
  applyTransform(t, lp, parentMat = null) {
    const pivotX = t.x + (t.anchorOffsetX ?? 0);
    const pivotY = t.y + (t.anchorOffsetY ?? 0);
    const lx = (lp.x - pivotX) * t.scaleX;
    const ly = (lp.y - pivotY) * t.scaleY;
    const cos = Math.cos(t.rotation), sin = Math.sin(t.rotation);
    const w = {
      x: cos * lx - sin * ly + pivotX + (t.dx ?? 0),
      y: sin * lx + cos * ly + pivotY + (t.dy ?? 0),
    };
    if (!parentMat) return w;                          // identical to today
    return Mat3.transformPoint(parentMat, w.x, w.y);   // group chain left-multiplied
  }

  render(ctx, viewport) {
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    this._drawCheckerboard(ctx);

    const bitmap = ProjectState.atlasBitmap;
    if (!bitmap) return;

    const oh = ProjectState.objectHierarchy;   // present always (constructed in ProjectState)
    const regions = [...ProjectState.project.regions]
      .sort((a, b) => a.drawOrder - b.drawOrder);

    for (const region of regions) {
      if (!region.compositeTransform || !region.compositeVertexPositions) continue;
      if (!region.mesh.indices.length) continue;
      if (region.isVisible === false) continue;                 // existing intent, now explicit
      if (oh && !oh.isRegionVisible(region)) continue;          // group visibility cascade

      const parentMat = oh ? oh.worldMatrixForRegion(region) : null;   // null = ungrouped = today
      const alpha = (region.opacity ?? 1) * (oh ? oh.opacityForRegion(region) : 1);

      if (alpha >= 1) {
        this._renderRegion(ctx, bitmap, region, viewport, parentMat);
      } else if (alpha > 0) {
        ctx.save();
        ctx.globalAlpha = alpha;
        this._renderRegion(ctx, bitmap, region, viewport, parentMat);
        ctx.restore();
      } // alpha <= 0 → skip entirely
    }
  }

  _renderRegion(ctx, bitmap, region, viewport, parentMat = null) {
    const t   = region.compositeTransform;
    const cvp = region.compositeVertexPositions;
    const { vertices, indices } = region.mesh;

    for (let i = 0; i < indices.length; i += 3) {
      const i0 = indices[i], i1 = indices[i+1], i2 = indices[i+2];
      const v0 = vertices[i0], v1 = vertices[i1], v2 = vertices[i2];
      const cp0 = cvp[i0], cp1 = cvp[i1], cp2 = cvp[i2];
      if (!v0 || !v1 || !v2 || !cp0 || !cp1 || !cp2) continue;

      // Source coords: atlas px from UV
      const sx0 = v0.uv.u * bitmap.width,  sy0 = v0.uv.v * bitmap.height;
      const sx1 = v1.uv.u * bitmap.width,  sy1 = v1.uv.v * bitmap.height;
      const sx2 = v2.uv.u * bitmap.width,  sy2 = v2.uv.v * bitmap.height;

      // World coords then screen coords (drawTexturedTriangle expects screen coords)
      const w0 = this.applyTransform(t, cp0, parentMat);
      const w1 = this.applyTransform(t, cp1, parentMat);
      const w2 = this.applyTransform(t, cp2, parentMat);
      const d0 = viewport.worldToScreen(w0.x, w0.y);
      const d1 = viewport.worldToScreen(w1.x, w1.y);
      const d2 = viewport.worldToScreen(w2.x, w2.y);

      drawTexturedTriangle(
        ctx, bitmap,
        sx0, sy0, sx1, sy1, sx2, sy2,
        d0.x, d0.y, d1.x, d1.y, d2.x, d2.y
      );
    }
  }

  _drawCheckerboard(ctx) {
    const sq = 16;
    const w = ctx.canvas.width, h = ctx.canvas.height;
    for (let gy = 0; gy * sq < h; gy++) {
      for (let gx = 0; gx * sq < w; gx++) {
        ctx.fillStyle = (gx + gy) % 2 === 0 ? '#1e1e1e' : '#181818';
        ctx.fillRect(gx * sq, gy * sq, sq, sq);
      }
    }
  }
}
