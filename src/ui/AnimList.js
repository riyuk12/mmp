import { ProjectState } from '../state/ProjectState.js';
import { SelectionState } from '../state/SelectionState.js';
import { createAnimation } from '../data/schema.js';
import { EventBus } from '../utils/EventBus.js';

export class AnimList {
  constructor() {
    this._el = document.getElementById('anim-list');
    EventBus.on('animations:changed', () => this.render());
    EventBus.on('selection:changed', () => this.render());

    document.getElementById('btn-add-anim')?.addEventListener('click', () => {
      const existing = ProjectState.project.animations.length;
      const name = `animation_${existing + 1}`;
      const anim = createAnimation(name);
      ProjectState.addAnimation(anim);
      SelectionState.selectAnimation(anim.id);
    });
  }

  render() {
    this._el.innerHTML = '';
    for (const anim of ProjectState.project.animations) {
      const item = document.createElement('div');
      item.className = 'panel-item' + (anim.id === SelectionState.animationId ? ' selected' : '');
      item.innerHTML = `<span class="dot anim-dot"></span>${anim.name}`;
      item.addEventListener('click', () => SelectionState.selectAnimation(anim.id));
      this._el.appendChild(item);
    }
  }
}
