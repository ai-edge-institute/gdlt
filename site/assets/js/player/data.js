// Data layer of the run theater: loads a gdlt-run/1 file (tools/export_run.py), indexes every series and
// derives the events and timelines the replay draws. No DOM access at import time, so it also runs in Node.
//
// ── What is measured and what is inferred ─────────────────────────────────────────────────────────────
// Measured (written by the client / PS exporters, telemetry contract v2.1): every [t, value] point of every
// series. A client writes one *sync report* per round after the new model is loaded; it carries
// compute_time, up_time, wait_time, down_time (s), rtt_latest_ms / rtt_avg_ms, the byte counters and, when
// on, the compression or hybrid-LoRA types. The PS writes one point per type per round when every client
// has acknowledged the round's parameters (round, aggregated_workers, bytes_in, bytes_out, allreduce_ms,
// optional comp_ratio, stale_updates).
//
// Inferred here (drawn as such and labelled "inferred" on the page):
//  * Sync window. A sync report at time t with phases c, u, w, d (seconds) covers [t − (c+u+w+d), t]:
//    compute [t−(c+u+w+d), t−(u+w+d)), upload [.., t−(w+d)), wait [.., t−d), download [t−d, t].
//    The contract defines c+u+w+d as the period of the round, so the windows of one client tile its time.
//  * Round of a sync. The first PS round point at or after the window's download start (the update can
//    only flow after the PS aggregated); without PS points, the n-th report of a client is round n.
//  * PS phase timeline (the phase names of server/parameter_server.py):
//      INIT_RECEIVING  until the first client starts its training loop (start of its first window);
//      INIT_SENDING    until the last client starts its training loop;
//      RECEIVING       otherwise; with uploads in flight from the first upload start of a round, and
//                      "aggregating" from the last upload end to the first download start;
//      SENDING         from the first download start of a round to the PS round point (all acknowledged);
//      COMPLETE        at the end of the run (t = duration): the badge reads RUN COMPLETE.
//    Clients may still be loading the model for up to ~1 s after the PS point; their own windows show that.
//  * Site state timeline: offline before the client's first point; joining until its first window starts
//    (initial model exchange and data loading); then training / uploading / waiting / downloading from
//    the sync windows; training after the last sync while step reports continue; done after the last
//    point; silent wherever the client wrote no point at all (GPU polls included) for SILENT_MS.
//  * Events: site online (first point), training loop start (first window start), first step report,
//    each sync report, each PS round, each eval, silence and return, end of run. Texts name the site with
//    siteName(tag), never the raw tag.
//  * Key moments (model.moments): a short guided list built from the events (run start, training start, the
//    measured rounds, first evaluation, the first silence and return, run complete), at most 8.

import { siteName } from './util.js';

export const SCHEMA = 'gdlt-run/1';
export const SILENT_MS = 60000; // GPU polls pause for up to ~20 s during evals; a real outage is longer

const SYNC_TYPES = ['rtt_latest_ms', 'rtt_avg_ms', 'up_time', 'wait_time', 'down_time', 'data_sent_tot',
  'data_received_tot', 'bytes_up', 'bytes_down', 'step_curr', 'comp_ratio', 'comp_payload_sz',
  'comp_time_quant', 'comp_time_encode', 'comp_overhead_pct', 'skew_factor', 'idle_latest_ms',
  'idle_avg_ms', 'big_steps_latest', 'big_steps_all'];

/** Fetch a run file relative to the page. Rejects with a readable message. */
export async function loadRun(src, base) {
  const href = base || (typeof document !== 'undefined' ? document.baseURI : undefined);
  let url;
  try { url = new URL(src, href); } catch (e) { throw new Error(`Invalid run address “${src}”.`); }
  let res;
  try { res = await fetch(url); } catch (e) {
    throw new Error(`Could not fetch ${src} (${e.message || 'network error'}). Pages opened from file:// cannot fetch files; serve the folder with a static server, or load the run file with “Load a run file”.`);
  }
  if (!res.ok) throw new Error(`Could not load ${src}: HTTP ${res.status}${res.statusText ? ' ' + res.statusText : ''}.`);
  let raw;
  try { raw = await res.json(); } catch (e) { throw new Error(`${src} is not valid JSON.`); }
  return raw;
}

