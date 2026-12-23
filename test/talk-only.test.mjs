// v0.5.0: every newly connected AI starts on the lowest step, "read and talk only", and stays there until the
// person raises it (owner, 2026-12-19: "start lower, or read no matter what"; his card of 2026-12-22: "Read and talk
// only"). Checked here by what Haus does, in Institution mode (the default) and in Everyday mode:
//   - a new connection, made by any Connect action or for a web AI, has the step in the same write as its key
//   - on it Haus answers every read and takes a message in the room; every other call is refused and changes nothing,
//     also a call to a route or a web tool that does not exist yet
//   - only the person's own route raises it, with the Home password when one is set; lowering never asks
//   - it is still there after Haus is stopped and started from its files, and after Lock and Unlock, also on a full disk
//   - connections from before v0.5.0 keep the level they had
// Limits, said plainly: Haus limits only what an AI does through Haus. What an AI app does on the computer by itself
// never passes here, on this step or on any other.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../dist/server.js';
import { openHomeGate } from '../dist/homelock.js';
import { openInstallKey, createRecoveryKeyFile, setHomePassword } from '../dist/seal.js';
import { Room, TALK_ONLY, TALK_ONLY_REFUSED } from '../dist/store.js';
import { AiKeys } from '../dist/keys.js';
import { RemoteGate, TALK_ONLY_MCP_TOOLS } from '../dist/remote.js';
import { canText, CAN_BUDGET, CAN_TOOLS, TALK_ONLY_TOOLS } from '../dist/can.js';
import { mintTestMask, mintAllTestMasks, typeBackKey } from './_mask-helper.mjs';

const SRC = (f) => readFileSync(fileURLToPath(new URL(`../src/${f}`, import.meta.url)), 'utf8');
const tmp = () => mkdtempSync(join(tmpdir(), 'haus-talk-only-')), wipe = (d) => rmSync(d, { recursive: true, force: true });
let port = 4930;

