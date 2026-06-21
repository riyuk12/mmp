import { ProjectState } from '../state/ProjectState.js';
import { SelectionState } from '../state/SelectionState.js';
import { EventBus } from '../utils/EventBus.js';

export class BoneTree {
  constructor() {
    this._el = document.getElementById('bone-list');
    EventBus.on('bones:changed', () => this.render());
    EventBus.on('selection:changed', () => this.render());

    document.getElementById('btn-del-bone')?.addEventListener('click', () => {
      if (SelectionState.boneId) {
        ProjectState.deleteBone(SelectionState.boneId);
        SelectionState.selectBone(null);
      }
    });
  }

  render() {
    this._el.innerHTML = '';
    const { hierarchy } = ProjectState;
    for (const root of hierarchy.roots) {
      this._renderNode(root, 0);
    }
  }

  _renderNode(node, depth) {
    const item = document.createElement('div');
    item.className = 'panel-item' + (node.id === SelectionState.boneId ? ' selected' : '');
    item.style.paddingLeft = (10 + depth * 14) + 'px';
    item.innerHTML = `<span class="dot bone-dot"></span>${node.name}`;
    item.addEventListener('click', () => SelectionState.selectBone(node.id));
    this._el.appendChild(item);
    for (const child of node.children) {
      this._renderNode(child, depth + 1);
    }
  }
}
