// Home's own address (src/address.ts): each start of Haus makes a new one, and 127.0.0.1:4317 keeps only the door the AI tools use.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, readdirSync, existsSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { at, enter, launchIn, VISIT } from './_at.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'haus-addr-'));
process.env.HAUS_HOME = tmp();
const { startServer, ASSETS } = await import('../dist/server.js');
const { openHomeGate } = await import('../dist/homelock.js');
const { openInstallKey, setHomePassword, createRecoveryKeyFile } = await import('../dist/seal.js');
const { namesStayHere, macKeepsNames, listenHere, pageProof, AddressTaken } = await import('../dist/address.js');
const { renewLaunch, whoAnswers } = await import('../dist/hello.js');
const { aiToken } = await import('../dist/store.js');
const ROOT = fileURLToPath(new URL('..', import.meta.url)), MAIN = join(ROOT, 'dist', 'main.js');
const OWN = /^http:\/\/[a-f0-9]{32}\.localhost:\d+\/$/;
const six = await new Promise(r => { const s = createServer().once('error', () => r(false)).listen(0, '::1', () => s.close(() => r(true))); });

/** At the fixed address every page and every route of the person's gives words only: no way in, no link, no address, no secret. */
async function nothingAt(port, secrets) {
  for (const host of [`127.0.0.1:${port}`, `localhost:${port}`]) for (const path of [...Object.keys(ASSETS), '/api/room', '/api/unlock', '/api/still?nonce=' + 'a'.repeat(32), `/?t=${secrets[1]}`, '/nothing']) for (const method of ['GET', 'POST']) {
    const r = await at(`http://${host}${path}`, { method, headers: { ...VISIT, origin: `http://${host}` } }), where = `${method} ${host}${path}`;
    assert.equal(r.status, 401, where);
    assert.equal(r.headers['clear-site-data'], '"cache", "storage"', where);
    assert.equal(r.headers['set-cookie'], undefined, where); assert.equal(r.headers.location, undefined, where);
    assert.doesNotMatch(r.text, /href|src=|refresh|script|<form/, where);
    for (const s of secrets) assert.ok(s && !(r.text + JSON.stringify(r.headers)).includes(s), where);
  }
}
const parts = (launch) => [new URL(launch).hostname.split('.')[0], new URL(launch).searchParams.get('t')];

