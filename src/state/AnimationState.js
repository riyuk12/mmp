import { EventBus } from '../utils/EventBus.js';
import { AnimHelper } from '../core/Animation.js';
import { ParamHelper } from '../core/Parameters.js';
import { ProjectState } from './ProjectState.js';
import { SelectionState } from './SelectionState.js';

class _AnimationState {
  constructor() {
    this.currentTime = 0;
    this.isPlaying = false;
    this.loop = true;
    this._restTransforms = null; // snapshot of bone transforms at time=0
    this._restObjectTransforms = null; // snapshot of region/group transforms at time=0
    this._morphedRegionIds = new Set(); // regionIds with mesh_verts tracks in the active anim (recomputed per frame)
    this._lastEventTime = 0;     // for event-crossing detection
    this._eventCbs = [];         // host-code listeners: fn({name,payload,time})
  }

  /** Register a host callback for animation events. Returns an unsubscribe fn. */
  onEvent(cb) {
    this._eventCbs.push(cb);
    return () => { this._eventCbs = this._eventCbs.filter(f => f !== cb); };
  }

  _fireEvent(ev) {
    const payload = { name: ev.name, payload: ev.payload, time: ev.time };
    for (const cb of this._eventCbs) { try { cb(payload); } catch (_) {} }
    EventBus.emit('anim:event', payload);
  }

  get activeAnimation() {
    const id = SelectionState.animationId;
    return ProjectState.project.animations.find(a => a.id === id) ?? null;
  }

  get duration() {
    return this.activeAnimation?.duration ?? 2;
  }

  play() { this.isPlaying = true; }
  pause() { this.isPlaying = false; }
  toggle() { this.isPlaying = !this.isPlaying; }

  setTime(t) {
    this.currentTime = Math.max(0, Math.min(this.duration, t));
    EventBus.emit('time:changed', this.currentTime);
  }

  /** Called each RAF frame with delta seconds */
  tick(dt) {
    if (!this.isPlaying) return;
    const prev = this.currentTime;
    this.currentTime += dt;
    if (this.currentTime >= this.duration) {
      if (this.loop) this.currentTime -= this.duration;
      else { this.currentTime = this.duration; this.isPlaying = false; }
    }
    // Fire any events the playhead crossed this frame (forward play only).
    const anim = this.activeAnimation;
    if (anim) {
      const crossed = AnimHelper.eventsInWindow(anim, prev, this.currentTime, this.duration);
      for (const ev of crossed) this._fireEvent(ev);
    }
    EventBus.emit('time:changed', this.currentTime);
  }

  /** Capture current bone local transforms as rest reference */
  captureRestTransforms() {
    this._restTransforms = {};
    for (const bone of ProjectState.project.bones) {
      this._restTransforms[bone.id] = { ...bone.localTransform };
    }
  }

  /**
   * Snapshot region compositeTransform (+opacity) and group localTransform
   * (+anchors, +opacity) as the object rest reference. Mirrors
   * captureRestTransforms for bones.
   *
   * MUST be captured from the Layout-time values, BEFORE any LBS zeroing of
   * compositeTransform (AnimateMode.activate calls this before its LBS snapshot).
   */
  captureObjectRestTransforms() {
    const o = { regions: {}, groups: {} };
    for (const r of ProjectState.project.regions) {
      if (!r.compositeTransform) continue;
      const t = r.compositeTransform;
      o.regions[r.id] = {
        dx: t.dx ?? 0, dy: t.dy ?? 0, rotation: t.rotation ?? 0,
        scaleX: t.scaleX ?? 1, scaleY: t.scaleY ?? 1,
        anchorOffsetX: t.anchorOffsetX ?? 0, anchorOffsetY: t.anchorOffsetY ?? 0,
        opacity: r.opacity ?? 1,
      };
    }
    for (const g of ProjectState.project.groups ?? []) {
      const lt = g.localTransform;
      o.groups[g.id] = {
        x: lt.x, y: lt.y, rotation: lt.rotation, scaleX: lt.scaleX, scaleY: lt.scaleY,
        anchorOffsetX: g.anchorOffsetX ?? 0, anchorOffsetY: g.anchorOffsetY ?? 0,
        opacity: g.opacity ?? 1,
      };
    }
    // Shape/morph rest: clone each region's LOCAL rest mesh positions. CVP is in
    // local atlas space here (captured before AnimateMode's LBS world-bake), so a
    // mesh_verts track can overwrite individual entries each frame and _applyObjectRest
    // restores them from this snapshot.
    o.meshVerts = {};
    for (const r of ProjectState.project.regions) {
      if (r.compositeVertexPositions) {
        o.meshVerts[r.id] = r.compositeVertexPositions.map(p => ({ x: p.x, y: p.y }));
      }
    }
    this._restObjectTransforms = o;
  }

  /**
   * Apply state to the skeleton each frame, in the canonical eval order:
   *   rest pose → parameters → animation tracks
   * (IK + world matrices + LBS run after this, in AnimateMode.drawFrame).
   *
   * Parameters apply even with no active animation, so a slider / code /
   * live-input can pose the rig on a still character.
   */
  applyToSkeleton() {
    const hierarchy = ProjectState.hierarchy;
    const project   = ProjectState.project;

    // ── Bone phase (UNCHANGED) ──
    AnimHelper.applyRest(hierarchy, this._restTransforms);
    ParamHelper.apply(project.parameters, project.parameterBindings, hierarchy);

    const anim = this.activeAnimation;
    if (anim) AnimHelper.applyTracks(anim, this.currentTime, hierarchy);

    // ── Object phase (NEW; no-op when there are no groups & no object tracks) ──
    // Recompute which regions are morphed THIS frame (cheap — few tracks) so the
    // CVP rest-restore below and AnimateMode._applyLBS gate on the same set.
    this._morphedRegionIds = this._computeMorphedRegionIds(anim);
    this._applyObjectRest();
    if (anim) this._applyObjectTracks(anim, this.currentTime);
  }

