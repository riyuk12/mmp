import { EventBus } from '../utils/EventBus.js';

export class Toolbar {
  constructor() {
    this._modeButtons = document.querySelectorAll('.tab-btn');

    this._modeButtons.forEach(btn => {
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        EventBus.emit('mode:switch', btn.dataset.mode);
      });
    });
  }

  setActiveMode(mode) {
    this._modeButtons.forEach(btn => {
      btn.classList.toggle('active', btn.dataset.mode === mode);
    });
  }

  // Tools are rendered by main.js into the floating tool dock now.
  // This method is kept for compatibility with the existing mode interface
  // but is a no-op — main.js calls updateToolDock() on switchMode.
  setTools(_buttons) {
    // intentionally empty
  }
}
