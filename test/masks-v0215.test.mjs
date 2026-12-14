// Named attack & regression tests for Haus Mask Architecture v0.2.15:
// Signed Design DNA, 30-day Owner-Signed Continuity Vouchers, Fail-Closed Envelope Verifier,
// Room Collision Guard, and Orange-Channel Exclusivity.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
  ARCHETYPES, MATERIALS, RHYTHMS, EMOTIVE_STATES, WRITE_ORANGE, VERDICT_RED, MAX_VOUCHER_MS, YEAR_MS,
  freezeMask, deriveMaskDNA, formatTraceStamp, voucherSigningPayload, verifyContinuityChain,
  verifyMaskEnvelope, checkRoomCollision, enforceRoomCollision, resolveMaskPresentation, computeContinuityGrowth, computePatina, renderMaskView,
} from '../dist/masks.js';

const OWNER_SECRETS = { owner_hauswright_01: 'owner-secret-alpha', owner_other_99: 'owner-secret-beta' };
const signAs = (ownerKeyId, payload) => createHmac('sha256', OWNER_SECRETS[ownerKeyId] ?? 'bad').update(payload).digest('hex');
const verifyOwnerSig = (ownerKeyId, payload, sig) => !!OWNER_SECRETS[ownerKeyId] && signAs(ownerKeyId, payload) === sig;

function makeVoucher(fields, signer = fields.ownerKeyId) {
  const { ownerSig: _ignored, ...body } = fields;
  return { ...body, ownerSig: signAs(signer, voucherSigningPayload(body)) };
}

test('deriveMaskDNA: deterministic Design + Motion DNA (CW/CCW spin, tilt, phase), compact traceStamp, and <1.2 KB 36px SVG', () => {
  const m = freezeMask({ ownerKeyId: 'owner_hauswright_01', aiKeyId: 'ai_claude_key01', archetype: 'jelly', material: 'glass', rhythm: 'liquid' });
  assert.equal(typeof m, 'object');
  const d1 = deriveMaskDNA(m);
  const d2 = deriveMaskDNA(m);
  assert.deepEqual(d1, d2);
  assert.ok(d1.motionDna.ownerSpinDir === 1 || d1.motionDna.ownerSpinDir === -1);
  assert.ok(d1.motionDna.aiSpinDir === 1 || d1.motionDna.aiSpinDir === -1);
  assert.ok(d1.motionDna.orbitalTiltDeg >= -36 && d1.motionDna.orbitalTiltDeg <= 36);
  assert.match(formatTraceStamp(d1, 2), /^m:[0-9a-f]{8}:g2:[0-9a-f]{8}$/);
  const tiny = renderMaskView(m, { canWrite: true, size: 36 });
  assert.ok(tiny.svg.length < 1200, `36px SVG must stay < 1.2 KB, got ${tiny.svg.length}`);
});

