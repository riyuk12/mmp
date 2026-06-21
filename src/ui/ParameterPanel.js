import { ProjectState } from '../state/ProjectState.js';
import { AnimationState } from '../state/AnimationState.js';
import { ParamHelper } from '../core/Parameters.js';
import { createParameter } from '../data/schema.js';
import { EventBus } from '../utils/EventBus.js';

/**
 * Parameters editor panel (docs/08-runtime-control-plan.md §3 Feature 2).
 *
 * A parameter is a named float {min,max,default,value} that drives the rig. The
 * artist authors it here ("record-at-extremes": pose at Min, pose at Max) and
 * code drives the same object at runtime via MMP.setParameter.
 *
 * Injects its own DOM into #left-panel + its own <style> (index.html is owned
 * by another agent), matching the native .panel-section / .panel-header /
 * .panel-list markup so it looks built-in.
 */
export class ParameterPanel {
  constructor() {
    this._expanded = new Set(); // paramIds whose detail editor is open
    this._injectStyles();
    this._buildSection();

    EventBus.on('parameters:changed', () => this.render());
    EventBus.on('project:loaded', () => { this._expanded.clear(); this.render(); });

    this.render();
  }

  // ── DOM scaffolding ────────────────────────────────────────────────────────

  _buildSection() {
    const leftPanel = document.getElementById('left-panel');
    if (!leftPanel) return;

    const section = document.createElement('div');
    section.className = 'panel-section';
    section.id = 'param-section';
    section.style.flex = '0 0 auto';

    const header = document.createElement('div');
    header.className = 'panel-header';
    const title = document.createElement('span');
    title.innerHTML = 'Parameters <span class="count" id="param-count">0</span>';
    const addBtn = document.createElement('button');
    addBtn.id = 'btn-add-param';
    addBtn.title = 'New parameter';
    addBtn.textContent = '+';
    addBtn.addEventListener('click', () => this._addParameter());
    header.appendChild(title);
    header.appendChild(addBtn);

    const help = document.createElement('div');
    help.className = 'param-help';
    help.textContent = 'Sliders that drive your rig. Pose at Min and Max to define what each does.';

    const list = document.createElement('div');
    list.className = 'panel-list';
    list.id = 'param-list';
    list.style.maxHeight = '320px';

    section.appendChild(header);
    section.appendChild(help);
    section.appendChild(list);
    leftPanel.appendChild(section);

    this._listEl = list;
    this._countEl = title.querySelector('#param-count');
  }

  _addParameter() {
    const n = ProjectState.project.parameters?.length ?? 0;
    const param = createParameter('param_' + (n + 1), 0, 1, 0);
    ProjectState.addParameter(param);
    this._expanded.add(param.id);
    // render() runs via the parameters:changed event.
  }

  // ── Render ──────────────────────────────────────────────────────────────────

  render() {
    if (!this._listEl) return;
    const params = ProjectState.project.parameters ?? [];
    if (this._countEl) this._countEl.textContent = params.length;

    this._listEl.innerHTML = '';
    if (params.length === 0) {
      const hint = document.createElement('div');
      hint.className = 'empty-hint';
      hint.textContent = 'No parameters yet. Tap + to add one.';
      this._listEl.appendChild(hint);
      return;
    }
    for (const param of params) this._listEl.appendChild(this._renderRow(param));
  }

  _renderRow(param) {
    const row = document.createElement('div');
    row.className = 'param-row';

    // ── Top line: name (tap to expand) + slider + readout ──────────────────
    const head = document.createElement('div');
    head.className = 'param-head';

    const nameBtn = document.createElement('button');
    nameBtn.className = 'param-name';
    nameBtn.textContent = param.name;
    nameBtn.title = 'Tap to edit';
    nameBtn.addEventListener('click', () => {
      if (this._expanded.has(param.id)) this._expanded.delete(param.id);
      else this._expanded.add(param.id);
      this.render();
    });

    const slider = document.createElement('input');
    slider.type = 'range';
    slider.className = 'param-slider';
    slider.min = param.min;
    slider.max = param.max;
    slider.step = ((param.max - param.min) / 100) || 0.01;
    slider.value = param.value;

    const readout = document.createElement('span');
    readout.className = 'param-readout';
    readout.textContent = this._fmt(param.value);

    slider.addEventListener('input', () => {
      const v = ParamHelper.setValue(param, parseFloat(slider.value));
      readout.textContent = this._fmt(v);
      // Repaint live: parameters apply before tracks every frame in Animate.
      EventBus.emit('time:changed', AnimationState.currentTime);
    });

    head.appendChild(nameBtn);
    head.appendChild(slider);
    head.appendChild(readout);
    row.appendChild(head);

    // ── Detail editor (expanded) ───────────────────────────────────────────
    if (this._expanded.has(param.id)) row.appendChild(this._renderDetail(param));

    return row;
  }

