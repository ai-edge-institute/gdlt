// Panel 4: data transferred. Cumulative data_sent_tot (solid) / data_received_tot (dashed) per site in
// MiB (the exporter's unit), plus the PS bytes_in / bytes_out per round.
import { LineChart } from '../chart.js';
import { siteName, siteVar, niceDomain, fmtNum, fmtInt, MIB, compact } from '../util.js';
import { panelFrame, siteLegend, RevealTable } from './common.js';

const mib = (b) => { const m = b / MIB; return !Number.isFinite(m) ? '–' : m >= 10 ? fmtInt(m) : fmtNum(m, 2); };

export function bytesPanel(model, { height = 190 } = {}) {
  const f = panelFrame({
    title: 'Data transferred',
    sub: 'Cumulative per site, MiB: sent (solid), received (dashed)',
    legend: siteLegend(model, [{ label: 'sent' }, { label: 'received', dash: true }]),
  });
  const series = [];
  let hi = 1;
  for (const s of model.sites) {
    for (const [type, dash, word] of [['data_sent_tot', false, 'sent'], ['data_received_tot', true, 'received']]) {
      const ser = s.s[type];
      if (!ser || !ser.n) continue;
      for (let i = 0; i < ser.n; i++) hi = Math.max(hi, ser.v[i]);
      // start the step line at 0 MiB at the client's first point so the first report reads as a jump
      const t = new Float64Array(ser.n + 1), y = new Float64Array(ser.n + 1);
      t[0] = Math.min(s.first, ser.t[0]); y[0] = 0;
      t.set(ser.t, 1); y.set(ser.v, 1);
      series.push({ label: `${siteName(s.tag)} ${word}`, color: siteVar(s.tag), t, x: t, y, n: ser.n + 1, kind: 'step', dash, fmt: (v) => `${fmtNum(v, 1)} MiB` });
    }
  }
  const chart = new LineChart(f.body, {
    height, label: 'Cumulative MiB sent and received per client', xKind: 'time', xDomain: [0, model.duration],
    yDomain: niceDomain(0, hi, 4, { zero: true }), yUnit: 'MiB', xUnit: 'm:ss', yFmt: compact, series,
  });
  const out = { el: f.el, charts: [chart], update: (t) => chart.render(t) };
  const ps = model.rounds.filter((r) => !r.inferred);
  if (ps.length) {
    const tbl = new RevealTable(f.el, {
      caption: 'Parameter server, per round',
      columns: [{ label: 'Round' }, { label: 'in MiB', num: true }, { label: 'out MiB', num: true }],
      rows: ps.map((r) => ({ t: r.t, cells: [String(r.r), mib(r.bytesIn), mib(r.bytesOut)] })),
      empty: 'No PS round completed yet.',
    });
    out.update = (t) => { chart.render(t); tbl.update(t); };
  }
  return out;
}
