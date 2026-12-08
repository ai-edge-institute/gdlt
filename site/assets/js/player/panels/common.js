// Shared pieces of the panels: the card frame, legends, segmented toggles, progressively revealed rows.
import { h, siteName, siteVar, nextId, upperBound } from '../util.js';

export function panelFrame({ title, sub, cls = '', wide = false, toggles = null, legend = null, note = null }) {
  const id = nextId('gp-ph');
  const el = h(`section.gp-panel${cls ? '.' + cls : ''}${wide ? '.gp-wide' : ''}`, { 'aria-labelledby': id });
  const head = h('header.gp-panel-h', null,
    h('div.gp-panel-t', null, h('h3', { id, text: title }), sub ? h('p.gp-panel-sub', { text: sub }) : null),
    toggles);
  el.append(head);
  if (legend) el.append(legend);
  const body = h('div.gp-panel-b');
  el.append(body);
  if (note) el.append(h('p.gp-panel-note', { text: note }));
  return { el, body, head };
}

/** Legend with one line key per site, plus optional style keys [{label, dash, swatch}] */
export function siteLegend(model, styles = [], { swatch = false } = {}) {
  const lg = h('div.gp-legend', { role: 'list' });
  for (const s of model.sites) {
    lg.append(h('span.gp-lg', { role: 'listitem' },
      h(swatch ? 'i.gp-lg-sw' : 'i.gp-lg-line', { style: { '--c': `var(${siteVar(s.tag)})` } }), siteName(s.tag)));
  }
  for (const st of styles) {
    const key = st.swatch
      ? h('i.gp-lg-sw', { style: { '--c': `var(${st.swatch})` } })
      : h('i.gp-lg-line.gp-lg-neutral', { 'data-dash': st.dash ? '1' : null, 'data-ring': st.ring ? '1' : null });
    lg.append(h('span.gp-lg.gp-lg-style', { role: 'listitem' }, key, st.label));
  }
  return lg;
}

/** Segmented control (radio-like buttons). */
export function segmented(label, options, value, onChange) {
  const g = h('div.gp-seg', { role: 'group', 'aria-label': label });
  const btns = options.map(([val, text]) => {
    const b = h('button', { type: 'button', 'aria-pressed': String(val === value), text });
    b.addEventListener('click', () => {
      btns.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      onChange(val);
    });
    return b;
  });
  g.append(...btns);
  return g;
}

/** Table whose rows appear when the cursor passes each row's time. */
export class RevealTable {
  constructor(host, { caption, columns, rows, empty = 'No rows yet.' }) {
    this.rows = rows.slice().sort((a, b) => a.t - b.t);
    this.times = Float64Array.from(this.rows.map((r) => r.t));
    const table = h('table.gp-table');
    if (caption) table.append(h('caption', { text: caption }));
    table.append(h('thead', null, h('tr', null, columns.map((c) => h('th', { scope: 'col', class: c.num ? 'num' : null, text: c.label })))));
    this.tbody = h('tbody');
    this.trs = this.rows.map((r) => {
      const tr = h('tr', { hidden: true }, r.cells.map((cell, i) => {
        const td = h(i === 0 ? 'th' : 'td', { scope: i === 0 ? 'row' : null, class: columns[i].num ? 'num' : null });
        if (cell instanceof Node) td.append(cell); else td.textContent = cell;
        return td;
      }));
      this.tbody.append(tr);
      return tr;
    });
    this.emptyRow = h('tr.gp-empty', null, h('td', { colspan: String(columns.length), text: empty }));
    this.tbody.append(this.emptyRow);
    table.append(this.tbody);
    this.el = h('div.gp-table-wrap', null, table);
    host.append(this.el);
    this.shown = -1;
  }
  update(t) {
    const n = upperBound(this.times, t);
    if (n === this.shown) return;
    this.trs.forEach((tr, i) => { tr.hidden = i >= n; });
    this.emptyRow.hidden = n > 0;
    this.shown = n;
  }
}

export function siteCell(tag) {
  return h('span.gp-sitecell', null, h('i', { style: { '--c': `var(${siteVar(tag)})` } }), siteName(tag));
}