/** Throws a readable Error unless `raw` looks like a gdlt-run/1 export. */
export function validateRun(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('The file is not a JSON object.');
  if (raw.schema !== SCHEMA) {
    throw new Error(`Unsupported schema ${raw.schema ? `“${raw.schema}”` : '(missing)'}; the player reads “${SCHEMA}” files written by tools/export_run.py.`);
  }
  if (!raw.series || typeof raw.series !== 'object') throw new Error('The run has no "series" object.');
  if (!Number.isFinite(raw.t0)) throw new Error('The run has no numeric "t0".');
  return raw;
}

function toSeries(pts) {
  const n = pts ? pts.length : 0;
  const t = new Float64Array(n), v = new Float64Array(n);
  for (let i = 0; i < n; i++) { t[i] = pts[i][0]; v[i] = pts[i][1]; }
  return { t, v, n };
}
function ub(arr, x, n = arr.length) {
  let lo = 0, hi = n;
  while (lo < hi) { const m = (lo + hi) >>> 1; if (arr[m] <= x) lo = m + 1; else hi = m; }
  return lo;
}
/** Value of `ser` whose time equals t (±tol ms), else NaN. Points of one report share one timestamp. */
export function exactAt(ser, t, tol = 3) {
  if (!ser || !ser.n) return NaN;
  let i = ub(ser.t, t + tol) - 1;
  if (i >= 0 && Math.abs(ser.t[i] - t) <= tol) return ser.v[i];
  return NaN;
}
/** Last value at or before t, else NaN. */
export function valueAt(ser, t) {
  if (!ser || !ser.n) return NaN;
  const i = ub(ser.t, t) - 1;
  return i >= 0 ? ser.v[i] : NaN;
}
/** Number of points with time <= t (the per-series cumulative index used by progressive drawing). */
export function countAt(ser, t) { return ser ? ub(ser.t, t, ser.n) : 0; }

function writerOf(key) {
  const [role = '', site = '', rank = ''] = key.split(':');
  return { key, role, site, rank };
}
function rankNum(w) { const n = parseInt(w.rank, 10); return Number.isFinite(n) ? n : 1e9; }

function segmentFinder(segs) {
  const starts = new Float64Array(segs.map((g) => g.a));
  return (t) => {
    const i = ub(starts, t) - 1;
    return i >= 0 ? segs[i] : null;
  };
}

