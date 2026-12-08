// telemetry.html glue: mounts the full run theater and wires the chapter lists of the two recordings.
import { mountPlayer } from './index.js';

const el = document.getElementById('theater');
if (el) {
  mountPlayer(el, { layout: 'full', speed: 20 })
    .then((ctl) => { window.gdltPlayer = ctl; })
    .catch((err) => { console.warn('run theater:', err.message); });
}

for (const list of document.querySelectorAll('.chapters[data-video]')) {
  const video = document.getElementById(list.dataset.video);
  if (!video) continue;
  const items = [...list.querySelectorAll('li')];
  const times = items.map((li) => Number(li.querySelector('button').dataset.t));
  list.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-t]');
    if (!b) return;
    const t = Number(b.dataset.t);
    const go = () => { video.currentTime = t; video.play().catch(() => {}); };
    if (video.readyState >= 1) go(); else { video.addEventListener('loadedmetadata', go, { once: true }); video.load(); }
  });
  let cur = -1;
  const mark = () => {
    let i = -1;
    for (let k = 0; k < times.length; k++) if (video.currentTime + 0.25 >= times[k]) i = k;
    if (i === cur) return;
    if (cur >= 0) { items[cur].classList.remove('is-current'); items[cur].querySelector('button').removeAttribute('aria-current'); }
    if (i >= 0) { items[i].classList.add('is-current'); items[i].querySelector('button').setAttribute('aria-current', 'true'); }
    cur = i;
  };
  video.addEventListener('timeupdate', mark);
  video.addEventListener('seeked', mark);
}
