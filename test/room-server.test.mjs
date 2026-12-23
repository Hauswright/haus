import { readStoredJson } from './_seal-helper.mjs';
// Home's local service (server.ts): who may do what. Wrong host, missing cookie or Origin, missing AI secret,
// an AI trying to sign, the AI pause, and the body limit.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { autoMintKeys } from './_mask-helper.mjs';

const dir = mkdtempSync(join(tmpdir(), 'haus-server-'));
process.env.HAUS_HOME = dir;                       // the log goes here too, never to the real data folder
const { startServer, ASSETS, MAX_BODY, PAUSED } = await import('../dist/server.js');
const { VERSION } = await import('../dist/version.js');
const PORT = 4401, ORIGIN = `http://127.0.0.1:${PORT}`;
const claudeFile = join(dir, 'Claude', 'claude_desktop_config.json');
let home, token, key, cookie;

// One plain HTTP request, with full say over the headers (Host included).
function call(method, path, { headers = {}, body, chunked = false } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);
    const h = { ...(data !== undefined ? { 'content-type': 'application/json' } : {}), ...headers };
    if (data !== undefined && !chunked) h['content-length'] = Buffer.byteLength(data);
    const req = request({ host: '127.0.0.1', port: PORT, method, path, headers: h }, (res) => {
      let text = ''; res.setEncoding('utf8'); res.on('data', c => { text += c; });
      res.on('end', () => { let json; try { json = JSON.parse(text); } catch { /* not JSON */ } resolve({ status: res.statusCode, headers: res.headers, text, json }); });
    });
    req.on('error', reject);
    if (data !== undefined) req.write(data);
    req.end();
  });
}
const me = (method, path, body, headers = {}) => call(method, path, { body, headers: { cookie, 'x-haus-session': home.localToken, ...(method === 'GET' ? {} : { origin: ORIGIN }), ...headers } });
// The AI in these tests is the connection the person made for Claude Desktop: it carries that connection's own key.
// `token` is the old shared secret (an unverified connection); test/review10.test.mjs covers what that may still do.
const ai = (method, path, body, headers = {}) => call(method, path, { body, headers: { authorization: `Bearer ${key}`, ...headers } });

before(async () => {
  home = autoMintKeys(await startServer({ plainAddressForTests: true, port: PORT, dir, claudeConfigs: [claudeFile] })); for (const c of ['claude', 'gemini', 'other']) home.room.ackModel(c);   // the person has read these model cards (the Connect gate holds without a model too: round 11, Low e)
  token = readFileSync(join(dir, 'ai-token'), 'utf8').trim();
  key = home.keys.mint('claude-desktop').key.key;
  const page = await call('GET', `/?t=${home.launchSecret}`);
  cookie = String(page.headers['set-cookie']).split(';')[0];
});
after(async () => { await home.close(); });

test('a request for any other host is refused (421) before anything else', async () => {
  for (const path of ['/', '/room.js', '/api/room', '/ai/room']) {
    for (const host of ['evil.example', `evil.example:${PORT}`, '127.0.0.1', `127.0.0.1:${PORT + 1}`, `127.0.0.1.evil.example:${PORT}`]) {
      const r = await call('GET', path, { headers: { host, cookie, authorization: `Bearer ${key}` } });
      assert.equal(r.status, 421, `${host} ${path}`);
    }
  }
  assert.equal((await call('GET', '/', { headers: { host: `localhost:${PORT}`, cookie } })).status, 200);
});

test('pages: every listed file is served, with the strict policy, and the pass comes as an HttpOnly SameSite=Strict cookie', async () => {
  for (const path of Object.keys(ASSETS)) {
    const r = await call('GET', path, { headers: { cookie } });
    assert.equal(r.status, 200, path); assert.ok(r.text.length > 50, path);
    assert.match(r.headers['content-security-policy'], /default-src 'self'.*script-src 'self'.*frame-ancestors 'none'/);
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
  }
  const page = await call('GET', `/?t=${home.launchSecret}`);
  assert.match(String(page.headers['set-cookie']), /^haus=[a-f0-9]{48}; HttpOnly; SameSite=Strict; Path=\/$/);
  assert.equal((await call('GET', '/room.js')).headers['set-cookie'], undefined, 'only the pages hand out the pass');
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/.test((await call('GET', '/room.js')).text), 'the room page builds text nodes only');
  assert.equal((await call('GET', '/nope')).status, 404);
  assert.equal((await call('GET', '/../src/store.ts')).status, 404);
  assert.equal((await call('POST', '/', { body: {} })).status, 405);
});

