import { readStoredJson } from './_seal-helper.mjs';
// What Haus says about itself, each claim checked end to end against a running service (v0.2). A claim that is only
// stated is not a claim: every line in "Kept from the security core" and "Plans only you sign" has its check here.
// What needs a real page (text shown as text in the DOM, the two-press signature) is in tools/browser-check.mjs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request, createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdtempSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { autoMintKeys } from './_mask-helper.mjs';

const dir = mkdtempSync(join(tmpdir(), 'haus-claims-'));
process.env.HAUS_HOME = dir;
const { startServer, LIMITS, PAUSED } = await import('../dist/server.js');
const { helloProof, NOT_HAUS, OLD_HAUS, REVOKED } = await import('../dist/hello.js');
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MAIN = join(ROOT, 'dist', 'main.js');
const PORT = 4406, B = `http://127.0.0.1:${PORT}`;
const claudeFile = join(dir, 'Claude', 'claude_desktop_config.json');
// `token`: the secret an AI connection carries. Since review round 10 that is the connection's own key (here the
// one the person made for Claude Desktop); `oldToken` is the shared secret from before, still let in as unverified.
let home, token, oldToken, cookie, quits = 0;
const seenByService = [];                         // every request the real service got: [method, url, carried the secret?]

function call(method, path, { headers = {}, body, port = PORT } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = request({ host: '127.0.0.1', port, method, path, headers: { ...(data !== undefined ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}), ...headers } }, (res) => {
      let text = ''; res.setEncoding('utf8'); res.on('data', c => { text += c; });
      res.on('end', () => { let json; try { json = JSON.parse(text); } catch { /* not JSON */ } resolve({ status: res.statusCode, headers: res.headers, text, json }); });
    });
    req.on('error', reject); if (data !== undefined) req.write(data); req.end();
  });
}
const me = (method, path, body) => call(method, path, { body, headers: { cookie, 'x-haus-session': home.localToken, ...(method === 'GET' ? {} : { origin: B }) } });
const ai = (method, path, body, who = 'Claude') => call(method, path, { body, headers: { authorization: `Bearer ${token}`, 'x-haus-ai': who } });   // the name it gives decides nothing

