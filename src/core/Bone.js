import { Mat3 } from '../math/Mat3.js';

/**
 * Runtime bone node. Augments the plain data object from schema.js
 * with computed matrices and children list.
 */
export class BoneNode {
  constructor(data) {
    this.id = data.id;
    this.name = data.name;
    this.parentId = data.parentId;
    this.localTransform = data.localTransform;
    this.length = data.length ?? 80;
    this.ikTargetBoneId = data.ikTargetBoneId ?? null;
    this.ikBendDir = data.ikBendDir ?? 1;
    this.children = [];
    this.worldMatrix = Mat3.identity();
    this.inverseRestMatrix = null; // set when rest pose is captured
  }

  computeLocal() {
    const t = this.localTransform;
    return Mat3.fromTRS(t.x, t.y, t.rotation, t.scaleX, t.scaleY);
  }

  /** World origin of this bone */
  worldOrigin() {
    return Mat3.transformPoint(this.worldMatrix, 0, 0);
  }

  /** World position of bone tip */
  worldTip() {
    return Mat3.transformPoint(this.worldMatrix, 0, this.length);
  }

  /** World rotation angle (same convention as localTransform.rotation). */
  worldRotation() {
    return Math.atan2(this.worldMatrix[1], this.worldMatrix[0]);
  }

  captureRestPose() {
    this.inverseRestMatrix = Mat3.invert(this.worldMatrix);
    if (!this.inverseRestMatrix) {
      this.inverseRestMatrix = Mat3.identity();
    }
  }
}
