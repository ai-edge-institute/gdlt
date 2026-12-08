// A small canvas chart layer for the run theater: device-pixel-ratio aware canvases, nice ticks, time
// axes, a base layer drawn progressively up to the cursor (incremental while playing forward, redrawn on
// seek / resize / theme change), an overlay layer for the cursor, end dots, markers and the hover
// crosshair, and one HTML tooltip per chart.

import { h, upperBound, niceTicks, timeTicks, fmtClock, compact } from './util.js';

/** Colours and fonts of the current theme, read from the player root (tokens.css + player.css). */
export function readTheme(el) {
  const cs = getComputedStyle(el);
  const cache = new Map();
  const get = (name, fb = '#888') => {
    if (!name) return fb;
    if (!name.startsWith('--')) return name;
    if (cache.has(name)) return cache.get(name);
    const v = cs.getPropertyValue(name).trim() || fb;
    cache.set(name, v);
    return v;
  };
  return {
    get,
    text: get('--text', '#2c3e50'), soft: get('--text-soft', '#4d5d6c'), muted: get('--muted', '#8a97a3'),
    grid: get('--pl-grid', '#e6e9ec'), axis: get('--line', '#d9dee3'), panel: get('--pl-panel', '#fff'),
    cursor: get('--pl-cursor', '#8a97a3'),
    font: get('--font-sans', 'system-ui, sans-serif'), mono: get('--font-mono', 'monospace'),
  };
}

export class CanvasPanel {
  constructor(host, { height = 200, label = '' } = {}) {
    this.host = host;
    this.height = height;
    this.wrap = h('div.gp-cv', { tabindex: '0', role: 'img', 'aria-label': label, style: { height: `${height}px` } });
    this.base = h('canvas.gp-cv-base', { 'aria-hidden': 'true' });
    this.over = h('canvas.gp-cv-over', { 'aria-hidden': 'true' });
    this.tip = h('div.gp-tip', { role: 'status', hidden: true });
    this.wrap.append(this.base, this.over, this.tip);
    host.append(this.wrap);
    this.bctx = this.base.getContext('2d');
    this.octx = this.over.getContext('2d');
    this.t = 0;
    this.w = 0; this.h = 0;
    this.dirty = true;
    this.visible = true;
    this.hover = null;
    this.theme = null;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.wrap);
    if ('IntersectionObserver' in window) {
      this.io = new IntersectionObserver((ents) => {
        const v = ents[ents.length - 1].isIntersecting;
        if (v && !this.visible) { this.visible = true; this.dirty = true; this.render(this.t); } else this.visible = v;
      }, { rootMargin: '120px' });
      this.io.observe(this.wrap);
    }
    this.wrap.addEventListener('pointermove', (e) => {
      const r = this.wrap.getBoundingClientRect();
      this.hover = { x: e.clientX - r.left, y: e.clientY - r.top };
      this.drawOver();
    });
    this.wrap.addEventListener('pointerleave', () => { this.hover = null; this.drawOver(); });
    this.wrap.addEventListener('focus', () => { this.hover = { focus: true }; this.drawOver(); });
    this.wrap.addEventListener('blur', () => { this.hover = null; this.drawOver(); });
  }
  setHeight(px) { this.height = px; this.wrap.style.height = `${px}px`; }
  resize() {
    const r = this.wrap.getBoundingClientRect();
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const w = Math.max(10, Math.round(r.width)), hh = Math.max(10, Math.round(r.height));
    if (w === this.w && hh === this.h && dpr === this.dpr) return;
    this.w = w; this.h = hh; this.dpr = dpr;
    for (const c of [this.base, this.over]) {
      c.width = Math.round(w * dpr); c.height = Math.round(hh * dpr);
      c.style.width = `${w}px`; c.style.height = `${hh}px`;
    }
    this.bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.octx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.dirty = true;
    this.render(this.t);
  }
  setTheme(theme) {
    this.theme = theme;
    // resolve the canvas fonts once, outside the frame loop
    // (draw once so glyphs are rasterised before the first round arrives during playback)
    for (const f of [this.font(11), this.font(11, 600)]) {
      this.octx.font = f; this.octx.fillStyle = theme.text;
      this.octx.fillText('0123456789 /.:%s R OSU UT Austin UW–Madison IIT Madras', 0, 12);
    }
    this.octx.clearRect(0, 0, this.w || 2000, this.h || 400);
    this._overKey = null;
    this.dirty = true; this.render(this.t);
  }
  invalidate() { this.dirty = true; this.render(this.t); }
  /** Draw the state at run time t (ms). Subclasses implement drawBase(full) and drawOver(). */
  render(t) {
    const back = t < this.t;
    this.t = t;
    if (!this.visible || !this.theme || !this.w) { this.dirty = true; return; }
    const full = this.dirty || back;
    if (full) { this._overDirty = true; this._overKey = null; }
    this.drawBase(full);
    this.dirty = false;
    this.drawOver();
  }
  drawBase() {}
  drawOver() {}
  font(size = 11, weight = 400, mono = false) { return `${weight} ${size}px ${mono ? this.theme.mono : this.theme.font}`; }
  showTip(x, y, title, rows) {
    const tip = this.tip;
    tip.replaceChildren();
    tip.append(h('div.gp-tip-h', { text: title }));
    for (const r of rows) {
      const key = h('span.gp-key', { style: { background: r.color }, 'data-dash': r.dash ? '1' : null });
      tip.append(h('div.gp-tip-r', null, key, h('strong', { text: r.value }), h('span', { text: r.label })));
    }
    tip.hidden = false;
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let left = x + 14, top = y - th - 10;
    if (left + tw > this.w - 4) left = Math.max(4, x - tw - 14);
    if (top < 4) top = Math.min(this.h - th - 4, y + 14);
    tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }
  hideTip() { this.tip.hidden = true; }
  destroy() { this.ro.disconnect(); if (this.io) this.io.disconnect(); this.wrap.remove(); }
}