async function open(base, secret) {
  const r = await fetch(`${base}/?t=${secret}`, { redirect: 'manual' });
  return { cookie: String(r.headers.get('set-cookie') ?? '').split(';')[0], tok: /#s=([a-f0-9]{64})/.exec(await r.text())?.[1] ?? '' };
}
const person = (base, s) => (path, body) => fetch(`${base}${path}`, body === undefined
  ? { headers: { cookie: s.cookie, 'x-haus-session': s.tok } }
  : { method: 'POST', headers: { cookie: s.cookie, 'x-haus-session': s.tok, origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body) });
const aiOf = (base, key) => (path, body) => fetch(`${base}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

/** A Home the person has set up, with one AI connected through the Connect page. Nothing here raises it. */
async function home({ everyday = false, dir = tmp(), p = port++ } = {}) {
  const base = `http://127.0.0.1:${p}`, srv = await startServer({ plainAddressForTests: true, port: p, dir });
  srv.room.ackNoPassword(); if (everyday && !srv.room.modeChosen()) srv.room.setMode('everyday');
  const me = person(base, await open(base, srv.launchSecret));
  const connect = async (name) => {
    assert.equal((await me('/api/models/other', { read: true })).status, 200);
    const r = await me('/api/connect/show', { kind: 'other', name, model: 'other' }); assert.equal(r.status, 200, 'connected');
    const j = await r.json(); mintTestMask(srv, j.ai.id);
    return { ...j.ai, key: j.desktop.mcpServers.haus.env.HAUS_AI_KEY };
  };
  return { srv, dir, p, base, me, connect, close: async () => { await srv.close(); } };
}

// Every POST route an AI has, with a body the route would take from an AI that may use it.
const AI_POSTS = [
  ['/ai/tasks', { title: 'A task from a new AI' }], ['/ai/tasks/1', { status: 'doing' }],
  ['/ai/plans', { title: 'A plan from a new AI', steps: ['one step'] }], ['/ai/plans', { title: 'Dry', steps: ['one'], dry_run: true }], ['/ai/plans/aaaaaaaaaaaa/steps', { step: 1, done: true }],
  ['/ai/notes', { text: 'notes from a new AI' }], ['/ai/asks', { question: 'May I?', options: ['Yes', 'No'] }],
  ['/ai/drafts', { from: 1, to: 1, summary: 's', tasks: [{ title: 't', source: [1] }] }], ['/ai/status', { text: 'working' }],
  ['/ai/friction', { what: 'something was slow' }], ['/ai/handoffs', { to: 'you', text: 'here' }], ['/ai/setup', { control: 4, why: 'more freedom' }],
  ['/ai/name', { name: 'Rook' }], ['/ai/claude', { message: 1 }], ['/ai/route/up', { kind: 'code', evidence: 'failed' }], ['/ai/route/done', { task: 1 }],
  ['/ai/react', { message: 1, emoji: 'x' }], ['/ai/a-route-that-does-not-exist-yet', {}],
];
const AI_GETS = ['/ai/room', '/ai/room?since=0', '/ai/catchup', '/ai/wait?timeout=1000&since=999999', '/ai/can', '/ai/friction', '/ai/ping', '/ai/plans', '/ai/changes', '/ai/route?text=fix%20a%20typo', '/ai/route?task=1&kind=fix', '/ai/search?q=hello', '/ai/tasks', '/ai/notes'];

for (const everyday of [false, true]) {
  test(`${everyday ? 'Everyday' : 'Institution'} mode: a new AI reads and talks, and every other call of its is refused and changes nothing`, async () => {
    const t = await home({ everyday });
    try {
      assert.equal((await t.me('/api/control', { level: 2, confirm: true })).status, 200, 'the level for all is 2: the new AI still starts below 0');
      const k = await t.connect('Scout'), ai = aiOf(t.base, k.key);
      assert.equal(k.cap, TALK_ONLY, 'the Connect page is told the step');
      assert.equal(t.srv.keys.byId(k.id).cap, TALK_ONLY); assert.equal(t.srv.room.talkOnly('Scout'), true); assert.equal(t.srv.room.levelFor('Scout'), 0);
      // It reads: every read route answers.
      assert.equal((await t.me('/api/messages', { text: 'hello Scout' })).status, 200);
      for (const g of AI_GETS) assert.equal((await ai(g)).status, 200, `GET ${g}`);
      const room = await (await ai('/ai/room')).json();
      assert.equal(room.talkOnly, true); assert.equal(room.can.talkOnly, true);
      assert.ok(room.messages.some(m => m.text === 'hello Scout'));
      // It talks: a message, and a reply.
      const said = await ai('/ai/messages', { text: 'hello, I am new here' }); assert.equal(said.status, 200);
      assert.equal((await ai('/ai/messages', { text: 'a reply', reply_to: (await said.json()).id })).status, 200);
      // Everything else is refused, with the reason, and nothing came of it.
      for (const [path, body] of AI_POSTS) {
        const r = await ai(path, body), j = await r.json();
        // In Institution mode the add-on routes do not exist at all: "not found", before anything else is asked.
        if (!everyday && ['/ai/name', '/ai/claude'].includes(path)) { assert.equal(r.status, 404, `POST ${path}`); continue; }
        assert.equal(r.status, 403, `POST ${path}`); assert.equal(j.code, 'talk_only'); assert.equal(j.error, TALK_ONLY_REFUSED);
      }
      const r = t.srv.room;
      assert.equal(r.tasks(true).length, 0, 'no task'); assert.equal(r.handoffs().length, 0, 'no handoff card'); assert.equal(r.plans().length, 0, 'no plan'); assert.equal(r.asks().length, 0, 'no question');
      assert.equal(r.drafts().length, 0, 'no draft'); assert.equal(r.friction(30).length, 0, 'no friction entry'); assert.equal(r.notes('Scout')?.text ?? '', '', 'no notes');
      assert.equal((await (await ai('/ai/room')).json()).here.ais.find(a => a.name === 'Scout').status, undefined, 'no status line'); assert.equal(r.setup(), undefined, 'no setup suggestion');
      // The one read that kept something: asking for a task's routing. On this step nothing is kept, so the task is
      // still open to the AI that takes it (review, 2026-12-23: it used to lock others out of that task's routing).
      { const other = await t.connect('Worker'); assert.equal((await t.me(`/api/keys/${other.id}`, { limit: null })).status, 200);
        const w = aiOf(t.base, other.key); assert.equal((await w('/ai/tasks', { title: 'Fix the typo' })).status, 200);
        assert.equal((await ai('/ai/route?task=1&kind=fix')).status, 200); assert.equal((await w('/ai/route?task=1&kind=fix')).status, 200, 'the new AI\'s question kept nothing'); }
      assert.equal(r.tasks(true).length, 1, 'only the raised AI\'s task');
      assert.equal(t.srv.keys.byId(k.id).name, 'Scout', 'no new name'); assert.equal(r.control(), 2, 'the level for all is as the person set it');
      assert.deepEqual(r.messages(0, 50).filter(m => m.ai).map(m => m.text), ['hello, I am new here', 'a reply'], 'only its two messages are in the room');
    } finally { await t.close(); wipe(t.dir); }
  });
}

test('every POST route the service has for an AI is in the list above (a new route can\'t slip past this test)', () => {
  const s = SRC('server.ts'), from = s.indexOf('// ---- your AI (the Haus tool) ----'), ai = s.slice(from);
  const named = new Set([...ai.matchAll(/req\.method === 'POST' &&[^\n]*?path === '(\/ai\/[a-z/]+)'/g)].map(m => m[1]));
  for (const m of ai.matchAll(/path === '(\/ai\/[a-z/]+)'/g)) if (/POST/.test(ai.slice(ai.lastIndexOf('\n', m.index), m.index))) named.add(m[1]);
  named.delete('/ai/messages');
  assert.ok(named.size >= 12, `found ${named.size} routes`);
  for (const p of named) assert.ok(AI_POSTS.some(([q]) => q === p), `${p} is checked`);
  // And the gate itself names one route only, and stands before every POST route.
  const gate = ai.indexOf("req.method === 'POST' && path !== '/ai/messages' && room.talkOnly(me)");
  assert.ok(gate > 0, 'one gate');
  const firstPost = Math.min(...[...ai.matchAll(/if \(req\.method === 'POST' && (?:!verified && \()?path === '\/ai\//g)].map(m => m.index));
  assert.ok(gate < firstPost, 'the gate comes before the first POST route');
  for (const re of [/\/\^\\\/ai\\\/plans\\\/\(\[\^\/\]\+\)\\\/steps\$\/\.exec\(path\)/, /\/\^\\\/ai\\\/tasks\\\/\(\\d\{1,9\}\)\$\/\.exec\(path\)/]) { const at = ai.search(re); assert.ok(at > gate, 'the gate comes before the routes matched by a pattern'); }
});

test('only the person raises it: their own route, the Home password when one is set; lowering never asks; the AI has no route to it', async () => {
  const t = await home();
  try {
    const k = await t.connect('Scout'), ai = aiOf(t.base, k.key);
    assert.equal((await (await ai('/ai/room')).json()).canNews, 'first');
    // No AI route reaches the person's routes.
    assert.equal((await ai(`/api/keys/${k.id}`, { limit: null })).status, 401);
    assert.equal(t.srv.keys.byId(k.id).cap, TALK_ONLY);
    { const made = await t.me('/api/recovery-key/create', {}); assert.equal(made.status, 200); assert.equal((await typeBackKey(t.me, made)).status, 200); }
    const PW = 'correct horse battery staple'; assert.equal((await t.me('/api/home-password/set', { password: PW })).status, 200);
    for (const limit of [0, 2, null]) {
      const r = await t.me(`/api/keys/${k.id}`, { limit }); assert.equal(r.status, 403, `raising to ${limit} asks`); assert.equal((await r.json()).code, 'password_required');
      assert.equal(t.srv.keys.byId(k.id).cap, TALK_ONLY); assert.equal((await ai('/ai/tasks', { title: 'x' })).status, 403);
    }
    assert.equal((await t.me(`/api/keys/${k.id}`, { limit: 0, password: PW })).status, 200);
    assert.equal(t.srv.keys.byId(k.id).cap, 0); assert.equal(t.srv.room.talkOnly('Scout'), false);
    assert.equal((await ai('/ai/tasks', { title: 'now it may' })).status, 200, 'raised: a task goes on the board');
    const can = (await (await ai('/ai/room')).json()); assert.equal(can.talkOnly, undefined); assert.equal(can.canNews, 'changed', 'and the AI is told that it changed');
    // Back down: no password asked, and at once.
    assert.equal((await t.me(`/api/keys/${k.id}`, { limit: TALK_ONLY })).status, 200, 'lowering never asks');
    assert.equal((await ai('/ai/tasks', { title: 'no more' })).status, 403);
    assert.equal((await ai('/ai/messages', { text: 'still talking' })).status, 200);
    const log = t.srv.room.permissionsLog(100);
    assert.ok(log.some(e => e.perm === 'ai_connect' && /read and talk only/.test(e.to)), 'the connect entry says where it started');
    assert.ok(log.some(e => e.perm === 'ai_limit' && e.from === 'read and talk only' && e.to === 'at most level 0'), 'the raise is in the permission log in words');
  } finally { await t.close(); wipe(t.dir); }
});

test('a model card never raises a new AI: not when it is connected from the card, not when the card\'s limit changes', async () => {
  const t = await home({ everyday: true });
  try {
    assert.equal((await t.me('/api/models/claude', { read: true, limit: 2 })).status, 200);
    const first = (await (await t.me('/api/connect/show', { kind: 'claude-code', model: 'claude' })).json()).ai;
    assert.equal(first.cap, TALK_ONLY);
    assert.equal((await t.me('/api/models/claude', { read: true, limit: 3 })).status, 200);
    assert.equal(t.srv.keys.byId(first.id).cap, TALK_ONLY, 'a looser card left it alone');
    assert.equal((await t.me('/api/models/claude', { read: true, limit: null })).status, 200);
    assert.equal(t.srv.keys.byId(first.id).cap, TALK_ONLY, 'a card with no limit left it alone');
    // Connecting the same app again hands back the same connection, as it is.
    const again = await (await t.me('/api/connect/show', { kind: 'claude-code', model: 'claude' })).json();
    assert.equal(again.reused, true); assert.equal(again.ai.cap, TALK_ONLY);
  } finally { await t.close(); wipe(t.dir); }
});

test('it is saved with the key: still there after Haus stops and starts from its files, and a revoked AI connected again starts over', async () => {
  const t = await home();
  let k, k2;
  try { k = await t.connect('Scout'); k2 = await t.connect('Rook'); assert.equal((await t.me(`/api/keys/${k2.id}`, { limit: 1 })).status, 200); } finally { await t.close(); }
  // What is on disk, read by a fresh key store: nothing in memory is carried over.
  { const kk = openInstallKey(t.dir), keys = new AiKeys(t.dir, kk); assert.deepEqual(keys.list().map(x => [x.name, x.cap]), [['Scout', TALK_ONLY], ['Rook', 1]]); keys.close?.(); kk.imk.fill(0); }
  const u = await home({ dir: t.dir });
  try {
    assert.equal(u.srv.keys.byId(k.id).cap, TALK_ONLY);
    const ai = aiOf(u.base, k.key);
    assert.equal((await ai('/ai/room')).status, 200); assert.equal((await ai('/ai/messages', { text: 'back' })).status, 200);
    assert.equal((await ai('/ai/tasks', { title: 'after a restart' })).status, 403, 'still refused after the restart');
    assert.equal((await aiOf(u.base, k2.key)('/ai/tasks', { title: 'Rook was raised before the restart' })).status, 200);
    // Revoke Rook and connect an AI again: a new connection, so it starts on the lowest step.
    assert.equal((await u.me(`/api/keys/${k2.id}`, { revoke: true })).status, 200);
    const k3 = await u.connect('Rook 2'); assert.equal(k3.cap, TALK_ONLY);
  } finally { await u.close(); wipe(t.dir); }
});

function noSaving(dir) {
  const real = fs.writeFileSync;
  fs.writeFileSync = (f, ...rest) => { if (String(f).startsWith(dir)) throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }); return real(f, ...rest); };
  syncBuiltinESMExports();
  return () => { fs.writeFileSync = real; syncBuiltinESMExports(); };
}

test('Lock and Unlock keep it; on a full disk a raise is refused, and a lowering holds through Lock and Unlock', async () => {
  const dir = tmp(), p = port++, base = `http://127.0.0.1:${p}`, PW = 'correct horse battery staple';
  { const r = new Room(dir, openInstallKey(dir)); r.setMode('everyday'); r.flush(); }
  { const k = openInstallKey(dir); createRecoveryKeyFile(dir, k.imk); setHomePassword(dir, k.imk, PW); k.imk.fill(0); }
  const gate = await openHomeGate({ plainAddressForTests: true, port: p, dir, serverOpts: {} }); let back = null;
  const call = (path, headers, body) => fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { ...headers, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const sign = async () => { const l = await call(`/?t=${gate.launchSecret()}`, {}); return { cookie: /haus=[^;]+/.exec(l.headers.get('set-cookie'))[0], 'x-haus-session': /#s=([a-f0-9]+)/.exec(await l.text())[1], origin: base }; };
  const unlock = async () => { assert.equal((await call('/api/unlock', await sign(), { password: PW })).status, 200); return sign(); };
  try {
    let me = await unlock();
    const fresh = gate.home().keys.mint('other', 'Fresh').key, old = gate.home().keys.mint('other', 'Old').key; mintAllTestMasks(gate.home());
    assert.equal((await call(`/api/keys/${old.id}`, me, { limit: 2, password: PW })).status, 200);
    const ai = (k) => ({ authorization: `Bearer ${k.key}` });
    // Lock, unlock: the new AI is where it was.
    await gate.lock('test'); me = await unlock();
    assert.deepEqual(gate.home().keys.list().map(k => [k.name, k.cap]), [['Fresh', TALK_ONLY], ['Old', 2]]);
    assert.equal((await call('/ai/tasks', ai(fresh), { title: 'after unlock' })).status, 403);
    assert.equal((await call('/ai/messages', ai(fresh), { text: 'after unlock' })).status, 200);
    // The disk fills. Raising the new AI is refused; lowering the other one holds, through Lock and Unlock too.
    back = noSaving(dir);
    const raise = await call(`/api/keys/${fresh.id}`, me, { limit: null, password: PW }); assert.equal(raise.status, 507, 'a raise is not taken while it can\'t be saved');
    assert.equal(gate.home().keys.byId(fresh.id).cap, TALK_ONLY);
    assert.equal((await call(`/api/keys/${old.id}`, me, { limit: TALK_ONLY })).status, 200, 'lowering is taken, and held');
    assert.equal((await call('/ai/tasks', ai(old), { title: 'lowered on a full disk' })).status, 403);
    await gate.lock('test'); me = await unlock();
    assert.deepEqual(gate.home().keys.list().map(k => [k.name, k.cap]), [['Fresh', TALK_ONLY], ['Old', TALK_ONLY]], 'both hold after Lock and Unlock on a full disk');
    assert.equal((await call('/ai/tasks', ai(old), { title: 'still lowered' })).status, 403);
    back(); back = null;
  } finally { back?.(); await gate.close(); wipe(dir); }
});

test('a stored limit that can\'t be read loads as the lowest step, never as "no limit"', () => {
  for (const bad of [-2, 4, 1.5, '-1', true, {}]) {
    const dir = tmp(), kk = openInstallKey(dir);
    try {
      const keys = new AiKeys(dir, kk), id = keys.mint('other', 'Scout').key.id; keys.flush();
      const real = JSON.parse; let hit = false;
      JSON.parse = (t, ...r) => { const j = real(t, ...r); if (j && Array.isArray(j.keys) && j.keys[0]?.id === id) { j.keys[0].cap = bad; hit = true; } return j; };
      try { assert.equal(new AiKeys(dir, kk).byId(id).cap, TALK_ONLY, `cap ${JSON.stringify(bad)}`); } finally { JSON.parse = real; }
      assert.ok(hit, 'the stored value was the bad one');
    } finally { kk.imk.fill(0); wipe(dir); }
  }
});

test('connections from before v0.5.0 keep the level they had (a key file in the v0.4.3 shape)', async () => {
  const dir = tmp();
  // v0.4.3 wrote a connection with no `cap`, or with the person's limit of 0 to 3. Made here the way v0.4.3 left them.
  { const kk = openInstallKey(dir), keys = new AiKeys(dir, kk); const a = keys.mint('claude-code').key, b = keys.mint('gemini').key; keys.setCap(a.id, null); keys.setCap(b.id, 0); keys.flush(); kk.imk.fill(0); }
  const t = await home({ dir });
  try {
    assert.deepEqual(t.srv.keys.list().map(k => [k.name, k.cap]), [['Claude Code', undefined], ['Gemini', 0]], 'nothing was lowered or raised by the upgrade');
    mintAllTestMasks(t.srv);
    const full = t.srv.keys.byId(t.srv.keys.list()[0].id), ai = aiOf(t.base, full.key);
    assert.equal((await ai('/ai/tasks', { title: 'an AI from before still works' })).status, 200);
    assert.equal((await (await ai('/ai/room')).json()).talkOnly, undefined);
    // A new one connected after the upgrade starts on the lowest step, next to them.
    assert.equal((await t.connect('Newcomer')).cap, TALK_ONLY);
  } finally { await t.close(); wipe(dir); }
});

test('a web AI (Remote Mode) on the lowest step: its reads and haus_post answer, every other tool is refused, also one not built yet', async () => {
  const t = await home({ everyday: true });
  try {
    const m = t.srv.keys.mint('other', 'Web One'); assert.equal(m.key.cap, TALK_ONLY, 'the key a web AI is given starts there too'); mintTestMask(t.srv, m.key.id);
    assert.equal((await t.me('/api/messages', { text: 'hello web' })).status, 200);
    const tool = (name, args = {}) => RemoteGate.prototype.handleMcp.call({}, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, t.srv.keys.byId(m.key.id), t.srv.room).body.result;
    const list = RemoteGate.prototype.handleMcp.call({}, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, t.srv.keys.byId(m.key.id), t.srv.room).body.result.tools.map(x => x.name);
    const read = tool('haus_read_room'); assert.ok(!read.isError); assert.match(read.content[0].text, /hello web/); assert.match(read.content[0].text, /read and talk only for now/);
    assert.ok(!tool('haus_tasks').isError); assert.ok(!tool('haus_notes_read').isError);
    assert.ok(!tool('haus_post', { text: 'hello from the web' }).isError);
    const refused = [...list.filter(n => !TALK_ONLY_MCP_TOOLS.has(n)), 'haus_react', 'haus_a_tool_not_built_yet'];
    assert.ok(refused.includes('haus_task_add') && refused.includes('haus_propose_plan') && refused.includes('haus_notes_write'));
    const args = { haus_task_add: { title: 'web task' }, haus_propose_plan: { title: 'web plan', steps: ['one'] }, haus_notes_write: { text: 'web notes' } };
    for (const n of refused) { const r = tool(n, args[n] ?? {}); assert.equal(r.isError, true, n); assert.equal(r.content[0].text, TALK_ONLY_REFUSED, n); }
    assert.equal(t.srv.room.tasks(true).length, 0); assert.equal(t.srv.room.plans().length, 0); assert.equal(t.srv.room.notes('Web One')?.text ?? '', '');
    // Raised by the person, the same tools work.
    assert.equal((await t.me(`/api/keys/${m.key.id}`, { limit: null })).status, 200);
    assert.ok(!tool('haus_task_add', { title: 'web task' }).isError); assert.equal(t.srv.room.tasks(true).length, 1);
  } finally { await t.close(); wipe(t.dir); }
});

test('what the AI is told on the lowest step is short, true to the gate, and names no tool it can\'t use', () => {
  const base = { version: '0.5.0', name: 'Scout', verified: true, named: 'typed', app: '', canName: true, askClaude: true, level: 0, room: 4, cap: TALK_ONLY, talkOnly: true, writes: 30, reads: 120, searches: 20 };
  const text = canText(base);
  assert.ok(Buffer.byteLength(text) <= CAN_BUDGET, `${Buffer.byteLength(text)} bytes`);
  assert.match(text, /"read and talk only"/); assert.match(text, /Only the person raises this/); assert.match(text, /No tool does/);
  const all = Object.values(CAN_TOOLS).flat(), line = text.split('\n').find(l => l.startsWith('Tools you can use'));
  for (const w of all) if (!TALK_ONLY_TOOLS.includes(w)) assert.ok(!new RegExp(`\\b${w}\\b`).test(line), `${w} is not offered`);
  assert.doesNotMatch(text, /choose_name|ask_claude|Level \d of/);
  assert.match(line, /route \(advice only\)/);
  // Every tool it is offered only reads, or posts a message: in the tool's code (the lines of its `case`), the only
  // POST is to /ai/messages. `route` is the exception the text names: its two POSTs are refused by the service.
  const mcp = SRC('mcp.ts'), body = (w) => { const at = mcp.indexOf(`case 'haus_${w}':`); assert.ok(at > 0, w); const next = mcp.indexOf("\n    case '", at + 10), end = mcp.indexOf('\n    default:', at); return mcp.slice(at, next > 0 ? next : end); };
  for (const w of TALK_ONLY_TOOLS) { const posts = [...body(w).matchAll(/call\((['`])([^'`?$]+)[^)]*?method: 'POST'/g)].map(m => m[2]); assert.deepEqual(posts, w === 'post' ? ['/ai/messages'] : w === 'route' ? ['/ai/route/up', '/ai/route/done'] : [], w); }
  assert.ok(body('task_add').includes("method: 'POST'"), 'the check does find a POST where there is one');
});