/** Build the indexed, derived model of a validated run. */
export function buildModel(raw) {
  validateRun(raw);
  const keys = new Set([...(raw.writers || []).map((w) => w.key), ...Object.keys(raw.series), ...Object.keys(raw.gpu_util || {})]);
  const writers = [...keys].map((k) => (raw.writers || []).find((w) => w.key === k) || writerOf(k));
  const clientsW = writers.filter((w) => w.role === 'client').sort((a, b) => rankNum(a) - rankNum(b) || a.key.localeCompare(b.key));
  const psW = writers.filter((w) => w.role === 'ps').sort((a, b) => a.key.localeCompare(b.key));
  let duration = Number(raw.duration_ms) || 0;

  const sites = clientsW.map((w, i) => {
    const s = {};
    for (const [type, pts] of Object.entries(raw.series[w.key] || {})) s[type] = toSeries(pts);
    const gpu = Object.entries((raw.gpu_util || {})[w.key] || {})
      .sort((a, b) => Number(a[0]) - Number(b[0]))
      .map(([g, pts]) => ({ gpu: g, ...toSeries(pts) }));
    // all point times of this writer (for first/last/silence)
    const times = [];
    for (const ser of Object.values(s)) for (let j = 0; j < ser.n; j++) times.push(ser.t[j]);
    for (const g of gpu) for (let j = 0; j < g.n; j++) times.push(g.t[j]);
    times.sort((a, b) => a - b);
    const uniq = [];
    for (const t of times) if (!uniq.length || uniq[uniq.length - 1] !== t) uniq.push(t);
    return {
      i, key: w.key, tag: w.site, rank: w.rank, s, gpu, times: Float64Array.from(uniq),
      first: uniq.length ? uniq[0] : NaN, last: uniq.length ? uniq[uniq.length - 1] : NaN,
      firstStep: s.loss_train && s.loss_train.n ? s.loss_train.t[0] : NaN,
      syncs: [], states: [], evals: [],
    };
  });
  for (const site of sites) if (site.last > duration) duration = site.last;

  // ── PS rounds (measured) ──
  const ps = psW.length ? { key: psW[0].key, tag: psW[0].site, s: {} } : null;
  const extraPs = psW.slice(1).map((w) => w.key);
  if (ps) for (const [type, pts] of Object.entries(raw.series[ps.key] || {})) ps.s[type] = toSeries(pts);
  const rounds = [];
  if (ps && ps.s.round) {
    const R = ps.s.round;
    for (let j = 0; j < R.n; j++) {
      const t = R.t[j];
      const k = exactAt(ps.s.aggregated_workers, t);
      const stale = exactAt(ps.s.stale_updates, t);
      rounds.push({
        r: R.v[j], t, k, stale: Number.isFinite(stale) ? stale : null,
        n: sites.length,
        bytesIn: exactAt(ps.s.bytes_in, t), bytesOut: exactAt(ps.s.bytes_out, t),
        allreduceMs: exactAt(ps.s.allreduce_ms, t), compRatio: exactAt(ps.s.comp_ratio, t),
        syncs: [], inferred: false,
      });
    }
  }

  // ── sync windows (measured phases, inferred placement) ──
  const allSyncs = [];
  for (const site of sites) {
    const C = site.s.compute_time;
    if (!C) continue;
    for (let j = 0; j < C.n; j++) {
      const t = C.t[j];
      const v = {};
      for (const type of SYNC_TYPES) v[type] = exactAt(site.s[type], t);
      const c = C.v[j];
      const u = Number.isFinite(v.up_time) ? v.up_time : 0;
      const w = Number.isFinite(v.wait_time) ? v.wait_time : 0;
      const d = Number.isFinite(v.down_time) ? v.down_time : 0;
      const sync = {
        site: site.i, idx: j, t, compute: c, up: u, wait: w, down: d,
        partial: !Number.isFinite(v.up_time) || !Number.isFinite(v.wait_time) || !Number.isFinite(v.down_time),
        start: t - 1000 * (c + u + w + d), upStart: t - 1000 * (u + w + d), waitStart: t - 1000 * (w + d),
        downStart: t - 1000 * d, end: t,
        rtt: v.rtt_latest_ms, rttAvg: v.rtt_avg_ms, sentMiB: v.data_sent_tot, recvMiB: v.data_received_tot,
        bytesUp: v.bytes_up, bytesDown: v.bytes_down, step: v.step_curr,
        comp: Number.isFinite(v.comp_ratio) ? {
          ratio: v.comp_ratio, payloadMB: v.comp_payload_sz, quantS: v.comp_time_quant,
          encodeS: v.comp_time_encode, overheadPct: v.comp_overhead_pct, skew: v.skew_factor,
        } : null,
        hybrid: Number.isFinite(v.idle_latest_ms) || Number.isFinite(v.big_steps_latest) ? {
          idleMs: v.idle_latest_ms, idleAvgMs: v.idle_avg_ms, bigLatest: v.big_steps_latest, bigAll: v.big_steps_all,
        } : null,
        round: null,
      };
      site.syncs.push(sync);
      allSyncs.push(sync);
    }
  }
  // assign syncs to rounds
  if (rounds.length) {
    const rt = Float64Array.from(rounds.map((r) => r.t));
    for (const sy of allSyncs) {
      // first round whose PS point is at or after the download start (50 ms tolerance)
      let idx = 0;
      while (idx < rt.length && rt[idx] < sy.downStart - 50) idx += 1;
      if (idx < rounds.length) { sy.round = rounds[idx].r; rounds[idx].syncs.push(sy); } else {
        sy.round = sites[sy.site].syncs.indexOf(sy) + 1; // after the last PS point: ordinal fallback
      }
    }
  } else if (allSyncs.length) {
    const maxN = Math.max(...sites.map((s) => s.syncs.length));
    for (let r = 1; r <= maxN; r++) {
      const ss = sites.map((s) => s.syncs[r - 1]).filter(Boolean);
      ss.forEach((sy) => { sy.round = r; });
      rounds.push({ r, t: Math.max(...ss.map((x) => x.end)), k: ss.length, stale: null, n: sites.length,
        bytesIn: NaN, bytesOut: NaN, allreduceMs: NaN, compRatio: NaN, syncs: ss, inferred: true });
    }
  }
  for (const r of rounds) {
    const ss = r.syncs;
    r.upStart = ss.length ? Math.min(...ss.map((x) => x.upStart)) : r.t;
    r.lastUpEnd = ss.length ? Math.max(...ss.map((x) => x.waitStart)) : r.t;
    r.firstDown = ss.length ? Math.min(...ss.map((x) => x.downStart)) : r.t;
    r.lastDownEnd = ss.length ? Math.max(...ss.map((x) => x.end)) : r.t;
  }

  // ── PS phase timeline (inferred) ──
  const firstStarts = sites.map((s) => (s.syncs.length ? s.syncs[0].start : s.firstStep)).filter(Number.isFinite);
  const trainA = firstStarts.length ? Math.min(...firstStarts) : 0;
  const trainB = firstStarts.length ? Math.max(...firstStarts) : 0;
  const psPhases = [];
  let cur = 0;
  const push = (b, phase, extra = {}) => {
    b = Math.min(Math.max(b, cur), duration);
    if (b > cur) psPhases.push({ a: cur, b, phase, ...extra });
    cur = Math.max(cur, b);
  };
  if (ps || rounds.length) {
    push(trainA, 'INIT_RECEIVING');
    push(trainB, 'INIT_SENDING');
    for (const r of rounds) {
      push(r.upStart, 'RECEIVING', { sub: 'idle', round: r });
      push(Math.min(r.lastUpEnd, r.firstDown), 'RECEIVING', { sub: 'uploads', round: r });
      push(r.firstDown, 'RECEIVING', { sub: 'aggregating', round: r });
      push(Math.max(r.t, r.firstDown), 'SENDING', { round: r });
    }
    push(duration, 'RECEIVING', { sub: 'idle', round: null });
    // the end of the run: the last segment starts at exactly `duration`, so the cursor at the end (End key, the
    // scrub bar's right end, or playing through) shows the finished server instead of an idle RECEIVING
    psPhases.push({ a: duration, b: duration + 1, phase: 'COMPLETE', round: null });
  }

  // ── site state timelines (inferred) ──
  for (const site of sites) {
    const segs = [];
    let c = 0;
    const add = (b, state, sync = null) => {
      if (!(b > c)) return;
      segs.push({ a: c, b, state, sync });
      c = b;
    };
    if (Number.isFinite(site.first)) {
      add(site.first, 'offline');
      const startTrain = site.syncs.length ? site.syncs[0].start : site.firstStep;
      if (Number.isFinite(startTrain)) add(startTrain, 'joining');
      for (const sy of site.syncs) {
        if (sy.start > c) add(sy.start, 'training');
        add(sy.upStart, 'training', sy);
        add(sy.waitStart, 'uploading', sy);
        add(sy.downStart, 'waiting', sy);
        add(sy.end, 'downloading', sy);
      }
      add(site.last, Number.isFinite(startTrain) ? 'training' : 'joining');
      add(Math.max(duration, site.last) + 1, 'done');
      // silences override whatever the windows say
      const gaps = [];
      for (let j = 1; j < site.times.length; j++) {
        if (site.times[j] - site.times[j - 1] >= SILENT_MS) gaps.push([site.times[j - 1], site.times[j]]);
      }
      site.gaps = gaps;
      for (const [ga, gb] of gaps) {
        const out = [];
        for (const g of segs) {
          if (g.b <= ga || g.a >= gb) { out.push(g); continue; }
          if (g.a < ga) out.push({ ...g, b: ga });
          if (g.b > gb) out.push({ ...g, a: gb });
        }
        out.push({ a: ga, b: gb, state: 'silent', sync: null, back: gb });
        out.sort((x, y) => x.a - y.a);
        segs.length = 0; segs.push(...out);
      }
    } else {
      segs.push({ a: 0, b: duration + 1, state: 'offline', sync: null });
      site.gaps = [];
    }
    site.states = segs;
    site.stateAt = segmentFinder(segs);
    // evals
    const E = site.s.loss_eval;
    if (E) {
      for (let j = 0; j < E.n; j++) {
        const t = E.t[j];
        site.evals.push({ site: site.i, t, loss: E.v[j], f1: exactAt(site.s.eval_f1, t), em: exactAt(site.s.eval_em, t), step: exactAt(site.s.step_curr, t) });
      }
    }
  }
  const psPhaseAt = segmentFinder(psPhases);

  // ── events ──
  const events = [];
  const ev = (t, kind, text, extra = {}) => events.push({ t, kind, text, ...extra });
  for (const site of sites) {
    const name = siteName(site.tag);
    if (Number.isFinite(site.first)) ev(site.first, 'online', `${name} comes online`, { site: site.i });
    if (site.syncs.length) ev(site.syncs[0].start, 'loop', `${name} starts its training loop`, { site: site.i, inferred: true });
    if (Number.isFinite(site.firstStep)) {
      ev(site.firstStep, 'train', `${name} reports its first step · loss ${fmt2(site.s.loss_train.v[0])}`, { site: site.i, tick: true });
    }
    for (const sy of site.syncs) {
      const bits = [`upload ${fmt1(sy.up)} s`, `server wait ${fmt1(sy.wait)} s`, `download ${fmt1(sy.down)} s`];
      if (Number.isFinite(sy.rtt)) bits.push(`round trip ${fmt1(sy.rtt / 1000)} s`);
      let extra = '';
      if (sy.comp) extra = ` · payload ${fmt1(sy.comp.payloadMB)} MiB (compression ratio ${fmt2(sy.comp.ratio)})`;
      ev(sy.t, 'sync', `${name} sync${sy.round ? `, round ${sy.round}` : ''}: ${bits.join(' · ')}${extra}`, { site: site.i, sync: sy });
    }
    for (const e of site.evals) {
      let txt = `${name} evaluation: loss ${fmt2(e.loss)}`;
      if (Number.isFinite(e.f1)) txt += ` · F1 ${fmt1(e.f1)} · EM ${fmt1(e.em)}`;
      ev(e.t, 'eval', txt, { site: site.i, tick: true });
    }
    for (const [ga, gb] of site.gaps) {
      ev(ga, 'silent', `${name} goes silent (no report for ${Math.round((gb - ga) / 1000)} s)`, { site: site.i, tick: true, gap: [ga, gb] });
      ev(gb, 'back', `${name} reports again after a restart`, { site: site.i, tick: true, inferred: true, gap: [ga, gb] });
    }
  }
  const measured = rounds.filter((r) => !r.inferred);
  for (const r of measured) {
    const bits = [`Round ${r.r} aggregated`, `${Number.isFinite(r.k) ? r.k : '?'} of ${r.n} ${r.n === 1 ? 'client' : 'clients'}`];
    if (Number.isFinite(r.bytesIn)) bits.push(`${fmtMiB0(r.bytesIn)} in`);
    if (Number.isFinite(r.bytesOut)) bits.push(`${fmtMiB0(r.bytesOut)} out`);
    if (r.stale) bits.push(`${r.stale} stale`);
    if (Number.isFinite(r.allreduceMs) && r.allreduceMs > 0) bits.push(`all-reduce ${Math.round(r.allreduceMs)} ms`);
    if (Number.isFinite(r.compRatio)) bits.push(`compression ratio ${fmt2(r.compRatio)}`);
    ev(r.t, 'round', bits.join(' · '), { round: r, tick: true });
  }
  const KORDER = { online: 0, loop: 1, train: 2, back: 3, sync: 4, round: 5, eval: 6, silent: 7, end: 8 };
  const nR = measured.length, maxStep = maxOf(sites, 'step_curr');
  ev(duration, 'end', `Run complete · ${nR} ${nR === 1 ? 'round' : 'rounds'} · ${fmtCount(maxStep)} ${maxStep === 1 ? 'step' : 'steps'}`, { tick: false });
  events.sort((a, b) => a.t - b.t || KORDER[a.kind] - KORDER[b.kind] || (a.site ?? 0) - (b.site ?? 0));
  const eventTimes = Float64Array.from(events.map((e) => e.t));
  const moments = buildMoments(events, measured, duration);

  // ── extents ──
  const ext = (type, list = sites) => {
    let lo = Infinity, hi = -Infinity;
    for (const site of list) { const ser = site.s[type]; if (!ser) continue; for (let j = 0; j < ser.n; j++) { const v = ser.v[j]; if (v < lo) lo = v; if (v > hi) hi = v; } }
    return [lo, hi];
  };
  const hasType = (type) => sites.some((s) => s.s[type] && s.s[type].n);

  return {
    raw, name: raw.run || 'run', task: raw.task || '', method: raw.method || '', t0: raw.t0, duration,
    contract: raw.contract || '', exportedAt: raw.exported_at || '',
    sites, ps, extraPs, rounds, syncs: allSyncs, psPhases, psPhaseAt, events, eventTimes, moments,
    maxStep: maxOf(sites, 'step_curr'), ext, hasType,
    hasQA: hasType('eval_f1'), hasComp: allSyncs.some((x) => x.comp), hasHybrid: allSyncs.some((x) => x.hybrid),
    hasStale: rounds.some((r) => r.stale != null),
  };
}

