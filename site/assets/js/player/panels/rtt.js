// Panel 3: round-trip time per site per round (rtt_latest_ms as lollipops at the sync report) with the
// running mean rtt_avg_ms as a thin line. Shown in seconds.
import { CanvasPanel, drawAxes, dot } from '../chart.js';
import { siteName, siteVar, niceDomain, fmtNum, fmtClock, upperBound } from '../util.js';
import { panelFrame, siteLegend } from './common.js';

class Lollipops extends CanvasPanel {
  constructor(host, model, height) {
    super(host, { height, label: 'Round-trip time per site per round' });
    this.model = model;
    this.items = model.syncs.filter((s) => Number.isFinite(s.rtt)).slice().sort((a, b) => a.t - b.t);
    this.times = Float64Array.from(this.items.map((s) => s.t));
    let hi = 1;
    for (const s of this.items) hi = Math.max(hi, s.rtt / 1000, Number.isFinite(s.rttAvg) ? s.rttAvg / 1000 : 0);
    this.yDomain = niceDomain(0, hi, 4, { zero: true });
    this.shown = -1;
  }
  drawBase(full) {
    const n = upperBound(this.times, this.t);
    if (!full && n === this.shown) return;
    this.shown = n;
    const ctx = this.bctx, th = this.theme, m = this.model;
    ctx.clearRect(0, 0, this.w, this.h);
    const g = drawAxes(ctx, this, { x0: 0, x1: m.duration, y0: this.yDomain[0], y1: this.yDomain[1], xKind: 'time', yUnit: 'RTT (s)', xUnit: 'm:ss' });
    this.g = g;
    const { X, Y } = g;
    const nS = m.sites.length;
    const dodge = (i) => (i - (nS - 1) / 2) * 7;
    // running means
    for (const site of m.sites) {
      const pts = this.items.slice(0, n).filter((s) => s.site === site.i && Number.isFinite(s.rttAvg));
      if (pts.length < 1) continue;
      ctx.strokeStyle = th.get(siteVar(site.tag)); ctx.lineWidth = 1; ctx.setLineDash([]);
      ctx.beginPath();
      pts.forEach((s, j) => { const x = X(s.t) + dodge(site.i), y = Y(s.rttAvg / 1000); if (j) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
      ctx.stroke();
    }
    this.hits = [];
    for (let j = 0; j < n; j++) {
      const s = this.items[j];
      const col = th.get(siteVar(m.sites[s.site].tag));
      const x = X(s.t) + dodge(s.site), y = Y(s.rtt / 1000);
      ctx.strokeStyle = col; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x, Y(0)); ctx.lineTo(x, y + 4); ctx.stroke();
      dot(ctx, x, y, 4, col, th.panel);
      this.hits.push({ x, y, s });
    }
  }
  drawOver() {
    const ctx = this.octx, th = this.theme;
    if (!th || !this.g) return;
    const { X, mt, ph } = this.g;
    const cx = Math.round(X(this.t)) + 0.5;
    const key = this.hover ? null : `${cx}|${this.shown}`;
    if (key && key === this._overKey) return;
    this._overKey = key;
    ctx.clearRect(0, 0, this.w, this.h);
    ctx.strokeStyle = th.cursor; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(cx, mt); ctx.lineTo(cx, mt + ph); ctx.stroke();
    if (!this.hover || this.hover.focus || !this.hits) { this.hideTip(); return; }
    let best = null, bd = 18;
    for (const hp of this.hits) { const d = Math.hypot(hp.x - this.hover.x, Math.min(Math.abs(hp.y - this.hover.y), 30) * 0.3); if (d < bd) { bd = d; best = hp; } }
    if (!best) { this.hideTip(); return; }
    const s = best.s, site = this.model.sites[s.site];
    const col = th.get(siteVar(site.tag));
    ctx.beginPath(); ctx.arc(best.x, best.y, 7, 0, Math.PI * 2); ctx.strokeStyle = th.text; ctx.lineWidth = 1.5; ctx.stroke();
    const rows = [{ color: col, label: 'rtt_latest', value: `${fmtNum(s.rtt / 1000, 2)} s` }];
    if (Number.isFinite(s.rttAvg)) rows.push({ color: col, label: 'rtt_avg (running mean)', value: `${fmtNum(s.rttAvg / 1000, 2)} s` });
    this.showTip(best.x, best.y, `${siteName(site.tag)} · round ${s.round ?? '?'} · ${fmtClock(s.t)}`, rows);
  }
}

export function rttPanel(model, { height = 180 } = {}) {
  const f = panelFrame({
    title: 'Round-trip time',
    sub: 'Round trip per sync, seconds; thin line is running average',
    legend: siteLegend(model),
  });
  const c = new Lollipops(f.body, model, height);
  return { el: f.el, charts: [c], update: (t) => c.render(t) };
}
