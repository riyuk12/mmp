/**
 * Master debug toggle and helpers for structured [mmp] logging.
 *
 * All log call sites should be gated on `DEBUG.enabled`. Frame-level
 * logs are additionally throttled via `shouldLogFrame()`.
 *
 * A ring buffer of the most recent log lines is exposed on
 * `window.__logBuf` (max 500), populated by wrapping `console.log`
 * in `installLogCapture()`.
 */

export const DEBUG = {
  enabled: true,
  throttleMs: 500,
};

let _lastFrameLogTs = 0;
export function shouldLogFrame() {
  if (!DEBUG.enabled) return false;
  const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  if (now - _lastFrameLogTs >= DEBUG.throttleMs) {
    _lastFrameLogTs = now;
    return true;
  }
  return false;
}

/**
 * Mat3 in this project is column-major 9-float Float32Array:
 *   [m00,m10,0,  m01,m11,0,  tx,ty,1]
 * Affine 6-tuple [a,b,c,d,tx,ty] corresponds to
 *   a=m00=m[0], b=m10=m[1], c=m01=m[3], d=m11=m[4], tx=m[6], ty=m[7].
 */
export function mat3Summary(m) {
  if (!m || m.length < 9) return '[invalid]';
  const f = (x) => Number(x).toFixed(4);
  return `[${f(m[0])},${f(m[1])},${f(m[3])},${f(m[4])},${f(m[6])},${f(m[7])}]`;
}

const MAX_LOG_LINES = 500;
let _installed = false;

export function installLogCapture() {
  if (_installed || typeof window === 'undefined') return;
  _installed = true;
  if (!window.__logBuf) window.__logBuf = [];
  const buf = window.__logBuf;
  const origLog = console.log.bind(console);
  console.log = (...args) => {
    try {
      const line = args.map(a => {
        if (typeof a === 'string') return a;
        try { return JSON.stringify(a); } catch { return String(a); }
      }).join(' ');
      buf.push(line);
      if (buf.length > MAX_LOG_LINES) buf.splice(0, buf.length - MAX_LOG_LINES);
    } catch (_) { /* swallow */ }
    origLog(...args);
  };
}

/** Copy the last N log lines to clipboard and show a toast. */
export async function dumpLogsToClipboard(n = 200) {
  const buf = (typeof window !== 'undefined' && window.__logBuf) || [];
  const slice = buf.slice(-n);
  const text = slice.join('\n');
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      // Fallback
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    _showToast(`Logs copied to clipboard. (${slice.length} lines)`);
  } catch (e) {
    _showToast('Copy failed: ' + (e?.message ?? e));
  }
}

function _showToast(msg) {
  try {
    let el = document.getElementById('mmp-log-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'mmp-log-toast';
      el.style.cssText =
        'position:fixed;top:48px;right:14px;z-index:9999;' +
        'background:#1e3a5f;border:1px solid #3a6a9f;color:#7ab3e8;' +
        'padding:6px 12px;border-radius:4px;font-size:12px;' +
        'font-family:Segoe UI,system-ui,sans-serif;pointer-events:none;' +
        'transition:opacity 0.3s;opacity:0;';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.style.opacity = '1';
    clearTimeout(el._tid);
    el._tid = setTimeout(() => { el.style.opacity = '0'; }, 1500);
  } catch (_) {
    alert(msg);
  }
}
