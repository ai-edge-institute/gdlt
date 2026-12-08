// Topology replay: the site cards and the PS cloud of the hero motif, driven by the run's data.
// The SVG is laid out in CSS pixels from the container width (re-laid out on resize), so text stays
// readable from phone width to desktop. update(t) only touches attributes whose value changed.

import { s, siteName, siteVar, setText, nextId, fmtNum, fmtInt } from './util.js';
import { valueAt, psStatusAt } from './data.js';

const RING_R = 12;
// badge words of the server phases that are not shown as is
const PHASE_TEXT = { COMPLETE: 'RUN COMPLETE' };
const STATE_TEXT = {
  offline: 'not started', joining: 'joining · initial model', training: 'training', uploading: 'uploading Δ',
  waiting: 'waiting for Θ', downloading: 'downloading Θ', done: 'finished', silent: 'silent (no reports)',
};

// A site name wider than its slot (it would run under the ring) is set smaller, down to 10 px, and if it is
// still too wide it is compressed to the slot with textLength. Measured once per layout, never per frame.
function fitName(el, slot) {
  const w = el.getComputedTextLength();
  if (!(w > slot) || slot <= 0) return;
  const fs = parseFloat(getComputedStyle(el).fontSize) || 12;
  el.style.fontSize = `${Math.max(10, (fs * slot) / w).toFixed(2)}px`;
  if (el.getComputedTextLength() > slot) {
    el.setAttribute('textLength', slot.toFixed(1));
    el.setAttribute('lengthAdjust', 'spacingAndGlyphs');
  }
}

export class Topology {
  constructor(host, model, { reducedMotion = false, mini = false } = {}) {
    this.host = host; this.model = model; this.reduced = reducedMotion; this.mini = mini;
    this.id = nextId('gp-topo');
    this.svg = s('svg', { class: 'gp-topo', role: 'img', 'aria-label': `Topology replay: ${model.sites.length} client site${model.sites.length === 1 ? '' : 's'} and the parameter server; cards show each site's state, packets show uploads (Δ) and downloads (Θ).` });
    host.append(this.svg);
    this.t = 0;
    this.width = 0;
    this.ro = new ResizeObserver(() => { const w = Math.round(host.clientWidth); if (w && w !== this.width) { this.width = w; this.layout(); this.update(this.t, true); } });
    this.ro.observe(host);
    // compression tag for Δ packets
    const comp = model.syncs.find((x) => x.comp);
    this.qtag = comp ? (comp.comp.ratio <= 0.26 ? 'u8' : comp.comp.ratio <= 0.51 ? 'u16' : `×${fmtNum(comp.comp.ratio, 2)}`) : null;
  }

