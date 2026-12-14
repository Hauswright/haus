// Haus v0.2.17 Launch Website — zero-dependency interactive controls
(() => {
  const tiles = Array.from(document.querySelectorAll('.mini-tile'));
  const titleEl = document.getElementById('preview-title');
  const hashEl = document.getElementById('preview-hash');
  const noteEl = document.getElementById('preview-note');

  const selectTile = (btn) => {
    for (const t of tiles) t.setAttribute('aria-pressed', t === btn ? 'true' : 'false');
    if (titleEl) titleEl.textContent = btn.dataset.title || '';
    if (hashEl) hashEl.textContent = btn.dataset.hash || '';
    if (noteEl) noteEl.textContent = btn.dataset.note || '';
  };

  for (const btn of tiles) {
    btn.addEventListener('click', () => selectTile(btn));
  }

  const copyBtn = document.getElementById('copy-verify');
  const cmdEl = document.getElementById('verify-cmd-text');
  if (copyBtn && cmdEl) {
    copyBtn.addEventListener('click', async () => {
      const text = cmdEl.textContent.trim();
      try {
        await navigator.clipboard.writeText(text);
        copyBtn.textContent = 'Copied';
        setTimeout(() => { copyBtn.textContent = 'Copy command'; }, 1800);
      } catch {
        copyBtn.textContent = 'Select & copy';
      }
    });
  }
})();
