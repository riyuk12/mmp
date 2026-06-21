import { ProjectState } from '../state/ProjectState.js';
import { SelectionState } from '../state/SelectionState.js';
import { EventBus } from '../utils/EventBus.js';
import { createBone } from '../data/schema.js';
import { MeshHelper } from '../core/Mesh.js';
import { SkinHelper } from '../core/Skin.js';

export class Inspector {
  constructor() {
    this._el = document.getElementById('inspector-content');
    EventBus.on('selection:changed', () => this.render());
    EventBus.on('inspector:refresh', () => this.render());
  }

  render() {
    this._el.innerHTML = '';
    const boneId = SelectionState.boneId;
    if (boneId) { this._renderBone(boneId); return; }
    // 4.0: a selected GROUP (object slot) gets its own editor. Gated on the
    // object slot existing so older SelectionState builds are unaffected.
    if (SelectionState.objectKind === 'group' && SelectionState.objectId) {
      this._renderGroup(SelectionState.objectId); return;
    }
    const regionId = SelectionState.regionId;
    if (regionId) { this._renderRegion(regionId); return; }
    this._el.innerHTML = '<div style="padding:8px;color:#666;font-size:11px">Nothing selected</div>';
  }

  _renderBone(boneId) {
    const node = ProjectState.hierarchy.getBone(boneId);
    if (!node) return;
    const boneData = ProjectState.project.bones.find(b => b.id === boneId);
    const lt = node.localTransform;
    this._row('Name',   'text',   node.name,                          val => { node.name = val; const b = ProjectState.project.bones.find(b => b.id === boneId); if (b) b.name = val; EventBus.emit('bones:changed'); });
    // Lock / hide toggles. Effects (gating drag, hiding from render) are
    // respected by BoneGizmo2D / AnimateMode / ComposeRenderer (owned by
    // other agents — they read isLocked / isVisible off the bone data).
    this._lockHideRow(boneData, 'bones:changed');
    this._row('X',      'number', lt.x.toFixed(2),                    val => { ProjectState.updateBoneTransform(boneId, { x: parseFloat(val) }); });
    this._row('Y',      'number', lt.y.toFixed(2),                    val => { ProjectState.updateBoneTransform(boneId, { y: parseFloat(val) }); });
    this._row('Rot°',   'number', (lt.rotation * 180 / Math.PI).toFixed(1), val => { ProjectState.updateBoneTransform(boneId, { rotation: parseFloat(val) * Math.PI / 180 }); });
    this._row('ScaleX', 'number', lt.scaleX.toFixed(3),               val => { ProjectState.updateBoneTransform(boneId, { scaleX: parseFloat(val) }); });
    this._row('ScaleY', 'number', lt.scaleY.toFixed(3),               val => { ProjectState.updateBoneTransform(boneId, { scaleY: parseFloat(val) }); });
    this._row('Length', 'number', node.length.toFixed(1),             val => { node.length = parseFloat(val); const b = ProjectState.project.bones.find(b => b.id === boneId); if (b) b.length = node.length; });

    // IK Target button
    const ikBtn = document.createElement('button');
    ikBtn.style.cssText = 'width:100%;margin-top:6px;padding:4px;background:#2a2a2a;border:1px solid #444;color:#ddd;cursor:pointer;border-radius:3px;font-size:11px';
    if (node.ikTargetBoneId) {
      ikBtn.textContent = 'Remove IK Target';
      ikBtn.onclick = () => {
        const boneData = ProjectState.project.bones.find(b => b.id === boneId);
        if (boneData) boneData.ikTargetBoneId = null;
        node.ikTargetBoneId = null;
        EventBus.emit('bones:changed');
        this.render();
      };
    } else {
      ikBtn.textContent = 'Add IK Target';
      ikBtn.onclick = () => {
        const tip = node.worldTip();
        const targetBone = createBone('ik_target', null);
        targetBone.localTransform.x = tip.x;
        targetBone.localTransform.y = tip.y;
        targetBone.length = 20;
        // Set ikTargetBoneId on the data BEFORE rebuild so BoneNode picks it up
        const boneData = ProjectState.project.bones.find(b => b.id === boneId);
        if (boneData) boneData.ikTargetBoneId = targetBone.id;
        ProjectState.addBone(targetBone);
        // Update the newly created node reference after rebuild
        const nodeRef = ProjectState.hierarchy.getBone(boneId);
        if (nodeRef) nodeRef.ikTargetBoneId = targetBone.id;
        this.render();
      };
    }
    this._el.appendChild(ikBtn);

    // IK chain summary — only when the selected bone is part of a chain.
    // The selectedIKChain getter returns the same triple regardless of which
    // role this bone plays, so we can render either the full editor (effector)
    // or a 1-line "select the effector" hint (parent / target).
    const chain = SelectionState.selectedIKChain;
    if (chain) {
      const isEffector = chain.effector?.id === boneId;
      if (isEffector) {
        this._renderChainEditor(chain);
      } else {
        const note = document.createElement('div');
        note.style.cssText = 'margin-top:8px;padding:6px 8px;background:#2a1f3a;border:1px solid #5a3a7a;color:#c8a8e8;font-size:11px;border-radius:3px';
        note.textContent = `Part of IK chain (effector: ${chain.effector?.name ?? '?'}) — select the effector to edit`;
        this._el.appendChild(note);
      }
    }
  }

