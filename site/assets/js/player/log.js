// Event-log card of the full layout: "Key moments" (model.moments, a short guided list that seeks on click and
// marks the moment at or before the cursor), then "All events": generated captions, newest at the bottom, each a
// button that seeks to its time. Entries appear when the cursor passes them; the list scrolls to the newest entry
// while playing.
import { h, fmtClock, siteVar, upperBound } from './util.js';

export class EventLog {
  constructor(host, model, { onSeek, maxHeight } = {}) {
    this.model = model;
    this.el = h('div.gp-log');
    const moments = model.moments || [];
    if (moments.length) {
      this.momentTimes = Float64Array.from(moments.map((m) => m.t));
      this.momentBtns = moments.map((m) => {
        const btn = h('button', { type: 'button', title: `Seek to ${fmtClock(m.t, { mm: true })}` },
          h('time', { text: fmtClock(m.t, { mm: true }) }), h('span', { text: m.label }));
        btn.addEventListener('click', () => onSeek && onSeek(m.t, m));
        return btn;
      });
      this.el.append(
        h('div.gp-log-h', null, h('h3', { text: 'Key moments' })),
        h('ol.gp-moments', { 'aria-label': 'Key moments of the run' }, this.momentBtns.map((b) => h('li', null, b))));
    }
    const head = h(`div.gp-log-h${moments.length ? '.gp-log-sub' : ''}`, null,
      h(moments.length ? 'h4' : 'h3', { text: moments.length ? 'All events' : 'Event log' }), h('span.gp-log-count', { text: '' }));
    this.count = head.lastChild;
    this.list = h('ol.gp-log-list', { 'aria-live': 'polite', 'aria-relevant': 'additions', 'aria-label': 'Run events up to the cursor' });
    if (maxHeight) this.list.style.maxHeight = maxHeight;
    this.items = model.events.map((e, i) => {
      const dot = h('i.gp-log-dot', { 'data-kind': e.kind, style: e.site != null ? { '--c': `var(${siteVar(model.sites[e.site].tag)})` } : null });
      const btn = h('button', { type: 'button', 'data-i': String(i), title: `Seek to ${fmtClock(e.t, { mm: true })}` },
        h('time', { text: fmtClock(e.t, { mm: true }) }), dot, h('span', { text: e.text }));
      btn.addEventListener('click', () => onSeek && onSeek(e.t, e));
      const li = h('li', { hidden: true, 'data-kind': e.kind }, btn);
      if (e.inferred) li.classList.add('is-inferred');
      this.list.append(li);
      return li;
    });
    this.empty = h('li.gp-log-empty', { text: 'Events appear here as the replay reaches them.' });
    this.list.append(this.empty);
    this.el.append(head, this.list);
    host.append(this.el);
    this.shown = -1;
    this.current = -1;
    this.moment = -2;
  }
  /** Keep the newest entry in view. Called first thing in a frame, while layout is still clean. */
  flushScroll() {
    if (!this.pendingScroll) return;
    this.pendingScroll = false;
    const li = this.items[this.current];
    if (!li) return;
    const top = li.offsetTop, bottom = top + li.offsetHeight;
    const L = this.list;
    if (bottom > L.scrollTop + L.clientHeight || top < L.scrollTop) L.scrollTop = Math.max(0, bottom - L.clientHeight + 4);
  }
  update(t, { playing = false } = {}) {
    if (this.momentBtns) {
      // the moment at or before the cursor (0.5 ms tolerance, as the event index of the stage)
      const m = upperBound(this.momentTimes, t + 0.5) - 1;
      if (m !== this.moment) {
        if (this.moment >= 0) this.momentBtns[this.moment].removeAttribute('aria-current');
        if (m >= 0) this.momentBtns[m].setAttribute('aria-current', 'true');
        this.moment = m;
      }
    }
    const n = upperBound(this.model.eventTimes, t);
    if (n !== this.shown) {
      const prev = Math.max(0, this.shown);
      if (n > this.shown) for (let i = prev; i < n; i++) this.items[i].hidden = false;
      else for (let i = n; i < this.items.length; i++) this.items[i].hidden = true;
      this.empty.hidden = n > 0;
      this.shown = n;
      this.count.textContent = `${n} of ${this.items.length}`;
      if (this.current >= 0 && this.items[this.current]) this.items[this.current].classList.remove('is-current');
      this.current = n - 1;
      if (this.current >= 0) {
        this.items[this.current].classList.add('is-current');
        this.pendingScroll = true; // read layout at the start of the next frame, not right after these writes
        if (!this._raf) this._raf = requestAnimationFrame(() => { this._raf = 0; this.flushScroll(); });
      }
    }
  }
  destroy() { if (this._raf) cancelAnimationFrame(this._raf); this.el.remove(); }
}
