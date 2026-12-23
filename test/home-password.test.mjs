// Home password (#68): the key scheme (seal.ts), the lock gate (homelock.ts) and the AI "locked" answer (hello.ts).
// Revert-to-fail: without the gate, a folder with a password would open Home at start (openInstallKey refuses);
// without the zero-key guard, a late write after a lock would seal room.json with a key of zeros.
import { everydayDir } from './_mask-helper.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  openInstallKey, createRecoveryKeyFile, setHomePassword, unlockWithPassword, turnOffHomePassword, resetHomePasswordWithRecovery,
  recoverInstallKey, hasHomePassword, keyfileWrapper, writeSealedText, readSealedText, SealedStoreError, PASSWORD_KEY_FILE,
} from '../dist/seal.js';
import { openHomeGate } from '../dist/homelock.js';
import { whoAnswers, HOME_LOCKED } from '../dist/hello.js';
import { aiToken } from '../dist/store.js';
import { PasswordTries } from '../dist/tries.js';

const PW = 'correct horse battery staple';
const PW2 = 'another long passphrase here';
const fresh = (t) => mkdtempSync(join(tmpdir(), `haus-pw-${t}-`));
const code = (fn) => { try { fn(); return 'none'; } catch (e) { return e instanceof SealedStoreError ? e.code : String(e); } };

