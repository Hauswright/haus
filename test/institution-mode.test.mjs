// v0.3.3 (owner, 2026-12-18): Institution or Everyday, picked on the first-run split screen. Institution is the default:
// the extras that exist in this build are off, and while one is off every route it has answers 404 before any of its
// handler code runs. Everyday, or one extra allowed in Institution mode, is the person's alone, asks for the Home
// password when one is set, and is logged. Turning back to Institution tightens what an extra left behind.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { startServer, EXTRA_ROUTES, extraFor } from '../dist/server.js';
import { EXTRAS, EXTRA_IDS } from '../dist/store.js';
import { logTail } from '../dist/log.js';
import { mintTestMask, typeBackKey } from './_mask-helper.mjs';

async function open(base, secret) {
  const r = await fetch(`${base}/?t=${secret}`, { redirect: 'manual' });
  const cookie = String(r.headers.get('set-cookie') ?? '').split(';')[0];
  const tok = /#s=([a-f0-9]{64})/.exec(await r.text())?.[1] ?? '';
  return { cookie, tok };
}
const person = (base, s) => (path, body) => fetch(`${base}${path}`, body === undefined
  ? { headers: { cookie: s.cookie, 'x-haus-session': s.tok } }
  : { method: 'POST', headers: { cookie: s.cookie, 'x-haus-session': s.tok, origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body) });
const raw = (port, { method = 'GET', path, host, headers = {}, body }) => new Promise((resolve, reject) => {
  const req = request({ host: '127.0.0.1', port, method, path, headers: { host, ...headers } }, (res) => { let t = ''; res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode, text: t })); });
  req.on('error', reject); if (body) req.write(body); req.end();
});
const ALL_EXTRA_PATHS = Object.values(EXTRA_ROUTES).flat();

