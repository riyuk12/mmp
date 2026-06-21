import { getGL } from './context.js';

/**
 * Manages a simple 6-vertex quad VAO/VBO for the atlas background.
 * Positions cover (0,0)→(atlasW, atlasH) in world space.
 * UVs cover (0,0)→(1,1).
 * Attribute layout: [x, y, u, v] — STRIDE=16, attrib 0=position, attrib 1=uv.
 */
const STRIDE = 16; // 4 floats × 4 bytes

export class BackgroundBuffer {
  constructor() {
    const gl = getGL();
    this.vao = gl.createVertexArray();
    this.vbo = gl.createBuffer();
    this._ready = false;
    this._atlasW = 0;
    this._atlasH = 0;

    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.enableVertexAttribArray(0); // a_position
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, STRIDE, 0);
    gl.enableVertexAttribArray(1); // a_uv
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, STRIDE, 8);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  /** Call when the atlas is loaded or its dimensions change. */
  resize(atlasW, atlasH) {
    if (this._atlasW === atlasW && this._atlasH === atlasH) return;
    this._atlasW = atlasW;
    this._atlasH = atlasH;

    const w = atlasW, h = atlasH;
    // Two CCW triangles forming a full-atlas quad
    // Triangle 1: (0,0), (w,0), (w,h)
    // Triangle 2: (0,0), (w,h), (0,h)
    const data = new Float32Array([
    //   x    y    u    v
        0,   0,   0,   0,
        w,   0,   1,   0,
        w,   h,   1,   1,
        0,   0,   0,   0,
        w,   h,   1,   1,
        0,   h,   0,   1,
    ]);

    const gl = getGL();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    this._ready = true;
  }

  draw() {
    if (!this._ready) return;
    const gl = getGL();
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(null);
  }

  destroy() {
    const gl = getGL();
    gl.deleteVertexArray(this.vao);
    gl.deleteBuffer(this.vbo);
  }
}
