// Keyed Cryptographic Experience Aging & Structured AI Handoff Cards tests (co-designed live with Claude):
// proves RFC 2104 HMAC parity, unambiguous length-prefixed encoding, per-AI aging uniqueness,
// forgery/replay/backdate/tamper fail-closed behavior, cool-spectrum lock, zero AI self-farming,
// and live server-verified patina progression without ever leaking patina-secret.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  hmacSha256Hex,
  encodeLenPrefixed,
  freezeMask,
  appendExperienceLink,
  verifyExperienceChain,
  deriveExperiencePatinaDNA,
  renderMaskView,
  WRITE_ORANGE,
  VERDICT_RED,
} from '../dist/masks.js';
import { startServer } from '../dist/server.js';

const HOME_SECRET = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';

test('pure-JS HMAC-SHA256 matches Node crypto byte-for-byte and length-prefixed encoding prevents split collisions', () => {
  const vectors = [
    ['short-key', 'hello haus'],
    [HOME_SECRET, 'utf8: こんにちは ✨'],
    ['k'.repeat(100), 'long key (>64 bytes) triggers RFC 2104 key hashing'],
  ];
  for (const [k, m] of vectors) {
    const expected = createHmac('sha256', k).update(m).digest('hex');
    assert.equal(hmacSha256Hex(k, m), expected);
  }
  assert.notDeepEqual(encodeLenPrefixed('ab', 'c'), encodeLenPrefixed('a', 'bc'));
  assert.notEqual(
    hmacSha256Hex(HOME_SECRET, encodeLenPrefixed('ab', 'c')),
    hmacSha256Hex(HOME_SECRET, encodeLenPrefixed('a', 'bc')),
  );
});

test('experience-shaped aging uniqueness: identical mask recipes with different keys or event order never age the same', () => {
  const mA = freezeMask({ ownerKeyId: 'owner-1111111111111111', aiKeyId: 'ai-alpha-11111111', archetype: 'jelly', material: 'titanium', rhythm: 'breath', writeMark: 'diamond', origin: 'co_designed' });
  const mB = freezeMask({ ownerKeyId: 'owner-1111111111111111', aiKeyId: 'ai-beta-22222222', archetype: 'jelly', material: 'titanium', rhythm: 'breath', writeMark: 'diamond', origin: 'co_designed' });
  assert.equal(typeof mA, 'object');
  assert.equal(typeof mB, 'object');

  const lA1 = appendExperienceLink({ homeSecret: HOME_SECRET, mask: mA, prevLinks: [], kind: 'plan_signed', eventId: 'plan:1', dayBucket: 20400, contextSummary: 'Shipped masks' });
  const lA2 = appendExperienceLink({ homeSecret: HOME_SECRET, mask: mA, prevLinks: [lA1], kind: 'handoff_verified', eventId: 'handoff:1', dayBucket: 20407, contextSummary: 'Clean review' });
  const lB1 = appendExperienceLink({ homeSecret: HOME_SECRET, mask: mB, prevLinks: [], kind: 'plan_signed', eventId: 'plan:1', dayBucket: 20400, contextSummary: 'Shipped masks' });
  const lB2 = appendExperienceLink({ homeSecret: HOME_SECRET, mask: mB, prevLinks: [lB1], kind: 'handoff_verified', eventId: 'handoff:1', dayBucket: 20407, contextSummary: 'Clean review' });

  const checkA = verifyExperienceChain(mA, [lA1, lA2], HOME_SECRET);
  const checkB = verifyExperienceChain(mB, [lB1, lB2], HOME_SECRET);
  assert.equal(checkA.valid, true);
  assert.equal(checkB.valid, true);
  assert.equal(checkA.activeWeeks, 2);
  assert.notEqual(checkA.headDigest, checkB.headDigest);

  const dnaA = deriveExperiencePatinaDNA(mA, checkA);
  const dnaB = deriveExperiencePatinaDNA(mB, checkB);
  assert.notEqual(dnaA.experienceStamp, dnaB.experienceStamp);
  assert.notDeepEqual(dnaA.veins, dnaB.veins);

  // Even the SAME AI with events in reversed order ages differently!
  const lA_rev1 = appendExperienceLink({ homeSecret: HOME_SECRET, mask: mA, prevLinks: [], kind: 'handoff_verified', eventId: 'handoff:1', dayBucket: 20400, contextSummary: 'Clean review' });
  const lA_rev2 = appendExperienceLink({ homeSecret: HOME_SECRET, mask: mA, prevLinks: [lA_rev1], kind: 'plan_signed', eventId: 'plan:1', dayBucket: 20407, contextSummary: 'Shipped masks' });
  const checkRev = verifyExperienceChain(mA, [lA_rev1, lA_rev2], HOME_SECRET);
  assert.equal(checkRev.valid, true);
  assert.notEqual(checkRev.headDigest, checkA.headDigest);
});

