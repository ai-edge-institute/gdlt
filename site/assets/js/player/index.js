// GDLT run theater: replay of recorded telemetry (gdlt-run/1, tools/export_run.py).
//
//   import { mountPlayer } from './assets/js/player/index.js';
//   const ctl = await mountPlayer(el, { run: 'runs/<name>.json' | <gdlt-run/1 object>,
//                                     layout: 'full' | 'mini', autoplay: true, speed: 20, start: 0,
//                                     loop?: boolean, onEvent?: (evt) => void });
//   ctl.play(); ctl.pause(); ctl.seek(ms); ctl.setSpeed(60); ctl.state; ctl.destroy();
//
// 'full' adds the run picker (runs/index.json), the loader (file input + drag and drop), the key moments and
// the event log, and all panels; it reads ?run=&t=&speed= and keeps them in the address bar. 'mini' is the
// teaser strip: topology + training loss + round phases + a small transport; without autoplay it starts at the
// end of the run. Relative URLs resolve against the page.
// A missing or invalid run rejects the promise and leaves an inline error card in `element`.

import { loadRun, validateRun, buildModel } from './data.js';
import { Clock, SPEEDS } from './clock.js';
import { Topology } from './topology.js';
import { EventLog } from './log.js';
import { Transport } from './transport.js';
import { readTheme } from './chart.js';
import { h, upperBound, fmtClock, fmtDate, fmtDuration, siteName, siteKey, prefersReducedMotion, setText } from './util.js';
import { lossPanel, qaPanel } from './panels/loss.js';
import { phasesPanel } from './panels/phases.js';
import { rttPanel } from './panels/rtt.js';
import { bytesPanel } from './panels/bytes.js';
import { gpuPanel, memPanel } from './panels/gpu.js';
import { psPanel } from './panels/ps.js';
import { tilesPanel } from './panels/tiles.js';

// words for the task and method tags of a run file; the picker bar prints them only for a loaded local file
// (a bundled run's label in the select already says what it is)
const TASK = { pretrain: 'Pretraining', finetune: 'Fine-tuning' };
const METHOD = { lora: 'LoRA', hybrid_lora: 'Hybrid LoRA', ravan: 'RAVAN' };

/** "Fine-tuning (LoRA)", "Pretraining", or '' when neither tag is known (raw tags are never shown). */
function runKind(model) {
  const task = TASK[model.task] || '';
  const method = METHOD[model.method] || '';
  if (task && method) return `${task} (${method})`;
  return task || method;
}

export async function mountPlayer(element, options = {}) {
  if (!element) throw new Error('mountPlayer: no element');
  const opts = {
    layout: options.layout === 'mini' ? 'mini' : 'full',
    autoplay: !!options.autoplay,
    speed: SPEEDS.includes(Number(options.speed)) ? Number(options.speed) : 20,
    start: Number(options.start) || 0,
    loop: options.loop ?? options.layout === 'mini',
    onEvent: typeof options.onEvent === 'function' ? options.onEvent : null,
    run: options.run,
    runsIndex: options.runsIndex || (typeof window !== 'undefined' && window.GDLT_EDITION && window.GDLT_EDITION.runsIndex) || 'runs/index.json',
    deepLink: options.deepLink ?? options.layout !== 'mini',
  };
  element.replaceChildren();
  element.classList.add('gp-root', `gp-layout-${opts.layout}`);
  return opts.layout === 'full' ? mountFull(element, opts) : mountMini(element, opts);
}

/* ───────────────────────── shared stage ───────────────────────── */

function errorCard(host, err, hint) {
  const card = h('div.gp-error', { role: 'alert' },
    h('strong', { text: 'Could not load the run' }),
    h('p', { text: err && err.message ? err.message : String(err) }),
    hint ? h('p.gp-error-hint', { text: hint }) : null);
  host.append(card);
  return card;
}

async function resolveRun(run) {
  const raw = typeof run === 'string' ? await loadRun(run) : run;
  validateRun(raw);
  return buildModel(raw);
}

