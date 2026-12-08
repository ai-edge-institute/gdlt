// Small animation toolkit shared by the scenes of index.html.
// Every scene is a pure function of time, render(t); a Clock advances t with requestAnimationFrame
// only while the scene is on screen, the tab is visible, motion is allowed and the user has not paused.

const RM = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

export function reducedMotion() {
  return !!(RM && RM.matches);
}

export function onReducedMotionChange(cb) {
  if (!RM) return;
  const h = () => cb(RM.matches);
  if (RM.addEventListener) RM.addEventListener('change', h); else if (RM.addListener) RM.addListener(h);
}

export class Clock {
  /**
   * @param {Element} root   element observed for visibility
   * @param {(t:number, dt:number) => void} onFrame
   */
  constructor(root, onFrame) {
    this.root = root;
    this.onFrame = onFrame;
    this.t = 0;
    this.userPaused = false;
    this.holds = new Set();          // reasons to hold (e.g. 'hover'); any hold stops time
    this.visible = false;
    this.raf = 0;
    this.last = 0;
    this._tick = this._tick.bind(this);
    if ('IntersectionObserver' in window) {
      this.io = new IntersectionObserver((es) => {
        this.visible = es.some((e) => e.isIntersecting);
        this._update();
      }, { rootMargin: '80px 0px' });
      this.io.observe(root);
    } else {
      this.visible = true;
    }
    document.addEventListener('visibilitychange', () => this._update());
    onReducedMotionChange(() => this._update());
  }

  get running() {
    return this.visible && !document.hidden && !reducedMotion() && !this.userPaused && this.holds.size === 0;
  }

  setPaused(p) { this.userPaused = !!p; this._update(); }
  hold(reason, on) { if (on) this.holds.add(reason); else this.holds.delete(reason); this._update(); }

  _update() {
    if (this.running && !this.raf) {
      this.last = performance.now();
      this.raf = requestAnimationFrame(this._tick);
    } else if (!this.running && this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  }

  _tick(now) {
    // clamp dt so that a long frame (or a tab switch) does not jump the story
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.t += dt;
    this.onFrame(this.t, dt);
    this.raf = this.running ? requestAnimationFrame(this._tick) : 0;
  }
}

// ---------------------------------------------------------------- SVG helpers

const cache = new WeakMap();

/** Set an attribute only when its value changes (avoids needless style invalidation). */
export function attr(el, name, value) {
  if (!el) return;
  let m = cache.get(el);
  if (!m) { m = Object.create(null); cache.set(el, m); }
  const v = String(value);
  if (m[name] === v) return;
  m[name] = v;
  el.setAttribute(name, v);
}

export function text(el, value) {
  if (!el) return;
  const v = String(value);
  if (el.textContent !== v) el.textContent = v;
}

export function cls(el, name, on) {
  if (!el) return;
  if (el.classList.contains(name) !== !!on) el.classList.toggle(name, !!on);
}

/** Pre-sample an SVG path once; returns u (0..1) -> {x, y}. */
export function sampler(pathEl, n = 48) {
  const len = pathEl.getTotalLength();
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const p = pathEl.getPointAtLength((len * i) / n);
    pts.push([p.x, p.y]);
  }
  return (u) => {
    const c = Math.min(1, Math.max(0, u)) * n;
    const i = Math.min(n - 1, Math.floor(c));
    const f = c - i;
    return { x: pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, y: pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f };
  };
}

/** Place a packet group at u along a sampled path, or hide it when u is null. */
export function place(el, at, u, scale = 1) {
  if (u == null || u < 0 || u > 1) { attr(el, 'opacity', 0); return; }
  const p = at(u);
  attr(el, 'transform', scale === 1
    ? `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`
    : `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)}) scale(${scale})`);
  attr(el, 'opacity', 1);
}

export const clamp01 = (v) => Math.min(1, Math.max(0, v));
export const ease = (v) => { const x = clamp01(v); return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2; };
/** Progress of t through [a, a + d], clamped. */
export const span = (t, a, d) => clamp01((t - a) / d);
/** u along [a, a+d] or null outside (for packets). */
export const travel = (t, a, d) => (t < a || t > a + d ? null : ease((t - a) / d));

/** Ring helper: set a progress ring (stroke-dasharray = circumference) to fraction f. */
export function setRing(el, f) {
  if (!el) return;
  const r = Number(el.getAttribute('r'));
  const c = 2 * Math.PI * r;
  attr(el, 'stroke-dashoffset', (c * (1 - clamp01(f))).toFixed(1));
}
