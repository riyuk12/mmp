// Guided in-app tour — a spotlight + coachmark walkthrough that orients a first-time
// user by pointing at each part of the UI with plain-language explanations. Pure DOM,
// self-contained (injects its own CSS). A step is:
//   { target: cssSelector | (()=>Element) | null, title, body, before?: ()=>void }
// target null → a centered card with the whole screen dimmed.
const STYLE = `
#tour-overlay{position:fixed;inset:0;z-index:9000;}
#tour-overlay .catch{position:absolute;inset:0;}
#tour-spot{position:fixed;border-radius:10px;box-shadow:0 0 0 9999px rgba(8,12,18,.74);
  pointer-events:none;outline:2px solid #2fb3a3;outline-offset:3px;
  transition:left .28s cubic-bezier(.4,0,.2,1),top .28s cubic-bezier(.4,0,.2,1),width .28s,height .28s;}
#tour-pop{position:fixed;z-index:9002;width:308px;max-width:86vw;background:#181c22;color:#e8e8ea;
  border:1px solid #2fb3a3;border-radius:12px;padding:16px 18px;box-shadow:0 16px 48px rgba(0,0,0,.55);
  font:13px/1.55 system-ui,-apple-system,sans-serif;transition:left .28s cubic-bezier(.4,0,.2,1),top .28s;}
#tour-pop h4{margin:0 0 7px;font-size:15px;color:#fff;font-weight:650;}
#tour-pop p{margin:0 0 15px;color:#c6c8cc;}
#tour-row{display:flex;align-items:center;justify-content:space-between;gap:10px;}
#tour-prog{font-size:11px;color:#7d8590;white-space:nowrap;}
#tour-btns{display:flex;gap:6px;}
#tour-pop button{font:12px/1 system-ui;border-radius:7px;padding:8px 13px;cursor:pointer;border:1px solid #34343a;background:#26262c;color:#ddd;}
#tour-pop button.primary{background:#2fb3a3;border-color:#2fb3a3;color:#06120f;font-weight:650;}
#tour-pop button.ghost{background:transparent;border-color:transparent;color:#7d8590;padding-left:4px;padding-right:8px;}
#tour-pop button:hover{filter:brightness(1.14);}
`;

export class Tour {
  constructor(steps) { this.steps = steps; this.i = 0; this._built = false; }

  _build() {
    if (this._built) return; this._built = true;
    const st = document.createElement('style'); st.textContent = STYLE; document.head.appendChild(st);
    this.overlay = document.createElement('div'); this.overlay.id = 'tour-overlay';
    const cat = document.createElement('div'); cat.className = 'catch';   // blocks stray clicks
    this.spot = document.createElement('div'); this.spot.id = 'tour-spot';
    this.pop = document.createElement('div'); this.pop.id = 'tour-pop';
    this.pop.innerHTML = `<h4></h4><p></p><div id="tour-row"><span id="tour-prog"></span>
      <div id="tour-btns"><button class="ghost" data-act="skip">Skip</button>
      <button data-act="back">Back</button><button class="primary" data-act="next">Next →</button></div></div>`;
    this.overlay.append(cat, this.spot, this.pop);
    this.pop.addEventListener('click', e => {
      const a = e.target.dataset && e.target.dataset.act;
      if (a === 'next') this.next(); else if (a === 'back') this.back(); else if (a === 'skip') this.end();
    });
    this._key = e => { if (e.key === 'Escape') this.end(); else if (e.key === 'ArrowRight' || e.key === 'Enter') this.next(); else if (e.key === 'ArrowLeft') this.back(); };
    this._onResize = () => this._place();
  }

  start() {
    this._build(); this.i = 0;
    document.body.appendChild(this.overlay);
    window.addEventListener('keydown', this._key);
    window.addEventListener('resize', this._onResize);
    this._render();
  }

  end() {
    if (!this._built || !this.overlay.parentNode) return;
    this.overlay.remove();
    window.removeEventListener('keydown', this._key);
    window.removeEventListener('resize', this._onResize);
  }

  next() { if (this.i >= this.steps.length - 1) { this.end(); return; } this.i++; this._render(); }
  back() { if (this.i <= 0) return; this.i--; this._render(); }

  _resolve(t) { if (!t) return null; return typeof t === 'function' ? t() : document.querySelector(t); }

  _render() {
    const s = this.steps[this.i];
    try { s.before && s.before(); } catch (_) {}
    this.pop.querySelector('h4').textContent = s.title;
    this.pop.querySelector('p').textContent = s.body;
    this.pop.querySelector('#tour-prog').textContent = `${this.i + 1} / ${this.steps.length}`;
    this.pop.querySelector('[data-act="back"]').style.visibility = this.i === 0 ? 'hidden' : 'visible';
    this.pop.querySelector('[data-act="next"]').textContent = this.i === this.steps.length - 1 ? 'Done ✓' : 'Next →';
    this._target = this._resolve(s.target);
    // place synchronously — setting the text above + reading offsetHeight in _place
    // forces a layout, so the measured height is current (and this works even when
    // requestAnimationFrame is throttled, e.g. a background tab).
    this._place();
  }

  _place() {
    const el = this._target, pad = 6;
    if (el && el.getBoundingClientRect) {
      const r = el.getBoundingClientRect();
      this.spot.style.left = (r.left - pad) + 'px';
      this.spot.style.top = (r.top - pad) + 'px';
      this.spot.style.width = (r.width + pad * 2) + 'px';
      this.spot.style.height = (r.height + pad * 2) + 'px';
      const pw = this.pop.offsetWidth || 308, ph = this.pop.offsetHeight || 160, gap = 14, vw = innerWidth, vh = innerHeight;
      let top = r.bottom + gap, left = r.left;
      if (top + ph > vh - 8) top = r.top - ph - gap;       // flip above if no room below
      if (top < 8) top = Math.max(8, Math.min(vh - ph - 8, r.top));
      left = Math.max(8, Math.min(left, vw - pw - 8));
      this.pop.style.left = left + 'px'; this.pop.style.top = Math.max(8, top) + 'px';
      this.pop.style.transform = 'none';
    } else { // no target → dim everything, center the card
      this.spot.style.left = '50%'; this.spot.style.top = '50%';
      this.spot.style.width = '0px'; this.spot.style.height = '0px';
      this.pop.style.left = '50%'; this.pop.style.top = '50%';
      this.pop.style.transform = 'translate(-50%,-50%)';
    }
  }
}