  _renderDetail(param) {
    const detail = document.createElement('div');
    detail.className = 'param-detail';

    // Editable name.
    const nameField = this._labeledInput('Name', 'text', param.name, (val) => {
      param.name = val || param.name;
    });
    detail.appendChild(nameField.wrap);

    // min / max / default number fields.
    const numRow = document.createElement('div');
    numRow.className = 'param-num-row';
    const minField = this._labeledInput('Min', 'number', param.min, (val) => {
      const n = parseFloat(val); if (!Number.isNaN(n)) { param.min = n; this._reclamp(param); }
    });
    const maxField = this._labeledInput('Max', 'number', param.max, (val) => {
      const n = parseFloat(val); if (!Number.isNaN(n)) { param.max = n; this._reclamp(param); }
    });
    const defField = this._labeledInput('Default', 'number', param.default, (val) => {
      const n = parseFloat(val); if (!Number.isNaN(n)) param.default = n;
    });
    numRow.appendChild(minField.wrap);
    numRow.appendChild(maxField.wrap);
    numRow.appendChild(defField.wrap);
    detail.appendChild(numRow);

    // Set Min / Set Max pose pair.
    const poseRow = document.createElement('div');
    poseRow.className = 'param-pose-row';
    const setMin = document.createElement('button');
    setMin.className = 'param-pose-btn';
    setMin.textContent = 'Set Min pose';
    setMin.addEventListener('click', () => this._capturePose(param, 'atMin'));
    const setMax = document.createElement('button');
    setMax.className = 'param-pose-btn';
    setMax.textContent = 'Set Max pose';
    setMax.addEventListener('click', () => this._capturePose(param, 'atMax'));
    poseRow.appendChild(setMin);
    poseRow.appendChild(setMax);
    detail.appendChild(poseRow);

    const note = document.createElement('div');
    note.className = 'param-pose-note';
    note.textContent = 'Pose the rig, then capture it for this extreme. Captures rotation, x and y per bone.';
    detail.appendChild(note);

    // Delete.
    const delBtn = document.createElement('button');
    delBtn.className = 'param-del-btn';
    delBtn.textContent = '✕ Delete parameter';
    delBtn.addEventListener('click', () => {
      this._expanded.delete(param.id);
      ProjectState.deleteParameter(param.id);
    });
    detail.appendChild(delBtn);

    return detail;
  }

  // ── Pose capture (record-at-extremes authoring) ─────────────────────────────
  //
  // Design choice (v1, pragmatic per the plan): capture rotation, x and y for
  // EVERY bone currently in the hierarchy. We deliberately skip scaleX/scaleY to
  // keep bindings compact — rotation+translation cover the overwhelming majority
  // of authored poses, and the 5-prop x all-bones explosion the plan warns about
  // is avoided. Each (boneId, property) is upserted into the param's binding,
  // writing only the requested extreme key ('atMin' or 'atMax') from the bone's
  // current localTransform. The opposite extreme is preserved (or defaults to the
  // captured value the first time, so a half-authored param still lerps sanely).
  _capturePose(param, extreme) {
    const PROPS = ['rotation', 'x', 'y'];
    const binding = ProjectState.getOrCreateBinding(param.id);
    const bones = ProjectState.project.bones ?? [];
    let captured = 0;

    for (const bone of bones) {
      const node = ProjectState.hierarchy.getBone(bone.id);
      const lt = node?.localTransform ?? bone.localTransform;
      if (!lt) continue;
      for (const prop of PROPS) {
        const cur = lt[prop] ?? 0;
        let target = binding.targets.find(t => t.boneId === bone.id && t.property === prop);
        if (!target) {
          // Seed both extremes to the current value so the missing extreme is a
          // no-op until the user records it too.
          target = { boneId: bone.id, property: prop, atMin: cur, atMax: cur };
          binding.targets.push(target);
        }
        target[extreme] = cur;
        captured++;
      }
    }

    EventBus.emit('parameters:changed');
    const which = extreme === 'atMin' ? 'Min' : 'Max';
    EventBus.emit('hint', `${which} pose captured for "${param.name}" (${captured} channels).`);
  }

  // ── Helpers ──────────────────────────────────────────────────────────────────

