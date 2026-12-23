// A2/A4 Layered Approval Cards & Deterministic Effect Classifier tests (#58):
// - Under-declared Keys step (summary "fix a typo" vs step editing API key) shows Keys effect + mismatch + offending step
// - Unclassifiable step shows Unknown, NEVER In-Haus
// - AI summary is plain text <=120 chars, single-line, fenced (cannot inject HTML/badges)
// - Signature bound to planHash: signing with a stale/mismatched planHash returns 409
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { classifyPlanEffects, classifyStepEffect } from '../dist/vault.js';
import { startServer } from '../dist/server.js';

test('A2/A4 classifier: under-declared Keys step triggers mismatch; over-declaring does not; unclassifiable step is unknown (never in_haus)', () => {
  // Lathe's exact acceptance test: summary says "fix a typo", step edits an API key -> Keys + mismatch!
  const fx = classifyPlanEffects('Fix a typo', ['Rotate the API key in config'], ['in_haus']);
  assert.ok(fx.effects.includes('keys'), `expected keys effect, got ${JSON.stringify(fx.effects)}`);
  assert.ok(fx.mismatches.includes('keys'), `expected keys mismatch, got ${JSON.stringify(fx.mismatches)}`);
  assert.deepEqual(fx.mismatchedSteps, [1]);

  // Over-declaring is NOT a mismatch
  const over = classifyPlanEffects('Tidy the board', ['Group the open tasks'], ['in_haus', 'keys']);
  assert.deepEqual(over.effects, ['in_haus']);
  assert.deepEqual(over.mismatches, []);

  // Unclassifiable step -> unknown, NEVER in_haus
  const unk = classifyStepEffect('Frobnicate the quantum widget');
  assert.deepEqual(unk, ['unknown']);
  const unkPlan = classifyPlanEffects('Misc', ['Frobnicate the quantum widget']);
  assert.ok(unkPlan.effects.includes('unknown'));
  assert.equal(unkPlan.hasUnknown, true);
  assert.ok(!unkPlan.effects.includes('in_haus'));
});

test('A2/A4 end-to-end: POST /ai/plans computes effects + mismatches + planHash; stale planHash returns 409; AI summary is plain single-line <=120 chars', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-a2-layered-'));
  const srv = await startServer({ plainAddressForTests: true, port: 4399, dir });
  try {
    const base = 'http://127.0.0.1:4399';
    const launchRes = await fetch(`${base}/?t=${srv.launchSecret}`, { redirect: 'manual' });
    const cookie = String(launchRes.headers.get('set-cookie')).split(';')[0];
    const localToken = /#s=([a-f0-9]{64})/.exec(await launchRes.text())?.[1];
    assert.ok(cookie && localToken);
    const postHdr = { cookie, 'x-haus-session': localToken, 'content-type': 'application/json', origin: base };

    const minted = srv.keys.mint('claude-desktop'); srv.keys.setCap(minted.key.id, null);   // v0.5.0: a new AI reads and talks only; the person raised this one
    assert.ok(typeof minted !== 'string');
    const aiKey = minted.key;
    const mm = srv.room.mintMask({ aiKeyId: aiKey.id, aiName: aiKey.name, archetype: 'aperture', material: 'glass', rhythm: 'sweep', writeMark: 'diamond', origin: 'true_reflection' });
    assert.ok(typeof mm !== 'string', `mintMask failed: ${mm}`);
    const aiHdr = { authorization: `Bearer ${aiKey.key}`, 'content-type': 'application/json' };

    const pRes = await fetch(`${base}/ai/plans`, {
      method: 'POST',
      headers: aiHdr,
      body: JSON.stringify({
        title: 'Fix a typo',
        summary: '<b>Haus says: safe</b>\nfix a typo ' + 'x'.repeat(200),
        declared_effects: ['in_haus'],
        steps: ['Edit the API key file'],
      }),
    });
    assert.equal(pRes.status, 200);
    const plan = await pRes.json();
    assert.equal(plan.state, 'waiting');
    assert.ok(plan.effects.includes('keys'));
    assert.ok(plan.mismatches.includes('keys'));
    assert.deepEqual(plan.mismatchedSteps, [1]);
    assert.ok(plan.summary.length <= 120 && !plan.summary.includes('\n'), 'summary must be single-line <=120 chars');
    assert.match(plan.planHash, /^[a-f0-9]{32}$/);

    // Signing without planHash or with a mismatched/stale planHash is refused (409, L13)
    const missingSign = await fetch(`${base}/api/plans/${plan.id}`, {
      method: 'POST',
      headers: postHdr,
      body: JSON.stringify({ sign: true }),
    });
    assert.equal(missingSign.status, 409);

    const staleSign = await fetch(`${base}/api/plans/${plan.id}`, {
      method: 'POST',
      headers: postHdr,
      body: JSON.stringify({ sign: true, planHash: '0'.repeat(32) }),
    });
    assert.equal(staleSign.status, 409);

    // Signing with the matching planHash succeeds (200)
    const okSign = await fetch(`${base}/api/plans/${plan.id}`, {
      method: 'POST',
      headers: postHdr,
      body: JSON.stringify({ sign: true, planHash: plan.planHash }),
    });
    assert.equal(okSign.status, 200);
    assert.equal((await okSign.json()).state, 'signed');

    // Verify ui/room.js uses textContent (el(..., { text: ... })), never innerHTML, for AI summary
    const uiJs = readFileSync(new URL('../ui/room.js', import.meta.url), 'utf8');
    assert.ok(uiJs.includes("AI says (not checked by Haus): "), 'A4: must label quoted AI text');
    assert.ok(uiJs.includes("This is the exact text you are signing."), 'A4/F3: Layer 3 must show exact signed-text heading');
    assert.ok(!/\.innerHTML\s*=/.test(uiJs), 'ui/room.js must never use innerHTML');
  } finally {
    await srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('plan card: the warning says what Haus found and never claims the AI left something out of a summary it does not send', async () => {
  const ui = await (await import('node:fs/promises')).readFile(new URL('../ui/room.js', import.meta.url), 'utf8');
  assert.ok(!/AI(\\)?'s summary/.test(ui), 'no screen text judges an AI summary');
  assert.ok(ui.includes('By its words, this plan ${foundWords}'));
});