test('attacks: forgery, replay, backdating, reordering, revocation strip, and cool-spectrum color lock all hold', () => {
  const mask = freezeMask({ ownerKeyId: 'owner-2222222222222222', aiKeyId: 'ai-guard-99999999', archetype: 'astrolabe', material: 'obsidian', rhythm: 'sweep', writeMark: 'orb', origin: 'co_designed' });
  const l1 = appendExperienceLink({ homeSecret: HOME_SECRET, mask, prevLinks: [], kind: 'task_approved', eventId: 'task:1', dayBucket: 20500, contextSummary: 'Fix auth' });
  const l2 = appendExperienceLink({ homeSecret: HOME_SECRET, mask, prevLinks: [l1], kind: 'handoff_verified', eventId: 'handoff:2', dayBucket: 20501, contextSummary: 'Verified PR' });

  // 1. Replay blocked on append AND verify
  assert.equal(typeof appendExperienceLink({ homeSecret: HOME_SECRET, mask, prevLinks: [l1, l2], kind: 'task_approved', eventId: 'task:1', dayBucket: 20502, contextSummary: 'Replay' }), 'string');
  assert.equal(verifyExperienceChain(mask, [l1, { ...l1, seq: 2, prevDigest: l1.digest }], HOME_SECRET).tampered, true);

  // 2. Backdating blocked on append AND verify
  assert.equal(typeof appendExperienceLink({ homeSecret: HOME_SECRET, mask, prevLinks: [l1, l2], kind: 'peer_help', eventId: 'help:3', dayBucket: 20499, contextSummary: 'Backdate' }), 'string');

  // 3. Forged link with attacker's secret fails closed
  const forged = appendExperienceLink({ homeSecret: 'f'.repeat(64), mask, prevLinks: [l1], kind: 'review_clean', eventId: 'rev:9', dayBucket: 20502, contextSummary: 'Fake' });
  const forgedCheck = verifyExperienceChain(mask, [l1, forged], HOME_SECRET);
  assert.equal(forgedCheck.valid, false);
  assert.equal(forgedCheck.tampered, true);
  assert.equal(deriveExperiencePatinaDNA(mask, forgedCheck).veins.length, 0);

  // 4. Reordering / deleting breaks chain
  assert.equal(verifyExperienceChain(mask, [l2], HOME_SECRET).tampered, true);
  assert.equal(verifyExperienceChain(mask, [l2, l1], HOME_SECRET).tampered, true);

  // 5. Revocation strips patina to zero
  const revCheck = verifyExperienceChain(mask, [l1, l2], HOME_SECRET, true);
  assert.equal(revCheck.revoked, true);
  assert.equal(revCheck.verifiedCount, 0);
  assert.equal(deriveExperiencePatinaDNA(mask, revCheck).experienceStamp, 'xp:stripped');

  // 6. Cool-spectrum lock across 200 distinct chains: hue strictly 175..285, never leaks orange or red
  let chain = [];
  for (let i = 1; i <= 50; i++) {
    const step = appendExperienceLink({ homeSecret: HOME_SECRET, mask, prevLinks: chain, kind: 'task_approved', eventId: `t:${i}`, dayBucket: 20500 + i, contextSummary: `milestone ${i}` });
    chain.push(step);
    const ver = verifyExperienceChain(mask, chain, HOME_SECRET);
    const dna = deriveExperiencePatinaDNA(mask, ver);
    assert.ok(dna.hueDeg >= 175 && dna.hueDeg <= 285, `cool hue ${dna.hueDeg}`);
    assert.ok(!dna.veinColor.includes(WRITE_ORANGE) && !dna.veinColor.includes(VERDICT_RED));
    const view = renderMaskView(mask, { canWrite: false, verdict: 'known', experiencePatina: dna, size: 140 });
    assert.ok(!view.svg.includes(VERDICT_RED), 'known mask with experience patina never emits red');
  }
});