  /**
   * The chain summary + bend direction + remove panel, shown only when the
   * selected bone is the effector of an IK chain.
   */
  _renderChainEditor(chain) {
    const { effector, parent, target } = chain;
    const panel = document.createElement('div');
    panel.style.cssText = 'margin-top:8px;padding:8px;background:#1e1830;border:1px solid #5a3a7a;border-radius:3px';

    const header = document.createElement('div');
    header.style.cssText = 'color:#c8a8e8;font-weight:bold;font-size:11px;margin-bottom:6px';
    header.textContent = 'IK Chain';
    panel.appendChild(header);

    const lines = [
      ['Parent',   parent?.name   ?? '(none)'],
      ['Effector', effector?.name ?? '(none)'],
      ['Target',   target?.name   ?? '(none)'],
    ];
    for (const [label, value] of lines) {
      const ln = document.createElement('div');
      ln.style.cssText = 'color:#ddd;font-size:11px;line-height:1.4';
      ln.innerHTML = `<span style="color:#9988aa">${label}:</span> ${value}`;
      panel.appendChild(ln);
    }

    // Bend direction dropdown (±1) — IKSolver uses this for elbow flip.
    const bendRow = document.createElement('div');
    bendRow.style.cssText = 'display:flex;align-items:center;gap:6px;margin-top:8px;font-size:11px;color:#ddd';
    const bendLbl = document.createElement('label');
    bendLbl.textContent = 'Bend';
    bendLbl.style.cssText = 'color:#9988aa';
    const bendSelect = document.createElement('select');
    bendSelect.style.cssText = 'background:#2a2a2a;border:1px solid #444;color:#ddd;padding:2px 4px;border-radius:3px;font-size:11px';
    for (const opt of [['+1', 1], ['-1', -1]]) {
      const o = document.createElement('option');
      o.value = String(opt[1]);
      o.textContent = opt[0];
      bendSelect.appendChild(o);
    }
    bendSelect.value = String(effector?.ikBendDir ?? 1);
    bendSelect.addEventListener('change', () => {
      const dir = parseInt(bendSelect.value);
      effector.ikBendDir = dir;
      const boneData = ProjectState.project.bones.find(b => b.id === effector.id);
      if (boneData) boneData.ikBendDir = dir;
      EventBus.emit('bones:changed');
    });
    bendRow.appendChild(bendLbl);
    bendRow.appendChild(bendSelect);
    panel.appendChild(bendRow);

    // Chain length — how many bones (counting up from the effector) the IK
    // spans. 2 → analytic law-of-cosines; 3+ → FABRIK. Capped at the number
    // of connected ancestors so the chain can't reach past the skeleton root.
    let maxLen = 1, walk = effector;
    while (walk) { maxLen++; walk = ProjectState.hierarchy.getParentNode(walk.id); }
    maxLen = Math.max(2, maxLen - 1);

    const lenRow = document.createElement('div');
    lenRow.style.cssText = 'display:flex;align-items:center;gap:6px;margin-top:8px;font-size:11px;color:#ddd';
    const lenLbl = document.createElement('label');
    lenLbl.textContent = 'Chain length';
    lenLbl.style.cssText = 'color:#9988aa';
    const lenInput = document.createElement('input');
    lenInput.type = 'number';
    lenInput.min = '2';
    lenInput.max = String(maxLen);
    lenInput.value = String(effector?.ikChainLength ?? 2);
    lenInput.style.cssText = 'width:48px;background:#2a2a2a;border:1px solid #444;color:#ddd;padding:2px 4px;border-radius:3px;font-size:16px';
    lenInput.addEventListener('change', () => {
      const n = Math.max(2, Math.min(maxLen, parseInt(lenInput.value) || 2));
      lenInput.value = String(n);
      effector.ikChainLength = n;
      const boneData = ProjectState.project.bones.find(b => b.id === effector.id);
      if (boneData) boneData.ikChainLength = n;
      EventBus.emit('bones:changed');
    });
    const lenHint = document.createElement('span');
    lenHint.style.cssText = 'color:#776688;font-size:10px';
    lenHint.textContent = (effector?.ikChainLength ?? 2) >= 3 ? 'FABRIK' : '2-bone';
    lenRow.appendChild(lenLbl);
    lenRow.appendChild(lenInput);
    lenRow.appendChild(lenHint);
    panel.appendChild(lenRow);

    // Remove button — clears effector.ikTargetBoneId, deletes the target bone.
    const removeBtn = document.createElement('button');
    removeBtn.style.cssText = 'width:100%;margin-top:8px;padding:4px;background:#3a1a1a;border:1px solid #6a3a3a;color:#e8a8a8;cursor:pointer;border-radius:3px;font-size:11px';
    removeBtn.textContent = 'Remove IK chain';
    removeBtn.addEventListener('click', () => {
      const effData = ProjectState.project.bones.find(b => b.id === effector.id);
      if (effData) effData.ikTargetBoneId = null;
      if (effector) effector.ikTargetBoneId = null;
      if (target) ProjectState.deleteBone(target.id);
      EventBus.emit('bones:changed');
      this.render();
    });
    panel.appendChild(removeBtn);

    this._el.appendChild(panel);
  }

