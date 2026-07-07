import { installLogCapture, dumpLogsToClipboard } from './utils/debug.js';
installLogCapture();
import { initGL } from './gl/context.js';
import { Renderer } from './gl/Renderer.js';
import { MouseHandler } from './input/MouseHandler.js';
import { EditMode } from './modes/EditMode.js';
import { RigMode } from './modes/RigMode.js';
import { AnimateMode } from './modes/AnimateMode.js';
import { LayoutMode } from './modes/LayoutMode.js';
import { Toolbar } from './ui/Toolbar.js';
import { RegionList } from './ui/RegionList.js';
import { SceneTree } from './ui/SceneTree.js';
import { RegionPreview } from './ui/RegionPreview.js';
import { BoneTree } from './ui/BoneTree.js';
import { Inspector } from './ui/Inspector.js';
import { AnimList } from './ui/AnimList.js';
import { Timeline } from './ui/Timeline.js';
import { ParameterPanel } from './ui/ParameterPanel.js';
import { ProjectMenu } from './ui/ProjectMenu.js';
import { ComposeViewport } from './ui/ComposeViewport.js';
import { ProjectState } from './state/ProjectState.js';
import { AnimationState } from './state/AnimationState.js';
import { SelectionState } from './state/SelectionState.js';
import { ParamHelper } from './core/Parameters.js';
import { EventBus } from './utils/EventBus.js';
import { uploadAtlas } from './gl/TextureManager.js';
import { exportProject } from './data/serializer.js';
import { importProject } from './data/deserializer.js';
import { applyAutoRig, autoBindAll, applyBreathingIdle, bindRegionToIKChain } from './core/Presets.js';
import { AutoCut } from './core/AutoCut.js';
import { RefMatch } from './core/RefMatch.js';
import { loadExampleCharacter } from './data/exampleCharacter.js';
import { Tour } from './ui/Tour.js';
import { SkinHelper } from './core/Skin.js';
import { createBone, createGroup } from './data/schema.js';
import { toast } from './ui/Toast.js';
import { installAutoSave, tryRestore, clearSaved } from './data/Persistence.js';
import { initUndoHistory, undo, redo, canUndo, canRedo } from './state/UndoHistory.js';
import './input/Keybindings.js';   // self-registers its window keydown listener

// ── Init WebGL ──────────────────────────────────────────────────────────────
initGL();

const glCanvas      = document.getElementById('gl-canvas');
const overlayCanvas = document.getElementById('overlay-canvas');
const overlayCtx    = overlayCanvas.getContext('2d');

const composeCanvas  = document.getElementById('compose-canvas');
const composeOverlay = document.getElementById('compose-overlay');
const composeCtx     = composeCanvas.getContext('2d');
const composeOvCtx   = composeOverlay.getContext('2d');

const mouse           = new MouseHandler();
const renderer        = new Renderer(mouse);
const composeViewport = new ComposeViewport(composeCanvas);

// ── Modes ───────────────────────────────────────────────────────────────────
const editMode    = new EditMode(mouse, overlayCtx);
const layoutMode  = new LayoutMode(composeViewport, composeOvCtx);
const rigMode     = new RigMode(composeViewport, composeOvCtx);
const animateMode = new AnimateMode(composeViewport, composeOvCtx);

let currentMode     = editMode;
let currentModeName = 'edit';

// ── UI ───────────────────────────────────────────────────────────────────────
const toolbar        = new Toolbar();
const regionList     = new RegionList();
const sceneTree      = new SceneTree();   // 4.0 Scene/Layers panel (groups + reparent)
const regionPreview  = new RegionPreview(document.getElementById('region-previews'));
const boneTree       = new BoneTree();
const inspector      = new Inspector();
const animList       = new AnimList();
const timeline       = new Timeline();
const parameterPanel = new ParameterPanel();
const projectMenu    = new ProjectMenu();

// ── Mode switching ───────────────────────────────────────────────────────────
function switchMode(name) {
  if (currentModeName === name) return;
  currentMode.deactivate();
  currentModeName = name;

  const inAtlas = name === 'edit';
  glCanvas.style.display       = inAtlas ? 'block' : 'none';
  overlayCanvas.style.display  = inAtlas ? 'block' : 'none';
  composeCanvas.style.display  = inAtlas ? 'none'  : 'block';
  composeOverlay.style.display = inAtlas ? 'none'  : 'block';

  if (name === 'edit')         currentMode = editMode;
  else if (name === 'layout')  currentMode = layoutMode;
  else if (name === 'rig')     currentMode = rigMode;
  else if (name === 'animate') currentMode = animateMode;

  currentMode.activate();
  toolbar.setActiveMode(name);
  toolbar.setTools(currentMode.toolButtons ?? []);
  updateContextualUI();
  // Re-broadcast so listeners that bypass the Toolbar (the "Next: …" buttons and
  // initial setup call switchMode() directly) still learn the active mode — e.g.
  // SceneTree's _mode tracker, which decides region-row clicks → selectObject vs
  // selectRegion. The guard at the top makes the re-entrant switchMode() a no-op,
  // and the only other listener (SceneTree) just sets `_mode = name` idempotently.
  EventBus.emit('mode:switch', name);
}

EventBus.on('mode:switch', switchMode);
EventBus.on('tool:select', (tool) => currentMode.setTool?.(tool));
EventBus.on('animate:addKeyframe', () => animateMode.recordKeyframe());
// 4.0: Inspector "Pick anchor in viewport" arms AnimateMode's anchor-edit
// gesture (next object drag moves the pivot instead of translating).
EventBus.on('animate:pickAnchor', () => { animateMode._anchorEditMode = true; });

// ── Atlas / Project import ───────────────────────────────────────────────────
const fileAtlasInput     = document.getElementById('file-atlas');
const fileReferenceInput = document.getElementById('file-reference');
const fileProjectInput   = document.getElementById('file-project');

document.getElementById('import-btn').addEventListener('click', () => fileAtlasInput.click());
document.getElementById('onboard-import')?.addEventListener('click', () => fileAtlasInput.click());
document.getElementById('onboard-load')?.addEventListener('click', () => fileProjectInput.click());
document.getElementById('onboard-example')?.addEventListener('click', loadExample);

