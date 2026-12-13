// The Haus tool (mcp.ts) as an AI app runs it: `node dist/main.js --mcp`, JSON-RPC over stdin/stdout, against a Home
// this test starts. Then once more with no Home open, where the tool opens it itself.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'haus-mcp-'));
process.env.HAUS_HOME = dir;
const { startServer } = await import('../dist/server.js');
const { VERSION } = await import('../dist/version.js');
const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const PORT = 4402;

// A small MCP client: one JSON message per line, answers matched by id.
function client(port, home, command = process.execPath, args = [MAIN, '--mcp']) {
  const child = spawn(command, args, { env: { ...process.env, HAUS_HOME: home, HAUS_PORT: String(port) }, stdio: ['pipe', 'pipe', 'pipe'] });
  const waiting = new Map(); let next = 1, stderr = '';
  child.stderr.on('data', d => { stderr += d; });
  createInterface({ input: child.stdout }).on('line', (line) => {
    const m = JSON.parse(line);                       // anything on stdout that isn't JSON-RPC fails the test here
    assert.equal(m.jsonrpc, '2.0');
    waiting.get(m.id)?.(m); waiting.delete(m.id);
  });
  const ask = (method, params) => new Promise((resolve, reject) => {
    const id = next++;
    const timer = setTimeout(() => reject(new Error(`no answer to ${method}. stderr: ${stderr}`)), 15000);
    waiting.set(id, (m) => { clearTimeout(timer); resolve(m); });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  const tool = async (name, args = {}) => (await ask('tools/call', { name, arguments: args })).result;
  const raw = (line) => new Promise((resolve) => { waiting.set(null, resolve); child.stdin.write(line + '\n'); });
  const stop = () => new Promise((resolve) => { child.on('exit', resolve); child.stdin.end(); });
  return { child, ask, tool, raw, stop, notify: (method) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method }) + '\n') };
}

let home, c;
before(async () => { home = await startServer({ port: PORT, dir }); c = client(PORT, dir); });
after(async () => { await c.stop(); await home.close(); });

test('initialize: protocol version echoed, tools offered, named as Haus', async () => {
  const r = await c.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-ai', version: '1.0' } });
  assert.equal(r.result.protocolVersion, '2025-06-18');
  assert.deepEqual(r.result.capabilities, { tools: {} });
  assert.deepEqual(r.result.serverInfo, { name: 'haus', version: VERSION.slice(1) });
  assert.match(r.result.instructions, /signature/);
  c.notify('notifications/initialized');             // a notification gets no answer
  assert.deepEqual((await c.ask('ping')).result, {});
});

test('tools/list: read, wait, post, propose plan, propose setup, check, diagnostics; and no tool that signs', async () => {
  const { tools } = (await c.ask('tools/list')).result;
  assert.deepEqual(tools.map(t => t.name).sort(), ['haus_check_plan', 'haus_diagnostics', 'haus_post', 'haus_propose_plan', 'haus_propose_setup', 'haus_read_room', 'haus_wait_for_message']);
  for (const t of tools) { assert.equal(t.inputSchema.type, 'object'); assert.ok(t.description.length > 20); }
  assert.ok(!tools.some(t => /sign|decide|approve|pause|resume/i.test(t.name)));
});

