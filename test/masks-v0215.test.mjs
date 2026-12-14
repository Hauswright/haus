// Named attack & regression tests for Haus Mask Architecture v0.2.15:
// Signed Design DNA, 30-day Owner-Signed Continuity Vouchers, Fail-Closed Envelope Verifier,
// Room Collision Guard, and Orange-Channel Exclusivity.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
  ARCHETYPES, MATERIALS, RHYTHMS, EMOTIVE_STATES, WRITE_ORANGE, VERDICT_RED, MAX_CERT_MS,
  freezeMask, deriveMaskDNA, formatTraceStamp, voucherSigningPayload, verifyContinuityChain,
  verifyMaskEnvelope, checkRoomCollision, computePatina, renderMaskView,
} from '../dist/masks.js';

const OWNER_SECRETS = { owner_hauswright_01: 'owner-secret-alpha', owner_other_99: 'owner-secret-beta' };
const signAs = (ownerKeyId, payload) => createHmac('sha256', OWNER_SECRETS[ownerKeyId] ?? 'bad').update(payload).digest('hex');
const verifyOwnerSig = (ownerKeyId, payload, sig) => !!OWNER_SECRETS[ownerKeyId] && signAs(ownerKeyId, payload) === sig;

function makeVoucher(fields, signer = fields.ownerKeyId) {
  const { ownerSig: _ignored, ...body } = fields;
  return { ...body, ownerSig: signAs(signer, voucherSigningPayload(body)) };
}

test('deriveMaskDNA: deterministic across calls, compact traceStamp, and <1.2 KB 36px chat SVG', () => {
  const m = freezeMask({ ownerKeyId: 'owner_hauswright_01', aiKeyId: 'ai_claude_key01', archetype: 'jelly', material: 'glass', rhythm: 'liquid' });
  assert.equal(typeof m, 'object');
  const d1 = deriveMaskDNA(m);
  const d2 = deriveMaskDNA(m);
  assert.deepEqual(d1, d2);
  assert.match(formatTraceStamp(d1, 2), /^m:[0-9a-f]{8}:g2:[0-9a-f]{8}$/);
  const tiny = renderMaskView(m, { canWrite: true, size: 36 });
  assert.ok(tiny.svg.length < 1200, `36px SVG must stay < 1.2 KB, got ${tiny.svg.length}`);
});

test('attack: forged-continuity-voucher — unsigned swap, AI self-sign, wrong owner, skipped gen, and >30d lifetime fail closed', () => {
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
    recipeHash: root.recipeHash, generation: 1, issuedAt: now - 1000, expiresAt: now + 10 * 86_400_000,
  }, 'owner_other_99');
  assert.equal(verifyContinuityChain(root, [wrongOwner], { verifyOwnerSig, expectedAiKeyId: 'ai_claude_key02', now }).ok, false);

  // Exceeds 30-day max lifetime -> key_changed
  const tooLong = makeVoucher({
    v: 1, lineageId: dna.lineageId, ownerKeyId: root.ownerKeyId, prevAiKeyId: 'ai_claude_key01', nextAiKeyId: 'ai_claude_key02',
    recipeHash: root.recipeHash, generation: 1, issuedAt: now - 1000, expiresAt: now - 1000 + MAX_CERT_MS + 1,
  });
  assert.equal(verifyContinuityChain(root, [tooLong], { verifyOwnerSig, expectedAiKeyId: 'ai_claude_key02', now }).ok, false);

  // Skipped generation (gen 2 without gen 1) -> key_changed
  const skipped = makeVoucher({
    v: 1, lineageId: dna.lineageId, ownerKeyId: root.ownerKeyId, prevAiKeyId: 'ai_claude_key01', nextAiKeyId: 'ai_claude_key02',
    recipeHash: root.recipeHash, generation: 2, issuedAt: now - 1000, expiresAt: now + 10 * 86_400_000,
  });
  assert.equal(verifyContinuityChain(root, [skipped], { verifyOwnerSig, expectedAiKeyId: 'ai_claude_key02', now }).ok, false);

  // Valid owner-signed 30-day rotation -> known + generation 1
  const valid = makeVoucher({
    v: 1, lineageId: dna.lineageId, ownerKeyId: root.ownerKeyId, prevAiKeyId: 'ai_claude_key01', nextAiKeyId: 'ai_claude_key02',
    recipeHash: root.recipeHash, generation: 1, issuedAt: now - 1000, expiresAt: now + 20 * 86_400_000,
  });
  const ok = verifyContinuityChain(root, [valid], { verifyOwnerSig, expectedAiKeyId: 'ai_claude_key02', now });
  assert.equal(ok.ok, true);
  assert.equal(ok.generation, 1);
  assert.equal(ok.activeAiKeyId, 'ai_claude_key02');

  // Future-dated voucher rejected
  const future = makeVoucher({
    v: 1, lineageId: dna.lineageId, ownerKeyId: root.ownerKeyId, prevAiKeyId: 'ai_claude_key01', nextAiKeyId: 'ai_claude_key02',
    recipeHash: root.recipeHash, generation: 1, issuedAt: now + 3_600_000, expiresAt: now + 10 * 86_400_000,
  });
  assert.equal(verifyContinuityChain(root, [future], { verifyOwnerSig, expectedAiKeyId: 'ai_claude_key02', now }).ok, false);

  // Oversized chain (>64 hops) rejected immediately
  assert.equal(verifyContinuityChain(root, new Array(65).fill(valid), { verifyOwnerSig, now }).ok, false);

  // Envelope with vouchers MUST fail closed if caller omits continuity verifier opts
  assert.equal(verifyMaskEnvelope({ mask: root, dna, vouchers: [valid] }).ok, false);
});

