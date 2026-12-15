// v0.2.10, telling each AI what it can do (owner, 2026-12-13: "inform AI if they have the ability within the app to
// do so"). On an AI's first read of a session, and in the MCP `instructions` when Home is already open, Haus states:
// its name and where the name came from, the level it acts under and what that permits, what needs the person's
// tap, its tools, the caps. Claims tested here:
//   - the text is made from the live state, and what it says is what Haus then does (each level 0 to 4; the vault)
//   - when the level, the name or a limit changes, the next read says so, once
//   - it names every tool the program offers, and for an unverified connection only tools that answer it
//   - it stays under 1200 bytes whatever the names are; the caps in it are the caps in the code
//   - a limit the person puts on one AI is optional, theirs alone, and holds: that AI acts at that level at most
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { createInterface } from 'node:readline';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const first = mkdtempSync(join(tmpdir(), 'haus-can-'));
process.env.HAUS_HOME = first;
const { startServer, LIMITS } = await import('../dist/server.js');
const { STORE, CONTROL_WORDS } = await import('../dist/store.js');
const { canText, CAN_BUDGET, CAN_HEAD, CAN_TOOLS, CAN_UNVERIFIED } = await import('../dist/can.js');
const { TOOL_NAMES, CATCHUP_BUDGET } = await import('../dist/mcp.js');
const { RECONNECT, CAP_MAX } = await import('../dist/keys.js');
const { VERSION } = await import('../dist/version.js');
const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = 4521, B = `http://127.0.0.1:${PORT}`;
let home, dir, cookie, keys = {}, tools = [];

function req(path, { body, headers = {}, method } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const r = request({ host: '127.0.0.1', port: PORT, path, agent: false, method: method ?? (data === undefined ? 'GET' : 'POST'), headers: { ...(data === undefined ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) }), ...headers } }, (res) => {
      let text = ''; res.setEncoding('utf8'); res.on('data', c => { text += c; });
      res.on('end', () => { let json = {}; try { json = JSON.parse(text); } catch { /* not JSON */ } resolve({ status: res.statusCode, json, cookie: String(res.headers['set-cookie'] ?? '').split(';')[0] }); });
    });
    r.on('error', reject); if (data !== undefined) r.write(data); r.end();
  });
}
const me = (path, body) => req(path, { body, headers: { cookie, "x-haus-session": home.localToken, origin: B } });
const ai = (who, path, body, method) => req(path, { body, method, headers: { authorization: `Bearer ${keys[who]}` } });
function tool(key, client = 'some-app') {
  const child = spawn(process.execPath, [MAIN, '--mcp'], { env: { ...process.env, HAUS_HOME: dir, HAUS_PORT: String(PORT), HAUS_AI_KEY: key }, stdio: ['pipe', 'pipe', 'pipe'] });
  const waiting = new Map(); let next = 1;
  createInterface({ input: child.stdout }).on('line', (line) => { const m = JSON.parse(line); waiting.get(m.id)?.(m); waiting.delete(m.id); });
  const ask = (method, params) => new Promise((resolve, reject) => {
    const id = next++, timer = setTimeout(() => reject(new Error(`no answer to ${method}`)), 15000);
    waiting.set(id, (m) => { clearTimeout(timer); resolve(m); });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  const t = { ask, use: async (name, args = {}) => { const r = (await ask('tools/call', { name, arguments: args })).result; return Object.assign(r, { text: r.content[0].text }); },
    stop: () => new Promise((resolve) => { child.on('exit', resolve); child.stdin.end(); }) };
  tools.push(t);
  return ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: client, version: '1' } }).then((init) => Object.assign(t, { instructions: init.result.instructions }));
}
async function open() {
  for (const t of tools.splice(0)) await t.stop();
  await home?.close();
  dir = mkdtempSync(join(tmpdir(), 'haus-can-'));
  home = await startServer({ port: PORT, dir }); for (const c of ['claude', 'gemini', 'other']) home.room.ackModel(c);   // the person has read these model cards (the Connect gate holds without a model too: round 11, Low e)
  cookie = (await req(`/?t=${home.launchSecret}`)).cookie;
  keys = { Claude: home.keys.mint('claude-desktop').key.key, Gemini: home.keys.mint('gemini').key.key };
}
after(async () => { for (const t of tools.splice(0)) await t.stop(); await home?.close(); });
const level = async (n) => assert.equal((await me('/api/control', { level: n, ...(n >= 1 ? { confirm: true } : {}), ...(n >= 3 ? { doubleConfirm: true } : {}) })).json.control, n);
// The part of a read that says what the AI can do: from its heading to the end.
const canPart = (text) => { const i = text.indexOf(CAN_HEAD); return i < 0 ? '' : text.slice(i); };
const idOf = (name) => home.keys.list().find(k => k.name === name).id;
const base = { version: VERSION, name: 'Claude', verified: true, named: 'haus', app: 'Claude Desktop', canName: false, level: 0, room: 0, writes: 30, reads: 120, searches: 10 };
const SAME = /\n\nYour level, tools and caps are as Haus last told you \(level \d; haus_read_room can: true says them again\)\.$/;

