const el = () => document.getElementById('toast');
let timer = null;

export function toast(message, kind = 'info', durationMs = 2400) {
  const t = el();
  if (!t) return;
  t.textContent = message;
  t.className = 'show ' + kind;
  clearTimeout(timer);
  timer = setTimeout(() => { t.className = kind; }, durationMs);
}
