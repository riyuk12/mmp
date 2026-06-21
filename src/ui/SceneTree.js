import { ProjectState } from '../state/ProjectState.js';
import { SelectionState } from '../state/SelectionState.js';
import { EventBus } from '../utils/EventBus.js';
import { createGroup } from '../data/schema.js';

/**
 * Scene / Layers panel (MMP 4.0 scene-object animation).
 *
 * Lists the project's regions and groups as a tree — groups (folders) with their
 * child regions/groups indented underneath, then ungrouped regions at the scene
 * root. Supports:
 *   • "+ Group"  → ProjectState.addGroup(createGroup())
 *   • drag-to-reparent (drop a region/group onto a group row, or onto the root
 *     drop-zone to un-parent) → ProjectState.reparentNode(id, kind, targetGroupId)
 *   • click to select — in Animate mode this selects the OBJECT (region/group)
 *     via SelectionState.selectObject so the Inspector shows object-transform +
 *     anchor + "Key Object"; in every other mode a region click selects the
 *     region the legacy way (selectRegion) so Layout / Rig / Edit are unaffected.
 *
 * BACKWARD-COMPAT: this panel is purely additive. With zero groups the tree is a
 * flat list of regions, identical in behaviour to the built-in Parts list. It
 * injects its own DOM into #left-panel + a <style> tag, exactly like
 * ParameterPanel (index.html is owned by another agent).
 */
export class SceneTree {
  constructor() {
    // Track the active mode so region clicks pick the right selection path.
    // We learn the mode from the same EventBus event main.js uses to switch.
    this._mode = 'edit';
    // Drag state: { id, kind } of the node being dragged.
    this._drag = null;

    this._injectStyles();
    this._buildSection();

    EventBus.on('regions:changed', () => this.render());
    EventBus.on('groups:changed', () => this.render());
    EventBus.on('selection:changed', () => this.render());
    EventBus.on('project:loaded', () => this.render());
    EventBus.on('mode:switch', (name) => { this._mode = name; });

    this.render();
  }

  // ── DOM scaffolding (mirrors ParameterPanel / native .panel-section) ────────

  _buildSection() {
    const leftPanel = document.getElementById('left-panel');
    if (!leftPanel) return;

    const section = document.createElement('div');
    section.className = 'panel-section';
    section.id = 'scene-section';
    section.style.flex = '0 0 auto';

    const header = document.createElement('div');
    header.className = 'panel-header';
    const title = document.createElement('span');
    title.innerHTML = 'Scene <span class="count" id="scene-count">0</span>';
    const addBtn = document.createElement('button');
    addBtn.id = 'btn-add-group';
    addBtn.title = 'New group';
    addBtn.textContent = '+';
    addBtn.addEventListener('click', () => this._addGroup());
    header.appendChild(title);
    header.appendChild(addBtn);

    const help = document.createElement('div');
    help.className = 'scene-help';
    help.textContent = 'Groups of parts you can move & animate together. Drag a row onto a group to nest it; drop on “Scene root” to un-nest.';

    const list = document.createElement('div');
    list.className = 'panel-list';
    list.id = 'scene-list';
    list.style.maxHeight = '260px';

    section.appendChild(header);
    section.appendChild(help);
    section.appendChild(list);
    leftPanel.appendChild(section);

    this._listEl = list;
    this._countEl = title.querySelector('#scene-count');
  }

  _addGroup() {
    const n = ProjectState.project.groups?.length ?? 0;
    const grp = createGroup('group_' + (n + 1));
    ProjectState.addGroup(grp);
    // render() runs via the groups:changed event.
  }

  // ── Render ──────────────────────────────────────────────────────────────────

  render() {
    if (!this._listEl) return;
    const project = ProjectState.project;
    const groups  = project.groups ?? [];
    const regions = project.regions ?? [];

    if (this._countEl) this._countEl.textContent = String(groups.length + regions.length);

    this._listEl.innerHTML = '';

    if (regions.length === 0 && groups.length === 0) {
      const hint = document.createElement('div');
      hint.className = 'empty-hint';
      hint.textContent = 'No parts yet. Cut some in step 1.';
      this._listEl.appendChild(hint);
      return;
    }

    // Scene-root drop zone (drag a node here to un-parent it).
    this._listEl.appendChild(this._rootDropZone());

    // Top-level groups (parentGroupId == null), each followed by its subtree.
    for (const g of groups) {
      if (g.parentGroupId) continue; // rendered under its parent
      this._renderGroupSubtree(g, 0);
    }

    // Ungrouped regions at the scene root.
    for (const r of regions) {
      if (r.parentGroupId) continue;
      this._listEl.appendChild(this._regionRow(r, 0));
    }
  }

  /** Recursively render a group row + its child groups + child regions. */
  _renderGroupSubtree(group, depth) {
    if (depth > 64) return; // cycle safeguard (mirrors ObjectHierarchy MAX_DEPTH)
    this._listEl.appendChild(this._groupRow(group, depth));

    const project = ProjectState.project;
    for (const g of project.groups ?? []) {
      if (g.parentGroupId === group.id) this._renderGroupSubtree(g, depth + 1);
    }
    for (const r of project.regions ?? []) {
      if (r.parentGroupId === group.id) {
        this._listEl.appendChild(this._regionRow(r, depth + 1));
      }
    }
  }

  // ── Rows ──────────────────────────────────────────────────────────────────