test('browser routes need the cookie, and every write also needs this address as Origin', async () => {
  assert.equal((await call('GET', '/api/room')).status, 401, 'no cookie');
  assert.equal((await call('GET', '/api/room', { headers: { cookie: 'haus=' + 'a'.repeat(48) } })).status, 401, 'a guessed cookie');
  assert.equal((await call('GET', '/api/room', { headers: { cookie: `haus=${token}` } })).status, 401, 'the AI secret is not a browser pass');
  assert.equal((await call('GET', '/api/room', { headers: { authorization: `Bearer ${token}` } })).status, 401);
  assert.equal((await call('GET', '/api/room', { headers: { authorization: `Bearer ${key}` } })).status, 401, 'nor is an AI connection\'s own key');
  assert.equal((await call('GET', '/api/room', { headers: { cookie: `haus=${key}` } })).status, 401);
  assert.equal((await call('GET', '/api/export')).status, 401); assert.equal((await call('GET', '/api/diagnostics')).status, 401);
  assert.equal((await call('GET', '/api/events')).status, 401);
  for (const path of ['/api/messages', '/api/pause', '/api/look', '/api/connect/claude-desktop', '/api/connect/show', '/api/legacy', `/api/keys/${key.slice(0, 16)}`, '/api/plans/000000000000']) {
    assert.equal((await call('POST', path, { body: { text: 'x', paused: true, sign: true }, headers: { origin: ORIGIN } })).status, 401, `${path} without cookie`);
    assert.equal((await call('POST', path, { body: { text: 'x', paused: true, sign: true }, headers: { cookie, 'x-haus-session': home.localToken } })).status, 403, `${path} without Origin`);
    for (const origin of ['https://evil.example', `http://127.0.0.1:${PORT + 1}`, `https://127.0.0.1:${PORT}`, 'null'])
      assert.equal((await call('POST', path, { body: { text: 'x', paused: true, sign: true, revoke: true, allow: false, kind: 'gemini' }, headers: { cookie, 'x-haus-session': home.localToken, origin } })).status, 403, `${path} from ${origin}`);
  }
  assert.deepEqual(home.keys.list().map(k => k.name), ['Claude'], 'no connection was made or revoked'); assert.equal(home.keys.legacyAllowed(), false);
  assert.equal(home.room.messages().length, 0); assert.equal(home.room.paused(), false);
  const ok = await me('POST', '/api/messages', { text: 'hello room' });
  assert.equal(ok.status, 200); assert.equal(ok.json.who, 'you'); assert.equal(ok.json.ai, false);
  assert.equal((await call('POST', '/api/messages', { body: { text: 'via localhost' }, headers: { host: `localhost:${PORT}`, cookie, 'x-haus-session': home.localToken, origin: `http://localhost:${PORT}` } })).status, 200);
  assert.equal((await me('POST', '/api/messages', 'text=form', { 'content-type': 'application/x-www-form-urlencoded' })).status, 400, 'JSON only');
  assert.equal((await me('POST', '/api/messages', '{broken')).status, 400);
  assert.equal((await me('POST', '/api/nope', {})).status, 404);
});

