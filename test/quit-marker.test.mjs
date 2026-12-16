// F2: Quit Haus leaves a persistent `quit-by-person` marker in the data folder so a separate
// `--mcp` process cannot restart Home until the person starts Haus again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { startServer } from '../dist/server.js';

async function launch(base, secret) {
  const launchRes = await fetch(`${base}/?t=${secret}`, { redirect: 'manual' });
  const cookie = String(launchRes.headers.get('set-cookie')).split(';')[0];
  const localToken = /#s=([a-f0-9]{64})/.exec(await launchRes.text())?.[1];
  assert.ok(cookie && localToken);
  return { cookie, 'x-haus-session': localToken, 'content-type': 'application/json', origin: base };
}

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

test('F2: Quit Haus writes quit-by-person marker; a separate --mcp process refuses to restart Home until person starts Haus again', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-f2-quit-'));
  const port = 4389;
  const base = `http://127.0.0.1:${port}`;
  let quitCalled = false;
  let srv = await startServer({ port, dir, onQuit: () => { quitCalled = true; void srv.close(); } });
  let mcp1, personProc, mcp2;
  try {
    const postHdr = await launch(base, srv.launchSecret);
    const minted = srv.keys.mint('claude-desktop');
    assert.ok(typeof minted !== 'string');
    const aiKey = minted.key;
    const mm = srv.room.mintMask({ aiKeyId: aiKey.id, aiName: aiKey.name, archetype: 'aperture', material: 'glass', rhythm: 'sweep', writeMark: 'diamond', origin: 'true_reflection' });
    assert.ok(typeof mm !== 'string');

    // 1. Person presses Quit Haus -> 200, quit-by-person marker written, server stops
    const qRes = await fetch(`${base}/api/quit`, { method: 'POST', headers: postHdr, body: '{}' });
    assert.equal(qRes.status, 200);
    await new Promise(r => setTimeout(r, 250));
    assert.equal(quitCalled, true);
    assert.equal(existsSync(join(dir, 'quit-by-person')), true, 'quit-by-person marker must be written on /api/quit');

    // 2. A separate --mcp process calls haus_post -> MUST refuse and MUST NOT restart Home
    mcp1 = startMcp(port, dir, aiKey.key);
    await mcp1.rpc(1, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    const postAfterQuit = await mcp1.rpc(2, 'tools/call', { name: 'haus_post', arguments: { text: 'trying to restart Home after Quit' } });
    assert.equal(postAfterQuit.result?.isError, true);
    assert.match(JSON.stringify(postAfterQuit), /The person quit Haus/);
    // Confirm the address still gives no answer (Home was NOT restarted)
    let answered = false;
    try { await fetch(`${base}/ai/ping`); answered = true; } catch { answered = false; }
    assert.equal(answered, false, 'Home must stay stopped after Quit Haus');
    mcp1.mcp.kill();

    // 3. A person start (`node dist/main.js --no-open`) removes quit-by-person and brings Home back
    personProc = spawn(process.execPath, ['dist/main.js', '--no-open'], {
      cwd: process.cwd(),
      env: { ...process.env, HAUS_PORT: String(port), HAUS_HOME: dir },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    // Wait until Home answers /ai/hello
    let up = false;
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch(`${base}/ai/hello?nonce=${'a'.repeat(32)}`);
        if (r.status === 200) { up = true; break; }
      } catch { /* booting */ }
      await new Promise(r => setTimeout(r, 100));
    }
    assert.equal(up, true, 'person start must bring Home back up');
    assert.equal(existsSync(join(dir, 'quit-by-person')), false, 'person start must remove quit-by-person marker');

    // 4. Separate --mcp process can now post again
    mcp2 = startMcp(port, dir, aiKey.key);
    await mcp2.rpc(1, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    const okPost = await mcp2.rpc(2, 'tools/call', { name: 'haus_post', arguments: { text: 'back after person started Haus' } });
    assert.ok(!okPost.result?.isError, `expected success after person start, got ${JSON.stringify(okPost)}`);
  } finally {
    try { mcp1?.mcp.kill(); } catch { /* ignore */ }
    try { mcp2?.mcp.kill(); } catch { /* ignore */ }
    try { personProc?.kill(); } catch { /* ignore */ }
    try { await srv.close(); } catch { /* ignore */ }
    rmSync(dir, { recursive: true, force: true });
  }
});
