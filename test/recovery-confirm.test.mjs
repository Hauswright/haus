// v0.3.4 (owner's Win10 run, 2026-12-18): a recovery key made but never seen left a Home password with no way back.
// A new recovery key is now only shown; it is written (replacing any key on disk) once the person types its last
// group back, and a Home password needs such a key. The lock screen tells an empty box apart from a wrong password.
// Revert-to-fail: with createRecoveryKey writing at once, the "nothing on disk yet" and "old key still works" checks
// fail; without the server check, "set before typing back" answers 200.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../dist/server.js';
import { openHomeGate } from '../dist/homelock.js';
import { recoverInstallKey, hasRecoveryKey, openInstallKey, createRecoveryKeyFile, setHomePassword } from '../dist/seal.js';
import { everydayDir } from './_mask-helper.mjs';

const PW = 'correct horse battery staple';
async function launch(base, secret) {
  const r = await fetch(`${base}/?t=${secret}`, { redirect: 'manual' });
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  const token = /#s=([a-f0-9]+)/.exec(await r.text())?.[1] ?? '';
  return { cookie, token };
}
const caller = (base, s) => (path, body) => fetch(`${base}${path}`, body === undefined
  ? { headers: { cookie: s.cookie, 'x-haus-session': s.token } }
  : { method: 'POST', headers: { cookie: s.cookie, 'x-haus-session': s.token, origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body) });
const lastOf = (k) => k.split('-').at(-1);

