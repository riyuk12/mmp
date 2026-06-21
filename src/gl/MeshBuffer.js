import { getGL } from './context.js';
import { DEBUG } from '../utils/debug.js';

/**
 * Manages VAO/VBO/EBO for one Region's mesh.
 *
 * VBO interleave (48 bytes per vertex):
 *   [x, y,   u, v,   b0,b1,b2,b3,   w0,w1,w2,w3]
 *   float32×2, float32×2, float32×4, float32×4
 */
const STRIDE = 12 * 4; // 12 floats × 4 bytes

export class MeshBuffer {
  constructor() {
    const gl = getGL();
    this.vao = gl.createVertexArray();
    this.vbo = gl.createBuffer();
    this.ebo = gl.createBuffer();
    this.indexCount = 0;
  }

  /**
   * Upload mesh data to GPU.
   * @param {object} region   - { mesh: { vertices: [{pos,uv},...], indices:[...] } }
   * @param {object} skin     - regionBindings[region.id]: { vertexId: [{boneId,weight},...] }
   * @param {Map}    boneMap  - boneId → integer palette index
   */
  upload(region, skin, boneMap) {
    const gl = getGL();
    const { vertices, indices } = region.mesh;
    if (!vertices || vertices.length === 0) return;

    const data = new Float32Array(vertices.length * 12);
    for (let i = 0; i < vertices.length; i++) {
      const v = vertices[i];
      const off = i * 12;
      data[off + 0] = v.pos.x;
      data[off + 1] = v.pos.y;
      data[off + 2] = v.uv.u;
      data[off + 3] = v.uv.v;

      // Bone influences
      const influences = skin?.[v.id] ?? [];
      const bi = [0, 0, 0, 0];
      const bw = [1, 0, 0, 0]; // default: bone 0 (identity) weight 1

      if (influences.length > 0) {
        for (let k = 0; k < Math.min(4, influences.length); k++) {
          bi[k] = boneMap?.get(influences[k].boneId) ?? 0;
          bw[k] = influences[k].weight;
        }
      }
      data[off + 4] = bi[0]; data[off + 5] = bi[1]; data[off + 6] = bi[2]; data[off + 7] = bi[3];
      data[off + 8] = bw[0]; data[off + 9] = bw[1]; data[off + 10] = bw[2]; data[off + 11] = bw[3];
    }

    gl.bindVertexArray(this.vao);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);

    // a_position (location 0)
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, STRIDE, 0);
    // a_uv (location 1)
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, STRIDE, 8);
    // a_boneIndices (location 2)
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, STRIDE, 16);
    // a_boneWeights (location 3)
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 4, gl.FLOAT, false, STRIDE, 32);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ebo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.DYNAMIC_DRAW);
    this.indexCount = indices.length;
    this._vboSize = data.byteLength;
    this._vertexCount = vertices.length;

    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    if (DEBUG.enabled) {
      const regionId = region.id ?? '<no-id>';
      console.log(`[mmp:mesh] regionId=${regionId} verts=${vertices.length} indices=${indices.length}`);

      // Weight distribution: boneIdx (palette) → count of vertices
      const dist = {};
      for (let i = 0; i < vertices.length; i++) {
        const v = vertices[i];
        const influences = skin?.[v.id] ?? [];
        if (influences.length > 0) {
          for (let k = 0; k < Math.min(4, influences.length); k++) {
            const inf = influences[k];
            if (!inf || inf.weight === 0) continue;
            const idx = boneMap?.get(inf.boneId);
            const key = idx === undefined ? `boneId:${inf.boneId}` : `idx:${idx}`;
            dist[key] = (dist[key] ?? 0) + 1;
          }
        } else {
          dist['idx:0(default)'] = (dist['idx:0(default)'] ?? 0) + 1;
        }
      }
      console.log(`[mmp:weights] regionId=${regionId} distribution=${JSON.stringify(dist)}`);

      const nShow = Math.min(3, vertices.length);
      for (let i = 0; i < nShow; i++) {
        const off = i * 12;
        console.log(
          `[mmp:vert${i}] pos=[${data[off].toFixed(4)},${data[off+1].toFixed(4)}] ` +
          `uv=[${data[off+2].toFixed(4)},${data[off+3].toFixed(4)}] ` +
          `boneIdx=[${data[off+4]},${data[off+5]},${data[off+6]},${data[off+7]}] ` +
          `boneW=[${data[off+8].toFixed(4)},${data[off+9].toFixed(4)},${data[off+10].toFixed(4)},${data[off+11].toFixed(4)}]`
        );
      }
    }
  }

  draw() {
    if (this.indexCount === 0) return;
    const gl = getGL();
    gl.bindVertexArray(this.vao);
    gl.drawElements(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
  }

  destroy() {
    const gl = getGL();
    gl.deleteVertexArray(this.vao);
    gl.deleteBuffer(this.vbo);
    gl.deleteBuffer(this.ebo);
  }
}