test('attack: forged-continuity-voucher — unsigned swap, wrong owner, skipped gen, >24h window, and nonce replay fail closed', () => {
  const root = freezeMask({ ownerKeyId: 'owner_hauswright_01', aiKeyId: 'ai_claude_key01', archetype: 'astrolabe' });
  const dna = deriveMaskDNA(root);
  const now = 1_760_000_000_000;

  // Unsigned key swap -> key_changed
  const unsigned = verifyContinuityChain(root, [], { verifyOwnerSig, expectedAiKeyId: 'ai_claude_key02', now });
  assert.equal(unsigned.ok, false);
  assert.equal(unsigned.verdict, 'key_changed');

  // Forged signature from a different owner -> key_changed
  const wrongOwner = makeVoucher({
    v: 1, lineageId: dna.lineageId, ownerKeyId: root.ownerKeyId, prevAiKeyId: 'ai_claude_key01', nextAiKeyId: 'ai_claude_key02',
    recipeHash: root.recipeHash, generation: 1, nonce: 'nonce_alpha_001', issuedAt: now - 1000, expiresAt: now + 3_600_000,
  }, 'owner_other_99');
  assert.equal(verifyContinuityChain(root, [wrongOwner], { verifyOwnerSig, expectedAiKeyId: 'ai_claude_key02', now }).ok, false);

  // Exceeds 24h max voucher redemption window (Gemini Web catch) -> key_changed
  const tooLong = makeVoucher({
    v: 1, lineageId: dna.lineageId, ownerKeyId: root.ownerKeyId, prevAiKeyId: 'ai_claude_key01', nextAiKeyId: 'ai_claude_key02',
    recipeHash: root.recipeHash, generation: 1, nonce: 'nonce_alpha_002', issuedAt: now - 1000, expiresAt: now - 1000 + MAX_VOUCHER_MS + 1,
  });
  assert.equal(verifyContinuityChain(root, [tooLong], { verifyOwnerSig, expectedAiKeyId: 'ai_claude_key02', now }).ok, false);

  // Skipped generation (gen 2 without gen 1) -> key_changed
  const skipped = makeVoucher({
    v: 1, lineageId: dna.lineageId, ownerKeyId: root.ownerKeyId, prevAiKeyId: 'ai_claude_key01', nextAiKeyId: 'ai_claude_key02',
    recipeHash: root.recipeHash, generation: 2, nonce: 'nonce_alpha_003', issuedAt: now - 1000, expiresAt: now + 3_600_000,
  });
  assert.equal(verifyContinuityChain(root, [skipped], { verifyOwnerSig, expectedAiKeyId: 'ai_claude_key02', now }).ok, false);

  // Valid owner-signed <=24h rotation with single-use nonce -> known + generation 1
  const valid = makeVoucher({
    v: 1, lineageId: dna.lineageId, ownerKeyId: root.ownerKeyId, prevAiKeyId: 'ai_claude_key01', nextAiKeyId: 'ai_claude_key02',
    recipeHash: root.recipeHash, generation: 1, nonce: 'nonce_valid_001', issuedAt: now - 1000, expiresAt: now + 12 * 3_600_000,
  });
  const ok = verifyContinuityChain(root, [valid], { verifyOwnerSig, expectedAiKeyId: 'ai_claude_key02', now });
  assert.equal(ok.ok, true);
  assert.equal(ok.generation, 1);
  assert.equal(ok.activeAiKeyId, 'ai_claude_key02');
  assert.deepEqual(ok.nonces, ['nonce_valid_001']);

  // Server-side single-use nonce replay rejected!
  const replayedNonce = verifyContinuityChain(root, [valid], {
    verifyOwnerSig, expectedAiKeyId: 'ai_claude_key02', now, usedNonces: new Set(['nonce_valid_001']),
  });
  assert.equal(replayedNonce.ok, false);

  // Future-dated voucher rejected
  const future = makeVoucher({
    v: 1, lineageId: dna.lineageId, ownerKeyId: root.ownerKeyId, prevAiKeyId: 'ai_claude_key01', nextAiKeyId: 'ai_claude_key02',
    recipeHash: root.recipeHash, generation: 1, nonce: 'nonce_future_01', issuedAt: now + 3_600_000, expiresAt: now + 12 * 3_600_000,
  });
  assert.equal(verifyContinuityChain(root, [future], { verifyOwnerSig, expectedAiKeyId: 'ai_claude_key02', now }).ok, false);

  // Oversized chain (>64 hops) rejected immediately
  assert.equal(verifyContinuityChain(root, new Array(65).fill(valid), { verifyOwnerSig, now }).ok, false);

  // Envelope with vouchers MUST fail closed if caller omits continuity verifier opts
  assert.equal(verifyMaskEnvelope({ mask: root, dna, vouchers: [valid] }).ok, false);
});

test('attack: key-rollback-replay — rotating back to an earlier key or reusing nonce in-chain fails closed', () => {
  const root = freezeMask({ ownerKeyId: 'owner_hauswright_01', aiKeyId: 'ai_claude_key01', archetype: 'kintsugi' });
  const dna = deriveMaskDNA(root);
  const now = 1_760_000_000_000;
  const v1 = makeVoucher({
    v: 1, lineageId: dna.lineageId, ownerKeyId: root.ownerKeyId, prevAiKeyId: 'ai_claude_key01', nextAiKeyId: 'ai_claude_key02',
    recipeHash: root.recipeHash, generation: 1, nonce: 'nonce_chain_001', issuedAt: now - 5000, expiresAt: now + 10 * 3_600_000,
  });
  const rollback = makeVoucher({
    v: 1, lineageId: dna.lineageId, ownerKeyId: root.ownerKeyId, prevAiKeyId: 'ai_claude_key02', nextAiKeyId: 'ai_claude_key01',
    recipeHash: root.recipeHash, generation: 2, nonce: 'nonce_chain_002', issuedAt: now - 1000, expiresAt: now + 10 * 3_600_000,
  });
  const res = verifyContinuityChain(root, [v1, rollback], { verifyOwnerSig, expectedAiKeyId: 'ai_claude_key01', now });
  assert.equal(res.ok, false);
  assert.equal(res.verdict, 'key_changed');

  const dupNonce = makeVoucher({
    v: 1, lineageId: dna.lineageId, ownerKeyId: root.ownerKeyId, prevAiKeyId: 'ai_claude_key02', nextAiKeyId: 'ai_claude_key03',
    recipeHash: root.recipeHash, generation: 2, nonce: 'nonce_chain_001', issuedAt: now - 1000, expiresAt: now + 10 * 3_600_000,
  });
  assert.equal(verifyContinuityChain(root, [v1, dupNonce], { verifyOwnerSig, expectedAiKeyId: 'ai_claude_key03', now }).ok, false);
});