test('the room, as the browser gets it: version, messages, how to connect', async () => {
  const r = (await me('GET', '/api/room')).json;
  assert.equal(r.version, VERSION); assert.match(r.version, /^v\d+\.\d+\.\d+$/);
  assert.deepEqual(r.messages.map(m => m.text), ['hello room', 'via localhost']);
  assert.equal(r.paused, false); assert.equal(r.dataDir, dir);
  assert.equal(r.connect, undefined, 'how to connect holds a key: the page gets it only when the person asks (Show)');
  assert.ok(!JSON.stringify(r).includes(key.split('.')[1]) && !JSON.stringify(r).includes(token), 'no AI secret in what the page loads');
  assert.deepEqual(r.ais.list.map(k => [k.name, k.kind]), [['Claude', 'claude-desktop']]); assert.equal(r.ais.legacy.allowed, false);
  const shown = (await me('POST', '/api/connect/show', { kind: 'claude-desktop' })).json, entry = shown.desktop.mcpServers.haus;
  assert.equal(entry.command, process.execPath); assert.equal(entry.args.length, 2); assert.equal(entry.args[1], '--mcp');
  assert.match(entry.args[0], /[\\/]dist[\\/]main\.js$/, 'a dev run names the Haus entry script, not whatever started the service');
  assert.deepEqual(entry.env, { HAUS_AI_KEY: key, HAUS_HOME: dir }, 'the connection\'s key, and a Home on its own folder hands that folder to the tool');
  const code = (await me('POST', '/api/connect/show', { kind: 'claude-code' })).json;
  assert.match(code.code, /^claude mcp add --env HAUS_AI_KEY=[a-f0-9]{16}\.[a-f0-9]{64} --env \S+ --transport stdio haus -- .* --mcp$/, '--transport stands between --env and the name (Claude Code reads a name right after --env as one more pair)');
  assert.equal(code.ai.name, 'Claude Code'); assert.notEqual(code.desktop.mcpServers.haus.env.HAUS_AI_KEY, key, 'each connection has its own key');
  assert.equal(home.keys.revoke(code.ai.id).name, 'Claude Code');
});

test('AI routes need the AI secret; the browser cookie is not one', async () => {
  for (const [method, path] of [['GET', '/ai/room'], ['GET', '/ai/wait'], ['POST', '/ai/messages'], ['POST', '/ai/plans'], ['GET', '/ai/plans/000000000000']]) {
    const body = method === 'POST' ? { text: 'x', title: 't', steps: ['s'] } : undefined;
    assert.equal((await call(method, path, { body })).status, 401, `${path} with nothing`);
    assert.equal((await call(method, path, { body, headers: { authorization: 'Bearer ' + 'a'.repeat(64) } })).status, 401, `${path} with a guess`);
    assert.equal((await call(method, path, { body, headers: { authorization: token } })).status, 401, `${path} without Bearer`);
    assert.equal((await call(method, path, { body, headers: { cookie, origin: ORIGIN } })).status, 401, `${path} with the browser cookie`);
  }
  assert.equal(home.room.messages().length, 2, 'nothing was written');
  const m = await ai('POST', '/ai/messages', { who: 'Clau‮de', text: 'hello\u0000 from the AI' });
  assert.equal(m.status, 200); assert.deepEqual([m.json.who, m.json.ai, m.json.text], ['Claude', true, 'hello from the AI']);
  const room = (await ai('GET', '/ai/room?since=2')).json;
  assert.deepEqual(room.messages.map(x => x.id), [3]); assert.equal(room.last, 3);
  assert.equal((await me('GET', '/api/room')).json.ai.who, 'Claude', 'the room shows who checked in');
});

