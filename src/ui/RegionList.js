import { ProjectState } from '../state/ProjectState.js';
import { SelectionState } from '../state/SelectionState.js';
import { EventBus } from '../utils/EventBus.js';

export class RegionList {
  constructor() {
    this._el = document.getElementById('region-list');
    EventBus.on('regions:changed', () => this.render());
    EventBus.on('selection:changed', () => this.render());

    document.getElementById('btn-del-region')?.addEventListener('click', () => {
      if (SelectionState.regionId) {
        ProjectState.deleteRegion(SelectionState.regionId);
        SelectionState.selectRegion(null);
      }
    });
  }

  render() {
    this._el.innerHTML = '';
    for (const region of ProjectState.project.regions) {
      const item = document.createElement('div');
      item.className = 'panel-item' + (region.id === SelectionState.regionId ? ' selected' : '');
      item.innerHTML = `<span class="dot"></span>${region.name}`;
      item.addEventListener('click', () => SelectionState.selectRegion(region.id));
      this._el.appendChild(item);
    }
  }
}
