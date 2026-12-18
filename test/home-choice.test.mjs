// v0.3.2 (owner, 2026-12-17: "can we force an acknowledgement needed to choose on setup?"): no AI connects until the
// person has either set a Home password or said, in plain words, that they understand what having none means.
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
  const srv = await startServer({ port, dir });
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
  const srv = await startServer({ port, dir });
  try {
    const me = person(base, await open(base, srv.launchSecret));
    srv.room.ackModel('claude');
    assert.equal((await me('/api/recovery-key/create', {})).status, 200);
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