  _renderRegion(regionId) {
    const region = ProjectState.project.regions.find(r => r.id === regionId);
    if (!region) return;
    this._row('Name',       'text',   region.name,       val => { region.name = val; EventBus.emit('regions:changed'); });
    // Lock / hide toggles. Effects (gating drag, hiding from render) are
    // respected by ComposeRenderer / LayoutMode (owned by other agents — they
    // read isLocked / isVisible off the region data). Auto-bind here in
    // Presets.js already honours isLocked.
    this._lockHideRow(region, 'regions:changed');
    this._row('Draw Order', 'number', region.drawOrder,  val => { region.drawOrder = parseInt(val); });
    this._info('Vertices',  region.mesh.vertices.length);
    this._info('Triangles', region.mesh.indices.length / 3 | 0);
    this._meshDensityRow(region);
    this._boneSelect('Parent Bone', region.parentBoneId, boneId => {
      region.parentBoneId = boneId || null;
    });

    // ── 4.0: object/scene hierarchy + transform + anchor + opacity ──────────
    // Group parent (object hierarchy). reparentNode emits 'groups:changed' and
    // rebuilds the ObjectHierarchy; no cycle risk for a region.
    this._groupSelect('Group', region.parentGroupId, groupId => {
      ProjectState.reparentNode(region.id, 'region', groupId || null);
      this.render();
    });

    const ct = region.compositeTransform;
    if (ct) {
      this._sectionLabel('Object transform');
      // x/y are stored as the offset dx/dy (the animatable translation; the base
      // x/y is the mesh-centroid pivot). Mirrors how object tracks key x→dx, y→dy.
      this._row('X',      'number', (ct.dx ?? 0).toFixed(2),                 val => { ct.dx = parseFloat(val) || 0; EventBus.emit('inspector:refresh'); });
      this._row('Y',      'number', (ct.dy ?? 0).toFixed(2),                 val => { ct.dy = parseFloat(val) || 0; EventBus.emit('inspector:refresh'); });
      this._row('Rot°',   'number', ((ct.rotation ?? 0) * 180 / Math.PI).toFixed(1), val => { ct.rotation = (parseFloat(val) || 0) * Math.PI / 180; EventBus.emit('inspector:refresh'); });
      this._row('ScaleX', 'number', (ct.scaleX ?? 1).toFixed(3),             val => { ct.scaleX = parseFloat(val) || 1; EventBus.emit('inspector:refresh'); });
      this._row('ScaleY', 'number', (ct.scaleY ?? 1).toFixed(3),             val => { ct.scaleY = parseFloat(val) || 1; EventBus.emit('inspector:refresh'); });
      this._opacityRow(region.opacity ?? 1, val => { region.opacity = val; EventBus.emit('inspector:refresh'); });
      this._anchorRows(
        ct.anchorOffsetX ?? 0, ct.anchorOffsetY ?? 0,
        (x) => { ct.anchorOffsetX = x; EventBus.emit('inspector:refresh'); },
        (y) => { ct.anchorOffsetY = y; EventBus.emit('inspector:refresh'); },
      );
    }

    // Skinned-region warning: its compositeTransform is driven by bones (LBS
    // zeroes it each frame), so per-region object tracks on it are discarded.
    // The supported path is to animate its containing group.
    const skinBindings = ProjectState.project.skin?.regionBindings?.[region.id];
    if (skinBindings && Object.keys(skinBindings).length > 0) {
      this._warning('Skinned part — its own transform is driven by bones. To animate it directly, put it in a group and animate the group.');
    }

    this._keyObjectButton();
  }

