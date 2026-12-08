// Transport: play / pause (Replay at the end), speed, previous / next event, scrub bar with event ticks and a
// legend of the tick kinds the run has, elapsed + UTC.
import { h, fmtClock, fmtUTC, setText, siteVar } from './util.js';
import { SPEEDS } from './clock.js';

const STEP = 100; // scrub bar granularity, ms

/** One line under the scrub bar: a swatch drawn like each kind of tick this run has, and what it marks. */
function marksLegend(model) {
  const colorsOf = (kinds) => {
    const seen = [];
    for (const e of model.events) if (e.tick && kinds.includes(e.kind) && e.site != null && !seen.includes(e.site)) seen.push(e.site);
    return seen.map((i) => `var(${siteVar(model.sites[i].tag)})`);
  };
  const has = (kind) => model.events.some((e) => e.tick && e.kind === kind);
  const item = (kind, text, colors = []) => h('li', null,
    h('span.gp-mk', { 'aria-hidden': 'true' }, (colors.length ? colors : [null]).map((c) => h('i', { 'data-kind': kind, style: c ? { '--c': c } : null }))),
    text);
  const items = [];
  if (has('train')) items.push(item('train', 'a site starts training', colorsOf(['train'])));
  if (has('round')) items.push(item('round', 'sync round'));
  if (has('eval')) items.push(item('eval', 'evaluation'));
  if (has('silent') || has('back')) items.push(item('silent', 'a site goes silent or returns', colorsOf(['silent', 'back'])));
  return items.length ? h('ul.gp-marks', { 'aria-label': 'Marks on the time bar' }, items) : null;
}

export class Transport {
  constructor(host, model, { onPlay, onSeek, onSpeed, onPrev, onNext, speed, compact = false }) {
    this.model = model;
    this.el = h(`div.gp-transport${compact ? '.is-compact' : ''}`);
    this.play = h('button.gp-btn.gp-play', { type: 'button', 'aria-label': 'Play' }, h('span.gp-play-icon', { 'aria-hidden': 'true' }));
    this.play.addEventListener('click', onPlay);
    const prev = h('button.gp-btn', { type: 'button', 'aria-label': 'Previous event', title: 'Previous event (←)' }, h('span.gp-ico.gp-ico-prev', { 'aria-hidden': 'true' }));
    const next = h('button.gp-btn', { type: 'button', 'aria-label': 'Next event', title: 'Next event (→)' }, h('span.gp-ico.gp-ico-next', { 'aria-hidden': 'true' }));
    prev.addEventListener('click', onPrev); next.addEventListener('click', onNext);
    this.speedBtns = SPEEDS.map((x) => {
      const b = h('button', { type: 'button', 'aria-pressed': String(x === speed), text: `${x}×`, 'aria-label': `Speed ${x} times` });
      b.addEventListener('click', () => onSpeed(x));
      return b;
    });
    const speedG = h('div.gp-seg.gp-speed', { role: 'group', 'aria-label': 'Playback speed' }, this.speedBtns);
    // scrub
    // max is the duration rounded up to a whole step: a range input snaps its value to min + k * step, so with
    // max = duration the right end (and the End key on the focused bar) would stop up to 99 ms short of the end
    // of the run; the value is clamped back to the duration here
    this.max = Math.ceil(model.duration / STEP) * STEP;
    this.range = h('input.gp-range', { type: 'range', min: '0', max: String(this.max), step: String(STEP), value: '0', 'aria-label': 'Run time' });
    this.range.addEventListener('input', () => onSeek(Math.min(model.duration, Number(this.range.value))));
    this.range.addEventListener('pointerdown', () => { this.dragging = true; });
    window.addEventListener('pointerup', this._up = () => { this.dragging = false; });
    const ticks = h('div.gp-ticks', { 'aria-hidden': 'true' });
    for (const e of model.events) {
      if (!e.tick) continue;
      const left = (100 * e.t) / (model.duration || 1);
      ticks.append(h('i', { 'data-kind': e.kind, style: { left: `${left}%`, ...(e.site != null ? { '--c': `var(${siteVar(model.sites[e.site].tag)})` } : {}) }, title: e.text }));
    }
    this.fill = h('div.gp-scrub-fill', { 'aria-hidden': 'true' });
    const scrub = h('div.gp-scrub', null, h('div.gp-scrub-track', { 'aria-hidden': 'true' }, this.fill), ticks, this.range);
    this.elapsed = h('span.gp-elapsed');
    this.utc = h('span.gp-utc');
    const time = h('div.gp-time', null, this.elapsed, this.utc);
    this.el.append(h('div.gp-tbtns', null, prev, this.play, next), speedG, scrub, time);
    const marks = marksLegend(model);
    if (marks) this.el.append(marks);
    host.append(this.el);
    this._range = -1;
    this.playing = false;
    this.t = 0;
    this._label();
  }
  destroy() { window.removeEventListener('pointerup', this._up); this.el.remove(); }
  setPlaying(p) {
    this.playing = !!p;
    this.play.classList.toggle('is-playing', this.playing);
    this._label();
  }
  /** Pause while playing; Replay when stopped at the end of the run (play() restarts from 0); else Play. */
  _label() {
    const label = this.playing ? 'Pause' : this.t >= this.model.duration ? 'Replay' : 'Play';
    if (label === this._lbl) return;
    this.play.setAttribute('aria-label', label);
    this.play.setAttribute('title', label);
    this._lbl = label;
  }
  setSpeed(x) { this.speedBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.textContent === `${x}×`))); }
  update(t) {
    this.t = t;
    this._label();
    const v = Math.min(this.max, Math.round(t / STEP) * STEP);
    if (v !== this._range) {
      if (document.activeElement !== this.range || !this.dragging) this.range.value = String(v);
      this._range = v;
      const vt = `${fmtClock(t)} of ${fmtClock(this.model.duration)}`;
      if (vt !== this._vt) { this.range.setAttribute('aria-valuetext', vt); this._vt = vt; }
    }
    const pct = `${((100 * t) / (this.model.duration || 1)).toFixed(2)}%`;
    if (this._pct !== pct) { this.fill.style.width = pct; this._pct = pct; }
    setText(this.elapsed, `${fmtClock(t, { mm: true })} / ${fmtClock(this.model.duration, { mm: true })}`);
    setText(this.utc, fmtUTC(this.model.t0 + t));
  }
}