test('#68 key scheme: needs a recovery key; password replaces the plain key file; right, wrong, change, off, reset', () => {
  const dir = fresh('lib');
  try {
    const k = openInstallKey(dir, keyfileWrapper);
    writeSealedText(join(dir, 'room.json'), '{"hello":1}', k.imk, 'room');
    assert.equal(code(() => setHomePassword(dir, k.imk, PW, keyfileWrapper)), 'NEED_RECOVERY');
    const rk = createRecoveryKeyFile(dir, k.imk);
    assert.equal(code(() => setHomePassword(dir, k.imk, 'short', keyfileWrapper)), 'BAD_PASSWORD');
    setHomePassword(dir, k.imk, PW, keyfileWrapper);
    assert.ok(hasHomePassword(dir));
    assert.ok(!existsSync(join(dir, 'master.key')), 'the password-less key file is gone');
    assert.ok(existsSync(join(dir, 'master.key.device')));
    assert.equal(code(() => openInstallKey(dir, keyfileWrapper)), 'HOME_LOCKED', 'no new key is ever made beside a password');
    assert.equal(code(() => unlockWithPassword(dir, 'wrong password, long enough', keyfileWrapper)), 'WRONG_PASSWORD');
    const u = unlockWithPassword(dir, PW, keyfileWrapper);
    assert.ok(u.imk.equals(k.imk)); assert.equal(u.password, true);
    assert.equal(readSealedText(join(dir, 'room.json'), u.imk, 'room').text, '{"hello":1}');
    // the device key alone (a copied folder on Linux) or the password file alone opens nothing without the password
    const blob = readFileSync(join(dir, PASSWORD_KEY_FILE));
    assert.ok(!blob.includes(k.imk), 'install key is not in the password file in plain');
    // change keeps the device key, old password stops working
    const dev = readFileSync(join(dir, 'master.key.device'));
    setHomePassword(dir, u.imk, PW2, keyfileWrapper);
    assert.ok(readFileSync(join(dir, 'master.key.device')).equals(dev));
    assert.equal(code(() => unlockWithPassword(dir, PW, keyfileWrapper)), 'WRONG_PASSWORD');
    assert.ok(unlockWithPassword(dir, PW2, keyfileWrapper).imk.equals(k.imk));
    // forgotten: the recovery key sets a new one
    assert.equal(code(() => resetHomePasswordWithRecovery(dir, '0000-0000-0000-0000-0000-0000-0000-0000', PW, keyfileWrapper)), 'WRONG_RECOVERY_KEY');
    const r = resetHomePasswordWithRecovery(dir, rk, PW, keyfileWrapper);
    assert.ok(r.imk.equals(k.imk));
    assert.ok(unlockWithPassword(dir, PW, keyfileWrapper).imk.equals(k.imk));
    // off: back to the plain key file, password files gone
    turnOffHomePassword(dir, k.imk, keyfileWrapper);
    assert.ok(!hasHomePassword(dir)); assert.ok(!existsSync(join(dir, 'master.key.device')));
    assert.ok(openInstallKey(dir, keyfileWrapper).imk.equals(k.imk));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('#68 a leftover password-less key file is removed at unlock; --recover-key turns the password off', () => {
  const dir = fresh('left');
  try {
    const k = openInstallKey(dir, keyfileWrapper);
    const rk = createRecoveryKeyFile(dir, k.imk);
    setHomePassword(dir, k.imk, PW, keyfileWrapper);
    writeFileSync(join(dir, 'master.key'), k.imk);                 // a set cut short (or an attacker's copy) left it
    unlockWithPassword(dir, PW, keyfileWrapper);
    assert.ok(!existsSync(join(dir, 'master.key')));
    const rec = recoverInstallKey(dir, rk, keyfileWrapper);
    assert.equal(rec.passwordRemoved, true);
    assert.ok(!hasHomePassword(dir));
    assert.ok(openInstallKey(dir, keyfileWrapper).imk.equals(k.imk));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('#68 a closed (zero-filled) install key never writes or reads', () => {
  const dir = fresh('zero');
  try {
    const k = openInstallKey(dir, keyfileWrapper);
    writeSealedText(join(dir, 'room.json'), '{"a":1}', k.imk, 'room');
    const before = readFileSync(join(dir, 'room.json'));
    const closed = Buffer.alloc(32);
    assert.equal(code(() => writeSealedText(join(dir, 'room.json'), '{"a":2}', closed, 'room')), 'KEY_CLOSED');
    assert.ok(readFileSync(join(dir, 'room.json')).equals(before));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('#68 tries: five free, then a growing wait up to 60 s; one at a time', () => {
  let t = 0; const tr = new PasswordTries(() => t);
  for (let i = 0; i < 5; i++) { assert.equal(tr.begin(), null); tr.done(false); }
  assert.equal(tr.wait(), 0);
  assert.equal(tr.begin(), null); assert.match(tr.begin(), /Another try/); tr.done(false);
  assert.equal(tr.wait(), 2000); assert.match(tr.begin(), /Wait 2 seconds/);
  for (let i = 0; i < 10; i++) { t += 61_000; tr.begin(); tr.done(false); }
  assert.equal(tr.wait(), 60_000);
  t += 60_000; assert.equal(tr.begin(), null); tr.done(true); assert.equal(tr.wrongTries(), 0);
});

async function launch(base, secret) {
  const r = await fetch(`${base}/?t=${secret}`, { redirect: 'manual' });
  assert.equal(r.status, 200);
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  const token = /#s=([a-f0-9]+)/.exec(await r.text())?.[1] ?? '';
  return { cookie, token };
}
const post = (base, s, path, body) => fetch(`${base}${path}`, { method: 'POST', headers: { cookie: s.cookie, 'x-haus-session': s.token, origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
const get = (base, s, path) => fetch(`${base}${path}`, { headers: { cookie: s.cookie, 'x-haus-session': s.token } });

test('#68 gate: starts locked, AIs told "Haus is locked", unlock opens Home, Lock now and auto-lock close it again', async () => {
  const dir = fresh('gate');
  const port = 4688, base = `http://127.0.0.1:${port}`;
  let now = Date.now();
  const launches = [];
  // a folder with a password and one message, made with the library directly
  {
    const k = openInstallKey(dir);
    createRecoveryKeyFile(dir, k.imk);
    setHomePassword(dir, k.imk, PW);
    k.imk.fill(0);
  }
  const gate = await openHomeGate({ plainAddressForTests: true, port, dir, onLaunch: (s) => launches.push(s), tickMs: 50, now: () => now });
  try {
    assert.ok(gate.locked());
    assert.equal(launches.at(-1), gate.launchSecret(), 'open-home.html gets the lock page secret');
    // bare GET / and a wrong secret: no cookie
    const bare = await fetch(`${base}/`, { redirect: 'manual' });
    assert.equal(bare.status, 401); assert.equal(bare.headers.get('set-cookie'), null);
    // AI routes: locked, nothing read
    const ai = await fetch(`${base}/ai/ping`, { headers: { authorization: 'Bearer x' } });
    assert.equal(ai.status, 423); assert.equal((await ai.json()).error, HOME_LOCKED);
    assert.equal(await whoAnswers(base, port, 'f'.repeat(64), 'f'.repeat(16)), 'locked');
    assert.equal(await whoAnswers(base, port, aiToken(dir)), 'haus', 'keyless hello still proves this Haus (second start, app window)');
    // through a proxy / tunnel: locked, even with the right launch secret
    const fwd = await fetch(`${base}/?t=${gate.launchSecret()}`, { headers: { 'x-forwarded-for': '203.0.113.9' }, redirect: 'manual' });
    assert.equal(fwd.status, 423); assert.equal(fwd.headers.get('set-cookie'), null);
    // the lock page
    const s = await launch(base, gate.launchSecret());
    assert.ok(s.cookie.startsWith('haus=') && s.token.length === 64);
    const page = await get(base, s, '/');
    assert.equal(page.status, 200); assert.match(await page.text(), /Your Home is locked/);
    assert.equal((await get(base, s, '/api/room')).status, 423);
    // unlock needs the session token and the origin
    assert.equal((await fetch(`${base}/api/unlock`, { method: 'POST', headers: { cookie: s.cookie, origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ password: PW }) })).status, 401);
    assert.equal((await fetch(`${base}/api/unlock`, { method: 'POST', headers: { cookie: s.cookie, 'x-haus-session': s.token, origin: 'http://evil.example', 'content-type': 'application/json' }, body: JSON.stringify({ password: PW }) })).status, 403);
    const wrong = await post(base, s, '/api/unlock', { password: 'not the password at all' });
    assert.equal(wrong.status, 401);
    assert.ok(gate.locked());
    const ok = await post(base, s, '/api/unlock', { password: PW });
    assert.equal(ok.status, 200);
    const { next } = await ok.json();
    assert.ok(!gate.locked());
    assert.equal(next, `/?t=${gate.launchSecret()}`);
    assert.equal(launches.at(-1), gate.home().launchSecret, 'open-home.html now opens Home');
    // Home works with the new launch secret; post a message
    const h = await launch(base, gate.launchSecret());
    const room = await get(base, h, '/api/room');
    assert.equal(room.status, 200);
    const prot = (await room.json()).protection;
    assert.equal(prot.password, true); assert.equal(prot.autoLockMin, 30);
    assert.equal((await post(base, h, '/api/messages', { text: 'kept across a lock' })).status, 200);
    // v0.3.4: a key made outside the confirm step (here by the library, before: by v0.3.3 or older) was never typed back:
    // changing the password waits until a key is (Home says so), and a reset with the key counts as typed back
    const nc = await post(base, h, '/api/home-password/change', { current: PW, password: PW2 });
    assert.equal(nc.status, 409); assert.equal((await nc.json()).code, 'NEED_RECOVERY');
    assert.equal(prot.recoveryConfirmed, false);
    gate.home().room.markRecoveryConfirmed();
    // settings: wrong current password refused; auto-lock choices checked
    assert.equal((await post(base, h, '/api/home-password/change', { current: 'wrong wrong wrong', password: PW2 })).status, 401);
    assert.equal((await post(base, h, '/api/home-password/auto-lock', { minutes: 7 })).status, 400);
    assert.equal((await post(base, h, '/api/home-password/auto-lock', { minutes: 5 })).status, 200);
    // Lock now: Home closes, the key is zero-filled, the same tab sees the lock page
    const imk = gate.home().keyInfo.imk;
    assert.equal((await post(base, h, '/api/lock', {})).status, 200);
    for (let i = 0; i < 50 && !gate.locked(); i++) await new Promise(r => setTimeout(r, 20));
    await new Promise(r => setTimeout(r, 50));
    assert.ok(gate.locked());
    assert.ok(imk.every(b => b === 0), 'install key zero-filled');
    const tab = await get(base, h, '/');
    assert.equal(tab.status, 200); assert.match(await tab.text(), /Your Home is locked/);
    assert.equal((await get(base, h, '/api/room')).status, 423);
    // unlock again from the same tab: the message is still there (nothing written with a closed key)
    const again = await post(base, h, '/api/unlock', { password: PW });
    assert.equal(again.status, 200);
    const h2 = await launch(base, gate.launchSecret());
    const msgs = (await (await get(base, h2, '/api/room')).json()).messages;
    assert.ok(msgs.some(m => m.text === 'kept across a lock'));
    // auto-lock: 5 minutes with no activity from the person
    now += 6 * 60_000;
    for (let i = 0; i < 50 && !gate.locked(); i++) await new Promise(r => setTimeout(r, 20));
    assert.ok(gate.locked(), 'auto-locked');
    // quit from the lock page is the person's
    assert.equal((await post(base, h2, '/api/quit', {})).status, 200);
  } finally {
    await gate.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('#68 gate without a password opens Home at once; Lock now says to set a password first', async () => {
  const dir = fresh('nopw');
  const port = 4689, base = `http://127.0.0.1:${port}`;
  const gate = await openHomeGate({ plainAddressForTests: true, port, dir });
  try {
    assert.ok(!gate.locked());
    const h = await launch(base, gate.launchSecret());
    assert.equal((await get(base, h, '/api/room')).status, 200);
    assert.equal((await post(base, h, '/api/lock', {})).status, 409);
    const set = await post(base, h, '/api/home-password/set', { password: PW });
    assert.equal(set.status, 409, 'needs a recovery key first');
    const made = await post(base, h, '/api/recovery-key/create', {});
    assert.equal(made.status, 200);
    const shown = (await made.json()).recoveryKey;
    assert.equal((await post(base, h, '/api/home-password/set', { password: PW })).status, 409, 'a key shown but not typed back is not enough (v0.3.4)');
    assert.equal((await post(base, h, '/api/recovery-key/confirm', { lastGroup: shown.split('-').at(-1) })).status, 200);
    const set2 = await post(base, h, '/api/home-password/set', { password: PW });
    assert.equal(set2.status, 200);
    assert.equal((await set2.json()).protection.password, true);
    assert.equal((await post(base, h, '/api/home-password/off', { current: 'nope nope nope' })).status, 401);
    assert.equal((await post(base, h, '/api/lock', {})).status, 200);
    for (let i = 0; i < 50 && !gate.locked(); i++) await new Promise(r => setTimeout(r, 20));
    assert.ok(gate.locked());
  } finally {
    await gate.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('#68 Remote Mode with a password: through the tunnel everything is locked; the lock page answers only here', async () => {
  const dir = fresh('remote');
  const port = 4690, base = `http://127.0.0.1:${port}`;
  await everydayDir(dir);   // v0.3.3: web AIs through Remote Mode are an extra
  { const k = openInstallKey(dir); createRecoveryKeyFile(dir, k.imk); setHomePassword(dir, k.imk, PW); k.imk.fill(0); }
  const launches = [];
  const gate = await openHomeGate({ plainAddressForTests: true, port, dir, remote: { publicUrl: 'https://haus.example.test', adminSecret: 'a'.repeat(40) }, onLaunch: (s) => launches.push(s) });
  try {
    assert.ok(gate.locked());
    assert.equal(launches.at(-1), gate.launchSecret(), 'a local launch file leads to the lock page in Remote Mode too');
    const tunnel = { host: 'haus.example.test', 'cf-connecting-ip': '203.0.113.9' };
    for (const path of ['/', '/mcp', '/oauth/authorize', '/remote/login', '/.well-known/oauth-protected-resource']) {
      const r = await fetch(`${base}${path}`, { headers: tunnel, redirect: 'manual' });
      assert.equal(r.status, 423, path);
    }
    assert.equal((await fetch(`${base}/?t=${gate.launchSecret()}`, { headers: tunnel, redirect: 'manual' })).status, 423);
    const s = await launch(base, gate.launchSecret());
    const ok = await post(base, s, '/api/unlock', { password: PW });
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).next, '/', 'Remote Mode: Home asks for the admin passphrase as before');
    assert.equal(launches.at(-1), null, 'no launch file while Remote Mode Home is open');
    const meta = await fetch(`${base}/.well-known/oauth-protected-resource`, { headers: { host: 'haus.example.test' } });
    assert.equal(meta.status, 200, 'after unlock Remote Mode answers through the tunnel');
  } finally {
    await gate.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('#68 review fixes: patina secret opens with a password (M1); a too-short new password keeps the wait (L1); old shared key told "locked" (M2)', async () => {
  const { Room } = await import('../dist/store.js');
  const dir = fresh('fix');
  const port = 4691, base = `http://127.0.0.1:${port}`;
  try {
    const k = openInstallKey(dir, keyfileWrapper);
    createRecoveryKeyFile(dir, k.imk);
    const ki = setHomePassword(dir, k.imk, PW, keyfileWrapper);
    assert.ok(!existsSync(join(dir, 'patina-secret')));
    const room = new Room(dir, ki);
    assert.equal(typeof room.patinaSecret(), 'string', 'no HOME_LOCKED from the patina secret');
    room.flush();
    k.imk.fill(0);
    let t = 0; const tr = new PasswordTries(() => t);
    for (let i = 0; i < 8; i++) { tr.begin(); tr.done(false); }
    const w = tr.wait(); assert.ok(w > 0);
    t += w; assert.equal(tr.begin(), null); tr.cancel();
    assert.equal(tr.wrongTries(), 8, 'cancel keeps the count');
    const gate = await openHomeGate({ plainAddressForTests: true, port, dir });
    try {
      assert.equal(await whoAnswers(base, port, aiToken(dir), '', 4000, { lockedIsLocked: true }), 'locked');
      assert.equal(await whoAnswers(base, port, aiToken(dir)), 'haus');
    } finally { await gate.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('#68 Vigil checks: new PC (device key unreadable) is opened by the recovery key; every set uses a fresh salt and nonce', () => {
  const dir = fresh('newpc');
  try {
    const k = openInstallKey(dir, keyfileWrapper);
    const rk = createRecoveryKeyFile(dir, k.imk);
    setHomePassword(dir, k.imk, PW, keyfileWrapper);
    const a = readFileSync(join(dir, PASSWORD_KEY_FILE));
    setHomePassword(dir, k.imk, PW, keyfileWrapper);
    const b = readFileSync(join(dir, PASSWORD_KEY_FILE));
    const hdr = (x) => JSON.parse(x.subarray(12, 12 + x.readUInt32BE(8)).toString());
    assert.notEqual(hdr(a).kdf.salt, hdr(b).kdf.salt, 'fresh salt each set');
    const off = (x) => 12 + x.readUInt32BE(8);
    assert.ok(!a.subarray(off(a), off(a) + 12).equals(b.subarray(off(b), off(b) + 12)), 'fresh nonce each seal');
    // a new PC / Windows account: the device key can't be opened (here: it is gone)
    rmSync(join(dir, 'master.key.device'));
    assert.equal(code(() => unlockWithPassword(dir, PW, keyfileWrapper)), 'MISSING_DEVICE_KEY', 'the password alone does not open it');
    const r = resetHomePasswordWithRecovery(dir, rk, PW2, keyfileWrapper);
    assert.ok(r.imk.equals(k.imk));
    assert.ok(unlockWithPassword(dir, PW2, keyfileWrapper).imk.equals(k.imk));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
