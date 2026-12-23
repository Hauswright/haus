// Regression test (#46 Task #6): /ai/route/done must only succeed for the AI that routed the task.
// Another authenticated, minted AI must get 403 and leave the original AI's route intact.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../dist/server.js';
import { autoMintKeys } from './_mask-helper.mjs';

test('Task #6: /ai/route/done rejects cross-AI completion with 403 and preserves original route', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-route-done-auth-'));
  const port = 4482;
  const home = autoMintKeys(await startServer({ plainAddressForTests: true, port, dir }));
  const base = `http://127.0.0.1:${port}`;
  try {
    const keyA = home.keys.mint('claude-desktop', 'ClaudeA').key.key;
    const keyB = home.keys.mint('gemini', 'GeminiB').key.key;
    const hdrA = { authorization: `Bearer ${keyA}`, 'content-type': 'application/json' };
    const hdrB = { authorization: `Bearer ${keyB}`, 'content-type': 'application/json' };

    // AI A creates a task and routes it
    const taskRes = await (await fetch(`${base}/ai/tasks`, { method: 'POST', headers: hdrA, body: JSON.stringify({ title: 'Summarize release notes', owner: 'me' }) })).json();
    const taskId = taskRes.id;
    assert.ok(Number.isInteger(taskId));

    const routeRes = await fetch(`${base}/ai/route?task=${taskId}&text=summarize+notes&sorted=question&confidence=1`, { headers: { authorization: `Bearer ${keyA}` } });
    assert.equal(routeRes.status, 200);

    // Attack 1: AI B attempts to overwrite/take over AI A's route record via GET /ai/route?task= -> 403
    const crossRoute = await fetch(`${base}/ai/route?task=${taskId}&text=hijack&sorted=question&confidence=1`, { headers: { authorization: `Bearer ${keyB}` } });
    assert.equal(crossRoute.status, 403, 'another AI must be refused GET /ai/route?task= takeover with 403');
    assert.match((await crossRoute.json()).error, /only the AI that routed/i);

    // Attack 2: AI B attempts to escalate/unlearn AI A's routed task via POST /ai/route/up -> 403
    const crossUp = await fetch(`${base}/ai/route/up`, { method: 'POST', headers: hdrB, body: JSON.stringify({ task: taskId, evidence: 'stuck' }) });
    assert.equal(crossUp.status, 403, 'another AI must be refused POST /ai/route/up with 403');
    assert.match((await crossUp.json()).error, /only the AI that routed/i);

    // Attack 3: AI B attempts to call /ai/route/done on AI A's routed task -> must be 403
    const crossDone = await fetch(`${base}/ai/route/done`, { method: 'POST', headers: hdrB, body: JSON.stringify({ task: taskId }) });
    assert.equal(crossDone.status, 403, 'another AI must be refused /ai/route/done with 403');
    const crossBody = await crossDone.json();
    assert.match(crossBody.error, /only the AI that routed/i);

    // Original AI A can still mark its own routed task done -> 200
    const ownDone = await fetch(`${base}/ai/route/done`, { method: 'POST', headers: hdrA, body: JSON.stringify({ task: taskId }) });
    assert.equal(ownDone.status, 200, 'the AI that routed the task must still be able to mark it done');
  } finally {
    await home.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
