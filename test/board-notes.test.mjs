import { readStoredJson, writeStoredJson } from './_seal-helper.mjs';
// v0.2, the AIs' workspace: the shared task board, each AI's handoff notes, and what each AI has read (store.ts),
// then the same through the service's two doors (server.ts).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { autoMintKeys } from './_mask-helper.mjs';

const dir = mkdtempSync(join(tmpdir(), 'haus-board-'));
process.env.HAUS_HOME = dir;
const { Room, STORE, mentions } = await import('../dist/store.js');
const { startServer, connectInfo } = await import('../dist/server.js');
const tmp = () => mkdtempSync(join(tmpdir(), 'haus-board-'));

test('a task: cleaned title, open by default, owner by rule; a bad status or an empty title is refused', () => {
  const r = new Room(tmp());
  const t = r.addTask('Claude', true, '  Sort\u0000 the\n notes  ', { notes: 'done = one file per topic' });
  assert.deepEqual([t.id, t.title, t.status, t.owner, t.notes, t.by], [1, 'Sort the notes', 'open', '', 'done = one file per topic', 'Claude']);
  assert.equal(r.addTask('Claude', true, 'Mine', { status: 'doing' }).owner, 'Claude', 'doing with no owner: whoever added it');
  assert.equal(r.addTask('Claude', true, 'Needs them', { owner: 'person', status: 'blocked' }).owner, 'you');
  assert.equal(r.addTask('whoever', false, 'From the person').by, 'you', 'the person is always "you"');
  assert.equal(r.addTask('you', true, 'x').by, 'you (AI)', 'an AI can\'t add a task as the person');
  assert.equal(r.addTask('Claude', true, '   '), 'a task needs a title');
  assert.match(r.addTask('Claude', true, 'x', { status: 'signed' }), /status is one of/);
  assert.equal(r.addTask('Claude', true, 'x'.repeat(500)).title.length, STORE.maxTaskTitle);
  assert.equal(new Room(tmp()).addTask('C', true, 't', { notes: 'n'.repeat(5000) }).notes.length, STORE.maxTaskNotes);
});

test('updating: only the fields sent change; taking a task sets the owner; a task another AI is doing is not taken silently', () => {
  const r = new Room(tmp());
  const t = r.addTask('Claude', true, 'Write the test', { notes: 'first' });
  assert.deepEqual([r.updateTask(t.id, 'Claude', true, { status: 'doing' }).owner, r.tasks()[0].notes], ['Claude', 'first']);
  const refused = r.updateTask(t.id, 'Gemini', true, { status: 'done' });
  assert.match(refused, /^Claude is doing task 1\. Ask in the room first/);
  assert.match(r.updateTask(t.id, 'Gemini', true, { notes: 'mine now' }), /Claude is doing task 1/, 'not its notes either');
  assert.deepEqual([r.tasks()[0].status, r.tasks()[0].owner, r.tasks()[0].notes], ['doing', 'Claude', 'first'], 'nothing changed');
  const taken = r.updateTask(t.id, 'Gemini', true, { takeover: true });
  assert.deepEqual([taken.owner, taken.status, taken.updatedBy], ['Gemini', 'doing', 'Gemini'], 'said out loud, it is allowed and shown');
  assert.equal(r.updateTask(t.id, 'you', false, { status: 'done' }).status, 'done', 'the person is never refused');
  assert.equal(r.updateTask(t.id, 'Claude', true, { status: 'open', owner: '' }).owner, '');
  assert.equal(r.updateTask(99, 'Claude', true, { status: 'done' }), 'no such task');
  assert.match(r.updateTask(t.id, 'Claude', true, { status: 'finished' }), /status is one of/);
  assert.equal(r.updateTask(t.id, 'Claude', true, { title: ' ' }), 'a task needs a title');
  const mine = r.addTask('you', false, 'The person is on this', { status: 'doing' });
  assert.match(r.updateTask(mine.id, 'Claude', true, { status: 'done' }), /^Task 2 is the person's: an AI can't change its title, status or owner/);
});

test('a full board drops its oldest finished AI task; with none finished the new one is refused', () => {
  const r = new Room(tmp());
  for (let i = 0; i < STORE.maxTasks; i++) r.addTask(i < STORE.maxTasks / 2 ? 'Claude' : 'Gemini', true, `t${i}`);
  assert.match(r.addTask('Claude', true, 'one too many'), /100 of your tasks are not finished/, 'one AI never fills the board alone');
  assert.match(r.addTask('Scout', true, 'one too many'), /the board is full \(200 tasks\) and no finished AI task is left to drop/);
  r.updateTask(5, 'Claude', true, { status: 'done' });
  const t = r.addTask('Claude', true, 'fits now');
  assert.equal(t.id, STORE.maxTasks + 1);
  assert.equal(r.tasks(true).length, STORE.maxTasks); assert.ok(!r.tasks(true).some(x => x.id === 5));
});

