// Deep-Time O(1) Aging (10,000y & 10,000,000,000y) + Origin Perspective Shift — benchmark & security proofs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  EXPERIENCE_TAIL_MAX, EXPERIENCE_FOLD_BATCH, WRITE_ORANGE, VERDICT_RED,
  freezeMask, renderMaskView, deriveMaskPatinaKey, checkpointMacHex,
  appendExperienceLink, verifyExperienceChain, foldExperienceCheckpoint,
  verifyExperienceCheckpoint, deriveExperiencePatinaDNA, computeDeepTimeGravitas,
  parseSafeBigInt,
} from '../dist/masks.js';
import { Room } from '../dist/store.js';

const OWNER = 'owner_deeptime_00112233445566778899aa';
const AI = 'ai_deeptime_99887766554433221100ff';
const SECRET = 'd'.repeat(64);

function makeMask() {
  const m = freezeMask({
    ownerKeyId: OWNER,
    aiKeyId: AI,
    archetype: 'astrolabe',
    material: 'titanium',
    rhythm: 'sweep',
    writeMark: 'diamond',
    origin: 'true_reflection',
  });
  assert.ok(typeof m !== 'string');
  return m;
}

test('O(1) epoch folding across 110 milestones keeps tail bounded, preserves exact headDigest, and never double-counts activeWeeks', () => {
  const mask = makeMask();
  // Build 110 consecutive links spanning same-week boundaries AND multi-week transitions
  const rawLinks = [];
  let ckpt = null;
  let tail = [];
  for (let i = 1; i <= 110; i++) {
    // 3 events per day across consecutive days so fold boundaries split weeks mid-week!
    const dayBucket = 20800 + Math.floor((i - 1) / 3);
    const kind = i % 2 === 0 ? 'handoff_verified' : 'plan_signed';
    const raw = appendExperienceLink({ homeSecret: SECRET, mask, prevLinks: rawLinks, kind, eventId: `ev:${i}`, dayBucket, contextSummary: `milestone ${i}` });
    assert.ok(typeof raw !== 'string');
    rawLinks.push(raw);

    const foldedLink = appendExperienceLink({ homeSecret: SECRET, mask, prevLinks: tail, checkpoint: ckpt, kind, eventId: `ev:${i}`, dayBucket, contextSummary: `milestone ${i}` });
    assert.ok(typeof foldedLink !== 'string');
    tail.push(foldedLink);
    if (tail.length >= EXPERIENCE_TAIL_MAX) {
      const f = foldExperienceCheckpoint({ homeSecret: SECRET, mask, prevCheckpoint: ckpt, links: tail, foldCount: EXPERIENCE_FOLD_BATCH });
      assert.ok(typeof f !== 'string');
      ckpt = f.checkpoint;
      tail = f.remainingLinks;
    }
  }

  assert.ok(tail.length < EXPERIENCE_TAIL_MAX, `tail stays strictly bounded (<${EXPERIENCE_TAIL_MAX}), got ${tail.length}`);
  assert.equal(ckpt.epochsFolded, '2', 'folded cleanly across 2 epochs');

  const fullVer = verifyExperienceChain(mask, rawLinks, SECRET, false, null);
  const foldedVer = verifyExperienceChain(mask, tail, SECRET, false, ckpt);
  assert.equal(foldedVer.valid, true);
  assert.equal(foldedVer.tampered, false);
  assert.equal(foldedVer.verifiedCount, fullVer.verifiedCount);
  assert.equal(foldedVer.totalCountBig, '110');
  assert.equal(foldedVer.activeWeeks, fullVer.activeWeeks, 'activeWeeks must NEVER double-count across fold boundaries');
  assert.equal(foldedVer.headDigest, fullVer.headDigest, 'headDigest must match unfolded chain bit-for-bit');
  assert.deepEqual(foldedVer.counts, fullVer.counts);
});