  /** Set of regionIds with at least one mesh_verts (shape/morph) track in `animation`. */
  _computeMorphedRegionIds(animation) {
    const set = new Set();
    if (animation?.objectTracks) {
      for (const t of animation.objectTracks) {
        if (t.targetKind === 'mesh_verts') set.add(t.targetId);
      }
    }
    return set;
  }

  /**
   * Reset region compositeTransform/opacity + group localTransform/anchors/opacity
   * to their captured rest values. Mirrors AnimHelper.applyRest for objects.
   *
   * No-op when no object rest has been captured. When there are no groups and no
   * object tracks, this writes back values identical to the live ones (region
   * rest equals current rest), so the net effect versus today is nothing.
   */
  _applyObjectRest() {
    const o = this._restObjectTransforms;
    if (!o) return;
    for (const r of ProjectState.project.regions) {
      const rest = o.regions[r.id];
      if (!rest || !r.compositeTransform) continue;
      const t = r.compositeTransform;
      t.dx = rest.dx; t.dy = rest.dy; t.rotation = rest.rotation;
      t.scaleX = rest.scaleX; t.scaleY = rest.scaleY;
      t.anchorOffsetX = rest.anchorOffsetX; t.anchorOffsetY = rest.anchorOffsetY;
      r.opacity = rest.opacity;
    }
    for (const g of ProjectState.project.groups ?? []) {
      const rest = o.groups[g.id];
      if (!rest) continue;
      Object.assign(g.localTransform, {
        x: rest.x, y: rest.y, rotation: rest.rotation,
        scaleX: rest.scaleX, scaleY: rest.scaleY,
      });
      g.anchorOffsetX = rest.anchorOffsetX; g.anchorOffsetY = rest.anchorOffsetY;
      g.opacity = rest.opacity;
    }
    // Shape/morph: restore morphed regions' CVP to local rest so this frame's
    // mesh_verts deltas apply on a clean rest (and un-keyed vertices snap back).
    // Gated on _morphedRegionIds so non-morph projects pay nothing.
    if (o.meshVerts && this._morphedRegionIds && this._morphedRegionIds.size) {
      for (const r of ProjectState.project.regions) {
        if (!this._morphedRegionIds.has(r.id)) continue;
        const rest = o.meshVerts[r.id], cvp = r.compositeVertexPositions;
        if (!rest || !cvp) continue;
        for (let i = 0; i < cvp.length && i < rest.length; i++) {
          cvp[i].x = rest[i].x; cvp[i].y = rest[i].y;
        }
      }
    }
  }

  /**
   * Public alias for _applyObjectRest — restore all region/group object state to
   * captured rest. Called by AnimateMode.deactivate() so an opacity or group
   * track left active mid-playback doesn't leak its last animated value into
   * other modes (ComposeRenderer reads region.opacity in Layout/Rig/Edit too).
   */
  restoreObjectRest() { this._applyObjectRest(); }

  /**
   * Evaluate objectTracks → write each animated value into the live
   * region/group field per the spec §5 mapping. Assumes _applyObjectRest already
   * restored rest this frame.
   *
   * Region mapping: x→dx, y→dy (a region's base placement is compositeTransform.x/y,
   * the mesh centroid; the animatable translation is the offset dx/dy — exactly how
   * LayoutMode translate and _applyRigidParenting already write). opacity→region.opacity
   * (lives one level up so it survives _applyLBS zeroing compositeTransform).
   * Group mapping: x→x, y→y (groups have no dx/dy); opacity/anchors live on the node.
   */
  _applyObjectTracks(animation, time) {
    if (!animation.objectTracks?.length) return;
    const regionField = {
      x: 'dx', y: 'dy', rotation: 'rotation', scaleX: 'scaleX', scaleY: 'scaleY',
      anchorOffsetX: 'anchorOffsetX', anchorOffsetY: 'anchorOffsetY',
    };
    for (const track of animation.objectTracks) {
      const val = AnimHelper.evaluate(track, time);
      if (track.targetKind === 'mesh_verts') {
        // Shape/morph: write one vertex's local atlas-space x or y. Runs before
        // AnimateMode._applyLBS, which (for skinned regions) re-skins this morphed
        // local rest rather than the static rest — see _applyLBS.
        const r = ProjectState.project.regions.find(x => x.id === track.targetId);
        if (!r || !r.compositeVertexPositions) continue;
        const idx = r.mesh.vertices.findIndex(v => v.id === track.vertexId);
        if (idx >= 0 && (track.property === 'x' || track.property === 'y')) {
          r.compositeVertexPositions[idx][track.property] = val;
        }
        continue;
      }
      if (track.targetKind === 'region') {
        const r = ProjectState.project.regions.find(x => x.id === track.targetId);
        if (!r || !r.compositeTransform) continue;
        if (track.property === 'opacity') { r.opacity = val; continue; }
        const f = regionField[track.property];
        if (f) r.compositeTransform[f] = val;
      } else { // 'group'
        const g = (ProjectState.project.groups ?? []).find(x => x.id === track.targetId);
        if (!g) continue;
        if (track.property === 'opacity')       { g.opacity = val; continue; }
        if (track.property === 'anchorOffsetX') { g.anchorOffsetX = val; continue; }
        if (track.property === 'anchorOffsetY') { g.anchorOffsetY = val; continue; }
        g.localTransform[track.property] = val; // x, y, rotation, scaleX, scaleY
      }
    }
  }
}

export const AnimationState = new _AnimationState();