// The Haus tool, run as an AI app runs it.
function tool(port, home_, key = token) {
  const child = spawn(process.execPath, [MAIN, '--mcp'], { env: { ...process.env, HAUS_HOME: home_, HAUS_PORT: String(port), HAUS_AI_KEY: key }, stdio: ['pipe', 'pipe', 'pipe'] });
  const waiting = new Map(); let next = 1;
  createInterface({ input: child.stdout }).on('line', (line) => { const m = JSON.parse(line); waiting.get(m.id)?.(m); waiting.delete(m.id); });
  const ask = (method, params) => new Promise((resolve, reject) => {
    const id = next++, timer = setTimeout(() => reject(new Error(`no answer to ${method}`)), 15000);
    waiting.set(id, (m) => { clearTimeout(timer); resolve(m); });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  return { ask, use: async (name, args = {}) => (await ask('tools/call', { name, arguments: args })).result, stop: () => new Promise((resolve) => { child.on('exit', resolve); child.stdin.end(); }),
    start: () => ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-ai', version: '1' } }) };
}

before(async () => {
  home = autoMintKeys(await startServer({ plainAddressForTests: true, port: PORT, dir, claudeConfigs: [claudeFile], onQuit: () => { quits++; } })); for (const c of ['claude', 'gemini', 'other']) home.room.ackModel(c);   // the person has read these model cards (the Connect gate holds without a model too: round 11, Low e)
  home.server.on('request', (req) => seenByService.push([req.method, req.url, 'authorization' in req.headers]));
  oldToken = readFileSync(join(dir, 'ai-token'), 'utf8').trim();
  token = home.keys.mint('claude-desktop').key.key;
  cookie = String((await call('GET', `/?t=${home.launchSecret}`)).headers['set-cookie']).split(';')[0];
});
after(async () => { await home.close(); });

test('claim: Haus listens on this computer only', () => {
  assert.equal(home.server.address().address, '127.0.0.1');
});

test('claim: nothing from a setup suggestion applies before the person approves it', async () => {
  const before_ = (await me('GET', '/api/room')).json;
  assert.deepEqual([before_.look, before_.control], [null, 0]);
  const s = (await ai('POST', '/ai/setup', { look: { name: 'Night', bg: '#101820', accent: '#ffcc00' }, control: 3, why: 'You work late.' })).json;
  assert.equal(s.state, 'waiting');
  const waiting = (await me('GET', '/api/room')).json, onDisk = readStoredJson(dir, 'room.json');
  assert.deepEqual([waiting.look, waiting.control, waiting.setup.state], [null, 0, 'waiting'], 'suggested, shown, not applied');
  assert.deepEqual([onDisk.look, onDisk.control], [undefined, undefined], 'nor in the file');
  // the AI cannot approve its own suggestion on any door
  for (const [method, path, body] of [['POST', '/ai/setup', { approve: true, id: s.id }], ['POST', '/ai/setup/approve', { id: s.id }], ['PUT', '/ai/setup', { approve: true, id: s.id, state: 'approved' }]]) await ai(method, path, body);
  assert.equal((await call('POST', '/api/setup', { body: { approve: true, id: s.id }, headers: { authorization: `Bearer ${token}`, origin: B } })).status, 401);
  assert.deepEqual([(await me('GET', '/api/room')).json.look, home.room.control()], [null, 0]);
  // a newer suggestion swapped in after the person looked: approving the one they saw is refused, and still nothing applies
  const swapped = (await ai('POST', '/ai/setup', { look: { name: 'Other' }, control: 3, why: 'x' })).json;
  assert.equal((await me('POST', '/api/setup', { approve: true, id: s.id })).status, 409);
  assert.deepEqual([(await me('GET', '/api/room')).json.look, home.room.control()], [null, 0]);
  assert.equal((await me('POST', '/api/setup', { approve: true, id: swapped.id, confirm: true, doubleConfirm: true })).status, 200);
  const after_ = (await me('GET', '/api/room')).json;
  assert.equal(after_.look.name, 'Other'); assert.equal(after_.control, 3, 'only now');
});

test('claim: no AI route signs, approves, pauses, resumes, quits, changes the look or writes Claude\'s settings', async () => {
  const plan = (await ai('POST', '/ai/plans', { title: 'Delete the old files', steps: ['list', 'delete'] })).json;
  const setup = (await ai('POST', '/ai/setup', { look: { name: 'Mine' }, control: 2, why: 'x' })).json;
  const lookBefore = JSON.stringify(home.room.look()), controlBefore = home.room.control();
  const body = { sign: true, approve: true, id: plan.id, state: 'signed', paused: true, quit: true, look: { name: 'Forced' }, control: 3, decidedAt: 1, revoke: true, allow: false, kind: 'other', name: 'Another me' };
  const paths = [`plans/${plan.id}`, `plans/${plan.id}/sign`, `plans/${plan.id}/decide`, 'plans/sign', 'sign', 'decide', 'approve', 'setup/approve', `setup/${setup.id}`, 'pause', 'resume', 'quit', 'stop',
    'connect', 'connect/claude-desktop', 'connect/show', 'keys', `keys/${token.slice(0, 16)}`, 'legacy', 'look', 'control', 'export', 'diagnostics', 'events', '../api/quit', '%2e%2e/api/pause', `../api/plans/${plan.id}`];
  let tried = 0;
  for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) for (const p of paths) {
    const r = await ai(method, `/ai/${p}`, method === 'GET' ? undefined : body); tried++;
    assert.ok([200, 401, 404, 405].includes(r.status), `${method} /ai/${p} -> ${r.status}`);
  }
  // the AI secret on the browser's own routes, with this address as Origin, and as a made-up cookie
  for (const p of [`/api/plans/${plan.id}`, '/api/setup', '/api/pause', '/api/quit', '/api/look', '/api/connect/claude-desktop', '/api/connect/show', `/api/keys/${token.slice(0, 16)}`, '/api/legacy', '/api/tasks', '/api/messages']) {
    for (const headers of [{ authorization: `Bearer ${token}`, origin: B }, { authorization: `Bearer ${token}`, origin: B, cookie: `haus=${token}` }, { 'x-haus-ai': 'Claude', origin: B },
      { authorization: `Bearer ${oldToken}`, origin: B, cookie: `haus=${oldToken}` }]) {
      assert.equal((await call('POST', p, { body: { ...body, text: 'x', title: 'x' }, headers })).status, 401, p); tried++;
    }
  }
  assert.ok(tried > 170);
  assert.deepEqual(home.keys.list().map(k => k.name), ['Claude'], 'no AI made itself a second connection or revoked one'); assert.equal(home.keys.legacyAllowed(), false);
  assert.equal(home.room.plan(plan.id).state, 'waiting', 'not signed');
  assert.equal(home.room.setup().state, 'waiting', 'not approved'); assert.equal(home.room.setup().id, setup.id);
  assert.equal(home.room.paused(), false, 'not paused'); assert.equal(quits, 0, 'not quit');
  assert.deepEqual([JSON.stringify(home.room.look()), home.room.control()], [lookBefore, controlBefore], 'look and control level unchanged');
  assert.equal(existsSync(join(dir, 'Claude')), false, 'Claude\'s settings were not written');
  assert.equal((await me('GET', '/api/room')).status, 200, 'and Haus is still there');
  // while paused the AI can't resume itself either
  home.room.setPaused(true);
  for (const p of ['pause', 'resume', 'ping', 'room', 'tasks', 'notes']) for (const method of ['GET', 'POST']) {
    const r = await ai(method, `/ai/${p}`, method === 'GET' ? undefined : { paused: false });
    assert.equal(r.status, 423, `${method} /ai/${p}`); assert.equal(r.json.error, PAUSED);
  }
  assert.equal(home.room.paused(), true);
  home.room.setPaused(false);
  await me('POST', '/api/setup', { approve: false, id: setup.id });
});

test('claim, read from the code: the AI\'s part of the service never reaches what only the person may do', () => {
  const src = readFileSync(join(ROOT, 'src', 'server.ts'), 'utf8');
  const a = src.indexOf('// ---- your AI (the Haus tool) ----'), b = src.indexOf('// ---- you, in the browser ----'), c = src.indexOf('// ---- pages and files ----');
  assert.ok(a > 0 && b > a && c > b, 'the three parts are where this check expects them');
  const aiPart = src.slice(a, b), browserPart = src.slice(b, c);
  const personOnly = ['room.decide(', 'room.decideSetup(', 'room.answerAsk(', 'room.setPerson(', 'room.setPaused(', 'room.setLook(', 'addToClaudeDesktop(', 'opts.onQuit', 'room.export(', 'keys.mint(', 'keys.revoke(', 'keys.setLegacy(', 'connectInfo(',
    'room.setControl(', 'room.setSelfName(', 'room.tipDone(', 'room.decideDrafts(', 'room.undoDrafts(', 'keys.renameByPerson(',   // v0.2.10: the level, self-names, tips, draft cards, renaming an AI
    'room.clearFriction(', 'room.ackModel(', 'keys.setCap(', 'frictionMarkdown(', 'modelsView(',   // v0.2.10: emptying the friction log and saving it, reading a model card, limiting one AI
    'setAskClaude(', 'room.touchPerson(', 'room.setIdlePolicy(', 'room.resetIdle('];   // v0.3.0 (M9): person presence and idle policy/reset
  for (const name of personOnly) {
    assert.ok(!aiPart.includes(name), `the AI part calls ${name}`);
    assert.ok(browserPart.includes(name), `${name} is in the browser part (so this check looks for the right names)`);
  }
  // and the other way: the AI door's "return" comes before the browser part, so no AI request falls through into it
  assert.match(aiPart.trimEnd().split('\n').slice(-2).join('\n'), /json\(res, 404, \{ error: 'no such route' \}\); return;\s*\n\s*\}$/);
  // the tool an AI app runs never speaks to the browser's routes and has no tool for the person's decisions
  const mcp = readFileSync(join(ROOT, 'src', 'mcp.ts'), 'utf8');
  assert.ok(!/['"`]\/api\//.test(mcp), 'mcp.ts names no /api/ route'); assert.ok(!/cookie/i.test(mcp));
  const names = [...mcp.matchAll(/\{ name: '(haus_[a-z_]+)'/g)].map(m => m[1]);
  assert.equal(names.length, 24); assert.ok(!names.some(n => /sign|decide|approve|answer|pause|resume|quit|connect|look/.test(n)), names.join());
});

test('claim: what an AI writes reaches the page as data, never as markup; the pages allow no inline script', async () => {
  // Haus is restarted here (same data folder): the claim before this one spent the minute's write cap on purpose.
  await home.close();
  home = autoMintKeys(await startServer({ plainAddressForTests: true, port: PORT, dir, claudeConfigs: [claudeFile], onQuit: () => { quits++; } })); for (const c of ['claude', 'gemini', 'other']) home.room.ackModel(c);   // the person has read these model cards (the Connect gate holds without a model too: round 11, Low e)
  home.server.on('request', (req) => seenByService.push([req.method, req.url, 'authorization' in req.headers]));
  cookie = String((await call('GET', `/?t=${home.launchSecret}`)).headers['set-cookie']).split(';')[0];
  const evil = '<img src=x onerror=alert(1)><script>alert(2)</script>"\'&lt;';
  for (const [path, body] of [['/ai/messages', { text: evil }], ['/ai/plans', { title: evil, steps: [evil] }], ['/ai/tasks', { title: evil, notes: evil }],
    ['/ai/notes', { text: evil }], ['/ai/setup', { look: { name: evil }, control: 1, why: evil }]]) assert.equal((await ai('POST', path, body, evil)).status, 200, path);
  assert.equal((await ai('POST', '/ai/tasks', { title: 'x', owner: evil })).status, 400, 'a task goes to the person, nobody, or an AI the person connected: no other name');
  assert.equal((await me('POST', '/api/connect/show', { kind: 'other', name: '<b>Bot</b>' })).json.ai.name, '<b>Bot</b>', 'a name the person types is text like any other');
  const r = await me('GET', '/api/room');
  assert.match(r.headers['content-type'], /^application\/json/); assert.equal(r.headers['x-content-type-options'], 'nosniff');
  const j = r.json, m = j.messages.find(x => x.text === evil), p = j.plans.find(x => x.title === evil), t = j.tasks.find(x => x.title === evil);
  assert.ok(m && p && t, 'kept exactly as written: text, not something to clean into markup');
  assert.deepEqual([p.steps[0], t.notes, j.notes.find(n => n.text === evil)?.text, j.setup.why], [evil, evil, evil, evil]);
  await me('POST', '/api/setup', { approve: false, id: j.setup.id });
  for (const path of ['/', '/setup']) {
    const page = await call('GET', path), csp = page.headers['content-security-policy'];
    assert.match(csp, /script-src 'self'(;|$)/); assert.match(csp, /style-src 'self'(;|$)/); assert.match(csp, /object-src 'none'/); assert.match(csp, /base-uri 'none'/);
    assert.ok(!/unsafe-inline|unsafe-eval|\*/.test(csp), csp);
    assert.ok(!/<script(?![^>]*\ssrc=)[^>]*>|\son[a-z]+\s*=|<style|style\s*=\s*"/i.test(page.text), `${path} holds no inline script, handler or style`);
  }
  // the room's script places text with textContent only: none of the ways to turn a string into markup or code is in it
  const roomJs = readFileSync(join(ROOT, 'ui', 'room.js'), 'utf8');
  for (const sink of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'DOMParser', 'srcdoc', 'eval(', 'new Function', 'createContextualFragment', 'setHTML', 'javascript:']) assert.ok(!roomJs.includes(sink), `room.js uses ${sink}`);
  assert.ok(readdirSync(join(ROOT, 'ui')).includes('room.js'));
});

test('claim: the caps hold. The 31st AI write in a minute is refused and writes nothing', async () => {
  // a fresh service, so this minute's count starts at zero
  const d = mkdtempSync(join(tmpdir(), 'haus-claims-cap-')), port = PORT + 20;
  const h = autoMintKeys(await startServer({ plainAddressForTests: true, port, dir: d }));
  try {
    const t = h.keys.mint('claude-desktop').key.key;
    const post = (path, body) => call('POST', path, { port, body, headers: { authorization: `Bearer ${t}` } });
    const kinds = [['/ai/messages', { text: 'm' }], ['/ai/tasks', { title: 't' }], ['/ai/notes', { text: 'n', append: true }]];
    for (let i = 0; i < LIMITS.aiWritesPerMinute; i++) assert.equal((await post(...kinds[i % 3])).status, 200, `write ${i + 1}`);
    assert.equal(LIMITS.aiWritesPerMinute, 30);
    for (const [path, body] of [...kinds, ['/ai/plans', { title: 'p', steps: ['s'] }], ['/ai/setup', { look: {}, control: 1, why: 'w' }], ['/ai/tasks/1', { status: 'done' }]]) {
      const r = await post(path, body);
      assert.equal(r.status, 429, `the 31st write (${path})`); assert.match(r.json.error, /30 writes a minute from each AI/);
    }
    assert.deepEqual([h.room.counts().messages, h.room.counts().tasks, h.room.notes('Claude').text, h.room.plans().length, h.room.setup()], [10, 10, Array(10).fill('n').join('\n'), 0, undefined], 'nothing past the cap was written');
    assert.equal(h.room.tasks()[0].status, 'open');
    assert.equal((await call('GET', '/ai/room', { port, headers: { authorization: `Bearer ${t}` } })).status, 200, 'reading is not a write');
  } finally { await h.close(); }
});

test('claim: the caps hold. The 21st open page and the 21st waiting AI are refused', async () => {
  const open = (path, headers) => new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: PORT, path, headers }, (res) => { res.resume(); resolve({ status: res.statusCode, close: () => req.destroy() }); });
    req.on('error', reject); req.end();
  });
  const pages = [];
  for (let i = 0; i < LIMITS.streams; i++) { const s = await open('/api/events', { cookie, 'x-haus-session': home.localToken }); assert.equal(s.status, 200, `page ${i + 1}`); pages.push(s); }
  assert.equal(LIMITS.streams, 20);
  assert.equal((await call('GET', '/api/events', { headers: { cookie, 'x-haus-session': home.localToken } })).status, 429, 'the 21st page');
  for (const s of pages) s.close();
  const waits = [];
  // A few waits each (outside review, Low: one AI can't hold all 20): five AIs with four each fill the 20 places.
  assert.equal(LIMITS.waitersPerAi, 4);
  const waitKeys = Array.from({ length: LIMITS.waiters / LIMITS.waitersPerAi }, (_, i) => home.keys.mint('other', `Waiter ${i + 1}`).key.key);
  const waitAs = (k) => call('GET', `/ai/wait?since=${home.room.lastId()}&timeout=6000`, { headers: { authorization: `Bearer ${k}` } });
  for (let i = 0; i < LIMITS.waitersPerAi; i++) waits.push(waitAs(waitKeys[0]));
  await new Promise(r => setTimeout(r, 200));
  assert.equal((await waitAs(waitKeys[0])).status, 429, 'a fifth wait from one AI');
  for (const k of waitKeys.slice(1)) for (let i = 0; i < LIMITS.waitersPerAi; i++) waits.push(waitAs(k));
  await new Promise(r => setTimeout(r, 300));
  assert.equal(LIMITS.waiters, 20);
  assert.equal((await ai('GET', `/ai/wait?since=${home.room.lastId()}&timeout=6000`)).status, 429, 'the 21st waiting call');
  home.room.post('you', false, 'everyone can go');
  for (const w of await Promise.all(waits)) assert.equal(w.status, 200);
  await new Promise(r => setTimeout(r, 100));
  assert.equal((await call('GET', '/api/events', { headers: { cookie: 'haus=wrong' } })).status, 401);
});

