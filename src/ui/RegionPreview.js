import { ProjectState } from '../state/ProjectState.js';
import { SelectionState } from '../state/SelectionState.js';
import { EventBus } from '../utils/EventBus.js';

const THUMB = 72;   // canvas size in CSS pixels
const PAD   = 4;    // inner padding

export class RegionPreview {
  constructor(containerEl) {
    this._el = containerEl;
    EventBus.on('regions:changed', () => this.render());
    EventBus.on('atlas:changed',   () => this.render());
    EventBus.on('selection:changed', () => this._updateSelection());

    // Wire delete button (now lives in right panel header)
    document.getElementById('btn-del-region')?.addEventListener('click', () => {
      if (SelectionState.regionId) {
        ProjectState.deleteRegion(SelectionState.regionId);
        SelectionState.selectRegion(null);
      }
    });
  }

  render() {
    this._el.innerHTML = '';
    const bitmap = ProjectState.atlasBitmap;
    if (!bitmap) return;

    // Biggest parts first — with many-part sheets the hero pieces (face, body,
    // limbs) are what the user hunts for; tiny ornaments sink to the bottom.
    const area = (r) => {
      const p = r.polygon; if (!p || p.length < 3) return 0;
      let mnx = Infinity, mny = Infinity, mxx = -Infinity, mxy = -Infinity;
      for (const q of p) { if (q.x < mnx) mnx = q.x; if (q.x > mxx) mxx = q.x; if (q.y < mny) mny = q.y; if (q.y > mxy) mxy = q.y; }
      return (mxx - mnx) * (mxy - mny);
    };
    const ordered = ProjectState.project.regions.slice().sort((a, b) => area(b) - area(a));

    for (const region of ordered) {
      const wrap = document.createElement('div');
      wrap.className = 'preview-thumb';
      wrap.dataset.regionId = region.id;
      if (region.id === SelectionState.regionId) wrap.classList.add('selected');

      const canvas = document.createElement('canvas');
      canvas.width  = THUMB;
      canvas.height = THUMB;
      canvas.style.width  = THUMB + 'px';
      canvas.style.height = THUMB + 'px';
      this._drawThumbnail(canvas, region, bitmap);

      const label = document.createElement('div');
      label.className = 'preview-label';
      label.textContent = region.name;
      label.title = region.name;

      wrap.appendChild(canvas);
      wrap.appendChild(label);
      wrap.addEventListener('click', () => SelectionState.selectRegion(region.id));
      this._el.appendChild(wrap);
    }
  }

  _updateSelection() {
    const selectedId = SelectionState.regionId;
    for (const el of this._el.querySelectorAll('.preview-thumb')) {
      el.classList.toggle('selected', el.dataset.regionId === selectedId);
    }
  }

  _drawThumbnail(canvas, region, bitmap) {
    if (!region.polygon || region.polygon.length < 3) return;
    const ctx = canvas.getContext('2d');
    const poly = region.polygon;

    // Bounding box in atlas pixel space
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of poly) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    const bw = maxX - minX, bh = maxY - minY;
    if (bw < 1 || bh < 1) return;

    // Scale bbox to fit inside padded thumb
    const inner = THUMB - PAD * 2;
    const scale = Math.min(inner / bw, inner / bh);
    const destW = bw * scale, destH = bh * scale;
    const destX = PAD + (inner - destW) / 2;
    const destY = PAD + (inner - destH) / 2;

    // Offset so polygon coords (in atlas space) map to dest rect
    const offX = destX - minX * scale;
    const offY = destY - minY * scale;

    // 1. Checkerboard background
    this._checkerboard(ctx);

    // 2. Clip to polygon shape
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(poly[0].x * scale + offX, poly[0].y * scale + offY);
    for (let i = 1; i < poly.length; i++) {
      ctx.lineTo(poly[i].x * scale + offX, poly[i].y * scale + offY);
    }
    ctx.closePath();
    ctx.clip();

    // 3. Draw atlas image cropped to bounding box, scaled to dest rect
    ctx.drawImage(bitmap, minX, minY, bw, bh, destX, destY, destW, destH);
    ctx.restore();

    // 4. Polygon outline
    ctx.save();
    ctx.strokeStyle = 'rgba(74, 144, 217, 0.7)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(poly[0].x * scale + offX, poly[0].y * scale + offY);
    for (let i = 1; i < poly.length; i++) {
      ctx.lineTo(poly[i].x * scale + offX, poly[i].y * scale + offY);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  _checkerboard(ctx) {
    const sq = 6;
    for (let gy = 0; gy * sq < THUMB; gy++) {
      for (let gx = 0; gx * sq < THUMB; gx++) {
        ctx.fillStyle = (gx + gy) % 2 === 0 ? '#2a2a2a' : '#202020';
        ctx.fillRect(gx * sq, gy * sq, sq, sq);
      }
    }
  }
}