  _reclamp(param) {
    // Keep value within (possibly changed) bounds and refresh the row.
    ParamHelper.setValue(param, param.value);
    this.render();
    EventBus.emit('time:changed', AnimationState.currentTime);
  }

  _labeledInput(label, type, value, onChange) {
    const wrap = document.createElement('label');
    wrap.className = 'param-field';
    const span = document.createElement('span');
    span.className = 'param-field-label';
    span.textContent = label;
    const input = document.createElement('input');
    input.type = type;
    input.className = 'param-field-input';
    input.value = value;
    if (type === 'number') input.step = 'any';
    input.addEventListener('change', () => onChange(input.value));
    wrap.appendChild(span);
    wrap.appendChild(input);
    return { wrap, input };
  }

  _fmt(v) {
    if (!Number.isFinite(v)) return '0';
    return Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(2);
  }

  // ── Injected styles (index.html is owned by another agent) ──────────────────

  _injectStyles() {
    if (document.getElementById('param-panel-styles')) return;
    const style = document.createElement('style');
    style.id = 'param-panel-styles';
    style.textContent = `
      #param-section .param-help {
        padding: 6px 10px; font-size: 10.5px; color: #666; line-height: 1.4;
        border-bottom: 1px solid #232323;
      }
      .param-row { border-bottom: 1px solid #232323; }
      .param-head {
        display: flex; align-items: center; gap: 8px;
        padding: 4px 10px; min-height: var(--touch-target-min, 44px);
      }
      .param-name {
        flex: 0 0 64px; max-width: 64px; text-align: left;
        background: none; border: none; color: #cfa8e8; cursor: pointer;
        font-size: 12px; padding: 4px 0; overflow: hidden; text-overflow: ellipsis;
        white-space: nowrap; touch-action: manipulation;
      }
      .param-name:hover { color: #d9bcef; }
      .param-readout {
        flex: 0 0 40px; text-align: right; font-size: 11px; color: #888;
        font-variant-numeric: tabular-nums;
      }
      /* Touch-friendly range slider — track is thin but the hit area is >=44px. */
      .param-slider {
        flex: 1 1 auto; -webkit-appearance: none; appearance: none;
        height: 44px; background: transparent; cursor: pointer; margin: 0;
        touch-action: manipulation;
      }
      .param-slider::-webkit-slider-runnable-track {
        height: 4px; border-radius: 2px; background: #3a3a3a;
      }
      .param-slider::-moz-range-track { height: 4px; border-radius: 2px; background: #3a3a3a; }
      .param-slider::-webkit-slider-thumb {
        -webkit-appearance: none; appearance: none;
        width: 18px; height: 18px; border-radius: 50%;
        background: #b07ad9; border: 2px solid #1a1a1a; margin-top: -7px;
      }
      .param-slider::-moz-range-thumb {
        width: 18px; height: 18px; border-radius: 50%;
        background: #b07ad9; border: 2px solid #1a1a1a;
      }
      .param-detail {
        padding: 8px 10px 12px; background: #161616;
        display: flex; flex-direction: column; gap: 8px;
      }
      .param-field { display: flex; flex-direction: column; gap: 3px; flex: 1; }
      .param-field-label {
        font-size: 9.5px; color: #777; text-transform: uppercase; letter-spacing: 0.5px;
      }
      .param-field-input {
        background: #222; border: 1px solid #353535; border-radius: 4px;
        color: #ddd; font-size: 16px; /* 16px avoids iOS zoom */
        padding: 6px 8px; width: 100%; box-sizing: border-box; min-height: 36px;
      }
      .param-field-input:focus { outline: none; border-color: #7a5ab3; }
      .param-num-row { display: flex; gap: 6px; }
      .param-pose-row { display: flex; gap: 6px; }
      .param-pose-btn {
        flex: 1; min-height: var(--touch-target-min, 44px);
        background: #2a2336; border: 1px solid #4a3a66; border-radius: 5px;
        color: #cfa8e8; font-size: 12px; cursor: pointer; touch-action: manipulation;
      }
      .param-pose-btn:hover { background: #342a45; border-color: #5e4a80; }
      .param-pose-note { font-size: 10px; color: #5a5a5a; line-height: 1.4; }
      .param-del-btn {
        min-height: 36px; background: transparent; border: 1px solid #3a2a2a;
        border-radius: 5px; color: #c46; font-size: 11px; cursor: pointer;
        touch-action: manipulation;
      }
      .param-del-btn:hover { background: #2a1a1a; border-color: #5a2a2a; color: #e84a4a; }
    `;
    document.head.appendChild(style);
  }
}