// A stand-in for "another program took Haus's address first": it records what it is sent.
async function fakeHaus(port, hello) {
  const got = [];
  const server = createServer((req, res) => {
    got.push({ url: req.url, auth: req.headers.authorization, method: req.method });
    const url = new URL(req.url, 'http://x');
    Promise.resolve(url.pathname === '/ai/hello' ? hello(url.searchParams.get('nonce'), url.search) : { status: 200, body: { messages: [], plans: [], last: 0, ok: true, id: 1 } })
      .then(({ status, body }) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body)));
  });
  await new Promise(r => server.listen(port, '127.0.0.1', r));
  return { got, close: () => new Promise(r => { server.closeAllConnections(); server.close(r); }) };
}

test('claim: the tool refuses a fake Haus, and the secret is never sent to it', async () => {
  const realProof = async (search) => (await (await fetch(`${B}/ai/hello${search}`)).json()).proof;    // asked exactly as the tool asked: the nonce and the key's id
  const fakes = {
    'a wrong proof': async () => ({ status: 200, body: { proof: 'f'.repeat(64) } }),
    'the nonce echoed back': async (nonce) => ({ status: 200, body: { proof: nonce } }),
    'no proof, just yes to everything': async () => ({ status: 200, body: { ok: true } }),
    'a proof made with another secret': async (nonce) => ({ status: 200, body: { proof: helloProof('0'.repeat(64), PORT + 30, nonce) } }),
    'a proof made with the old shared secret, which any AI app on this computer holds': async (nonce) => ({ status: 200, body: { proof: helloProof(oldToken, PORT + 30, nonce) } }),
    'a proof made with the key\'s id alone (the part that is no secret)': async (nonce) => ({ status: 200, body: { proof: helloProof(token.slice(0, 16), PORT + 30, nonce) } }),
    'a real proof passed along from the real Haus on another port': async (nonce, search) => ({ status: 200, body: { proof: await realProof(search) } }),
    'a proof that is not text': async () => ({ status: 200, body: { proof: { length: 64 } } }),
    'an error page': async () => ({ status: 500, body: {} }),
  };
  for (const [what, hello] of Object.entries(fakes)) {
    const fake = await fakeHaus(PORT + 30, hello), t = tool(PORT + 30, dir);
    try {
      await t.start();
      for (const [name, args] of [['haus_read_room', {}], ['haus_post', { text: 'secret plans' }], ['haus_notes_write', { text: 'private' }], ['haus_tasks', {}]]) {
        const r = await t.use(name, args);
        assert.equal(r.isError, true, `${what}: ${name}`); assert.equal(r.content[0].text, `Haus: ${NOT_HAUS}`, what);
      }
      assert.match((await t.use('haus_diagnostics')).content[0].text, /not reachable: Something else is answering/, 'diagnostics say so too');
      assert.ok(fake.got.length >= 5, what);
      assert.ok(fake.got.every(g => g.url.startsWith('/ai/hello?nonce=') && g.method === 'GET'), `${what}: only the question went out: ${JSON.stringify(fake.got.map(g => g.url))}`);
      assert.ok(fake.got.every(g => g.auth === undefined), `${what}: the secret was never sent`);
      assert.ok(fake.got.every(g => g.url.endsWith(`&key=${token.slice(0, 16)}`)), 'the question names the key by its id');
      assert.ok(!JSON.stringify(fake.got).includes(token.split('.')[1]) && !JSON.stringify(fake.got).includes(oldToken) && !JSON.stringify(fake.got).includes('secret plans'));
      assert.equal(new Set(fake.got.map(g => g.url)).size, fake.got.length, 'a new nonce every time');
    } finally { await t.stop(); await fake.close(); }
  }
  // a Haus from before v0.2 (it answers 401 "not connected" to hello): named as that, and still not given the secret
  const old = await fakeHaus(PORT + 30, async () => ({ status: 401, body: { error: 'not connected' } })), t = tool(PORT + 30, dir);
  try { await t.start(); assert.equal((await t.use('haus_read_room', { brief: false })).content[0].text, `Haus: ${OLD_HAUS}`); assert.ok(old.got.every(g => g.auth === undefined)); }
  finally { await t.stop(); await old.close(); }
  // something that says it has no such key: the AI is told to ask for a new connection, and the key still isn't sent
  const none = await fakeHaus(PORT + 30, async () => ({ status: 404, body: { error: 'no such key' } })), t2 = tool(PORT + 30, dir);
  try { await t2.start(); assert.equal((await t2.use('haus_post', { text: 'x' })).content[0].text, `Haus: ${REVOKED}`); assert.ok(none.got.length && none.got.every(g => g.auth === undefined)); }
  finally { await t2.stop(); await none.close(); }
  // a tool started with no key of its own (a connection from before round 10) proves the old secret the same way
  const fake = await fakeHaus(PORT + 30, async () => ({ status: 200, body: { proof: 'f'.repeat(64) } })), t3 = tool(PORT + 30, dir, '');
  try { await t3.start(); assert.equal((await t3.use('haus_read_room', { brief: false })).content[0].text, `Haus: ${NOT_HAUS}`); assert.ok(fake.got.length && fake.got.every(g => g.auth === undefined && !g.url.includes('key='))); }
  finally { await t3.stop(); await fake.close(); }
});

test('claim: with the real Haus, every request that carries the secret comes right after its own proof', async () => {
  const t = tool(PORT, dir);
  try {
    await t.start(); seenByService.length = 0;
    assert.equal((await t.use('haus_post', { text: 'through the real door' })).isError, undefined);
    assert.equal((await t.use('haus_tasks')).isError, undefined);
    const log = seenByService.slice();
    assert.ok(log.length >= 4);
    log.forEach(([method, url, secret], i) => {
      if (url.startsWith('/ai/hello')) assert.equal(secret, false, 'the question carries no secret');
      else { assert.equal(secret, true); assert.ok(log[i - 1][1].startsWith('/ai/hello'), `${method} ${url} came right after a proof`); }
    });
    assert.equal(log.filter(([, , secret]) => secret).length, 4, 'two tools: a check and the call, each');
  } finally { await t.stop(); }
});
