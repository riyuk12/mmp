import { PolyDrawTool } from '../input/PolyDrawTool.js';
import { LassoTool } from '../input/LassoTool.js';
import { VertexEditTool } from '../input/VertexEditTool.js';
import { AtlasOverlay } from '../ui/AtlasOverlay.js';
import { ProjectState } from '../state/ProjectState.js';
import { SelectionState } from '../state/SelectionState.js';
import { Vec2 } from '../math/Vec2.js';
import { EventBus } from '../utils/EventBus.js';

export class EditMode {
  constructor(mouseHandler, overlayCtx) {
    this.mouse = mouseHandler;
    this.ctx = overlayCtx;
    this.lassoTool = new LassoTool(mouseHandler, overlayCtx);
    this.polyTool = new PolyDrawTool(mouseHandler, overlayCtx);
    this.vtxTool = new VertexEditTool(mouseHandler, overlayCtx);
    this.atlasOverlay = new AtlasOverlay();
    this.activeTool = 'lasso';
  }

  setTool(name) {
    this.activeTool = name;
    this.lassoTool.cancel();
    this.polyTool.cancel();
    if (name === 'lasso')     this.lassoTool.start();
    else if (name === 'poly') this.polyTool.start();
    EventBus.emit('toolChanged', name);
  }

  activate() {
    this.mouse.activeTool = this;
    this.setTool(this.activeTool);
  }

  deactivate() {
    this.polyTool.cancel();
    this.mouse.activeTool = null;
  }

  /** Called every RAF frame — redraws the entire 2D overlay. */
  drawOverlay(ctx) {
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    // 1. All finished region outlines + labels
    this.atlasOverlay.draw(ctx, this.mouse);
    // 2. Active tool feedback on top
    if (this.activeTool === 'lasso')        this.lassoTool.drawOnTop();
    else if (this.activeTool === 'poly')    this.polyTool.drawOnTop();
    else if (this.activeTool === 'vertex')  this.vtxTool.drawOnTop();
  }

  onMouseDown(worldPos, e) {
    if (this.activeTool === 'lasso')       this.lassoTool.onMouseDown(worldPos);
    else if (this.activeTool === 'poly')   this.polyTool.onMouseDown(worldPos);
    else if (this.activeTool === 'vertex') this.vtxTool.onMouseDown(worldPos);
    else                                   this._trySelectRegion(worldPos);
  }

  onMouseMove(worldPos, e) {
    if (this.activeTool === 'lasso')       this.lassoTool.onMouseMove(worldPos);
    else if (this.activeTool === 'poly')   this.polyTool.onMouseMove(worldPos);
    else if (this.activeTool === 'vertex') this.vtxTool.onMouseMove(worldPos);
  }

  onMouseUp(worldPos, e) {
    if (this.activeTool === 'lasso')       this.lassoTool.onMouseUp();
    else if (this.activeTool === 'vertex') this.vtxTool.onMouseUp();
  }

  onDblClick(worldPos, e) {
    if (this.activeTool === 'poly') this.polyTool.onDblClick();
  }

  /** Forward gesture cancellation (pinch / orientation flip) to the active tool. */
  onPointerCancel() {
    if (this.activeTool === 'lasso')       this.lassoTool.onPointerCancel();
    else if (this.activeTool === 'poly')   this.polyTool.onPointerCancel();
    else if (this.activeTool === 'vertex') this.vtxTool.onPointerCancel?.();
  }

  _trySelectRegion(worldPos) {
    for (const region of ProjectState.project.regions) {
      if (Vec2.pointInPolygon(worldPos, region.polygon)) {
        SelectionState.selectRegion(region.id);
        return;
      }
    }
    SelectionState.selectRegion(null);
  }

  get toolButtons() {
    return [
      { id: 'lasso',  label: '🪢 Lasso (draw)' },
      { id: 'poly',   label: '✏ Polygon' },
      { id: 'vertex', label: '⬡ Edit Mesh' },
      { id: 'select', label: '↖ Select' },
    ];
  }
}