test('attack: resurrect-revoked-lineage — revoked lineage rejects valid owner voucher permanently and zeroes patina', () => {
  const root = freezeMask({ ownerKeyId: 'owner_hauswright_01', aiKeyId: 'ai_claude_key01', archetype: 'origami' });
  const dna = deriveMaskDNA(root);
  const now = 1_760_000_000_000;
  const valid = makeVoucher({
    v: 1, lineageId: dna.lineageId, ownerKeyId: root.ownerKeyId, prevAiKeyId: 'ai_claude_key01', nextAiKeyId: 'ai_claude_key02',
    recipeHash: root.recipeHash, generation: 1, nonce: 'nonce_rev_0001', issuedAt: now - 1000, expiresAt: now + 10 * 3_600_000,
  });
  const revokedSet = new Set([dna.lineageId]);
  const res = verifyContinuityChain(root, [valid], { verifyOwnerSig, revokedLineages: revokedSet, expectedAiKeyId: 'ai_claude_key02', now });
  assert.equal(res.ok, false);
  assert.equal(res.verdict, 'revoked');
  assert.equal(computePatina({ approvedTasks: 100, cleanReviews: 50, helpedOthers: 30, activeWeeks: 20 }, true).level, 0);
});

test('attack: dna-and-motion-tamper-drift — altered filament, spin direction, or tilt fails verifyMaskEnvelope()', () => {
  const root = freezeMask({ ownerKeyId: 'owner_hauswright_01', aiKeyId: 'ai_gemini_key01', archetype: 'cymatic' });
  const dna = deriveMaskDNA(root);
  assert.equal(verifyMaskEnvelope({ mask: root, dna }).ok, true);
  assert.equal(verifyMaskEnvelope({ mask: root, dna: { ...dna, filamentColor: WRITE_ORANGE } }).ok, false);
  assert.equal(verifyMaskEnvelope({ mask: root, dna: { ...dna, filamentStyle: 'ribbon_wake' } }).ok, false);
  assert.equal(verifyMaskEnvelope({ mask: root, dna: { ...dna, motionDna: { ...dna.motionDna, aiSpinDir: -dna.motionDna.aiSpinDir } } }).ok, false);
  assert.equal(verifyMaskEnvelope({ mask: root, dna: { ...dna, motionDna: { ...dna.motionDna, orbitalTiltDeg: dna.motionDna.orbitalTiltDeg + 1 } } }).ok, false);
  assert.equal(verifyMaskEnvelope({ mask: { ...root, archetype: 'jelly' }, dna }).ok, false);
});

test('attack: orange-channel-leak — no archetype/material/rhythm DNA or emotive state leaks orange or red', () => {
  for (const archetype of ARCHETYPES) {
    for (const material of MATERIALS) {
      const m = freezeMask({ ownerKeyId: 'owner_hauswright_01', aiKeyId: `ai_${archetype}_${material}`, archetype, material, rhythm: RHYTHMS[0] });
      const dna = deriveMaskDNA(m);
      assert.notEqual(dna.filamentColor.toLowerCase(), WRITE_ORANGE);
      assert.notEqual(dna.filamentColor.toLowerCase(), VERDICT_RED);
      for (const emotive of EMOTIVE_STATES) {
        const view = renderMaskView(m, { canWrite: false, paused: true, emotive });
        assert.ok(!view.svg.includes(WRITE_ORANGE), `paused ${archetype}/${emotive} leaked orange`);
      }
    }
  }
});

test('server-room-collision-enforce: authoritatively rejects duplicate silhouette and proposes an unused archetype', () => {
  const active = [
    { aiKeyId: 'ai_claude_01', archetype: 'jelly' },
    { aiKeyId: 'ai_gemini_02', archetype: 'kintsugi' },
  ];
  const hit = checkRoomCollision({ aiKeyId: 'ai_chatgpt_03', archetype: 'jelly' }, active);
  assert.equal(hit.collides, true);
  assert.deepEqual(hit.collidingAiKeyIds, ['ai_claude_01']);
  assert.ok(hit.suggestedArchetype && hit.suggestedArchetype !== 'jelly' && hit.suggestedArchetype !== 'kintsugi');

  const enforced = enforceRoomCollision({ aiKeyId: 'ai_chatgpt_03', archetype: 'jelly' }, active);
  assert.equal(enforced.ok, false);
  assert.equal(enforceRoomCollision({ aiKeyId: 'ai_claude_01', archetype: 'jelly' }, active).ok, true);
});