/**
 * Key moments of a run, sorted by time, at most MAX_MOMENTS: run start, training start (first step report),
 * one entry per measured round (only the first and the last when there are more than four; middle rounds are
 * dropped if the list would still be too long), first evaluation, the first silence and its return, run
 * complete. When the last measured round falls within a second of the end, its entry merges into the end entry,
 * which then reads "Round <N> sync · run complete" (otherwise "Run complete").
 */
export const MAX_MOMENTS = 8;
export function buildMoments(events, measured, duration) {
  const first = (kind) => events.find((e) => e.kind === kind);
  const fixed = [{ t: 0, label: 'Run starts' }];
  const train = first('train');
  if (train) fixed.push({ t: train.t, label: 'Training starts' });
  const evl = first('eval');
  if (evl) fixed.push({ t: evl.t, label: 'First evaluation' });
  // the first gap of the run (the earliest silence over all sites) and its return
  const silent = first('silent');
  if (silent) {
    fixed.push({ t: silent.t, label: 'A site goes silent' });
    if (silent.gap) fixed.push({ t: silent.gap[1], label: 'The site is back' });
  }
  const away = (m) => duration - m.t > 1000;
  const z = measured[measured.length - 1];
  const end = { t: duration, label: z && !away(z) ? `Round ${z.r} sync · run complete` : 'Run complete' };
  let rounds = measured.map((r) => ({ t: r.t, label: `Round ${r.r} sync` }));
  if (measured.length > 4) rounds = [rounds[0], { t: z.t, label: `Round ${z.r} sync (last)` }];
  rounds = rounds.filter(away);
  // at most MAX_MOMENTS in all: rounds go from the middle first (the first and the last stay longest)
  while (rounds.length > 1 && fixed.length + rounds.length + 1 > MAX_MOMENTS) rounds.splice(Math.floor(rounds.length / 2), 1);
  // stable sort: the end entry stays after anything else at the same time
  const out = [...fixed, ...rounds, end].sort((x, y) => x.t - y.t);
  return out.length > MAX_MOMENTS ? [...out.slice(0, MAX_MOMENTS - 1), end] : out;
}