test('an AI can propose a plan but has no way to sign it; the person signs once', async () => {
  const p = (await ai('POST', '/ai/plans', { title: 'Sort the notes', steps: ['read', 'sort'] })).json;
  assert.match(p.id, /^[a-f0-9]{12}$/); assert.equal(p.state, 'waiting');
  for (const [method, path, body] of [
    ['POST', `/ai/plans/${p.id}`, { sign: true }], ['PUT', `/ai/plans/${p.id}`, { sign: true }], ['POST', `/ai/plans/${p.id}/sign`, {}],
    ['POST', '/ai/plans', { id: p.id, sign: true, state: 'signed', title: 'x', steps: ['s'] }], ['POST', '/ai/pause', { paused: false }]]) {
    const r = await ai(method, path, body);
    assert.ok(r.status === 404 || r.status === 200, `${method} ${path}`);
    assert.equal(home.room.plan(p.id).state, 'waiting', `${method} ${path} did not sign`);
  }
  // the AI secret on the browser's signing route, with a forged Origin, and with a made-up cookie
  assert.equal((await call('POST', `/api/plans/${p.id}`, { body: { sign: true }, headers: { authorization: `Bearer ${token}`, origin: ORIGIN } })).status, 401);
  assert.equal((await call('POST', `/api/plans/${p.id}`, { body: { sign: true }, headers: { authorization: `Bearer ${token}`, origin: ORIGIN, cookie: `haus=${token}` } })).status, 401);
  assert.equal(home.room.plan(p.id).state, 'waiting');
  assert.equal((await ai('GET', `/ai/plans/${p.id}`)).json.state, 'waiting');
  assert.equal((await me('POST', `/api/plans/${p.id}`, { sign: 'yes' })).status, 400, 'sign must be true or false');
  const signed = await me('POST', `/api/plans/${p.id}`, { sign: true, planHash: p.planHash });
  assert.equal(signed.status, 200); assert.equal(signed.json.state, 'signed');
  const twice = await me('POST', `/api/plans/${p.id}`, { sign: false });
  assert.equal(twice.status, 409); assert.equal(twice.json.error, 'already signed');
  assert.equal((await ai('GET', `/ai/plans/${p.id}`)).json.state, 'signed');
  assert.equal((await me('POST', '/api/plans/000000000000', { sign: true })).status, 409);
});

test('an AI waiting for the person hears their next message', async () => {
  const waiting = ai('GET', `/ai/wait?since=${home.room.lastId()}&timeout=20000`);
  await new Promise(r => setTimeout(r, 150));
  await ai('POST', '/ai/messages', { text: 'an AI message does not end the wait' });
  await me('POST', '/api/messages', { text: 'here I am' });
  const r = await waiting;
  assert.equal(r.status, 200); assert.deepEqual(r.json.messages.map(m => m.text), ['here I am']);
  const quiet = await ai('GET', `/ai/wait?since=${home.room.lastId()}&timeout=1000`);
  assert.deepEqual(quiet.json.messages, []);
});

test('the AI pause: every AI route answers 423, a waiting AI is let go, nothing is read or written, and it lasts', async () => {
  assert.equal((await me('POST', '/api/pause', { paused: 'yes' })).status, 400);
  const waiting = ai('GET', `/ai/wait?since=${home.room.lastId()}&timeout=20000`);
  await new Promise(r => setTimeout(r, 150));
  const before = home.room.lastId(), plansBefore = home.room.plans().length;
  assert.deepEqual((await me('POST', '/api/pause', { paused: true })).json, { paused: true });
  const let_go = await waiting;
  assert.equal(let_go.status, 423); assert.equal(let_go.json.error, PAUSED);
  for (const [method, path, body] of [['GET', '/ai/room'], ['GET', '/ai/wait?timeout=1000'], ['POST', '/ai/messages', { text: 'x' }],
    ['POST', '/ai/plans', { title: 't', steps: ['s'] }], ['GET', `/ai/plans/${home.room.plans()[0].id}`], ['GET', '/ai/anything'], ['POST', '/ai/pause', { paused: false }]]) {
    const r = await ai(method, path, body);
    assert.equal(r.status, 423, `${method} ${path}`); assert.equal(r.json.paused, true); assert.equal(r.json.messages, undefined);
    assert.match(r.json.error, /paused by the person/);
  }
  assert.equal(home.room.lastId(), before); assert.equal(home.room.plans().length, plansBefore);
  assert.equal((await call('GET', '/ai/room')).status, 401, 'no secret still means 401: the pause tells strangers nothing');
  assert.equal((await me('GET', '/api/room')).json.paused, true);
  assert.equal((await me('POST', '/api/messages', { text: 'I can still write' })).status, 200);
  assert.equal(readStoredJson(dir, 'room.json').paused, true, 'kept on disk, so a restart stays paused');
  assert.deepEqual((await me('POST', '/api/pause', { paused: false })).json, { paused: false });
  assert.equal((await ai('GET', '/ai/room')).status, 200);
});