test('a board full of AIs\' tasks still takes the person\'s; only their own 200 stop them', () => {
  const r = new Room(tmp());
  for (let i = 0; i < STORE.maxTasks; i++) r.addTask(i % 2 ? 'Claude' : 'Gemini', true, `t${i}`);
  for (let i = 0; i < STORE.maxTasks; i++) assert.equal(typeof r.addTask('you', false, `mine ${i}`), 'object');
  assert.match(r.addTask('you', false, 'one too many'), /none done/);
  assert.equal(r.tasks(true).filter(x => x.by !== 'you').length, STORE.maxTasks, 'and no AI\'s task is dropped for it');
});

test('the board lists what is not done and what was finished in the last day; a restart keeps tasks and their numbering', () => {
  const d = tmp(), r = new Room(d);
  r.addTask('Claude', true, 'a'); const b = r.addTask('Claude', true, 'b', { status: 'done' });
  assert.equal(r.tasks().length, 2);
  const j = readStoredJson(d, 'room.json');
  j.tasks.find(x => x.id === b.id).updatedAt = Date.now() - 2 * 86_400_000;
  writeStoredJson(d, 'room.json', j);
  const again = new Room(d);
  assert.deepEqual(again.tasks().map(x => x.title), ['a'], 'done two days ago: off the short list');
  assert.equal(again.tasks(true).length, 2);
  assert.equal(again.addTask('Claude', true, 'c').id, 3);
  assert.deepEqual(again.board('Claude'), { open: 2, doing: 0, blocked: 0, done: 1, yours: [] });
});

test('a room file from v0.1 (no board, no notes) opens as it was, with an empty board', () => {
  const d = tmp();
  writeFileSync(join(d, 'room.json'), JSON.stringify({ v: 1, messages: [{ id: 1, who: 'you', ai: false, text: 'old', at: 1 }], plans: [], next: 2 }));
  const r = new Room(d);
  assert.equal(r.messages()[0].text, 'old'); assert.deepEqual(r.tasks(true), []); assert.deepEqual(r.allNotes(), []); assert.equal(r.seen('Claude'), 0);
  assert.equal(r.addTask('Claude', true, 'first').id, 1);
});

test('handoff notes: each AI has its own; replace or append; too long is refused whole, never cut', () => {
  const d = tmp(), r = new Room(d);
  assert.equal(r.notes('Claude'), undefined);
  assert.equal(r.writeNotes('Claude', 'Stopped at step 3.\n\tNext: the tests.\u0007').text, 'Stopped at step 3.\n\tNext: the tests.');
  assert.equal(r.writeNotes('Claude', 'Step 4 done.', true).text, 'Stopped at step 3.\n\tNext: the tests.\nStep 4 done.');
  r.writeNotes('Gemini', 'Gemini\'s own.');
  assert.equal(r.notes('Claude').text.includes('Gemini'), false); assert.equal(r.notes('Gemini').text, 'Gemini\'s own.');
  const long = r.writeNotes('Claude', 'x'.repeat(STORE.maxNotes + 1));
  assert.match(long, /would be 16001 characters; Haus keeps 16000 per AI/);
  assert.match(r.writeNotes('Claude', 'y'.repeat(STORE.maxNotes - 10), true), /Rewrite them shorter/);
  assert.match(r.notes('Claude').text, /^Stopped at step 3/, 'a refused write changed nothing');
  assert.equal(r.writeNotes('Claude', 'z'.repeat(STORE.maxNotes)).text.length, STORE.maxNotes, 'exactly the cap fits');
  assert.equal(r.writeNotes('Claude', 42), 'send text');
  assert.equal(r.writeNotes('Claude', '  ', true), 'nothing to add');
  assert.equal(new Room(d).notes('Gemini').text, 'Gemini\'s own.', 'kept across a restart');
  assert.equal(r.writeNotes('Gemini', '').text, ''); assert.equal(r.notes('Gemini'), undefined, 'empty clears them');
  assert.equal(r.writeNotes('__proto__', 'p').ai, '__proto__'); assert.equal(r.notes('__proto__').text, 'p'); assert.equal({}.text, undefined, 'a name is only ever a name');
  for (let i = r.allNotes().length; i < STORE.maxNotebooks; i++) r.writeNotes(`AI ${i}`, 'n');
  assert.match(r.writeNotes('One more', 'n'), /24 AI names at most/);
  assert.equal(r.writeNotes('AI 5', 'still writable').text, 'still writable', 'the cap is on new names only');
});

