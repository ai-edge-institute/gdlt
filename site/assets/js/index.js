// Entry module of index.html. Each widget loads on its own, so one failure never blocks the others;
// the page is complete without JavaScript (the scenes then show their static frame).
// the module runs: switch from the no-JS layout (all variants visible) to the interactive one
document.documentElement.classList.remove('no-js');
// the paper <-> code map is open in the markup, beside the quick start; phones (one column) start with it collapsed
const map = document.querySelector('details.map');
if (map && window.matchMedia('(max-width: 759px)').matches) map.removeAttribute('open');

const widgets = ['./hero.js', './walkthrough.js', './why.js', './paradigms.js', './ui.js', './teaser.js'];

for (const path of widgets) {
  import(path)
    .then((m) => (typeof m.init === 'function' ? m.init() : null))
    .catch((err) => console.error(`[gdlt] ${path} failed:`, err));
}