// Load + frame + play the bundled example character (a finished, rigged Live2D model)
// so a first-time user has something to explore instead of a blank canvas.
async function loadExample() {
  try {
    toast('Loading example character…', 'info', 1500);
    const { bbox } = await loadExampleCharacter();
    const [x0, y0, x1, y1] = bbox, pad = 60;
    mouse.fitRect(x0 - pad, y0 - pad, (x1 - x0) + 2 * pad, (y1 - y0) + 2 * pad);
    composeViewport.fitRect(x0 - pad, y0 - pad, (x1 - x0) + 2 * pad, (y1 - y0) + 2 * pad);
    hideOnboarding();
    switchMode('animate');
    AnimationState.loop = true; AnimationState.setTime(0); AnimationState.play();
    updateContextualUI(); updateCounts();
    toast("This is Mark — a finished, rigged character. Drag his bones, scrub the timeline, or click steps 1–3 to see how he's built.", 'success', 7000);
  } catch (err) {
    console.error(err);
    toast('Could not load the example (is the dev server serving /mark-atlas.png?).', 'error');
  }
}

// ── Guided in-app tour ────────────────────────────────────────────────────────
const tour = new Tour([
  { target: null, title: 'Welcome to MMP 👋', body: "A 1-minute tour. MMP turns a drawing into an animated character in four steps — here's Mark, a finished example, to show you around." },
  { target: '#tab-bar', title: 'Your 4 steps', body: '① Cut your art into parts → ② Pose them into a character → ③ Rig with bones → ④ Animate. Click any step to jump to it.' },
  { target: '#tipbar', title: 'Always-on guidance', body: "Not sure what to do next? This bar tells you — for whatever step you're on — and offers shortcut buttons." },
  { target: () => document.getElementById('region-list')?.closest('.panel-section'), title: 'Parts', body: "Your character's pieces — hair, face, body, arms. Each is separate, so it can move on its own." },
  { target: () => document.getElementById('bone-list')?.closest('.panel-section'), title: 'Bones', body: 'The skeleton. A bone moves the parts attached to it — the head bone turns the head, an arm bone swings the arm.' },
  { target: '#canvas-wrap', title: 'The stage', body: 'Your character lives here. In Cut you draw or ✂️ Auto-Cut parts; in Animate you drag bones to pose. Scroll to zoom, drag empty space to pan.' },
  { target: '#action-chips', title: 'One-click shortcuts', body: 'Smart buttons for the current step — ✂️ Auto-Cut, ⚡ Auto-Rig, ⚡ Breathing Idle. The fastest way to a result.' },
  { target: '#timeline', title: 'Timeline', body: 'Your animation over time. Gold diamonds are keyframes (saved poses); drag the red playhead to scrub the motion.' },
  { target: '#btn-play', title: 'Press play ▶', body: 'Watch it move — Mark already has a gentle breathing idle. (Spacebar plays too.)' },
  { target: '#import-btn', title: 'Bring your own', body: "When you're ready, Import a PNG (plain or transparent background works best) — or a layered PSD for clean, separate parts." },
  { target: null, title: "You're set! 🎉", body: "That's the whole flow. Follow the tip bar and tap the shortcut buttons — you'll have a character moving in minutes." },
]);

// Launch the tour; load the example first if the canvas is empty so there's
// something to point at. Wired to the onboarding button and the toolbar ❔.
async function startTour() {
  if (!ProjectState.atlasBitmap) { try { await loadExample(); } catch (_) {} }
  tour.start();
}
document.getElementById('onboard-tour')?.addEventListener('click', startTour);
document.getElementById('help-btn')?.addEventListener('click', startTour);

fileAtlasInput.addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  await loadAtlasFile(file);
  e.target.value = '';
});

fileReferenceInput.addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const bmp = await createImageBitmap(file);
    await ProjectState.setReference(bmp);
    toast(`Reference loaded (${bmp.width}×${bmp.height}). Parts ghost through it — try ⚡ Auto-Assemble.`, 'success', 5000);
  } catch (err) {
    toast(`Could not read that image: ${err.message}`, 'error');
  }
  e.target.value = '';
});

EventBus.on('reference:changed', () => updateContextualUI());

fileProjectInput.addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    await importProject(file);
    const atlas = ProjectState.project.atlas;
    if (atlas?.width) {
      mouse.fitRect(0, 0, atlas.width, atlas.height);
      composeViewport.fitRect(0, 0, atlas.width, atlas.height);
      hideOnboarding();
    }
    updateContextualUI();
    updateCounts();
    toast(`Loaded project — ${ProjectState.project.regions.length} parts, ${ProjectState.project.bones.length} bones`, 'success');
  } catch (err) {
    console.error(err);
    toast('Failed to load project JSON', 'error');
  }
  e.target.value = '';
});

async function loadAtlasFile(file) {
  const bitmap = await createImageBitmap(file);
  uploadAtlas(bitmap);
  ProjectState.setAtlas(bitmap, file.name);
  mouse.fitRect(0, 0, bitmap.width, bitmap.height);
  composeViewport.fitRect(0, 0, bitmap.width, bitmap.height);
  hideOnboarding();
  updateContextualUI();
  toast(`Loaded ${file.name} (${bitmap.width}×${bitmap.height})`, 'success');
}

// ── Project export ────────────────────────────────────────────────────────────
document.getElementById('export-btn').addEventListener('click', exportProject);

// ── Debug ────────────────────────────────────────────────────────────────────
const dumpBtn = document.getElementById('dump-logs-btn');
if (dumpBtn) dumpBtn.addEventListener('click', () => dumpLogsToClipboard(200));

// ── Undo / Redo toolbar buttons (optional UI; glue lives here per contract §8) ─
const undoBtn = document.getElementById('undo-btn');
const redoBtn = document.getElementById('redo-btn');
if (undoBtn) undoBtn.addEventListener('click', () => undo());
if (redoBtn) redoBtn.addEventListener('click', () => redo());
function refreshUndoButtons() {
  if (undoBtn) undoBtn.disabled = !canUndo();
  if (redoBtn) redoBtn.disabled = !canRedo();
}
EventBus.on('undo:changed', refreshUndoButtons);
refreshUndoButtons();

// ── Drag and drop import ────────────────────────────────────────────────────
const canvasWrap = document.getElementById('canvas-wrap');
const onboarding = document.getElementById('onboarding');
['dragover', 'dragenter'].forEach(ev => {
  canvasWrap.addEventListener(ev, e => {
    e.preventDefault();
    onboarding.classList.add('dragover');
  });
});
['dragleave', 'drop'].forEach(ev => {
  canvasWrap.addEventListener(ev, e => {
    e.preventDefault();
    onboarding.classList.remove('dragover');
  });
});
canvasWrap.addEventListener('drop', async e => {
  e.preventDefault();
  const file = e.dataTransfer.files[0];
  if (!file) return;
  if (file.type.startsWith('image/')) {
    await loadAtlasFile(file);
  } else {
    toast('Drop a PNG/JPG image to import an atlas', 'error');
  }
});