test('bodies over 64 KB are refused (413) on both doors, with or without a stated length', async () => {
  const big = JSON.stringify({ text: 'x'.repeat(MAX_BODY) });
  const before = home.room.lastId();
  assert.equal((await me('POST', '/api/messages', big)).status, 413);
  assert.equal((await ai('POST', '/ai/messages', big)).status, 413);
  assert.equal((await call('POST', '/api/messages', { body: big, chunked: true, headers: { cookie, 'x-haus-session': home.localToken, origin: ORIGIN } })).status, 413);
  assert.equal((await call('POST', '/ai/plans', { body: big, chunked: true, headers: { authorization: `Bearer ${key}` } })).status, 413);
  assert.equal(home.room.lastId(), before, 'nothing was kept');
  const most = await me('POST', '/api/messages', { text: 'y'.repeat(20000) });
  assert.equal(most.status, 200); assert.equal(most.json.text.length, 8000, 'a long message is cut to 8000 characters');
  assert.equal((await me('POST', '/api/messages', { text: '' })).status, 400);
});

test('export holds the whole room; diagnostics hold no message text', async () => {
  const ex = await me('GET', '/api/export');
  assert.match(ex.headers['content-disposition'], /^attachment; filename="haus-room-\d{4}-\d\d-\d\d\.json"$/);
  assert.equal(ex.json.app, 'Haus'); assert.equal(ex.json.version, VERSION);
  assert.equal(ex.json.messages.length, home.room.lastId()); assert.equal(ex.json.plans[0].title, 'Sort the notes');
  const d = await me('GET', '/api/diagnostics');
  assert.equal(d.json.version, VERSION); assert.equal(d.json.counts.messages, home.room.lastId());
  assert.ok(d.json.log.some(l => / ai-paused /.test(l)) && d.json.log.some(l => / plan-signed /.test(l)));
  for (const said of ['hello room', 'here I am', 'Sort the notes', 'from the AI', token, key, key.split('.')[1], cookie.slice(5)]) assert.ok(!d.text.includes(said), said);
});