  /**
   * Group editor (4.0) — shown when a group is the selected object. Edits the
   * group's localTransform / opacity / anchors and its parent group + bone.
   */
  _renderGroup(groupId) {
    const g = (ProjectState.project.groups ?? []).find(x => x.id === groupId);
    if (!g) { this._el.innerHTML = '<div style="padding:8px;color:#666;font-size:11px">Group not found</div>'; return; }

    this._row('Name', 'text', g.name, val => { g.name = val || g.name; EventBus.emit('groups:changed'); });
    this._lockHideRow(g, 'groups:changed');

    // Parent group — reparentNode rejects cycles (returns false).
    this._groupSelect('Parent Group', g.parentGroupId, parentId => {
      const ok = ProjectState.reparentNode(g.id, 'group', parentId || null);
      if (!ok) EventBus.emit('hint', 'Cannot nest a group inside itself or its descendant.');
      this.render();
    }, g.id /* exclude self from options */);

    // Optional bone attachment (mirrors region.parentBoneId).
    this._boneSelect('Parent Bone', g.parentBoneId, boneId => {
      g.parentBoneId = boneId || null;
      ProjectState.objectHierarchy.rebuild(ProjectState.project.groups, ProjectState.project.regions);
      EventBus.emit('groups:changed');
    });

    const lt = g.localTransform;
    this._sectionLabel('Group transform');
    this._row('X',      'number', (lt.x ?? 0).toFixed(2),                  val => { lt.x = parseFloat(val) || 0; EventBus.emit('inspector:refresh'); });
    this._row('Y',      'number', (lt.y ?? 0).toFixed(2),                  val => { lt.y = parseFloat(val) || 0; EventBus.emit('inspector:refresh'); });
    this._row('Rot°',   'number', ((lt.rotation ?? 0) * 180 / Math.PI).toFixed(1), val => { lt.rotation = (parseFloat(val) || 0) * Math.PI / 180; EventBus.emit('inspector:refresh'); });
    this._row('ScaleX', 'number', (lt.scaleX ?? 1).toFixed(3),            val => { lt.scaleX = parseFloat(val) || 1; EventBus.emit('inspector:refresh'); });
    this._row('ScaleY', 'number', (lt.scaleY ?? 1).toFixed(3),            val => { lt.scaleY = parseFloat(val) || 1; EventBus.emit('inspector:refresh'); });
    this._opacityRow(g.opacity ?? 1, val => { g.opacity = val; EventBus.emit('inspector:refresh'); });
    this._anchorRows(
      g.anchorOffsetX ?? 0, g.anchorOffsetY ?? 0,
      (x) => { g.anchorOffsetX = x; EventBus.emit('inspector:refresh'); },
      (y) => { g.anchorOffsetY = y; EventBus.emit('inspector:refresh'); },
    );

    this._keyObjectButton();
  }

