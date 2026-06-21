import { ProjectLibrary } from '../data/ProjectLibrary.js';
import { newProject, openProject, saveCurrentNow, getCurrentProjectId } from '../data/Persistence.js';
import { saveToDisk, openFromDisk, HAS_FS_SAVE } from '../data/diskIO.js';
import { exportProject } from '../data/serializer.js';
import { toast } from './Toast.js';
import { EventBus } from '../utils/EventBus.js';

/**
 * Project-management UI (docs/_projects-ui-spec.md). Self-contained, self-mounting
 * like ParameterPanel: injects a read-only "current project" chip + a "Projects ▾"
 * dropdown into #toolbar-actions, a thumbnail-gallery modal into <body>, and a
 * guarded <style> into <head>. index.html is NOT edited.
 *
 * Every verb is wired to the already-shipped Persistence / ProjectLibrary / diskIO
 * helpers — this module never touches ProjectState.loadProject/uploadAtlas directly,
 * and keys orientation off the real `project:opened` / `projects:changed` events.
 */
export class ProjectMenu {
  constructor() {
    this._galleryOpen = false;
    this._dropdownOpen = false;
    this._dropdownEl = null;
    this._galleryKeyHandler = null;
    this._dropdownOutsideHandler = null;
    this._dropdownKeyHandler = null;
    this._lastSaveHandle = null; // cached FileSystemFileHandle for one-tap re-save

    this._injectStyles();
    this._buildToolbarControl();
    this._buildGalleryModal();

    EventBus.on('project:opened', () => {
      this.refreshChip();
      if (this._galleryOpen) this._renderGrid();
    });
    EventBus.on('projects:changed', () => {
      this.refreshChip();
      if (this._galleryOpen) this._renderGrid();
    });

    this.refreshChip();
  }

  // ── Toolbar control: chip + Projects ▾ button ───────────────────────────────

