// Small shared helpers of the run theater: site names and colours, formatting, DOM.

export const SITE_NAMES = {
  osu: 'OSU', utaustin: 'UT Austin', wisc: 'UW–Madison', uw: 'UW–Madison', iit: 'IIT Madras',
};
const KNOWN_SITES = new Set(['osu', 'utaustin', 'wisc', 'iit']);

export function siteName(tag) { return SITE_NAMES[tag] || tag || '?'; }
/** CSS custom property that carries the chart/card colour of a site (defined in player.css). */
export function siteVar(tag) {
  if (tag === 'uw') tag = 'wisc';
  return KNOWN_SITES.has(tag) ? `--pl-${tag}` : '--pl-other';
}
export function siteKey(tag) { return tag === 'uw' ? 'wisc' : (KNOWN_SITES.has(tag) ? tag : 'other'); }

/** Index of the first element of the sorted typed array `arr` (first n entries) that is > x. */
export function upperBound(arr, x, n = arr.length) {
  let lo = 0, hi = n;
  while (lo < hi) { const mid = (lo + hi) >>> 1; if (arr[mid] <= x) lo = mid + 1; else hi = mid; }
  return lo;
}
/** Index of the first element >= x. */
export function lowerBound(arr, x, n = arr.length) {
  let lo = 0, hi = n;
  while (lo < hi) { const mid = (lo + hi) >>> 1; if (arr[mid] < x) lo = mid + 1; else hi = mid; }
  return lo;
}

export function pad2(n) { return String(n).padStart(2, '0'); }
/** Elapsed time as m:ss (or h:mm:ss). */
export function fmtClock(ms, { mm = false } = {}) {
  if (!Number.isFinite(ms)) return '–';
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (h) return `${h}:${pad2(m)}:${pad2(sec)}`;
  return `${mm ? pad2(m) : m}:${pad2(sec)}`;
}
/** Length of a run in words: "48 s", "4 min 22 s", "2 min", "1 h 5 min" (no seconds from one hour up). */
export function fmtDuration(ms) {
  if (!Number.isFinite(ms)) return '–';
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (h) return m ? `${h} h ${m} min` : `${h} h`;
  if (m) return sec ? `${m} min ${sec} s` : `${m} min`;
  return `${sec} s`;
}
export function fmtUTC(epochMs, withDate = false) {
  if (!Number.isFinite(epochMs)) return '';
  const d = new Date(epochMs);
  const t = `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`;
  if (!withDate) return `${t} UTC`;
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${t} UTC`;
}
export function fmtDate(epochMs) {
  const d = new Date(epochMs);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}
const nf = new Intl.NumberFormat('en-US');
export function fmtInt(v) { return Number.isFinite(v) ? nf.format(Math.round(v)) : '–'; }
export function fmtNum(v, digits = 2) {
  if (!Number.isFinite(v)) return '–';
  return v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
export const MIB = 1024 * 1024;
export function fmtMiB(mib) {
  if (!Number.isFinite(mib)) return '–';
  if (mib >= 100) return `${fmtInt(mib)} MiB`;
  if (mib >= 1) return `${fmtNum(mib, 1)} MiB`;
  return `${fmtNum(mib, 2)} MiB`;
}
export function fmtSec(s, digits = 1) { return Number.isFinite(s) ? `${fmtNum(s, digits)} s` : '–'; }

/** Nice tick step (1, 2, 5 x 10^k) for a span and a target tick count. */
export function niceStep(span, target = 5) {
  if (!(span > 0)) return 1;
  const raw = span / Math.max(1, target);
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
}
export function niceTicks(a, b, target = 5) {
  const step = niceStep(b - a, target);
  const out = [];
  for (let v = Math.ceil(a / step - 1e-9) * step; v <= b + step * 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}
/** Extend [lo, hi] outward to nice tick boundaries. */
export function niceDomain(lo, hi, target = 5, { zero = false } = {}) {
  if (zero) lo = Math.min(0, lo);
  if (!(hi > lo)) { hi = lo + 1; }
  const step = niceStep(hi - lo, target);
  return [Math.floor(lo / step) * step, Math.ceil(hi / step) * step];
}
const TIME_STEPS_S = [1, 2, 5, 10, 15, 20, 30, 60, 120, 300, 600, 900, 1200, 1800, 3600, 7200, 14400];
export function timeTicks(msA, msB, target = 5) {
  const span = (msB - msA) / 1000;
  let step = TIME_STEPS_S[TIME_STEPS_S.length - 1];
  for (const s of TIME_STEPS_S) { if (span / s <= target) { step = s; break; } }
  const out = [];
  for (let v = Math.ceil(msA / 1000 / step) * step; v * 1000 <= msB + 1; v += step) out.push(v * 1000);
  return out;
}
export function compact(v) {
  const a = Math.abs(v);
  if (a >= 1e6) return `${+(v / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M`;
  if (a >= 1e4) return `${+(v / 1e3).toFixed(a >= 1e5 ? 0 : 1)}k`;
  if (a >= 1000) return nf.format(v);
  return String(+v.toFixed(Math.abs(v) < 1 && v !== 0 ? 2 : (Math.abs(v) < 10 ? 1 : 0)));
}

/** Tiny DOM builder: h('div.cls#id', {attr}, children...) */
export function h(tag, attrs, ...kids) {
  const m = /^([a-z0-9]+)((?:[.#][\w-]+)*)$/i.exec(tag);
  const el = document.createElement(m ? m[1] : tag);
  if (m && m[2]) {
    for (const part of m[2].match(/[.#][\w-]+/g)) {
      if (part[0] === '.') el.classList.add(part.slice(1)); else el.id = part.slice(1);
    }
  }
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'text') el.textContent = v;
      else if (k === 'style' && typeof v === 'object') {
        for (const [sk, sv] of Object.entries(v)) { if (sk.startsWith('--')) el.style.setProperty(sk, sv); else el.style[sk] = sv; }
      }
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
const SVGNS = 'http://www.w3.org/2000/svg';
export function s(tag, attrs, ...kids) {
  const el = document.createElementNS(SVGNS, tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) { if (v != null) el.setAttribute(k, v); }
  for (const kid of kids.flat()) { if (kid != null) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid))); }
  return el;
}
/** Set textContent only when it changed (avoids layout work in the frame loop). */
export function setText(el, str) { if (el.__t !== str) { el.__t = str; el.textContent = str; } }

let uid = 0;
export function nextId(prefix = 'gp') { uid += 1; return `${prefix}${uid}`; }

export function prefersReducedMotion() {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}
