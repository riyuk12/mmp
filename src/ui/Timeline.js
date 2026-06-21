import { ProjectState } from '../state/ProjectState.js';
import { SelectionState } from '../state/SelectionState.js';
import { AnimationState } from '../state/AnimationState.js';
import { AnimHelper, cubicBezierEase } from '../core/Animation.js';
import { EventBus } from '../utils/EventBus.js';
import { createEvent } from '../data/schema.js';

// Visual-only easing table mirroring core/Animation.js EASINGS, used to draw
// the curve preview when a segment has only a named easing (no bezier handles).
const EASING_PREVIEW = {
  linear:     (t) => t,
  easeIn:     (t) => t * t,
  easeOut:    (t) => 1 - (1 - t) * (1 - t),
  easeInOut:  (t) => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2,
  sineInOut:  (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  stepped:    (t) => 0,
};

// Easing presets — each writes the LOW keyframe's tanOut and the HIGH
// keyframe's tanIn (CSS cubic-bezier control points in [0,1]×[0,1] space).
// `null` means clear the handles (fall back to a named easing).
const PRESETS = {
  Linear:    { out: null,                tin: null,                easing: 'linear' },
  Ease:      { out: { x: 0.25, y: 0.1 }, tin: { x: 0.25, y: 1 } },
  'Ease In': { out: { x: 0.42, y: 0 },   tin: { x: 1, y: 1 } },
  'Ease Out':{ out: { x: 0, y: 0 },      tin: { x: 0.58, y: 1 } },
  Bounce:    { out: { x: 0.68, y: -0.55 }, tin: { x: 0.27, y: 1.55 } },
  Overshoot: { out: { x: 0.34, y: 1.56 }, tin: { x: 0.64, y: 1 } },
};

const DEFAULT_TAN_OUT = { x: 0.33, y: 0.33 };
const DEFAULT_TAN_IN  = { x: 0.67, y: 0.67 };

export class Timeline {
  constructor() {
    this._ruler    = document.getElementById('timeline-ruler');
    this._tracks   = document.getElementById('timeline-tracks');
    this._labels   = document.getElementById('timeline-labels');
    this._scrubber = document.getElementById('timeline-scrubber');
    this._playBtn  = document.getElementById('btn-play');
    this._loopBtn  = document.getElementById('btn-loop');
    this._addKfBtn = document.getElementById('btn-add-kf');
    this._timeLbl  = document.getElementById('time-display');
    this._durInput = document.getElementById('anim-duration');
    this._toolbar  = document.getElementById('timeline-toolbar');
    this._tracksWrap = document.getElementById('timeline-tracks-wrap');

    this._scrubbing = false;

    // Graph view state.
    this._graphMode = false;
    // Selected keyframe (for graph handles + preset picker): { track, index }.
    this._selKf = null;
    // Selected event (for inline editor): the event object reference.
    this._selEvent = null;
    // Drag state for graph handles / dots.
    this._graphDrag = null;

    // ── Graph toggle button (added to the toolbar) ─────────────────────────
    this._graphBtn = document.createElement('button');
    this._graphBtn.className = 'tl-btn';
    this._graphBtn.id = 'btn-graph';
    this._graphBtn.title = 'Toggle graph (curve) view';
    this._graphBtn.textContent = '∿ Graph';
    this._graphBtn.addEventListener('click', () => {
      this._graphMode = !this._graphMode;
      this._graphBtn.classList.toggle('active', this._graphMode);
      this.render();
    });
    // Insert right after the Add-Keyframe button.
    this._addKfBtn.insertAdjacentElement('afterend', this._graphBtn);

    // ── Event lane (thin strip under the ruler) ────────────────────────────
    this._eventLane = document.createElement('div');
    this._eventLane.className = 'tl-event-lane';
    this._eventLane.addEventListener('click', (e) => this._onEventLaneClick(e));
    // Place it just after the ruler inside the tracks wrap.
    this._ruler.insertAdjacentElement('afterend', this._eventLane);
    // Push the tracks region down to make room for the 18px lane.
    this._tracks.style.top = '40px';

    // ── Preset picker row (above the tracks, below the toolbar) ────────────
    this._presetRow = document.createElement('div');
    this._presetRow.className = 'tl-graph-presets';
    this._presetRow.style.display = 'none';
    for (const name of Object.keys(PRESETS)) {
      const b = document.createElement('button');
      b.className = 'tl-graph-preset-btn';
      b.textContent = name;
      b.addEventListener('click', () => this._applyPreset(name));
      this._presetRow.appendChild(b);
    }
    this._toolbar.insertAdjacentElement('afterend', this._presetRow);

    // ── Graph canvas (created lazily, lives inside the tracks region) ──────
    this._canvas = null;

    this._playBtn.addEventListener('click', () => {
      AnimationState.toggle();
      this._syncPlayBtn();
    });
    EventBus.on('time:changed', () => this._syncPlayBtn());
    EventBus.on('animation:selected', () => this._syncPlayBtn());

    this._loopBtn.addEventListener('click', () => {
      AnimationState.loop = !AnimationState.loop;
      this._loopBtn.classList.toggle('active', AnimationState.loop);
    });
    this._loopBtn.classList.toggle('active', AnimationState.loop);

    this._addKfBtn.addEventListener('click', () => {
      EventBus.emit('animate:addKeyframe');
    });

    this._durInput.addEventListener('change', () => {
      const anim = AnimationState.activeAnimation;
      if (anim) anim.duration = parseFloat(this._durInput.value) || 2;
      this.render();
    });

    // Ruler scrub
    this._ruler.addEventListener('mousedown', e => {
      this._scrubbing = true;
      this._scrubTo(e);
    });
    window.addEventListener('mousemove', e => {
      if (this._scrubbing) this._scrubTo(e);
      if (this._graphDrag) this._onGraphDragMove(e);
    });
    window.addEventListener('mouseup', () => {
      this._scrubbing = false;
      if (this._graphDrag) { this._graphDrag = null; }
    });

    EventBus.on('time:changed', (t) => {
      this._updateScrubber(t);
      this._timeLbl.textContent = t.toFixed(2) + 's';
    });

    EventBus.on('timeline:refresh', () => this.render());
    EventBus.on('animation:selected', () => {
      this._durInput.value = AnimationState.duration;
      this._selKf = null;
      this._selEvent = null;
      this.render();
    });
    EventBus.on('animations:changed', () => this.render());
  }

  _syncPlayBtn() {
    this._playBtn.textContent = AnimationState.isPlaying ? '⏸' : '▶';
    this._playBtn.classList.toggle('active', AnimationState.isPlaying);
  }

  render() {
    const anim = AnimationState.activeAnimation;
    this._tracks.innerHTML = '';
    this._labels.innerHTML = '';
    this._canvas = null;
    // Label header (matches ruler + event-lane height)
    const rh = document.createElement('div');
    rh.style.height = '40px';
    rh.style.borderBottom = '1px solid #333';
    this._labels.appendChild(rh);

    const emptyEl = document.getElementById('timeline-empty');
    if (emptyEl) emptyEl.style.display = anim ? 'none' : 'block';

    // Keep the stale selected-kf reference valid across re-renders. The track may
    // be a bone track (anim.tracks) OR a 4.0 object track (anim.objectTracks).
    if (anim && this._selKf) {
      const t = this._selKf.track;
      const known = anim.tracks.includes(t) || (anim.objectTracks ?? []).includes(t);
      if (!known || this._selKf.index >= t.keyframes.length) {
        this._selKf = null;
      }
    }
    if (anim && this._selEvent && !anim.events.includes(this._selEvent)) {
      this._selEvent = null;
    }

    this._renderEventLane(anim);
    this._renderPresetRow();

    if (!anim) return;

    this._drawRuler(anim.duration);

    if (this._graphMode) {
      this._renderGraph(anim);
    } else {
      this._renderDopesheet(anim);
    }

    this._updateScrubber(AnimationState.currentTime);
  }

  // ─── Dopesheet (default) view ────────────────────────────────────────────
  _renderDopesheet(anim) {
    // Bone tracks (unchanged).
    for (const track of anim.tracks) {
      const bone = ProjectState.hierarchy.getBone(track.boneId);
      const boneName = bone?.name ?? track.boneId;
      this._appendTrackRow(anim, track, `${boneName} / ${track.property}`, null);
    }

    // 4.0: object tracks (region / group transforms) — a second, clearly
    // labelled pass. Distinct teal accent + icon so they read differently from
    // bone rows. Old projects (no objectTracks) render exactly as before.
    // mesh_verts (shape/morph) tracks are COLLAPSED to one summary row per region:
    // a region can carry hundreds (per vertex × axis), so we render the UNION of
    // their keyframe times under a single "mesh" row instead of flooding the sheet.
    const morphTimes = new Map(); // regionId → Set<time>
    for (const track of anim.objectTracks ?? []) {
      if (track.targetKind === 'mesh_verts') {
        let set = morphTimes.get(track.targetId);
        if (!set) { set = new Set(); morphTimes.set(track.targetId, set); }
        for (const kf of track.keyframes) set.add(kf.time);
        continue;
      }
      const name = this._objectTrackName(track);
      const icon = track.targetKind === 'group' ? '📁' : '◇';
      this._appendTrackRow(anim, track, `${icon} ${name} / ${track.property}`, '#2fb3a3');
    }
    for (const [regionId, timeSet] of morphTimes) {
      const name = (ProjectState.project.regions ?? []).find(r => r.id === regionId)?.name ?? regionId;
      const vtrack = { keyframes: [...timeSet].sort((a, b) => a - b).map(t => ({ time: t, value: 0 })) };
      this._appendTrackRow(anim, vtrack, `◆ ${name} / mesh (${timeSet.size} keys)`, '#e8c47a');
    }
  }

  /** Resolve a friendly name for an object track's target (region or group). */
  _objectTrackName(track) {
    const project = ProjectState.project;
    if (track.targetKind === 'group') {
      return (project.groups ?? []).find(g => g.id === track.targetId)?.name ?? track.targetId;
    }
    return (project.regions ?? []).find(r => r.id === track.targetId)?.name ?? track.targetId;
  }

  /**
   * Append one label + keyframe-diamond row for a track (bone or object).
   * `accent` (or null) sets a left-border colour to visually distinguish object
   * rows from bone rows. The diamond click/select flow is identical for both.
   */
  _appendTrackRow(anim, track, label, accent) {
    const lbl = document.createElement('div');
    lbl.className = 'track-label-row';
    lbl.textContent = label;
    if (accent) lbl.style.borderLeft = `2px solid ${accent}`;
    this._labels.appendChild(lbl);

    const row = document.createElement('div');
    row.className = 'track-kf-row';
    if (accent) row.style.borderLeft = `2px solid ${accent}`;

    track.keyframes.forEach((kf, i) => {
      const pct = (kf.time / anim.duration) * 100;
      const diamond = document.createElement('div');
      diamond.className = 'kf-diamond';
      if (this._selKf && this._selKf.track === track && this._selKf.index === i) {
        diamond.classList.add('selected');
      }
      diamond.style.left = pct + '%';
      diamond.title = `t=${kf.time.toFixed(3)} v=${kf.value.toFixed(3)}`;
      diamond.addEventListener('click', e => {
        e.stopPropagation();
        this._selKf = { track, index: i };
        AnimationState.setTime(kf.time);
        this._renderPresetRow();
        this.render();
      });
      row.appendChild(diamond);
    });
    this._tracks.appendChild(row);
  }

  // ─── Graph (curve) view ──────────────────────────────────────────────────
  _renderGraph(anim) {
    // Single label spanning the graph area.
    const lbl = document.createElement('div');
    lbl.className = 'track-label-row';
    lbl.textContent = 'Curves';
    this._labels.appendChild(lbl);

    const canvas = document.createElement('canvas');
    canvas.className = 'tl-graph-canvas';
    this._tracks.appendChild(canvas);
    this._canvas = canvas;

    // Size to the tracks region.
    const w = this._tracks.clientWidth || 600;
    const h = this._tracks.clientHeight || 140;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';

    // Collect tracks worth plotting (those with >=1 keyframe). 4.0: object
    // tracks plot alongside bone tracks — the curve/handle code is generic over
    // `keyframes` and never reads boneId.
    const tracks = anim.tracks
      .concat(anim.objectTracks ?? [])
      .filter(t => t.keyframes.length > 0);

    // Auto-fit Y range across all plotted tracks.
    let vMin = Infinity, vMax = -Infinity;
    for (const t of tracks) for (const kf of t.keyframes) {
      if (kf.value < vMin) vMin = kf.value;
      if (kf.value > vMax) vMax = kf.value;
    }
    if (!isFinite(vMin)) { vMin = 0; vMax = 1; }
    if (vMin === vMax) { vMin -= 0.5; vMax += 0.5; }
    const padV = (vMax - vMin) * 0.15;
    vMin -= padV; vMax += padV;

    this._graphView = { w, h, dpr, vMin, vMax, dur: anim.duration, tracks };

    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this._drawGraph(ctx);

    // Interaction.
    canvas.addEventListener('mousedown', (e) => this._onGraphDown(e));
  }

  _xToPx(time) { const v = this._graphView; return (time / v.dur) * v.w; }
  _pxToTime(px) { const v = this._graphView; return (px / v.w) * v.dur; }
  _valToPx(val) {
    const v = this._graphView;
    const norm = (val - v.vMin) / (v.vMax - v.vMin);
    return v.h - norm * v.h;
  }
  _pxToVal(py) {
    const v = this._graphView;
    const norm = (v.h - py) / v.h;
    return v.vMin + norm * (v.vMax - v.vMin);
  }

  _drawGraph(ctx) {
    const v = this._graphView;
    ctx.clearRect(0, 0, v.w, v.h);

    // Grid / baseline
    ctx.strokeStyle = '#262626';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const y = (i / 4) * v.h;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(v.w, y); ctx.stroke();
    }

    const palette = ['#7ab3e8', '#7ac870', '#e8c44a', '#c87ae8', '#e87a7a', '#7ae8d0'];

    v.tracks.forEach((track, ti) => {
      const color = palette[ti % palette.length];
      const kfs = track.keyframes;

      // Curve
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      if (kfs.length === 1) {
        const y = this._valToPx(kfs[0].value);
        ctx.moveTo(0, y); ctx.lineTo(v.w, y);
      } else {
        let started = false;
        for (let s = 0; s < kfs.length - 1; s++) {
          const a = kfs[s], b = kfs[s + 1];
          const SAMP = 28;
          for (let k = 0; k <= SAMP; k++) {
            const tRaw = k / SAMP;
            let tt;
            if (a.tanOut && b.tanIn) {
              tt = cubicBezierEase(a.tanOut.x, a.tanOut.y, b.tanIn.x, b.tanIn.y, tRaw);
            } else {
              const fn = EASING_PREVIEW[a.easing] || EASING_PREVIEW.linear;
              tt = fn(tRaw);
            }
            const val = a.value + tt * (b.value - a.value);
            const time = a.time + tRaw * (b.time - a.time);
            const px = this._xToPx(time), py = this._valToPx(val);
            if (!started) { ctx.moveTo(px, py); started = true; }
            else ctx.lineTo(px, py);
          }
        }
      }
      ctx.stroke();

      // Keyframe dots
      kfs.forEach((kf, i) => {
        const px = this._xToPx(kf.time), py = this._valToPx(kf.value);
        const isSel = this._selKf && this._selKf.track === track && this._selKf.index === i;
        ctx.fillStyle = isSel ? '#e84a4a' : color;
        ctx.beginPath();
        ctx.arc(px, py, isSel ? 5 : 4, 0, Math.PI * 2);
        ctx.fill();
      });
    });

    // Bezier handles for the selected keyframe's segment(s).
    if (this._selKf) {
      const { track, index } = this._selKf;
      const seg = this._selectedSegment();
      if (seg) {
        const { a, b } = seg;
        const ax = this._xToPx(a.time), ay = this._valToPx(a.value);
        const bx = this._xToPx(b.time), by = this._valToPx(b.value);
        const tOut = a.tanOut || DEFAULT_TAN_OUT;
        const tIn  = b.tanIn  || DEFAULT_TAN_IN;
        // Handle positions: lerp in segment space.
        const hOut = {
          x: ax + tOut.x * (bx - ax),
          y: ay + tOut.y * (by - ay),
        };
        const hIn = {
          x: ax + tIn.x * (bx - ax),
          y: ay + tIn.y * (by - ay),
        };
        ctx.strokeStyle = '#e8c44a';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(hOut.x, hOut.y); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(hIn.x, hIn.y); ctx.stroke();
        ctx.fillStyle = '#e8c44a';
        ctx.fillRect(hOut.x - 4, hOut.y - 4, 8, 8);
        ctx.fillRect(hIn.x - 4, hIn.y - 4, 8, 8);
        this._handlePx = { hOut, hIn, a, b, ax, ay, bx, by };
      } else {
        this._handlePx = null;
      }
    } else {
      this._handlePx = null;
    }
  }

  /**
   * Returns the segment {a, b, aKf, bKf} (low + high keyframe) that the
   * presets / handles apply to for the current selection. For a non-last
   * keyframe it's (sel, next); for the last keyframe it's (prev, sel).
   */
  _selectedSegment() {
    if (!this._selKf) return null;
    const kfs = this._selKf.track.keyframes;
    const i = this._selKf.index;
    if (kfs.length < 2) return null;
    if (i < kfs.length - 1) return { a: kfs[i], b: kfs[i + 1] };
    return { a: kfs[i - 1], b: kfs[i] };
  }

  _onGraphDown(e) {
    const rect = this._canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left, my = e.clientY - rect.top;

    // 1) Hit-test handles first.
    if (this._handlePx) {
      const { hOut, hIn } = this._handlePx;
      if (Math.hypot(mx - hOut.x, my - hOut.y) <= 9) {
        this._graphDrag = { type: 'handle', which: 'out' };
        return;
      }
      if (Math.hypot(mx - hIn.x, my - hIn.y) <= 9) {
        this._graphDrag = { type: 'handle', which: 'in' };
        return;
      }
    }

    // 2) Hit-test keyframe dots (select / drag value+time).
    const v = this._graphView;
    for (const track of v.tracks) {
      for (let i = 0; i < track.keyframes.length; i++) {
        const kf = track.keyframes[i];
        const px = this._xToPx(kf.time), py = this._valToPx(kf.value);
        if (Math.hypot(mx - px, my - py) <= 9) {
          this._selKf = { track, index: i };
          this._graphDrag = { type: 'dot' };
          this._renderPresetRow();
          this._drawGraph(this._canvas.getContext('2d'));
          return;
        }
      }
    }
    // Clicked empty graph space → deselect.
    this._selKf = null;
    this._renderPresetRow();
    this._drawGraph(this._canvas.getContext('2d'));
  }

  _onGraphDragMove(e) {
    if (!this._graphDrag || !this._graphView) return;
    const rect = this._canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left, my = e.clientY - rect.top;

    if (this._graphDrag.type === 'handle') {
      const seg = this._selectedSegment();
      if (!seg) return;
      const { a, b } = seg;
      const ax = this._xToPx(a.time), ay = this._valToPx(a.value);
      const bx = this._xToPx(b.time), by = this._valToPx(b.value);
      const dx = bx - ax, dy = by - ay;
      // Normalize mouse into segment space.
      let nx = dx !== 0 ? (mx - ax) / dx : 0;
      let ny = dy !== 0 ? (my - ay) / dy : 0;
      nx = Math.max(0, Math.min(1, nx)); // x clamped to [0,1]; y free for overshoot
      const handle = { x: nx, y: ny };
      if (this._graphDrag.which === 'out') {
        a.tanOut = handle;
        if (!b.tanIn) b.tanIn = { ...DEFAULT_TAN_IN };
      } else {
        b.tanIn = handle;
        if (!a.tanOut) a.tanOut = { ...DEFAULT_TAN_OUT };
      }
    } else if (this._graphDrag.type === 'dot') {
      const { track, index } = this._selKf;
      const kf = track.keyframes[index];
      kf.value = this._pxToVal(my);
      // Allow horizontal retiming, clamped within neighbours.
      let t = this._pxToTime(mx);
      const prev = track.keyframes[index - 1];
      const next = track.keyframes[index + 1];
      const lo = prev ? prev.time + 0.001 : 0;
      const hi = next ? next.time - 0.001 : this._graphView.dur;
      t = Math.max(lo, Math.min(hi, t));
      kf.time = Math.round(t * 1000) / 1000;
    }

    this._drawGraph(this._canvas.getContext('2d'));
    this._emitRefresh();
  }

  // ─── Easing preset quick-picker ──────────────────────────────────────────
  _renderPresetRow() {
    const show = !!this._selKf && this._selectedSegment() != null;
    this._presetRow.style.display = show ? 'flex' : 'none';
  }

  _applyPreset(name) {
    const seg = this._selectedSegment();
    if (!seg) return;
    const { a, b } = seg;
    const p = PRESETS[name];
    a.tanOut = p.out ? { ...p.out } : null;
    b.tanIn  = p.tin ? { ...p.tin } : null;
    if (p.easing) a.easing = p.easing;
    if (this._graphMode && this._canvas) {
      this._drawGraph(this._canvas.getContext('2d'));
    }
    this._emitRefresh();
  }

  // ─── Event marker lane ───────────────────────────────────────────────────
  _renderEventLane(anim) {
    this._eventLane.innerHTML = '';
    if (!anim) return;
    const dur = anim.duration || 2;

    for (const ev of anim.events) {
      const pct = (ev.time / dur) * 100;
      const marker = document.createElement('div');
      marker.className = 'tl-event-marker';
      if (ev === this._selEvent) marker.classList.add('selected');
      marker.style.left = pct + '%';
      marker.title = `${ev.name} @ ${ev.time.toFixed(2)}s`;
      marker.addEventListener('click', (e) => {
        e.stopPropagation();
        this._selEvent = ev;
        this._renderEventLane(anim);
        this._showEventEditor(ev, anim);
      });
      this._eventLane.appendChild(marker);
    }

    // Render inline editor if an event is selected.
    if (this._selEvent) this._showEventEditor(this._selEvent, anim);
  }

  _onEventLaneClick(e) {
    // Ignore clicks that landed on a marker (handled there).
    if (e.target !== this._eventLane) return;
    const anim = AnimationState.activeAnimation;
    if (!anim) return;
    const rect = this._eventLane.getBoundingClientRect();
    const x = Math.max(0, Math.min(e.clientX - rect.left, rect.width));
    const dur = anim.duration || 2;
    const time = Math.round((x / rect.width) * dur * 1000) / 1000;
    const ev = createEvent(time, `event_${anim.events.length + 1}`);
    anim.events.push(ev);
    anim.events.sort((a, b) => a.time - b.time);
    this._selEvent = ev;
    this._emitRefresh();
  }

  _showEventEditor(ev, anim) {
    // Remove any existing editor.
    const old = document.getElementById('tl-event-editor');
    if (old) old.remove();

    const editor = document.createElement('div');
    editor.className = 'tl-event-editor';
    editor.id = 'tl-event-editor';
    const dur = anim.duration || 2;
    editor.style.left = Math.min(92, (ev.time / dur) * 100) + '%';

    const input = document.createElement('input');
    input.type = 'text';
    input.value = ev.name;
    input.className = 'tl-event-name-input';
    input.addEventListener('click', e => e.stopPropagation());
    input.addEventListener('input', () => {
      ev.name = input.value;
      this._emitRefresh();
    });
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') input.blur();
    });

    const del = document.createElement('button');
    del.className = 'tl-event-del-btn';
    del.textContent = '✕';
    del.title = 'Delete event';
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      const idx = anim.events.indexOf(ev);
      if (idx >= 0) anim.events.splice(idx, 1);
      this._selEvent = null;
      this._emitRefresh();
    });

    editor.appendChild(input);
    editor.appendChild(del);
    this._eventLane.appendChild(editor);
  }

  // ─── shared ──────────────────────────────────────────────────────────────
  _emitRefresh() {
    EventBus.emit('timeline:refresh');
    EventBus.emit('time:changed', AnimationState.currentTime);
  }

  _drawRuler(duration) {
    this._ruler.innerHTML = '';
    const w = this._ruler.clientWidth;
    const steps = Math.floor(duration * 10); // every 0.1s
    for (let i = 0; i <= steps; i++) {
      const t = i / 10;
      const x = (t / duration) * w;
      const tick = document.createElement('div');
      tick.style.cssText = `position:absolute;left:${x}px;top:${i % 10 === 0 ? 4 : 12}px;width:1px;height:${i%10===0?10:6}px;background:#555`;
      this._ruler.appendChild(tick);
      if (i % 10 === 0) {
        const lbl = document.createElement('div');
        lbl.style.cssText = `position:absolute;left:${x + 2}px;top:2px;font-size:9px;color:#666`;
        lbl.textContent = t.toFixed(1) + 's';
        this._ruler.appendChild(lbl);
      }
    }
  }

  _updateScrubber(t) {
    const anim = AnimationState.activeAnimation;
    const dur = anim?.duration ?? 2;
    const w = this._ruler.clientWidth;
    this._scrubber.style.left = ((t / dur) * w) + 'px';
  }

  _scrubTo(e) {
    const rect = this._ruler.getBoundingClientRect();
    const x = Math.max(0, Math.min(e.clientX - rect.left, rect.width));
    const dur = AnimationState.duration;
    AnimationState.setTime((x / rect.width) * dur);
  }
}