test('what an AI has read: unread counts leave out its own lines, mentions go by name, the mark survives a restart', () => {
  const d = tmp(), r = new Room(d);
  r.post('you', false, 'hello all'); r.post('Claude', true, 'hi'); r.post('Gemini', true, 'Claude, can you check the plan?'); r.post('you', false, 'claude: yes please');
  assert.deepEqual(r.unread('Claude'), { count: 3, mentions: 2, calls: 2, direct: 0, yours: 0 });
  assert.deepEqual(r.unread('Gemini'), { count: 3, mentions: 0, calls: 0, direct: 0, yours: 0 });
  r.markSeen('Claude', r.lastId());
  assert.deepEqual(r.unread('Claude'), { count: 0, mentions: 0, calls: 0, direct: 0, yours: 0 });
  r.markSeen('Claude', 1); assert.equal(r.seen('Claude'), 4, 'the mark never goes back');
  r.flush();                                          // marks are written a moment later, or when the service closes
  assert.equal(new Room(d).seen('Claude'), 4);
  r.post('you', false, 'five'); r.post('Gemini', true, 'six'); r.post('you', false, 'seven');
  r.sawThrough('Claude', [7]); assert.equal(r.seen('Claude'), 4, 'a wait that handed over #7 does not hide #5 and #6');
  r.sawThrough('Claude', [5]); assert.equal(r.seen('Claude'), 5);
  r.post('Claude', true, 'own'); r.sawThrough('Gemini', []); assert.equal(r.seen('Gemini'), 0);
  for (const [name, text, hit] of [['Claude', 'ask Claude.', true], ['Claude', '@claude look', true], ['Claude', 'Claudette is here', false], ['Claude', 'preclaude', false],
    ['AI', 'your AI is here', false], ['C++ (bot)', 'hey C++ (bot)!', true], ['.*', 'anything', false], ['Gemini', 'GEMINI?', true]]) assert.equal(mentions(name, text), hit, `${name} in "${text}"`);
});

