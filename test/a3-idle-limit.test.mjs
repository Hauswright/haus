// A3 (#58): per-AI unprompted idle limit — persisted encrypted in room.json, survives restarts,
// returns 429 idle_paused on unprompted calls when tripped, asked-for work still runs,
// AI cannot raise or reset its own limit, and /api/room matches haus.log.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../dist/server.js';

async function launch(base, secret) {
  const launchRes = await fetch(`${base}/?t=${secret}`, { redirect: 'manual' });
  const cookie = String(launchRes.headers.get('set-cookie')).split(';')[0];
  const localToken = /#s=([a-f0-9]{64})/.exec(await launchRes.text())?.[1];
  assert.ok(cookie && localToken);
  return { cookie, 'x-haus-session': localToken, 'content-type': 'application/json', origin: base };
}

test('A3 idle limit: maxCalls & timeoutMinutes trip 429 idle_paused, asked-for still runs, survives restart encrypted, AI cannot raise/reset, room matches log', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-a3-idle-'));
  let srv = await startServer({ port: 4397, dir });
  let base = 'http://127.0.0.1:4397';
  try {
    let postHdr = await launch(base, srv.launchSecret);
    const minted = srv.keys.mint('claude-desktop');
    assert.ok(typeof minted !== 'string');
    const aiKey = minted.key;
    const mm = srv.room.mintMask({ aiKeyId: aiKey.id, aiName: aiKey.name, archetype: 'aperture', material: 'glass', rhythm: 'sweep', writeMark: 'diamond', origin: 'true_reflection' });
    assert.ok(typeof mm !== 'string', `mintMask failed: ${mm}`);
    const aiHdr = { authorization: `Bearer ${aiKey.key}`, 'content-type': 'application/json' };

    // 1. AI cannot change or reset idle policy
    const aiTry = await fetch(`${base}/api/idle-policy`, {
      method: 'POST',
      headers: aiHdr,
      body: JSON.stringify({ timeoutMinutes: 999, maxCalls: 999, resetAll: true }),
    });
    assert.equal(aiTry.status, 401);

    // 2. Human sets a tight limit (2 unprompted calls, 15 min)
    const setRes = await fetch(`${base}/api/idle-policy`, {
      method: 'POST',
      headers: postHdr,
      body: JSON.stringify({ timeoutMinutes: 15, maxCalls: 2 }),
    });
    assert.equal(setRes.status, 200);

    // 3. First 2 unprompted calls succeed; 3rd returns 429 idle_paused
    for (let i = 1; i <= 2; i++) {
      const r = await fetch(`${base}/ai/messages`, {
        method: 'POST',
        headers: { ...aiHdr, 'x-haus-unprompted': '1' },
        body: JSON.stringify({ text: `unprompted note ${i}` }),
      });
      assert.equal(r.status, 200);
    }
    const pausedRes = await fetch(`${base}/ai/messages`, {
      method: 'POST',
      headers: { ...aiHdr, 'x-haus-unprompted': '1' },
      body: JSON.stringify({ text: 'unprompted note 3 should pause' }),
    });
    assert.equal(pausedRes.status, 429);
    const pausedJson = await pausedRes.json();
    assert.equal(pausedJson.code, 'idle_paused');
    assert.equal(pausedJson.usage.calls, 2);
    assert.equal(pausedJson.usage.paused, true);

    // 4. Asked-for work still runs (200) while idle_paused
    const askedRes = await fetch(`${base}/ai/messages`, {
      method: 'POST',
      headers: aiHdr,
      body: JSON.stringify({ text: 'answering what the person asked' }),
    });
    assert.equal(askedRes.status, 200);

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

    // 7. Restart does NOT reset idle usage or idle_paused
    await srv.close();
    srv = await startServer({ port: 4396, dir });
    base = 'http://127.0.0.1:4396';
    postHdr = await launch(base, srv.launchSecret);
    const afterRestart = await fetch(`${base}/ai/messages`, {
      method: 'POST',
      headers: { ...aiHdr, 'x-haus-unprompted': '1' },
      body: JSON.stringify({ text: 'after restart still paused' }),
    });
    assert.equal(afterRestart.status, 429);
    assert.equal((await afterRestart.json()).code, 'idle_paused');

    // 8. Human reset clears pause, then N minutes with no person present trips idle_paused immediately
    const resetRes = await fetch(`${base}/api/idle-policy`, {
      method: 'POST',
      headers: postHdr,
      body: JSON.stringify({ resetAiKeyId: aiKey.id }),
    });
    assert.equal(resetRes.status, 200);
    // Simulate person last active 20 minutes ago (> 15 min timeout)
    srv.room.touchPerson(Date.now() - 20 * 60_000);
    const timeoutRes = await fetch(`${base}/ai/messages`, {
      method: 'POST',
      headers: aiHdr,
      body: JSON.stringify({ text: 'unprompted after 20 min away', unprompted: true }),
    });
    assert.equal(timeoutRes.status, 429);
    const timeoutJson = await timeoutRes.json();
    assert.equal(timeoutJson.code, 'idle_paused');
    assert.ok(timeoutJson.usage.minutes >= 15);
  } finally {
    await srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