// ── Onboarding overlay visibility ───────────────────────────────────────────
function hideOnboarding() {
  onboarding.classList.add('hidden');
}
function showOnboarding() {
  onboarding.classList.remove('hidden');
}
EventBus.on('atlas:changed', () => {
  if (ProjectState.atlasBitmap) hideOnboarding();
});

// ── Project opened (new / open / switch via ProjectMenu) ─────────────────────
// Persistence.openProject/newProject already reconstruct the atlas bitmap +
// uploadAtlas + loadProject and emit this event; we just refit the viewport and
// toggle onboarding for the freshly loaded project.
EventBus.on('project:opened', () => {
  // Normalize to the atlas/edit view first. Opening a project while in a compose
  // mode (Pose/Rig/Animate) would otherwise leave currentModeName stale and the
  // RAF loop drawing a now-hidden canvas (blank viewport). switchMode no-ops if
  // already in edit; otherwise it flips the canvases + activates editMode.
  switchMode('edit');
  const atlas = ProjectState.project.atlas;
  if (ProjectState.atlasBitmap && atlas?.width) {
    mouse.fitRect(0, 0, atlas.width, atlas.height);
    composeViewport.fitRect(0, 0, atlas.width, atlas.height);
    hideOnboarding();
    composeCtx.clearRect(0, 0, composeCanvas.width, composeCanvas.height);
    composeOvCtx.clearRect(0, 0, composeOverlay.width, composeOverlay.height);
    glCanvas.style.display = 'block'; overlayCanvas.style.display = 'block';
    composeCanvas.style.display = 'none'; composeOverlay.style.display = 'none';
  } else {
    showOnboarding();
  }
  updateContextualUI();
  updateCounts();
});

// ── Contextual tip bar + action chips + tool dock ───────────────────────────
const tipText    = document.getElementById('tip-text');
const tipActions = document.getElementById('tip-actions');
const actionChipsEl = document.getElementById('action-chips');
const toolDockEl    = document.getElementById('tool-dock');

const TIPS = {
  edit: () => {
    if (!ProjectState.atlasBitmap) return ['Import an image first.', 'warning', []];
    if (ProjectState.project.regions.length === 0) {
      return ['Click ✂️ Auto-Cut to separate your character from its background — or draw around a part by hand (drag a freehand outline, release to cut). For separate hair/face/body parts, import a layered PSD.', 'info', []];
    }
    return [`${ProjectState.project.regions.length} parts cut. Move to Pose to arrange them.`, 'info',
      [{ label: 'Next: Pose →', onClick: () => switchMode('layout') }]];
  },
  layout: () => {
    if (ProjectState.project.regions.length === 0) {
      return ['Cut some parts first (step 1).', 'warning', [{ label: '← Back to Cut', onClick: () => switchMode('edit') }]];
    }
    return ['Drag parts to assemble your character. Use the rotate handle (gold dot) and corner scales.', 'info',
      [{ label: 'Next: Rig →', onClick: () => switchMode('rig') }]];
  },
  rig: () => {
    if (ProjectState.project.regions.length === 0) {
      return ['Cut parts first, then rig.', 'warning', [{ label: '← Back to Cut', onClick: () => switchMode('edit') }]];
    }
    if (ProjectState.project.bones.length === 0) {
      return ['Drag anywhere (even over parts) to draw a bone. Or click ⚡ Auto-Rig for a starter skeleton.', 'info', []];
    }
    // Has at least one IK chain? Any bone with ikTargetBoneId is the marker.
    const hasChain = ProjectState.project.bones.some(b => b.ikTargetBoneId);
    if (!SelectionState.regionId) {
      if (hasChain) {
        return ['Tap a chain bone (purple) to inspect it, or select a part to bind.', 'info',
          [{ label: 'Next: Animate →', onClick: () => switchMode('animate') }]];
      }
      return ['Drag to add bones. Click a part (canvas or preview panel) to select it, then click a bone to enable 🔗 Bind. Or select a bone with a parent and tap ⚡ Make IK Chain.', 'info',
        [{ label: 'Next: Animate →', onClick: () => switchMode('animate') }]];
    }
    if (!SelectionState.boneId) {
      return ['Now click a bone in the canvas or list to enable 🔗 Bind.', 'info',
        [{ label: 'Next: Animate →', onClick: () => switchMode('animate') }]];
    }
    return [`${ProjectState.project.bones.length} bones. Click 🔗 Bind to attach the selected part to the selected bone.`, 'info',
      [{ label: 'Next: Animate →', onClick: () => switchMode('animate') }]];
  },
  animate: () => {
    if (ProjectState.project.bones.length === 0) {
      // No skeleton — scene-object animation is still available: tap a part to
      // select it as an object, move/scale/rotate it, then ◆ Key Object.
      if (ProjectState.project.regions.length === 0) {
        return ['Cut some parts first (step 1).', 'warning', [{ label: '← Back to Cut', onClick: () => switchMode('edit') }]];
      }
      if (ProjectState.project.animations.length === 0) {
        return ['No bones — animate parts directly. Make an animation with "+", then tap a part, move it, and ◆ Key Object. Group parts in the Scene panel to move them together.', 'info', []];
      }
      return ['Tap a part to select it, move/rotate/scale it, then ◆ Key Object at the playhead. Use 📁 New Group to animate several parts as one.', 'info', []];
    }
    if (ProjectState.project.animations.length === 0) {
      return ['Click ⚡ Breathing Idle for an instant animation, or create one manually with "+" in the Animations panel.', 'info', []];
    }
    return ['Drag the playhead, then move bones to record poses. Add Keyframe to lock the pose. Or ◇ Select Objects to key a whole part / group.', 'info', []];
  },
};

function updateContextualUI() {
  const tipFn = TIPS[currentModeName];
  const tipbarEl = document.getElementById('tipbar');
  if (tipFn) {
    const [text, kind, actions] = tipFn();
    tipText.textContent = text;
    tipbarEl.className = kind === 'warning' ? 'warning' : '';
    tipActions.innerHTML = '';
    for (const a of actions) {
      const btn = document.createElement('button');
      btn.className = 'tip-btn';
      btn.textContent = a.label;
      btn.addEventListener('click', a.onClick);
      tipActions.appendChild(btn);
    }
  }
  updateActionChips();
  updateToolDock();
  updateStepAttention();
}