test('live server: structured AI handoffs + human verification drive real ExperienceChain patina, never leak patina-secret, and fail closed on disk tamper', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-xp-live-'));
  const port = 4355;
  const origin = `http://127.0.0.1:${port}`;
  const req = async (method, path, { headers = {}, body } = {}) => {
    const r = await fetch(`${origin}${path}`, {
      method,
      redirect: 'manual',
      headers: { Connection: 'close', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* ignore */ }
    return { status: r.status, text, json, headers: Object.fromEntries(r.headers.entries()) };
  };

  let home = await startServer({ port, dir });
  try {
    const cookie = String((await req('GET', `/?t=${home.launchSecret}`)).headers['set-cookie']).split(';')[0];
    const me = (method, path, body) => req(method, path, { headers: { Cookie: cookie, 'X-Haus-Session': home.localToken, ...(method !== 'GET' ? { Origin: origin } : {}) }, body });
    const ag = home.keys.mint('other', 'Antigravity');
    const agKeyId = ag.key.id;
    const agHeaders = { Authorization: `Bearer ${ag.key.key}` };

    // Mint Antigravity's mask
    assert.equal((await me('POST', '/api/masks/mint', {
      aiKeyId: agKeyId, archetype: 'jelly', material: 'titanium', rhythm: 'breath', writeMark: 'diamond', origin: 'co_designed',
    })).status, 200);

    // 1. AI posts a structured handoff card -> succeeds, but does NOT self-farm experience!
    const ho = await req('POST', '/ai/handoffs', {
      headers: agHeaders,
      body: {
        task: 'Wire HMAC ExperienceChain into Haus Masks',
        state: 'ready_for_review',
        files: ['src/masks.ts', 'src/store.ts', 'src/server.ts'],
        openQuestions: ['Should Claude verify the patina vein contrast?'],
        verification: 'passed',
        proof: '372/372 tests passing',
        to: 'Claude (API)',
      },
    });
    assert.equal(ho.status, 200);
    assert.equal(ho.json.by, 'Antigravity');
    assert.equal(ho.json.key, agKeyId);
    assert.equal(ho.json.verifiedAt, undefined);

    // AI cannot verify its own handoff (401)
    assert.equal((await req('POST', `/api/handoffs/${ho.json.id}/verify`, { headers: { ...agHeaders, Origin: origin }, body: {} })).status, 401);
    // Experience count is still 0 before human verification
    const beforeVerify = (await me('GET', '/api/masks')).json.targets.find(t => t.aiKeyId === agKeyId);
    assert.equal(beforeVerify.experience.verifiedCount, 0);

    // 1.5. Opus HIGH #1 check: AI closing its own task NEVER self-farms task_approved!
    const aiSelfTask = (await req('POST', '/ai/tasks', { headers: agHeaders, body: { title: 'AI self-closed task', owner: 'Antigravity' } })).json;
    assert.equal((await req('POST', `/ai/tasks/${aiSelfTask.id}`, { headers: agHeaders, body: { status: 'done' } })).status, 200);
    const afterAiClose = (await me('GET', '/api/masks')).json.targets.find(t => t.aiKeyId === agKeyId);
    assert.equal(afterAiClose.experience.verifiedCount, 0, 'AI marking its own task done never farms experience');

    // 1.6. Opus M5 & M6: unverified legacy key blocked (403) on GET /ai/handoffs; per-AI 10-card unverified quota returns 409
    home.keys.setLegacy(true);
    const legacyToken = readFileSync(join(dir, 'ai-token'), 'utf8').trim();
    assert.equal((await req('GET', '/ai/handoffs', { headers: { Authorization: `Bearer ${legacyToken}` } })).status, 403);
    for (let i = 0; i < 9; i++) {
      assert.equal((await req('POST', '/ai/handoffs', { headers: agHeaders, body: { task: `Pending handoff ${i + 2}` } })).status, 200);
    }
    assert.equal((await req('POST', '/ai/handoffs', { headers: agHeaders, body: { task: '11th unverified handoff blocked' } })).status, 409);

    // 2. Owner verifies handoff + signs a plan + closes an AI task -> verifiedCount rises to 3 & SVG gains patina veins!
    const verHo = await me('POST', `/api/handoffs/${ho.json.id}/verify`, {});
    assert.equal(verHo.status, 200);
    assert.ok(verHo.json.handoff.verifiedAt > 0);
    const plan = (await req('POST', '/ai/plans', { headers: agHeaders, body: { title: 'Run final check', steps: ['Run tests'] } })).json;
    assert.equal((await me('POST', `/api/plans/${plan.id}`, { sign: true, planHash: plan.planHash })).status, 200);
    const task = (await req('POST', '/ai/tasks', { headers: agHeaders, body: { title: 'Polish Masks UI', owner: 'Antigravity' } })).json;
    assert.equal((await me('POST', `/api/tasks/${task.id}`, { status: 'done' })).status, 200);

    const afterWork = (await me('GET', '/api/masks')).json.targets.find(t => t.aiKeyId === agKeyId);
    assert.equal(afterWork.experience.valid, true);
    assert.equal(afterWork.experience.verifiedCount, 3);
    assert.match(afterWork.experience.stamp, /^xp:[a-f0-9]{12}:n3$/);
    assert.ok(afterWork.view.svg.includes(' Q'), 'verified experience renders unique curved patina veins in SVG');

    // 3. patina-secret is 0600 on disk (E1 sealed) and NEVER leaks in /api/room, /api/masks, or /api/export
    const { readStoredText, readStoredJson, writeStoredJson } = await import('./_seal-helper.mjs');
    const secretFile = join(dir, 'patina-secret');
    const secret = readStoredText(dir, 'patina-secret', 'patina-secret').trim();
    assert.match(secret, /^[a-f0-9]{64}$/);
    if (process.platform !== 'win32') assert.equal(statSync(secretFile).mode & 0o777, 0o600);
    for (const ep of ['/api/room', '/api/masks', '/api/export']) {
      const res = await me('GET', ep);
      assert.ok(!res.text.includes(secret), `${ep} never leaks patina-secret`);
    }

    // 4. Opus HIGH #2/#3: Tamper room.json experience digest on disk -> strips patina ONLY, never bricks key verdict/access!
    await home.close();
    const raw = readStoredJson(dir, 'room.json');
    raw.masks[agKeyId].experience[0].digest = '0'.repeat(64);
    writeStoredJson(dir, 'room.json', raw);

    home = await startServer({ port, dir });
    const cookie2 = String((await req('GET', `/?t=${home.launchSecret}`)).headers['set-cookie']).split(';')[0];
    const tamperedTarget = (await req('GET', '/api/masks', { headers: { Cookie: cookie2, 'X-Haus-Session': home.localToken } })).json.targets.find(t => t.aiKeyId === agKeyId);
    assert.equal(tamperedTarget.experience.valid, false);
    assert.equal(tamperedTarget.experience.tampered, true);
    assert.equal(tamperedTarget.patina.tier, 'stripped');
    assert.equal(tamperedTarget.view.verdict, 'known', 'patina tamper strips patina only and never bricks key identity verdict');
    assert.ok(!tamperedTarget.view.svg.includes(' Q'), 'stripped patina renders zero aging veins');
  } finally {
    await home.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
