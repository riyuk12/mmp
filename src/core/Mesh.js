import earcut from 'earcut';
import Delaunator from 'delaunator';
import { createVertex } from '../data/schema.js';
import { Vec2 } from '../math/Vec2.js';

/**
 * Helpers for mesh triangulation and UV computation.
 */
export class MeshHelper {
  /**
   * Build mesh vertices + indices from a polygon defined in atlas pixel space.
   * UVs are computed from atlas dimensions.
   */
  static fromPolygon(polygon, atlasW, atlasH) {
    const vertices = polygon.map(p =>
      createVertex(p.x, p.y, p.x / atlasW, p.y / atlasH)
    );
    const flat = polygon.flatMap(p => [p.x, p.y]);
    const indices = earcut(flat);
    return { vertices, indices };
  }

  /**
   * Add an interior point to a mesh and re-triangulate.
   * polygon: [{x,y},...] — boundary ring (atlas pixel)
   * interior: [{x,y},...] — interior points
   */
  static triangulateWithInterior(polygon, interior, atlasW, atlasH) {
    const allPts = [...polygon, ...interior];
    const vertices = allPts.map(p =>
      createVertex(p.x, p.y, p.x / atlasW, p.y / atlasH)
    );
    const flat = allPts.flatMap(p => [p.x, p.y]);
    // earcut: first polygon.length vertices are the outer ring
    const holeIndices = polygon.length > 0 ? [] : [];
    const indices = earcut(flat, holeIndices.length ? holeIndices : undefined);
    return { vertices, indices };
  }

  /**
   * Build a denser mesh by sampling an interior grid inside the polygon and
   * Delaunay-triangulating the combined (boundary + interior) point set.
   * Triangles whose centroid falls outside the polygon are filtered out, so
   * concavities are respected for moderately non-convex shapes.
   *
   * @param {{x,y}[]} polygon  boundary ring in atlas pixel space
   * @param {number}  atlasW
   * @param {number}  atlasH
   * @param {{gridSpacing?:number}} opts
   * @returns {{vertices, indices}}
   */
  static fromPolygonWithDensity(polygon, atlasW, atlasH, { gridSpacing = 24 } = {}) {
    if (polygon.length < 3) {
      return MeshHelper.fromPolygon(polygon, atlasW, atlasH);
    }

    // AABB
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of polygon) {
      if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    }

    const halfSpacing = gridSpacing / 2;
    const interior = [];

    // Step grid across AABB, keep points strictly inside polygon and not too
    // close to any boundary vertex (avoids degenerate slivers).
    const startX = Math.ceil(minX / gridSpacing) * gridSpacing;
    const startY = Math.ceil(minY / gridSpacing) * gridSpacing;
    for (let y = startY; y <= maxY; y += gridSpacing) {
      for (let x = startX; x <= maxX; x += gridSpacing) {
        const pt = { x, y };
        if (!Vec2.pointInPolygon(pt, polygon)) continue;
        let tooClose = false;
        for (const b of polygon) {
          const dx = b.x - x, dy = b.y - y;
          if (dx * dx + dy * dy < halfSpacing * halfSpacing) { tooClose = true; break; }
        }
        if (tooClose) continue;
        interior.push(pt);
      }
    }

    const allPts = [...polygon, ...interior];

    // Need at least 3 points for Delaunator
    if (allPts.length < 3) {
      return MeshHelper.fromPolygon(polygon, atlasW, atlasH);
    }

    const vertices = allPts.map(p =>
      createVertex(p.x, p.y, p.x / atlasW, p.y / atlasH)
    );

    // Delaunator wants a flat coord array [x0,y0,x1,y1,...].
    const coords = new Float64Array(allPts.length * 2);
    for (let i = 0; i < allPts.length; i++) {
      coords[i * 2]     = allPts[i].x;
      coords[i * 2 + 1] = allPts[i].y;
    }
    const delaunay = new Delaunator(coords);
    const tris = delaunay.triangles;

    // Filter triangles whose centroid lies outside polygon — gives a
    // constrained-Delaunay-ish result that respects the boundary.
    const indices = [];
    for (let i = 0; i < tris.length; i += 3) {
      const a = tris[i], b = tris[i + 1], c = tris[i + 2];
      const cx = (allPts[a].x + allPts[b].x + allPts[c].x) / 3;
      const cy = (allPts[a].y + allPts[b].y + allPts[c].y) / 3;
      if (!Vec2.pointInPolygon({ x: cx, y: cy }, polygon)) continue;
      indices.push(a, b, c);
    }

    // Safety fallback: if filter killed everything (very thin polygon, etc.),
    // fall back to plain boundary earcut so we never ship an empty mesh.
    if (indices.length === 0) {
      return MeshHelper.fromPolygon(polygon, atlasW, atlasH);
    }

    return { vertices, indices };
  }
}