/** Draw y gridlines + labels and x labels; returns the plot rectangle and scales. */
export function drawAxes(ctx, panel, { x0, x1, y0, y1, xKind, yFmt, yUnit, xUnit, yTicks, xTicks, ml: mlFixed }) {
  const th = panel.theme;
  const W = panel.w, H = panel.h;
  ctx.font = panel.font(11);
  const yt = yTicks || niceTicks(y0, y1, Math.max(2, Math.round(H / 48)));
  const yl = yt.map((v) => (yFmt ? yFmt(v) : compact(v)));
  const ml = mlFixed || Math.ceil(Math.max(24, ...yl.map((s) => ctx.measureText(s).width)) + 10);
  const mt = 18, mb = 24, mr = 12;
  const pw = Math.max(10, W - ml - mr), ph = Math.max(10, H - mt - mb);
  const X = (v) => ml + ((v - x0) / (x1 - x0 || 1)) * pw;
  const Y = (v) => mt + ph - ((v - y0) / (y1 - y0 || 1)) * ph;
  ctx.lineWidth = 1;
  ctx.strokeStyle = th.grid;
  ctx.fillStyle = th.soft;
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  yt.forEach((v, i) => {
    const y = Math.round(Y(v)) + 0.5;
    ctx.beginPath(); ctx.moveTo(ml, y); ctx.lineTo(ml + pw, y); ctx.stroke();
    ctx.fillText(yl[i], ml - 6, y);
  });
  ctx.strokeStyle = th.axis;
  ctx.beginPath(); ctx.moveTo(ml, Math.round(mt + ph) + 0.5); ctx.lineTo(ml + pw, Math.round(mt + ph) + 0.5); ctx.stroke();
  const xt = xTicks || (xKind === 'time' ? timeTicks(x0, x1, Math.max(2, Math.floor(pw / 70))) : niceTicks(x0, x1, Math.max(2, Math.floor(pw / 70))));
  ctx.textBaseline = 'top';
  xt.forEach((v, i) => {
    const x = X(v);
    ctx.textAlign = i === 0 && x - ml < 14 ? 'left' : (x > ml + pw - 14 ? 'right' : 'center');
    ctx.fillText(xKind === 'time' ? fmtClock(v) : compact(v), x, mt + ph + 6);
  });
  ctx.fillStyle = th.muted;
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  if (yUnit) ctx.fillText(yUnit, 2, 11);
  if (xUnit) {
    ctx.textBaseline = 'top';
    const fits = ctx.measureText(xUnit).width <= ml - 10;
    ctx.textAlign = fits ? 'right' : 'left';
    ctx.fillText(xUnit, fits ? ml - 6 : 2, mt + ph + 6);
  }
  return { ml, mt, pw, ph, X, Y };
}