// ── Reference-assisted assembly (Pose mode) ─────────────────────────────────

/** Place a region so its polygon-bbox top-left lands at the matched reference
 *  spot, resized to the per-part scale the match won at (sheets pack parts at
 *  different resolutions). Scale is applied about the part's pivot, so the
 *  translation compensates to pin the bbox corner. */
function placeRegionAtRefMatch(region, m) {
  const ref = ProjectState.project.reference;
  let mnx = Infinity, mny = Infinity;
  for (const p of region.polygon) { if (p.x < mnx) mnx = p.x; if (p.y < mny) mny = p.y; }
  ProjectState.initCompositeData(region);
  const t = region.compositeTransform;
  const s = (m.gPart ?? (1 / ref.scale)) * ref.scale;
  t.scaleX = s; t.scaleY = s;
  const px = t.x + (t.anchorOffsetX ?? 0), py = t.y + (t.anchorOffsetY ?? 0);
  t.dx = (ref.x + m.refX * ref.scale) - (px + (mnx - px) * s);
  t.dy = (ref.y + m.refY * ref.scale) - (py + (mny - py) * s);
}

async function autoAssembleFromReference() {
  const refBmp = ProjectState.referenceBitmap;
  const ref = ProjectState.project.reference;
  if (!refBmp || !ref) { toast('Load a reference image first (🖼 Reference…).', 'error'); return; }
  const regions = ProjectState.project.regions.filter(r => r.polygon?.length >= 3);
  if (!regions.length) { toast('No parts to assemble — cut parts in step 1 first.', 'error'); return; }

  const frame = () => new Promise(r => requestAnimationFrame(r));
  toast('Auto-Assemble: estimating reference scale…', 'info', 300000);
  await frame(); await frame();

  const mctx = RefMatch.prepare(refBmp, ProjectState.atlasBitmap);
  const g = RefMatch.estimateScale(mctx, regions);

  // Lock the ghost to the estimated scale (keep its center anchored) so parts
  // land on the ghost exactly where the user sees it.
  const cx = ref.x + (ref.width * ref.scale) / 2, cy = ref.y + (ref.height * ref.scale) / 2;
  ref.scale = 1 / g;
  ref.x = cx - (ref.width * ref.scale) / 2;
  ref.y = cy - (ref.height * ref.scale) / 2;

  // Phase 1 — collect top-K candidate positions per part.
  const all = [];
  let done = 0;
  for (const r of regions) {
    const cands = RefMatch.match(mctx, r, g, { topK: 4 });
    let mnx = Infinity, mny = Infinity, mxx = -Infinity, mxy = -Infinity;
    for (const p of r.polygon) { if (p.x < mnx) mnx = p.x; if (p.x > mxx) mxx = p.x; if (p.y < mny) mny = p.y; if (p.y > mxy) mxy = p.y; }
    all.push({ region: r, cands, w: mxx - mnx, h: mxy - mny });
    if (++done % 2 === 0) { toast(`Auto-Assemble: matching parts… ${done}/${regions.length}`, 'info', 300000); await frame(); }
  }

  // Phase 2 — greedy global assignment with an occupancy grid: parts compete
  // for reference territory, so look-alike parts spread out to distinct spots
  // instead of all claiming the same swirl.
  const GRID = 24;                       // occupancy cell size in reference px
  const gw = Math.ceil(refBmp.width / GRID), gh = Math.ceil(refBmp.height / GRID);
  const occupancy = new Float32Array(gw * gh);
  const footprint = (e, c) => {
    const gp = c.gPart ?? g;
    const x0 = Math.max(0, (c.refX / GRID) | 0), y0 = Math.max(0, (c.refY / GRID) | 0);
    const x1 = Math.min(gw - 1, ((c.refX + e.w * gp) / GRID) | 0), y1 = Math.min(gh - 1, ((c.refY + e.h * gp) / GRID) | 0);
    return { x0, y0, x1, y1 };
  };
  const overlapFrac = (e, c) => {
    const f = footprint(e, c);
    let occ = 0, cells = 0;
    for (let y = f.y0; y <= f.y1; y++) for (let x = f.x0; x <= f.x1; x++) { occ += Math.min(1, occupancy[y * gw + x]); cells++; }
    return cells ? occ / cells : 1;
  };
  const claim = (e, c) => {
    const f = footprint(e, c);
    for (let y = f.y0; y <= f.y1; y++) for (let x = f.x0; x <= f.x1; x++) occupancy[y * gw + x] += 0.5;
  };

  const queue = [];
  for (const e of all) e.cands.forEach((c, i) => queue.push({ e, c, rank: i }));
  queue.sort((a, b) => b.c.score - a.c.score);
  const placedSet = new Map();   // regionId → {e, c}
  let confident = 0;
  for (const { e, c } of queue) {
    if (placedSet.has(e.region.id)) continue;
    if (overlapFrac(e, c) > 0.65) continue;          // territory taken — try a later candidate
    placedSet.set(e.region.id, { e, c });
    placeRegionAtRefMatch(e.region, c);
    claim(e, c);
    if (c.score > 0.45) confident++;
  }
  // Anything still unplaced (all candidates crowded out) → its best match anyway.
  for (const e of all) {
    if (placedSet.has(e.region.id) || !e.cands.length) continue;
    placeRegionAtRefMatch(e.region, e.cands[0]);
    placedSet.set(e.region.id, { e, c: e.cands[0] });
  }

  // Auto-name parts by their dominant palette category (skin_1, white_2, dark_3 …)
  // so the list/previews become navigable. Never clobbers user-given names.
  const counters = {};
  for (const e of all) {
    if (!/^part_\d+$/.test(e.region.name)) continue;
    const label = RefMatch.labelRegion(mctx, e.region, e.cands[0]?.gPart ?? g);
    if (!label) continue;
    counters[label] = (counters[label] || 0) + 1;
    e.region.name = `${label}_${counters[label]}`;
  }

  // Phase 3 — reconstruct the reference's stacking: overlapping parts are
  // ordered by which one's pixels agree with the reference in the overlap.
  toast('Auto-Assemble: inferring layer order…', 'info', 300000);
  await frame();
  const placements = [...placedSet.values()].map(({ e, c }) =>
    ({ region: e.region, refX: c.refX, refY: c.refY, gPart: c.gPart ?? g, bw: e.w, bh: e.h }));
  const layerMap = RefMatch.inferLayers(mctx, placements);
  for (const r of regions) if (layerMap.has(r.id)) r.drawOrder = layerMap.get(r.id);

  EventBus.emit('regions:changed');
  updateContextualUI(); updateCounts();
  toast(`Auto-Assemble placed ${placedSet.size}/${regions.length} parts (${confident} high-confidence) and layered them. Review against the ghost — drag strays, or select one and 🎯 Match Part.`, 'success', 9000);
}