test('haus_post writes into the room as the AI; haus_read_room reads it back with the person\'s messages', async () => {
  const posted = await c.tool('haus_post', { text: 'Hello from the tool.' });
  assert.equal(posted.isError, undefined); assert.equal(posted.content[0].text, 'posted #1');
  assert.deepEqual(home.room.messages().map(m => [m.who, m.ai, m.text]), [['Claude', true, 'Hello from the tool.']]);
  home.room.post('you', false, 'Hi. Can you see this?');
  const read = (await c.tool('haus_read_room')).content[0].text;
  assert.match(read, /#1 Claude \(AI\): Hello from the tool\./); assert.match(read, /#2 the person: Hi\. Can you see this\?/); assert.match(read, /last id: 2/);
  assert.match((await c.tool('haus_read_room', { since: 2 })).content[0].text, /\(no new messages\)/);
  const empty = await c.tool('haus_post', { text: '   ' });
  assert.equal(empty.isError, true); assert.match(empty.content[0].text, /empty/);
});

test('a plan: proposed by the tool, signed only by the person, then seen as signed', async () => {
  const said = (await c.tool('haus_propose_plan', { title: 'Rename the files', steps: ['list them', 'rename them'] })).content[0].text;
  const id = /plan ([a-f0-9]{12})/.exec(said)[1];
  assert.match((await c.tool('haus_read_room')).content[0].text, new RegExp(`plan ${id} by Claude: Rename the files \\(waiting\\)`));
  assert.equal((await c.tool('haus_check_plan', { id })).content[0].text, `plan ${id}: waiting`);
  home.room.decide(id, true);                          // the person, in the browser
  assert.equal((await c.tool('haus_check_plan', { id })).content[0].text, `plan ${id}: signed`);
  assert.equal((await c.tool('haus_check_plan', { id: 'nope' })).isError, true);
});

test('haus_wait_for_message returns when the person writes', async () => {
  const waiting = c.tool('haus_wait_for_message', { since: home.room.lastId(), seconds: 10 });
  setTimeout(() => home.room.post('you', false, 'go ahead'), 200);
  assert.match((await waiting).content[0].text, /the person: go ahead/);
});

test('while the person has paused AI access, every tool says so and nothing is written', async () => {
  home.room.setPaused(true);
  const last = home.room.lastId();
  for (const [name, args] of [['haus_post', { text: 'x' }], ['haus_read_room', {}], ['haus_propose_plan', { title: 't', steps: ['s'] }], ['haus_diagnostics', {}]]) {
    const r = await c.tool(name, args);
    assert.equal(r.isError, true, name); assert.match(r.content[0].text, /paused by the person/, name);
  }
  assert.equal(home.room.lastId(), last);
  home.room.setPaused(false);
  assert.equal((await c.tool('haus_post', { text: 'back' })).content[0].text, `posted #${last + 1}`);
});

test('diagnostics carry the version and events, never what was written; bad calls get JSON-RPC errors', async () => {
  const d = (await c.tool('haus_diagnostics')).content[0].text;
  assert.match(d, new RegExp(`^Haus ${VERSION}`)); assert.match(d, /mcp-init/); assert.match(d, /already open/);
  assert.ok(!/Hello from the tool|go ahead|Rename the files/.test(d));
  assert.equal((await c.ask('tools/call', { name: 'haus_sign_plan', arguments: {} })).error.code, -32602);
  assert.equal((await c.ask('resources/list')).error.code, -32601);
  assert.equal((await c.raw('{not json')).error.code, -32700);
});

test('with no Home open, the tool opens it itself and the room is there', async () => {
  const dir2 = mkdtempSync(join(tmpdir(), 'haus-mcp2-')), port2 = PORT + 10;
  const c2 = client(port2, dir2);
  try {
    await c2.ask('initialize', { protocolVersion: '2030-01-01', clientInfo: { name: 'gemini-cli' } }).then(r => assert.equal(r.result.protocolVersion, '2025-11-25', 'an unknown version gets the newest we speak'));
    assert.equal((await c2.tool('haus_post', { text: 'first in' })).content[0].text, 'posted #1');
    const page = await fetch(`http://127.0.0.1:${port2}/`);
    assert.equal(page.status, 200); assert.match(await page.text(), /<title>Haus: Home<\/title>/);
    assert.match((await c2.tool('haus_read_room')).content[0].text, /#1 Gemini \(AI\): first in/);
    assert.match((await c2.tool('haus_diagnostics')).content[0].text, /opened by this tool/);
  } finally { await c2.stop(); }
  await assert.rejects(fetch(`http://127.0.0.1:${port2}/`), 'the tool closed: its Home went with it');
});