/** Everything that depends on one model: clock, transport, topology, panels, log. */
function createStage(host, model, opts, hooks) {
  const mini = opts.layout === 'mini';
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const stage = h('div.gp-stage');
  host.append(stage);
  const left = h('div.gp-left'), right = h('div.gp-right');
  const topoBox = h('div.gp-topo-box');
  left.append(topoBox);
  const parts = [];
  let log = null, latest = null;
  const charts = () => parts.flatMap((p) => p.charts || []);

  let clock;
  const seek = (ms) => { clock.seek(ms); hooks.onSeek && hooks.onSeek(clock.time); };
  const evtIdx = () => upperBound(model.eventTimes, clock.time + 0.5);
  const prev = () => {
    // previous distinct event time strictly before the cursor (minus a small margin so repeated presses move)
    const i = upperBound(model.eventTimes, clock.time - 300) - 1;
    seek(i >= 0 ? model.eventTimes[i] : 0);
  };
  const next = () => {
    const i = evtIdx();
    seek(i < model.eventTimes.length ? model.eventTimes[i] : model.duration);
  };
  const transport = new Transport(h('div'), model, {
    speed: opts.speed, compact: mini,
    onPlay: () => clock.toggle(), onSeek: seek, onPrev: prev, onNext: next,
    onSpeed: (x) => { clock.setSpeed(x); },
  });
  const topo = new Topology(topoBox, model, { reducedMotion: reduce.matches, mini });

  if (mini) {
    latest = h('p.gp-latest', { 'aria-live': 'off' }, h('span.gp-latest-t'), h('span.gp-latest-x'));
    left.append(latest);
    parts.push(lossPanel(model, { mini: true, height: 112 }));
    parts.push(phasesPanel(model, { mini: true, rowH: model.sites.length * model.rounds.length > 6 ? 9 : 12 }));
    right.append(...parts.map((p) => p.el));
    stage.append(left, right, transport.el);
  } else {
    log = new EventLog(left, model, { onSeek: (t) => seek(t) });
    const tiles = tilesPanel(model);
    parts.push(tiles);
    const grid = h('div.gp-panels');
    const panelList = [lossPanel(model), phasesPanel(model)];
    if (model.hasQA) panelList.push(qaPanel(model));
    panelList.push(rttPanel(model), bytesPanel(model), gpuPanel(model), memPanel(model), psPanel(model));
    parts.push(...panelList);
    grid.append(...panelList.map((p) => p.el));
    right.append(tiles.el, grid);
    stage.append(transport.el, h('div.gp-grid', null, left, right));
  }

  // theme
  let theme = readTheme(host);
  const applyTheme = () => { theme = readTheme(host); for (const c of charts()) c.setTheme(theme); };
  for (const c of charts()) c.setTheme(theme);
  const mo = new MutationObserver(() => requestAnimationFrame(applyTheme));
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });
  const mqDark = matchMedia('(prefers-color-scheme: dark)');
  const onDark = () => requestAnimationFrame(applyTheme);
  mqDark.addEventListener('change', onDark);
  const onReduce = () => { topo.reduced = reduce.matches; topo.update(clock.time, true); };
  reduce.addEventListener('change', onReduce);

  // frame
  const perf = [];
  const partMax = {};
  let worst = null;
  let lastT = opts.start;
  function render(t, info = {}) {
    const a = performance.now();
    if (log) log.flushScroll();
    topo.update(t);
    const b1 = performance.now();
    const fr = {};
    for (let k = 0; k < parts.length; k++) {
      const q0 = performance.now();
      parts[k].update(t);
      const q = performance.now() - q0;
      fr[k] = q;
      if (!info.seek && q > (partMax[k] || 0)) partMax[k] = q;
    }
    const b2 = performance.now();
    if (log) log.update(t, { playing: clock && clock.playing });
    if (!info.seek) { partMax.topo = Math.max(partMax.topo || 0, b1 - a); partMax.log = Math.max(partMax.log || 0, performance.now() - b2); }
    if (latest) {
      const i = upperBound(model.eventTimes, t) - 1;
      const e = i >= 0 ? model.events[i] : null;
      setText(latest.firstChild, e ? fmtClock(e.t, { mm: true }) : '00:00');
      setText(latest.lastChild, e ? e.text : 'replay starts');
    }
    transport.update(t);
    const dt = performance.now() - a;
    if (!info.seek) {
      perf.push(dt); if (perf.length > 900) perf.shift();
      if (!worst || dt > worst.dt) worst = { dt: +dt.toFixed(2), t: Math.round(t), topo: +(b1 - a).toFixed(2), parts: Object.fromEntries(Object.entries(fr).map(([k, v]) => [k, +v.toFixed(2)])) };
    }
    if (opts.onEvent && !info.seek && t > lastT) {
      const i0 = upperBound(model.eventTimes, lastT), i1 = upperBound(model.eventTimes, t);
      for (let i = i0; i < i1; i++) { try { opts.onEvent(model.events[i]); } catch (e) { console.error(e); } }
    }
    lastT = t;
  }
  clock = new Clock({
    duration: model.duration, speed: opts.speed, start: opts.start, loop: opts.loop,
    onTick: (t, info) => render(t, info),
    onState: (c) => { transport.setPlaying(c.playing); transport.setSpeed(c.speed); hooks.onState && hooks.onState(c); },
  });
  transport.setPlaying(false);
  transport.setSpeed(clock.speed);
  // first frame after layout
  requestAnimationFrame(() => { render(clock.time, { seek: true }); });
  render(clock.time, { seek: true });

  // offscreen: stop the loop while the player is not visible
  let io = null;
  if ('IntersectionObserver' in window) {
    io = new IntersectionObserver((ents) => { const e = ents[ents.length - 1]; stageApi.visible = e.isIntersecting; clock.setOffscreen(!e.isIntersecting); });
    io.observe(stage);
  }
  const stageApi = {
    model, clock, transport, visible: true, el: stage,
    play: () => clock.play(), pause: () => clock.pause(), seek, prev, next,
    setSpeed: (x) => clock.setSpeed(x),
    perf: () => {
      const a = perf.slice().sort((x, y) => x - y);
      if (!a.length) return { frames: 0 };
      const mean = a.reduce((x, y) => x + y, 0) / a.length;
      const parts_ = {};
      for (const [k, v] of Object.entries(partMax)) parts_[k] = +v.toFixed(2);
      return { frames: a.length, mean: +mean.toFixed(3), p95: +a[Math.floor(a.length * 0.95)].toFixed(3), max: +a[a.length - 1].toFixed(3), over8ms: a.filter((x) => x > 8).length, maxByPart: parts_, worstFrame: worst };
    },
    destroy() {
      clock.destroy(); mo.disconnect(); mqDark.removeEventListener('change', onDark); reduce.removeEventListener('change', onReduce);
      if (io) io.disconnect();
      topo.destroy(); for (const c of charts()) c.destroy(); if (log) log.destroy(); transport.destroy();
      stage.remove();
    },
  };
  return stageApi;
}

