import { DEBUG, mat3Summary } from '../utils/debug.js';
import { Mat3 } from '../math/Mat3.js';

/**
 * 2-bone law-of-cosines IK solver.
 *
 * effectorNode: the child bone that has ikTargetBoneId set.
 *   parentNode: effectorNode's parent (the "upper arm" / "thigh").
 *   ikTargetNode: a free bone whose world origin is the IK target position.
 *
 * Sets parentNode.localTransform.rotation and effectorNode.localTransform.rotation
 * to aim the chain at ikTargetNode.worldOrigin().
 *
 * Call this BEFORE hierarchy.updateAll() each frame.
 */
export function solve2BoneIK(hierarchy, effectorNode) {
  if (!effectorNode.ikTargetBoneId) return;

  const ikTargetNode = hierarchy.getBone(effectorNode.ikTargetBoneId);
  if (!ikTargetNode) return;

  const parentNode = hierarchy.getParentNode(effectorNode.id);
  if (!parentNode) return;

  const rootPos   = parentNode.worldOrigin();
  const targetPos = ikTargetNode.worldOrigin();

  const L1 = parentNode.length;
  const L2 = effectorNode.length;

  const dx = targetPos.x - rootPos.x;
  const dy = targetPos.y - rootPos.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 0.001) return;

  // Clamp distance to reachable range
  const d = Math.min(dist, L1 + L2 - 0.001);

  // Law of cosines: angle at root between target direction and L1
  const cosA = Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d)));
  const alpha = Math.acos(cosA);

  // Direction from root to target
  const targetAngle = Math.atan2(dy, dx);
  // Elbow direction: bend by alpha, signed by ikBendDir
  const elbowAngle  = targetAngle - alpha * (effectorNode.ikBendDir ?? 1);

  // Elbow world position
  const elbowX = rootPos.x + Math.cos(elbowAngle) * L1;
  const elbowY = rootPos.y + Math.sin(elbowAngle) * L1;

  // World rotations (direction - π/2 because bone "up" axis maps to screen-down at r=0)
  const parentWorldRot   = elbowAngle - Math.PI / 2;
  const effectorWorldRot = Math.atan2(targetPos.y - elbowY, targetPos.x - elbowX) - Math.PI / 2;

  // Convert world rotations to local (subtract parent world rotation)
  const grandparent = hierarchy.getParentNode(parentNode.id);
  const grandparentWorldRot = grandparent ? grandparent.worldRotation() : 0;

  if (DEBUG.enabled) {
    const _logIKWrite = (node, newRotation, parentWorldMatrix) => {
      const localBefore = { ...node.localTransform };
      const worldBefore = new Float32Array(node.worldMatrix);
      const localAfter  = { ...localBefore, rotation: newRotation };
      const t = localAfter;
      const worldAfter = Mat3.multiply(
        parentWorldMatrix,
        Mat3.fromTRS(t.x, t.y, t.rotation, t.scaleX, t.scaleY),
      );
      const fmt = (x) => Number(x).toFixed(4);
      const fmtTRS = (tt) =>
        `{x:${fmt(tt.x)},y:${fmt(tt.y)},rot:${fmt(tt.rotation)},sx:${fmt(tt.scaleX)},sy:${fmt(tt.scaleY)}}`;
      console.log(
        `[mmp:pose] bone=${node.name} ` +
        `localBefore=${fmtTRS(localBefore)} localAfter=${fmtTRS(localAfter)}`
      );
      console.log(
        `[mmp:pose-world] worldBefore=${mat3Summary(worldBefore)} ` +
        `worldAfter=${mat3Summary(worldAfter)}`
      );
    };
    const grandparentNode = hierarchy.getParentNode(parentNode.id);
    const grandparentWorld = grandparentNode ? grandparentNode.worldMatrix : Mat3.identity();
    _logIKWrite(parentNode,  parentWorldRot   - grandparentWorldRot, grandparentWorld);
    _logIKWrite(effectorNode, effectorWorldRot - parentWorldRot,     parentNode.worldMatrix);
  }

  parentNode.localTransform.rotation   = parentWorldRot   - grandparentWorldRot;
  effectorNode.localTransform.rotation = effectorWorldRot - parentWorldRot;
}