export function dot(ctx, x, y, r, fill, ring, ringW = 2) {
  ctx.beginPath(); ctx.arc(x, y, r + ringW, 0, Math.PI * 2); ctx.fillStyle = ring; ctx.fill();
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill();
}
export function ring(ctx, x, y, r, stroke, fill) {
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill();
  ctx.lineWidth = 2; ctx.strokeStyle = stroke; ctx.stroke();
}

/**
 * Line / step chart over time (or another x such as step_curr), drawn progressively up to the cursor.
 * series: [{ label, color: '--pl-osu', t: Float64Array (time of each point), x: Float64Array, y, n,
 *            kind: 'line'|'step'|'points', dash: bool, width, gapMs, marker: bool, fmt }]
 */
export class LineChart extends CanvasPanel {
  constructor(host, opts) {
    super(host, { height: opts.height || 200, label: opts.label });
    this.opts = opts;
    this.drawn = [];
  }
  setSeries(series, patch = {}) { this.opts = { ...this.opts, ...patch, series }; this.invalidate(); }
  count(s) { return upperBound(s.t, this.t, s.n); }
  drawBase(full) {
    const o = this.opts, ctx = this.bctx, th = this.theme;
    if (full) {
      ctx.clearRect(0, 0, this.w, this.h);
      this.g = drawAxes(ctx, this, { x0: o.xDomain[0], x1: o.xDomain[1], y0: o.yDomain[0], y1: o.yDomain[1], xKind: o.xKind, yFmt: o.yFmt, yUnit: o.yUnit, xUnit: o.xUnit, yTicks: o.yTicks });
      this.drawn = o.series.map(() => 0);
    }
    const { X, Y, ml, mt, pw, ph } = this.g;
    ctx.save();
    ctx.beginPath(); ctx.rect(ml - 2, mt - 4, pw + 4, ph + 6); ctx.clip();
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    o.series.forEach((s, si) => {
      if (s.kind === 'points') return;
      const c = this.count(s);
      const from = this.drawn[si];
      if (c <= from) return;
      ctx.strokeStyle = th.get(s.color);
      ctx.lineWidth = s.width || 2;
      ctx.setLineDash(s.dash ? [5, 4] : []);
      ctx.beginPath();
      let i = Math.max(0, from - 1);
      let px = X(s.x[i]), py = Y(s.y[i]);
      ctx.moveTo(px, py);
      for (i += 1; i < c; i++) {
        const nx = X(s.x[i]), ny = Y(s.y[i]);
        if (s.gapMs && s.t[i] - s.t[i - 1] > s.gapMs) ctx.moveTo(nx, ny);
        else if (s.kind === 'step') { ctx.lineTo(nx, py); ctx.lineTo(nx, ny); } else ctx.lineTo(nx, ny);
        px = nx; py = ny;
      }
      ctx.stroke();
      this.drawn[si] = c;
    });
    ctx.restore();
  }
  drawOver() {
    const ctx = this.octx, o = this.opts, th = this.theme;
    if (!this.theme || !this.g) return;
    const { X, Y, ml, mt, pw, ph } = this.g;
    // skip the redraw when nothing on the overlay moved by a whole pixel
    let key = this.hover ? null : `${Math.round(X(Math.min(this.t, o.xDomain[1])))}|${this.drawnKey || ''}`;
    if (key) { let n = 0; for (const s of o.series) n = n * 31 + this.count(s); key += `|${n}`; }
    if (key && key === this._overKey && !this._overDirty) return;
    this._overKey = key; this._overDirty = false;
    ctx.clearRect(0, 0, this.w, this.h);
    if (o.xKind === 'time' && o.cursor !== false) {
      const cx = Math.round(X(Math.min(this.t, o.xDomain[1]))) + 0.5;
      ctx.strokeStyle = th.cursor; ctx.lineWidth = 1; ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(cx, mt); ctx.lineTo(cx, mt + ph); ctx.stroke();
    }
    // markers, then end dots
    for (const s of o.series) {
      const c = this.count(s);
      if (!c) continue;
      const col = th.get(s.color);
      if (s.kind === 'points') {
        for (let i = 0; i < c; i++) ring(ctx, X(s.x[i]), Y(s.y[i]), 4.5, col, th.panel);
      } else if (s.marker) {
        for (let i = 0; i < c; i++) dot(ctx, X(s.x[i]), Y(s.y[i]), 4, col, th.panel);
      } else if (o.endDots !== false && c < s.n) {
        dot(ctx, X(s.x[c - 1]), Y(s.y[c - 1]), 3, col, th.panel);
      }
    }
    // hover crosshair
    if (!this.hover) { this.hideTip(); return; }
    let target = null;
    if (this.hover.focus) target = o.xKind === 'time' ? Math.min(this.t, o.xDomain[1]) : null;
    if (target == null && !this.hover.focus) {
      const xv = o.xDomain[0] + ((this.hover.x - ml) / pw) * (o.xDomain[1] - o.xDomain[0]);
      let best = null, bd = Infinity;
      for (const s of o.series) {
        const c = this.count(s);
        if (!c) continue;
        const i = nearestIdx(s.x, xv, c);
        const d = Math.abs(s.x[i] - xv);
        if (d < bd) { bd = d; best = s.x[i]; }
      }
      target = best;
    }
    if (target == null) { this.hideTip(); return; }
    const hx = X(target);
    ctx.strokeStyle = th.soft; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(Math.round(hx) + 0.5, mt); ctx.lineTo(Math.round(hx) + 0.5, mt + ph); ctx.stroke();
    const tol = (o.xDomain[1] - o.xDomain[0]) * 0.04;
    const rows = [];
    for (const s of o.series) {
      const c = this.count(s);
      if (!c) continue;
      const i = nearestIdx(s.x, target, c);
      if (Math.abs(s.x[i] - target) > tol) continue;
      const col = th.get(s.color);
      dot(ctx, X(s.x[i]), Y(s.y[i]), 3.5, col, th.panel);
      rows.push({ color: col, dash: s.dash, label: s.label, value: (s.fmt || o.yFmtTip || o.yFmt || compact)(s.y[i]) });
    }
    if (!rows.length) { this.hideTip(); return; }
    const title = o.xKind === 'time' ? `${fmtClock(target)} elapsed` : `${o.xName || 'x'} ${compact(target)}`;
    this.showTip(hx, this.hover.focus ? mt + 10 : this.hover.y, title, rows);
  }
}