function matchSelectedPart() {
  const refBmp = ProjectState.referenceBitmap;
  const ref = ProjectState.project.reference;
  if (!refBmp || !ref) { toast('Load a reference image first (🖼 Reference…).', 'error'); return; }
  const region = ProjectState.project.regions.find(r => r.id === SelectionState.regionId);
  if (!region) { toast('Select a part first (click it, or pick it in the Parts list).', 'error'); return; }
  const mctx = RefMatch.prepare(refBmp, ProjectState.atlasBitmap);
  const cands = RefMatch.match(mctx, region, 1 / ref.scale, { topK: 3 });
  if (!cands.length) { toast('Could not match this part against the reference.', 'error'); return; }
  // Repeated clicks cycle through the candidate positions.
  const t = region.compositeTransform;
  let pick = 0;
  if (t && matchSelectedPart._last?.regionId === region.id) {
    pick = (matchSelectedPart._last.pick + 1) % cands.length;
  }
  matchSelectedPart._last = { regionId: region.id, pick };
  placeRegionAtRefMatch(region, cands[pick]);
  EventBus.emit('regions:changed');
  toast(`"${region.name}" → match ${pick + 1}/${cands.length} (score ${(cands[pick].score * 100) | 0}%). Click again for the next candidate.`, cands[pick].score > 0.45 ? 'success' : 'info', 4000);
}

