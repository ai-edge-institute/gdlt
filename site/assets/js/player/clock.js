// Virtual clock of the run theater: run time in ms, speed multiplier, play / pause / seek, one
// requestAnimationFrame loop. The loop stops while the tab is hidden or the player is off screen, and the
// time does not jump when it resumes.

export const SPEEDS = [1, 5, 20, 60];

export class Clock {
  constructor({ duration, speed = 20, start = 0, loop = false, onTick, onState }) {
    this.duration = Math.max(0, duration);
    this.speed = SPEEDS.includes(speed) ? speed : 20;
    this.time = clamp(start, 0, this.duration);
    this.loop = loop;
    this.playing = false;
    this.onTick = onTick || (() => {});
    this.onState = onState || (() => {});
    this._raf = 0;
    this._last = 0;
    this._suspended = { hidden: typeof document !== 'undefined' && document.hidden, offscreen: false };
    this._frame = this._frame.bind(this);
    this._onVis = () => { this._suspend('hidden', document.hidden); };
    document.addEventListener('visibilitychange', this._onVis);
  }

  get suspended() { return this._suspended.hidden || this._suspended.offscreen; }

  play() {
    if (this.time >= this.duration) this.time = 0;
    if (this.playing) return;
    this.playing = true;
    this._kick();
    this.onState(this);
  }
  pause() {
    if (!this.playing) return;
    this.playing = false;
    this._stop();
    this.onState(this);
  }
  toggle() { if (this.playing) this.pause(); else this.play(); }
  seek(ms) {
    this.time = clamp(ms, 0, this.duration);
    this._last = performance.now();
    this.onTick(this.time, { seek: true });
  }
  setSpeed(x) {
    if (!SPEEDS.includes(x)) return;
    this.speed = x;
    this.onState(this);
  }
  /** Stop advancing while `on` (reason: 'hidden' | 'offscreen'); resume without a jump. */
  _suspend(reason, on) {
    this._suspended[reason] = !!on;
    if (this.suspended) this._stop(); else if (this.playing) this._kick();
  }
  setOffscreen(on) { this._suspend('offscreen', on); }

  _kick() {
    if (this._raf || this.suspended) return;
    this._last = performance.now();
    this._raf = requestAnimationFrame(this._frame);
  }
  _stop() { if (this._raf) cancelAnimationFrame(this._raf); this._raf = 0; }
  _frame(now) {
    this._raf = 0;
    if (!this.playing || this.suspended) return;
    const dt = Math.min(250, Math.max(0, now - this._last)); // a long stall never skips more than 250 ms
    this._last = now;
    this.time += dt * this.speed;
    let ended = false;
    if (this.time >= this.duration) {
      if (this.loop) this.time = 0; else { this.time = this.duration; ended = true; }
    }
    this.onTick(this.time, { seek: false });
    if (ended) { this.playing = false; this.onState(this); return; }
    this._raf = requestAnimationFrame(this._frame);
  }
  destroy() {
    this._stop();
    this.playing = false;
    document.removeEventListener('visibilitychange', this._onVis);
  }
}

function clamp(v, a, b) { return Math.min(b, Math.max(a, Number.isFinite(v) ? v : 0)); }