  /**
   * Two icon-buttons: lock toggle (closed = locked, open = unlocked) and
   * visibility toggle (open eye = visible, slashed eye = hidden).
   *
   * `target` is the region or bone *data* (so we mutate the persisted field,
   * not the live BoneNode). `changeEvent` is the bus event to fire so the
   * renderer / list views refresh.
   */
  _lockHideRow(target, changeEvent) {
    if (!target) return;
    const row = document.createElement('div');
    row.className = 'inspector-row';
    const lbl = document.createElement('label');
    lbl.textContent = 'Lock / Hide';
    const group = document.createElement('div');
    group.style.cssText = 'display:flex;gap:4px;flex:1;max-width:120px';

    const btnStyle = 'flex:1;padding:4px 6px;background:#2a2a2a;border:1px solid #444;color:#ddd;cursor:pointer;border-radius:3px;font-size:14px;line-height:1';
    const lockBtn = document.createElement('button');
    lockBtn.style.cssText = btnStyle;
    lockBtn.title = target.isLocked ? 'Unlock' : 'Lock';
    lockBtn.textContent = target.isLocked ? '🔒' : '🔓';
    lockBtn.addEventListener('click', () => {
      target.isLocked = !target.isLocked;
      EventBus.emit(changeEvent);
      this.render();
    });

    const visBtn = document.createElement('button');
    visBtn.style.cssText = btnStyle;
    const visible = target.isVisible !== false; // undefined → treat as visible
    visBtn.title = visible ? 'Hide' : 'Show';
    visBtn.textContent = visible ? '👁' : '👁‍🗨';
    visBtn.addEventListener('click', () => {
      target.isVisible = !(target.isVisible !== false);
      EventBus.emit(changeEvent);
      this.render();
    });

    group.appendChild(lockBtn);
    group.appendChild(visBtn);
    row.appendChild(lbl);
    row.appendChild(group);
    this._el.appendChild(row);
  }

