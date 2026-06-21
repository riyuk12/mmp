import { BoneNode } from './Bone.js';
import { Mat3 } from '../math/Mat3.js';
import { Vec2 } from '../math/Vec2.js';
import { DEBUG, mat3Summary } from '../utils/debug.js';

const HIT_SCREEN_PX = 10;

export class BoneHierarchy {
  constructor() {
    /** @type {Map<string, BoneNode>} */
    this.nodes = new Map();
    /** @type {BoneNode[]} root bones (parentId === null) */
    this.roots = [];
    /** Palette index for each bone id */
    this.indexMap = new Map();
  }

  /** Rebuild hierarchy from flat bone data array */
  rebuild(bonesData) {
    this.nodes.clear();
    this.roots = [];
    this.indexMap.clear();

    // Create nodes
    for (let i = 0; i < bonesData.length; i++) {
      const node = new BoneNode(bonesData[i]);
      this.nodes.set(node.id, node);
      this.indexMap.set(node.id, i);
    }

    // Wire up children
    for (const [, node] of this.nodes) {
      if (node.parentId && this.nodes.has(node.parentId)) {
        this.nodes.get(node.parentId).children.push(node);
      } else {
        this.roots.push(node);
      }
    }
  }

  /** DFS world matrix update — call once per frame before rendering */
  updateAll() {
    const identity = Mat3.identity();
    for (const root of this.roots) {
      this._updateNode(root, identity);
    }
  }

  _updateNode(node, parentWorld) {
    const local = node.computeLocal();
    node.worldMatrix = Mat3.multiply(parentWorld, local);
    for (const child of node.children) {
      this._updateNode(child, node.worldMatrix);
    }
  }

  /** Capture current pose as rest pose for all bones */
  captureRestPose() {
    for (const [, node] of this.nodes) {
      node.captureRestPose();
    }
    if (DEBUG.enabled) {
      for (const [, node] of this.nodes) {
        console.log(
          `[mmp:rest] bone=${node.name} ` +
          `worldMatrix=${mat3Summary(node.worldMatrix)} ` +
          `inverseRestMatrix=${mat3Summary(node.inverseRestMatrix)}`
        );
      }
    }
  }

  /**
   * Build the skinning palette (64 mat3s as Float32Array of 576 floats).
   * skinMat[b] = worldCurrent[b] * inverseRest[b]   (or identity if no rest)
   */
  buildSkinPalette() {
    const palette = new Float32Array(64 * 9);
    // Fill all slots with identity first
    for (let i = 0; i < 64; i++) {
      palette.set(Mat3.identity(), i * 9);
    }
    for (const [id, node] of this.nodes) {
      const idx = this.indexMap.get(id);
      if (idx === undefined || idx >= 64) continue;
      let skin;
      if (node.inverseRestMatrix) {
        skin = Mat3.multiply(node.worldMatrix, node.inverseRestMatrix);
      } else {
        skin = node.worldMatrix;
      }
      palette.set(skin, idx * 9);
    }
    return palette;
  }

  /**
   * Hit test: find the bone whose line segment (origin→tip) is within
   * HIT_SCREEN_PX / viewZoom of worldPos.
   */
  boneAtPoint(worldX, worldY, viewZoom) {
    const p = { x: worldX, y: worldY };
    const threshold = HIT_SCREEN_PX / viewZoom;
    let best = null;
    let bestDist = Infinity;

    for (const [, node] of this.nodes) {
      const origin = node.worldOrigin();
      const tip = node.worldTip();
      const { dist } = Vec2.pointSegmentDist(p, origin, tip);
      if (dist < threshold && dist < bestDist) {
        bestDist = dist;
        best = node;
      }
    }
    return best;
  }

  getBone(id) { return this.nodes.get(id); }

  getParentNode(id) {
    const node = this.nodes.get(id);
    if (!node || !node.parentId) return null;
    return this.nodes.get(node.parentId) ?? null;
  }

  /** Update a bone's local transform (from inspector or animation) */
  setBoneTransform(id, props) {
    const node = this.nodes.get(id);
    if (!node) return;

    if (DEBUG.enabled) {
      const localBefore = { ...node.localTransform };
      const worldBefore = new Float32Array(node.worldMatrix);

      Object.assign(node.localTransform, props);

      const localAfter = { ...node.localTransform };
      // Recompute this node's worldMatrix using its parent's current worldMatrix.
      const parentWorld = node.parentId && this.nodes.get(node.parentId)
        ? this.nodes.get(node.parentId).worldMatrix
        : Mat3.identity();
      const worldAfter = Mat3.multiply(parentWorld, node.computeLocal());

      const fmtTRS = (t) =>
        `{x:${(+t.x).toFixed(4)},y:${(+t.y).toFixed(4)},` +
        `rot:${(+t.rotation).toFixed(4)},` +
        `sx:${(+t.scaleX).toFixed(4)},sy:${(+t.scaleY).toFixed(4)}}`;

      console.log(
        `[mmp:pose] bone=${node.name} ` +
        `localBefore=${fmtTRS(localBefore)} localAfter=${fmtTRS(localAfter)}`
      );
      console.log(
        `[mmp:pose-world] worldBefore=${mat3Summary(worldBefore)} ` +
        `worldAfter=${mat3Summary(worldAfter)}`
      );
      return;
    }

    Object.assign(node.localTransform, props);
  }
}
