import { ProjectState } from '../state/ProjectState.js';
import { SelectionState } from '../state/SelectionState.js';

const PALETTE = [
  '#7ab3e8', '#e87a7a', '#7ae890', '#e8c47a',
  '#c47ae8', '#7ae8e8', '#e87ac4', '#a8a8a8',
];

/**
 * Draws all finished region polygon outlines on the 2D overlay canvas.
 * Called every frame from each mode's drawOverlay().
 */
export class AtlasOverlay {
  draw(ctx, mouse) {
    const regions = ProjectState.project.regions;
    if (regions.length === 0) return;

    const selectedId = SelectionState.regionId;
    ctx.save();

    for (let i = 0; i < regions.length; i++) {
      const region = regions[i];
      if (!region.polygon || region.polygon.length < 3) continue;

      const isSelected = region.id === selectedId;
      const color = PALETTE[i % PALETTE.length];

      // Map polygon vertices to screen space
      const pts = region.polygon.map(p => mouse.worldToScreen(p.x, p.y));

      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x, pts[k].y);
      ctx.closePath();

      // Subtle fill
      ctx.fillStyle = isSelected ? 'rgba(74, 144, 217, 0.18)' : 'rgba(255,255,255,0.05)';
      ctx.fill();

      // Outline — bumped 1.5/2 → 2/3 for iPad legibility.
      ctx.strokeStyle = isSelected ? '#4a90d9' : color;
      ctx.lineWidth = isSelected ? 3 : 2;
      ctx.setLineDash([]);
      ctx.stroke();

      // Dim triangle wireframe (mesh topology visible in atlas mode)
      if (region.mesh.indices.length >= 3) {
        ctx.strokeStyle = 'rgba(255,255,255,0.08)';
        ctx.lineWidth = 0.75;
        const verts = region.mesh.vertices;
        const idxs  = region.mesh.indices;
        for (let k = 0; k < idxs.length; k += 3) {
          const v0 = verts[idxs[k]], v1 = verts[idxs[k+1]], v2 = verts[idxs[k+2]];
          if (!v0 || !v1 || !v2) continue;
          const e0 = mouse.worldToScreen(v0.pos.x, v0.pos.y);
          const e1 = mouse.worldToScreen(v1.pos.x, v1.pos.y);
          const e2 = mouse.worldToScreen(v2.pos.x, v2.pos.y);
          ctx.beginPath();
          ctx.moveTo(e0.x, e0.y); ctx.lineTo(e1.x, e1.y);
          ctx.lineTo(e2.x, e2.y); ctx.closePath();
          ctx.stroke();
        }
      }

      // Name label at centroid (only when zoomed in enough to be readable)
      // Bumped clamp 10–14 → 13–16 to stay legible on iPad.
      if (mouse.zoom > 0.25) {
        const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
        const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
        const fontSize = Math.max(13, Math.min(16, 13 * mouse.zoom));
        ctx.font = `${fontSize}px 'Segoe UI', system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        // Shadow for readability on any background
        ctx.shadowColor = 'rgba(0,0,0,0.8)';
        ctx.shadowBlur = 3;
        ctx.fillStyle = isSelected ? '#7ab3e8' : 'rgba(220,220,220,0.85)';
        ctx.fillText(region.name, cx, cy);
        ctx.shadowBlur = 0;
      }
    }

    ctx.restore();
  }
}
