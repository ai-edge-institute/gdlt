// Panel 2: time breakdown per round. One horizontal stacked bar per site per round:
// compute | upload | server wait | download (s), from the sync report (measured durations). A bar appears when its sync
// report arrives; rows of later rounds are reserved so the layout does not jump.
import { CanvasPanel, barH, drawAxes } from '../chart.js';
import { h, siteName, siteVar, niceDomain, fmtNum, upperBound } from '../util.js';
import { panelFrame, segmented, RevealTable, siteCell } from './common.js';

export const PHASES = [
  { key: 'compute', label: 'compute', color: '--pl-compute', what: 'local training since the end of the previous round (compute_time)' },
  { key: 'up', label: 'upload', color: '--pl-up', what: 'payload build + encoding + upload of Δ (up_time)' },
  { key: 'wait', label: 'server wait', color: '--pl-wait', what: 'upload done → first byte of the new Θ: barrier and aggregation (wait_time)' },
  { key: 'down', label: 'download', color: '--pl-down', what: 'first byte of Θ → decoded, acknowledged and loaded (down_time)' },
];

class PhaseBars extends CanvasPanel {
  constructor(host, model, { rowH = 16, mini = false }) {
    const rows = [];
    for (const r of model.rounds) {
      const bySite = new Map(r.syncs.map((s) => [s.site, s]));
      for (const site of model.sites) rows.push({ round: r.r, site, sync: bySite.get(site.i) || null, t: bySite.has(site.i) ? bySite.get(site.i).t : Infinity });
    }
    // syncs that did not land in a PS round (no PS) are already covered by inferred rounds
    const nR = model.rounds.length;
    const gap = mini ? 6 : 8, mt = 18, mb = 24;
    const rowGap = mini ? 3 : 4;
    const height = Math.max(90, mt + mb + rows.length * (rowH + rowGap) + Math.max(0, nR - 1) * gap);
    super(host, { height, label: 'Stacked bars of compute, upload, server wait and download time per site and round' });
    this.model = model; this.rows = rows; this.rowH = rowH; this.rowGap = rowGap; this.gapR = gap; this.mode = 'all'; this.mini = mini;
    this.times = Float64Array.from(rows.map((r) => r.t).sort((a, b) => a - b));
    this.shown = -1;
    this.hits = [];
  }
  setMode(m) { this.mode = m; this.invalidate(); }
  visibleCount() { return upperBound(this.times, this.t); }
  drawBase(full) {
    const n = this.visibleCount();
    if (!full && n === this.shown) return;
    this.shown = n;
    const ctx = this.bctx, th = this.theme, m = this.model;
    ctx.clearRect(0, 0, this.w, this.h);
    const keys = this.mode === 'all' ? ['compute', 'up', 'wait', 'down'] : ['up', 'wait', 'down'];
    const totalOf = (sy) => keys.reduce((a, k) => a + sy[k], 0);
    const endLabel = (sy) => (this.mode === 'all' ? `${fmtNum(totalOf(sy), 1)} s` : `${fmtNum(totalOf(sy), 1)} s of ${fmtNum(totalOf(sy) + sy.compute, 1)} s`);
    let max = 1;
    for (const r of this.rows) if (r.sync) max = Math.max(max, totalOf(r.sync));
    ctx.font = this.font(11);
    const labels = this.rows.map((r) => `R${r.round} ${siteName(r.site.tag)}`);
    const ml = Math.ceil(Math.max(...labels.map((s) => ctx.measureText(s).width), 30) + 30);
    // the value after the longest bar must fit inside the canvas (narrow panels: widen the axis instead)
    const lw = Math.max(0, ...this.rows.filter((r) => r.sync).map((r) => ctx.measureText(endLabel(r.sync)).width));
    const pw = Math.max(10, this.w - ml - 12), room = this.w - ml - lw - 10;
    const [, x1] = niceDomain(0, Math.max(max * 1.12, room > 20 ? (max * pw) / room : 0), 5);
    const g = drawAxes(ctx, this, { x0: 0, x1, y0: 0, y1: 1, xKind: 'number', yTicks: [], xUnit: 's', ml });
    const { X, mt } = g;
    this.g = g;
    this.hits = [];
    let y = mt + 2;
    let prevRound = null;
    this.rows.forEach((r, i) => {
      if (prevRound != null && r.round !== prevRound) y += this.gapR;
      prevRound = r.round;
      const visible = r.sync && r.t <= this.t;
      // label: site dot + text
      ctx.fillStyle = th.get(siteVar(r.site.tag));
      ctx.beginPath(); ctx.arc(10, y + this.rowH / 2, 4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = visible ? th.text : th.muted;
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(labels[i], 19, y + this.rowH / 2);
      if (!visible) {
        ctx.strokeStyle = th.grid; ctx.lineWidth = 1; ctx.setLineDash([2, 3]);
        ctx.beginPath(); ctx.moveTo(ml, Math.round(y + this.rowH / 2) + 0.5); ctx.lineTo(ml + 40, Math.round(y + this.rowH / 2) + 0.5); ctx.stroke();
        ctx.setLineDash([]);
      } else {
        let x = X(0);
        keys.forEach((k, ki) => {
          const w = X(r.sync[k]) - X(0);
          const last = ki === keys.length - 1;
          const segW = Math.max(0, w - (last ? 0 : 2));
          ctx.fillStyle = th.get(PHASES.find((p) => p.key === k).color);
          if (segW > 0) barH(ctx, x, y, segW, this.rowH, last ? 4 : 0);
          this.hits.push({ x0: x, x1: x + Math.max(w, 3), y0: y - 2, y1: y + this.rowH + 2, row: r, key: k });
          x += w;
        });
        ctx.fillStyle = th.soft; ctx.textAlign = 'left';
        ctx.fillText(endLabel(r.sync), x + 6, y + this.rowH / 2);
      }
      y += this.rowH + this.rowGap;
    });
  }
  drawOver() {
    const ctx = this.octx;
    if (!this.theme || !this.g) return;
    ctx.clearRect(0, 0, this.w, this.h);
    if (!this.hover || this.hover.focus) { this.hideTip(); return; }
    const hit = this.hits.find((b) => this.hover.x >= b.x0 && this.hover.x <= b.x1 && this.hover.y >= b.y0 && this.hover.y <= b.y1);
    if (!hit) { this.hideTip(); return; }
    ctx.strokeStyle = this.theme.text; ctx.lineWidth = 1.5;
    ctx.strokeRect(hit.x0 + 0.5, hit.y0 + 2.5, Math.max(2, hit.x1 - hit.x0 - 1), hit.y1 - hit.y0 - 5);
    const p = PHASES.find((q) => q.key === hit.key);
    const sy = hit.row.sync;
    const rows = PHASES.map((q) => ({ color: this.theme.get(q.color), label: q.label, value: `${fmtNum(sy[q.key], 2)} s` }));
    this.showTip(this.hover.x, this.hover.y, `Round ${hit.row.round} · ${siteName(hit.row.site.tag)} · ${p.label}: ${p.what}`, rows);
  }
}

export function phasesPanel(model, { mini = false, rowH } = {}) {
  let bars;
  const toggles = mini ? null : segmented('Bars show', [['all', 'all phases'], ['comm', 'communication only']], 'all', (m) => bars.setMode(m));
  const legend = h('div.gp-legend', { role: 'list' }, PHASES.map((p) => h('span.gp-lg', { role: 'listitem', title: p.what },
    h('i.gp-lg-sw', { style: { '--c': `var(${p.color})` } }), p.label)));
  const f = panelFrame({
    title: 'Time breakdown per round',
    sub: mini ? 'Per site and round, seconds' : 'Compute, upload, server wait and download per site and round, seconds',
    toggles, legend, wide: !mini,
  });
  bars = new PhaseBars(f.body, model, { mini, rowH: rowH || (mini ? 12 : 16) });
  const out = { el: f.el, charts: [bars], update: (t) => bars.render(t) };
  if (!mini && model.syncs.length) {
    const det = h('details.gp-details', null, h('summary', { text: 'Show the sync reports as a table' }));
    const tbl = new RevealTable(det, {
      columns: [{ label: 'Round' }, { label: 'Site' }, { label: 'compute s', num: true }, { label: 'upload s', num: true }, { label: 'server wait s', num: true }, { label: 'download s', num: true }, { label: 'RTT s', num: true }, { label: 'sent MiB', num: true }, { label: 'received MiB', num: true }],
      rows: model.syncs.map((s) => ({ t: s.t, cells: [String(s.round ?? '?'), siteCell(model.sites[s.site].tag), fmtNum(s.compute, 2), fmtNum(s.up, 2), fmtNum(s.wait, 2), fmtNum(s.down, 2), Number.isFinite(s.rtt) ? fmtNum(s.rtt / 1000, 2) : '–', fmtNum(s.sentMiB, 1), fmtNum(s.recvMiB, 1)] })),
      empty: 'No sync report yet at the cursor.',
    });
    f.el.append(det);
    out.update = (t) => { bars.render(t); tbl.update(t); };
  }
  return out;
}