test('the library gives Home an address of its own unless a test says otherwise, and nothing Haus runs says so', async () => {
  const srv = await startServer({ port: 5151, dir: tmp() });
  try {
    assert.match(srv.homeUrl, OWN);
    await nothingAt(5151, [parts(srv.homeUrl + '?t=x')[0], srv.launchSecret]);
    assert.equal((await enter(`${srv.homeUrl}?t=${srv.launchSecret}`)).status, 200);
  } finally { await srv.close(); }
  for (const f of readdirSync(join(ROOT, 'src'))) {
    // server.ts and homelock.ts declare it, read it, and the gate hands on what it was given; nothing gives it a value.
    const t = readFileSync(join(ROOT, 'src', f), 'utf8').replace('...(o.plainAddressForTests ? { plainAddressForTests: true } : {})', '');
    assert.doesNotMatch(t, /plainAddressForTests['"\]]*\s*[:=](?!=)/, f);
    if (!['server.ts', 'homelock.ts'].includes(f)) assert.doesNotMatch(t, /plainAddressForTests/, f);
  }
});

test('Home answers at exactly its own address: not on another port, with a dot at the end, in capitals, under an earlier label, or to the tools', async () => {
  const srv = await startServer({ port: 5152, dir: tmp() });
  try {
    const home = new URL(srv.homeUrl), label = home.hostname.split('.')[0];
    const p = await enter(`${srv.homeUrl}?t=${srv.launchSecret}`);
    assert.equal((await p.me('/api/room')).status, 200);
    for (const [host, want] of [[`${label}.localhost.:5152`, 421], [`${label}.localhost`, 421], [`${label}.localhost:5153`, 421], [`${label.toUpperCase()}.localhost:5152`, 421], [`x.${label}.localhost:5152`, 421], [`${'0'.repeat(32)}.localhost:5152`, 401], ['evil.example:5152', 421]]) {
      const r = await at(srv.homeUrl, { headers: { ...p.headers, host } });
      assert.equal(r.status, want, host); assert.ok(!r.text.includes(label), host); assert.doesNotMatch(r.text, /href|refresh/);
      assert.equal(r.headers['clear-site-data'], undefined, 'storage is dropped at the fixed address only: a link elsewhere must not sign the person out');
    }
    // the tools' door is not at Home's address, and the person's session is worth nothing with another Origin
    assert.equal((await at(`${p.base}/ai/hello?nonce=${'a'.repeat(32)}`)).status, 404);
    assert.equal((await at(`${p.base}/launch/renew`, { method: 'POST', headers: { authorization: `Bearer ${aiToken(process.env.HAUS_HOME)}` } })).status, 404);
    for (const origin of ['http://127.0.0.1:5152', 'http://localhost:5152', `http://${label}.localhost:5153`, 'null'])
      assert.equal((await at(p.base + '/api/pause', { method: 'POST', headers: { ...p.headers, origin, 'content-type': 'application/json' }, body: '{"paused":true}' })).status, 403, origin);
  } finally { await srv.close(); }
});

test('the launch secret is spent by a visit only: a request made by a script, or a browser that does not say, gets nothing and spends nothing', async () => {
  const srv = await startServer({ port: 5153, dir: tmp() });
  try {
    const launch = `${srv.homeUrl}?t=${srv.launchSecret}`;
    for (const headers of [{}, { 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' }, { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' }, { 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'document' }]) {
      const r = await at(launch, { headers });
      assert.equal(r.status, 401); assert.equal(r.headers['set-cookie'], undefined); assert.ok(!r.text.includes(srv.localToken));
    }
    assert.equal((await enter(launch)).status, 200);
    assert.equal((await enter(launch)).status, 401, 'and it works once');
  } finally { await srv.close(); }
});

test('a page can tell the Haus that opened it from anything else before it sends a word', async () => {
  const srv = await startServer({ port: 5154, dir: tmp() });
  try {
    const nonce = 'b'.repeat(32), p = await enter(`${srv.homeUrl}?t=${srv.launchSecret}`);
    const r = await at(`${p.base}/api/still?nonce=${nonce}`);       // no cookie, no token
    assert.deepEqual(r.json(), { proof: pageProof(p.token, nonce), locked: false });
    assert.equal((await at(`${p.base}/api/still?nonce=short`)).status, 400);
    srv.renewLaunch();
    assert.notEqual((await at(`${p.base}/api/still?nonce=${nonce}`)).json().proof, pageProof(p.token, nonce), 'a page that was replaced gets no proof');
  } finally { await srv.close(); }
  // Every request of Home's pages goes through that check, no page goes anywhere on a bare answer, and none asks the fixed address.
  for (const f of readdirSync(join(ROOT, 'ui')).filter(f => /\.(js|html|css)$/.test(f))) {
    const t = readFileSync(join(ROOT, 'ui', f), 'utf8');
    if (f !== 'still.js') assert.doesNotMatch(t, /\bfetch\(|localStorage|sessionStorage|XMLHttpRequest|EventSource|sendBeacon/, f);
    assert.doesNotMatch(t, /location\.reload|127\.0\.0\.1:|localhost/, f);
    if (f.endsWith('.js') && f !== 'still.js') assert.match(t, /from '\/still\.js'/, f);
  }
  assert.match(readFileSync(join(ROOT, 'ui/room.js'), 'utf8'), /if \(await still\(\) === 'locked'\) \{ window\.hausLeaving = true; location\.replace\('\/'\); \}/);
});

test('with a Home password: the lock page has the same address before, during and after Unlock and Lock, and the fixed address has nothing', async () => {
  const dir = tmp(); const k = openInstallKey(dir); createRecoveryKeyFile(dir, k.imk); setHomePassword(dir, k.imk, 'a long enough password');
  const launches = [];
  const gate = await openHomeGate({ port: 5155, dir, onLaunch: (s, home) => launches.push(s && `${home}?t=${s}`) });
  try {
    assert.match(gate.homeUrl, OWN); assert.ok(gate.locked());
    await nothingAt(5155, parts(launches.at(-1)));
    const p = await enter(launches.at(-1));
    assert.equal((await p.me('/')).text.includes('id="unlock-form"'), true);
    assert.equal((await p.me('/lock.js')).status, 200); assert.equal((await p.me('/still.js')).status, 200);
    const nonce = 'c'.repeat(32);
    assert.deepEqual((await at(`${p.base}/api/still?nonce=${nonce}`)).json(), { proof: pageProof(p.token, nonce), locked: true });
    const un = await p.me('/api/unlock', { password: 'a long enough password' });
    assert.equal(un.status, 200); assert.ok(!un.text.includes('localhost'));
    const h = await enter(new URL(un.json().next, p.base).href);
    assert.equal(h.base + '/', gate.homeUrl); assert.equal((await h.me('/api/room')).status, 200);
    await nothingAt(5155, [parts(gate.homeUrl + '?t=x')[0], h.token]);
    assert.equal(await gate.lock('test'), true);
    assert.deepEqual((await at(`${h.base}/api/still?nonce=${nonce}`)).json(), { proof: pageProof(h.token, nonce), locked: true }, 'the tab that had Home open can tell it is locked');
    await nothingAt(5155, parts(launches.at(-1)));
    assert.ok(launches.filter(Boolean).every(u => u.startsWith(gate.homeUrl)));
    // asked by the tools' door for a new page: the answer names neither the address nor the secret
    const r = await at('http://127.0.0.1:5155/launch/renew', { method: 'POST', headers: { authorization: `Bearer ${aiToken(dir)}` } });
    assert.equal(r.text, '{"ok":true}');
  } finally { await gate.close(); }
});

const start = (dir, port, args = ['--no-open'], env = {}) => {
  const child = spawn(process.execPath, [MAIN, ...args], { env: { ...process.env, HAUS_HOME: dir, HAUS_PORT: String(port), ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
  const exit = new Promise(r => child.on('exit', r));
  const said = async (re) => { for (let i = 0; i < 160 && !re.test(out); i++) await new Promise(r => setTimeout(r, 50)); assert.match(out, re); };
  return { child, exit, said, out: () => out };
};
test('the real program: a new address at each start, written to the launch file only; the old one is dead; nothing at the fixed address before or after a renew', async () => {
  const dir = tmp(), port = 5156, seen = [];
  for (let run = 0; run < 2; run++) {
    const h = start(dir, port);
    try {
      await h.said(/Your Home is open/);
      const launch = launchIn(dir); assert.ok(launch, 'the launch file leads to Home\'s own address');
      const [label, secret] = parts(launch);
      await nothingAt(port, [label, secret]);
      const p = await enter(launch); assert.equal((await p.me('/api/room')).status, 200);
      if (seen[0]) { const r = await at(`http://${seen[0]}.localhost:${port}/`, { headers: p.headers }); assert.equal(r.status, 401); assert.notEqual(seen[0], label); }
      assert.equal(await renewLaunch(port, aiToken(dir)), true);
      const again = launchIn(dir); assert.equal(parts(again)[0], label); assert.notEqual(again, launch);
      await nothingAt(port, parts(again));
      assert.equal(await whoAnswers(`http://127.0.0.1:${port}`, port, aiToken(dir)), 'haus');
      const told = h.out() + readFileSync(join(dir, 'haus.log'), 'utf8') + (await (await enter(again)).me('/api/diagnostics')).text;
      for (const s of [label, secret]) assert.ok(!told.includes(s), 'neither is printed, logged or in the diagnostics');
      seen.push(label);
    } finally { h.child.kill(); await h.exit; }
  }
});

test('the real program with a Home password: locked from the start, at its own address only', async () => {
  const dir = tmp(), port = 5157, k = openInstallKey(dir); createRecoveryKeyFile(dir, k.imk); setHomePassword(dir, k.imk, 'a long enough password');
  const h = start(dir, port);
  try {
    await h.said(/Your Home is locked/);
    await nothingAt(port, parts(launchIn(dir)));
    const p = await enter(launchIn(dir)), un = await p.me('/api/unlock', { password: 'a long enough password' });
    assert.equal(un.status, 200);
    assert.equal((await (await enter(new URL(un.json().next, p.base).href)).me('/api/room')).status, 200);
  } finally { h.child.kill(); await h.exit; }
});

test('what opens in the browser is the launch file, on the first start and on a second one, never the fixed address', { skip: process.platform === 'win32' && 'the stand-in opener is a shell script' }, async () => {
  const bin = tmp(), opened = join(bin, 'opened.txt'), dir = tmp(), port = 5158;
  for (const name of ['xdg-open', 'open']) { writeFileSync(join(bin, name), `#!/bin/sh\necho "$1" >> "${opened}"\n`); chmodSync(join(bin, name), 0o755); }
  const env = { PATH: `${bin}:${process.env.PATH}` }, lines = async (n) => { for (let i = 0; i < 60 && (!existsSync(opened) || readFileSync(opened, 'utf8').trim().split('\n').length < n); i++) await new Promise(r => setTimeout(r, 50)); return readFileSync(opened, 'utf8').trim().split('\n'); };
  const h = start(dir, port, [], env);
  try {
    await h.said(/Your Home is open/);
    const file = `file://${join(dir, 'open-home.html')}`, first = launchIn(dir);
    assert.deepEqual(await lines(1), [file]);
    const second = start(dir, port, [], env);
    assert.equal(await second.exit, 0); assert.match(second.out(), /Haus is already open/);
    assert.deepEqual(await lines(2), [file, file]); assert.notEqual(launchIn(dir), first);
  } finally { h.child.kill(); await h.exit; }
});

test('both loopback addresses are Haus\'s for the whole run, and a stranger on ::1 stops the start', { skip: !six && 'this computer has no IPv6' }, async () => {
  const dir = tmp(), srv = await startServer({ port: 5159, dir });
  try {
    const p = await enter(`${srv.homeUrl}?t=${srv.launchSecret}`);
    assert.equal((await at(p.base + '/api/room', { headers: p.headers, ip: '::1' })).status, 200);
    assert.equal((await at('http://127.0.0.1:5159/', { ip: '::1' })).status, 401);
    for (const host of ['::1', '127.0.0.1']) await assert.rejects(new Promise((res, rej) => { const s = createServer().once('error', rej).listen({ port: 5159, host }, () => s.close(res)); }), /EADDRINUSE/, host);
  } finally { await srv.close(); }
  await assert.rejects(at('http://127.0.0.1:5159/', { ip: '::1' }), /ECONNREFUSED/, 'and both are free afterwards');
  const stranger = createServer((_q, r) => r.end('hello')); await new Promise(r => stranger.listen({ port: 5160, host: '::1', ipv6Only: true }, r));
  try {
    await assert.rejects(startServer({ port: 5160, dir: tmp() }), AddressTaken);
    await assert.rejects(at('http://127.0.0.1:5160/'), /ECONNREFUSED/, 'nothing is left listening');
    const d = tmp(), h = start(d, 5160);
    assert.equal(await h.exit, 1); assert.match(h.out(), /Another program is using part of Haus's address/); assert.equal(existsSync(join(d, 'open-home.html')), false);
  } finally { await new Promise(r => stranger.close(r)); }
});

test('a program that listens on every address of this computer, while Haus runs, is not what answers at Haus\'s', async () => {
  // Windows lets one do that next to Haus; what counts is who answers on the loopback addresses.
  const dir = tmp(), srv = await startServer({ port: 5162, dir }), other = [];
  try {
    for (const host of ['0.0.0.0', '::']) { const s = createServer((_q, r) => r.end('stranger')); const took = await new Promise(r => { s.once('error', () => r(false)); s.listen({ port: 5162, host }, () => r(true)); }); if (took) other.push(s); }
    console.log(`# ${process.platform}: a stranger could listen beside Haus on ${other.length} of 2 wildcard addresses`);
    const p = await enter(`${srv.homeUrl}?t=${srv.launchSecret}`), nonce = 'd'.repeat(32);
    for (const ip of ['127.0.0.1', ...(six ? ['::1'] : [])]) for (let i = 0; i < 5; i++) assert.equal((await at(`${p.base}/api/still?nonce=${nonce}`, { ip })).json().proof, pageProof(p.token, nonce), ip);
  } finally { for (const s of other) await new Promise(r => { s.close(r); s.closeAllConnections(); }); await srv.close(); }
});

test('only "this computer has no ::1" lets Haus go on without it', async () => {
  // A stand-in for the second listener: every other refusal ends the start and lets go of 127.0.0.1.
  const { Server } = await import('node:net'), real = Server.prototype.listen;
  for (const [code, goes] of [['EADDRNOTAVAIL', true], ['EAFNOSUPPORT', true], ['EADDRINUSE', false], ['EACCES', false], ['EPERM', false]]) {
    Server.prototype.listen = function (...a) { if (a[0]?.host === '::1') { process.nextTick(() => this.emit('error', Object.assign(new Error(code), { code }))); return this; } return real.apply(this, a); };
    const s = createServer((_q, r) => r.end('ok'));
    try {
      if (goes) { await listenHere(s, 5161); assert.equal((await at('http://127.0.0.1:5161/')).text, 'ok'); await new Promise(r => { s.close(r); s.closeAllConnections(); }); }
      else { await assert.rejects(listenHere(s, 5161), AddressTaken, code); assert.equal(s.listening, false); }
    } finally { Server.prototype.listen = real; }
  }
});

test('on a Mac, Home opens only if the system answers names like Home\'s with this computer', async () => {
  const says = (...list) => async (name) => { assert.match(name, /^[a-f0-9]{32}\.localhost$/); return list.map(address => ({ address })); };
  assert.equal(await namesStayHere(says('127.0.0.1')), true); assert.equal(await namesStayHere(says('::1', '127.0.0.1')), true);
  for (const bad of [says('192.0.2.1'), says('127.0.0.1', '192.0.2.1'), says('::ffff:192.0.2.1'), says(), async () => { throw new Error('ENOTFOUND'); }]) assert.equal(await namesStayHere(bad), false);
  // Before macOS 26 the answer comes from the network, so a right one proves nothing.
  for (const [r, yes] of [['24.6.0', false], ['23.0.0', false], ['', false], ['25.0.0', true], ['25.3.0', true], ['26.0.0', true]]) assert.equal(macKeepsNames(r), yes, r);
  const main = readFileSync(join(ROOT, 'src/main.ts'), 'utf8');
  const check = main.indexOf("process.platform === 'darwin' && !remote && !(process.env.HAUS_MAC_TRIAL === '1' && macKeepsNames(release()) && await namesStayHere())");
  assert.ok(check > 0 && check < main.indexOf('gate = await openHomeGate('), 'asked before anything listens or a launch file is written');
});