test('a new recovery key counts once its last group is typed back; until then the key on disk is unchanged and no password can be set', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-rk-')); everydayDir(dir);
  const port = 4721, base = `http://127.0.0.1:${port}`;
  let srv = await startServer({ plainAddressForTests: true, port, dir, quiet: true });
  try {
    let me = caller(base, await launch(base, srv.launchSecret));
    let r = await me('/api/recovery-key/create', {});
    assert.equal(r.status, 200);
    const k1 = (await r.json()).recoveryKey;
    assert.equal(hasRecoveryKey(dir), false, 'shown only: nothing on disk yet');
    let p = (await (await me('/api/room')).json()).protection;
    assert.equal(p.recoveryPending, true); assert.equal(p.recoveryConfirmed, false);
    r = await me('/api/home-password/set', { password: PW });
    assert.equal(r.status, 409); assert.equal((await r.json()).code, 'NEED_RECOVERY', 'no password on a key never typed back');
    // the wrong group, then nothing typed: both refused, the key keeps waiting
    assert.equal((await me('/api/recovery-key/confirm', { lastGroup: lastOf(k1) === 'AAAA' ? 'BBBB' : 'AAAA' })).status, 400);
    assert.equal((await me('/api/recovery-key/confirm', {})).status, 400);
    assert.equal(hasRecoveryKey(dir), false);
    r = await me('/api/recovery-key/confirm', { lastGroup: lastOf(k1) });
    assert.equal(r.status, 200);
    p = (await r.json()).protection;
    assert.equal(p.hasRecoveryKey, true); assert.equal(p.recoveryConfirmed, true); assert.equal(p.recoveryPending, false);
    assert.equal(p.recoveryReplacedAt, null, 'a first key replaces nothing');
    // replacing: shown, then the window closes (cancel) or Haus restarts: the first key is untouched and still opens
    const before = readFileSync(join(dir, 'master.key.recovery'));
    r = await me('/api/recovery-key/create', { confirmReplace: true });
    const k2 = (await r.json()).recoveryKey;
    assert.equal((await me('/api/recovery-key/cancel', {})).status, 200);
    assert.equal((await me('/api/recovery-key/confirm', { lastGroup: lastOf(k2) })).status, 409, 'a cancelled key can not be typed back');
    r = await me('/api/recovery-key/create', { confirmReplace: true });
    const k3 = (await r.json()).recoveryKey;
    await srv.close();
    srv = await startServer({ plainAddressForTests: true, port: port + 10, dir, quiet: true });
    me = caller(`http://127.0.0.1:${port + 10}`, await launch(`http://127.0.0.1:${port + 10}`, srv.launchSecret));
    assert.equal((await me('/api/recovery-key/confirm', { lastGroup: lastOf(k3) })).status, 409, 'a restart forgets a key never typed back');
    assert.ok(readFileSync(join(dir, 'master.key.recovery')).equals(before), 'the first key is still the one on disk');
    p = (await (await me('/api/room')).json()).protection;
    assert.equal(p.recoveryConfirmed, true, 'confirmed is kept across a restart');
    // now a password can be set
    assert.equal((await me('/api/home-password/set', { password: PW })).status, 200);
  } finally { await srv.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('replacing a key: the old one keeps working until the new one is typed back, then only the new one works', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-rk2-')); everydayDir(dir);
  const port = 4722, base = `http://127.0.0.1:${port}`;
  let srv = await startServer({ plainAddressForTests: true, port, dir, quiet: true });
  let k1, k2;
  try {
    const me = caller(base, await launch(base, srv.launchSecret));
    k1 = (await (await me('/api/recovery-key/create', {})).json()).recoveryKey;
    assert.equal((await me('/api/recovery-key/confirm', { lastGroup: lastOf(k1) })).status, 200);
    k2 = (await (await me('/api/recovery-key/create', { confirmReplace: true })).json()).recoveryKey;
  } finally { await srv.close(); }
  // Haus closed before k2 was typed back: the folder opens with k1 (the install key file lost, as on a new PC).
  // The install key file is master.key.dpapi on Windows and master.key elsewhere: the server picked the platform's
  // wrapper, so recovery uses the same default wrapper the next start will read.
  const keyFile = join(dir, existsSync(join(dir, 'master.key.dpapi')) ? 'master.key.dpapi' : 'master.key');
  unlinkSync(keyFile);
  const a = recoverInstallKey(dir, k1); a.imk.fill(0);
  assert.ok(existsSync(keyFile));
  const base2 = `http://127.0.0.1:${port + 10}`;
  srv = await startServer({ plainAddressForTests: true, port: port + 10, dir, quiet: true });
  try {
    const me = caller(base2, await launch(base2, srv.launchSecret));
    k2 = (await (await me('/api/recovery-key/create', { confirmReplace: true })).json()).recoveryKey;
    const r = await me('/api/recovery-key/confirm', { lastGroup: ` ${lastOf(k2).toLowerCase()} ` });
    assert.equal(r.status, 200, 'case and spaces are ignored');
    assert.ok((await r.json()).protection.recoveryReplacedAt > 0, 'Home says the old key stopped working');
  } finally { await srv.close(); }
  unlinkSync(keyFile);
  assert.throws(() => recoverInstallKey(dir, k1), /WRONG_RECOVERY_KEY|does not match/);
  const b = recoverInstallKey(dir, k2); b.imk.fill(0);
  rmSync(dir, { recursive: true, force: true });
});

test('a key from before v0.3.4 counts as not typed back; the lock screen tells an empty box apart; a reset with the key counts as typed back', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-rk3-'));
  const port = 4723, base = `http://127.0.0.1:${port}`;
  // what v0.3.3 and older left: a recovery key and a password, and no record of the key being typed back
  let k;
  { const o = openInstallKey(dir); k = createRecoveryKeyFile(dir, o.imk); setHomePassword(dir, o.imk, PW); o.imk.fill(0); }
  const gate = await openHomeGate({ plainAddressForTests: true, port, dir });
  try {
    const lock = caller(base, await launch(base, gate.launchSecret()));
    let r = await lock('/api/unlock', { password: '' });
    assert.equal(r.status, 400); assert.equal((await r.json()).code, 'EMPTY', 'an empty box is not a wrong try');
    r = await lock('/api/unlock', { password: PW });
    assert.equal(r.status, 200);
    const h = caller(base, await launch(base, gate.launchSecret()));
    const p = (await (await h('/api/room')).json()).protection;
    assert.equal(p.hasRecoveryKey, true); assert.equal(p.recoveryConfirmed, false, 'Haus cannot tell whether it was ever seen');
    r = await h('/api/home-password/change', { current: PW, password: 'another long passphrase' });
    assert.equal(r.status, 409); assert.equal((await r.json()).code, 'NEED_RECOVERY');
    assert.equal((await h('/api/lock', {})).status, 200);
    for (let i = 0; i < 50 && !gate.locked(); i++) await new Promise(x => setTimeout(x, 20));
    // the person has the key after all: a reset with it opens Home, sets a new password, and counts as typed back
    const lock2 = caller(base, await launch(base, gate.launchSecret()));
    r = await lock2('/api/unlock-recovery', { recoveryKey: k, password: 'a brand new long passphrase' });
    assert.equal(r.status, 200, await r.clone().text());
    assert.equal(gate.home().room.protection().recoveryConfirmed, true);
  } finally { await gate.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('the lock page lets the person see what they type and says when the box is empty', () => {
  const html = readFileSync(new URL('../ui/lock.html', import.meta.url), 'utf8');
  const js = readFileSync(new URL('../ui/lock.js', import.meta.url), 'utf8');
  assert.match(html, /id="unlock-show"/);
  assert.match(js, /Type your Home password first\./);
  assert.match(js, /'text' : 'password'/);
});

test('review round 1: a shown key is thrown away after 3 wrong groups, and nothing on disk changes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-rk5-')); everydayDir(dir);
  const port = 4724, base = `http://127.0.0.1:${port}`;
  const srv = await startServer({ plainAddressForTests: true, port, dir, quiet: true });
  try {
    const me = caller(base, await launch(base, srv.launchSecret));
    const k = (await (await me('/api/recovery-key/create', {})).json()).recoveryKey;
    const wrong = lastOf(k) === '0000' ? '1111' : '0000';
    assert.equal((await me('/api/recovery-key/confirm', { lastGroup: wrong })).status, 400);
    assert.equal((await me('/api/recovery-key/confirm', { lastGroup: wrong })).status, 400);
    const r = await me('/api/recovery-key/confirm', { lastGroup: wrong });
    assert.equal(r.status, 409); assert.equal((await r.json()).code, 'RECOVERY_DROPPED');
    assert.equal((await me('/api/recovery-key/confirm', { lastGroup: lastOf(k) })).status, 409, 'the right group no longer helps');
    assert.equal(hasRecoveryKey(dir), false);
    const c = await (await me('/api/recovery-key/cancel', {})).json();
    assert.equal(c.dropped, false, 'cancel says nothing was waiting');
  } finally { await srv.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('review round 2: "typed back" belongs to the key file that was typed back; another file in its place does not count', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-rk6-')); everydayDir(dir);
  const port = 4725, base = `http://127.0.0.1:${port}`;
  const srv = await startServer({ plainAddressForTests: true, port, dir, quiet: true });
  try {
    const me = caller(base, await launch(base, srv.launchSecret));
    const k = (await (await me('/api/recovery-key/create', {})).json()).recoveryKey;
    assert.equal((await me('/api/recovery-key/confirm', { lastGroup: lastOf(k) })).status, 200);
    assert.equal(srv.room.recoveryConfirmed(), true);
    const { writeFileSync } = await import('node:fs');
    writeFileSync(join(dir, 'master.key.recovery'), Buffer.alloc(200, 7));
    assert.equal(srv.room.recoveryConfirmed(), false, 'a file swapped in by another program is not the one typed back');
    const r = await me('/api/home-password/set', { password: PW });
    assert.equal(r.status, 409); assert.equal((await r.json()).code, 'NEED_RECOVERY');
  } finally { await srv.close(); rmSync(dir, { recursive: true, force: true }); }
});
