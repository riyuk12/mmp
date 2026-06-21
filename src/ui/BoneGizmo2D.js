/**
 * Draws the skeleton on a 2D canvas using world-space coordinates.
 * Line widths and handle sizes are divided by viewport.zoom so they
 * stay the same size in screen pixels regardless of zoom level.
 *
 * IK chains (any bone with `ikTargetBoneId` set, plus its parent and the
 * free target bone) get a purple halo + the target gets a distinct
 * crosshair so the user can tell the three roles apart at a glance.
 *
 * Future work: respect `bone.chainColor` on a chain-by-chain basis so the
 * user can colour distinct chains (e.g. left vs right arm) differently.
 * The schema field exists; the gizmo currently uses CHAIN_HALO unconditionally.
 */

const CHAIN_HALO = 'rgba(184, 122, 232, 0.85)';

export class BoneGizmo2D {
  draw(ctx, hierarchy, viewport, selectedBoneId) {
    if (!hierarchy.nodes.size) return;

    // Pre-compute which bones are part of any IK chain (effector ∪ parent ∪ target).
    // Cost is O(N) — same order as the per-bone loop below.
    const chainMembers = new Set();
    for (const node of hierarchy.nodes.values()) {
      if (!node.ikTargetBoneId) continue;
      chainMembers.add(node.id);                   // effector
      if (node.parentId) chainMembers.add(node.parentId); // parent (deforming)
      chainMembers.add(node.ikTargetBoneId);       // target (free)
    }
    const isTarget = (id) => {
      for (const node of hierarchy.nodes.values()) {
        if (node.ikTargetBoneId === id) return true;
      }
      return false;
    };

    ctx.save();
    viewport.setTransformCtx(ctx);
    const z = viewport.zoom;

    for (const node of hierarchy.nodes.values()) {
      const origin = node.worldOrigin();
      const tip    = node.worldTip();
      const isSel  = node.id === selectedBoneId;
      const inChain = chainMembers.has(node.id);

      // Chain halo: a thick semi-opaque purple stroke UNDER the gold line so
      // the chain reads as a unit at any zoom. Drawn first so the standard
      // gold line paints over it cleanly.
      if (inChain) {
        ctx.strokeStyle = CHAIN_HALO;
        ctx.lineWidth   = ((isSel ? 3.5 : 3) + 5) / z;
        ctx.lineCap     = 'round';
        ctx.beginPath();
        ctx.moveTo(origin.x, origin.y);
        ctx.lineTo(tip.x, tip.y);
        ctx.stroke();
        ctx.lineCap     = 'butt';
      }

      // Bone body line — bumped 2/1.5 → 3.5/3 for iPad readability.
      ctx.strokeStyle = isSel ? '#e8c47a' : 'rgba(220,220,220,0.7)';
      ctx.lineWidth   = (isSel ? 3.5 : 3) / z;
      ctx.beginPath();
      ctx.moveTo(origin.x, origin.y);
      ctx.lineTo(tip.x, tip.y);
      ctx.stroke();

      // Origin dot — was 4 px, bumped to 6 px screen.
      ctx.fillStyle = isSel ? '#e8c47a' : '#aaa';
      ctx.beginPath();
      ctx.arc(origin.x, origin.y, 6 / z, 0, Math.PI * 2);
      ctx.fill();

      // Target bone (the free IK goal) gets a crosshair at its origin, not
      // just a tip diamond. Identifying it as the "drag this" bone is the
      // whole point of distinguishing the three chain roles visually.
      const targetRole = inChain && isTarget(node.id);
      if (targetRole) {
        this._drawCrosshair(ctx, origin.x, origin.y, 12 / z, 2 / z, isSel ? '#e8c47a' : CHAIN_HALO);
      } else {
        // Tip diamond (Blender-style) — was 5 px, bumped to 7 px screen.
        this._drawDiamond(ctx, tip.x, tip.y, 7 / z, isSel ? '#e8c47a' : '#888');
      }

      // IK target indicator (cross + circle at origin of IK-driving bone).
      // Kept from prior behaviour so existing users still see the cue at the
      // effector's origin even when the chain halo isn't enough.
      if (node.ikTargetBoneId) {
        this._drawIKMarker(ctx, origin.x, origin.y, 10 / z, 2 / z);
      }

      // Label (only at higher zoom levels) — was 12 px, bumped to 13 px.
      if (z > 0.4) {
        ctx.font      = `${13 / z}px sans-serif`;
        ctx.fillStyle = isSel ? '#e8c47a' : 'rgba(200,200,200,0.6)';
        ctx.fillText(node.name, tip.x + 8 / z, tip.y);
      }

      // Small "IK" badge near the effector at moderate zoom so the chain is
      // legible without relying on colour alone (P069 — colour-blind chains).
      if (node.ikTargetBoneId && z > 0.3) {
        ctx.font      = `bold ${10 / z}px sans-serif`;
        ctx.fillStyle = CHAIN_HALO;
        ctx.fillText('IK', origin.x + 8 / z, origin.y - 8 / z);
      }
    }

    ctx.restore();
  }

  _drawDiamond(ctx, x, y, r, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.lineTo(x + r, y);
    ctx.lineTo(x, y + r);
    ctx.lineTo(x - r, y);
    ctx.closePath();
    ctx.fill();
  }

  /** 4-segment cross + circle. Used to mark the IK target bone's origin. */
  _drawCrosshair(ctx, x, y, r, lw, color) {
    ctx.strokeStyle = color;
    ctx.lineWidth   = lw;
    ctx.beginPath();
    ctx.moveTo(x - r, y); ctx.lineTo(x - r * 0.3, y);
    ctx.moveTo(x + r * 0.3, y); ctx.lineTo(x + r, y);
    ctx.moveTo(x, y - r); ctx.lineTo(x, y - r * 0.3);
    ctx.moveTo(x, y + r * 0.3); ctx.lineTo(x, y + r);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, r * 0.45, 0, Math.PI * 2);
    ctx.stroke();
  }

  _drawIKMarker(ctx, x, y, r, lw) {
    ctx.strokeStyle = 'rgba(255, 180, 50, 0.9)';
    ctx.lineWidth   = lw;
    ctx.beginPath();
    ctx.moveTo(x - r, y); ctx.lineTo(x + r, y);
    ctx.moveTo(x, y - r); ctx.lineTo(x, y + r);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, r * 0.6, 0, Math.PI * 2);
    ctx.stroke();
  }
}
