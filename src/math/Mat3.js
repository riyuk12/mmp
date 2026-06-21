/**
 * 3x3 column-major matrix (Float32Array, 9 elements).
 * Layout: [m00,m10,m20, m01,m11,m21, m02,m12,m22]
 * Matches WebGL uniformMatrix3fv with transpose=false.
 *
 * For 2D homogeneous transforms:
 *   | sx*cos  -sy*sin  tx |
 *   | sx*sin   sy*cos  ty |
 *   |   0        0      1 |
 * stored column-major as:
 *   [sx*cos, sx*sin, 0,  -sy*sin, sy*cos, 0,  tx, ty, 1]
 */
export class Mat3 {
  static identity() {
    return new Float32Array([1,0,0, 0,1,0, 0,0,1]);
  }

  static fromTRS(tx, ty, r, sx = 1, sy = 1) {
    const c = Math.cos(r), s = Math.sin(r);
    return new Float32Array([
      sx * c,  sx * s, 0,
     -sy * s,  sy * c, 0,
      tx,      ty,     1,
    ]);
  }

  static translate(tx, ty) {
    return new Float32Array([1,0,0, 0,1,0, tx,ty,1]);
  }

  static scale(sx, sy) {
    return new Float32Array([sx,0,0, 0,sy,0, 0,0,1]);
  }

  static rotate(r) {
    const c = Math.cos(r), s = Math.sin(r);
    return new Float32Array([c,s,0, -s,c,0, 0,0,1]);
  }

  /** Multiply two mat3s: result = a * b */
  static multiply(a, b) {
    const r = new Float32Array(9);
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        r[col * 3 + row] =
          a[0 * 3 + row] * b[col * 3 + 0] +
          a[1 * 3 + row] * b[col * 3 + 1] +
          a[2 * 3 + row] * b[col * 3 + 2];
      }
    }
    return r;
  }

  /** Invert a mat3 (returns null if singular) */
  static invert(m) {
    const a00 = m[0], a10 = m[1], a20 = m[2];
    const a01 = m[3], a11 = m[4], a21 = m[5];
    const a02 = m[6], a12 = m[7], a22 = m[8];

    const b01 =  a22 * a11 - a12 * a21;
    const b11 = -a22 * a10 + a12 * a20;
    const b21 =  a21 * a10 - a11 * a20;

    let det = a00 * b01 + a01 * b11 + a02 * b21;
    if (Math.abs(det) < 1e-15) return null;
    det = 1 / det;

    return new Float32Array([
      b01 * det,
      b11 * det,
      b21 * det,
      (-a22 * a01 + a02 * a21) * det,
      ( a22 * a00 - a02 * a20) * det,
      (-a21 * a00 + a01 * a20) * det,
      ( a12 * a01 - a02 * a11) * det,
      (-a12 * a00 + a02 * a10) * det,
      ( a11 * a00 - a01 * a10) * det,
    ]);
  }

  /** Transform a 2D point [x,y,1] by a mat3, return {x,y} */
  static transformPoint(m, x, y) {
    return {
      x: m[0] * x + m[3] * y + m[6],
      y: m[1] * x + m[4] * y + m[7],
    };
  }

  /** Build orthographic projection matrix for 2D (Y-down).
   *  Maps (0..w, 0..h) to NDC (-1..1, 1..-1). */
  static ortho(w, h) {
    return new Float32Array([
      2/w,   0,  0,
        0, -2/h, 0,
       -1,    1,  1,
    ]);
  }
}
