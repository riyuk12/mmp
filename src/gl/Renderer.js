import { getGL, getCanvas } from './context.js';
import { ShaderProgram } from './ShaderProgram.js';
import { bindAtlas, hasAtlas } from './TextureManager.js';
import { BoneGizmoBuffer } from './BoneGizmoBuffer.js';
import { BackgroundBuffer } from './BackgroundBuffer.js';
import { Mat3 } from '../math/Mat3.js';
import { ProjectState } from '../state/ProjectState.js';
import { SelectionState } from '../state/SelectionState.js';
import { EventBus } from '../utils/EventBus.js';
import { DEBUG, shouldLogFrame, mat3Summary } from '../utils/debug.js';

import meshVertSrc from './shaders/mesh.vert.glsl?raw';
import meshFragSrc from './shaders/mesh.frag.glsl?raw';
import boneVertSrc from './shaders/bone.vert.glsl?raw';
import boneFragSrc from './shaders/bone.frag.glsl?raw';
import bgVertSrc   from './shaders/bg.vert.glsl?raw';
import bgFragSrc   from './shaders/bg.frag.glsl?raw';

export class Renderer {
  constructor(mouseHandler) {
    this.mouse = mouseHandler;
    const gl = getGL();

    // Mesh shader — attrib locations bound before link via opts
    this.meshProg = new ShaderProgram(meshVertSrc, meshFragSrc, {
      attribs: { a_position: 0, a_uv: 1, a_boneIndices: 2, a_boneWeights: 3 },
    });
    // Bone gizmo shader
    this.boneProg = new ShaderProgram(boneVertSrc, boneFragSrc, {
      attribs: { a_position: 0 },
    });
    // Atlas background shader (simple textured quad, no bones)
    this.bgProg = new ShaderProgram(bgVertSrc, bgFragSrc, {
      attribs: { a_position: 0, a_uv: 1 },
    });

    this.gizmoBuffer = new BoneGizmoBuffer();
    this.bgBuffer    = new BackgroundBuffer();
    this._frameNumber = 0;

    // When atlas loads, resize the background quad
    EventBus.on('atlas:changed', () => {
      const { width, height } = ProjectState.project.atlas;
      if (width > 0 && height > 0) this.bgBuffer.resize(width, height);
    });
  }

  /** Called each RAF frame */
  render(showBones = true) {
    const gl = getGL();
    const canvas = getCanvas();
    const w = canvas.width, h = canvas.height;
    this._frameNumber++;
    const logThisFrame = shouldLogFrame();
    if (logThisFrame) {
      console.log(`[mmp:frame] n=${this._frameNumber} showBones=${!!showBones}`);
    }

    gl.viewport(0, 0, w, h);
    gl.clearColor(0.13, 0.13, 0.13, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // Always compute matrices (needed even if no atlas yet)
    const proj = Mat3.ortho(w, h);
    const view = Mat3.multiply(
      Mat3.translate(this.mouse.panX, this.mouse.panY),
      Mat3.scale(this.mouse.zoom, this.mouse.zoom),
    );

    if (!hasAtlas()) return;

    bindAtlas(0);

    // ── 1. Background: full atlas quad ────────────────────────────────────
    this.bgProg.use();
    gl.uniform1i(this.bgProg.uniform('u_atlas'), 0);
    gl.uniformMatrix3fv(this.bgProg.uniform('u_proj'), false, proj);
    gl.uniformMatrix3fv(this.bgProg.uniform('u_view'), false, view);
    this.bgBuffer.draw();

    // ── 2. Region meshes on top ───────────────────────────────────────────
    const { hierarchy } = ProjectState;
    hierarchy.updateAll();
    const skinPalette = hierarchy.buildSkinPalette();

    if (logThisFrame) {
      // Print up to 8 entries of the palette by bone (index → name).
      const idToName = new Map();
      for (const [id, node] of hierarchy.nodes) idToName.set(id, node.name);
      const indexToName = new Map();
      for (const [id, idx] of hierarchy.indexMap) {
        if (idx < 8) indexToName.set(idx, idToName.get(id) ?? '<?>');
      }
      const slots = Math.min(8, hierarchy.nodes.size);
      for (let i = 0; i < slots; i++) {
        const off = i * 9;
        const slice = skinPalette.subarray(off, off + 9);
        const name = indexToName.get(i) ?? '<empty>';
        console.log(`[mmp:palette] bone${i} name=${name} skin=${mat3Summary(slice)}`);
      }
    }

    this.meshProg.use();
    gl.uniform1i(this.meshProg.uniform('u_atlas'), 0);
    gl.uniform1f(this.meshProg.uniform('u_alpha'), 1.0);
    gl.uniformMatrix3fv(this.meshProg.uniform('u_proj'), false, proj);
    gl.uniformMatrix3fv(this.meshProg.uniform('u_view'), false, view);
    gl.uniformMatrix3fv(this.meshProg.uniform('u_bones[0]'), false, skinPalette);

    const regions = [...ProjectState.project.regions].sort((a, b) => a.drawOrder - b.drawOrder);
    for (const region of regions) {
      const buf = ProjectState.meshBuffers.get(region.id);
      if (buf) {
        if (logThisFrame) {
          console.log(
            `[mmp:draw] region=${region.id} indexCount=${buf.indexCount} ` +
            `attribs=${buf._vertexCount ?? '?'} vbo=${buf._vboSize ?? '?'}`
          );
        }
        buf.draw();
      }
    }

    // ── 3. Bone gizmos ────────────────────────────────────────────────────
    if (showBones && hierarchy.nodes.size > 0) {
      this._drawBoneGizmos(proj, view);
    }
  }

  _drawBoneGizmos(proj, view) {
    const gl = getGL();
    this.boneProg.use();
    gl.uniformMatrix3fv(this.boneProg.uniform('u_proj'), false, proj);
    gl.uniformMatrix3fv(this.boneProg.uniform('u_view'), false, view);

    const { hierarchy } = ProjectState;
    const selectedBoneId = SelectionState.boneId;

    const lines = [];
    const tips = [];
    for (const [, node] of hierarchy.nodes) {
      const o = node.worldOrigin();
      const t = node.worldTip();
      lines.push(o.x, o.y, t.x, t.y);
      tips.push(t.x, t.y);
    }

    if (lines.length >= 4) {
      this.gizmoBuffer.upload(lines);
      gl.uniform4f(this.boneProg.uniform('u_color'), 0.9, 0.65, 0.2, 0.85);
      this.gizmoBuffer.drawLines(lines.length / 2);
    }

    if (tips.length >= 2) {
      this.gizmoBuffer.upload(tips);
      gl.uniform4f(this.boneProg.uniform('u_color'), 1, 0.85, 0.3, 1);
      this.gizmoBuffer.drawPoints(tips.length / 2);
    }

    if (selectedBoneId) {
      const node = hierarchy.getBone(selectedBoneId);
      if (node) {
        const o = node.worldOrigin();
        const t = node.worldTip();
        this.gizmoBuffer.upload([o.x, o.y, t.x, t.y]);
        gl.uniform4f(this.boneProg.uniform('u_color'), 1, 1, 0.3, 1);
        this.gizmoBuffer.drawLines(2);
      }
    }
  }
}