  layout() {
    const m = this.model, W = Math.max(280, this.width), n = Math.max(1, m.sites.length);
    const svg = this.svg;
    svg.replaceChildren();
    const pad = 12;
    const cw = Math.min(this.mini ? 300 : 340, W - 2 * pad), ch = this.mini ? 100 : 110;
    const cx0 = (W - cw) / 2, cy0 = 6;
    let perRow = n, cardW = (W - pad * (n + 1)) / n;
    if (cardW < 92) { perRow = Math.max(1, Math.floor((W - pad) / (110 + pad))); cardW = (W - pad * (perRow + 1)) / perRow; }
    cardW = Math.min(196, cardW);
    const cardH = cardW < 128 ? 74 : 78;
    const rows = Math.ceil(n / perRow);
    const linkGap = this.mini ? 64 : 84;
    const top = cy0 + ch + linkGap;
    const H = top + rows * cardH + (rows - 1) * 14 + 8;
    // the cloud's top bump rises 7.5 × ch / 80 above cy0 (10.3 px in the full layout, 9.4 in the mini one) and the
    // SVG clips at its top edge: the viewBox starts 10 px above y = 0, so the bump and half its 1.5 px stroke stay
    // >= 3 px inside
    const vbY = -10;
    svg.setAttribute('viewBox', `0 ${vbY} ${W} ${H - vbY}`);
    svg.setAttribute('width', W); svg.setAttribute('height', H - vbY);
    this.H = H - vbY;

    const defs = s('defs');
    const hatch = `${this.id}-hatch`, arrow = `${this.id}-arrow`;
    defs.append(
      s('pattern', { id: hatch, width: 4, height: 4, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
        s('line', { x1: 0, y1: 0, x2: 0, y2: 4, class: 'gp-hatch-line' })),
      s('marker', { id: arrow, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' },
        s('path', { d: 'M0,1 L9,5 L0,9 z', class: 'gp-arrowhead' })),
    );
    svg.append(defs);
    const gLinks = s('g', { class: 'gp-links' }), gCards = s('g'), gPk = s('g', { class: 'gp-packets' });

    // PS cloud
    const cloud = s('g', { class: 'gp-cloud' });
    const sx = cw / 200, sy = ch / 80;
    const P = (x, y) => `${(cx0 + x * sx).toFixed(1)},${(cy0 + y * sy).toFixed(1)}`;
    const d = `M${P(30, 80)} L${P(170, 80)} A${30 * sx},${30 * sy} 0 0 0 ${P(178, 24)} A${34 * sx},${34 * sy} 0 0 0 ${P(122, 10)} A${40 * sx},${40 * sy} 0 0 0 ${P(52, 17)} A${30 * sx},${30 * sy} 0 0 0 ${P(30, 80)} Z`;
    cloud.append(s('path', { d, class: 'gp-cloud-shape' }));
    const midX = cx0 + cw / 2;
    const title = s('text', { x: midX - cw * 0.06, y: cy0 + ch * 0.36, class: 'gp-cloud-title', 'text-anchor': 'end' }, 'Parameter server');
    const badge = s('g', { class: 'gp-badge' });
    const badgeRect = s('rect', { x: midX - cw * 0.02, y: cy0 + ch * 0.36 - 13, height: 18, rx: 9, width: 90 });
    const badgeText = s('text', { x: midX - cw * 0.02 + 8, y: cy0 + ch * 0.36, class: 'gp-badge-text' }, '');
    badge.append(badgeRect, badgeText);
    const bw = Math.min(118, cw * 0.36), bh = 24, by = cy0 + ch * 0.47;
    const box1 = s('g', { class: 'gp-ps-box' }, s('rect', { x: midX - bw - 4, y: by, width: bw, height: bh, rx: 5 }));
    const modelText = s('text', { x: midX - bw / 2 - 4, y: by + 16, 'text-anchor': 'middle' }, 'global model Θ v0');
    box1.append(modelText);
    const box2 = s('g', { class: 'gp-ps-box' }, s('rect', { x: midX + 4, y: by, width: bw, height: bh, rx: 5 }),
      s('text', { x: midX + 4 + bw / 2, y: by + 16, 'text-anchor': 'middle' }, 'optimizer'));
    const status = s('text', { x: midX, y: cy0 + ch * 0.93, class: 'gp-cloud-status', 'text-anchor': 'middle' }, '');
    cloud.append(title, badge, box1, box2, status);
    this.ps = { badge, badgeRect, badgeText, modelText, status, cloud, box2 };

    // sites
    this.cards = m.sites.map((site, i) => {
      const row = Math.floor(i / perRow), col = i % perRow;
      const inRow = Math.min(perRow, n - row * perRow);
      const rowW = inRow * cardW + (inRow - 1) * pad;
      const x = (W - rowW) / 2 + col * (cardW + pad), y = top + row * (cardH + 14);
      const ccx = x + cardW / 2;
      const tx = cx0 + cw * (0.25 + 0.5 * ((i + 1) / (n + 1)));
      const tyBottom = cy0 + ch * 0.985;
      const y0 = y - 10, y1 = tyBottom + 3;
      const dPath = `M${ccx.toFixed(1)},${y0.toFixed(1)} C${ccx.toFixed(1)},${(y0 - linkGap * 0.45).toFixed(1)} ${tx.toFixed(1)},${(y1 + linkGap * 0.45).toFixed(1)} ${tx.toFixed(1)},${y1.toFixed(1)}`;
      const color = `var(${siteVar(site.tag)})`;
      const base = s('path', { d: dPath, class: 'gp-link', 'marker-end': `url(#${arrow})` });
      const prog = s('path', { d: dPath, class: 'gp-link-prog' });
      const restore = s('path', { d: `M${tx.toFixed(1)},${y1.toFixed(1)} Q${(tx + (ccx - tx) * 0.2 + 40).toFixed(1)},${((y0 + y1) / 2).toFixed(1)} ${(ccx + 14).toFixed(1)},${(y0 - 2).toFixed(1)}`, class: 'gp-restore', 'marker-end': `url(#${arrow})`, opacity: 0 });
      const restoreLabel = s('text', { x: ccx + 18, y: (y0 + y1) / 2, class: 'gp-restore-label', opacity: 0 }, 'GetLatestModelState');
      const fw = s('rect', { x: ccx - 13, y: y - 9, width: 26, height: 5, fill: `url(#${hatch})`, class: 'gp-firewall' });
      fw.append(s('title', null, 'Outbound only: the client opens every connection to the PS.'));
      gLinks.append(base, prog, restore, restoreLabel, fw);
      const narrow = cardW < 128;
      const g = s('g', { class: 'gp-card', transform: `translate(${x.toFixed(1)},${y.toFixed(1)})` });
      g.style.setProperty('--c', color);
      const rr = cardW < 116 ? 7 : narrow ? 9 : RING_R;
      const ringCx = cardW - rr - (rr < 9 ? 7 : 9), ringCy = rr + (rr < 9 ? 8 : 9);
      const circ = 2 * Math.PI * rr;
      // the ring keeps its column: the name may use x = 16 up to 4 px before the ring's outer edge (stroke 4)
      const nameSlot = ringCx - rr - 2 - 4 - 16;
      g.append(
        s('rect', { class: 'gp-card-bg', width: cardW, height: cardH, rx: 8 }),
        s('rect', { class: 'gp-card-bar', x: 6, y: 9, width: 3, height: cardH - 18, rx: 1.5 }),
      );
      const name = s('text', { x: 16, y: 21, class: 'gp-card-name' }, siteName(site.tag));
      if (narrow) name.style.fontSize = '12px';
      const stateT = s('text', { x: 16, y: narrow ? 40 : 46, class: 'gp-card-state' }, '');
      const read1 = s('text', { x: 16, y: narrow ? 55 : 63, class: 'gp-card-read' }, '');
      const read2 = narrow ? s('text', { x: 16, y: 68, class: 'gp-card-read' }, '') : null;
      const track = s('circle', { cx: ringCx, cy: ringCy, r: rr, class: 'gp-ring-track' });
      const arc = s('circle', { cx: ringCx, cy: ringCy, r: rr, class: 'gp-ring', 'stroke-dasharray': `${circ.toFixed(2)} ${circ.toFixed(2)}`, 'stroke-dashoffset': circ.toFixed(2), transform: `rotate(-90 ${ringCx} ${ringCy})` });
      g.append(name, stateT, read1, track, arc);
      if (read2) g.append(read2);
      g.append(s('title', null, `${siteName(site.tag)} (site tag ${site.tag}, client rank ${site.rank})`));
      gCards.append(g);
      // packets
      const mkPacket = (cls, glyph, small) => {
        const w = small ? 16 : 20, hh = small ? 12 : 15;
        const pg = s('g', { class: `gp-packet ${cls}`, opacity: 0 });
        pg.append(s('rect', { x: -w / 2, y: -hh / 2, width: w, height: hh, rx: 4 }), s('text', { x: 0, y: small ? 3.5 : 4.5, 'text-anchor': 'middle' }, glyph));
        if (small && this.qtag) pg.append(s('text', { x: w / 2 + 3, y: 3.5, class: 'gp-qtag' }, this.qtag));
        gPk.append(pg);
        return pg;
      };
      const up = mkPacket('gp-delta', 'Δ', !!this.qtag);
      const down = mkPacket('gp-theta', 'Θ', false);
      return { site, g, base, prog, restore, restoreLabel, name, nameSlot, stateT, read1, read2, arc, circ, up, down, narrow, len: 0, last: {} };
    });
    svg.append(gLinks, cloud, gCards, gPk);
    for (const c of this.cards) {
      fitName(c.name, c.nameSlot);
      c.len = c.base.getTotalLength();
      // sampled points along the link: packets interpolate instead of calling getPointAtLength per frame
      c.pts = [];
      for (let k = 0; k <= 64; k++) { const pt = c.base.getPointAtLength((c.len * k) / 64); c.pts.push(pt.x, pt.y); }
      c.prog.setAttribute('stroke-dasharray', `${c.len.toFixed(1)} ${c.len.toFixed(1)}`);
      c.prog.setAttribute('stroke-dashoffset', c.len.toFixed(1));
    }
    this.lastPs = {};
  }

  update(t, force = false) {
    this.t = t;
    if (!this.cards) return;
    const m = this.model;
    for (const c of this.cards) this._card(c, t, force);
    // PS
    const st = psStatusAt(m, t);
    const ps = this.ps;
    const phase = st.phase || '–';
    if (force || this.lastPs.phase !== phase) {
      const word = PHASE_TEXT[phase] || phase;
      setText(ps.badgeText, word);
      ps.badge.setAttribute('class', `gp-badge gp-badge-${phase.toLowerCase()}`);
      // monospace 10.5 px: ~6.4 px per character (no text measurement in the frame loop)
      ps.badgeRect.setAttribute('width', (word.length * 6.45 + 16).toFixed(1));
      this.lastPs.phase = phase;
    }
    setText(ps.modelText, `global model Θ v${st.done}`);
    let line = '';
    if (phase === 'COMPLETE') line = `${st.done} ${st.done === 1 ? 'round' : 'rounds'} aggregated`;
    else if (phase.startsWith('INIT')) line = phase === 'INIT_RECEIVING' ? 'initial model upload (inferred)' : 'initial model distribution (inferred)';
    else if (st.round && phase === 'RECEIVING' && st.sub === 'uploads') line = `Round ${st.round.r} · Δ in ${st.uploaded}/${st.round.n}`;
    else if (st.round && st.sub === 'aggregating') line = `Round ${st.round.r} · aggregating mean(Δ)`;
    else if (st.round && phase === 'SENDING') line = `Round ${st.round.r} · Θ v${st.round.r} out ${st.delivered}/${st.round.n}`;
    else {
      const last = [...m.rounds].reverse().find((r) => !r.inferred && r.t <= t);
      line = last ? `Round ${last.r} · ${last.k}/${last.n}${last.stale ? ` · ${last.stale} stale` : ''} · waiting for Δ` : 'waiting for the first Δ';
    }
    setText(ps.status, line);
    ps.box2.setAttribute('class', `gp-ps-box${st.sub === 'aggregating' ? ' is-active' : ''}`);
  }

  _card(c, t, force) {
    const site = c.site;
    const seg = site.stateAt(t);
    const state = seg ? seg.state : 'offline';
    const L = c.last;
    if (force || L.state !== state) {
      c.g.setAttribute('class', `gp-card is-${state}`);
      L.state = state;
    }
    const sy = seg && seg.sync;
    // ring: fills over compute_time during training, full while syncing
    let p = 0;
    if (state === 'training' && sy) p = (t - sy.start) / (sy.upStart - sy.start || 1);
    else if (state === 'training') p = 0.0;
    else if (state === 'uploading' || state === 'waiting' || state === 'downloading') p = 1;
    else if (state === 'done') p = 1;
    p = Math.max(0, Math.min(1, p));
    const off = (c.circ * (1 - p)).toFixed(1);
    if (L.off !== off) { c.arc.setAttribute('stroke-dashoffset', off); L.off = off; }
    // texts
    let stText = STATE_TEXT[state] || state;
    if (state === 'training') {
      const step = valueAt(site.s.step_curr, t);
      if (Number.isFinite(step)) stText = `training · step ${fmtInt(step)}`;
      else stText = 'training · no step yet';
    } else if (state === 'uploading' && sy) stText = `uploading Δ · ${Math.round(100 * (t - sy.upStart) / (sy.waitStart - sy.upStart || 1))} %`;
    else if (state === 'waiting' && sy) stText = `waiting for Θ · ${fmtNum((t - sy.waitStart) / 1000, 1)} s`;
    else if (state === 'downloading' && sy) stText = `downloading Θ · ${Math.round(100 * (t - sy.downStart) / (sy.end - sy.downStart || 1))} %`;
    if (c.narrow) {
      const pct = (a, b) => Math.round(100 * (t - a) / (b - a || 1));
      if (state === 'training') { const st2 = valueAt(site.s.step_curr, t); stText = Number.isFinite(st2) ? `step ${fmtInt(st2)}` : 'training'; }
      else if (state === 'uploading' && sy) stText = `Δ up ${pct(sy.upStart, sy.waitStart)} %`;
      else if (state === 'waiting' && sy) stText = `wait ${fmtNum((t - sy.waitStart) / 1000, 1)} s`;
      else if (state === 'downloading' && sy) stText = `Θ down ${pct(sy.downStart, sy.end)} %`;
      else if (state === 'joining') stText = 'joining';
      else if (state === 'silent') stText = 'silent';
    }
    setText(c.stateT, stText);
    const g = lastGpu(site, t);
    const loss = valueAt(site.s.loss_train, t);
    const gpuTxt = Number.isFinite(g) ? `GPU ${fmtInt(g)} %` : 'GPU –';
    const lossTxt = Number.isFinite(loss) ? `loss ${fmtNum(loss, 2)}` : 'loss –';
    if (c.read2) { setText(c.read1, gpuTxt); setText(c.read2, lossTxt); } else setText(c.read1, `${gpuTxt} · ${lossTxt}`);
    // link progress + packets
    let mode = 'none', q = 0;
    if (state === 'uploading' && sy) { mode = 'up'; q = (t - sy.upStart) / (sy.waitStart - sy.upStart || 1); }
    else if (state === 'downloading' && sy) { mode = 'down'; q = (t - sy.downStart) / (sy.end - sy.downStart || 1); }
    q = Math.max(0, Math.min(1, q));
    if (force || L.mode !== mode) {
      c.prog.setAttribute('class', `gp-link-prog${mode === 'none' ? '' : ' is-' + mode}`);
      c.base.setAttribute('class', `gp-link${state === 'waiting' ? ' is-waiting' : ''}${state === 'offline' ? ' is-off' : ''}`);
      if (mode !== 'up') c.up.setAttribute('opacity', 0);
      if (mode !== 'down') c.down.setAttribute('opacity', 0);
      L.pk = null; L.tr = null;
      L.mode = mode;
    } else if (L.wait !== (state === 'waiting')) {
      c.base.setAttribute('class', `gp-link${state === 'waiting' ? ' is-waiting' : ''}${state === 'offline' ? ' is-off' : ''}`);
    }
    L.wait = state === 'waiting';
    if (mode !== 'none') {
      // reduced motion: the whole link lights up, no travelling packet
      const frac = this.reduced ? 1 : q;
      const dash = mode === 'up' ? c.len * (1 - frac) : -c.len * (1 - frac);
      const ds = dash.toFixed(1);
      if (L.dash !== ds) { c.prog.setAttribute('stroke-dashoffset', ds); L.dash = ds; }
      const pk = mode === 'up' ? c.up : c.down;
      const f = this.reduced ? 0.5 : (mode === 'up' ? q : 1 - q);
      const tr = pointOn(c.pts, f);
      if (L.tr !== tr) { pk.setAttribute('transform', tr); L.tr = tr; }
      if (L.pk !== mode) { pk.setAttribute('opacity', 1); L.pk = mode; }
    }
    // restore after a silence (only if the site went silent and came back)
    const back = site.gaps && site.gaps.find(([, gb]) => t >= gb && t < gb + 12000);
    const showR = back ? 1 : 0;
    if (L.restore !== showR) { c.restore.setAttribute('opacity', showR); c.restoreLabel.setAttribute('opacity', showR); L.restore = showR; }
  }

  destroy() { this.ro.disconnect(); this.svg.remove(); }
}

function pointOn(pts, f) {
  const n = pts.length / 2 - 1;
  const x = Math.max(0, Math.min(1, f)) * n;
  const i = Math.min(n - 1, Math.floor(x)), r = x - i;
  const px = pts[2 * i] + (pts[2 * i + 2] - pts[2 * i]) * r, py = pts[2 * i + 1] + (pts[2 * i + 3] - pts[2 * i + 1]) * r;
  return `translate(${px.toFixed(1)},${py.toFixed(1)})`;
}

function lastGpu(site, t) {
  let best = NaN, bt = -Infinity;
  for (const g of site.gpu) {
    const v = valueAt(g, t);
    if (!Number.isFinite(v)) continue;
    // time of that point
    let lo = 0, hi = g.n;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (g.t[mid] <= t) lo = mid + 1; else hi = mid; }
    const pt = g.t[lo - 1];
    if (t - pt > 5000) continue; // no poll in the last 5 s
    if (pt > bt) { bt = pt; best = v; }
  }
  return best;
}
