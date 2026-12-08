// Shared shell behaviour: theme toggle (system preference + stored override) and nav highlighting.
(function () {
  const KEY = 'gdlt-theme';
  const root = document.documentElement;
  let stored = null;
  try { stored = localStorage.getItem(KEY); } catch (e) { /* storage unavailable */ }
  if (stored === 'light' || stored === 'dark') root.setAttribute('data-theme', stored);

  function current() {
    const t = root.getAttribute('data-theme');
    if (t) return t;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  function paintToggle(btn) {
    const dark = current() === 'dark';
    btn.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
    btn.textContent = dark ? '☾' : '☀';
  }
  document.querySelectorAll('.theme-toggle').forEach((btn) => {
    paintToggle(btn);
    btn.addEventListener('click', () => {
      const next = current() === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      try { localStorage.setItem(KEY, next); } catch (e) { /* ignore */ }
      document.querySelectorAll('.theme-toggle').forEach(paintToggle);
      window.dispatchEvent(new CustomEvent('gdlt:theme', { detail: { theme: next } }));
    });
  });

  // when the nav strip scrolls (phones), show the current page's link, centred when there is room (never scrolls the page)
  const nav = document.querySelector('.site-nav'), cur = nav && nav.querySelector('a[aria-current="page"]');
  // on telemetry.html the current link sits in a crumb (Telemetry › Run theater): centre the whole crumb
  const showCurrent = () => { if (nav.scrollWidth <= nav.clientWidth) return; const el = cur.closest('.nav-crumb') || cur; const x = el.getBoundingClientRect().left - nav.getBoundingClientRect().left + nav.scrollLeft; nav.scrollLeft = Math.max(0, Math.min(nav.scrollWidth - nav.clientWidth, x + el.offsetWidth / 2 - nav.clientWidth / 2)); };
  if (cur) { showCurrent(); window.addEventListener('resize', showCurrent, { passive: true }); }

  // highlight the nav link of the section in view (index page). Links are written as
  // "index.html#why" so that they work from every page; on the index page match their hash.
  const onIndex = /(?:^|\/)(?:index\.html)?$/.test(location.pathname);
  const links = onIndex
    ? Array.from(document.querySelectorAll('.site-nav a')).filter((a) => /^(?:index\.html)?#/.test(a.getAttribute('href') || ''))
    : [];
  if (links.length && 'IntersectionObserver' in window) {
    const byId = new Map(links.map((a) => [a.getAttribute('href').split('#')[1], a]));
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (!en.isIntersecting) return;
        links.forEach((a) => a.classList.remove('is-active'));
        const a = byId.get(en.target.id); if (a) a.classList.add('is-active');
      });
    }, { rootMargin: '-40% 0px -55% 0px' });
    // every top-level section is observed, so that the hero (#top, no link of its own) clears the
    // highlight instead of leaving the previous one on
    document.querySelectorAll('main > section[id]').forEach((el) => io.observe(el));
  }

  // keep the sticky header height in a token, for anchor offsets
  const header = document.querySelector('.site-header');
  if (header) {
    const setH = () => root.style.setProperty('--header-h', header.offsetHeight + 'px');
    setH();
    window.addEventListener('resize', setH, { passive: true });
  }
})();