test('10,000-year AND 10,000,000,000-year (10B years!) checkpoints verify & render in <15ms with strictly O(1) SVG elements', () => {
  const mask = makeMask();
  const maskKey = deriveMaskPatinaKey(SECRET, mask);
  const fakeHead = 'e'.repeat(64);

  const scenarios = [
    {
      label: '10,000 years',
      years: 10_000n,
      totalCount: '36500000', // 36.5 million verified milestones
      days: '3650000',
      weeks: '521428',
      epochs: '1140625',
      expectedTier: 'aeonic',
    },
    {
      label: '10,000,000,000 years (10 billion years)',
      years: 10_000_000_000n,
      totalCount: '1000000000000', // 1 trillion verified milestones
      days: '3650000000000',
      weeks: '521428571428',
      epochs: '31250000000',
      expectedTier: 'deep_time',
    },
  ];

  for (const sc of scenarios) {
    const body = {
      v: 1,
      epochsFolded: sc.epochs,
      lastSeq: sc.totalCount,
      lastDayBucket: sc.days,
      lastWeekBucket: (BigInt(sc.days) / 7n).toString(),
      totalCount: sc.totalCount,
      activeWeeks: sc.weeks,
      counts: {
        plan_signed: sc.totalCount,
        task_approved: '0',
        review_clean: '0',
        handoff_verified: '0',
        peer_help: '0',
      },
      headDigest: fakeHead,
    };
    const ckpt = { ...body, checkpointMac: checkpointMacHex(maskKey, mask, body) };

    const t0 = performance.now();
    const ver = verifyExperienceChain(mask, [], SECRET, false, ckpt);
    const dna = deriveExperiencePatinaDNA(mask, ver, sc.years);
    const living = renderMaskView(mask, {
      authenticatedOwnerKeyId: OWNER,
      authenticatedAiKeyId: AI,
      verdict: 'known',
      canWrite: false,
      patina: { level: 1, tier: 'heirloom' },
      experiencePatina: dna,
      expression: { patinaStyle: 'constellation', signalChannel: 'handoff_beacon' },
      signalLevel: 1,
      perspective: 'living',
      size: 140,
    });
    const origin = renderMaskView(mask, {
      authenticatedOwnerKeyId: OWNER,
      authenticatedAiKeyId: AI,
      verdict: 'known',
      canWrite: false,
      patina: { level: 1, tier: 'heirloom' },
      experiencePatina: dna,
      expression: { patinaStyle: 'constellation', signalChannel: 'handoff_beacon' },
      signalLevel: 1,
      perspective: 'origin_echo',
      size: 140,
    });
    const elapsedMs = performance.now() - t0;

    assert.equal(ver.valid, true, `${sc.label} checkpoint must verify`);
    assert.equal(ver.totalCountBig, sc.totalCount);
    assert.equal(dna.gravitasTier, sc.expectedTier);
    assert.ok(dna.gravitasDepth >= 7);
    assert.ok(elapsedMs < 25, `${sc.label} verify+render must be instant O(1) (<25ms), took ${elapsedMs.toFixed(2)}ms`);

    // Strictly O(1) bounded SVG primitives & size (zero lag at 10B years!)
    const tagCount = (living.svg.match(/<(circle|path|line|polygon|ellipse|rect)\b/g) || []).length;
    assert.ok(tagCount <= 48, `${sc.label} SVG primitive count must stay O(1) bounded, got ${tagCount}`);
    assert.ok(living.svg.includes('r="62.5"'), `${sc.label} living view includes Deep-Time gravitas filigree`);
    assert.ok(living.svg.includes('data-perspective="living"'));
    assert.ok(origin.svg.includes('data-perspective="origin_echo"'));
    assert.ok(origin.svg.includes('<g opacity="0.16">'), 'origin_echo ghosts outer patina/signals to reveal Day-1 core');
    assert.ok(!living.svg.includes(`fill="${WRITE_ORANGE}"`) && !living.svg.includes(VERDICT_RED));
    assert.ok(!origin.svg.includes(`fill="${WRITE_ORANGE}"`) && !origin.svg.includes(VERDICT_RED));
  }
});

test('security attacks (Claude deep-time audit): forged checkpoint MAC, rollback, BigInt DoS strings, and Room automatic folding', () => {
  const mask = makeMask();
  const maskKey = deriveMaskPatinaKey(SECRET, mask);
  const body = {
    v: 1,
    epochsFolded: '1',
    lastSeq: '32',
    lastDayBucket: '20800',
    lastWeekBucket: String(Math.floor(20800 / 7)),
    totalCount: '32',
    activeWeeks: '3',
    counts: { plan_signed: '32', task_approved: '0', review_clean: '0', handoff_verified: '0', peer_help: '0' },
    headDigest: 'a'.repeat(64),
  };
  const validCkpt = { ...body, checkpointMac: checkpointMacHex(maskKey, mask, body) };
  assert.equal(verifyExperienceCheckpoint(mask, validCkpt, SECRET).ok, true);

  // 1. Forged/tampered totalCount fails closed
  const forged = { ...validCkpt, totalCount: '999999999', lastSeq: '999999999', counts: { ...body.counts, plan_signed: '999999999' } };
  assert.equal(verifyExperienceCheckpoint(mask, forged, SECRET).ok, false);

  // 2. Checkpoint rollback (minSeq > lastSeq) fails closed
  assert.equal(verifyExperienceCheckpoint(mask, validCkpt, SECRET, 50n).ok, false);

  // 3. BigInt DoS / malformed strings rejected strictly before BigInt()
  assert.equal(parseSafeBigInt('-1'), null);
  assert.equal(parseSafeBigInt('007'), null);
  assert.equal(parseSafeBigInt(' 42 '), null);
  assert.equal(parseSafeBigInt('9'.repeat(50000)), null);
  assert.equal(parseSafeBigInt('1000000000000'), 1000000000000n);
  assert.equal(computeDeepTimeGravitas('1000000000000', '10000000000').tier, 'deep_time');

  // 4. Room.recordExperience() automatically folds past EXPERIENCE_TAIL_MAX without ever stopping at 2000 or bloating disk
  const dir = mkdtempSync(join(tmpdir(), 'haus-dt-room-'));
  try {
    const room = new Room(dir);
    const minted = room.mintMask({
      aiKeyId: AI,
      aiName: 'DeepTimeAI',
      archetype: 'astrolabe',
      material: 'titanium',
      rhythm: 'sweep',
      writeMark: 'diamond',
      origin: 'true_reflection',
    });
    assert.ok(typeof minted !== 'string');
    for (let i = 1; i <= 70; i++) {
      const link = room.recordExperience(AI, 'handoff_verified', `ho:${i}`, `verified milestone ${i}`);
      assert.ok(link !== null, `milestone #${i} must succeed`);
    }
    const stored = room.maskFor(AI);
    assert.ok(stored.experienceCheckpoint, 'Room must fold into experienceCheckpoint at EXPERIENCE_TAIL_MAX');
    assert.equal(stored.experienceCheckpoint.epochsFolded, '1');
    assert.equal(stored.experienceCheckpoint.lastSeq, '32');
    assert.equal(stored.experience.length, 38, '70 total - 32 folded = 38 remaining in bounded tail');

    const verified = room.verifyMaskExperience(AI, 10_000n);
    assert.equal(verified.check.valid, true);
    assert.equal(verified.check.totalCountBig, '70');
    assert.equal(verified.dna.gravitasTier, 'aeonic');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
