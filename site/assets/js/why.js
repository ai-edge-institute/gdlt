// The three challenge micro scenes of #why. Each loops while on screen; reduced motion shows one still.
import { Clock, attr, text, sampler, place, travel, span, reducedMotion, onReducedMotionChange } from './lib/motion.js';

function scene(svg, render, still) {
  if (!svg) return;
  const clock = new Clock(svg, (t) => render(t));
  clock.t = still;                       // start (and rest, before the first frame) on a meaningful frame
  const paint = () => render(still);
  onReducedMotionChange(paint);
  paint();
  return clock;
}

// C1: three GPUs; a synchronous barrier makes the fast ones idle, then the decoupled variant lets them continue.
function c1() {
  const svg = document.getElementById('m1-svg');
  if (!svg) return;
  const $ = (id) => svg.querySelector('#' + id);
  const g = [0, 1, 2].map((i) => $('m1-g' + i));
  const w = [0, 1, 2].map((i) => $('m1-w' + i));
  const n = [0, 1, 2].map((i) => $('m1-n' + i));
  const bar = $('m1-bar'), mode = $('m1-mode');
  const STEP = [1.0, 1.7, 2.7];        // seconds per step: A100, RTX 4090, V100 (illustrative ratios)
  // the time axis spans the bar's width as drawn (tools/gen_scenes.py, micro_c1); the barrier sits at STEP[2]
  const AXIS = 3.0, WIDTH = +svg.querySelector('.gpu-bg').getAttribute('width'), PHASE = 4.6, LOOP = 2 * PHASE;
  const px = (s) => (WIDTH * s) / AXIS;
  scene(svg, (t) => {
    const tt = t % LOOP;
    const sync = tt < PHASE;
    const local = sync ? tt : tt - PHASE;
    const run = Math.min(local, AXIS);
    text(mode, sync ? 'synchronous: everyone waits for the slowest' : 'decoupled: nobody idles');
    for (let i = 0; i < 3; i++) {
      if (sync) {
        const busy = Math.min(run, STEP[i]);
        attr(g[i], 'width', px(busy).toFixed(1));
        const waitEnd = Math.min(run, STEP[2]);
        attr(w[i], 'width', px(Math.max(busy, waitEnd)).toFixed(1));
        text(n[i], run < STEP[i] ? '…' : i === 2 || run >= STEP[2] ? '1 step' : 'idle');
      } else {
        attr(g[i], 'width', px(run).toFixed(1));
        attr(w[i], 'width', 0);
        const k = Math.floor(run / STEP[i] + 1e-6);
        text(n[i], `${k} step${k === 1 ? '' : 's'}`);
      }
    }
    attr(bar, 'opacity', sync && run >= STEP[2] - 0.05 ? 1 : sync ? 0.35 : 0);
  }, 2.9);
}

// C2: two links with packets; OSU steady, UW–Madison slow and jittery.
function c2() {
  const svg = document.getElementById('m2-svg');
  if (!svg) return;
  const $ = (id) => svg.querySelector('#' + id);
  const at = [sampler($('m2-l0')), sampler($('m2-l1'))];
  const pk = [[0, 1, 2].map((i) => $('m2-p0' + i)), [0, 1, 2].map((i) => $('m2-p1' + i))];
  // deterministic jitter for the slow link (no randomness between frames)
  const jit = (i) => 1.7 + 1.5 * Math.abs(Math.sin(i * 12.9898) * 43758.5453 % 1);
  scene(svg, (t) => {
    // OSU: one packet every 1.0 s, 0.8 s on the wire
    for (let j = 0; j < 3; j++) {
      const i = Math.floor(t / 1.0) - j;
      place(pk[0][j], at[0], i < 0 ? null : travel(t, i * 1.0, 0.8));
    }
    // UW–Madison: one packet every 1.2 s, 1.7-3.2 s on the wire
    for (let j = 0; j < 3; j++) {
      const i = Math.floor(t / 1.2) - j;
      place(pk[1][j], at[1], i < 0 ? null : travel(t, i * 1.2, jit(i)));
    }
  }, 2.5);
}

// C3: inbound attempts bounce off the firewall; the client's outbound stream carries Δ up and Θ back.
function c3() {
  const svg = document.getElementById('m3-svg');
  if (!svg) return;
  const $ = (id) => svg.querySelector('#' + id);
  const atIn = sampler($('m3-in')), atOut = sampler($('m3-out'));
  const pin = $('m3-pin'), up = $('m3-pout1'), down = $('m3-pout0');
  scene(svg, (t) => {
    const tt = t % 4.0;
    // inbound: travels toward the wall, then bounces back and fades
    if (tt < 1.4) place(pin, atIn, tt / 1.4);
    else if (tt < 2.0) { place(pin, atIn, 1 - (tt - 1.4) / 0.6 * 0.25); attr(pin, 'opacity', (1 - span(tt, 1.4, 0.6)).toFixed(2)); }
    else attr(pin, 'opacity', 0);
    place(up, atOut, travel(tt, 0.2, 1.3));
    const d = travel(tt, 2.0, 1.3);
    place(down, atOut, d == null ? null : 1 - d);
  }, 1.0);
}

export function init() { c1(); c2(); c3(); }
