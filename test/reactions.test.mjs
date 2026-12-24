// Emoji reactions (owner, 2026-12-22). What matters most is what a reaction can't do: approve, wake an AI, spend credit,
// or show that a message for another AI exists. No request here leaves the computer: the send function plays Claude.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../dist/server.js';
import { Room } from '../dist/store.js';
import { RemoteGate } from '../dist/remote.js';
import { splitReply, shownSoFar, buildRoomPrompt, CLAUDE_API_NAME as CLAUDE } from '../dist/claude-api.js';
import { REACTIONS, REACTION_LIMITS, cleanReactions, oneEmoji, reactionWords } from '../dist/reactions.js';
import { autoMintKeys, mintAllTestMasks, everydayDir } from './_mask-helper.mjs';

let port = 4960;
const wait = (ms) => new Promise(r => setTimeout(r, ms));
async function open(dir, reply = () => 'ok') {
  const p = port++, base = `http://127.0.0.1:${p}`, sent = [];
  const srv = autoMintKeys(await startServer({ plainAddressForTests: true, port: p, dir, claudeApiSend: async (_c, req) => { sent.push(req); return { status: 200, body: { content: [{ type: 'text', text: reply(/\[\[haus:([0-9a-f]{12}) /.exec(req.system)?.[1]) }], usage: { input_tokens: 10, output_tokens: 5 } } }; } }));
  const cookie = /haus=[^;]+/.exec((await fetch(`${base}/?t=${srv.launchSecret}`, { redirect: 'manual' })).headers.get('set-cookie'))[0];
  const call = async (path, headers, body) => { const r = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  return { srv, room: srv.room, sent, me: (path, body) => call(path, { cookie, 'x-haus-session': srv.localToken, origin: base }, body), ai: (k) => (path, body) => call(path, { authorization: `Bearer ${k}` }, body) };
}
async function setup(reply) {
  const dir = mkdtempSync(join(tmpdir(), 'haus-react-')); await everydayDir(dir);
  const h = await open(dir, reply), a = h.srv.keys.mint('gemini').key, b = h.srv.keys.mint('other', 'Vesper').key;
  mintAllTestMasks(h.srv);
  return { ...h, dir, a, b, gem: h.ai(a.key), ves: h.ai(b.key), done: async () => { await h.srv.close(); rmSync(dir, { recursive: true, force: true }); } };
}
const signs = (room, id) => (room.message(id).reactions ?? []).map(r => `${r.e}${r.who}`);

test('people and AIs react to each other; each takes back only its own; keys stay out of what an AI is given', async () => {
  const t = await setup();
  try {
    const m = t.room.post(t.b.name, true, 'found it', { key: t.b.id });
    assert.equal((await t.gem('/ai/react', { message: m.id, emoji: '🪨' })).status, 200);
    assert.equal((await t.me('/api/react', { message: m.id, emoji: '🦖' })).status, 200, 'the person may use any one emoji');
    assert.deepEqual(signs(t.room, m.id), [`🪨${t.a.name}`, '🦖you']);
    await t.gem('/ai/react', { message: m.id, emoji: '🪨' }); assert.equal(signs(t.room, m.id).length, 2, 'twice is once');
    await t.ves('/ai/react', { message: m.id, emoji: '🪨', remove: true }); assert.equal(signs(t.room, m.id).length, 2, 'not hers to take back');
    const seen = (await t.ves('/ai/room')).body, got = seen.messages.find(x => x.id === m.id).reactions;
    assert.deepEqual(got, [{ who: t.a.name, e: '🪨' }, { who: 'you', e: '🦖' }]);
    assert.deepEqual(seen.reacted.list.map(r => [r.id, r.who, r.e]), [[m.id, t.a.name, '🪨'], [m.id, 'you', '🦖']]);
    assert.equal((await t.ves('/ai/room')).body.reacted, undefined, 'told once');
    await t.gem('/ai/react', { message: m.id, emoji: '🪨', remove: true }); assert.deepEqual(signs(t.room, m.id), ['🦖you']);
  } finally { await t.done(); }
});

test('a reaction approves nothing: cards and Haus\'s lines take none, and a thumbs up beside a waiting plan leaves it waiting', async () => {
  const t = await setup();
  try {
    const p = (await t.gem('/ai/plans', { title: 'Tidy the notes', steps: ['sort them'] })).body;
    await t.gem('/ai/asks', { question: 'Which?', options: ['a', 'b'] });
    const cards = t.room.messages().filter(m => m.plan || m.ask); assert.equal(cards.length, 2);
    t.room.decide(t.room.propose(t.a.name, 'Another', ['one']).id, false, 'no');
    const line = t.room.messages().find(m => m.sys);
    for (const m of [...cards, line]) for (const f of [() => t.me('/api/react', { message: m.id, emoji: '👍' }), () => t.ves('/ai/react', { message: m.id, emoji: '👍' })]) assert.equal((await f()).status, 400);
    const talk = t.room.post(t.a.name, true, 'may I start on the plan?', { key: t.a.id });
    await t.me('/api/react', { message: talk.id, emoji: '👍' }); await t.ves('/ai/react', { message: talk.id, emoji: '👍' });
    assert.equal(t.room.plan(p.id).state, 'waiting'); assert.equal(t.room.asks()[0].state, 'waiting');
  } finally { await t.done(); }
});

test('an AI at the lowest level may react, as it may talk; that raises nothing it can do', async () => {
  const t = await setup();
  try {
    await t.me('/api/control', { level: 2 }); await t.me(`/api/keys/${t.a.id}`, { limit: 0 });
    assert.equal(t.room.levelFor(t.a.name), 0);
    const m = t.room.post('you', false, 'hi');
    assert.equal((await t.gem('/ai/react', { message: m.id, emoji: '👍' })).status, 200);
    await t.me('/api/react', { message: t.room.post(t.a.name, true, 'may I have more?', { key: t.a.id }).id, emoji: '👍' });
    assert.equal(t.room.levelFor(t.a.name), 0);
  } finally { await t.done(); }
});

test('a reaction wakes no waiting AI, is no news, and asks Claude (API) nothing', async () => {
  const t = await setup();
  try {
    await t.me('/api/models/claude', { read: true, limit: null });
    assert.equal((await t.me('/api/claude/config', { apiKey: 'sk-ant-api03-TEST-reactions-000000000000' })).status, 200); mintAllTestMasks(t.srv);
    const m = t.room.post(t.b.name, true, 'hello', { key: t.b.id });
    await t.ves('/ai/room'); await t.gem('/ai/changes');
    const before = [t.room.lastId(), t.room.lastChange(), t.room.unread(t.b.name).count];
    const w = t.ves('/ai/wait?from=anyone&timeout=1200');
    await wait(150);
    await t.me('/api/react', { message: m.id, emoji: '🎉' }); await t.gem('/ai/react', { message: m.id, emoji: '👀' });
    assert.deepEqual((await w).body.messages, []);
    assert.deepEqual([t.room.lastId(), t.room.lastChange(), t.room.unread(t.b.name).count], before);
    assert.equal(t.sent.length, 0);
  } finally { await t.done(); }
});

test('a message for one AI alone: another can\'t react to it, and can\'t learn from the refusal that it exists', async () => {
  const t = await setup();
  try {
    const m = (await t.me('/api/messages', { text: 'just us', to: 'Vesper' })).body;
    assert.equal((await t.ves('/ai/react', { message: m.id, emoji: '🙏' })).status, 200);
    const hidden = await t.gem('/ai/react', { message: m.id, emoji: '🙏' }), missing = await t.gem('/ai/react', { message: 9999, emoji: '🙏' });
    assert.equal(hidden.status, missing.status); assert.equal(hidden.body.error.replace(String(m.id), 'N'), missing.body.error.replace('9999', 'N'));
    // also when the rest of the request is wrong: what is said first must not tell them apart
    assert.equal((await t.gem('/ai/react', { message: m.id, emoji: 'x' })).body.error.replace(String(m.id), 'N'), missing.body.error.replace('9999', 'N'));
    assert.ok(!JSON.stringify((await t.gem('/ai/room?since=0')).body).includes('🙏'));
  } finally { await t.done(); }
});

test('what may be a reaction: a fixed set for an AI, any one standard emoji for the person, never text', async () => {
  for (const r of REACTIONS) assert.equal(oneEmoji(r.e, true), r.e);
  assert.equal(new Set(REACTIONS.map(r => r.e)).size, REACTIONS.length); assert.equal(new Set(REACTIONS.map(r => r.word)).size, REACTIONS.length);
  // Windows 10 stops at Emoji 12.0. These are the code points Emoji 13 and later added; the page draws the rock itself.
  const newer = /[\u{1F6D6}\u{1F6D7}\u{1F6DC}-\u{1F6DF}\u{1F6FB}\u{1F6FC}\u{1F7F0}\u{1F90C}\u{1F972}\u{1F977}-\u{1F979}\u{1F9A3}\u{1F9A4}\u{1F9AB}-\u{1F9AD}\u{1F9CB}\u{1F9CC}\u{1FA74}-\u{1FA77}\u{1FA7B}\u{1FA7C}\u{1FA83}-\u{1FA8F}\u{1FA96}-\u{1FAFF}]/u;
  assert.deepEqual(REACTIONS.filter(r => newer.test(r.e)).map(r => r.e), ['🪨']);
  assert.equal(oneEmoji('\u2764', true), '❤️', 'a heart without its colour mark');
  assert.equal(oneEmoji('✅', true), undefined); assert.equal(oneEmoji('✅', false), '✅');
  for (const bad of ['', 'ok', '👍👍', '👍 go ahead', '<img>', 'https://x.test', '\u200b', '\u{E0041}', '👍\u{E0041}', 5, null, {}, '1']) for (const ai of [true, false]) assert.equal(oneEmoji(bad, ai), undefined, String(bad));
  const t = await setup();
  try {
    const m = t.room.post('you', false, 'hi');
    for (const e of ['✅', 'approve', undefined]) assert.equal((await t.gem('/ai/react', { message: m.id, emoji: e })).status, 400);
    for (const r of REACTIONS.slice(0, REACTION_LIMITS.perAi)) assert.equal((await t.gem('/ai/react', { message: m.id, emoji: r.e })).status, 200);
    assert.match((await t.gem('/ai/react', { message: m.id, emoji: '🪨' })).body.error, /take one back/);
    await t.me('/api/pause', { paused: true });
    assert.equal((await t.gem('/ai/react', { message: m.id, emoji: '👍', remove: true })).status, 423);
  } finally { await t.done(); }
});

test('the person\'s own emoji reaches an AI as no more than an emoji', async () => {
  assert.equal(reactionWords([{ who: 'you', e: '✅' }, { who: 'you', e: '👍' }], () => 'Sam'), '✅ (just an emoji, not a go-ahead): Sam; 👍 like it: Sam');
});

test('a flood: AIs can\'t crowd the person out, off and on again is not news, and the person can clear one AI\'s after a revoke', async () => {
  const t = await setup();
  let h;
  try {
    const m = t.room.post(t.b.name, true, 'hi', { key: t.b.id }), n = t.room.post('you', false, 'two');
    for (let i = 0; i < REACTION_LIMITS.perMessage; i++) assert.equal(typeof t.room.react(`Bot${i}`, true, n.id, '👍', { key: `k${i}` }), 'object');
    assert.match(t.room.react('One more', true, n.id, '👍', { key: 'k-more' }), /no room/);
    assert.equal((await t.me('/api/react', { message: n.id, emoji: '🪨' })).status, 200);
    const put = (remove) => t.gem('/ai/react', { message: m.id, emoji: '👀', remove });
    await put(false); assert.ok((await t.ves('/ai/room')).body.reacted);
    await put(true); await put(false); assert.equal((await t.ves('/ai/room')).body.reacted, undefined);
    await t.gem('/ai/react', { message: n.id, emoji: '👎' });
    await t.me(`/api/keys/${t.a.id}`, { revoke: true });
    assert.equal((await t.ves('/ai/react', { clear: t.a.id, message: m.id, emoji: '👍' })).status, 200);
    assert.equal(signs(t.room, m.id).length, 2, 'an AI has no way to clear');
    assert.deepEqual((await t.me('/api/react', { clear: t.a.id })).body, { key: t.a.id, cleared: 1 });
    await t.srv.close(); h = await open(t.dir);
    assert.deepEqual(signs(h.room, m.id), ['👍Vesper']); assert.equal(h.room.message(n.id).reactions.length, REACTION_LIMITS.perMessage + 1);
  } finally { await (h?.srv ?? t.srv).close(); rmSync(t.dir, { recursive: true, force: true }); }
});

test('kept across a restart, a rename and a new connection under an old name; a file with odd reactions is cleaned', async () => {
  const t = await setup();
  let h;
  try {
    const m = t.room.post('you', false, 'hi');
    for (const e of ['👍', '🎉', '👀']) await t.gem('/ai/react', { message: m.id, emoji: e });
    await t.srv.close(); h = await open(t.dir);
    assert.equal(signs(h.room, m.id).length, 3);
    assert.equal((await h.ai(t.a.key)('/ai/react', { message: m.id, emoji: '🪨' })).status, 400, 'the limit stands after a restart');
    await h.me(`/api/keys/${t.a.id}`, { rename: 'Vigil' }); assert.ok(signs(h.room, m.id).every(s => s.endsWith('Vigil')));
    await h.me(`/api/keys/${t.a.id}`, { revoke: true });
    h.room.react('Vigil', true, m.id, '👍', { remove: true, key: 'another-connection' });
    assert.equal(signs(h.room, m.id).length, 3, 'another connection of that name can\'t take them back');
  } finally { await (h?.srv ?? t.srv).close(); rmSync(t.dir, { recursive: true, force: true }); }
  const good = { who: 'Vesper', ai: true, e: '👍', at: 5, key: 'k' };
  assert.deepEqual(cleanReactions([good, good, { ...good, e: 'sign it' }, { ...good, e: '✅' }, { ...good, key: undefined, e: '🎉' }, { ...good, at: 'x', e: '👀' }, { who: 'you', ai: true, e: '👍', at: 1, key: 'k2' }, null, 'x', { who: 'you', ai: false, e: '🦖', at: 7, more: 'text' }]),
    [good, { who: 'you', ai: false, e: '🦖', at: 7 }]);
  assert.deepEqual(cleanReactions('x'), []);
});

test('an odd time or name in the file can\'t silence later reactions or pose as someone', () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-react-')), far = Number.MAX_SAFE_INTEGER, r = (who, e, at = 5, key = 'k0') => ({ who, ai: true, e, at, key });
  try {
    writeFileSync(join(dir, 'room.json'), JSON.stringify({ v: 1, plans: [], next: 2, seen: [{ ai: 'Vesper', id: 0, rx: far }], messages: [{ id: 1, who: 'Vesper', ai: true, text: 'hi', at: 1, key: 'kv',
      reactions: [r('Old', '👍', far), r('Ev\u202Eil\u200B', '👎', 5, 'k1'), r('You', '🎉', 5, 'k2'), r('haus', '🎉', 5, 'k3'), r('Long', '🎉', 5, 'k'.repeat(10_000))] }] }));
    const room = new Room(dir), told = () => { const x = room.reactedTo('Vesper', 'kv'); room.toldReactions('Vesper', x.upTo); return x.list.map(y => y.e); };
    assert.deepEqual(signs(room, 1), ['👍Old']); told();
    room.react('G', true, 1, '🎉', { key: 'kg' }); assert.deepEqual(told(), ['🎉']);
    room.react('G', true, 1, '🙏', { key: 'kg' }); assert.deepEqual(told(), ['🙏']);
    // Taken back before the author saw it, put back later: still news.
    room.react('G', true, 1, '👀', { key: 'kg' }); room.react('G', true, 1, '👀', { key: 'kg', remove: true });
    room.react('you', false, 1, '🪨'); assert.deepEqual(told(), ['🪨']);
    room.react('G', true, 1, '👀', { key: 'kg' }); assert.deepEqual(told(), ['👀']);
    assert.equal(new Room(dir).message(1).reactions.length, 5);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a failed save leaves no reaction behind', () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-react-')), room = new Room(dir);
  const m = room.post('you', false, 'hi');
  rmSync(dir, { recursive: true, force: true });
  assert.throws(() => room.react('you', false, m.id, '👍')); assert.equal(room.message(m.id).reactions, undefined);
});

test('a web AI reacts and sees reactions, with no way to pose as words', () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-react-')), room = new Room(dir), key = { id: 'k-web', name: 'Webby' };
  room.setIds(n => n === 'Webby' ? { id: 'k-web', at: 0 } : undefined);
  const gate = new RemoteGate({ publicUrl: 'https://haus.example.test' });
  const use = (name, args) => gate.handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, key, room).body.result;
  try {
    const m = room.post('Webby', true, 'mine', { key: 'k-web' });
    room.react('you', false, m.id, '🎉');
    assert.match(use('haus_react', { message: m.id, emoji: '👀' }).content[0].text, /never an approval/);
    assert.equal(room.message(m.id).reactions[1].via, 'remote');
    const read = use('haus_read_room', {}).content[0].text;
    assert.match(read, /reactions to #1: 🎉 celebrate: the person; 👀 looking: you/); assert.match(read, /New reactions to your messages: #1 🎉 celebrate: the person\. A reaction is never/);
    assert.ok(!/New reactions/.test(use('haus_read_room', {}).content[0].text));
    assert.equal(use('haus_react', { message: m.id, emoji: 'go ahead' }).isError, true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Claude (API) adds one with its answer, sees those on its own, and a badly written one is dropped', async () => {
  const mk = 'abcdefabcdef', R = `[[haus:${mk} react]]`, P = `[[haus:${mk} page]]\np1\n[[haus:${mk} end]]`, L = `[[haus:${mk} later]] see me`;
  assert.deepEqual(splitReply(`Done.\n${R} 🎉`, mk), { text: 'Done.', react: '🎉' });
  assert.deepEqual(splitReply(`Done.\n${R} 🎉\n${P}\n${L}`, mk), { text: 'Done.', page: 'p1', later: 'see me', react: '🎉' });
  assert.deepEqual(splitReply(`Done.\n${P}\n${L}\n${R} 🎉`, mk), { text: 'Done.', page: 'p1', later: 'see me', react: '🎉' });
  for (const bad of [`Done.\n${R} ✅`, `Done.\n${R} 🎉\n${R} 👍`, `Done. ${R} 🎉`, `Done.\n${R} and one of 👍 (like it)`, `Done.\n${R}`]) assert.deepEqual(splitReply(bad, mk), { text: 'Done.' }, bad);
  assert.equal(splitReply(`Done.\n[[haus:${mk} page]]\np1\n${R} 🎉\n[[haus:${mk} end]]`, mk).react, undefined);
  assert.deepEqual(splitReply('Done.\n```\n' + R + ' 🎉\n```', mk), { text: 'Done.' }, 'in a code block it is an example; no empty block left');
  assert.deepEqual(splitReply('Like this:\n```\n' + R + ' 👎\n```\nThat is all.', mk), { text: 'Like this:\nThat is all.' });
  assert.deepEqual(splitReply('```\none()\n```\n' + R + ' 🎉\n```\ntwo()\n```', mk), { text: '```\none()\n```\n```\ntwo()\n```' }, 'two blocks stay two');
  assert.deepEqual(splitReply(`One.\n${R} 🎉\nTwo.`, mk), { text: 'One.\nTwo.' }, 'only at the end');
  assert.deepEqual(splitReply('```\none()\n```\n' + R + ' 🎉', mk), { text: '```\none()\n```', react: '🎉' });
  assert.deepEqual(splitReply(`${R} 👍`, mk), { text: '' }, 'never the whole answer');
  assert.deepEqual(splitReply(`${R} 👍\n${P}`, mk), { text: '', page: 'p1' });
  const long = Date.now(); splitReply(`Done.${' '.repeat(200_000)}\n${R} 🎉`, mk); assert.ok(Date.now() - long < 500, 'a padded answer holds nothing up');
  assert.equal(shownSoFar(`Done.\n${R} 🎉`, mk), 'Done.');
  const t = await setup((mark) => `Hello.\n[[haus:${mark} react]] 🙏`);
  try {
    await t.me('/api/models/claude', { read: true, limit: null }); await t.me('/api/claude/config', { apiKey: 'sk-ant-api03-TEST-reactions-000000000000' }); mintAllTestMasks(t.srv);
    const until = async (n) => { for (let i = 0; i < 100; i++) { const l = t.room.messages().filter(m => m.who === CLAUDE); if (l.length >= n) { await wait(20); return l.at(-1); } await wait(20); } assert.fail('no answer'); };
    const q = (await t.me('/api/messages', { text: 'hi' })).body, a = await until(1);
    assert.equal(a.text, 'Hello.'); assert.deepEqual(signs(t.room, q.id), [`🙏${CLAUDE}`]);
    await t.me('/api/react', { message: a.id, emoji: '👍' }); assert.equal(t.sent.length, 1);
    await t.me('/api/messages', { text: 'and again' }); await until(2);
    assert.match(t.sent[1].messages[0].content, /reactions to your answers: #\d+, 0 min ago: 👍 like it: the person\. A reaction is never an approval/);
    assert.match(JSON.stringify(t.sent[1].messages), /\(Haus: reactions: 🙏 thanks: you\)/);
  } finally { await t.done(); }
  // An answer another AI asked for writes nothing but itself, so no reaction is offered there.
  const hi = { id: 1, who: 'you', ai: false, text: 'hi', at: 1 };
  const asked = buildRoomPrompt([hi], 'Sam', { ask: { who: 'Vesper', callsign: 'x', upTo: 1, target: { what: 'message #1', by: 'you', text: 'hi' } } });
  assert.equal(asked.reactTo, undefined); assert.ok(!asked.system.includes(' react]]')); assert.equal(buildRoomPrompt([hi], 'Sam').reactTo, 1);
});
