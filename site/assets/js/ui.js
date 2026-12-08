// Small page widgets: copy buttons and the figure lightbox.
function copyButtons() {
  document.querySelectorAll('.copy-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const box = btn.closest('.cmd, .bibtex');
      const code = box && box.querySelector('pre code, pre');
      if (!code) return;
      const value = code.textContent;
      const done = (label) => {
        btn.textContent = label; btn.classList.add('done');
        setTimeout(() => { btn.textContent = 'Copy'; btn.classList.remove('done'); }, 1600);
      };
      try {
        await navigator.clipboard.writeText(value);
        done('Copied');
      } catch (e) {
        // clipboard refused: select the text so the reader can copy it by hand
        const r = document.createRange(); r.selectNodeContents(code);
        const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
        done('Selected');
      }
    });
  });
}

function lightbox() {
  const dlg = document.getElementById('lightbox');
  if (!dlg || typeof dlg.showModal !== 'function') return;
  const img = document.getElementById('lb-img'), title = document.getElementById('lb-title'), body = document.getElementById('lb-text');
  let opener = null;
  document.querySelectorAll('[data-lightbox]').forEach((b) => {
    b.addEventListener('click', () => {
      opener = b;
      img.src = b.dataset.lightbox;
      img.alt = (b.querySelector('img') || {}).alt || '';
      title.textContent = b.dataset.title || '';
      body.textContent = b.dataset.text || '';
      body.hidden = !b.dataset.text;
      dlg.showModal();
    });
  });
  document.getElementById('lb-close').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener('close', () => { if (opener) opener.focus(); });
}

export function init() { copyButtons(); lightbox(); }
