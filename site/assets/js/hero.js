// Hero: the topology loop. Sites train at different speeds (heterogeneity), push Δ over their outbound
// link, the PS averages ("Round r · k/n"), Θ flows back. Each loop one site fails and rejoins through the
// dashed GetLatestModelState path; the round waits for it, which is the cost the paper's design keeps small.
import { Clock, attr, text, cls, sampler, place, travel, span, setRing, reducedMotion, onReducedMotionChange } from './lib/motion.js';

const SITES = ['osu', 'wisc', 'utaustin', 'iit'];
const N = SITES.length;
const TRAIN = { osu: 2.4, wisc: 3.6, utaustin: 1.9, iit: 3.1 };   // s of local training per round
const UP = { osu: 0.8, wisc: 1.3, utaustin: 0.9, iit: 1.4 };       // s on the wire
const FAIL_AT = 0.8, RELAUNCH_AT = 1.8, REJOIN_AT = 2.4, REJOIN_D = 0.9;
const AGG = 1.0, REST = 0.9;

function schedule(L) {
  const fail = SITES[L % N];
  const s = { fail, sites: {} };
  let lastArrive = 0;
  for (const k of SITES) {
    const start = k === fail ? REJOIN_AT + REJOIN_D : 0;
    const ready = start + TRAIN[k];
    const arrive = ready + UP[k];
    s.sites[k] = { start, ready, arrive, down: UP[k] * 0.8 };
    lastArrive = Math.max(lastArrive, arrive);
  }
  s.aggStart = lastArrive;
  s.aggEnd = lastArrive + AGG;
  s.downEnd = s.aggEnd + Math.max(...SITES.map((k) => s.sites[k].down));
  s.end = s.downEnd + REST;
  return s;
}

// A site name wider than its card (it depends on the visitor's fonts) is compressed with textLength to end
// 6 units inside the card's right edge; names that fit are left alone.
function fitNames(svg) {
  for (const card of svg.querySelectorAll('.site-card')) {
    const r = card.querySelector('rect.card-bg'), t = card.querySelector('text.t-strong');
    if (!r || !t) continue;
    const slot = +r.getAttribute('x') + +r.getAttribute('width') - 6 - +t.getAttribute('x');
    if (t.getComputedTextLength() > slot) {
      t.setAttribute('textLength', slot.toFixed(1));
      t.setAttribute('lengthAdjust', 'spacingAndGlyphs');
    }
  }
}

export function init() {
  const svg = document.getElementById('hero-svg');
  if (!svg) return;
  fitNames(svg);
  const $ = (id) => svg.querySelector('#' + id);
  const el = {};
  for (const k of SITES) {
    el[k] = {
      ring: $('h-ring-' + k), st: $('h-st-' + k), fail: $('h-fail-' + k), x: $('h-x-' + k),
      d: $('h-d-' + k), t: $('h-t-' + k), link: $('h-l-' + k), rej: $('h-r-' + k),
    };
    el[k].atLink = sampler(el[k].link);
    el[k].atRej = sampler(el[k].rej);
  }
  const badge = $('h-badge'), badgeBg = $('h-badge-bg'), theta = $('h-theta'), glow = $('h-ps-glow');
  const scheds = new Map();
  const sched = (L) => { if (!scheds.has(L)) { scheds.set(L, schedule(L)); if (scheds.size > 8) scheds.delete(scheds.keys().next().value); } return scheds.get(L); };

  let L = 0, loopStart = 0;

  function render(L, t) {
    const s = sched(L);
    const r = L + 1;
    let k = 0;
    for (const key of SITES) {
      const e = el[key], p = s.sites[key];
      const failed = key === s.fail;
      if (t >= p.arrive) k++;
      // ring and status
      let ring = 0, st = 'training';
      const thetaArrive = s.aggEnd + p.down;
      if (failed && t < p.start) {
        if (t < FAIL_AT) { ring = t / TRAIN[key]; }
        else { ring = Math.max(0, (FAIL_AT / TRAIN[key]) * (1 - span(t, FAIL_AT, 0.3))); st = t < RELAUNCH_AT ? 'failed' : t < REJOIN_AT ? 'relaunch' : 'rejoining'; }
      } else if (t < p.ready) { ring = (t - p.start) / TRAIN[key]; }
      else if (t < p.arrive) { ring = 1; st = 'Δ sent'; }
      else if (t < thetaArrive) { ring = 1; st = 'waiting'; }
      else { ring = 0; st = `Θ v${r} loaded`; }
      setRing(e.ring, ring);
      text(e.st, st);
      const red = failed && t >= FAIL_AT && t < RELAUNCH_AT + 0.2 ? 1 - span(t, RELAUNCH_AT, 0.2) : 0;
      attr(e.fail, 'opacity', red.toFixed(2));
      attr(e.x, 'opacity', red.toFixed(2));
      // packets
      place(e.d, e.atLink, travel(t, p.ready, UP[key]));
      const down = travel(t, s.aggEnd, p.down);
      place(e.t, e.atLink, down == null ? null : 1 - down);
      cls(e.link, 'is-hot', (t >= p.ready && t <= p.arrive) || (t >= s.aggEnd && t <= thetaArrive));
      // rejoin path
      const rejOn = failed && t >= RELAUNCH_AT && t < p.start + 0.4;
      attr(e.rej, 'opacity', rejOn ? 1 : 0);
      if (failed) {
        const u = travel(t, REJOIN_AT, REJOIN_D);
        if (u != null) place(e.t, e.atRej, u);
      }
    }
    if (t < s.aggStart) { text(badge, `Round ${r} · ${k}/${N}`); cls(badgeBg, 'is-agg', false); cls(badgeBg, 'is-send', false); }
    else if (t < s.aggEnd) { text(badge, `Round ${r} · averaging`); cls(badgeBg, 'is-agg', true); cls(badgeBg, 'is-send', false); }
    else if (t < s.downEnd) { text(badge, `Round ${r} · sending Θ`); cls(badgeBg, 'is-agg', false); cls(badgeBg, 'is-send', true); }
    else { text(badge, `Round ${r} · done`); cls(badgeBg, 'is-agg', false); cls(badgeBg, 'is-send', false); }
    text(theta, `Θ (v${t >= s.aggEnd ? r : r - 1})`);
    attr(glow, 'opacity', t >= s.aggStart && t < s.aggEnd ? 1 : 0);
  }

  const STILL = 2.6;   // reduced motion: a site rejoining while UT Austin's Δ is on the wire
  const clock = new Clock(svg, (t) => {
    let local = t - loopStart;
    while (local >= sched(L).end) { loopStart += sched(L).end; local -= sched(L).end; L++; }
    render(L, local);
  });

  const btn = document.getElementById('hero-pause');
  function paintBtn() {
    if (!btn) return;
    btn.hidden = reducedMotion();
    btn.setAttribute('aria-pressed', String(clock.userPaused));   // shows the play or the pause icon (components.css)
    btn.setAttribute('aria-label', clock.userPaused ? 'Play the animation' : 'Pause the animation');
  }
  if (btn) btn.addEventListener('click', () => { clock.setPaused(!clock.userPaused); paintBtn(); });
  function still() { if (reducedMotion()) { L = 0; loopStart = clock.t - STILL; render(0, STILL); } }
  onReducedMotionChange(() => { still(); paintBtn(); });
  render(0, reducedMotion() ? STILL : 0);
  if (reducedMotion()) loopStart = -STILL;
  paintBtn();
}