  _buildToolbarControl() {
    const actions = document.getElementById('toolbar-actions');
    if (!actions) return;

    // Projects ▾ button.
    const btn = document.createElement('button');
    btn.className = 'header-btn';
    btn.id = 'proj-menu-btn';
    btn.textContent = 'Projects ▾';
    btn.title = 'Open, create and manage projects';
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      this._toggleDropdown();
    });
    this._menuBtn = btn;

    // Read-only current-project name chip (NOT a button — no click handler).
    const chip = document.createElement('span');
    chip.id = 'proj-name-chip';
    chip.title = 'No Project';
    const glyph = document.createElement('span');
    glyph.className = 'proj-chip-glyph';
    glyph.textContent = '📁';
    glyph.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.className = 'proj-chip-name';
    label.textContent = 'No Project';
    chip.appendChild(glyph);
    chip.appendChild(label);
    this._chipEl = chip;
    this._chipLabelEl = label;

    // Final left-to-right order: chip, button, undo, redo, … → prepend button first,
    // then prepend chip so chip lands ahead of it.
    actions.prepend(btn);
    actions.prepend(chip);
  }

  /** Re-read the current project's meta and update the chip text + tooltip. */
  async refreshChip() {
    if (!this._chipLabelEl) return;
    let name = null;
    try {
      const id = getCurrentProjectId();
      if (id) {
        const meta = await ProjectLibrary.getMeta(id);
        name = meta?.name ?? null;
      }
    } catch {
      name = null;
    }
    if (name) {
      this._chipLabelEl.textContent = name;
      this._chipEl.title = name;
      this._chipEl.classList.remove('empty');
    } else {
      this._chipLabelEl.textContent = 'No Project';
      this._chipEl.title = 'No Project';
      this._chipEl.classList.add('empty');
    }
  }

  // ── Dropdown menu ───────────────────────────────────────────────────────────

  _toggleDropdown() {
    if (this._dropdownOpen) this._closeDropdown();
    else this._openDropdown();
  }

  _openDropdown() {
    if (this._dropdownOpen) return;
    const hasCurrent = !!getCurrentProjectId();
    const mobile = window.innerWidth < 600;

    const menu = document.createElement('div');
    menu.className = 'proj-dropdown' + (mobile ? ' proj-dropdown-sheet' : '');
    menu.setAttribute('role', 'menu');

    const items = [
      { label: '+ New Project', onClick: () => this._doNew() },
      { label: 'Open…', onClick: () => this.openGallery() },
      { sep: true },
      {
        label: HAS_FS_SAVE ? 'Save to File' : 'Download .mmp.json',
        title: HAS_FS_SAVE ? undefined : 'Downloads a .mmp.json file',
        onClick: () => this._doSaveToFile(),
      },
      { sep: true },
      { label: 'Rename', disabled: !hasCurrent, onClick: () => this._doRenameCurrent() },
      { label: 'Duplicate', disabled: !hasCurrent, onClick: () => this._doDuplicate(getCurrentProjectId()) },
      { sep: true },
      { label: 'Delete…', disabled: !hasCurrent, danger: true, onClick: () => this._doDeleteCurrent() },
      { sep: true },
      { label: 'Import from File', onClick: () => this._doImport() },
      { label: 'Export to File', onClick: () => this._doExport() },
    ];

    for (const it of items) {
      if (it.sep) {
        const hr = document.createElement('div');
        hr.className = 'proj-dropdown-sep';
        menu.appendChild(hr);
        continue;
      }
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'proj-dropdown-item' + (it.danger ? ' danger' : '');
      b.textContent = it.label;
      b.setAttribute('role', 'menuitem');
      if (it.title) b.title = it.title;
      if (it.disabled) {
        b.disabled = true;
      } else {
        b.addEventListener('click', () => {
          this._closeDropdown();
          it.onClick();
        });
      }
      menu.appendChild(b);
    }

    document.body.appendChild(menu);
    this._dropdownEl = menu;
    this._dropdownOpen = true;
    this._menuBtn?.classList.add('active');

    if (!mobile) {
      // Anchor directly below the button.
      const r = this._menuBtn.getBoundingClientRect();
      menu.style.top = `${Math.round(r.bottom + 4)}px`;
      // Right-align to the button so it doesn't overflow the viewport edge.
      const left = Math.max(8, Math.round(r.right - menu.offsetWidth));
      menu.style.left = `${left}px`;
    }

    // Outside click (mousedown) dismisses.
    this._dropdownOutsideHandler = (e) => {
      if (!menu.contains(e.target) && e.target !== this._menuBtn) this._closeDropdown();
    };
    document.addEventListener('mousedown', this._dropdownOutsideHandler);

    // Keyboard nav within the dropdown.
    this._dropdownKeyHandler = (e) => this._onDropdownKey(e);
    menu.addEventListener('keydown', this._dropdownKeyHandler);

    // Focus first enabled item for keyboard users.
    const first = menu.querySelector('.proj-dropdown-item:not(:disabled)');
    first?.focus();
  }

  _closeDropdown() {
    if (!this._dropdownOpen) return;
    if (this._dropdownOutsideHandler) {
      document.removeEventListener('mousedown', this._dropdownOutsideHandler);
      this._dropdownOutsideHandler = null;
    }
    this._dropdownEl?.remove();
    this._dropdownEl = null;
    this._dropdownKeyHandler = null;
    this._dropdownOpen = false;
    this._menuBtn?.classList.remove('active');
  }

  _onDropdownKey(e) {
    const menu = this._dropdownEl;
    if (!menu) return;
    const itemsList = Array.from(menu.querySelectorAll('.proj-dropdown-item:not(:disabled)'));
    const idx = itemsList.indexOf(document.activeElement);

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this._closeDropdown();
      this._menuBtn?.focus();
    } else if (e.key === 'Tab') {
      // Tab closes the menu and returns focus to the trigger.
      e.preventDefault();
      this._closeDropdown();
      this._menuBtn?.focus();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = itemsList[Math.min(itemsList.length - 1, (idx < 0 ? -1 : idx) + 1)];
      next?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = itemsList[Math.max(0, (idx < 0 ? itemsList.length : idx) - 1)];
      prev?.focus();
    } else if (e.key === 'Enter' || e.key === ' ') {
      // Native <button> handles activation; just stop the app's global shortcuts.
      e.stopPropagation();
    }
  }

  // ── Gallery modal ────────────────────────────────────────────────────────────

  _buildGalleryModal() {
    const overlay = document.createElement('div');
    overlay.className = 'proj-overlay hidden';
    overlay.id = 'proj-gallery-overlay';
    overlay.addEventListener('mousedown', (e) => {
      if (e.target === overlay) this.closeGallery();
    });

    const panel = document.createElement('div');
    panel.className = 'proj-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Your Projects');

    // Header.
    const header = document.createElement('div');
    header.className = 'proj-modal-header';
    const title = document.createElement('span');
    title.className = 'proj-modal-title';
    title.textContent = 'Your Projects';
    const headerBtns = document.createElement('div');
    headerBtns.className = 'proj-modal-header-btns';
    const newBtn = document.createElement('button');
    newBtn.className = 'header-btn primary';
    newBtn.textContent = '+ New Project';
    newBtn.addEventListener('click', () => this._doNew());
    const closeBtn = document.createElement('button');
    closeBtn.className = 'header-btn subtle';
    closeBtn.textContent = '✕';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.addEventListener('click', () => this.closeGallery());
    headerBtns.appendChild(newBtn);
    headerBtns.appendChild(closeBtn);
    header.appendChild(title);
    header.appendChild(headerBtns);

    // Filter input.
    const filterWrap = document.createElement('div');
    filterWrap.className = 'proj-filter-wrap';
    const filter = document.createElement('input');
    filter.type = 'text';
    filter.className = 'proj-filter';
    filter.placeholder = 'Filter…';
    filter.addEventListener('input', () => this._applyFilter());
    filterWrap.appendChild(filter);
    this._filterEl = filter;
    this._filterWrapEl = filterWrap;

    // Grid (also hosts skeleton / empty / error states).
    const grid = document.createElement('div');
    grid.className = 'proj-grid';
    this._gridEl = grid;

    panel.appendChild(header);
    panel.appendChild(filterWrap);
    panel.appendChild(grid);
    overlay.appendChild(panel);
    document.body.appendChild(overlay);

    this._overlayEl = overlay;
  }

  openGallery() {
    if (!this._overlayEl) return;
    this._closeDropdown();
    this._galleryOpen = true;
    this._overlayEl.classList.remove('hidden');
    if (this._filterEl) this._filterEl.value = '';

    // Single keydown listener while the gallery is open.
    this._galleryKeyHandler = (e) => this._onGalleryKey(e);
    document.addEventListener('keydown', this._galleryKeyHandler, true);

    this._renderGrid();
  }

  closeGallery() {
    if (!this._galleryOpen) return;
    this._galleryOpen = false;
    this._overlayEl?.classList.add('hidden');
    if (this._galleryKeyHandler) {
      document.removeEventListener('keydown', this._galleryKeyHandler, true);
      this._galleryKeyHandler = null;
    }
  }

  _onGalleryKey(e) {
    if (e.key !== 'Escape') return;
    // Esc cancels an in-progress inline rename/delete first (one level at a time).
    const activeInline = this._gridEl?.querySelector('.proj-card-overlay');
    if (activeInline) {
      e.preventDefault();
      e.stopPropagation();
      activeInline.remove();
      return;
    }
    const cardMenu = document.querySelector('.proj-card-menu');
    if (cardMenu) {
      e.preventDefault();
      e.stopPropagation();
      cardMenu.remove();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    this.closeGallery();
  }

  // ── Grid rendering: skeleton → cards / empty / error ─────────────────────────

  _renderSkeleton() {
    this._gridEl.className = 'proj-grid';
    this._gridEl.innerHTML = '';
    this._filterWrapEl?.classList.remove('hidden');
    for (let i = 0; i < 3; i++) {
      const sk = document.createElement('div');
      sk.className = 'proj-skeleton';
      this._gridEl.appendChild(sk);
    }
  }

  async _renderGrid() {
    if (!this._gridEl || !this._galleryOpen) return;
    this._renderSkeleton();

    let list;
    try {
      list = await ProjectLibrary.list();
    } catch (err) {
      console.error('[mmp] failed to load project list:', err);
      this._renderError();
      return;
    }
    if (!this._galleryOpen) return; // closed while awaiting

    this._projects = list;
    this._currentIdSnapshot = getCurrentProjectId();

    if (!list.length) {
      this._renderEmpty();
      return;
    }
    this._renderCards();
  }

  _renderError() {
    this._gridEl.className = 'proj-grid proj-grid-centered';
    this._gridEl.innerHTML = '';
    this._filterWrapEl?.classList.add('hidden');
    const block = document.createElement('div');
    block.className = 'proj-error-block';
    const msg = document.createElement('div');
    msg.className = 'proj-error-msg';
    msg.textContent = 'Could not load projects — check browser storage permissions.';
    const retry = document.createElement('button');
    retry.className = 'header-btn';
    retry.textContent = 'Retry';
    retry.addEventListener('click', () => this._renderGrid());
    block.appendChild(msg);
    block.appendChild(retry);
    this._gridEl.appendChild(block);
  }

  _renderEmpty() {
    this._gridEl.className = 'proj-grid proj-grid-centered';
    this._gridEl.innerHTML = '';
    this._filterWrapEl?.classList.add('hidden');
    const block = document.createElement('div');
    block.className = 'proj-empty-block';
    const icon = document.createElement('div');
    icon.className = 'proj-empty-icon';
    icon.textContent = '📂';
    const heading = document.createElement('div');
    heading.className = 'proj-empty-heading';
    heading.textContent = 'No projects yet';
    const sub = document.createElement('div');
    sub.className = 'proj-empty-sub';
    sub.textContent = 'Create a new project or import an existing .mmp.json file.';
    const btns = document.createElement('div');
    btns.className = 'proj-empty-btns';
    const newBtn = document.createElement('button');
    newBtn.className = 'header-btn primary';
    newBtn.textContent = 'New Project';
    newBtn.addEventListener('click', () => this._doNew());
    const importBtn = document.createElement('button');
    importBtn.className = 'header-btn';
    importBtn.textContent = 'Import File';
    importBtn.addEventListener('click', () => this._doImport());
    btns.appendChild(newBtn);
    btns.appendChild(importBtn);
    block.appendChild(icon);
    block.appendChild(heading);
    block.appendChild(sub);
    block.appendChild(btns);
    this._gridEl.appendChild(block);
  }

  _renderCards() {
    this._gridEl.className = 'proj-grid';
    this._gridEl.innerHTML = '';
    this._filterWrapEl?.classList.remove('hidden');
    const currentId = this._currentIdSnapshot;
    for (const meta of this._projects) {
      this._gridEl.appendChild(this._buildCard(meta, meta.id === currentId));
    }
    this._applyFilter();
  }

  _buildCard(meta, isCurrent) {
    const card = document.createElement('div');
    card.className = 'proj-card' + (isCurrent ? ' current' : '');
    card.tabIndex = 0;
    card.dataset.name = (meta.name || '').toLowerCase();
    card.dataset.id = meta.id;

    const open = () => this._doOpen(meta.id, meta.name, card);
    card.addEventListener('click', open);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); open(); }
    });

    // Thumbnail.
    const thumb = document.createElement('div');
    thumb.className = 'proj-thumb';
    if (meta.thumbnail) {
      const img = document.createElement('img');
      img.src = meta.thumbnail;
      img.alt = '';
      thumb.appendChild(img);
    } else {
      const ph = document.createElement('div');
      ph.className = 'proj-thumb-placeholder';
      ph.textContent = '🎨';
      thumb.appendChild(ph);
    }
    card.appendChild(thumb);

    // Name.
    const name = document.createElement('div');
    name.className = 'proj-card-name';
    name.textContent = meta.name || 'Untitled';
    name.title = meta.name || 'Untitled';
    card.appendChild(name);

    // Relative updated time.
    const time = document.createElement('div');
    time.className = 'proj-card-time';
    time.textContent = this._relTime(meta.updatedAt);
    card.appendChild(time);

    // OPEN badge for the current project.
    if (isCurrent) {
      const badge = document.createElement('div');
      badge.className = 'proj-open-badge';
      badge.textContent = 'OPEN';
      card.appendChild(badge);
    }

    // Per-card "⋯" menu trigger.
    const dots = document.createElement('button');
    dots.className = 'proj-card-dots';
    dots.textContent = '⋯';
    dots.setAttribute('aria-label', 'Project actions');
    dots.addEventListener('click', (e) => {
      e.stopPropagation();
      this._openCardMenu(dots, meta);
    });
    card.appendChild(dots);

    return card;
  }

  _applyFilter() {
    if (!this._gridEl) return;
    const q = (this._filterEl?.value || '').trim().toLowerCase();
    for (const card of this._gridEl.querySelectorAll('.proj-card')) {
      const match = !q || card.dataset.name.includes(q);
      card.style.display = match ? '' : 'none';
    }
  }

  // ── Per-card "⋯" popover ─────────────────────────────────────────────────────

  _openCardMenu(anchor, meta) {
    document.querySelector('.proj-card-menu')?.remove();

    const menu = document.createElement('div');
    menu.className = 'proj-card-menu';

    const items = [
      { label: 'Rename', onClick: () => this._doRenameCard(meta) },
      { label: 'Duplicate', onClick: () => this._doDuplicate(meta.id) },
      {
        label: HAS_FS_SAVE ? 'Save to File' : 'Download .mmp.json',
        title: HAS_FS_SAVE ? undefined : 'Downloads a .mmp.json file',
        disabled: meta.id !== getCurrentProjectId(),
        onClick: () => this._doSaveToFile(),
      },
      { label: 'Delete', danger: true, onClick: () => this._doDeleteCard(meta) },
    ];

    for (const it of items) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'proj-card-menu-item' + (it.danger ? ' danger' : '');
      b.textContent = it.label;
      if (it.title) b.title = it.title;
      if (it.disabled) {
        b.disabled = true;
      } else {
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          menu.remove();
          it.onClick();
        });
      }
      menu.appendChild(b);
    }

    document.body.appendChild(menu);
    const r = anchor.getBoundingClientRect();
    const top = Math.round(r.bottom + 4);
    const left = Math.max(8, Math.round(r.right - menu.offsetWidth));
    menu.style.top = `${Math.min(top, window.innerHeight - menu.offsetHeight - 8)}px`;
    menu.style.left = `${left}px`;

    const close = (e) => {
      if (!menu.contains(e.target) && e.target !== anchor) {
        menu.remove();
        document.removeEventListener('mousedown', close);
      }
    };
    // Defer so the opening click doesn't immediately close it.
    setTimeout(() => document.addEventListener('mousedown', close), 0);
  }

  // ── Inline card overlays: rename + delete-confirm ────────────────────────────

  _cardEl(id) {
    return this._gridEl?.querySelector(`.proj-card[data-id="${CSS.escape(id)}"]`) ?? null;
  }

  _renameOverlay(host, currentName, onCommit) {
    host.querySelector('.proj-card-overlay')?.remove();
    const ov = document.createElement('div');
    ov.className = 'proj-card-overlay';
    ov.addEventListener('click', (e) => e.stopPropagation());

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'proj-inline-input';
    input.value = currentName || '';

    const btns = document.createElement('div');
    btns.className = 'proj-inline-btns';
    const cancel = document.createElement('button');
    cancel.className = 'proj-inline-btn';
    cancel.textContent = 'Cancel';
    const confirm = document.createElement('button');
    confirm.className = 'proj-inline-btn confirm';
    confirm.textContent = 'Save';

    const isValid = () => input.value.trim().length > 0;
    const syncValid = () => { confirm.disabled = !isValid(); };
    syncValid();

    const commit = () => {
      if (!isValid()) {
        input.classList.add('invalid');
        input.classList.remove('shake');
        // reflow to restart the animation
        void input.offsetWidth;
        input.classList.add('shake');
        input.focus();
        return;
      }
      ov.remove();
      onCommit(input.value.trim());
    };
    const close = () => ov.remove();

    input.addEventListener('input', () => { input.classList.remove('invalid'); syncValid(); });
    input.addEventListener('blur', () => { if (!isValid()) input.classList.add('invalid'); });
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); commit(); }
      else if (e.key === 'Escape') { e.preventDefault(); close(); }
    });
    cancel.addEventListener('click', (e) => { e.stopPropagation(); close(); });
    confirm.addEventListener('click', (e) => { e.stopPropagation(); commit(); });

    btns.appendChild(cancel);
    btns.appendChild(confirm);
    ov.appendChild(input);
    ov.appendChild(btns);
    host.appendChild(ov);
    input.focus();
    input.select();
  }

  _confirmOverlay(host, message, onConfirm) {
    host.querySelector('.proj-card-overlay')?.remove();
    const ov = document.createElement('div');
    ov.className = 'proj-card-overlay danger';
    ov.addEventListener('click', (e) => e.stopPropagation());

    const msg = document.createElement('div');
    msg.className = 'proj-confirm-msg';
    msg.textContent = message;

    const btns = document.createElement('div');
    btns.className = 'proj-inline-btns';
    const cancel = document.createElement('button');
    cancel.className = 'proj-inline-btn';
    cancel.textContent = 'Cancel';
    const del = document.createElement('button');
    del.className = 'proj-inline-btn danger';
    del.textContent = 'Delete';

    cancel.addEventListener('click', (e) => { e.stopPropagation(); ov.remove(); });
    del.addEventListener('click', (e) => { e.stopPropagation(); ov.remove(); onConfirm(); });

    btns.appendChild(cancel);
    btns.appendChild(del);
    ov.appendChild(msg);
    ov.appendChild(btns);
    host.appendChild(ov);
    del.focus();
  }

  /** Skeleton overlay shown on a card while an async op (e.g. open) runs. */
  _cardSpinner(host) {
    host.querySelector('.proj-card-overlay')?.remove();
    const ov = document.createElement('div');
    ov.className = 'proj-card-overlay spinner';
    const sp = document.createElement('div');
    sp.className = 'proj-spinner';
    ov.appendChild(sp);
    host.appendChild(ov);
    return ov;
  }

  // ── Actions (each mapped to its exact API call per spec §3) ──────────────────

  async _doNew() {
    try {
      await newProject('Untitled');
      toast('New project created', 'success');
      this.closeGallery();
    } catch (err) {
      console.error('[mmp] new project failed:', err);
      toast('Could not create project', 'error');
    }
  }

  async _doOpen(id, name, cardEl) {
    const host = cardEl || this._cardEl(id);
    const spinner = host ? this._cardSpinner(host) : null;
    try {
      const ok = await openProject(id);
      if (ok === false) {
        toast('Could not open project', 'error');
        return;
      }
      toast('Opened ' + (name || 'project'), 'success');
      this.closeGallery();
    } catch (err) {
      console.error('[mmp] open project failed:', err);
      toast('Could not open project — data may be corrupted', 'error');
    } finally {
      spinner?.remove();
    }
  }

  async _doSaveToFile() {
    try {
      await saveCurrentNow();
      const { handle, method } = await saveToDisk(
        this._lastSaveHandle ? { handle: this._lastSaveHandle } : {}
      );
      if (handle) this._lastSaveHandle = handle; // cache for one-tap re-save
      toast(method === 'fsa' ? 'Saved to disk' : 'Downloaded .mmp.json', 'success');
    } catch (err) {
      if (err?.name === 'AbortError') return; // user cancelled the picker
      console.error('[mmp] save to file failed:', err);
      toast('Could not save to file', 'error');
    }
  }

  _doRenameCurrent() {
    const id = getCurrentProjectId();
    if (!id) return;
    ProjectLibrary.getMeta(id).then((meta) => {
      this.openGallery();
      const host = this._cardEl(id);
      const commit = (newName) => this._commitRename(id, newName);
      if (host) this._renameOverlay(host, meta?.name || '', commit);
      else this._renameOverlay(this._gridEl, meta?.name || '', commit); // fallback if not in list yet
    });
  }

  _doRenameCard(meta) {
    const host = this._cardEl(meta.id) || this._gridEl;
    this._renameOverlay(host, meta.name || '', (newName) => this._commitRename(meta.id, newName));
  }

  async _commitRename(id, newName) {
    try {
      await ProjectLibrary.rename(id, newName);
      EventBus.emit('projects:changed');
      toast('Renamed to ' + newName, 'success');
    } catch (err) {
      console.error('[mmp] rename failed:', err);
      toast('Could not rename project', 'error');
    }
  }

  async _doDuplicate(id) {
    if (!id) return;
    try {
      const meta = await ProjectLibrary.getMeta(id);
      const newId = await ProjectLibrary.duplicate(id);
      EventBus.emit('projects:changed');
      const copyName = (meta?.name || 'Untitled') + ' copy';
      if (newId) toast('Duplicated as "' + copyName + '"', 'success');
      else toast('Could not duplicate project', 'error');
    } catch (err) {
      console.error('[mmp] duplicate failed:', err);
      toast('Could not duplicate project', 'error');
    }
  }

  async _doDeleteCurrent() {
    const id = getCurrentProjectId();
    if (!id) return;
    const meta = await ProjectLibrary.getMeta(id);
    const name = meta?.name || 'Untitled';
    this.openGallery();
    // Determine if this is the only project for the confirm copy.
    let only = false;
    try {
      const list = await ProjectLibrary.list();
      only = list.length <= 1;
    } catch { /* fall back to generic copy */ }
    const host = this._cardEl(id) || this._gridEl;
    const message = only
      ? `Delete "${name}"? This is your only project. A new blank one will be created.`
      : `Delete "${name}"? This cannot be undone.`;
    this._confirmOverlay(host, message, () => this._commitDelete(id, true));
  }

  _doDeleteCard(meta) {
    const isCurrent = meta.id === getCurrentProjectId();
    const host = this._cardEl(meta.id) || this._gridEl;
    const message = `Delete "${meta.name || 'Untitled'}"? This cannot be undone.`;
    this._confirmOverlay(host, message, () => this._commitDelete(meta.id, isCurrent));
  }

  async _commitDelete(id, wasCurrent) {
    try {
      await ProjectLibrary.delete(id);
      if (wasCurrent) {
        // Recover deterministically: open most-recent, else start fresh blank.
        if (this._galleryOpen) this._renderSkeleton();
        const list = await ProjectLibrary.list();
        if (list.length > 0) {
          await openProject(list[0].id);
          toast('Deleted. Opened ' + list[0].name, 'info');
        } else {
          await newProject('Untitled');
          toast('Deleted. Started a new project', 'info');
        }
      } else {
        toast('Deleted', 'info');
      }
      // ProjectLibrary.delete does not emit — do it ourselves.
      EventBus.emit('projects:changed');
      if (this._galleryOpen) this._renderGrid();
    } catch (err) {
      console.error('[mmp] delete failed:', err);
      toast('Could not delete project', 'error');
      if (this._galleryOpen) this._renderGrid();
    }
  }

  async _doImport() {
    try {
      const res = await openFromDisk();
      if (!res) return; // cancelled
      // openFromDisk loaded the file into ProjectState (emitting atlas:changed but
      // NOT project:opened and creating no library record). saveCurrentNow lets the
      // autosave create the id + write it; the chip refreshes via projects:changed.
      await saveCurrentNow();
      // Reuse main.js's refit + mode-normalize + onboarding path. Import goes
      // through ProjectState.loadProject, which emits atlas:changed but NOT
      // project:opened — without this the imported art stays off-screen.
      EventBus.emit('project:opened', getCurrentProjectId());
      toast('Imported ' + res.name, 'success');
      this.closeGallery();
    } catch (err) {
      if (err?.name === 'AbortError') return;
      console.error('[mmp] import failed:', err);
      toast('Could not import file', 'error');
    }
  }

  async _doExport() {
    try {
      const { method } = await saveToDisk({ saveAs: true });
      toast(method === 'fsa' ? 'Saved to disk' : 'Downloaded .mmp.json', 'success');
    } catch (err) {
      if (err?.name === 'AbortError') return;
      console.error('[mmp] export failed:', err);
      // Last-ditch fallback to the simple downloader.
      try { exportProject(); } catch { toast('Could not export file', 'error'); }
    }
  }

  // ── Helpers ──────────────────────────────────────────────────────────────────

  _relTime(ms) {
    if (!ms) return '';
    const diff = Date.now() - ms;
    if (diff < 0) return 'just now';
    const sec = Math.floor(diff / 1000);
    if (sec < 60) return 'just now';
    const min = Math.floor(sec / 60);
    if (min < 60) return min === 1 ? '1 minute ago' : `${min} minutes ago`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return hr === 1 ? '1 hour ago' : `${hr} hours ago`;
    const day = Math.floor(hr / 24);
    if (day < 7) return day === 1 ? '1 day ago' : `${day} days ago`;
    const wk = Math.floor(day / 7);
    if (wk < 5) return wk === 1 ? '1 week ago' : `${wk} weeks ago`;
    try { return new Date(ms).toLocaleDateString(); } catch { return `${wk} weeks ago`; }
  }

  // ── Injected styles (index.html is owned by another agent) ───────────────────

  _injectStyles() {
    if (document.getElementById('project-menu-styles')) return;
    const style = document.createElement('style');
    style.id = 'project-menu-styles';
    style.textContent = `
      /* ── Current-project chip ──────────────────────────────────────────── */
      #proj-name-chip {
        display: inline-flex; align-items: center; gap: 5px;
        max-width: 160px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        font-size: 12px; color: #a0c4e8;
        padding: 4px 10px; border-radius: 999px;
        background: #1c2530; border: 1px solid #2a3645;
        user-select: none; touch-action: manipulation;
      }
      #proj-name-chip.empty { color: #667; }
      #proj-name-chip .proj-chip-glyph { flex: 0 0 auto; font-size: 11px; opacity: 0.8; }
      #proj-name-chip .proj-chip-name {
        overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      }
      #proj-menu-btn.active { background: #303030; border-color: #4a90d9; color: #e0e0e0; }

      /* ── Dropdown menu ─────────────────────────────────────────────────── */
      .proj-dropdown {
        position: fixed; z-index: 8000;
        min-width: 200px; padding: 6px;
        background: #1e1e1e; border: 1px solid #333; border-radius: 8px;
        box-shadow: 0 8px 28px rgba(0,0,0,0.5);
        display: flex; flex-direction: column; gap: 2px;
      }
      .proj-dropdown-sheet {
        left: 0 !important; right: 0; bottom: 0; top: auto !important;
        border-radius: 12px 12px 0 0; padding-bottom: calc(8px + env(safe-area-inset-bottom));
      }
      .proj-dropdown-item {
        display: flex; align-items: center; text-align: left;
        background: none; border: none; border-radius: 5px;
        color: #ccc; font-size: 13px; cursor: pointer;
        padding: 0 12px; min-height: var(--touch-target-min, 44px);
        touch-action: manipulation; width: 100%;
      }
      .proj-dropdown-item:hover:not(:disabled),
      .proj-dropdown-item:focus-visible:not(:disabled) {
        background: #2d2d2d; color: #fff; outline: none;
      }
      .proj-dropdown-item.danger { color: #e84a4a; }
      .proj-dropdown-item.danger:hover:not(:disabled),
      .proj-dropdown-item.danger:focus-visible:not(:disabled) { background: #3a1a1a; }
      .proj-dropdown-item:disabled { color: #555; cursor: default; }
      .proj-dropdown-sep { height: 1px; background: #2e2e2e; margin: 4px 6px; }

      /* ── Gallery overlay + panel ───────────────────────────────────────── */
      .proj-overlay {
        position: fixed; inset: 0; z-index: 9000;
        background: rgba(0,0,0,0.72);
        display: flex; align-items: center; justify-content: center;
      }
      .proj-overlay.hidden { display: none; }
      .proj-panel {
        max-width: 680px; width: 92vw; max-height: 80vh;
        background: #1e1e1e; border: 1px solid #333; border-radius: 10px;
        display: flex; flex-direction: column;
        box-shadow: 0 12px 48px rgba(0,0,0,0.5);
      }
      .proj-modal-header {
        flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between;
        padding: 14px 16px; border-bottom: 1px solid #2e2e2e;
      }
      .proj-modal-title { font-size: 16px; color: #ddd; }
      .proj-modal-header-btns { display: flex; align-items: center; gap: 8px; }
      .proj-filter-wrap { flex: 0 0 auto; padding: 0 16px 12px; }
      .proj-filter-wrap.hidden { display: none; }
      .proj-filter {
        width: 100%; box-sizing: border-box;
        background: #161616; border: 1px solid #2e2e2e; border-radius: 6px;
        color: #ccc; font-size: 16px; padding: 8px 10px; min-height: 36px;
        touch-action: manipulation;
      }
      .proj-filter:focus { outline: none; border-color: #4a90d9; }
      .proj-grid {
        flex: 1 1 auto; overflow-y: auto; padding: 16px;
        display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 12px;
      }
      .proj-grid-centered {
        display: flex; align-items: center; justify-content: center;
      }

      /* ── Project card ──────────────────────────────────────────────────── */
      .proj-card {
        background: #252525; border: 1px solid #2e2e2e; border-radius: 8px;
        cursor: pointer; display: flex; flex-direction: column; overflow: hidden;
        position: relative; touch-action: manipulation;
      }
      .proj-card:hover { border-color: #4a4a4a; background: #2d2d2d; }
      .proj-card:focus-visible { outline: 2px solid #4a90d9; outline-offset: -2px; }
      .proj-card.current { border-color: #4a90d9; background: #1a2e45; }
      .proj-thumb {
        height: 100px; background: #1a1a1a;
        display: flex; align-items: center; justify-content: center; overflow: hidden;
      }
      .proj-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .proj-thumb-placeholder { font-size: 32px; color: #444; }
      .proj-card-name {
        font-size: 12px; color: #ccc; padding: 8px 10px 2px;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .proj-card-time { font-size: 10px; color: #555; padding: 0 10px 8px; }
      .proj-open-badge {
        position: absolute; top: 6px; right: 6px;
        font-size: 9px; background: #4a90d9; color: #fff;
        border-radius: 3px; padding: 1px 5px; letter-spacing: 0.4px;
      }
      .proj-card-dots {
        position: absolute; bottom: 6px; right: 6px;
        width: 26px; height: 26px; padding: 0;
        background: rgba(20,20,20,0.85); border: 1px solid #3a3a3a; border-radius: 5px;
        color: #bbb; font-size: 16px; line-height: 1; cursor: pointer;
        display: none; align-items: center; justify-content: center;
        touch-action: manipulation;
      }
      .proj-card:hover .proj-card-dots,
      .proj-card:focus-within .proj-card-dots { display: inline-flex; }
      .proj-card-dots:hover { background: #2d2d2d; border-color: #4a4a4a; color: #fff; }
      @media (pointer: coarse) {
        .proj-card-dots { display: inline-flex; width: 32px; height: 32px; }
      }

      /* ── Per-card "⋯" popover ──────────────────────────────────────────── */
      .proj-card-menu {
        position: fixed; z-index: 9100;
        min-width: 170px; padding: 6px;
        background: #1e1e1e; border: 1px solid #353535; border-radius: 8px;
        box-shadow: 0 8px 28px rgba(0,0,0,0.55);
        display: flex; flex-direction: column; gap: 2px;
      }
      .proj-card-menu-item {
        display: flex; align-items: center; text-align: left;
        background: none; border: none; border-radius: 5px;
        color: #ccc; font-size: 13px; cursor: pointer;
        padding: 0 12px; min-height: var(--touch-target-min, 44px);
        touch-action: manipulation; width: 100%;
      }
      .proj-card-menu-item:hover:not(:disabled) { background: #2d2d2d; color: #fff; }
      .proj-card-menu-item.danger { color: #e84a4a; }
      .proj-card-menu-item.danger:hover:not(:disabled) { background: #3a1a1a; }
      .proj-card-menu-item:disabled { color: #555; cursor: default; }

      /* ── Inline card overlays (rename / confirm / spinner) ─────────────── */
      .proj-card-overlay {
        position: absolute; inset: 0; z-index: 5;
        background: rgba(20,20,20,0.96);
        display: flex; flex-direction: column; align-items: stretch; justify-content: center;
        gap: 8px; padding: 10px; cursor: default;
      }
      .proj-card-overlay.danger { background: #3a1a1a; border: 1px solid #5a2a2a; border-radius: 8px; }
      .proj-card-overlay.spinner { align-items: center; justify-content: center; cursor: progress; }
      .proj-inline-input {
        width: 100%; box-sizing: border-box;
        background: #161616; border: 1px solid #353535; border-radius: 5px;
        color: #ddd; font-size: 16px; padding: 6px 8px; min-height: 36px;
      }
      .proj-inline-input:focus { outline: none; border-color: #4a90d9; }
      .proj-inline-input.invalid { border-color: #e84a4a; }
      .proj-inline-input.shake { animation: proj-shake 0.32s ease; }
      .proj-inline-btns { display: flex; gap: 6px; }
      .proj-inline-btn {
        flex: 1; min-height: 36px; border-radius: 5px; cursor: pointer; font-size: 12px;
        background: #2a2a2a; border: 1px solid #3a3a3a; color: #ccc; touch-action: manipulation;
      }
      .proj-inline-btn:hover { background: #333; border-color: #4a4a4a; }
      .proj-inline-btn.confirm { background: #1e4a2a; border-color: #2f7a3a; color: #b8e8b0; }
      .proj-inline-btn.confirm:hover:not(:disabled) { background: #265a32; }
      .proj-inline-btn.confirm:disabled { opacity: 0.5; cursor: default; }
      .proj-inline-btn.danger { background: #5a2020; border-color: #7a2a2a; color: #ffd0d0; }
      .proj-inline-btn.danger:hover { background: #6a2626; }
      .proj-confirm-msg { font-size: 12px; color: #e0b0b0; line-height: 1.4; }

      /* ── Loading / empty / error blocks ────────────────────────────────── */
      .proj-skeleton {
        height: 138px; border-radius: 8px;
        background: linear-gradient(90deg, #252525, #2e2e2e, #252525);
        background-size: 200% 100%;
        animation: proj-shimmer 1.2s ease-in-out infinite;
      }
      .proj-empty-block { text-align: center; padding: 24px; }
      .proj-empty-icon { font-size: 48px; opacity: 0.25; }
      .proj-empty-heading { font-size: 15px; color: #666; margin-top: 8px; }
      .proj-empty-sub { font-size: 12px; color: #444; margin-top: 4px; line-height: 1.4; }
      .proj-empty-btns { display: flex; gap: 8px; justify-content: center; margin-top: 16px; }
      .proj-error-block {
        text-align: center; padding: 20px; border-radius: 8px;
        background: #3a1a1a; border: 1px solid #5a2a2a;
        display: flex; flex-direction: column; gap: 12px; align-items: center;
      }
      .proj-error-msg { color: #e84a4a; font-size: 13px; line-height: 1.4; }
      .proj-spinner {
        width: 28px; height: 28px; border-radius: 50%;
        border: 3px solid #333; border-top-color: #4a90d9;
        animation: proj-spin 0.8s linear infinite;
      }

      @keyframes proj-shimmer {
        0% { background-position: 200% 0; }
        100% { background-position: -200% 0; }
      }
      @keyframes proj-shake {
        0%, 100% { transform: translateX(0); }
        20% { transform: translateX(-5px); }
        40% { transform: translateX(5px); }
        60% { transform: translateX(-4px); }
        80% { transform: translateX(4px); }
      }
      @keyframes proj-spin { to { transform: rotate(360deg); } }

      /* ── Mobile: gallery panel goes near full-screen ───────────────────── */
      @media (max-width: 600px) {
        .proj-panel { width: 100vw; max-width: 100vw; max-height: 90vh; border-radius: 12px 12px 0 0; }
        .proj-overlay { align-items: flex-end; }
      }
    `;
    document.head.appendChild(style);
  }
}