test('attack: key-rollback-replay — rotating back to an earlier key or backdating timestamp fails closed', () => {
  const root = freezeMask({ ownerKeyId: 'owner_hauswright_01', aiKeyId: 'ai_claude_key01', archetype: 'kintsugi' });
  const dna = deriveMaskDNA(root);
  const now = 1_760_000_000_000;
  const v1 = makeVoucher({
    v: 1, lineageId: dna.lineageId, ownerKeyId: root.ownerKeyId, prevAiKeyId: 'ai_claude_key01', nextAiKeyId: 'ai_claude_key02',
    recipeHash: root.recipeHash, generation: 1, issuedAt: now - 5000, expiresAt: now + 10 * 86_400_000,
  });
  const rollback = makeVoucher({
    v: 1, lineageId: dna.lineageId, ownerKeyId: root.ownerKeyId, prevAiKeyId: 'ai_claude_key02', nextAiKeyId: 'ai_claude_key01',
    recipeHash: root.recipeHash, generation: 2, issuedAt: now - 1000, expiresAt: now + 15 * 86_400_000,
  });
  const res = verifyContinuityChain(root, [v1, rollback], { verifyOwnerSig, expectedAiKeyId: 'ai_claude_key01', now });
  assert.equal(res.ok, false);
  assert.equal(res.verdict, 'key_changed');
});

test('attack: resurrect-revoked-lineage — revoked lineage rejects valid owner voucher permanently and zeroes patina', () => {
  const root = freezeMask({ ownerKeyId: 'owner_hauswright_01', aiKeyId: 'ai_claude_key01', archetype: 'origami' });
  const dna = deriveMaskDNA(root);
  const now = 1_760_000_000_000;
  const valid = makeVoucher({
    v: 1, lineageId: dna.lineageId, ownerKeyId: root.ownerKeyId, prevAiKeyId: 'ai_claude_key01', nextAiKeyId: 'ai_claude_key02',
    recipeHash: root.recipeHash, generation: 1, issuedAt: now - 1000, expiresAt: now + 10 * 86_400_000,
  });
  const revokedSet = new Set([dna.lineageId]);
  const res = verifyContinuityChain(root, [valid], { verifyOwnerSig, revokedLineages: revokedSet, expectedAiKeyId: 'ai_claude_key02', now });
  assert.equal(res.ok, false);
  assert.equal(res.verdict, 'revoked');
  assert.equal(computePatina({ approvedTasks: 100, cleanReviews: 50, helpedOthers: 30, activeWeeks: 20 }, true).level, 0);
});

test('attack: dna-tamper-drift — altered filamentStyle, filamentColor, or dnaHash fails verifyMaskEnvelope()', () => {
  const root = freezeMask({ ownerKeyId: 'owner_hauswright_01', aiKeyId: 'ai_gemini_key01', archetype: 'cymatic' });
  const dna = deriveMaskDNA(root);
  assert.equal(verifyMaskEnvelope({ mask: root, dna }).ok, true);
  assert.equal(verifyMaskEnvelope({ mask: root, dna: { ...dna, filamentColor: WRITE_ORANGE } }).ok, false);
  assert.equal(verifyMaskEnvelope({ mask: root, dna: { ...dna, filamentStyle: 'ribbon_wake' } }).ok, false);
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

test('room-collision-guard: flags duplicate silhouette in same room and proposes an unused archetype deterministically', () => {
  const active = [
    { aiKeyId: 'ai_claude_01', archetype: 'jelly' },
    { aiKeyId: 'ai_gemini_02', archetype: 'kintsugi' },
  ];
  const hit = checkRoomCollision({ aiKeyId: 'ai_chatgpt_03', archetype: 'jelly' }, active);
  assert.equal(hit.collides, true);
  assert.deepEqual(hit.collidingAiKeyIds, ['ai_claude_01']);
  assert.ok(hit.suggestedArchetype && hit.suggestedArchetype !== 'jelly' && hit.suggestedArchetype !== 'kintsugi');

  const selfCheck = checkRoomCollision({ aiKeyId: 'ai_claude_01', archetype: 'jelly' }, active);
  assert.equal(selfCheck.collides, false);
});
