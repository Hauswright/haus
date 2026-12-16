// F9: Haus runs only when the person starts it. A --mcp process with no Home running
// leaves the address unanswered and returns a plain sentence; once the person starts Haus,
// the same --mcp process works without restarting.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { AiKeys } from '../dist/keys.js';
import { Room } from '../dist/store.js';

function startMcp(port, dir, aiKey) {
  const mcp = spawn(process.execPath, ['dist/main.js', '--mcp'], {
    cwd: process.cwd(),
    env: { ...process.env, HAUS_PORT: String(port), HAUS_AI_KEY: aiKey, HAUS_HOME: dir },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let buf = '';
  const pending = new Map();
  mcp.stdout.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    for (let nl = buf.indexOf('\n'); nl !== -1; nl = buf.indexOf('\n')) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.id !== undefined && pending.has(msg.id)) {
          pending.get(msg.id)(msg);
          pending.delete(msg.id);
        }
      } catch { /* ignore */ }
    }
  });
  const rpc = (id, method, params = {}) => new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`MCP timeout for ${method}`)), 8000);
    pending.set(id, (msg) => { clearTimeout(t); resolve(msg); });
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  return { mcp, rpc };
}

test('F9: --mcp never starts Home when Haus is not running; once the person starts Haus, the same --mcp process works', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-f9-person-starts-'));
  const port = 4389;
  const base = `http://127.0.0.1:${port}`;
  let mcpHandle, personProc;
  try {
    // Pre-mint a keyed AI + Day-1 mask in dir (as on day 2 after a PC restart)
    const keys = new AiKeys(dir);
    const minted = keys.mint('claude-desktop');
    assert.ok(typeof minted !== 'string');
    const aiKey = minted.key;
    const room = new Room(dir);
    const mm = room.mintMask({ aiKeyId: aiKey.id, aiName: aiKey.name, archetype: 'aperture', material: 'glass', rhythm: 'sweep', writeMark: 'diamond', origin: 'true_reflection' });
    assert.ok(typeof mm !== 'string');

    // 1. With NO Home running, --mcp returns the plain sentence and leaves the address unanswered
    mcpHandle = startMcp(port, dir, aiKey.key);
    await mcpHandle.rpc(1, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    const beforeStart = await mcpHandle.rpc(2, 'tools/call', { name: 'haus_post', arguments: { text: 'hello while Haus is off' } });
    assert.equal(beforeStart.result?.isError, true);
    assert.match(JSON.stringify(beforeStart), /Haus is not running\. Ask the person to start Haus; then try again\./);
    let answered = false;
    try { await fetch(`${base}/ai/ping`); answered = true; } catch { answered = false; }
    assert.equal(answered, false, 'F9: --mcp must leave the port unanswered when Haus is not running');

    // 2. Person starts Haus (`node dist/main.js --no-open`)
    personProc = spawn(process.execPath, ['dist/main.js', '--no-open'], {
      cwd: process.cwd(),
      env: { ...process.env, HAUS_PORT: String(port), HAUS_HOME: dir },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let up = false;
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch(`${base}/ai/hello?nonce=${'a'.repeat(32)}`);
        if (r.status === 200) { up = true; break; }
      } catch { /* booting */ }
      await new Promise(r => setTimeout(r, 100));
    }
    assert.equal(up, true, 'person start must bring Home up');

    // 3. The SAME --mcp process now posts cleanly
    const afterStart = await mcpHandle.rpc(3, 'tools/call', { name: 'haus_post', arguments: { text: 'hello now that person started Haus' } });
    assert.ok(!afterStart.result?.isError, `expected success after person start, got ${JSON.stringify(afterStart)}`);
  } finally {
    try { mcpHandle?.mcp.kill(); } catch { /* ignore */ }
    try { personProc?.kill(); } catch { /* ignore */ }
    rmSync(dir, { recursive: true, force: true });
  }
});
