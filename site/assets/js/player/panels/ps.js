// Panel 6: the parameter server. Aggregated workers k of n per round (columns; stale updates stacked when
// the PS reports them), a per-round table (allreduce_ms, comp_ratio, stale_updates) and, when present,
// the clients' compression types and the hybrid-LoRA types of each sync report.
import { CanvasPanel, drawAxes, barV } from '../chart.js';
import { h, fmtNum, fmtInt, fmtClock, upperBound } from '../util.js';
import { panelFrame, RevealTable, siteCell } from './common.js';

class RoundColumns extends CanvasPanel {
  constructor(host, model, height) {
    super(host, { height, label: 'Aggregated workers per PS round' });
    this.model = model;
    this.rounds = model.rounds.filter((r) => !r.inferred);
    this.times = Float64Array.from(this.rounds.map((r) => r.t));
    this.shown = -1;
  }
  drawBase(full) {
    const n = upperBound(this.times, this.t);
    if (!full && n === this.shown) return;
    this.shown = n;
    const ctx = this.bctx, th = this.theme, m = this.model;
    ctx.clearRect(0, 0, this.w, this.h);
    const N = Math.max(1, m.sites.length, ...this.rounds.map((r) => (r.k || 0) + (r.stale || 0)));
    const ticks = []; for (let i = 0; i <= N; i++) ticks.push(i);
    const R = this.rounds.length;
    const g = drawAxes(ctx, this, { x0: 0.5, x1: R + 0.5, y0: 0, y1: N, xKind: 'number', yTicks: ticks, yFmt: (v) => String(v), yUnit: 'workers', xUnit: 'round', xTicks: this.rounds.map((r, i) => i + 1) });
    this.g = g;
    const { X, Y, pw } = g;
    const bw = Math.min(24, (pw / Math.max(1, R)) * 0.5);
    this.hits = [];
    this.rounds.forEach((r, i) => {
      const x = X(i + 1) - bw / 2;
      // n participants marker
      ctx.strokeStyle = th.muted; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(x - 6, Math.round(Y(r.n)) + 0.5); ctx.lineTo(x + bw + 6, Math.round(Y(r.n)) + 0.5); ctx.stroke();
      ctx.setLineDash([]);
      if (i >= n) return;
      const k = Number.isFinite(r.k) ? r.k : 0, st = r.stale || 0;
      ctx.fillStyle = th.get('--pl-ps');
      barV(ctx, x, Y(0), bw, Y(0) - Y(k) - (st ? 2 : 0), st ? 0 : 4);
      if (st) { ctx.fillStyle = th.get('--pl-stale'); barV(ctx, x, Y(k), bw, Y(k) - Y(k + st), 4); }
      ctx.fillStyle = th.soft; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; ctx.font = this.font(11, 600);
      ctx.fillText(`${k}/${r.n}`, x + bw / 2, Y(k + st) - 4);
      this.hits.push({ x0: x - 8, x1: x + bw + 8, r });
    });
  }
  drawOver() {
    if (!this.theme) return;
    this.octx.clearRect(0, 0, this.w, this.h);
    if (!this.hover || this.hover.focus || !this.hits) { this.hideTip(); return; }
    const hit = this.hits.find((b) => this.hover.x >= b.x0 && this.hover.x <= b.x1);
    if (!hit) { this.hideTip(); return; }
    const r = hit.r, th = this.theme;
    const rows = [{ color: th.get('--pl-ps'), label: 'aggregated_workers', value: String(r.k) }];
    if (r.stale != null) rows.push({ color: th.get('--pl-stale'), label: 'stale_updates', value: String(r.stale) });
    this.showTip(this.hover.x, this.hover.y, `Round ${r.r} · ${fmtClock(r.t)} · ${r.n} clients`, rows);
  }
}

export function psPanel(model, { height = 150 } = {}) {
  const f = panelFrame({
    title: 'Parameter server',
    sub: 'Workers aggregated per round; dashed tick is the client count',
  });
  const out = { el: f.el, charts: [], update: () => {} };
  const ps = model.rounds.filter((r) => !r.inferred);
  if (!ps.length) {
    f.body.append(h('p.gp-empty-note', { text: 'This run has no parameter-server points.' }));
    return out;
  }
  const cols = new RoundColumns(f.body, model, height);
  out.charts.push(cols);
  const columns = [{ label: 'Round' }, { label: 'at' }, { label: 'workers', num: true }, { label: 'all-reduce ms', num: true }];
  if (model.hasStale) columns.push({ label: 'stale', num: true });
  const hasPsComp = ps.some((r) => Number.isFinite(r.compRatio));
  if (hasPsComp) columns.push({ label: 'comp_ratio', num: true });
  const tables = [new RevealTable(f.el, {
    caption: 'Rounds',
    columns,
    rows: ps.map((r) => {
      const cells = [String(r.r), fmtClock(r.t), `${fmtInt(r.k)}/${r.n}`, fmtInt(r.allreduceMs)];
      if (model.hasStale) cells.push(r.stale == null ? '–' : String(r.stale));
      if (hasPsComp) cells.push(fmtNum(r.compRatio, 3));
      return { t: r.t, cells };
    }),
    empty: 'No round completed yet.',
  })];
  if (model.hasComp) {
    tables.push(new RevealTable(f.el, {
      caption: 'Payload compression, per client upload',
      columns: [{ label: 'Round' }, { label: 'Site' }, { label: 'comp_ratio', num: true }, { label: 'payload MB', num: true }, { label: 'quant s', num: true }, { label: 'encode s', num: true }, { label: 'overhead %', num: true }],
      rows: model.syncs.filter((s) => s.comp).map((s) => ({ t: s.t, cells: [String(s.round ?? '?'), siteCell(model.sites[s.site].tag), fmtNum(s.comp.ratio, 3), fmtNum(s.comp.payloadMB, 1), fmtNum(s.comp.quantS, 2), s.comp.encodeS < 0 ? 'n/a' : fmtNum(s.comp.encodeS, 2), fmtNum(s.comp.overheadPct, 4)] })),
      empty: 'No compressed upload reported yet.',
    }));
  }
  if (model.hasHybrid) {
    tables.push(new RevealTable(f.el, {
      caption: 'Hybrid LoRA, per sync report',
      columns: [{ label: 'Round' }, { label: 'Site' }, { label: 'idle_latest s', num: true }, { label: 'big steps (round)', num: true }, { label: 'big steps (all)', num: true }],
      rows: model.syncs.filter((s) => s.hybrid).map((s) => ({ t: s.t, cells: [String(s.round ?? '?'), siteCell(model.sites[s.site].tag), fmtNum(s.hybrid.idleMs / 1000, 2), fmtInt(s.hybrid.bigLatest), fmtInt(s.hybrid.bigAll)] })),
      empty: 'No sync report yet.',
    }));
  }
  if (model.extraPs.length) f.el.append(h('p.gp-panel-note', { text: `Other parameter-server writers in this run (not drawn): ${model.extraPs.join(', ')}.` }));
  out.update = (t) => { cols.render(t); tables.forEach((tb) => tb.update(t)); };
  return out;
}