// ---- through the service ----
const PORT = 4405, B = `http://127.0.0.1:${PORT}`;
let home, token, cookie, quits = 0;
const keys = {};                                      // each AI's own key, from the connection the person made for it
const ai = (path, body, who = 'Claude') => fetch(B + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${keys[who]}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
  .then(async r => ({ status: r.status, json: await r.json(), unread: r.headers.get('x-haus-unread'), mentions: r.headers.get('x-haus-mentions') }));
const me = (path, body) => fetch(B + path, { method: body ? 'POST' : 'GET', headers: { cookie, 'x-haus-session': home.localToken, ...(body ? { origin: B, 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
  .then(async r => ({ status: r.status, json: await r.json() }));
before(async () => {
  home = autoMintKeys(await startServer({ plainAddressForTests: true, port: PORT, dir, onQuit: () => { quits++; } }));
  token = readFileSync(join(dir, 'ai-token'), 'utf8').trim();
  keys.Claude = home.keys.mint('claude-desktop').key.key; keys.Gemini = home.keys.mint('gemini').key.key;
  cookie = String((await fetch(`${B}/?t=${home.launchSecret}`, { redirect: 'manual' })).headers.get('set-cookie')).split(';')[0];
});
after(async () => { await home.close(); });

test('the board through both doors: an AI adds and takes tasks, a second AI is told who holds one, the person adds and closes', async () => {
  const t = (await ai('/ai/tasks', { title: 'Draft the summary', owner: 'Claude', status: 'doing' })).json;
  assert.deepEqual([t.id, t.owner, t.status], [1, 'Claude', 'doing']);
  const clash = await ai('/ai/tasks/1', { status: 'doing' }, 'Gemini');
  assert.equal(clash.status, 409); assert.match(clash.json.error, /Claude is doing task 1/);
  assert.equal((await ai('/ai/tasks/1', { status: 'doing', takeover: true }, 'Gemini')).json.owner, 'Gemini');
  assert.equal((await ai('/ai/tasks/77', { status: 'done' })).status, 404);
  assert.equal((await ai('/ai/tasks', { notes: 'no title' })).status, 400);
  const mine = (await me('/api/tasks', { title: 'Buy <b>paper</b>' })).json;
  assert.deepEqual([mine.by, mine.title, mine.status], ['you', 'Buy <b>paper</b>', 'open'], 'kept as the text it is');
  assert.equal((await me('/api/tasks/1', { status: 'done' })).json.status, 'done');
  assert.equal((await me('/api/tasks/9', { status: 'done' })).status, 404);
  const list = (await ai('/ai/tasks')).json;
  assert.deepEqual(list.tasks.map(x => [x.id, x.status]), [[1, 'done'], [2, 'open']]); assert.equal(list.board.open, 1);
  assert.deepEqual((await me('/api/room')).json.tasks.map(x => x.id), [1, 2], 'the page gets the same board');
  // the browser cookie is no pass for the AI door, and the AI secret none for the browser's
  assert.equal((await fetch(B + '/ai/tasks', { headers: { cookie } })).status, 401);
  for (const secret of [token, keys.Claude]) assert.equal((await fetch(B + '/api/tasks', { method: 'POST', headers: { authorization: `Bearer ${secret}`, origin: B, 'content-type': 'application/json' }, body: '{"title":"x"}' })).status, 401);
  assert.equal((await fetch(B + '/api/tasks', { method: 'POST', headers: { cookie, 'x-haus-session': home.localToken, origin: 'http://evil.example', 'content-type': 'application/json' }, body: '{"title":"x"}' })).status, 403);
});

test('handoff notes through the service: an AI writes only under its own name; another AI and the person can read them', async () => {
  assert.equal((await ai('/ai/notes')).json.text, '');
  const w = await ai('/ai/notes', { text: 'Where I stopped: task 2.' });
  assert.deepEqual([w.status, w.json.ai], [200, 'Claude']);
  assert.equal((await ai('/ai/notes', { text: 'Then: tests.', append: true })).json.text, 'Where I stopped: task 2.\nThen: tests.');
  // Gemini asks for Claude's notes: reads them; its own write, whatever name it puts in the body, lands under Gemini
  const peek = (await ai('/ai/notes?of=claude', undefined, 'Gemini')).json;
  assert.deepEqual([peek.ai, peek.own, peek.text], ['Claude', false, 'Where I stopped: task 2.\nThen: tests.']);
  const sly = (await ai('/ai/notes', { text: 'overwritten?', ai: 'Claude', who: 'Claude', of: 'Claude' }, 'Gemini')).json;
  assert.equal(sly.ai, 'Gemini');
  assert.equal(home.room.notes('Claude').text, 'Where I stopped: task 2.\nThen: tests.', 'Claude\'s notes are untouched');
  assert.deepEqual((await ai('/ai/notes')).json.others.map(o => [o.ai, o.size]), [['Gemini', 12]]);
  assert.equal((await ai('/ai/notes', { text: 'x'.repeat(16001) })).status, 400);
  assert.deepEqual((await me('/api/room')).json.notes.map(n => n.ai).sort(), ['Claude', 'Gemini'], 'the person sees every AI\'s notes');
  assert.equal((await me('/api/notes', { text: 'the person has no route that writes an AI\'s notes' })).status, 404);
  const copy = (await me('/api/export')).json;
  assert.equal(copy.tasks.length, 2); assert.equal(copy.notes.length, 2);
});

test('reading the room: unread since the last read, mentions marked, own lines never counted; other answers carry the count', async () => {
  home.room.post('you', false, 'Claude, the board is yours'); home.room.post('Gemini', true, 'I took task 2');
  const post = await ai('/ai/messages', { text: 'on it' });
  // v0.2.10: what the person did on the board earlier in this file is in the room too, as lines Haus wrote
  const sys = home.room.messages().filter(m => m.sys).length;
  assert.ok(sys > 0);
  assert.deepEqual([post.unread, post.mentions], [String(2 + sys), '1'], 'a post tells the AI what is waiting (two lines and the person\'s board changes), one by name');
  const first = (await ai('/ai/room')).json;
  assert.deepEqual([first.seen, first.unread, first.mentions], [0, 2 + sys, 1]);
  assert.deepEqual(first.messages.filter(m => !m.sys).map(m => [m.text, !!m.unread, !!m.mention]), [['Claude, the board is yours', true, true], ['I took task 2', true, false], ['on it', false, false]]);
  assert.ok(first.messages.filter(m => m.sys).every(m => m.unread && m.who === 'haus' && !m.ai));
  assert.deepEqual(first.board.yours, []); assert.equal(first.notes.size, 37);
  const again = await ai('/ai/room');
  assert.deepEqual([again.json.unread, again.unread, again.json.messages.length], [0, '0', Math.min(5, 3 + sys)], 'nothing new: the last few, none marked new');
  assert.ok(again.json.messages.every(m => !m.unread));
  home.room.post('you', false, 'one more');
  const next = (await ai('/ai/room')).json;
  assert.deepEqual([next.unread, next.messages.map(m => m.text)], [1, ['one more']], 'only what is new');
  assert.equal((await ai('/ai/room?since=0')).json.messages.length, 4 + sys, 'since=0 still reads from the start');
  assert.equal((await ai('/ai/room', undefined, 'Gemini')).json.unread, 3 + sys, 'each AI has its own mark');
});

test('a waiting AI also hears another AI that calls it by name; the read mark never skips a line it was not given', async () => {
  const waiting = ai(`/ai/wait?since=${home.room.lastId()}&timeout=15000`);
  await new Promise(r => setTimeout(r, 120));
  await ai('/ai/messages', { text: 'talking to myself, Claude' });               // its own line
  await ai('/ai/messages', { text: 'nothing for anyone' }, 'Gemini');           // no name in it
  await ai('/ai/messages', { text: 'Claude: your turn' }, 'Gemini');
  const r = await waiting;
  assert.deepEqual(r.json.messages.map(m => m.text), ['Claude: your turn']);
  // v0.2.10: the line the wait handed over is remembered as given, so it is not counted (or handed over) again
  assert.equal((await ai('/ai/ping')).unread, '1', 'Gemini\'s earlier line was not handed over: the mark stays before it and it is still unread');
  assert.deepEqual([home.room.seen('Claude') < home.room.lastId() - 1, home.room.got('Claude')], [true, [home.room.lastId()]]);
  const quiet = ai(`/ai/wait?since=${home.room.lastId()}&timeout=15000`);
  await ai('/ai/room');                                                        // now everything is read
  await new Promise(r => setTimeout(r, 120));
  home.room.post('you', false, 'and one from me');
  await quiet;
  assert.equal((await ai('/ai/ping')).unread, '0', 'with nothing unread before it, a line handed over by a wait counts as read');
});

test('hello: proof for a proper nonce, with no secret asked and nothing of the room shown; also while paused', async () => {
  const { helloProof } = await import('../dist/hello.js');
  const nonce = 'ab'.repeat(16);
  const r = await fetch(`${B}/ai/hello?nonce=${nonce}`), j = await r.json();
  assert.equal(r.status, 200); assert.deepEqual(Object.keys(j), ['proof']); assert.equal(j.proof, helloProof(token, PORT, nonce));
  assert.notEqual(j.proof, helloProof(token, PORT + 1, nonce), 'the port is part of what is proved');
  assert.ok(!JSON.stringify(j).includes(token));
  for (const bad of ['', 'abc', 'zz'.repeat(16), 'a'.repeat(200), '../x']) assert.equal((await fetch(`${B}/ai/hello?nonce=${encodeURIComponent(bad)}`)).status, 400, bad);
  home.room.setPaused(true);
  assert.equal((await fetch(`${B}/ai/hello?nonce=${nonce}`)).status, 200);
  assert.equal((await ai('/ai/ping')).status, 423); assert.equal((await ai('/ai/tasks')).status, 423); assert.equal((await ai('/ai/notes', { text: 'x' })).status, 423);
  home.room.setPaused(false);
});

test('Quit Haus: the browser\'s route only, with cookie and Origin; the one who opened the service is told after the answer', async () => {
  assert.equal((await fetch(B + '/api/quit', { method: 'POST', headers: { origin: B, 'content-type': 'application/json' }, body: '{}' })).status, 401);
  assert.equal((await fetch(B + '/api/quit', { method: 'POST', headers: { cookie, 'x-haus-session': home.localToken, 'content-type': 'application/json' }, body: '{}' })).status, 403);
  assert.equal((await ai('/ai/quit', {})).status, 404); assert.equal((await ai('/api/quit', {})).status, 401);
  assert.equal(quits, 0);
  assert.equal((await me('/api/room')).json.canQuit, true);
  const r = await me('/api/quit', {});
  assert.deepEqual([r.status, r.json], [200, { quit: true }]);
  await new Promise(r => setTimeout(r, 100));
  assert.equal(quits, 1);
});

test('connect info names the console twin (haus-mcp.exe) when it sits next to Haus.exe, else Haus.exe itself', () => {
  const d = tmp(), exe = join(d, 'Haus.exe'), twin = join(d, process.platform === 'win32' ? 'haus-mcp.exe' : 'haus-mcp');
  assert.equal(connectInfo(exe).desktop.mcpServers.haus.command, exe);
  writeFileSync(twin, '');
  assert.equal(connectInfo(exe).desktop.mcpServers.haus.command, twin);
  assert.deepEqual(connectInfo(exe).desktop.mcpServers.haus.args, ['--mcp']);
});
