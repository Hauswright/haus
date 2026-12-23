// v0.3.2 (owner, 2026-12-17: "can we force an acknowledgement needed to choose on setup?"): no AI connects until the
// person has either set a Home password or said, in plain words, that they understand what having none means.
import { everydayDir, typeBackKey } from './_mask-helper.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../dist/server.js';

async function open(base, secret) {
  const r = await fetch(`${base}/?t=${secret}`, { redirect: 'manual' });
  const cookie = String(r.headers.get('set-cookie') ?? '').split(';')[0];
  const tok = /#s=([a-f0-9]{64})/.exec(await r.text())?.[1] ?? '';
  return { cookie, tok };
}
const person = (base, s) => (path, body) => fetch(`${base}${path}`, body === undefined
  ? { headers: { cookie: s.cookie, 'x-haus-session': s.tok } }
  : { method: 'POST', headers: { cookie: s.cookie, 'x-haus-session': s.tok, origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('no AI connects until the person chooses: a Home password, or "I understand" about having none', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-choice-'));
  const port = 4620, base = `http://127.0.0.1:${port}`;
  const srv = await startServer({ plainAddressForTests: true, port, dir });
  srv.room.setMode('everyday');   // v0.3.3: Claude API (one of the ways below) is an extra
  try {
    const me = person(base, await open(base, srv.launchSecret));
    for (const c of ['claude', 'gemini', 'other']) srv.room.ackModel(c);
    const prot = async () => (await (await me('/api/room')).json()).protection;
    assert.equal((await prot()).homeChoiceMade, false, 'a new Home has not chosen');
    // every way a person connects an AI waits for the choice
    for (const [path, body] of [['/api/connect/show', { kind: 'claude-code' }], ['/api/connect/show', { kind: 'other', name: 'Llama' }],
      ['/api/connect/claude-desktop', { confirm: true, doubleConfirm: true }], ['/api/claude/config', { apiKey: 'sk-ant-test-0000000000' }]]) {
      const r = await me(path, body);
      assert.equal(r.status, 409, `${path} waits`); assert.equal((await r.json()).code, 'HOME_CHOICE');
    }
    assert.equal(srv.keys.list().length, 0, 'nothing was made');
    // an AI can't make the choice for the person
    const ai = await fetch(`${base}/api/home-choice`, { method: 'POST', headers: { authorization: `Bearer ${'a'.repeat(64)}`, 'content-type': 'application/json' }, body: '{"noPassword":true,"understood":true}' });
    assert.notEqual(ai.status, 200);
    // "I understand" has to be said in so many words
    assert.equal((await me('/api/home-choice', { noPassword: true })).status, 400);
    const ok = await me('/api/home-choice', { noPassword: true, understood: true });
    assert.equal(ok.status, 200);
    const p = (await ok.json()).protection; assert.equal(p.homeChoiceMade, true); assert.equal(p.noPasswordAck, true);
    assert.equal((await me('/api/connect/show', { kind: 'claude-code' })).status, 200, 'now it connects');
  } finally { await srv.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('a Home password is the other choice; turning it off asks again', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-choice-pw-'));
  const port = 4621, base = `http://127.0.0.1:${port}`, PW = 'correct horse battery staple';
  const srv = await startServer({ plainAddressForTests: true, port, dir });
  try {
    const me = person(base, await open(base, srv.launchSecret));
    srv.room.ackModel('claude');
    { const made = await me('/api/recovery-key/create', {}); assert.equal(made.status, 200); assert.equal((await typeBackKey(me, made)).status, 200); }
    assert.equal((await me('/api/home-password/set', { password: PW })).status, 200);
    assert.equal((await (await me('/api/room')).json()).protection.homeChoiceMade, true);
    assert.equal((await me('/api/connect/show', { kind: 'claude-code' })).status, 200);
    // the choice made with a password does not carry over once it is off
    assert.equal((await me('/api/home-password/off', { current: PW })).status, 200);
    const p = (await (await me('/api/room')).json()).protection;
    assert.equal(p.password, false); assert.equal(p.homeChoiceMade, false);
    assert.equal((await me('/api/connect/show', { kind: 'gemini' })).status, 409);
    // and an earlier "I understand" is cleared by turning a password off too
    assert.equal((await me('/api/home-choice', { noPassword: true, understood: true })).status, 200);
    assert.equal((await (await me('/api/room')).json()).protection.homeChoiceMade, true);
  } finally { await srv.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('Remote Mode sign-in and a Claude API key given at start wait for the choice too; setting a password clears an old "I understand"', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-choice-more-'));
  const port = 4622, base = `http://127.0.0.1:${port}`, PW = 'correct horse battery staple';
  await everydayDir(dir);   // v0.3.3: Claude API is an extra
  const srv = await startServer({ plainAddressForTests: true, port, dir, anthropicApiKey: 'sk-ant-test-0000000000', remote: { publicUrl: 'https://haus.example.test', adminSecret: 'admin-passphrase-for-home-choice-test-0' } });
  try {
    srv.room.ackModel('claude');
    // a remote AI's code exchange (a new connection) waits; nothing is checked before the choice
    const tok = await fetch(`${base}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'grant_type=authorization_code&code=x&client_id=y&redirect_uri=https%3A%2F%2Fa.example%2Fcb&code_verifier=z' });
    assert.equal(tok.status, 409);
    assert.match(String((await tok.json()).error_description), /First choose how your Home is protected/);
    const src = (await import('node:fs')).readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8');
    assert.match(src, /path === '\/oauth\/authorize'[^]{0,900}!room\.homeChoiceMade\(\)/, 'the consent page waits for the choice too');
    // Claude API with a key from the start: turning it on, and asking it, wait
    assert.equal(srv.claudeApi.configured(), true);
    assert.match(src, /path === '\/api\/claude\/ask'[^]{0,600}!room\.homeChoiceMade\(\)/);
    assert.match(src, /const claudeRefusal = \(\) => \{[^]{0,300}!room\.homeChoiceMade\(\)/);
    assert.match(src, /const claudeTurn = async \([^)]*\) => \{\s*const refused = claudeRefusal\(\);\s*if \(refused\) return refused;/);
  } finally { await srv.close(); rmSync(dir, { recursive: true, force: true }); }
  // turning on through Home, in a local Home
  const dir2 = mkdtempSync(join(tmpdir(), 'haus-choice-api-'));
  const port2 = 4623, base2 = `http://127.0.0.1:${port2}`;
  await everydayDir(dir2);
  const srv2 = await startServer({ plainAddressForTests: true, port: port2, dir: dir2, anthropicApiKey: 'sk-ant-test-0000000000' });
  try {
    srv2.room.ackModel('claude');
    const me = person(base2, await open(base2, srv2.launchSecret));
    let r = await me('/api/claude/config', { enabled: true });
    assert.equal(r.status, 409); assert.equal((await r.json()).code, 'HOME_CHOICE');
    assert.equal((await me('/api/claude/ask', { prompt: 'hello' })).status, 409);
    // "I understand", then a password: the old "I understand" is gone, so a password turned off another way asks again
    assert.equal((await me('/api/home-choice', { noPassword: true, understood: true })).status, 200);
    { const made = await me('/api/recovery-key/create', {}); assert.equal(made.status, 200); assert.equal((await typeBackKey(me, made)).status, 200); }
    assert.equal((await me('/api/home-password/set', { password: PW })).status, 200);
    assert.equal(srv2.room.protection().noPasswordAck, false);
    assert.equal((await me('/api/claude/config', { enabled: true, password: PW })).status, 200, 'with the choice made it turns on');
  } finally { await srv2.close(); rmSync(dir2, { recursive: true, force: true }); }
});