function updateActionChips() {
  actionChipsEl.innerHTML = '';
  if (!ProjectState.atlasBitmap) return;

  const chip = (label, kind, onClick) => {
    const b = document.createElement('button');
    b.className = 'chip ' + (kind || '');
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  };

  if (currentModeName === 'edit') {
    const auto = chip('✂️ Auto-Cut', 'accent', () => {
      const bmp = ProjectState.atlasBitmap; if (!bmp) return;
      const cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height;
      cv.getContext('2d').drawImage(bmp, 0, 0);
      const img = cv.getContext('2d').getImageData(0, 0, bmp.width, bmp.height);
      const cuts = AutoCut.cut(img);   // AutoCut picks per-image defaults (alpha sheet vs photo)
      if (!cuts.length) { toast('Auto-Cut found nothing — try a plainer/transparent background, or draw parts by hand.', 'error'); return; }
      for (const c of cuts) cutPolygon(c.polygon, `part_${ProjectState.project.regions.length + 1}`);
      EventBus.emit('regions:changed'); updateContextualUI(); updateCounts();
      const skipped = cuts.stats?.skipped ? ` (${cuts.stats.skipped} specks skipped)` : '';
      toast(`Auto-Cut made ${cuts.length} part${cuts.length > 1 ? 's' : ''}${skipped}.`, 'success', 5000);
    });
    auto.title = 'Separate your character from its background automatically (one piece per disconnected shape)';
    actionChipsEl.appendChild(auto);
  }

  if (currentModeName === 'layout') {
    const ref = ProjectState.project.reference;
    const loadRef = chip('🖼 Reference…', ref ? '' : 'accent', () => fileReferenceInput.click());
    loadRef.title = 'Load a picture of the assembled character to trace over (ghost overlay)';
    actionChipsEl.appendChild(loadRef);

    if (ref && ProjectState.referenceBitmap) {
      const assemble = chip('⚡ Auto-Assemble', 'accent', autoAssembleFromReference);
      assemble.title = 'Match every part against the reference and snap confident ones into place';
      actionChipsEl.appendChild(assemble);

      const matchOne = chip('🎯 Match Part', '', matchSelectedPart);
      matchOne.title = 'Snap the selected part to its best match on the reference';
      actionChipsEl.appendChild(matchOne);

      const steps = [0.25, 0.5, 0.75, 0];
      const ghost = chip(`👁 Ghost ${ref.visible && ref.opacity > 0 ? (ref.opacity * 100) | 0 : 'off'}${ref.visible && ref.opacity > 0 ? '%' : ''}`, '', () => {
        const cur = ref.visible ? ref.opacity : 0;
        const next = steps[(steps.findIndex(s => Math.abs(s - cur) < 0.01) + 1) % steps.length];
        ref.opacity = next || 0.5; ref.visible = next > 0;
        EventBus.emit('reference:changed');
        updateActionChips();
      });
      ghost.title = 'Cycle the reference ghost overlay opacity';
      actionChipsEl.appendChild(ghost);

      const layer = chip('📚 Big→Back', '', () => {
        const rs = ProjectState.project.regions;
        const area = (r) => {
          const p = r.polygon; if (!p || p.length < 3) return 0;
          let mnx = 1e9, mny = 1e9, mxx = -1e9, mxy = -1e9;
          for (const q of p) { if (q.x < mnx) mnx = q.x; if (q.x > mxx) mxx = q.x; if (q.y < mny) mny = q.y; if (q.y > mxy) mxy = q.y; }
          return (mxx - mnx) * (mxy - mny);
        };
        const order = rs.slice().sort((a, b) => area(b) - area(a));
        order.forEach((r, i) => { r.drawOrder = i; });
        EventBus.emit('regions:changed');
        toast('Draw order set: biggest parts to the back, smallest to the front.', 'success');
      });
      layer.title = 'Stack layers by size — large pieces behind, small details in front';
      actionChipsEl.appendChild(layer);
    }
  }

  if (currentModeName === 'rig') {
    actionChipsEl.appendChild(chip('⚡ Auto-Rig', 'accent', () => {
      const result = applyAutoRig({ autoBind: true });
      toast(result.ok
        ? `Auto-rig: ${result.bonesCreated} bones placed, all parts bound.`
        : result.reason,
        result.ok ? 'success' : 'error');
      updateContextualUI();
    }));
    actionChipsEl.appendChild(chip('🔗 Auto-Bind All', '', () => {
      const r = autoBindAll();
      toast(r.ok ? `Bound ${r.bound} parts.` : r.reason, r.ok ? 'success' : 'error');
      updateContextualUI();
    }));

    // Explicit bind chip: only when both a part and a bone are selected.
    if (SelectionState.regionId && SelectionState.boneId) {
      const region = ProjectState.project.regions.find(r => r.id === SelectionState.regionId);
      const bone   = ProjectState.hierarchy.getBone(SelectionState.boneId);
      if (region && bone) {
        actionChipsEl.appendChild(chip(`🔗 Bind ${region.name} → ${bone.name}`, 'accent', () => {
          region.parentBoneId = bone.id;
          const skin = ProjectState.project.skin;
          for (const v of region.mesh.vertices) {
            SkinHelper.setWeight(skin, region.id, v.id, bone.id, 0.5, false);
          }
          ProjectState._syncMeshBuffer(region);
          EventBus.emit('regions:changed');
          toast(`Bound "${region.name}" → "${bone.name}"`, 'success');
        }));
      }
    }

    // ⚡ Make IK Chain — promote the Inspector's hidden "Add IK Target" button
    // to a top-level action. Visible only when a single bone with a parent
    // is selected and it isn't already an effector.
    if (SelectionState.boneId) {
      const selBone = ProjectState.hierarchy.getBone(SelectionState.boneId);
      if (selBone && selBone.parentId && !selBone.ikTargetBoneId) {
        actionChipsEl.appendChild(chip('⚡ Make IK Chain', 'accent', () => {
          const tip = selBone.worldTip();
          const targetBone = createBone('ik_target', null);
          targetBone.localTransform.x = tip.x;
          targetBone.localTransform.y = tip.y;
          targetBone.length = 20;
          // Set ikTargetBoneId on the data BEFORE rebuild so BoneNode picks it up.
          const effData = ProjectState.project.bones.find(b => b.id === selBone.id);
          if (effData) effData.ikTargetBoneId = targetBone.id;
          ProjectState.addBone(targetBone);
          // Mirror onto the live node reference (rebuild creates a fresh node).
          const nodeRef = ProjectState.hierarchy.getBone(selBone.id);
          if (nodeRef) nodeRef.ikTargetBoneId = targetBone.id;
          EventBus.emit('bones:changed');
          toast('IK chain ready — drag the target to bend the chain', 'success');
        }));
      }
    }

    // 🔗 Bind region → IK chain — visible when a region is selected AND the
    // currently selected bone participates in a chain. The chain getter
    // returns the same triple regardless of which role the bone plays, so the
    // user can hit this from any of effector/parent/target.
    if (SelectionState.regionId) {
      const chain = SelectionState.selectedIKChain;
      if (chain && chain.effector) {
        const region = ProjectState.project.regions.find(r => r.id === SelectionState.regionId);
        if (region) {
          actionChipsEl.appendChild(chip(`🔗 Bind ${region.name} → IK chain`, 'accent', () => {
            const r = bindRegionToIKChain(region.id, chain.effector.id);
            toast(r.ok
              ? `Bound "${r.region}" across IK chain (${r.parent} + ${r.effector})`
              : r.reason,
              r.ok ? 'success' : 'error');
          }));
        }
      }
    }
  } else if (currentModeName === 'animate') {
    actionChipsEl.appendChild(chip('⚡ Breathing Idle', 'accent', () => {
      const r = applyBreathingIdle();
      toast(r.ok
        ? `Breathing idle created on bone "${r.bone}". Playing…`
        : r.reason,
        r.ok ? 'success' : 'error');
      updateContextualUI();
    }));
    const showBonesChip = chip(animateMode.showBones ? '🦴 Hide Bones' : '🦴 Show Bones', '', () => {
      const on = animateMode.toggleBones();
      toast(on ? 'Bones visible' : 'Bones hidden', 'info', 800);
      updateActionChips();
    });
    if (animateMode.showBones) showBonesChip.classList.add('active');
    actionChipsEl.appendChild(showBonesChip);

    const showMeshChip = chip(animateMode.showMesh ? '▦ Hide Mesh' : '▦ Show Mesh', '', () => {
      const on = animateMode.toggleMesh();
      toast(on ? 'Mesh visible' : 'Mesh hidden', 'info', 800);
      updateActionChips();
    });
    if (animateMode.showMesh) showMeshChip.classList.add('active');
    actionChipsEl.appendChild(showMeshChip);

    // ── 4.0 scene-object chips ───────────────────────────────────────────────
    // Force object selection (over an overlapping bone) — toggles _selectMode.
    const selObjChip = chip('◇ Select Objects', '', () => {
      const mode = animateMode.toggleSelectMode();
      toast(mode === 'object' ? 'Object select: tap a part to select it' : 'Auto select: bones take priority', 'info', 1000);
      updateActionChips();
    });
    if (animateMode._selectMode === 'object') selObjChip.classList.add('active');
    actionChipsEl.appendChild(selObjChip);

    // New group (scene/object node) — appears in the Scene panel; reparent there.
    actionChipsEl.appendChild(chip('📁 New Group', '', () => {
      const n = ProjectState.project.groups?.length ?? 0;
      const grp = createGroup('group_' + (n + 1));
      ProjectState.addGroup(grp);
      toast(`Group "${grp.name}" created — drag parts onto it in the Scene panel`, 'success');
    }));

    // Key the selected object at the playhead (only when an object is selected).
    if (SelectionState.objectId) {
      actionChipsEl.appendChild(chip('◆ Key Object', 'accent', () => {
        animateMode.recordKeyframe();
        toast('Object keyframed', 'success', 800);
      }));
    }
  } else if (currentModeName === 'edit') {
    actionChipsEl.appendChild(chip('+ New Part (Draw)', 'accent', () => {
      EventBus.emit('tool:select', 'lasso');
    }));
  }
}

function updateToolDock() {
  toolDockEl.innerHTML = '';
  const tools = currentMode.toolButtons ?? [];
  for (const t of tools) {
    const btn = document.createElement('button');
    btn.className = 'dock-btn';
    btn.dataset.tool = t.id;
    // Use icon-style: first emoji from label or single char fallback
    const iconMatch = t.label.match(/^(\p{Emoji}|[←-⇿⌀-⏿■-◿☀-⛿✀-➿])\s*(.*)$/u);
    if (iconMatch) {
      btn.innerHTML = iconMatch[1];
    } else {
      btn.textContent = t.label.charAt(0);
    }
    const lbl = document.createElement('span');
    lbl.className = 'dock-label';
    lbl.textContent = t.label;
    btn.appendChild(lbl);
    btn.addEventListener('click', () => EventBus.emit('tool:select', t.id));
    toolDockEl.appendChild(btn);
  }
  // Highlight active tool
  EventBus.emit('toolChanged', currentMode.activeTool);
}