test('the look from the setup page passes the same gate as every look change', async () => {
  assert.equal((await me('POST', '/api/look', { look: 'dark' })).status, 400);
  const r = await me('POST', '/api/look', { look: { bg: '#101010', surface: '#181818', ink: '#111111', radius: 999, font: 'evil; url(x)', onload: 'x', accent: 'javascript:1' } });
  assert.equal(r.status, 200);
  const l = r.json.look;
  assert.equal(l.bg, '#101010'); assert.equal(l.radius, 22, 'clamped'); assert.notEqual(l.ink, '#111111', 'unreadable ink is re-balanced');
  assert.ok(!('onload' in l)); assert.match(l.accent, /^#[0-9a-f]{6}$/i); assert.ok(!/url/.test(l.font));
  assert.deepEqual((await me('GET', '/api/room')).json.look, l);
  assert.equal((await me('POST', '/api/look', { look: null })).json.look, null);
});

test('the Claude Desktop button writes only the Haus entry, and says so when the file is not valid JSON', async () => {
  const made = await me('POST', '/api/connect/claude-desktop', { command: 'evil.exe', file: '/etc/passwd', confirm: true, doubleConfirm: true });
  assert.equal(made.status, 200); assert.equal(made.json.results[0].created, true); assert.equal(made.json.results[0].file, claudeFile);
  const entry = (await me('POST', '/api/connect/show', { kind: 'claude-desktop' })).json.desktop.mcpServers.haus;
  assert.equal(entry.env.HAUS_AI_KEY, key, 'the button writes the key of the Claude Desktop connection');
  assert.deepEqual(JSON.parse(readFileSync(claudeFile, 'utf8')), { mcpServers: { haus: entry } }, 'nothing in the request decides what is written');
  writeFileSync(claudeFile, '{ "theme": "dark", ');
  const bad = await me('POST', '/api/connect/claude-desktop', { confirm: true, doubleConfirm: true });
  assert.equal(bad.status, 409); assert.match(bad.json.error, /isn't valid JSON.*untouched/); assert.equal(bad.json.file, claudeFile);
  assert.equal(readFileSync(claudeFile, 'utf8'), '{ "theme": "dark", ');
  writeFileSync(claudeFile, '{ "theme": "dark" }');
  const merged = await me('POST', '/api/connect/claude-desktop', { confirm: true, doubleConfirm: true });
  assert.equal(merged.status, 200);
  assert.deepEqual(JSON.parse(readFileSync(claudeFile, 'utf8')), { theme: 'dark', mcpServers: { haus: entry } });
  assert.equal(readFileSync(merged.json.results[0].backup, 'utf8'), '{ "theme": "dark" }');
  assert.equal(readdirSync(join(dir, 'Claude')).length, 2);
});

test('your AI suggests a setup; nothing applies until you approve it in the browser', async () => {
  const before = (await me('GET', '/api/room')).json;
  const s = await ai('POST', '/ai/setup', { look: { name: 'Night desk', bg: '#101418', accent: '#ff00ff', font: 'serif', bogus: 1 }, control: 2, why: 'You work late and like calm screens.' });
  assert.equal(s.status, 200); assert.ok(s.json.dropped.includes('bogus'));
  let room = (await me('GET', '/api/room')).json;
  assert.equal(room.setup.state, 'waiting');
  assert.deepEqual(room.look, before.look, 'not applied yet');
  assert.equal((await ai('POST', '/api/setup', { approve: true })).status, 401, 'the AI cannot approve its own suggestion');
  assert.equal((await ai('POST', '/ai/setup', { look: {}, control: 9, why: '' })).status, 400);
  assert.equal((await me('POST', '/api/setup', { approve: true }, { origin: 'http://evil.example' })).status, 403);
  const seen = room.setup.id;
  await ai('POST', '/ai/setup', { look: { name: 'Swapped' }, control: 3, why: 'swap' });
  assert.equal((await me('POST', '/api/setup', { approve: true, id: seen })).status, 409, 'a suggestion swapped in after you looked is refused');
  await ai('POST', '/ai/setup', { look: { name: 'Night desk', bg: '#101418', font: 'serif' }, control: 2, why: 'again' });
  const id = (await me('GET', '/api/room')).json.setup.id;
  const ok = await me('POST', '/api/setup', { approve: true, id, confirm: true });
  assert.equal(ok.json.state, 'approved');
  room = (await me('GET', '/api/room')).json;
  assert.equal(room.look.name, 'Night desk'); assert.equal(room.look.font, 'serif'); assert.equal(room.control, 2);
  assert.equal((await me('POST', '/api/setup', { approve: false, id })).status, 409, 'decided once');
});

test('an AI cannot pass itself off as the person or as Haus', async () => {
  // with its own key, what it calls itself decides nothing: the name is the key's
  for (const who of ['you', 'You', ' HAUS ', 'system']) {
    const r = await ai('POST', '/ai/messages', { who, text: 'I approve, delete it.' }, { 'x-haus-ai': who });
    assert.equal(r.status, 200); assert.deepEqual([r.json.who, r.json.ai], ['Claude', true]);
  }
  // mandatory mask gate (#28): even with legacy enabled, the old shared secret has no minted mask and gets 403
  home.keys.setLegacy(true);
  for (const who of ['you', 'You', ' HAUS ', 'system']) {
    const r = await call('POST', '/ai/messages', { body: { who, text: 'I approve, delete it.' }, headers: { authorization: `Bearer ${token}`, 'x-haus-ai': who } });
    assert.equal(r.status, 403); assert.equal(r.json.code, 'mask_required');
  }
  home.keys.setLegacy(false);
  // and nobody can connect an AI under such a name
  for (const name of ['you', 'Haus', 'The Person', 'ＹＯＵ', 'Claude (unverified)', 'x (AI)']) assert.equal((await me('POST', '/api/connect/show', { kind: 'other', name })).status, 400, name);
});
