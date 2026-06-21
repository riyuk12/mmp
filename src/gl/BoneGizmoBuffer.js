import { getGL } from './context.js';

/**
 * Dynamic line buffer for rendering bone gizmos.
 * Rebuilt each frame from current bone world matrices.
 */
export class BoneGizmoBuffer {
  constructor() {
    const gl = getGL();
    this.vao = gl.createVertexArray();
    this.vbo = gl.createBuffer();
    this._points = [];

    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    gl.bindVertexArray(null);
  }

  /** @param {Float32Array|number[]} points - flat [x0,y0, x1,y1, ...] */
  upload(points) {
    const gl = getGL();
    this._points = points;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(points), gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  drawLines(count) {
    if (count < 2) return;
    const gl = getGL();
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.LINES, 0, count);
    gl.bindVertexArray(null);
  }

  drawPoints(count) {
    if (count < 1) return;
    const gl = getGL();
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.POINTS, 0, count);
    gl.bindVertexArray(null);
  }
}
