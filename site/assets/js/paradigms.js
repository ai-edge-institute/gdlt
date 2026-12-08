// #paradigms: the method picker of the two-level architecture figure. One radio group spans the two Level 2
// cards (Pretraining: one option; Fine-tuning: five). Picking a method sets data-mode on the block, which shows
// that method's alternative of every [data-mode-only] element (the exchange strip, the notes of Algorithm 1),
// and colours the two highlighted lines of Algorithm 1: teal for pretraining, orange (class ft) for the rest.
// Roving tabindex; the arrow keys move the pick (wrapping), Home and End jump to the first and last option.
const MODES = ['pretrain', 'lora', 'hybrid', 'ravan', 'zo', 'fsl'];
const KEY = 'gdlt-paradigm';

export function init() {
  const ui = document.getElementById('paradigms');
  const group = document.getElementById('paradigm-switch');
  if (!ui || !group) return;
  const radios = Array.from(group.querySelectorAll('[role="radio"]'));
  const lines = Array.from(ui.querySelectorAll('.algo .ln.hl'));

  function set(mode, focus) {
    if (!MODES.includes(mode)) mode = 'pretrain';
    ui.dataset.mode = mode;
    radios.forEach((r) => {
      const on = r.dataset.mode === mode;
      r.setAttribute('aria-checked', String(on));
      r.tabIndex = on ? 0 : -1;
      if (on && focus) r.focus();
    });
    lines.forEach((l) => l.classList.toggle('ft', mode !== 'pretrain'));
    try { sessionStorage.setItem(KEY, mode); } catch (e) { /* storage unavailable */ }
  }

  radios.forEach((r, i) => {
    r.addEventListener('click', () => set(r.dataset.mode, false));
    r.addEventListener('keydown', (ev) => {
      const n = radios.length;
      let j = null;
      if (ev.key === 'ArrowRight' || ev.key === 'ArrowDown') j = (i + 1) % n;
      else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp') j = (i + n - 1) % n;
      else if (ev.key === 'Home') j = 0;
      else if (ev.key === 'End') j = n - 1;
      if (j == null) return;
      ev.preventDefault();
      set(radios[j].dataset.mode, true);
    });
  });

  let saved = null;
  try { saved = sessionStorage.getItem(KEY); } catch (e) { /* ignore */ }
  set(saved, false);   // an unknown or missing value falls back to pretrain
}
