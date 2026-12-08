// The protocol walkthrough of Figure 1: a stepper (1-6) drives an SVG scene. Each step is a pure function
// of its local time; reduced motion renders one meaningful still per step and never auto-advances.
import { Clock, attr, text, cls, sampler, place, travel, span, setRing, reducedMotion, onReducedMotionChange } from './lib/motion.js';

const CLIENTS = ['c1', 'c2', 'c3', 'c4', 'c5'];
const WORKERS = ['c2', 'c3', 'c4', 'c5'];
const N = CLIENTS.length;
// step 4, wall-clock cadence: every client syncs at T; faster GPUs fit more big steps into it
const T_SYNC = 2.6;
const STEP_TIME = { c1: 0.16, c2: 0.22, c3: 0.27, c4: 0.36, c5: 0.2 };   // s per big step (heterogeneous GPUs)
const UPLOAD = { c1: 0.7, c2: 0.9, c3: 1.0, c4: 1.3, c5: 0.8 };            // s on the wire (heterogeneous links)
// straggler variant, step cadence: time to reach H big steps; Client 4 is slow
const FILL_H = { c1: 1.6, c2: 1.9, c3: 2.1, c4: 4.4, c5: 1.8 };
const TIMEOUT = 1.3;
const AGG = 0.6, ALLRED = 0.7, ACK = 0.35;
// what a switch did (a variant of step 4), announced through the visually hidden live region #walk-hint
const HINTS = {
  straggler: 'The server aggregates whoever arrived by the timeout. A late delta is discarded; the straggler receives the current model.',
  multips: 'Clients split between two parameter servers, which average their models every few rounds.',
  quant: 'Deltas and models travel as 8-bit quantized payloads, about a quarter of the bytes.',
};

const ACTORS = {
  1: ['c1', 'ps', 'p-up', 'sn1'],
  2: ['c1', 'ps', 'p-up', 'sn2', 'ps2'],
  3: ['ps', 'c2', 'c3', 'c4', 'c5', 'p-c2', 'p-c3', 'p-c4', 'p-c5', 'sn3'],
  4: ['c1', 'c2', 'c3', 'c4', 'c5', 'ps', 'p-c1', 'p-c2', 'p-c3', 'p-c4', 'p-c5', 'sn4', 'ps2'],
  5: ['c5', 'sn5'],
  6: ['ps', 'c5', 'p-r5', 'sn6'],
};
const STILL = { 1: 2.0, 2: 2.3, 3: 1.25, 4: 3.35, 5: 2.9, 6: 1.2 };

// ------------------------------------------------------------ step-4 rounds
function roundPlan(opts) {
  const p = { c: {} };
  if (opts.straggler) {
    let firstArrive = Infinity;
    for (const c of CLIENTS) {
      const ready = FILL_H[c];
      const arrive = ready + UPLOAD[c] * (opts.quant ? 0.55 : 1);
      p.c[c] = { ready, ask: null, arrive };
      firstArrive = Math.min(firstArrive, arrive);
    }
    p.timerStart = firstArrive;
    p.aggStart = firstArrive + TIMEOUT;           // timer expires: aggregate what is there
    p.aggEnd = p.aggStart + AGG;
    p.included = CLIENTS.filter((c) => p.c[c].arrive <= p.aggStart);
    let last = p.aggEnd;
    for (const c of CLIENTS) {
      const q = p.c[c];
      if (p.included.includes(c)) { q.down = p.aggEnd; }
      else { q.stale = true; q.down = Math.max(q.arrive + 0.35, p.aggEnd); }  // stale: discarded, gets current Θ
      q.downD = UPLOAD[c] * 0.8 * (opts.quant ? 0.55 : 1);
      q.ack = q.down + q.downD;
      last = Math.max(last, q.ack + ACK);
    }
    p.sendEnd = last;
    p.end = last + 0.5;
    return p;
  }
  let lastArrive = 0;
  for (const c of CLIENTS) {
    // the first big step that ends after T asks CheckSyncStatus and gets "yes"
    const ask = Math.ceil(T_SYNC / STEP_TIME[c]) * STEP_TIME[c];
    const ready = ask + 0.3;
    const arrive = ready + UPLOAD[c] * (opts.quant ? 0.55 : 1);
    p.c[c] = { ask, ready, arrive };
    lastArrive = Math.max(lastArrive, arrive);
  }
  p.aggStart = lastArrive;
  p.aggEnd = lastArrive + AGG;
  p.allStart = p.aggEnd;
  p.allEnd = opts.multips ? p.aggEnd + ALLRED : p.aggEnd;
  let last = p.allEnd;
  for (const c of CLIENTS) {
    const q = p.c[c];
    q.down = p.allEnd;
    q.downD = UPLOAD[c] * 0.8 * (opts.quant ? 0.55 : 1);
    q.ack = q.down + q.downD;
    last = Math.max(last, q.ack + ACK);
  }
  p.included = CLIENTS.slice();
  p.sendEnd = last;
  p.end = last + 0.5;
  return p;
}