export function nearestIdx(arr, x, n) {
  const i = upperBound(arr, x, n);
  if (i <= 0) return 0;
  if (i >= n) return n - 1;
  return (x - arr[i - 1] <= arr[i] - x) ? i - 1 : i;
}

/** Rounded-end horizontal or vertical bar: radius only at the data end. */
export function barH(ctx, x, y, w, hgt, rEnd) {
  const r = Math.min(rEnd, w / 2, hgt / 2);
  ctx.beginPath();
  ctx.moveTo(x, y); ctx.lineTo(x + w - r, y);
  if (r > 0) ctx.arcTo(x + w, y, x + w, y + r, r); else ctx.lineTo(x + w, y);
  if (r > 0) { ctx.lineTo(x + w, y + hgt - r); ctx.arcTo(x + w, y + hgt, x + w - r, y + hgt, r); } else ctx.lineTo(x + w, y + hgt);
  ctx.lineTo(x, y + hgt); ctx.closePath(); ctx.fill();
}
export function barV(ctx, x, yBase, w, hgt, rEnd) {
  const r = Math.min(rEnd, w / 2, hgt / 2);
  const yTop = yBase - hgt;
  ctx.beginPath();
  ctx.moveTo(x, yBase); ctx.lineTo(x, yTop + r);
  if (r > 0) ctx.arcTo(x, yTop, x + r, yTop, r);
  ctx.lineTo(x + w - r, yTop);
  if (r > 0) ctx.arcTo(x + w, yTop, x + w, yTop + r, r);
  ctx.lineTo(x + w, yBase); ctx.closePath(); ctx.fill();
}