  /**
   * Mesh density slider: 8 (dense) – 80 (sparse) px grid spacing.
   * Re-meshes the region on release (change event, not input), resets composite
   * data, and re-paints the parent-bone binding at 50% on the new vertex set.
   */
  _meshDensityRow(region) {
    const row = document.createElement('div');
    row.className = 'inspector-row';
    const lbl = document.createElement('label');
    const current = region.meshGridSpacing ?? 24;
    lbl.textContent = `Mesh density (${current} → ${region.mesh.vertices.length} verts)`;
    const input = document.createElement('input');
    input.type = 'range';
    input.min = '8';
    input.max = '80';
    input.step = '1';
    input.value = String(current);
    input.style.cssText = 'flex:1;max-width:120px';
    input.addEventListener('change', () => {
      const newSpacing = parseInt(input.value);
      region.meshGridSpacing = newSpacing;

      const atlas = ProjectState.project.atlas;
      const { vertices, indices } = MeshHelper.fromPolygonWithDensity(
        region.polygon, atlas.width, atlas.height, { gridSpacing: newSpacing }
      );
      region.mesh = { vertices, indices };

      // Stale composite state references old vertex IDs; drop and re-init.
      region.compositeTransform = null;
      region.compositeVertexPositions = null;
      ProjectState.initCompositeData(region);

      // Old vertex IDs are now gone — wipe the per-region binding before
      // re-painting weights, otherwise stale entries persist in the table.
      const skin = ProjectState.project.skin;
      delete skin.regionBindings[region.id];
      if (region.parentBoneId) {
        for (const v of region.mesh.vertices) {
          SkinHelper.setWeight(skin, region.id, v.id, region.parentBoneId, 0.5, false);
        }
      }

      ProjectState.updateRegionMesh(region);
      this.render();
    });
    row.appendChild(lbl);
    row.appendChild(input);
    this._el.appendChild(row);
  }

  _row(label, type, value, onChange) {
    const row = document.createElement('div');
    row.className = 'inspector-row';
    const lbl = document.createElement('label');
    lbl.textContent = label;
    const input = document.createElement('input');
    input.type  = type;
    input.value = value;
    if (type === 'number') input.step = '0.1';
    input.addEventListener('change', () => onChange(input.value));
    row.appendChild(lbl);
    row.appendChild(input);
    this._el.appendChild(row);
  }

  _info(label, value) {
    const row = document.createElement('div');
    row.className = 'inspector-row';
    row.innerHTML = `<label>${label}</label><span style="color:#ddd">${value}</span>`;
    this._el.appendChild(row);
  }

  _boneSelect(label, currentBoneId, onChange) {
    const row = document.createElement('div');
    row.className = 'inspector-row';
    const lbl = document.createElement('label');
    lbl.textContent = label;
    const select = document.createElement('select');
    select.style.cssText = 'background:#2a2a2a;border:1px solid #444;color:#ddd;padding:2px 4px;border-radius:3px;font-size:11px;max-width:120px';
    const noneOpt = document.createElement('option');
    noneOpt.value = '';
    noneOpt.textContent = '(none)';
    select.appendChild(noneOpt);
    for (const bone of ProjectState.project.bones) {
      const opt = document.createElement('option');
      opt.value = bone.id;
      opt.textContent = bone.name;
      select.appendChild(opt);
    }
    select.value = currentBoneId ?? '';
    select.addEventListener('change', () => onChange(select.value));
    row.appendChild(lbl);
    row.appendChild(select);
    this._el.appendChild(row);
  }

  // ── 4.0 helpers (object/scene animation) ────────────────────────────────────

  /**
   * Group <select> (object hierarchy parent). Mirrors _boneSelect. `excludeId`
   * (a group's own id) is omitted from the option list so a group can't be
   * offered itself as its parent.
   */
  _groupSelect(label, currentGroupId, onChange, excludeId = null) {
    const row = document.createElement('div');
    row.className = 'inspector-row';
    const lbl = document.createElement('label');
    lbl.textContent = label;
    const select = document.createElement('select');
    select.style.cssText = 'background:#2a2a2a;border:1px solid #444;color:#ddd;padding:2px 4px;border-radius:3px;font-size:11px;max-width:120px';
    const noneOpt = document.createElement('option');
    noneOpt.value = '';
    noneOpt.textContent = '(scene root)';
    select.appendChild(noneOpt);
    for (const group of ProjectState.project.groups ?? []) {
      if (group.id === excludeId) continue;
      const opt = document.createElement('option');
      opt.value = group.id;
      opt.textContent = group.name;
      select.appendChild(opt);
    }
    select.value = currentGroupId ?? '';
    select.addEventListener('change', () => onChange(select.value));
    row.appendChild(lbl);
    row.appendChild(select);
    this._el.appendChild(row);
  }