function updateStepAttention() {
  // Mark the "next recommended step" with attention pulse
  document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.remove('attention'));
  let nextMode = null;
  if (!ProjectState.atlasBitmap) nextMode = 'edit';
  else if (ProjectState.project.regions.length === 0) nextMode = 'edit';
  else if (!hasArrangedParts()) nextMode = 'layout';
  else if (ProjectState.project.bones.length === 0) nextMode = 'rig';
  else if (ProjectState.project.animations.length === 0) nextMode = 'animate';

  if (nextMode && nextMode !== currentModeName) {
    document.querySelector(`.tab-btn[data-mode="${nextMode}"]`)?.classList.add('attention');
  }
}

function hasArrangedParts() {
  // Heuristic: if regions exist and any have been visited by Layout (composite created), accept.
  return ProjectState.project.regions.length > 0
      && ProjectState.project.regions.some(r => r.compositeTransform);
}

EventBus.on('regions:changed', updateContextualUI);
EventBus.on('bones:changed',   updateContextualUI);
EventBus.on('animations:changed', updateContextualUI);
EventBus.on('atlas:changed',   updateContextualUI);
EventBus.on('selection:changed', updateContextualUI);
EventBus.on('hint', (msg) => toast(msg, 'info', 3200));
EventBus.on('toolChanged', (tool) => {
  toolDockEl.querySelectorAll('.dock-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.tool === tool);
  });
});

// ── Counts in panel headers ─────────────────────────────────────────────────
function updateCounts() {
  document.getElementById('region-count').textContent = ProjectState.project.regions.length;
  document.getElementById('bone-count').textContent   = ProjectState.project.bones.length;
  document.getElementById('anim-count').textContent   = ProjectState.project.animations.length;
}
EventBus.on('regions:changed', updateCounts);
EventBus.on('bones:changed',   updateCounts);
EventBus.on('animations:changed', updateCounts);

// ── Keyboard shortcuts ──────────────────────────────────────────────────────
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
  if (e.code === 'Space') { e.preventDefault(); AnimationState.toggle(); document.getElementById('btn-play').textContent = AnimationState.isPlaying ? '⏸' : '▶'; }
  else if (e.code === 'Digit1') switchMode('edit');
  else if (e.code === 'Digit2') switchMode('layout');
  else if (e.code === 'Digit3') switchMode('rig');
  else if (e.code === 'Digit4') switchMode('animate');
  else if (e.code === 'Escape') { SelectionState.selectRegion(null); SelectionState.selectBone(null); }
});

// ── Panel resizer drag ──────────────────────────────────────────────────────
const resizer        = document.getElementById('panel-resizer');
const previewSection = document.getElementById('region-preview-section');
if (resizer && previewSection) {
  let _resizing = false, _startY = 0, _startH = 0;
  resizer.addEventListener('mousedown', e => {
    _resizing = true;
    _startY = e.clientY;
    _startH = previewSection.offsetHeight;
    e.preventDefault();
  });
  window.addEventListener('mousemove', e => {
    if (!_resizing) return;
    const dy = e.clientY - _startY;
    const newH = Math.max(80, Math.min(previewSection.parentElement.offsetHeight - 80, _startH + dy));
    previewSection.style.flex = `0 0 ${newH}px`;
  });
  window.addEventListener('mouseup', () => { _resizing = false; });
}

// ── RAF loop ────────────────────────────────────────────────────────────────
let lastTime = 0;
let _frameErrors = 0;
function renderFrame(dt) {
  AnimationState.tick(dt);
  if (currentModeName === 'edit') {
    renderer.render(false);
    currentMode.drawOverlay(overlayCtx);
  } else {
    currentMode.drawFrame(composeCtx);
    currentMode.drawOverlay(composeOvCtx);
  }
}

function frame(ts) {
  const dt = Math.min((ts - lastTime) / 1000, 0.05);
  lastTime = ts;

  // A single thrown frame must NEVER kill the loop — the next requestAnimationFrame
  // is scheduled below no matter what. Logging is throttled (first error, then
  // ~once/sec at 60fps) so a persistent per-frame error can't flood the console.
  try {
    renderFrame(dt);
  } catch (err) {
    if (_frameErrors % 60 === 0) console.error('[mmp] render frame error (loop continues):', err);
    _frameErrors++;
  }

  requestAnimationFrame(frame);
}

// ── Programmatic region builder (for scripted tests / batch tools) ──────────
import { createRegion } from './data/schema.js';
import { MeshHelper } from './core/Mesh.js';

function cutPolygon(points, name) {
  const atlas = ProjectState.project.atlas;
  if (!atlas.width) throw new Error('No atlas loaded.');
  const n = ProjectState.project.regions.length + 1;
  const region = createRegion(name || `part_${n}`);
  region.polygon = points.map(p => ({ x: p.x, y: p.y }));
  const edges = region.polygon.map((p, i) => {
    const q = region.polygon[(i + 1) % region.polygon.length];
    return Math.hypot(q.x - p.x, q.y - p.y);
  });
  const longest = Math.max(...edges);
  const gridSpacing = Math.max(12, Math.min(48, longest / 8));
  region.meshGridSpacing = gridSpacing;
  const { vertices, indices } = MeshHelper.fromPolygonWithDensity(
    region.polygon, atlas.width, atlas.height, { gridSpacing }
  );
  region.mesh = { vertices, indices };
  ProjectState.addRegion(region);
  return region;
}

function cutRect(x1, y1, x2, y2, name) {
  return cutPolygon([
    { x: x1, y: y1 }, { x: x2, y: y1 },
    { x: x2, y: y2 }, { x: x1, y: y2 },
  ], name);
}

// ── Code-facing control API ─────────────────────────────────────────────────
// The "hook up to code" payoff (docs/08-runtime-control-plan.md §3 Feature 4),
// bound to the LIVE editor instance. A standalone headless bundle
// (dist/mmp-runtime.js, reusing the pure core) is a later effort — for now the
// same imperative API runs in-page against the editor's state.