function maxOf(sites, type) {
  let m = 0;
  for (const s of sites) { const ser = s.s[type]; if (ser) for (let j = 0; j < ser.n; j++) if (ser.v[j] > m) m = ser.v[j]; }
  return m;
}
function fmt1(v) { return Number.isFinite(v) ? v.toFixed(1) : '?'; }
function fmt2(v) { return Number.isFinite(v) ? v.toFixed(2) : '?'; }
function fmtCount(v) { return Number.isFinite(v) ? Math.round(v).toLocaleString('en-US') : '?'; }
function fmtMiB0(bytes) {
  const m = bytes / 1048576;
  return m >= 10 ? `${Math.round(m).toLocaleString('en-US')} MiB` : `${m.toFixed(2)} MiB`;
}

/** State of the PS at time t, with the counts the badge shows. */
export function psStatusAt(model, t) {
  const seg = model.psPhaseAt(t);
  if (!seg) return { phase: model.ps ? 'INIT_RECEIVING' : null, sub: null, round: null, done: 0 };
  const done = countRounds(model, t);
  const out = { phase: seg.phase, sub: seg.sub || null, round: seg.round || null, done };
  if (seg.round) {
    const ss = seg.round.syncs;
    out.uploaded = ss.filter((x) => x.waitStart <= t).length;
    out.uploading = ss.filter((x) => x.upStart <= t && x.waitStart > t).length;
    out.delivered = ss.filter((x) => x.downStart <= t && x.end <= t).length;
  }
  return out;
}
export function countRounds(model, t) {
  let n = 0;
  for (const r of model.rounds) if (!r.inferred && r.t <= t) n += 1;
  return n;
}
