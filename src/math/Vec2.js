export class Vec2 {
  constructor(x = 0, y = 0) { this.x = x; this.y = y; }

  static from(o) { return new Vec2(o.x, o.y); }
  static add(a, b) { return new Vec2(a.x + b.x, a.y + b.y); }
  static sub(a, b) { return new Vec2(a.x - b.x, a.y - b.y); }
  static scale(v, s) { return new Vec2(v.x * s, v.y * s); }
  static dot(a, b) { return a.x * b.x + a.y * b.y; }
  static distance(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  static length(v) { return Math.hypot(v.x, v.y); }
  static normalize(v) {
    const l = Vec2.length(v);
    return l > 1e-9 ? new Vec2(v.x / l, v.y / l) : new Vec2(0, 0);
  }
  static lerp(a, b, t) { return new Vec2(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t); }

  /** Minimum distance from point p to segment (a, b). Returns { dist, t } */
  static pointSegmentDist(p, a, b) {
    const ab = Vec2.sub(b, a);
    const ap = Vec2.sub(p, a);
    const len2 = Vec2.dot(ab, ab);
    if (len2 < 1e-12) return { dist: Vec2.distance(p, a), t: 0 };
    const t = Math.max(0, Math.min(1, Vec2.dot(ap, ab) / len2));
    const proj = new Vec2(a.x + ab.x * t, a.y + ab.y * t);
    return { dist: Vec2.distance(p, proj), t };
  }

  /** Point-in-polygon (ray cast). poly = [{x,y},...] */
  static pointInPolygon(p, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, yi = poly[i].y;
      const xj = poly[j].x, yj = poly[j].y;
      const intersect = ((yi > p.y) !== (yj > p.y)) &&
        (p.x < (xj - xi) * (p.y - yi) / (yj - yi) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }
}
