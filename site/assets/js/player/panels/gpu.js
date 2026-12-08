// Panel 5: GPU utilization (1 s poll, %) per site, and CUDA memory mem_curr / mem_peak (MB) per site.
import { LineChart } from '../chart.js';
import { siteName, siteVar, niceDomain, fmtNum, fmtInt, compact } from '../util.js';
import { panelFrame, siteLegend } from './common.js';

export function gpuPanel(model, { height = 170 } = {}) {
  const f = panelFrame({
    title: 'GPU utilization',
    sub: 'GPU utilization per site, %',
    legend: siteLegend(model),
  });
  const series = [];
  for (const s of model.sites) {
    for (const g of s.gpu) {
      series.push({ label: `${siteName(s.tag)}${s.gpu.length > 1 ? ` GPU ${g.gpu}` : ''}`, color: siteVar(s.tag), t: g.t, x: g.t, y: g.v, n: g.n, kind: 'line', width: 1.25, gapMs: 3000, fmt: (v) => `${fmtInt(v)} %` });
    }
  }
  const chart = new LineChart(f.body, {
    height, label: 'GPU utilization per site', xKind: 'time', xDomain: [0, model.duration], yDomain: [0, 100],
    yTicks: [0, 25, 50, 75, 100], yUnit: '%', xUnit: 'm:ss', endDots: false, series,
  });
  return { el: f.el, charts: [chart], update: (t) => chart.render(t) };
}

export function memPanel(model, { height = 170 } = {}) {
  const f = panelFrame({
    title: 'GPU memory usage',
    sub: 'GPU memory, current (solid) and peak (dashed), MB',
    legend: siteLegend(model, [{ label: 'current' }, { label: 'peak', dash: true }]),
  });
  const series = [];
  let hi = 1;
  for (const s of model.sites) {
    for (const [type, dash, word] of [['mem_curr', false, 'current'], ['mem_peak', true, 'peak']]) {
      const ser = s.s[type];
      if (!ser || !ser.n) continue;
      for (let i = 0; i < ser.n; i++) hi = Math.max(hi, ser.v[i]);
      series.push({ label: `${siteName(s.tag)} ${word}`, color: siteVar(s.tag), t: ser.t, x: ser.t, y: ser.v, n: ser.n, kind: 'line', dash, width: 1.5, fmt: (v) => `${fmtInt(v)} MB` });
    }
  }
  const chart = new LineChart(f.body, {
    height, label: 'CUDA memory per site', xKind: 'time', xDomain: [0, model.duration], yDomain: niceDomain(0, hi, 4, { zero: true }),
    yUnit: 'MB', xUnit: 'm:ss', yFmt: compact, series,
  });
  return { el: f.el, charts: [chart], update: (t) => chart.render(t) };
}
