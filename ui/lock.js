// The lock page (#68): shown before Home when a Home password is set. Talks only to this Haus on this computer.
const $ = (s) => document.querySelector(s);
const LOCAL_TOKEN_KEY = 'haus_local_token';
function readLocalToken() {
  try {
    const m = /^#s=([a-f0-9]{48,64})$/.exec(location.hash || '');
    if (m) { localStorage.setItem(LOCAL_TOKEN_KEY, m[1]); history.replaceState(null, '', location.pathname + location.search); return m[1]; }
    return localStorage.getItem(LOCAL_TOKEN_KEY) || '';
  } catch { return ''; }
}
const token = readLocalToken();
async function post(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-haus-session': token }, body: JSON.stringify(body ?? {}) });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, j };
}
const busy = (btn, on) => { btn.disabled = on; btn.setAttribute('aria-busy', on ? 'true' : 'false'); };

post('/api/lock-state').then(({ ok, j }) => {
  if (ok && j.hasRecoveryKey === false) { $('#reset-form').hidden = true; $('#no-recovery').hidden = false; }
  if (ok && j.wait > 0) $('#unlock-said').textContent = `Too many wrong tries. Wait ${j.wait} seconds, then try again.`;
}).catch(() => {});
$('#unlock-password').focus();
// v0.3.4 (owner's Win10 run): seeing what you type rules out Caps Lock and the wrong keyboard language.
$('#unlock-show')?.addEventListener('change', (e) => { $('#unlock-password').type = e.target.checked ? 'text' : 'password'; $('#unlock-password').focus(); });

$('#unlock-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const said = $('#unlock-said'), btn = $('#unlock-go'), pw = $('#unlock-password');
  if (!pw.value) { said.textContent = 'Type your Home password first.'; pw.focus(); return; }
  said.textContent = 'Checking…'; busy(btn, true);
  try {
    const { ok, j } = await post('/api/unlock', { password: pw.value });
    if (ok && j.next) { said.textContent = 'Opening your Home…'; pw.value = ''; location.replace(j.next); return; }
    said.textContent = j.code === 'WRONG_PASSWORD' ? `${j.error} Check Caps Lock and the keyboard language, or check "Show the password as I type".` : (j.error || 'Haus could not open your Home. Check your password and try again, or use your recovery key below.');
    pw.select();
  } catch { said.textContent = 'Haus did not answer. It may have stopped: start Haus again.'; }
  finally { busy(btn, false); }
});

$('#reset-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const said = $('#reset-said'), btn = $('#reset-go');
  const a = $('#reset-password').value, b = $('#reset-again').value;
  if (a !== b) { said.textContent = 'The two new passwords are not the same.'; return; }
  said.textContent = 'Checking…'; busy(btn, true);
  try {
    const { ok, j } = await post('/api/unlock-recovery', { recoveryKey: $('#reset-key').value, password: a });
    if (ok && j.next) { said.textContent = 'New password set. Opening your Home…'; location.replace(j.next); return; }
    said.textContent = j.error || 'Haus could not reset the password. Check your recovery key and try again.';
  } catch { said.textContent = 'Haus did not answer. It may have stopped: start Haus again.'; }
  finally { busy(btn, false); }
});

$('#lock-quit').addEventListener('click', async () => {
  const { ok } = await post('/api/quit').catch(() => ({ ok: false }));
  document.body.textContent = ok ? 'Haus has stopped. Start it again to open your Home.' : 'Haus did not answer. It may have stopped already.';
});
