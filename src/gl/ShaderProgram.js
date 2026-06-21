import { getGL } from './context.js';

export class ShaderProgram {
  /**
   * @param {string} vertSrc
   * @param {string} fragSrc
   * @param {{ attribs?: Record<string, number> }} opts
   *   opts.attribs: map of attribute name → location, bound before linking.
   */
  constructor(vertSrc, fragSrc, opts = {}) {
    const gl = getGL();
    const vert = compile(gl, gl.VERTEX_SHADER, vertSrc);
    const frag = compile(gl, gl.FRAGMENT_SHADER, fragSrc);
    this.program = link(gl, vert, frag, opts.attribs ?? {});
    this._uniformCache = new Map();
    this._attribCache = new Map();
  }

  use() {
    getGL().useProgram(this.program);
  }

  uniform(name) {
    if (!this._uniformCache.has(name)) {
      this._uniformCache.set(name, getGL().getUniformLocation(this.program, name));
    }
    return this._uniformCache.get(name);
  }

  attrib(name) {
    if (!this._attribCache.has(name)) {
      this._attribCache.set(name, getGL().getAttribLocation(this.program, name));
    }
    return this._attribCache.get(name);
  }
}

function compile(gl, type, src) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Shader compile error:\n${log}`);
  }
  return shader;
}

function link(gl, vert, frag, attribs = {}) {
  const prog = gl.createProgram();
  gl.attachShader(prog, vert);
  gl.attachShader(prog, frag);
  // Bind attribute locations BEFORE linking
  for (const [name, loc] of Object.entries(attribs)) {
    gl.bindAttribLocation(prog, loc, name);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog);
    gl.deleteProgram(prog);
    throw new Error(`Shader link error:\n${log}`);
  }
  gl.deleteShader(vert);
  gl.deleteShader(frag);
  return prog;
}
