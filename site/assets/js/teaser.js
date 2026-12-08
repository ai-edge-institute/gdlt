// #telemetry: mount the run theater's mini layout; keep the static card if the player is missing or fails.
import { reducedMotion } from './lib/motion.js';

// The caption above the teaser (p.teaser-cap in tools/scenes/index.tpl.html) describes this run: GPT-2 (124M)
// pretraining across three sites, three sync rounds in 4 min 22 s, replayed at the speed passed below (20×).
// Change the caption together with RUN or the speed.
const RUN = 'runs/p7_e6_pretrain_3site_r2_20261024.json';

// the player's stylesheet is only needed once the teaser mounts
function loadCss(href) {
  if (document.querySelector(`link[href="${href}"]`)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const l = document.createElement('link');
    l.rel = 'stylesheet'; l.href = href;
    l.onload = () => resolve();
    l.onerror = () => reject(new Error(`${href} not found`));
    document.head.appendChild(l);
  });
}

export async function init() {
  const host = document.getElementById('teaser-mount');
  const fallback = document.getElementById('teaser-fallback');
  if (!host) return;
  let mounted = false;
  const start = async () => {
    if (mounted) return;
    mounted = true;
    const slot = document.createElement('div');
    slot.className = 'teaser-player';
    try {
      await loadCss('assets/css/player.css');
      const mod = await import('./player/index.js');
      if (typeof mod.mountPlayer !== 'function') throw new Error('mountPlayer missing');
      host.appendChild(slot);
      await mod.mountPlayer(slot, { run: RUN, layout: 'mini', autoplay: !reducedMotion(), speed: 20 });
      if (fallback) fallback.remove();
    } catch (err) {
      slot.remove();
      if (fallback) fallback.hidden = false;
      console.info('[gdlt] run theater teaser not mounted:', err && err.message ? err.message : err);
    }
  };
  // load the player only when the section approaches the viewport
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); start(); } }, { rootMargin: '400px 0px' });
    io.observe(host);
  } else {
    start();
  }
}
