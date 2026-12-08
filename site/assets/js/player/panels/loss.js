// Panel 1: training loss vs time or vs step_curr, eval loss as rings; QA runs add an eval F1 / EM panel.
import { LineChart } from '../chart.js';
import { exactAt } from '../data.js';
import { niceDomain, siteName, siteVar, fmtNum } from '../util.js';
import { panelFrame, siteLegend, segmented } from './common.js';

export function lossPanel(model, { height = 220, mini = false } = {}) {
  let mode = 'time';
  const toggles = mini ? null : segmented('x axis', [['time', 'vs time'], ['step', 'vs step']], mode, (m) => { mode = m; apply(); });
  const f = panelFrame({
    title: 'Training loss',
    sub: mini ? 'Training loss per site' : 'Training loss per site; rings mark evaluations',
    toggles, wide: !mini,
    legend: siteLegend(model, mini ? [] : [{ label: 'eval loss', ring: true }]),
  });
  const per = model.sites.map((s) => {
    const L = s.s.loss_train, E = s.s.loss_eval, S = s.s.step_curr;
    const lstep = L ? Float64Array.from(L.t, (t) => exactAt(S, t)) : new Float64Array();
    const estep = E ? Float64Array.from(E.t, (t) => exactAt(S, t)) : new Float64Array();
    return { s, L, E, lstep, estep };
  });
  let lo = Infinity, hi = -Infinity;
  for (const p of per) {
    for (const ser of [p.L, p.E]) if (ser) for (let i = 0; i < ser.n; i++) { lo = Math.min(lo, ser.v[i]); hi = Math.max(hi, ser.v[i]); }
  }
  if (!Number.isFinite(lo)) { lo = 0; hi = 1; }
  const yDomain = niceDomain(lo, hi, 4);
  const fmt = (v) => fmtNum(v, 2);
  const build = () => {
    const series = [];
    for (const p of per) {
      const color = siteVar(p.s.tag), name = siteName(p.s.tag);
      if (p.L) series.push({ label: `${name} train`, color, t: p.L.t, x: mode === 'time' ? p.L.t : p.lstep, y: p.L.v, n: p.L.n, kind: 'line', width: 1.5, gapMs: 8000, fmt });
    }
    for (const p of per) {
      const color = siteVar(p.s.tag), name = siteName(p.s.tag);
      if (p.E) series.push({ label: `${name} eval`, color, t: p.E.t, x: mode === 'time' ? p.E.t : p.estep, y: p.E.v, n: p.E.n, kind: 'points', fmt });
    }
    return series;
  };
  const chart = new LineChart(f.body, {
    height, label: 'Training loss per site over time', xKind: 'time', xDomain: [0, model.duration], yDomain,
    yUnit: 'nats', xUnit: 'm:ss', yFmt: (v) => fmtNum(v, v % 1 ? 1 : 0), yFmtTip: fmt, series: build(),
  });
  function apply() {
    chart.setSeries(build(), mode === 'time'
      ? { xKind: 'time', xDomain: [0, model.duration], xUnit: 'm:ss', xName: 'time' }
      : { xKind: 'number', xDomain: [0, Math.max(1, model.maxStep)], xUnit: 'step', xName: 'step' });
  }
  return { el: f.el, charts: [chart], update: (t) => chart.render(t) };
}

export function qaPanel(model, { height = 180 } = {}) {
  const f = panelFrame({
    title: 'Question answering (eval)',
    sub: 'F1 (solid) and exact match (dashed), %',
    legend: siteLegend(model, [{ label: 'F1' }, { label: 'EM', dash: true }]),
  });
  const series = [];
  let hi = 1;
  for (const s of model.sites) {
    for (const [type, dash] of [['eval_f1', false], ['eval_em', true]]) {
      const ser = s.s[type];
      if (!ser) continue;
      for (let i = 0; i < ser.n; i++) hi = Math.max(hi, ser.v[i]);
      series.push({ label: `${siteName(s.tag)} ${type === 'eval_f1' ? 'F1' : 'EM'}`, color: siteVar(s.tag), t: ser.t, x: ser.t, y: ser.v, n: ser.n, kind: 'line', dash, marker: true, fmt: (v) => `${fmtNum(v, 1)} %` });
    }
  }
  const chart = new LineChart(f.body, {
    height, label: 'Eval F1 and exact match per site', xKind: 'time', xDomain: [0, model.duration], yDomain: niceDomain(0, hi, 4, { zero: true }),
    yUnit: '%', xUnit: 'm:ss', series,
  });
  return { el: f.el, charts: [chart], update: (t) => chart.render(t) };
}