  _rootDropZone() {
    const row = document.createElement('div');
    row.className = 'scene-root-drop';
    row.textContent = '⌂ Scene root';
    row.addEventListener('dragover', (e) => {
      if (!this._drag) return;
      e.preventDefault();
      row.classList.add('drop-target');
    });
    row.addEventListener('dragleave', () => row.classList.remove('drop-target'));
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      row.classList.remove('drop-target');
      this._performDrop(null);
    });
    return row;
  }

  _groupRow(group, depth) {
    const isSel = SelectionState.objectKind === 'group' && SelectionState.objectId === group.id;
    const row = document.createElement('div');
    row.className = 'panel-item scene-row scene-group' + (isSel ? ' selected' : '');
    row.style.paddingLeft = (10 + depth * 14) + 'px';
    row.draggable = true;

    const icon = document.createElement('span');
    icon.className = 'scene-icon';
    icon.textContent = '📁';
    if (group.color) icon.style.color = group.color;

    const name = document.createElement('span');
    name.className = 'scene-name';
    name.textContent = group.name;
    if (group.isVisible === false) name.style.opacity = '0.45';

    row.appendChild(icon);
    row.appendChild(name);

    row.addEventListener('click', () => this._selectGroup(group.id));

    // Drag source.
    row.addEventListener('dragstart', (e) => {
      this._drag = { id: group.id, kind: 'group' };
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', group.id); } catch (_) {}
    });
    row.addEventListener('dragend', () => { this._drag = null; this._clearDropHints(); });

    // Drop target — nest the dragged node into this group.
    row.addEventListener('dragover', (e) => {
      if (!this._drag || this._drag.id === group.id) return;
      e.preventDefault();
      row.classList.add('drop-target');
    });
    row.addEventListener('dragleave', () => row.classList.remove('drop-target'));
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      row.classList.remove('drop-target');
      this._performDrop(group.id);
    });

    return row;
  }

  _regionRow(region, depth) {
    const isSel =
      (SelectionState.objectKind === 'region' && SelectionState.objectId === region.id) ||
      (SelectionState.objectId == null && SelectionState.regionId === region.id);
    const row = document.createElement('div');
    row.className = 'panel-item scene-row scene-region' + (isSel ? ' selected' : '');
    row.style.paddingLeft = (10 + depth * 14) + 'px';
    row.draggable = true;

    const dot = document.createElement('span');
    dot.className = 'dot';

    const name = document.createElement('span');
    name.className = 'scene-name';
    name.textContent = region.name;
    if (region.isVisible === false) name.style.opacity = '0.45';

    row.appendChild(dot);
    row.appendChild(name);

    row.addEventListener('click', () => this._selectRegion(region.id));

    row.addEventListener('dragstart', (e) => {
      this._drag = { id: region.id, kind: 'region' };
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', region.id); } catch (_) {}
    });
    row.addEventListener('dragend', () => { this._drag = null; this._clearDropHints(); });

    return row;
  }

  // ── Selection (mode-aware) ──────────────────────────────────────────────────

  _selectRegion(id) {
    // In Animate, select the OBJECT so the Inspector exposes object-transform +
    // anchor + "Key Object". Elsewhere keep the legacy region selection so
    // Layout / Rig / Edit behave exactly as before.
    if (this._mode === 'animate' && typeof SelectionState.selectObject === 'function') {
      SelectionState.selectObject(id, 'region');
    } else {
      SelectionState.selectRegion(id);
    }
  }

  _selectGroup(id) {
    if (typeof SelectionState.selectObject === 'function') {
      SelectionState.selectObject(id, 'group');
    } else {
      // selectObject not landed yet — at least clear region/bone so the panel
      // highlight is coherent; group editing requires the object slot.
      SelectionState.selectRegion(null);
    }
  }

  // ── Drag/drop reparent ──────────────────────────────────────────────────────

  _performDrop(targetGroupId) {
    const drag = this._drag;
    this._drag = null;
    this._clearDropHints();
    if (!drag) return;
    if (drag.kind === 'group' && drag.id === targetGroupId) return; // onto self
    const ok = ProjectState.reparentNode(drag.id, drag.kind, targetGroupId ?? null);
    if (!ok) {
      EventBus.emit('hint', 'Cannot drop a group inside itself or its descendant.');
    }
    // ProjectState.reparentNode emits 'groups:changed' → re-render.
  }

  _clearDropHints() {
    this._listEl?.querySelectorAll('.drop-target')
      .forEach((el) => el.classList.remove('drop-target'));
  }

  // ── Injected styles (index.html is owned by another agent) ──────────────────

  _injectStyles() {
    if (document.getElementById('scene-tree-styles')) return;
    const style = document.createElement('style');
    style.id = 'scene-tree-styles';
    style.textContent = `
      #scene-section .scene-help {
        padding: 6px 10px; font-size: 10.5px; color: #666; line-height: 1.4;
        border-bottom: 1px solid #232323;
      }
      .scene-root-drop {
        padding: 4px 10px; font-size: 10px; color: #5a5a5a;
        border-bottom: 1px dashed #2a2a2a; letter-spacing: 0.4px;
        text-transform: uppercase; user-select: none;
      }
      .scene-row { user-select: none; }
      .scene-row.scene-group { color: #cdbfa0; }
      .scene-icon { flex-shrink: 0; font-size: 12px; line-height: 1; }
      .scene-name {
        overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1;
      }
      /* Teal accent matches the scene-object handles drawn by AnimateMode. */
      .scene-row.selected { background: #14302c; color: #2fb3a3; }
      .scene-row.selected .dot { background: #2fb3a3; }
      .drop-target {
        outline: 1px dashed #2fb3a3; outline-offset: -2px;
        background: #16322e !important;
      }
    `;
    document.head.appendChild(style);
  }
}