function keyHandler(getStage, scopeEl, needInView) {
  return (e) => {
    const st = getStage();
    if (!st || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const tgt = e.target;
    if (scopeEl && !scopeEl.contains(tgt) && tgt !== document.body) return;
    if (needInView && !st.visible && !(scopeEl && scopeEl.contains(tgt))) return;
    const tag = tgt && tgt.tagName;
    const isRange = tag === 'INPUT' && tgt.type === 'range';
    if ((tag === 'INPUT' && !isRange) || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'VIDEO' || tag === 'AUDIO' || (tgt && tgt.isContentEditable)) return;
    if (e.key === ' ' || e.code === 'Space') {
      if (tag === 'BUTTON' || tag === 'SUMMARY' || tag === 'A') return; // native activation
      e.preventDefault(); st.clock.toggle();
    } else if (e.key === 'ArrowLeft') { e.preventDefault(); st.prev(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); st.next(); }
    else if (e.key === 'Home' && !isRange) { e.preventDefault(); st.seek(0); }
    else if (e.key === 'End' && !isRange) { e.preventDefault(); st.seek(st.model.duration); }
  };
}

function makeController(getStage, extra = {}) {
  return {
    play() { const s = getStage(); if (s) s.play(); },
    pause() { const s = getStage(); if (s) s.pause(); },
    seek(ms) { const s = getStage(); if (s) s.seek(ms); },
    setSpeed(x) { const s = getStage(); if (s) s.setSpeed(Number(x)); },
    get state() {
      const s = getStage();
      if (!s) return { ready: false };
      return { ready: true, run: s.model.name, time: s.clock.time, duration: s.model.duration, playing: s.clock.playing, speed: s.clock.speed, perf: s.perf(), ...(extra.state ? extra.state() : {}) };
    },
    destroy: extra.destroy,
  };
}

/* ───────────────────────── mini ───────────────────────── */

async function mountMini(element, opts) {
  const loading = h('p.gp-loading', { text: 'Loading the run…' });
  element.append(loading);
  let model;
  try {
    let run = opts.run;
    if (!run) {
      // no run given: the index's default run
      const res = await fetch(new URL(opts.runsIndex, document.baseURI));
      if (!res.ok) throw new Error(`No run given and ${opts.runsIndex} could not be loaded (HTTP ${res.status}).`);
      const doc = await res.json();
      const list = Array.isArray(doc) ? doc : (doc.runs || []);
      const e = list.find((x) => x.default) || list[0];
      if (!e) throw new Error(`No run given and ${opts.runsIndex} lists no runs.`);
      run = e.file;
    }
    model = await resolveRun(run);
  } catch (err) {
    loading.remove();
    errorCard(element, err);
    throw err;
  }
  loading.remove();
  // without autoplay (reduced motion) the teaser rests on the finished run rather than on its empty first frame;
  // Play (labelled Replay there) restarts from 0
  const autoplay = opts.autoplay && !prefersReducedMotion();
  const stage = createStage(element, model, { ...opts, start: autoplay || opts.start ? opts.start : model.duration }, {});
  const onKey = keyHandler(() => stage, element, false);
  element.addEventListener('keydown', onKey);
  if (autoplay) stage.play();
  return makeController(() => stage, {
    destroy() { element.removeEventListener('keydown', onKey); stage.destroy(); element.replaceChildren(); element.classList.remove('gp-root', 'gp-layout-mini'); },
  });
}

/* ───────────────────────── full ───────────────────────── */

async function mountFull(element, opts) {
  const params = opts.deepLink ? new URLSearchParams(location.search) : new URLSearchParams();
  const pSpeed = Number(params.get('speed'));
  if (SPEEDS.includes(pSpeed)) opts.speed = pSpeed;
  const pT = params.get('t');

  // picker bar
  const select = h('select#gp-run-select', { 'aria-label': 'Run' });
  const meta = h('div.gp-runmeta', { 'aria-live': 'polite' });
  const fileInput = h('input#gp-run-file.visually-hidden', { type: 'file', accept: '.json,application/json' });
  const loadBtn = h('button.gp-btn.gp-load-btn', { type: 'button' }, 'Load a run file');
  loadBtn.addEventListener('click', () => fileInput.click());
  const bar = h('div.gp-bar', null,
    h('div.gp-pick', null, h('label', { for: 'gp-run-select', text: 'Run' }), select),
    meta,
    h('div.gp-load', null, loadBtn, fileInput, h('span.gp-drop-hint', { text: 'or drop one on the player' })));
  const runLine = h('p.gp-prov', { hidden: true });
  const stageHost = h('div.gp-stage-host');
  const dropOverlay = h('div.gp-drop', { 'aria-hidden': 'true' }, h('span', { text: 'Drop a run file to replay it' }));
  element.append(bar, runLine, stageHost, dropOverlay);

  let stage = null, index = [], current = null, errorEl = null, urlTimer = 0;

  const writeUrl = () => {
    if (!opts.deepLink || !stage) return;
    const u = new URL(location.href);
    if (current && current.name && !current.local) u.searchParams.set('run', current.name); else u.searchParams.delete('run');
    u.searchParams.set('speed', String(stage.clock.speed));
    if (!stage.clock.playing && stage.clock.time > 0) u.searchParams.set('t', String(Math.round(stage.clock.time))); else u.searchParams.delete('t');
    history.replaceState(history.state, '', u);
  };
  const queueUrl = () => { clearTimeout(urlTimer); urlTimer = setTimeout(writeUrl, 250); };

  // The bar shows what the select does not: (local file only) the kind of run, the sites, the measured
  // rounds and the length, the recording date. A bundled run's label is the select's text. A local file
  // adds one neutral line below.
  function showMeta(model, entry) {
    meta.replaceChildren();
    const sites = model.sites.map((s) => h('span.site-chip', { 'data-site': siteKey(s.tag), text: siteName(s.tag) }));
    const kind = entry ? '' : runKind(model);
    const n = model.rounds.filter((r) => !r.inferred).length;
    const length = fmtDuration(model.duration);
    meta.append(
      h('span.gp-runfacts', null,
        kind ? `${kind} · ` : null,
        h('span.visually-hidden', { text: 'Sites: ' }),
        h('span.gp-chips', null, sites),
        h('span', null, ` · ${n ? `${n} ${n === 1 ? 'round' : 'rounds'} in ${length}` : length} · `, h('span.gp-nowrap', { text: `recorded ${fmtDate(model.t0)}` }))));
    if (entry) {
      runLine.hidden = true;
      runLine.textContent = '';
      return;
    }
    const file = current && current.local && current.fileName;
    const line = [file ? `Local file ${file} · run ${model.name}` : `Run ${model.name}`];
    // the date stays on one line (a narrow bar would otherwise break it at a hyphen)
    if (typeof model.exportedAt === 'string' && model.exportedAt) line.push(' · exported ', h('span.gp-nowrap', { text: model.exportedAt.slice(0, 10) }));
    runLine.replaceChildren(...line);
    runLine.hidden = false;
  }

  async function open(src, entry, { start = 0, autoplay = false, local = null } = {}) {
    if (errorEl) { errorEl.remove(); errorEl = null; }
    let model;
    stageHost.classList.add('is-loading');
    try { model = await resolveRun(src); } catch (err) {
      stageHost.classList.remove('is-loading');
      errorEl = errorCard(stageHost, err, local ? 'Pick a file written by tools/export_run.py (schema gdlt-run/1).' : 'Pick another run, or load a run file.');
      throw err;
    }
    stageHost.classList.remove('is-loading');
    const speed = stage ? stage.clock.speed : opts.speed;
    if (stage) stage.destroy();
    current = { name: model.name, local: !!local, fileName: local };
    showMeta(model, entry);
    stage = createStage(stageHost, model, { ...opts, speed, start: Math.min(start, model.duration) }, { onSeek: queueUrl, onState: queueUrl });
    if (autoplay && !prefersReducedMotion()) stage.play();
    writeUrl();
    return stage;
  }

  // keyboard: whole page while the player is in view
  const onKey = keyHandler(() => stage, null, true);
  document.addEventListener('keydown', onKey);

  // loader: file input + drag and drop
  async function openFile(file) {
    if (!file) return;
    let raw;
    try {
      const text = await file.text();
      try { raw = JSON.parse(text); } catch (e) { throw new Error(`${file.name} is not valid JSON.`); }
      validateRun(raw);
    } catch (err) {
      if (errorEl) errorEl.remove();
      errorEl = errorCard(stageHost, err, 'Pick a file written by tools/export_run.py (schema gdlt-run/1).');
      stageHost.prepend(errorEl);
      return;
    }
    let opt = select.querySelector('option[data-local]');
    if (!opt) { opt = h('option', { 'data-local': '1' }); select.append(opt); }
    opt.value = `local:${raw.run || file.name}`;
    opt.textContent = `Local file: ${file.name}`;
    select.value = opt.value;
    await open(raw, null, { local: file.name, autoplay: true }).catch(() => {});
  }
  fileInput.addEventListener('change', () => { openFile(fileInput.files[0]); fileInput.value = ''; });
  let dragDepth = 0;
  const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  element.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth += 1; element.classList.add('is-dragging'); });
  element.addEventListener('dragover', (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  element.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) element.classList.remove('is-dragging'); });
  element.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); dragDepth = 0; element.classList.remove('is-dragging');
    openFile(e.dataTransfer.files[0]);
  });

  // run index
  let indexError = null;
  try {
    const res = await fetch(new URL(opts.runsIndex, document.baseURI));
    if (!res.ok) throw new Error(`Could not load ${opts.runsIndex}: HTTP ${res.status}.`);
    const doc = await res.json();
    index = Array.isArray(doc) ? doc : (doc.runs || []);
  } catch (err) {
    indexError = err;
  }
  for (const e of index) select.append(h('option', { value: e.name, text: e.label, title: e.name }));
  select.addEventListener('change', () => {
    const e = index.find((x) => x.name === select.value);
    if (e) open(e.file, e, { autoplay: true }).catch(() => {});
  });

  let entry = null, src = opts.run;
  if (typeof src === 'string' || (src && typeof src === 'object')) {
    if (typeof src === 'string') entry = index.find((x) => x.file === src || x.name === src) || null;
  } else {
    const want = params.get('run');
    entry = index.find((x) => x.name === want) || index.find((x) => x.default) || index[0] || null;
    src = entry ? entry.file : null;
  }
  if (entry) select.value = entry.name;
  if (!src) {
    const err = indexError || new Error('No run to show: runs/index.json lists no runs.');
    errorCard(stageHost, err, 'Load a run file with the button above, or drop one on the player.');
    // the loader still works; reject so the caller knows nothing is mounted
    throw err;
  }
  const start = pT != null && Number.isFinite(Number(pT)) ? Number(pT) : opts.start;
  const reduced = prefersReducedMotion();
  const autoplay = (opts.autoplay || pT == null) && !reduced;
  await open(src, entry, { start: reduced && pT == null ? Number.MAX_SAFE_INTEGER : start, autoplay });

  return makeController(() => stage, {
    state: () => ({ layout: 'full', index: index.map((e) => e.name) }),
    destroy() { document.removeEventListener('keydown', onKey); if (stage) stage.destroy(); element.replaceChildren(); element.classList.remove('gp-root', 'gp-layout-full'); },
  });
}
