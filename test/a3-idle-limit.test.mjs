// A3 + M8 (#58): Haus decides idle from lastPersonAt (never relies on AI self-marking).
// Counts both reads & writes once away >= timeoutMinutes; returns 429 idle_paused with plain stop-polling
// wording; signed plan step progress still runs; survives restart encrypted; AI cannot raise/reset;
// and real `node dist/main.js --mcp` tool calls with no mark hit idle_paused.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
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

test('A3/M8 idle limit: server-decided from lastPersonAt (unmarked writes + reads pause), signed plan steps exempt, survives restart encrypted, AI cannot raise/reset', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-a3-idle-'));
  let srv = await startServer({ plainAddressForTests: true, port: 4397, dir });
  let base = 'http://127.0.0.1:4397';
  try {
    let postHdr = await launch(base, srv.launchSecret);
    const minted = srv.keys.mint('claude-desktop'); srv.keys.setCap(minted.key.id, null);   // v0.5.0: a new AI reads and talks only; the person raised this one
    assert.ok(typeof minted !== 'string');
    const aiKey = minted.key;
    const mm = srv.room.mintMask({ aiKeyId: aiKey.id, aiName: aiKey.name, archetype: 'aperture', material: 'glass', rhythm: 'sweep', writeMark: 'diamond', origin: 'true_reflection' });
    assert.ok(typeof mm !== 'string', `mintMask failed: ${mm}`);
    const aiHdr = { authorization: `Bearer ${aiKey.key}`, 'content-type': 'application/json' };

    // Create & sign a plan while person is present so we can verify signed-plan step updates stay exempt while idle_paused
    const pRes = await fetch(`${base}/ai/plans`, {
      method: 'POST',
      headers: aiHdr,
      body: JSON.stringify({ title: 'Tidy notes', steps: ['Group notes'] }),
    });
    assert.equal(pRes.status, 200);
    const plan = await pRes.json();
    const sRes = await fetch(`${base}/api/plans/${plan.id}`, {
      method: 'POST',
      headers: postHdr,
      body: JSON.stringify({ sign: true, planHash: plan.planHash }),
    });
    assert.equal(sRes.status, 200);

    // 1. AI cannot change or reset idle policy
    const aiTry = await fetch(`${base}/api/idle-policy`, {
      method: 'POST',
      headers: aiHdr,
      body: JSON.stringify({ timeoutMinutes: 999, maxCalls: 999, resetAll: true }),
    });
    assert.equal(aiTry.status, 401);

    // 2. Human sets limit: 15 min away, 2 idle Haus calls
    const setRes = await fetch(`${base}/api/idle-policy`, {
      method: 'POST',
      headers: postHdr,
      body: JSON.stringify({ timeoutMinutes: 15, maxCalls: 2 }),
    });
    assert.equal(setRes.status, 200);

    // 3. Person away 60 minutes -> unmarked calls (write + read) are counted by Haus without any AI mark
    srv.room.touchPerson(Date.now() - 60 * 60_000);
    const r1 = await fetch(`${base}/ai/messages`, {
      method: 'POST',
      headers: aiHdr,
      body: JSON.stringify({ text: 'unmarked post 1 while person away' }),
    });
    assert.equal(r1.status, 200);
    const r2 = await fetch(`${base}/ai/room`, { headers: aiHdr });
    assert.equal(r2.status, 200);

    // 3rd unmarked call (write) -> 429 idle_paused
    const pausedWrite = await fetch(`${base}/ai/messages`, {
      method: 'POST',
      headers: aiHdr,
      body: JSON.stringify({ text: 'unmarked post 3 must pause' }),
    });
    assert.equal(pausedWrite.status, 429);
    const pausedJson = await pausedWrite.json();
    assert.equal(pausedJson.code, 'idle_paused');
    assert.match(pausedJson.error, /Stop calling Haus until the person does something in Home/i);
    assert.equal(pausedJson.usage.calls, 2);
    assert.equal(pausedJson.usage.paused, true);

    // 4th unmarked call (read/poll) while paused -> STILL 429 idle_paused
    const pausedRead = await fetch(`${base}/ai/room`, { headers: aiHdr });
    assert.equal(pausedRead.status, 429);
    assert.equal((await pausedRead.json()).code, 'idle_paused');

    // 4. Progress on a plan the person already signed STILL runs (200) while idle_paused
    const stepRes = await fetch(`${base}/ai/plans/${plan.id}/steps`, {
      method: 'POST',
      headers: aiHdr,
      body: JSON.stringify({ step: 1, state: 'done', note: 'Finished while away' }),
    });
    assert.equal(stepRes.status, 200);

    // 5. Persisted encrypted in room.json (no plaintext idleUsage on disk)
    const rawDisk = readFileSync(join(dir, 'room.json'), 'utf8');
    assert.ok(!rawDisk.includes('idleUsage'), 'room.json must stay sealed/encrypted on disk');

    // 6. On-screen /api/room number matches haus.log in /api/diagnostics
    const roomJson = await (await fetch(`${base}/api/room`, { headers: postHdr })).json();
    const diagJson = await (await fetch(`${base}/api/diagnostics`, { headers: postHdr })).json();
    assert.equal(roomJson.idleUsage[aiKey.id].calls, 2);
    assert.equal(roomJson.idleUsage[aiKey.id].paused, true);
    const logHasPaused = (diagJson.log ?? []).some((line) => String(line).includes('idle-paused') && String(line).includes(aiKey.id));
    assert.ok(logHasPaused, 'haus.log must contain matching idle-paused entry');

    // 7. Restart does NOT reset idle usage or idle_paused (unmarked call still 429)
    await srv.close();
    srv = await startServer({ plainAddressForTests: true, port: 4396, dir });
    base = 'http://127.0.0.1:4396';
    postHdr = await launch(base, srv.launchSecret);
    const afterRestart = await fetch(`${base}/ai/messages`, {
      method: 'POST',
      headers: aiHdr,
      body: JSON.stringify({ text: 'after restart still paused without mark' }),
    });
    assert.equal(afterRestart.status, 429);
    assert.equal((await afterRestart.json()).code, 'idle_paused');

    // 7b. L20: page reconnect plumbing (the event stream) must NOT move lastPersonAt or unpause AIs
    const beforeTicketAt = srv.room.lastPersonAt();
    const ac = new AbortController(), streamRes = await fetch(`${base}/api/events`, { headers: postHdr, signal: ac.signal });
    assert.equal(streamRes.status, 200); ac.abort();
    assert.equal(srv.room.lastPersonAt(), beforeTicketAt, 'L20: a page listening again must not move lastPersonAt');
    const stillPaused = await fetch(`${base}/ai/messages`, {
      method: 'POST',
      headers: aiHdr,
      body: JSON.stringify({ text: 'still paused after a page listens again' }),
    });
    assert.equal(stillPaused.status, 429);
    assert.equal((await stillPaused.json()).code, 'idle_paused');

    // 8. M9 case 3: non-chat human action (adding a task) counts as presence, lifts idle_paused, and resets calls to 0
    const humanTask = await fetch(`${base}/api/tasks`, {
      method: 'POST',
      headers: postHdr,
      body: JSON.stringify({ title: 'Person at keyboard' }),
    });
    assert.equal(humanTask.status, 200);
    const roomAfterReturn = await (await fetch(`${base}/api/room`, { headers: postHdr })).json();
    assert.equal(roomAfterReturn.idleUsage[aiKey.id].calls, 0, 'M9: returning must reset calls to 0');
    assert.equal(roomAfterReturn.idleUsage[aiKey.id].paused, false, 'M9: non-chat human action must clear paused');

    // 9. M9 case 2: second absence gets the full maxCalls allowance (2) again before pausing on the 3rd
    srv.room.touchPerson(Date.now() - 40 * 60_000);
    assert.equal((await fetch(`${base}/ai/messages`, { method: 'POST', headers: aiHdr, body: JSON.stringify({ text: 'second absence 1' }) })).status, 200);
    assert.equal((await fetch(`${base}/ai/messages`, { method: 'POST', headers: aiHdr, body: JSON.stringify({ text: 'second absence 2' }) })).status, 200);
    const secondPause = await fetch(`${base}/ai/messages`, { method: 'POST', headers: aiHdr, body: JSON.stringify({ text: 'second absence 3' }) });
    assert.equal(secondPause.status, 429);
    assert.equal((await secondPause.json()).code, 'idle_paused');

    // 10. M9 case 1: brand-new room with ZERO chat messages ever posted still counts & pauses 5 hours after boot
    const freshDir = mkdtempSync(join(tmpdir(), 'haus-m9-fresh-'));
    try {
      const freshSrv = await startServer({ plainAddressForTests: true, port: 4390, dir: freshDir });
      try {
        const fiveHoursLater = Date.now() + 5 * 60 * 60_000;
        const c1 = freshSrv.room.checkIdleCall('ai_fresh', 'FreshAI', { now: fiveHoursLater });
        assert.equal(c1.ok, true);
        assert.equal(c1.counted, true, 'M9: fresh room with zero chat messages must count after timeout');
        assert.equal(c1.usage.calls, 1);
      } finally {
        await freshSrv.close();
      }
    } finally {
      rmSync(freshDir, { recursive: true, force: true });
    }
  } finally {
    await srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('M8 real --mcp path: unmarked haus_post calls through stdio MCP hit idle_paused when person is away', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-m8-mcp-'));
  const port = 4395;
  const base = `http://127.0.0.1:${port}`;
  const srv = await startServer({ plainAddressForTests: true, port, dir });
  let mcp;
  try {
    const postHdr = await launch(base, srv.launchSecret);
    const minted = srv.keys.mint('claude-desktop'); srv.keys.setCap(minted.key.id, null);   // v0.5.0: a new AI reads and talks only; the person raised this one
    assert.ok(typeof minted !== 'string');
    const aiKey = minted.key;
    const mm = srv.room.mintMask({ aiKeyId: aiKey.id, aiName: aiKey.name, archetype: 'aperture', material: 'glass', rhythm: 'sweep', writeMark: 'diamond', origin: 'true_reflection' });
    assert.ok(typeof mm !== 'string', `mintMask failed: ${mm}`);

    await fetch(`${base}/api/idle-policy`, {
      method: 'POST',
      headers: postHdr,
      body: JSON.stringify({ timeoutMinutes: 15, maxCalls: 4 }),
    });
    srv.room.touchPerson(Date.now() - 45 * 60_000);

    mcp = spawn(process.execPath, ['dist/main.js', '--mcp'], {
      cwd: process.cwd(),
      env: { ...process.env, HAUS_PORT: String(port), HAUS_AI_KEY: aiKey.key, HAUS_DATA_DIR: dir },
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

    await rpc(1, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    let okCount = 0, pausedResp = '';
    for (let i = 1; i <= 6; i++) {
      const resp = await rpc(i + 1, 'tools/call', { name: 'haus_post', arguments: { text: `mcp post ${i}` } });
      if (!resp.result?.isError) okCount++;
      else { pausedResp = JSON.stringify(resp); break; }
    }
    assert.ok(okCount >= 1 && okCount <= 4, `expected 1..4 accepted MCP calls before idle_paused, got ${okCount}`);
    assert.match(pausedResp, /idle_paused/, `unmarked MCP calls must hit idle_paused, got: ${pausedResp}`);
    assert.match(pausedResp, /Stop calling Haus until the person does something in Home/i);
  } finally {
    try { mcp?.kill(); } catch { /* ignore */ }
    await srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