test('the first read of a session ends with what the AI can do here: its name and where it came from, its level, the taps, its tools, the caps', async () => {
  await open();
  const claude = await tool(keys.Claude);
  const up = (await claude.use('haus_read_room')).text, can = canPart(up);
  assert.match(up, /^here: /, 'the catch-up still comes first');
  assert.equal(can, canText({ ...base }), 'word for word what the state gives');
  assert.deepEqual(can.split('\n').map(l => l.split(/[ :(]/)[0]), ['What', 'You', 'Level', 'Needs', 'Tools', 'Caps']);
  assert.match(can, new RegExp(`^What you can do here \\(Haus ${VERSION.replace(/\./g, '\\.')}, now\\):\\nYou are Claude: the name Haus gives Claude Desktop, which the person connected\\.\\nLevel 0 of 4, "ask me first" \\(theirs to set\\): ask before you act\\. Every plan and every drafted task waits for the person\\.\\n`));
  assert.match(can, /\nNeeds their own tap: signing a plan, answering your question, approving your setup, their own tasks, and always the vault \(security, permissions\/keys\/connections, money, deleting data, anything outside Haus: flag it with vault\)\. No tool changes the level, the pause or a connection\.\n/);
  assert.match(can, /friction \(what in Haus slowed or confused you; kept on this PC\)/); assert.match(can, /Their decision: ask\./);
  assert.ok(Buffer.byteLength(can) < CAN_BUDGET, `${Buffer.byteLength(can)} bytes`);
  assert.ok(Buffer.byteLength(up) <= CATCHUP_BUDGET + 2 + CAN_BUDGET, 'the catch-up and this together stay small');
  // said once for this connection: the next read, with nothing changed, says one short line in its place (found by
  // an AI using Haus: the block came again and again); a new catch-up does not repeat it either; can: true asks for it
  const next = (await claude.use('haus_read_room')).text;
  assert.equal(canPart(next), ''); assert.match(next, SAME);
  const again = (await claude.use('haus_read_room', { brief: true })).text;
  assert.equal(canPart(again), ''); assert.match(again, SAME);
  assert.equal(canPart((await claude.use('haus_read_room', { can: true })).text), can);
  assert.equal(canPart((await claude.use('haus_read_room', { brief: true, can: true })).text), can);
  // it goes by the connection, not by the tool process: a second tool on the same key (an AI app that starts one
  // for each chat) is not told again; another connection's first read is, whatever kind of read it is
  const second = await tool(keys.Claude);
  assert.equal(canPart((await second.use('haus_read_room')).text), '', 'the same connection, a new tool process: one short line');
  const gemini = await tool(keys.Gemini);
  assert.match(canPart((await gemini.use('haus_read_room', { brief: false })).text), /^What you can do here[^\n]*\nYou are Gemini: /);
  assert.equal(canPart((await gemini.use('haus_read_room', { brief: false })).text), '');
});

test('it matches the state at every level, and Haus then does what the text says', async () => {
  const says = [/ask before you act\. Every plan and every drafted task waits for the person\./, /bring ideas unasked\. Every plan and every drafted task still waits for the person\./,
    /tasks you draft from talk go on the board at once, and they are told\. Plans wait for their signature\./, /as level 2, and your own work is yours to arrange\. Plans wait for their signature\./,
    /act without asking\. Drafted tasks go on the board\. Haus signs a plan for the person at once only if each step is plain work inside Haus \(post, board, notes, drafts; subjects in "quotes"\); dry_run shows its reading\. All else waits\./];
  for (let n = 0; n <= 4; n++) {
    await open(); await level(n);
    const claude = await tool(keys.Claude);
    const can = canPart((await claude.use('haus_read_room')).text);
    assert.ok(can.includes(`Level ${n} of 4, "${CONTROL_WORDS[n]}" (theirs to set): `), `level ${n}: ${can.split('\n')[2]}`);
    assert.match(can, says[n]);
    assert.equal(can.includes('Needs their own tap: a plan Haus can\'t read as work inside Haus,'), n === 4); assert.equal(can.includes('Needs their own tap: signing a plan,'), n < 4);
    assert.equal(home.room.control(), n, 'the level in the text is the level in the room');
    // what it says about drafted tasks is what happens to one
    const line = (await me('/api/messages', { text: 'We should write the changelog.' })).json;
    const d = (await ai('Claude', '/ai/drafts', { from: line.id, to: line.id, tasks: [{ title: 'Write the changelog', source: [line.id] }] })).json;
    assert.equal(d.items[0].state, n >= 2 ? 'accepted' : 'draft', `level ${n}: a drafted task ${n >= 2 ? 'goes on the board at once' : 'waits'}`);
    // what it says about plans is what happens to one; and the vault holds at every level
    const plan = (await ai('Claude', '/ai/plans', { title: 'Tidy the board', steps: ['group the tasks'] })).json;
    assert.equal(plan.state, n === 4 ? 'signed' : 'waiting', `level ${n}: a plan of work inside Haus ${n === 4 ? 'is signed for the person' : 'waits for the signature'}`);
    // "All else waits": a plan Haus can't read as work inside Haus waits at level 4 too, with no vault word in it
    const other = (await ai('Claude', '/ai/plans', { title: 'Tidy the board', steps: ['Reformat the changelog'] })).json;
    assert.deepEqual([other.state, other.vault, other.held.map(h => h.at)], ['waiting', undefined, [1]], `level ${n}: what is not work inside Haus waits`);
    const vault = (await ai('Claude', '/ai/plans', { title: 'Renew the hosting', steps: ['pay the invoice'] })).json;
    assert.equal(vault.state, 'waiting', `level ${n}: the vault waits for the person's own tap`);
  }
});

test('when the level changes, the next read says so, once; and so does a new name', async () => {
  await open();
  const claude = await tool(keys.Claude);
  await claude.use('haus_read_room');
  assert.equal(canPart((await claude.use('haus_read_room')).text), '');
  await level(2);
  const after = (await claude.use('haus_read_room')).text;
  assert.match(after, /\n\nThis changed since Haus last told you\. What you can do here \(Haus v[\d.]+, now\):\n/);
  assert.match(canPart(after), /Level 2 of 4, "act and tell me"/);
  assert.equal(canPart((await claude.use('haus_read_room')).text), '', 'said once');
  // also for an AI whose reads ask for no catch-up: told on its connection's first read, and again when it changes
  const gemini = await tool(keys.Gemini);
  assert.match(canPart((await gemini.use('haus_read_room', { brief: false })).text), /Level 2 of 4/);
  assert.equal(canPart((await gemini.use('haus_read_room', { brief: false })).text), '');
  await level(4);
  assert.match((await gemini.use('haus_read_room', { brief: false })).text, /This changed since Haus last told you\. What you can do here[^\n]*\nYou are Gemini: the name Haus gives Gemini \(Antigravity\), which the person connected\.\nLevel 4 of 4, "full freedom"/);
  assert.match((await claude.use('haus_read_room', { since: 0 })).text, /This changed since Haus last told you\. What you can do here[^]*Level 4 of 4/, 'a read from a point says it too');
  // the person lets AIs name themselves: said; the AI picks a name: said, with where the name came from
  await level(0); await claude.use('haus_read_room');
  assert.ok(!canPart((await claude.use('haus_read_room', { brief: true })).text).includes('choose_name'), 'not offered while the person has not allowed it');
  await me('/api/selfname', { allow: true, confirm: true });
  assert.match(canPart((await claude.use('haus_read_room')).text), /You are Claude: the name Haus gives Claude Desktop, which the person connected\. You may pick your own name, once \(choose_name\)\./);
  await claude.use('haus_choose_name', { name: 'Sol' });
  const named = canPart((await claude.use('haus_read_room')).text);
  assert.match(named, /\nYou are Sol: a name you chose yourself, once \(formerly Claude\)\.\n/); assert.ok(!named.includes('choose_name'), 'the one choice is used');
  // the person renames it
  assert.equal((await me(`/api/keys/${idOf('Sol')}`, { rename: 'Ada' })).status, 200);
  assert.match(canPart((await claude.use('haus_read_room')).text), /\nYou are Ada: the name the person gave you \(formerly Sol\)\.\n/);
  // another AI app, named by the person when they connected it
  keys.Scout = (await me('/api/connect/show', { kind: 'other', name: 'Scout' })).json.desktop.mcpServers.haus.env.HAUS_AI_KEY;
  const scout = await tool(keys.Scout);
  assert.match(canPart((await scout.use('haus_read_room')).text), /\nYou are Scout: the name the person typed when they connected you\. You may pick your own name, once \(choose_name\)\.\n/);
});

test('it names every tool the program offers; an unverified connection is told only tools that answer it, and why', async () => {
  await open();
  const all = Object.values(CAN_TOOLS).flat().map(w => `haus_${w}`);
  assert.deepEqual([...all].sort(), [...TOOL_NAMES].sort(), 'the groups in the text are the tools in the program, no more and no fewer');
  const text = canText({ ...base, canName: true });
  for (const name of TOOL_NAMES) assert.ok(new RegExp(`[ (]${name.slice(5)}[,.;) ]`).test(text), `${name} is named`);
  assert.ok(!canText({ ...base }).includes('choose_name'));
  assert.match(text, /^[^\n]*\n[^\n]*\n[^\n]*\n[^\n]*\nTools \(haus_ \+ word\)\. Read: read_room, wait_for_message, changes, search, route\. Speak: post\. /m);
  // unverified: the tool run with no key (after the person explicitly allows the old shared key)
  await me('/api/legacy', { allow: true, confirm: true, doubleConfirm: true });
  const old = await tool('', 'claude-ai');
  const can = canPart((await old.use('haus_read_room')).text);
  assert.match(can, /\nYou are Claude \(unverified\): the name your app gave, marked by Haus, because this connection has no key of its own\.\n/);
  assert.match(can, /\nTools you can use \(haus_ \+ word\): ([a-z_, ]+)\. The board, notes, questions, drafts, status and plan steps open once the person reconnects you \(Haus, "Connect your AI"\)\.\n/);
  assert.deepEqual(/Tools you can use \(haus_ \+ word\): ([a-z_, ]+)\./.exec(can)[1].split(', '), [...CAN_UNVERIFIED]);
  const line = (await me('/api/messages', { text: 'hello' })).json;
  const plan = (await ai('Gemini', '/ai/plans', { title: 'A plan', steps: ['one'] })).json;
  const args = { haus_post: { text: 'hi' }, haus_propose_plan: { title: 'T', steps: ['s'] }, haus_check_plan: { id: plan.id }, haus_search: { q: 'hello' }, haus_wait_for_message: { seconds: 1 },
    haus_propose_setup: { look: { name: 'Mine' }, control: 0, why: 'x' }, haus_friction: { what: 'x' }, haus_ask: { question: 'Q?', options: ['a', 'b'] }, haus_plan_step: { id: plan.id, step: 1, state: 'done' },
    haus_draft_from_talk: { from: line.id, to: line.id, tasks: [{ title: 't', source: [line.id] }] }, haus_task_add: { title: 't' }, haus_task_update: { id: 1, notes: 'n' }, haus_notes_write: { text: 'n' },
    haus_status: { text: 's' }, haus_choose_name: { name: 'Sol' } };
  for (const name of TOOL_NAMES) {
    const r = await old.use(name, args[name] ?? {});
    const listed = CAN_UNVERIFIED.includes(name.slice(5));
    assert.equal(r.isError === true, !listed, `${name}: ${listed ? 'answers' : 'is refused'} (${r.text.slice(0, 80)})`);
    if (!listed) assert.ok(r.text.includes('unverified') || r.text.includes('reconnect') || name === 'haus_choose_name', `${name} says why: ${r.text.slice(0, 120)}`);
  }
  assert.ok(!canText({ ...base }).includes('unverified'), 'a connection with its own key is never called unverified');
});

test('under 1400 bytes whatever the names are; the caps in it are the caps in the code', () => {
  assert.equal(CAN_BUDGET, 1400);
  let worst = 0;
  for (const name of ['Claude', 'W'.repeat(40), 'Ж'.repeat(40), '\u{1F600}'.repeat(20), '漢'.repeat(40)]) for (const formerly of [undefined, name]) for (const canName of [false, true])
    for (const named of ['haus', 'typed', 'self', 'person', 'said']) for (const app of ['Claude Desktop', 'Claude Code', 'Gemini (Antigravity)', '']) for (let room = 0; room <= 4; room++) for (const cap of [undefined, 0, 1, 2, 3]) {
      const lvl = cap === undefined ? room : Math.min(room, cap);
      const t = canText({ version: 'v0.2.10', name, verified: named !== 'said', named, app, ...(formerly ? { formerly } : {}), canName, level: lvl, room, ...(cap === undefined ? {} : { cap }), writes: 30, reads: 120, searches: 10 });
      const bytes = Buffer.byteLength(t); worst = Math.max(worst, bytes);
      assert.ok(bytes <= CAN_BUDGET, `${bytes} bytes for ${JSON.stringify({ name, formerly: !!formerly, canName, named, app, room, cap })}`);
      assert.equal(t.split('\n').length, 6, 'six lines, whatever a name holds');
    }
  console.log(`      what an AI can do: ${Buffer.byteLength(canText({ ...base }))} bytes as a rule, ${worst} at most (40-character names in any alphabet, a former name, a limit)`);
  const caps = canText({ ...base, writes: LIMITS.aiWritesPerMinute, reads: LIMITS.aiReadsPerMinute, searches: LIMITS.aiSearchesPerMinute }).split('\n').at(-1);
  assert.equal(caps, `Caps: ${LIMITS.aiWritesPerMinute} writes, ${LIMITS.aiReadsPerMinute} reads, ${LIMITS.aiSearchesPerMinute} searches a minute; post ${STORE.maxText} characters; ${STORE.maxPlansWaiting} plans, ${STORE.maxAsksWaiting} questions, ${STORE.maxDraftsWaiting} draft cards waiting; notes ${STORE.maxNotes}; plan ${STORE.maxSteps} steps.`);
  assert.equal(caps, 'Caps: 30 writes, 120 reads, 10 searches a minute; post 8000 characters; 10 plans, 3 questions, 3 draft cards waiting; notes 16000; plan 20 steps.');
  // a name with a new line in it can't add a line of its own (names are plain text already; this is the text's own guard)
  assert.ok(!/\n/.test(canText({ ...base, level: 9 }).split('\n')[2].slice(0, 5)), 'a level out of range is read as the highest');
});

test('a limit on one AI: optional, only the person sets it, and that AI then acts at that level at most', async () => {
  await open();
  assert.equal(CAP_MAX, 3);
  assert.deepEqual(home.keys.list().map(k => k.cap), [undefined, undefined], 'no connection has a limit unless the person sets one');
  await level(4);
  const claude = await tool(keys.Claude);
  assert.match(canPart((await claude.use('haus_read_room')).text), /Level 4 of 4, "full freedom"/);
  const set = await me(`/api/keys/${idOf('Claude')}`, { limit: 1 });
  assert.equal(set.status, 200); assert.equal(set.json.limit, 1); assert.equal(set.json.ais.list.find(k => k.name === 'Claude').cap, 1);
  const can = canPart((await claude.use('haus_read_room')).text);
  assert.match(can, /\nLevel 1 of 4, "suggest" \(theirs to set\): bring ideas unasked\. Every plan and every drafted task still waits for the person\. They set level 4 for all and limit you to 1\.\n/);
  assert.match(can, /Needs their own tap: signing a plan,/);
  // it holds: Claude's plan waits and its draft waits; Gemini, with no limit, is signed for at once
  const mine = (await ai('Claude', '/ai/plans', { title: 'Tidy the board', steps: ['group the tasks'] })).json;
  const theirs = (await ai('Gemini', '/ai/plans', { title: 'Tidy the notes', steps: ['group the notes'] })).json;
  assert.deepEqual([mine.state, mine.control, theirs.state, theirs.control], ['waiting', 1, 'signed', 4]);
  const line = (await me('/api/messages', { text: 'We should write the changelog.' })).json;
  const d = (await ai('Claude', '/ai/drafts', { from: line.id, to: line.id, tasks: [{ title: 'Write the changelog', source: [line.id] }], plan: { title: 'Changelog plan', steps: ['write it'], source: [line.id] } })).json;
  assert.deepEqual([d.items[0].state, d.plan.state, d.control], ['draft', 'draft', 1]);
  // the person accepts the drafted plan: it is put up, and still not signed for them, because the limit is this AI's
  const taken = (await me(`/api/drafts/${d.id}`, { accept: 'all' })).json;
  assert.equal(home.room.plan(taken.plan.plan).state, 'waiting');
  assert.equal((await ai('Claude', '/ai/room')).json.control, 1); assert.equal((await ai('Gemini', '/ai/room')).json.control, 4);
  assert.equal((await ai('Claude', '/ai/catchup')).json.control, 1);
  assert.equal(home.room.autoLog().filter(a => a.by === 'Claude').length, 0, 'nothing was signed or added for Claude');
  // a limit is a ceiling, never a raise: with the level for all at 0, a limit of 3 changes nothing
  await level(0); await me(`/api/keys/${idOf('Claude')}`, { limit: 3 });
  assert.equal((await ai('Claude', '/ai/room')).json.control, 0);
  assert.ok(!canPart((await claude.use('haus_read_room', { brief: true })).text).includes('limit you'), 'a limit above the level for all is not worth a sentence');
  // what is refused, and who may not: a level of 4 or a word; any AI, on its own routes and on the person's
  for (const bad of [4, -1, 1.5, '1', true]) assert.equal((await me(`/api/keys/${idOf('Claude')}`, { limit: bad })).status, 400, `limit ${JSON.stringify(bad)}`);
  assert.equal((await me('/api/keys/0000000000000000', { limit: 1 })).status, 404);
  for (const path of [`/ai/keys/${idOf('Claude')}`, '/ai/limit', '/ai/can', '/ai/cap']) assert.ok([404].includes((await ai('Claude', path, { limit: null, cap: null, level: 4 })).status), path);
  assert.equal((await req(`/api/keys/${idOf('Claude')}`, { body: { limit: null }, headers: { authorization: `Bearer ${keys.Claude}`, origin: B } })).status, 401);
  assert.equal(home.keys.list().find(k => k.name === 'Claude').cap, 3, 'no AI lifted its limit');
  // lifting it: null
  assert.equal((await me(`/api/keys/${idOf('Claude')}`, { limit: null })).json.limit, null);
  assert.equal(home.keys.list().find(k => k.name === 'Claude').cap, undefined);
  // it is kept with the connection across a restart
  await me(`/api/keys/${idOf('Gemini')}`, { limit: 2 });
  await home.close(); home = await startServer({ port: PORT, dir }); cookie = (await req(`/?t=${home.launchSecret}`)).cookie;
  assert.equal(home.keys.list().find(k => k.name === 'Gemini').cap, 2);
  const src = readFileSync(join(ROOT, 'src', 'server.ts'), 'utf8'), aiPart = src.slice(src.indexOf('// ---- your AI (the Haus tool) ----'), src.indexOf('// ---- you, in the browser ----'));
  assert.ok(!aiPart.includes('keys.setCap(') && src.includes('keys.setCap('), 'read from the code: the AI part never sets a limit');
});

test('the MCP instructions say it live when Home is already open, and in general words when it is not; starting the tool opens no Home', async () => {
  await open(); await level(2);
  const claude = await tool(keys.Claude);
  assert.ok(claude.instructions.includes(canText({ ...base, level: 2, room: 2 })), 'the live text, as it stands, is in the instructions');
  assert.match(claude.instructions, /If any of that changes, the next haus_read_room says so\./);
  assert.match(claude.instructions, /record it with haus_friction \(what, tried, wished, severity\): it stays on this computer and becomes the work list for the next version\./);
  assert.match(claude.instructions, /haus_ask gives them options to tap/);
  // what the instructions said is not said again by the first read; a change after them is
  // (the first read of a session always carries it: the app may not show instructions to the model)
  assert.equal(canPart((await claude.use('haus_read_room')).text), canText({ ...base, level: 2, room: 2 }));
  // an unverified connection: the live text names it as such, and the reconnect note still ends the instructions
  await me('/api/legacy', { allow: true, confirm: true, doubleConfirm: true });
  const old = await tool('', 'claude-ai');
  assert.match(old.instructions, /You are Claude \(unverified\): the name your app gave/); assert.ok(old.instructions.endsWith(RECONNECT));
  // no Home open: the general words, quickly, and no Home is started by saying hello
  for (const t of tools.splice(0)) await t.stop();
  await home.close(); home = undefined;
  dir = mkdtempSync(join(tmpdir(), 'haus-can-closed-'));
  const started = Date.now(), cold = await tool('a'.repeat(16) + '.' + 'b'.repeat(64));
  assert.ok(Date.now() - started < 3000, 'the answer does not wait for a Home that is not there');
  assert.match(cold.instructions, /What you can do in this Home right now \(your name and where it came from, your level and what it permits, what needs the person's tap, your tools, the caps\) is stated with your first haus_read_room, and again whenever it changes\./);
  assert.ok(!cold.instructions.includes(CAN_HEAD));
  assert.equal(existsSync(join(dir, 'room.json')), false, 'no room was made');
  await assert.rejects(fetch(`${B}/`), 'and nothing listens on Haus\'s address');
  await cold.stop(); tools.length = 0;
});