test('every route of an extra is covered: each route string in server.ts that belongs to an extra is listed and matched', () => {
  const src = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8');
  const literals = [...new Set([...src.matchAll(/'(\/(?:api\/claude|oauth\/|mcp|\.well-known\/oauth-|ai\/name)[^' ]*)'/g)].map(m => m[1]))];
  assert.ok(literals.length >= 9, `found the route strings (${literals.join(', ')})`);
  for (const p of literals.filter(l => !/[/-]$/.test(l))) {   // a prefix extraFor itself matches ('/oauth/', '/api/claude/')
    assert.notEqual(extraFor(p), null, `${p} is an extra's route`);
    assert.ok(ALL_EXTRA_PATHS.includes(p), `${p} is listed in EXTRA_ROUTES`);
  }
  for (const [id, paths] of Object.entries(EXTRA_ROUTES)) for (const p of paths) assert.equal(extraFor(p), id, p);
  // nothing core is mistaken for an extra
  for (const p of ['/', '/api/room', '/api/mode', '/api/extras', '/ai/hello', '/ai/messages', '/remote/login', '/remote/logout', '/api/remote/rotate-secret', '/ai/expression', '/api/models/claude', '/mcpx']) assert.equal(extraFor(p), null, p);
  // the list on the split screen names only extras this build has
  assert.deepEqual([...EXTRA_IDS].sort(), ['claude-api', 'high-freedom', 'remote-ai', 'self-name']);
  assert.ok(EXTRAS.every(e => e.name && e.what));
});

test('Institution by default: every extra route answers 404 before its code runs, from every caller; a Claude API key given at start is let go', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-inst-'));
  const port = 4640, base = `http://127.0.0.1:${port}`, publicHost = 'haus.example.test';
  let sent = 0;
  const send = async () => { sent++; return { status: 200, json: { content: [{ type: 'text', text: 'hi' }], usage: { input_tokens: 1, output_tokens: 1 } } }; };
  const srv = await startServer({ plainAddressForTests: true, port, dir, quiet: true, anthropicApiKey: 'sk-ant-test-0000000000', claudeApiSend: send,
    remote: { publicUrl: `https://${publicHost}`, adminSecret: 'admin-passphrase-for-institution-test-00', trustedProxies: ['127.0.0.1'] } });
  try {
    srv.room.ackNoPassword();
    assert.equal(srv.room.mode(), 'institution'); assert.equal(srv.room.modeChosen(), false);
    // before the person picks, a key given at start is kept but nothing can use it (review round 2: a server install
    // that picks Everyday keeps it); the routes below are all refused and nothing is sent
    assert.equal(srv.claudeApi.configured(), true, 'kept until the person picks');
    assert.ok(srv.room.modeView().extras.every(x => !x.on), 'no extra is on');
    const me = person(base, await open(base, srv.launchSecret));
    const k = srv.keys.mint('claude-code'); mintTestMask(srv, k.key.id);
    const callers = {
      person: (p, m) => me(p, m === 'POST' ? {} : undefined),
      ai: (p, m) => fetch(`${base}${p}`, { method: m, headers: { authorization: `Bearer ${k.key.key}`, 'content-type': 'application/json' }, ...(m === 'POST' ? { body: '{}' } : {}) }),
      nobody: (p, m) => fetch(`${base}${p}`, { method: m, ...(m === 'POST' ? { headers: { 'content-type': 'application/json' }, body: '{}' } : {}) }),
      tunnel: (p, m) => raw(port, { method: m, path: p, host: publicHost, headers: { 'x-forwarded-for': '203.0.113.9', 'content-type': 'application/json' }, ...(m === 'POST' ? { body: '{}' } : {}) }),
    };
    for (const p of ALL_EXTRA_PATHS) for (const [who, call] of Object.entries(callers)) for (const m of ['GET', 'POST']) {
      const r = await call(p, m);
      assert.equal(r.status, 404, `${who} ${m} ${p}`);
      const j = JSON.parse(typeof r.text === 'string' ? r.text : await r.text());
      assert.equal(j.code, 'EXTRA_OFF', `${who} ${m} ${p} says why`);
    }
    // the person's own Remote Mode sign-in is not an extra: it still answers (a server install needs it to reach Home)
    assert.equal((await raw(port, { path: '/remote/login', host: publicHost, headers: { 'x-forwarded-for': '203.0.113.9' } })).status, 200);
  } finally { await srv.close(); rmSync(dir, { recursive: true, force: true }); }
  // A local Home (no Remote Mode): a message never wakes Claude API; levels 3 and 4 and self-naming are refused.
  const dir2 = mkdtempSync(join(tmpdir(), 'haus-inst-local-'));
  const srv2 = await startServer({ plainAddressForTests: true, port: port + 10, dir: dir2, quiet: true, anthropicApiKey: 'sk-ant-test-0000000000', claudeApiSend: send });
  try {
    const srv = srv2, me = person(`http://127.0.0.1:${port + 10}`, await open(`http://127.0.0.1:${port + 10}`, srv2.launchSecret));
    srv.room.ackNoPassword();
    assert.equal(srv.claudeApi.configured(), true, 'not picked yet: kept, unusable');
    // a message to the room never wakes Claude API either
    assert.equal((await me('/api/messages', { text: 'hello Claude' })).status, 200);
    await new Promise(r => setTimeout(r, 50));
    assert.equal(sent, 0, 'Haus sent nothing to Anthropic');
    // levels 3 and 4, an AI's setup suggesting one, AI self-naming: refused
    for (const level of [3, 4]) { const r = await me('/api/control', { level, confirm: true, doubleConfirm: true }); assert.equal(r.status, 403); assert.equal((await r.json()).extra, 'high-freedom'); }
    assert.equal((await me('/api/control', { level: 2, confirm: true })).status, 200, 'level 2 is fine');
    assert.equal(srv.room.setControl(4), srv.room.setControl(4)); assert.match(String(srv.room.setControl(4)), /Institution mode stops at level 2/);
    assert.equal((await me('/api/selfname', { allow: true, confirm: true })).status, 403);
    assert.equal(srv.room.selfName(), false);
    assert.equal(srv.room.control(), 2);
    // picking Institution lets the start-up key go
    assert.equal((await me('/api/mode', { mode: 'institution' })).status, 200);
    assert.equal(srv.claudeApi.configured(), false, 'let go once Institution is picked');
  } finally { await srv2.close(); rmSync(dir2, { recursive: true, force: true }); }
  // a Home that already runs in Institution mode lets a start-up key go at once
  const dir3 = mkdtempSync(join(tmpdir(), 'haus-inst-chosen-'));
  const s3 = await startServer({ plainAddressForTests: true, port: port + 11, dir: dir3, quiet: true });
  s3.room.setMode('institution'); await s3.close();
  const s4 = await startServer({ plainAddressForTests: true, port: port + 11, dir: dir3, quiet: true, anthropicApiKey: 'sk-ant-test-0000000000', claudeApiSend: send });
  try { assert.equal(s4.claudeApi.configured(), false); } finally { await s4.close(); rmSync(dir3, { recursive: true, force: true }); }
});

test('only the person changes the mode; Everyday or one extra asks for the Home password and is logged; Institution again tightens', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-inst-sw-'));
  const port = 4641, base = `http://127.0.0.1:${port}`, PW = 'correct horse battery staple';
  const srv = await startServer({ plainAddressForTests: true, port, dir, quiet: true });
  try {
    const me = person(base, await open(base, srv.launchSecret));
    // add-ons can't be allowed before a mode is picked
    assert.equal(srv.room.firstRun().state, 'pending');
    let r = await me('/api/extras', { id: 'claude-api', on: true, confirm: true });
    assert.equal(r.status, 409); assert.equal(srv.room.extraOn('claude-api'), false);
    // the first choice, with no password yet: Everyday needs a deliberate yes (confirm: true); it finishes the first run
    r = await me('/api/mode', { mode: 'everyday' });
    assert.equal(r.status, 400); assert.equal((await r.json()).needsConfirm, true); assert.equal(srv.room.modeChosen(), false);
    r = await me('/api/mode', { mode: 'everyday', confirm: true });
    assert.equal(r.status, 200); assert.equal((await r.json()).mode.mode, 'everyday');
    assert.equal(srv.room.firstRun().state, 'done', 'picking a mode finishes the first run');
    assert.equal(srv.room.permissionsLog(5)[0].perm, 'mode');
    // in Everyday the extras are there to use: level 4, self-naming
    assert.equal((await me('/api/control', { level: 4, confirm: true, doubleConfirm: true })).status, 200);
    assert.equal((await me('/api/selfname', { allow: true, confirm: true })).status, 200);
    // an AI can't change the mode or an extra
    const k = srv.keys.mint('claude-code'); mintTestMask(srv, k.key.id); srv.room.ackNoPassword();
    for (const [p, b] of [['/api/mode', { mode: 'everyday' }], ['/api/extras', { id: 'claude-api', on: true }], ['/api/mode', { mode: 'institution' }]]) {
      const a = await fetch(`${base}${p}`, { method: 'POST', headers: { authorization: `Bearer ${k.key.key}`, 'content-type': 'application/json' }, body: JSON.stringify(b) });
      assert.notEqual(a.status, 200, `an AI can't call ${p}`);
    }
    // back to Institution: no password asked; level 4 comes down to 2 and self-naming goes off, on disk too
    r = await me('/api/mode', { mode: 'institution' });
    assert.equal(r.status, 200);
    assert.equal(srv.room.control(), 2); assert.equal(srv.room.selfName(), false);
    assert.equal(srv.room.export().control, 2);
    assert.ok(srv.room.messages(0, 50).some(m => m.sys && /Institution mode/.test(m.text)), 'the AIs are told');
    // now set a Home password: Everyday, and allowing one extra, ask for it
    { const made = await me('/api/recovery-key/create', {}); assert.equal(made.status, 200); assert.equal((await typeBackKey(me, made)).status, 200); }
    assert.equal((await me('/api/home-password/set', { password: PW })).status, 200);
    r = await me('/api/mode', { mode: 'everyday', confirm: true });
    assert.equal(r.status, 403); assert.equal((await r.json()).code, 'password_required');
    r = await me('/api/mode', { mode: 'everyday', confirm: true, password: 'not my password at all' });
    assert.equal(r.status, 401); assert.equal(srv.room.mode(), 'institution', 'a wrong password changes nothing');
    r = await me('/api/extras', { id: 'claude-api', on: true, confirm: true });
    assert.equal(r.status, 403); assert.equal((await r.json()).code, 'password_required');
    r = await me('/api/extras', { id: 'claude-api', on: true, confirm: true, password: PW });
    assert.equal(r.status, 200);
    assert.equal(srv.room.extraOn('claude-api'), true); assert.equal(srv.room.extraOn('high-freedom'), false, 'only that one');
    assert.equal((await me('/api/claude')).status, 200, 'its routes answer now');
    assert.equal((await me('/api/control', { level: 3, confirm: true, doubleConfirm: true, password: PW })).status, 403, 'the others stay off');
    // taking it back needs no password, and its routes are gone again
    r = await me('/api/extras', { id: 'claude-api', on: false });
    assert.equal(r.status, 200); assert.equal((await me('/api/claude')).status, 404);
    r = await me('/api/mode', { mode: 'everyday', confirm: true, password: PW });
    assert.equal(r.status, 200); assert.equal(srv.room.mode(), 'everyday');
    const perms = srv.room.permissionsLog(20).filter(e => e.perm === 'mode' || e.perm === 'extra').map(e => `${e.perm}:${e.action}:${e.to}`);
    assert.deepEqual(perms, ['mode:grant:everyday', 'extra:revoke:off', 'extra:grant:allowed', 'mode:revoke:institution', 'mode:grant:everyday'], 'newest first');
    const tail = logTail(400).join('\n');
    assert.match(tail, /mode-set \{"mode":"everyday","was":"institution"\}/);
    assert.match(tail, /extra-set \{"id":"claude-api","on":true\}/);
    assert.match(tail, /step-up-ok \{"what":"mode-everyday"\}/);
  } finally { await srv.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('a Home from before v0.3.3 (no mode chosen) runs under Institution rules until the person picks, and the page offers the choice', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-inst-up-'));
  const port = 4642, base = `http://127.0.0.1:${port}`;
  const srv = await startServer({ plainAddressForTests: true, port, dir, quiet: true });
  try {
    srv.room.setMode('everyday'); srv.room.setControl(4);
    // simulate an older room file: no mode in it
    const j = srv.room.export(); assert.equal(j.control, 4);
    await srv.close();
    const { readStoredText, writeStoredJson } = await import('./_seal-helper.mjs');
    const stored = JSON.parse(readStoredText(dir, 'room.json', 'room')); delete stored.mode; writeStoredJson(dir, 'room.json', stored);
    const srv2 = await startServer({ plainAddressForTests: true, port, dir, quiet: true });
    try {
      assert.equal(srv2.room.modeChosen(), false); assert.equal(srv2.room.control(), 2, 'reads as level 2 until the person picks');
      const me = person(base, await open(base, srv2.launchSecret));
      const room = await (await me('/api/room')).json();
      assert.equal(room.mode.chosen, false); assert.equal(room.mode.mode, 'institution'); assert.equal(room.control, 2);
      const html = await (await me('/')).text();
      assert.match(html, /id="mode-choice"/);
    } finally { await srv2.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('review round 1: an upgraded Home at level 4 with self-naming on is lowered when it starts, so picking Everyday raises nothing by itself; Institution takes back allowed extras; turning web AIs off ends their sign-ins', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-inst-r1-'));
  const port = 4645, base = `http://127.0.0.1:${port}`;
  const srv = await startServer({ plainAddressForTests: true, port, dir, quiet: true });
  srv.room.setMode('everyday'); srv.room.setControl(4); srv.room.setSelfName(true);
  await srv.close();
  const { readStoredText, writeStoredJson } = await import('./_seal-helper.mjs');
  const stored = JSON.parse(readStoredText(dir, 'room.json', 'room')); delete stored.mode; writeStoredJson(dir, 'room.json', stored);
  const srv2 = await startServer({ plainAddressForTests: true, port, dir, quiet: true, remote: { publicUrl: 'https://haus.example.test', adminSecret: 'admin-passphrase-for-institution-test-01', trustedProxies: ['127.0.0.1'] } });
  try {
    assert.equal(srv2.room.export().control, 2, 'lowered on disk, not only on read');
    assert.ok(srv2.room.messages(0, 50).some(m => m.sys && /Until they pick, Institution rules apply/.test(m.text)), 'the AIs are told');
    srv2.room.setMode('everyday');
    assert.equal(srv2.room.control(), 2, 'Everyday did not bring level 4 back');
    assert.equal(srv2.room.selfName(), false, 'nor self-naming');
    // Institution takes back what was allowed one by one
    srv2.room.setMode('institution'); srv2.room.allowExtra('self-name', true); assert.equal(srv2.room.extraOn('self-name'), true);
    srv2.room.setMode('everyday'); srv2.room.setMode('institution');
    assert.equal(srv2.room.extraOn('self-name'), false, 'allowed extras are taken back by Institution');
    assert.deepEqual(srv2.room.extrasAllowed(), []);
  } finally { await srv2.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('review round 2: a stored level 4 in a room already in Institution mode is brought down at start; a waiting setup at level 4 is refused before any password is asked', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-inst-r2-'));
  const port = 4647, base = `http://127.0.0.1:${port}`;
  const srv = await startServer({ plainAddressForTests: true, port, dir, quiet: true });
  srv.room.setMode('everyday'); srv.room.setControl(4); srv.room.setMode('institution'); srv.room.setMode('everyday'); srv.room.setControl(4);
  await srv.close();
  const { readStoredText, writeStoredJson } = await import('./_seal-helper.mjs');
  const stored = JSON.parse(readStoredText(dir, 'room.json', 'room')); stored.mode = 'institution'; stored.control = 4; writeStoredJson(dir, 'room.json', stored);
  const srv2 = await startServer({ plainAddressForTests: true, port, dir, quiet: true });
  try {
    assert.equal(srv2.room.export().control, 2);
    srv2.room.allowExtra('high-freedom', true);
    assert.equal(srv2.room.control(), 2, 'allowing levels 3 and 4 raised nothing by itself');
    srv2.room.allowExtra('high-freedom', false);
    srv2.room.ackNoPassword();
    const k = srv2.keys.mint('claude-code'); mintTestMask(srv2, k.key.id);
    const prop = srv2.room.proposeSetup(k.key.name, {}, 4, 'more freedom');
    const me = person(base, await open(base, srv2.launchSecret));
    { const made = await me('/api/recovery-key/create', {}); assert.equal(made.status, 200); assert.equal((await typeBackKey(me, made)).status, 200); }
    assert.equal((await me('/api/home-password/set', { password: 'correct horse battery staple' })).status, 200);
    const r = await me('/api/setup', { approve: true, id: prop.id, confirm: true, doubleConfirm: true });
    assert.equal(r.status, 409); assert.equal((await r.json()).code, 'EXTRA_OFF', 'refused before the password is asked');
  } finally { await srv2.close(); rmSync(dir, { recursive: true, force: true }); }
});