  /** A thin section divider/label between groups of rows. */
  _sectionLabel(text) {
    const div = document.createElement('div');
    div.style.cssText = 'margin:8px 0 2px;padding:2px 0;font-size:9.5px;color:#777;text-transform:uppercase;letter-spacing:0.5px;border-bottom:1px solid #2a2a2a';
    div.textContent = text;
    this._el.appendChild(div);
  }

  /** Opacity slider 0..1 with a numeric readout. */
  _opacityRow(value, onChange) {
    const row = document.createElement('div');
    row.className = 'inspector-row';
    const lbl = document.createElement('label');
    lbl.textContent = 'Opacity';
    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;align-items:center;gap:6px;flex:1;max-width:120px';
    const input = document.createElement('input');
    input.type = 'range';
    input.min = '0'; input.max = '1'; input.step = '0.01';
    input.value = String(value);
    input.style.cssText = 'flex:1';
    const readout = document.createElement('span');
    readout.style.cssText = 'font-size:11px;color:#888;width:28px;text-align:right;font-variant-numeric:tabular-nums';
    readout.textContent = Number(value).toFixed(2);
    input.addEventListener('input', () => {
      const v = parseFloat(input.value);
      readout.textContent = v.toFixed(2);
      onChange(v);
    });
    wrap.appendChild(input);
    wrap.appendChild(readout);
    row.appendChild(lbl);
    row.appendChild(wrap);
    this._el.appendChild(row);
  }

  /**
   * Anchor X / Y numeric rows + a "Pick in viewport" button. The button arms
   * AnimateMode's anchor-edit gesture (the next object drag moves the pivot)
   * via an EventBus message that main.js wires to the live AnimateMode.
   */
  _anchorRows(ax, ay, onX, onY) {
    this._row('Anchor X', 'number', (ax ?? 0).toFixed(2), val => onX(parseFloat(val) || 0));
    this._row('Anchor Y', 'number', (ay ?? 0).toFixed(2), val => onY(parseFloat(val) || 0));
    const btn = document.createElement('button');
    btn.style.cssText = 'width:100%;margin-top:4px;padding:4px;background:#22332f;border:1px solid #2f6b60;color:#7fd9cb;cursor:pointer;border-radius:3px;font-size:11px';
    btn.textContent = '⊹ Pick anchor in viewport';
    btn.title = 'Then drag in the canvas to place the pivot';
    btn.addEventListener('click', () => {
      EventBus.emit('animate:pickAnchor');
      EventBus.emit('hint', 'Drag in the canvas to place the anchor (pivot).');
    });
    this._el.appendChild(btn);
  }

  /** One-line caution banner. */
  _warning(text) {
    const div = document.createElement('div');
    div.style.cssText = 'margin-top:8px;padding:6px 8px;background:#332a1a;border:1px solid #6b5a2f;color:#e8c87a;font-size:10.5px;line-height:1.4;border-radius:3px';
    div.textContent = text;
    this._el.appendChild(div);
  }

  /**
   * "Key Object" button — records keyframes for the selected object at the
   * playhead. Reuses the existing 'animate:addKeyframe' bus event (wired in
   * main.js to AnimateMode.recordKeyframe, which branches on the object slot).
   */
  _keyObjectButton() {
    const btn = document.createElement('button');
    btn.style.cssText = 'width:100%;margin-top:8px;padding:6px;background:#14302c;border:1px solid #2f6b60;color:#2fb3a3;cursor:pointer;border-radius:3px;font-size:12px;font-weight:600';
    btn.textContent = '◆ Key Object';
    btn.title = 'Record this object’s transform at the playhead';
    btn.addEventListener('click', () => EventBus.emit('animate:addKeyframe'));
    this._el.appendChild(btn);
  }
}