/** Resolve a parameter by id first, then by case-insensitive name. */
function _findParam(nameOrId) {
  const params = ProjectState.project.parameters ?? [];
  return ParamHelper.get(params, nameOrId) ?? ParamHelper.getByName(params, nameOrId);
}

/** Repaint the rig when paused (parameters apply before tracks every frame). */
function _repaint() {
  EventBus.emit('time:changed', AnimationState.currentTime);
}

const MMPControl = {
  setParameter(nameOrId, value) {
    const p = _findParam(nameOrId);
    if (!p) { console.warn(`[MMP] no parameter "${nameOrId}"`); return undefined; }
    const v = ParamHelper.setValue(p, value);
    EventBus.emit('parameters:changed'); // refresh the panel slider/readout
    _repaint();
    return v;
  },

  getParameter(nameOrId) {
    const p = _findParam(nameOrId);
    return p ? p.value : undefined;
  },

  listParameters() {
    return (ProjectState.project.parameters ?? []).map(
      ({ id, name, min, max, value }) => ({ id, name, min, max, value })
    );
  },

  play(animName) {
    if (animName) {
      const anim = ProjectState.project.animations.find(
        a => a.id === animName || a.name?.toLowerCase() === String(animName).toLowerCase()
      );
      if (anim) SelectionState.selectAnimation(anim.id);
      else console.warn(`[MMP] no animation "${animName}"`);
    }
    AnimationState.play();
  },

  pause() { AnimationState.pause(); },

  stop() { AnimationState.pause(); AnimationState.setTime(0); },

  setBone(nameOrId, props) {
    const bone = ProjectState.project.bones.find(
      b => b.id === nameOrId || b.name?.toLowerCase() === String(nameOrId).toLowerCase()
    );
    if (!bone) { console.warn(`[MMP] no bone "${nameOrId}"`); return; }
    const { rotation, x, y, scaleX, scaleY } = props ?? {};
    const patch = {};
    if (rotation !== undefined) patch.rotation = rotation;
    if (x !== undefined) patch.x = x;
    if (y !== undefined) patch.y = y;
    if (scaleX !== undefined) patch.scaleX = scaleX;
    if (scaleY !== undefined) patch.scaleY = scaleY;
    ProjectState.updateBoneTransform(bone.id, patch);
    _repaint();
  },

  on(eventName, cb) {
    if (eventName === 'event') return AnimationState.onEvent(cb);
    console.warn(`[MMP] unknown event "${eventName}" (only 'event' is supported)`);
    return () => {};
  },

  // Embed affordance — documents the in-page API + a TODO for the future
  // headless runtime. See getEmbedSnippet() injection of the "</> Embed" button.
  getEmbedSnippet() {
    return [
      '<!-- MMP character embed (in-page API; headless mmp-runtime.js is WIP) -->',
      '<canvas id="mmp"></canvas>',
      '<script type="module">',
      '  // TODO: replace with the built headless player once dist/mmp-runtime.js ships:',
      "  //   import * as MMP from 'https://cdn.example/mmp-runtime.js';",
      "  //   const player = await MMP.load('character.mmp.json', { canvas });",
      '  // For now, drive the editor-hosted character via window.MMP:',
      "  MMP.setParameter('happy', 0.8);   // named float → rig",
      "  MMP.getParameter('happy');",
      "  MMP.play('idle');                 // play an animation by name",
      "  MMP.pause(); MMP.stop();",
      "  MMP.setBone('head', { rotation: 0.3 });",
      "  MMP.on('event', e => console.log('event', e.name, e.payload));",
      '</' + 'script>',
    ].join('\n');
  },
};

// ── Expose handles for programmatic testing / power users ──────────────────
window.MMP = {
  ProjectState, AnimationState, SelectionState,
  loadAtlasFile,
  switchMode,
  applyAutoRig, autoBindAll, applyBreathingIdle, bindRegionToIKChain,
  cutPolygon, cutRect,
  toast,
  // Render exactly one frame on demand — for headless / background-tab verification
  // where requestAnimationFrame is throttled or paused. dt defaults to 0 (no advance).
  renderOnce: (dt = 0) => { try { renderFrame(dt); } catch (e) { console.error('[mmp] renderOnce error:', e); } },
  // Fit both viewports (edit GL + compose) to a world-space rect — for framing an
  // imported/assembled character whose scene layout differs from atlas dimensions.
  fitView: (x, y, w, h) => { mouse.fitRect(x, y, w, h); composeViewport.fitRect(x, y, w, h); },
  ...MMPControl,
};

// ── "</> Embed" button — copies the embed snippet to the clipboard ──────────
(function injectEmbedButton() {
  const actions = document.getElementById('toolbar-actions');
  if (!actions) return;
  const btn = document.createElement('button');
  btn.className = 'header-btn';
  btn.id = 'embed-btn';
  btn.textContent = '</> Embed';
  btn.title = 'Copy a code snippet to drive this character';
  btn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(window.MMP.getEmbedSnippet());
      toast('Embed snippet copied', 'success');
    } catch (err) {
      console.error(err);
      toast('Could not copy to clipboard', 'error');
    }
  });
  actions.appendChild(btn);
})();

// ── Start ───────────────────────────────────────────────────────────────────
editMode.activate();
toolbar.setActiveMode('edit');
toolbar.setTools(editMode.toolButtons);
updateContextualUI();
updateCounts();

// Auto-save + try to restore previous session
installAutoSave();
initUndoHistory();
(async () => {
  const restored = await tryRestore();
  if (restored) {
    const atlas = ProjectState.project.atlas;
    mouse.fitRect(0, 0, atlas.width, atlas.height);
    composeViewport.fitRect(0, 0, atlas.width, atlas.height);
    hideOnboarding();
    // Clear any stale pixels on the compose canvas and pin display state
    composeCtx.clearRect(0, 0, composeCanvas.width, composeCanvas.height);
    composeOvCtx.clearRect(0, 0, composeOverlay.width, composeOverlay.height);
    glCanvas.style.display       = 'block';
    overlayCanvas.style.display  = 'block';
    composeCanvas.style.display  = 'none';
    composeOverlay.style.display = 'none';
    updateContextualUI();
    updateCounts();
    toast(`Restored last session — ${ProjectState.project.regions.length} parts, ${ProjectState.project.bones.length} bones`, 'success', 3000);
  }
})();

window.MMP.clearSaved = () => { clearSaved(); location.reload(); };

requestAnimationFrame(ts => { lastTime = ts; requestAnimationFrame(frame); });