export function init() {
  const root = document.getElementById('walk');
  const svg = document.getElementById('walk-svg');
  if (!root || !svg) return;
  root.classList.add('js-walk');
  const $ = (id) => svg.querySelector('#' + id);

  // ---------------------------------------------------------------- elements
  const C = {};
  for (const c of CLIENTS) {
    C[c] = {
      g: $('w-' + c), mg: $('w-mg-' + c), ring: $('w-ring-' + c), st: $('w-st-' + c), title: $('w-title-' + c),
      sub: $('w-sub-' + c), fail: $('w-fail-' + c), x: $('w-x-' + c),
      d: $('w-d-' + c), t: $('w-t-' + c), k: $('w-k-' + c),
    };
    const pathId = c === 'c1' ? 'w-p-c1' : 'w-p-' + c;
    C[c].path = $(pathId);
    C[c].at = sampler(C[c].path);
  }
  const P = {
    up: $('w-p-up'), r5: $('w-p-r5'), trail: $('w-trail'),
    theta: $('w-theta'), fill: $('w-ps-fill'), phase: $('w-phase'), phaseBg: $('w-phase-bg'),
    timer: $('w-timer'), timerArc: $('w-timer-arc'), ps2: $('w-ps2'), ar: $('w-ar'), arLabel: $('w-ar-label'),
    relaunch: $('w-relaunch'), relaunchLabel: $('w-relaunch-label'), neg: $('w-neg'),
  };
  const atUp = sampler(P.up), atR5 = sampler(P.r5);
  const chunks = Array.from({ length: 8 }, (_, i) => $('w-ch' + i));
  const actorEls = Array.from(svg.querySelectorAll('[data-actor]'));
  const glyphBox = {};
  for (const c of CLIENTS) { const b = C[c].mg.getBBox(); glyphBox[c] = { cx: b.x + b.width / 2, cy: b.y + b.height / 2 }; }

  // ---------------------------------------------------------------- UI
  // the step list: every step stays visible, each item is the tab of its step
  const tabs = Array.from(document.querySelectorAll('#walk-steps [role="tab"]'));
  const panels = Array.from(document.querySelectorAll('#walk-steps > li'));
  const live = document.getElementById('walk-live');
  const btnPrev = document.getElementById('walk-prev');
  const btnNext = document.getElementById('walk-next');
  const btnPlay = document.getElementById('walk-play');
  const bar = document.getElementById('walk-progress');
  const tgStr = document.getElementById('walk-straggler');
  const tgMps = document.getElementById('walk-multips');
  const tgQ = document.getElementById('walk-quant');
  const hint = document.getElementById('walk-hint');

  const opts = { straggler: false, multips: false, quant: false };
  let plan = roundPlan(opts);
  let step = 1, stepStart = 0, holdEnd = 0;

  const durOf = (s) => (s === 4 ? 2 * plan.end : { 1: 4.4, 2: 5.6, 3: 4.8, 5: 4.6, 6: 5.4 }[s]);

  // ---------------------------------------------------------------- helpers
  function glyph(c, f) {
    const g = C[c].mg, b = glyphBox[c];
    const s = 0.6 + 0.4 * f;
    attr(g, 'opacity', f.toFixed(2));
    attr(g, 'transform', f >= 1 ? '' : `translate(${b.cx} ${b.cy}) scale(${s.toFixed(3)}) translate(${-b.cx} ${-b.cy})`);
  }
  function phase(name, kind) {
    text(P.phase, name);
    cls(P.phaseBg, 'is-agg', kind === 'agg');
    cls(P.phaseBg, 'is-send', kind === 'send');
  }
  function ctl(el, label, at, u) { text(el.querySelector('text'), label); place(el, at, u); }
  function setPkt(el, kind, quant) {
    attr(el, 'class', 'pkt pkt-' + kind);
    const tag = el.querySelector('.qtag');
    if (tag) attr(tag, 'visibility', quant ? 'visible' : 'hidden');
  }
  function title(c, t, sub) { text(C[c].title, t); if (sub != null) text(C[c].sub, sub); }
  function failLook(c, f) { attr(C[c].fail, 'opacity', f.toFixed(2)); attr(C[c].x, 'opacity', f.toFixed(2)); }
  // text() for strings with Θ₀: the math font has no subscript digits, so each Θ₀ becomes Θ and a smaller 0
  // lowered by dy, in the proportions of the MathML Θ₀ of the step list: the Θ is 1.10 times the label (the
  // size-adjust of base.css), the 0 is 70 % of that (0.77em) and drops by Latin Modern's SubscriptShiftDown,
  // 0.247 of the Θ (0.2718em of the label). dy in em is relative to the tspan's own font size: 0.353em at
  // 0.77em is 0.27181em of the label, which the next tspan raises back. base() resets these nodes on every
  // frame, so the nodes of the last string are kept per element and put back instead of being built again.
  const labels = new WeakMap();
  function label(el, str) {
    if (!el) return;
    if (!str.includes('Θ₀')) { text(el, str); return; }
    let last = labels.get(el);
    if (!last || last.str !== str) {
      const nodes = [];
      const tspan = (s, attrs) => {
        const t = document.createElementNS(el.namespaceURI, 'tspan');
        for (const k in attrs) t.setAttribute(k, attrs[k]);
        t.textContent = s;
        nodes.push(t);
      };
      const parts = str.split('Θ₀');
      let lowered = false;
      parts.forEach((part, i) => {
        if (part) {
          if (lowered) tspan(part, { dy: '-0.27181em' });
          else nodes.push(document.createTextNode(part));
          lowered = false;
        }
        if (i === parts.length - 1) return;
        tspan('Θ', lowered ? { dy: '-0.27181em' } : {});
        tspan('0', { class: 't-math', dy: '0.353em', 'font-size': '0.77em' });
        lowered = true;
      });
      last = { str, nodes };
      labels.set(el, last);
    }
    if (el.firstChild === last.nodes[0] && el.childNodes.length === last.nodes.length) return;
    el.replaceChildren(...last.nodes);
  }

  function base(s) {
    // dimming
    const act = new Set(ACTORS[s]);
    for (const e of actorEls) cls(e, 'dim', !act.has(e.dataset.actor));
    // packets hidden
    for (const c of CLIENTS) { attr(C[c].d, 'opacity', 0); attr(C[c].t, 'opacity', 0); attr(C[c].k, 'opacity', 0); setPkt(C[c].d, 'd', false); setPkt(C[c].t, 't', false); }
    attr(P.neg, 'opacity', 0);
    for (const ch of chunks) attr(ch, 'opacity', 0);
    attr(P.trail, 'opacity', 0);
    attr(P.timer, 'opacity', 0);
    attr(P.fill, 'opacity', 0);
    attr(P.relaunch, 'opacity', 0);
    attr(P.relaunchLabel, 'opacity', 0);
    attr(P.ps2, 'visibility', opts.multips ? 'visible' : 'hidden');
    cls(P.ar, 'is-hot', false);
    text(P.arLabel, 'gloo all-reduce');
    for (const c of CLIENTS) { failLook(c, 0); cls(C[c].path, 'is-hot', false); }
    cls(P.up, 'is-hot', false);
    title('c5', 'Client 5', 'worker');
    // what exists at the start of the step
    glyph('c1', s >= 2 ? 1 : 0);
    for (const c of WORKERS) glyph(c, s >= 4 ? 1 : 0);
    for (const c of CLIENTS) { setRing(C[c].ring, 0); text(C[c].st, ' '); }
    text(P.theta, s <= 1 ? 'Θ —' : s === 2 ? 'Θ —' : s === 3 ? 'Θ (v0)' : 'Θ (v2)');
  }

  // ---------------------------------------------------------------- steps
  function step1(t) {
    phase('INIT_RECEIVING');
    glyph('c1', span(t, 0.2, 1.0));
    label(C.c1.st, t < 1.2 ? 'building Θ₀' : t < 3.3 ? 'may I upload?' : 'yes: upload Θ₀');
    for (const c of WORKERS) label(C[c].st, 'waiting for Θ₀');
    const u1 = travel(t, 1.4, 0.8);
    ctl(P.neg, '?', atUp, u1);
    const u2 = travel(t, 2.4, 0.8);
    ctl(C.c1.k, '✓', atUp, u2 == null ? null : 1 - u2);
    cls(P.up, 'is-hot', t >= 1.4 && t <= 3.2);
  }

  function step2(t) {
    let arrived = 0;
    chunks.forEach((ch, i) => {
      const a = 0.3 + i * 0.32;
      const u = travel(t, a, 1.2);
      place(ch, atUp, u);
      if (t > a + 1.2) arrived++;
    });
    const done = arrived === chunks.length;
    const lastArrive = 0.3 + 7 * 0.32 + 1.2;
    attr(P.trail, 'opacity', t > 0.3 && t < lastArrive + 0.4 ? 1 : 0);
    cls(P.up, 'is-hot', t > 0.3 && t < lastArrive);
    attr(P.fill, 'opacity', (arrived / chunks.length).toFixed(2));
    label(P.theta, done ? 'Θ₀' : arrived ? `Θ₀ ${arrived}/8` : 'Θ —');
    label(C.c1.st, done ? 'Θ₀ uploaded' : 'streaming 64 KiB chunks');
    for (const c of WORKERS) label(C[c].st, 'waiting for Θ₀');
    phase(done ? 'INIT_SENDING' : 'INIT_RECEIVING');
    if (opts.multips) {
      const on = t > lastArrive + 0.3 && t < lastArrive + 1.5;
      cls(P.ar, 'is-hot', on);
      label(P.arLabel, 'PS rank 0 forwards Θ₀');
    }
  }

  function step3(t) {
    label(C.c1.st, 'Θ₀ ready');
    let acks = 0;
    WORKERS.forEach((c, i) => {
      const a = 0.3 + i * 0.22, d = 1.4;
      const u = travel(t, a, d);
      place(C[c].t, C[c].at, u == null ? null : 1 - u);
      label(C[c].t.querySelector('text'), 'Θ₀');
      glyph(c, span(t, a + d, 0.4));
      const ka = a + d + 0.35;
      const uk = travel(t, ka, 0.6);
      ctl(C[c].k, '✓', C[c].at, uk);
      if (t > ka + 0.6) acks++;
      cls(C[c].path, 'is-hot', t >= a && t <= ka + 0.6);
      label(C[c].st, t < a + d ? 'downloading Θ₀' : t < ka + 0.6 ? 'acknowledging' : 'Θ₀ loaded');
    });
    phase(acks === WORKERS.length ? 'RECEIVING' : 'INIT_SENDING');
  }

  function round(t, v) {
    // one sync round starting at version v; returns nothing, draws everything
    const p = plan;
    let k = 0;
    for (const c of CLIENTS) {
      const q = p.c[c], e = C[c];
      text(e.t.querySelector('text'), 'Θ');
      setPkt(e.d, q.stale && t > q.arrive ? 's' : 'd', opts.quant);
      setPkt(e.t, 't', opts.quant);
      const sc = opts.quant ? 0.72 : 1;
      // ring and status
      if (opts.straggler) {
        setRing(e.ring, t < q.ready ? t / q.ready : t < q.ack ? 1 : 0);
        text(e.st, t < q.ready ? `step ${Math.floor((t / q.ready) * 20)}/20`
          : t < q.arrive ? 'Δ up' : q.stale && t < q.down ? 'stale: discarded' : t < q.down ? 'waiting' : t < q.ack ? 'Θ down' : `Θ v${v + 1} loaded`);
      } else {
        setRing(e.ring, t < T_SYNC ? t / T_SYNC : t < q.ack ? 1 : 0);
        const steps = Math.floor(Math.min(t, q.ask) / STEP_TIME[c]);
        text(e.st, t < q.ask ? `${steps} steps` : t < q.ready ? 'CheckSyncStatus: yes'
          : t < q.arrive ? 'Δ up' : t < q.down ? 'waiting' : t < q.ack ? 'Θ down' : `Θ v${v + 1} loaded`);
      }
      // packets
      if (!opts.straggler) ctl(e.k, '?', e.at, travel(t, q.ask, 0.3));
      const ud = travel(t, q.ready, q.arrive - q.ready);
      place(e.d, e.at, ud, sc);
      if (q.stale && t > q.arrive && t < q.arrive + 0.6) place(e.d, e.at, 1, sc);   // stays at the PS, greyed
      const dn = travel(t, q.down, q.downD);
      place(e.t, e.at, dn == null ? null : 1 - dn, sc);
      const ka = travel(t, q.ack, ACK);
      if (ka != null) ctl(e.k, '✓', e.at, ka);
      if (t >= q.arrive && p.included.includes(c)) k++;
      cls(e.path, 'is-hot', (t >= q.ready && t <= q.arrive) || (t >= q.down && t <= q.ack));
    }
    // PS
    const r = v + 1;
    if (t < p.aggStart) {
      phase(`RECEIVING · ${k}/${N}`);
      text(P.theta, `Θ (v${v})`);
    } else if (t < p.aggEnd) {
      phase(opts.straggler ? `timeout: ${p.included.length}/${N} → mean` : 'mean(Δ) · SGD lr 1', 'agg');
      attr(P.fill, 'opacity', 1);
      text(P.theta, `Θ (v${v})`);
    } else if (opts.multips && t < p.allEnd) {
      phase('ALLREDUCE_SYNC', 'agg');
      cls(P.ar, 'is-hot', true);
      text(P.theta, `Θ (v${r})`);
    } else if (t < p.sendEnd) {
      const staleNow = opts.straggler && CLIENTS.some((c) => p.c[c].stale && t > p.c[c].arrive && t < p.c[c].arrive + 0.9);
      phase(staleNow ? 'stale update discarded' : `SENDING Θ (v${r})`, staleNow ? 'agg' : 'send');
      text(P.theta, `Θ (v${r})`);
    } else {
      phase('RECEIVING');
      text(P.theta, `Θ (v${r})`);
    }
    if (opts.straggler) {
      const on = t >= p.timerStart && t < p.aggStart + 0.3;
      attr(P.timer, 'opacity', on ? 1 : 0);
      attr(P.timerArc, 'stroke-dashoffset', (62.8 * (1 - span(t, p.timerStart, TIMEOUT))).toFixed(1));
    }
  }

  function step4(t) {
    const r1 = plan.end;
    if (t < r1) round(t, 0); else round(t - r1, 1);
  }

  function step5(t) {
    phase('RECEIVING');
    for (const c of ['c1', 'c2', 'c3', 'c4']) { setRing(C[c].ring, 0.45 + 0.1 * Math.sin(t)); text(C[c].st, 'training'); }
    const failed = t >= 0.4;
    const restored = t >= 3.1;
    setRing(C.c5.ring, t < 0.4 ? 0.5 : Math.max(0, 0.5 * (1 - span(t, 0.4, 0.5))));
    failLook('c5', restored ? 1 - span(t, 3.1, 0.3) : span(t, 0.4, 0.25));
    glyph('c5', restored ? 0 : 1 - span(t, 0.5, 0.5) * 0.7);
    if (!failed) title('c5', 'Client 5', 'worker');
    else if (!restored) title('c5', 'Failed client', 'preempted');
    else title('c5', 'Restored client', 'relaunched');
    text(C.c5.st, !failed ? 'training' : !restored ? 'process gone' : 'no model yet');
    attr(P.relaunch, 'opacity', t >= 1.5 ? 1 : 0);
    attr(P.relaunch, 'stroke-dashoffset', (100 * (1 - span(t, 1.5, 1.2))).toFixed(1));
    attr(P.relaunchLabel, 'opacity', span(t, 1.8, 0.4).toFixed(2));
  }

  function step6(t) {
    phase('RECEIVING');
    title('c5', 'Restored client', '--restore_from_failure');
    for (const c of ['c1', 'c2', 'c3', 'c4']) { setRing(C[c].ring, 0.55); text(C[c].st, 'training'); }
    const u = travel(t, 0.3, 1.7);
    text(C.c5.t.querySelector('text'), 'Θ');
    place(C.c5.t, atR5, u);
    glyph('c5', span(t, 2.0, 0.4));
    const uk = travel(t, 2.3, 0.6);
    ctl(C.c5.k, '✓', C.c5.at, uk);
    setRing(C.c5.ring, 0.45 * span(t, 3.1, 2.2));
    text(C.c5.st, t < 2.0 ? 'GetLatestModelState' : t < 3.0 ? 'Θ (v2) loaded' : 'training again');
    text(P.theta, 'Θ (v2)');
  }

  const STEPS = { 1: step1, 2: step2, 3: step3, 4: step4, 5: step5, 6: step6 };
  function render(s, t) { base(s); STEPS[s](t); }

  // ---------------------------------------------------------------- driver
  // auto-advance runs while playing, unless the reader hovers, focuses or has picked a step
  const ui = { playing: !reducedMotion(), hovering: false, focused: false, userDriven: false };
  const autoAdvance = () => ui.playing && !ui.hovering && !ui.focused && !ui.userDriven && !reducedMotion();
  const clock = new Clock(svg, (now) => {
    const local = now - stepStart;
    const dur = durOf(step);
    render(step, Math.min(local, dur));
    if (bar) bar.style.transform = `scaleX(${Math.min(1, local / dur).toFixed(3)})`;
    if (local >= dur + 1.0) {
      if (autoAdvance()) go(step === 6 ? 1 : step + 1, false);
      else if (step === 4) stepStart = now;   // keep the sync rounds going while the reader stays on step 4
    }
  });
  clock.setPaused(!ui.playing);

  function select(s, user) {
    tabs.forEach((tb, i) => {
      const on = i + 1 === s;
      tb.setAttribute('aria-selected', String(on));
      tb.tabIndex = on ? 0 : -1;
      tb.classList.toggle('is-done', i + 1 < s);
    });
    panels.forEach((p, i) => p.classList.toggle('is-active', i + 1 === s));
    // announce a step the reader picked (not auto-advance); a focused tab already speaks its own text
    if (live && user && document.activeElement !== tabs[s - 1]) {
      const it = tabs[s - 1];
      live.textContent = `Step ${s}: ${it.querySelector('.t').textContent}. ${it.querySelector('.s').textContent}`;
    }
  }

  // phones: the scene is wider than its frame; bring the step's actors into view
  const frame = svg.closest('.scene-frame');
  const FOCUS_X = { 1: 200, 2: 380, 3: 300, 4: 380, 5: 640, 6: 640 };   // viewBox x of the step's centre
  function follow(s) {
    if (!frame || frame.scrollWidth <= frame.clientWidth + 1) return;
    const k = svg.getBoundingClientRect().width / 760;
    frame.scrollTo({ left: Math.max(0, FOCUS_X[s] * k - frame.clientWidth / 2), behavior: reducedMotion() ? 'auto' : 'smooth' });
  }

  function go(s, user) {
    if (user) ui.userDriven = true;
    follow(s);
    step = s;
    stepStart = clock.t;
    select(s, user);
    if (reducedMotion() || !ui.playing) { render(s, reducedMotion() ? STILL[s] : STILL[s]); if (bar) bar.style.transform = 'scaleX(1)'; }
    else { render(s, 0); if (bar) bar.style.transform = 'scaleX(0)'; }
  }

  function paintPlay() {
    btnPlay.setAttribute('aria-pressed', String(!ui.playing));   // shows the play or the pause icon (components.css)
    btnPlay.setAttribute('aria-label', ui.playing ? 'Pause the animation' : 'Play the animation');
    btnPlay.hidden = reducedMotion();
  }

  tabs.forEach((tb, i) => {
    tb.addEventListener('click', () => go(i + 1, true));
    tb.addEventListener('keydown', (ev) => {
      let n = null;
      if (ev.key === 'ArrowRight' || ev.key === 'ArrowDown') n = step === 6 ? 1 : step + 1;
      else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp') n = step === 1 ? 6 : step - 1;
      else if (ev.key === 'Home') n = 1;
      else if (ev.key === 'End') n = 6;
      if (n != null) { ev.preventDefault(); tabs[n - 1].focus(); go(n, true); }
    });
  });
  btnPrev.addEventListener('click', () => go(step === 1 ? 6 : step - 1, true));
  btnNext.addEventListener('click', () => go(step === 6 ? 1 : step + 1, true));
  btnPlay.addEventListener('click', () => {
    ui.playing = !ui.playing;
    if (ui.playing) { ui.userDriven = false; stepStart = clock.t; }
    clock.setPaused(!ui.playing);
    if (!ui.playing) render(step, Math.min(clock.t - stepStart, durOf(step)));
    paintPlay();
  });
  root.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') ui.hovering = true; });
  root.addEventListener('pointerleave', () => { ui.hovering = false; });
  root.addEventListener('focusin', () => { ui.focused = true; });
  root.addEventListener('focusout', (e) => { if (!root.contains(e.relatedTarget)) ui.focused = false; });

  // variants of step 4
  function setOpts(src) {
    if (src === tgStr && tgStr.checked) tgMps.checked = false;
    if (src === tgMps && tgMps.checked) tgStr.checked = false;
    opts.straggler = tgStr.checked; opts.multips = tgMps.checked; opts.quant = tgQ.checked;
    tgMps.disabled = opts.straggler;
    tgStr.disabled = opts.multips;
    root.classList.toggle('is-straggler', opts.straggler);
    root.classList.toggle('is-multips', opts.multips);
    root.classList.toggle('is-quant', opts.quant);
    // one hint at a time: the toggle just switched on, else any variant that is still on
    const key = src === tgStr ? 'straggler' : src === tgMps ? 'multips' : 'quant';
    const shown = src.checked ? key : ['straggler', 'multips', 'quant'].find((k) => opts[k]);
    hint.textContent = shown ? HINTS[shown] : '';
    plan = roundPlan(opts);
    go(4, true);
  }
  [tgStr, tgMps, tgQ].forEach((tg) => tg.addEventListener('change', () => setOpts(tg)));

  onReducedMotionChange(() => { ui.playing = !reducedMotion(); clock.setPaused(!ui.playing); paintPlay(); go(step, false); });
  go(1, false);
  paintPlay();
}
