// Panel 7: stat tiles. Elapsed, rounds, local training steps (max step_curr over the clients), latest loss per
// site, MiB uploaded by the clients in total.
import { h, fmtClock, fmtNum, fmtInt, siteName, siteVar, setText } from '../util.js';
import { valueAt, countRounds } from '../data.js';

export function tilesPanel(model) {
  const tile = (label, extra) => {
    const v = h('span.gp-tile-v');
    const sub = h('span.gp-tile-s');
    const el = h('div.gp-tile', null, h('span.gp-tile-l', { text: label }), v, sub, extra || null);
    return { el, v, sub };
  };
  const tElapsed = tile('Elapsed');
  const tRounds = tile('Rounds completed');
  const tSteps = tile('Local training steps');
  const lossRows = model.sites.map((s) => {
    const val = h('strong');
    const row = h('li', null, h('i', { style: { '--c': `var(${siteVar(s.tag)})` } }), h('span', { text: siteName(s.tag) }), val);
    return { s, val, row };
  });
  const tLoss = { el: h('div.gp-tile.gp-tile-list', null, h('span.gp-tile-l', { text: 'Latest training loss (nats)' }), h('ul', null, lossRows.map((r) => r.row))) };
  const tSent = tile('Uploaded by clients');
  const el = h('div.gp-tiles', { role: 'group', 'aria-label': 'Run totals at the cursor' }, tElapsed.el, tRounds.el, tSteps.el, tSent.el, tLoss.el);
  const totalRounds = model.rounds.filter((r) => !r.inferred).length;
  function update(t) {
    setText(tElapsed.v, fmtClock(t));
    setText(tElapsed.sub, `of ${fmtClock(model.duration)}`);
    setText(tRounds.v, String(countRounds(model, t)));
    setText(tRounds.sub, `of ${totalRounds}`);
    let step = 0, sent = 0, anySent = false;
    for (const s of model.sites) {
      const st = valueAt(s.s.step_curr, t); if (st > step) step = st;
      const se = valueAt(s.s.data_sent_tot, t); if (Number.isFinite(se)) { sent += se; anySent = true; }
    }
    setText(tSteps.v, fmtInt(step));
    setText(tSteps.sub, `of ${fmtInt(model.maxStep)} · furthest client`);
    for (const r of lossRows) { const v = valueAt(r.s.s.loss_train, t); setText(r.val, Number.isFinite(v) ? fmtNum(v, 2) : '–'); }
    setText(tSent.v, anySent ? `${fmtInt(sent)} MiB` : '–');
    setText(tSent.sub, anySent ? 'cumulative, all clients' : 'no sync report yet');
  }
  return { el, charts: [], update };
}