test('visual-security-contract: 3 distinct non-shaking alert channels, Motion=Life, AI choreography override, and >=85% context-stuffing alert', () => {
  const keyChanged = resolveMaskPresentation({ verdict: 'key_changed', requestedChoreo: 'beam', contextLoadPct: 40 });
  assert.equal(keyChanged.alertChannel, 'amber_review');
  assert.equal(keyChanged.shakeAllowed, false);
  assert.equal(keyChanged.effectiveChoreo, 'verify_lock');
  assert.equal(keyChanged.revocationCollapse, false);

  const tampered = resolveMaskPresentation({ verdict: 'known', tampered: true, requestedChoreo: 'web', contextLoadPct: 90 });
  assert.equal(tampered.alertChannel, 'crimson_breach');
  assert.equal(tampered.shakeAllowed, false);
  assert.equal(tampered.motionAllowed, false);
  assert.equal(tampered.effectiveChoreo, 'verify_lock');
  assert.equal(tampered.contextStuffingWarning, true);

  const revoked = resolveMaskPresentation({ verdict: 'revoked', requestedChoreo: 'orbit' });
  assert.equal(revoked.alertChannel, 'dead_tombstone');
  assert.equal(revoked.shakeAllowed, false);
  assert.equal(revoked.motionAllowed, false);
  assert.equal(revoked.revocationCollapse, true);
  assert.equal(revoked.effectiveChoreo, 'dead_freeze');

  const paused = resolveMaskPresentation({ verdict: 'known', paused: true, requestedChoreo: 'orbit' });
  assert.equal(paused.motionAllowed, false);

  const taintedAuto = resolveMaskPresentation({ verdict: 'known', tainted: true, requestedChoreo: 'auto', contextLoadPct: 86 });
  assert.equal(taintedAuto.effectiveChoreo, 'shield');
  assert.equal(taintedAuto.contextStuffingWarning, true);
});

test('attack: spoof-yearly-continuity — broken chain, revoked lineage, or future mint returns 0 years; unbroken 10-year lineage earns decade_legacy', () => {
  const now = 2_000_000_000_000;
  const tenYearsAgo = now - 10 * YEAR_MS - 5 * 86_400_000;

  const legit = computeContinuityGrowth({ firstMintedAt: tenYearsAgo, now, unbrokenChain: true, preferredStyle: 'spires' });
  assert.equal(legit.continuousYears, 10);
  assert.equal(legit.decadeCrests, 1);
  assert.equal(legit.yearlyMarkers, 10);
  assert.equal(legit.tier, 'decade_legacy');
  assert.equal(legit.markerStyle, 'spires');

  // Broken voucher chain -> immediately stripped to 0
  const broken = computeContinuityGrowth({ firstMintedAt: tenYearsAgo, now, unbrokenChain: false });
  assert.equal(broken.continuousYears, 0);
  assert.equal(broken.yearlyMarkers, 0);
  assert.equal(broken.tier, 'stripped');

  // Revoked lineage -> immediately stripped to 0
  const revoked = computeContinuityGrowth({ firstMintedAt: tenYearsAgo, now, unbrokenChain: true, revoked: true });
  assert.equal(revoked.continuousYears, 0);
  assert.equal(revoked.tier, 'stripped');

  // Future-dated spoofed mint -> stripped to 0
  const future = computeContinuityGrowth({ firstMintedAt: now + 86_400_000, now, unbrokenChain: true });
  assert.equal(future.continuousYears, 0);
  assert.equal(future.tier, 'stripped');

  // 25-year lineage stays bounded at 10 visual yearlyMarkers + 2 decadeCrests (never bloats rendering)
  const veteran25 = computeContinuityGrowth({ firstMintedAt: now - 25 * YEAR_MS, now, unbrokenChain: true });
  assert.equal(veteran25.continuousYears, 25);
  assert.equal(veteran25.yearlyMarkers, 10);
  assert.equal(veteran25.decadeCrests, 2);

  // Extreme BigInt stress test: 100,000,000,000 years stays exact with O(1) bounded visual markers (<=10)
  const hundredBillionYrs = 100_000_000_000n;
  const cosmic = computeContinuityGrowth({
    firstMintedAt: 0n,
    now: hundredBillionYrs * 365n * 86_400_000n,
    unbrokenChain: true,
  });
  assert.equal(cosmic.continuousYearsBig, hundredBillionYrs);
  assert.equal(cosmic.decadeCrestsBig, 10_000_000_000n);
  assert.equal(cosmic.yearlyMarkers, 10);
  assert.equal(cosmic.tier, 'decade_legacy');
});
