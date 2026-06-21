/**
 * WebGL2 context + lifecycle.
 *
 * Handles context loss / restore as documented in P001 of
 * `docs/07a-risks-platform.md` (WebKit bug 261331). iPadOS 17 aggressively
 * reclaims the Metal-backed GL context when the tab is backgrounded; we
 * must opt-in to restoration by `preventDefault()`ing the loss event.
 *
 * Reference: https://developer.mozilla.org/en-US/docs/Web/API/WEBGL_lose_context
 *
 * On `webglcontextrestored` we re-emit `atlas:changed` so TextureManager
 * re-uploads, and emit `gl:context:restored` so any subscriber (e.g. the
 * Renderer in a future refactor) can rebuild mesh buffers from
 * `ProjectState`. Until then, `rebuildAllBuffers()` is called directly
 * from `main.js`-scoped listeners (other agents own that wiring).
 */
import { EventBus } from '../utils/EventBus.js';

let gl = null;
let canvas = null;
let _contextLost = false;

export function initGL() {
  canvas = document.getElementById('gl-canvas');
  gl = canvas.getContext('webgl2', { antialias: true, premultipliedAlpha: false });
  if (!gl) throw new Error('WebGL2 not supported');

  // P001 mitigation — register loss/restore listeners BEFORE first frame.
  // `preventDefault()` is required for the browser to fire `restored`.
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    _contextLost = true;
    if (typeof console !== 'undefined') {
      console.warn('[mmp:gl] context lost — frames will be skipped until restore');
    }
    EventBus.emit('gl:context:lost');
  }, false);

  canvas.addEventListener('webglcontextrestored', () => {
    _contextLost = false;
    if (typeof console !== 'undefined') {
      console.info('[mmp:gl] context restored — rebuilding GL-side state');
    }
    // Restore GL-level config (`gl` is the same WebGLRenderingContext object
    // per spec, but its internal state is reset).
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    // Atlas re-upload is gated through `atlas:changed`. Any subscriber that
    // owns derived GL resources (shader programs, VBOs, atlas textures) can
    // either listen to `gl:context:restored` directly or to `atlas:changed`.
    EventBus.emit('gl:context:restored');
    EventBus.emit('atlas:changed');
  }, false);

  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

  fitToContainer();

  const ro = new ResizeObserver(fitToContainer);
  ro.observe(canvas.parentElement);

  return gl;
}

export function getGL() { return gl; }
export function getCanvas() { return canvas; }

/** True while the WebGL context is lost. Render loop should skip frames. */
export function isContextLost() { return _contextLost; }

function fitToContainer() {
  const wrap = canvas.parentElement;
  const w = wrap.clientWidth;
  const h = wrap.clientHeight;
  canvas.width = w;
  canvas.height = h;
  // Also size the overlay canvas
  const ov = document.getElementById('overlay-canvas');
  if (ov) { ov.width = w; ov.height = h; }
  // Size compose canvases
  const cc = document.getElementById('compose-canvas');
  const co = document.getElementById('compose-overlay');
  if (cc) { cc.width = w; cc.height = h; }
  if (co) { co.width = w; co.height = h; }
  if (gl) gl.viewport(0, 0, w, h);
}