/**
 * FABRIK (Forward And Backward Reaching Inverse Kinematics) for chains of
 * 3+ bones, where the analytic law-of-cosines solver doesn't generalise.
 *
 * The chain is the effector plus (chainLength-1) of its ancestors. Bones are
 * assumed CONNECTED — each chain bone's origin sits at its parent's tip, which
 * is how Auto-Rig and "Make IK Chain" build them. The chain-root joint is
 * anchored at its current world origin; the goal is the IK target bone's
 * world origin. Iterating from the CURRENT pose each frame gives temporal
 * coherence (no sudden flips) without needing an explicit pole target.
 *
 * Cost: O(chainLength · iterations). Converges in a handful of iterations for
 * typical chains; bounded by maxIter.
 *
 * Reference: Aristidou & Lasenby, "FABRIK: A fast, iterative solver for the
 * Inverse Kinematics problem" (2011).
 */
export function solveFABRIK(hierarchy, effectorNode, chainLength, { maxIter = 12, tol = 0.4 } = {}) {
  const ikTargetNode = hierarchy.getBone(effectorNode.ikTargetBoneId);
  if (!ikTargetNode) return;

  // Build the chain chain[0] = topmost ancestor … chain[last] = effector.
  const chain = [];
  let node = effectorNode;
  for (let i = 0; i < chainLength && node; i++) {
    chain.unshift(node);
    node = hierarchy.getParentNode(node.id);
  }
  if (chain.length < 2) return;

  // Joints: one per bone origin, plus the effector tip as the final joint.
  const points  = chain.map(b => b.worldOrigin());
  points.push(effectorNode.worldTip());
  const lengths = chain.map(b => b.length);
  const totalLen = lengths.reduce((s, l) => s + l, 0);

  const rootPos = { x: points[0].x, y: points[0].y }; // fixed anchor
  const target  = ikTargetNode.worldOrigin();
  const N = points.length; // chain.length + 1

  const dist   = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const lerpTo = (from, to, lam) => ({
    x: from.x + (to.x - from.x) * lam,
    y: from.y + (to.y - from.y) * lam,
  });

  if (dist(rootPos, target) > totalLen) {
    // Unreachable — stretch straight toward the target.
    for (let i = 0; i < N - 1; i++) {
      const r = dist(points[i], target) || 1e-6;
      points[i + 1] = lerpTo(points[i], target, lengths[i] / r);
    }
  } else {
    for (let iter = 0; iter < maxIter; iter++) {
      // Backward reaching: pin the tip to the target, walk to the root.
      points[N - 1] = { x: target.x, y: target.y };
      for (let i = N - 2; i >= 0; i--) {
        const r = dist(points[i + 1], points[i]) || 1e-6;
        points[i] = lerpTo(points[i + 1], points[i], lengths[i] / r);
      }
      // Forward reaching: pin the root back to its anchor, walk to the tip.
      points[0] = { x: rootPos.x, y: rootPos.y };
      for (let i = 0; i < N - 1; i++) {
        const r = dist(points[i], points[i + 1]) || 1e-6;
        points[i + 1] = lerpTo(points[i], points[i + 1], lengths[i] / r);
      }
      if (dist(points[N - 1], target) < tol) break;
    }
  }

  // Convert joint positions → per-bone LOCAL rotations.
  // worldRot[i] = atan2(dir) - π/2 (same "bone up" convention as solve2BoneIK).
  // Within the chain each bone's parent is the previous chain bone, so
  // localRot[i] = worldRot[i] - worldRot[i-1]; for chain[0] the parent is
  // outside the chain, so we subtract its current world rotation.
  const grandparent  = hierarchy.getParentNode(chain[0].id);
  let prevWorldRot   = grandparent ? grandparent.worldRotation() : 0;
  for (let i = 0; i < chain.length; i++) {
    const dx = points[i + 1].x - points[i].x;
    const dy = points[i + 1].y - points[i].y;
    const worldRot = Math.atan2(dy, dx) - Math.PI / 2;
    chain[i].localTransform.rotation = worldRot - prevWorldRot;
    prevWorldRot = worldRot;
  }
}

/**
 * Dispatch IK by chain length. 2-bone chains use the exact analytic
 * law-of-cosines solver (O(1), no iteration); 3+ bone chains use FABRIK.
 * This is the single entry point modes should call.
 */
export function solveIK(hierarchy, effectorNode) {
  if (!effectorNode.ikTargetBoneId) return;
  const chainLength = effectorNode.ikChainLength ?? 2;
  if (chainLength <= 2) solve2BoneIK(hierarchy, effectorNode);
  else                  solveFABRIK(hierarchy, effectorNode, chainLength);
}
