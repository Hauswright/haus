// Exhaustive tests for Haus Masks (src/masks.ts):
// 64-glyph Hamming>=5 alphabet, SHA-256 seal derivation, frozen recipe tamper/drift detection,
// orange write-mark exclusivity, cool-spectrum emotive safety, zero-farming Living Patina,
// Crew Deliberation zero-overlap assignment, and XSS-proof lightweight SVG rendering.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  GLYPH_BITS, strokeCount, glyphDistance, sha256Bytes, deriveSeal, freezeMask, verifyFrozenMask,
  computePatina, assignDistinctArchetypes, renderMaskView, EMOTIVE_STATES, EMOTIVE_COLOR,
  WRITE_ORANGE, VERDICT_RED, ARCHETYPES,
} from '../dist/masks.js';

test('pure-JS SHA-256 matches Node crypto byte-for-byte (browser-safe seal verification)', () => {
  for (const s of ['', 'abc', 'haus-mask-owner:owner_hauswright_01', 'a'.repeat(128)]) {
    const got = Buffer.from(sha256Bytes(s)).toString('hex');
    const exp = createHash('sha256').update(s).digest('hex');
    assert.equal(got, exp, `SHA-256 mismatch on input length ${s.length}`);
  }
});

test('64-glyph 3x3 alphabet: 64 unique glyphs, 4..7 strokes each, pairwise Hamming distance >= 5 across all 2,016 pairs', () => {
  assert.equal(GLYPH_BITS.length, 64);
  assert.equal(new Set(GLYPH_BITS).size, 64);
  let minDist = Infinity;
  for (let i = 0; i < 64; i++) {
    const w = strokeCount(GLYPH_BITS[i]);
    assert.ok(w >= 4 && w <= 7, `glyph ${i} stroke count ${w} out of 4..7`);
    for (let j = i + 1; j < 64; j++) {
      const d = glyphDistance(i, j);
      if (d < minDist) minDist = d;
      assert.ok(d >= 4, `glyphs ${i} and ${j} differ by only ${d} strokes`);
    }
  }
  assert.ok(minDist >= 5, `expected minDist >= 5, got ${minDist}`);
});

test('SHA-256 seal: 8 identical owner glyphs across an owner crew + 12 distinct AI glyphs per key', () => {
  const s1 = deriveSeal('owner_hauswright_01', 'ai_claude_key01');
  const s2 = deriveSeal('owner_hauswright_01', 'ai_gemini_key02');
  const s3 = deriveSeal('owner_other_099', 'ai_claude_key01');
  assert.equal(s1.owner.length, 8);
  assert.equal(s1.ai.length, 12);
  assert.deepEqual(s1.owner, s2.owner, 'all AIs vouched by one owner share the exact same 8-glyph crest');
  assert.notDeepEqual(s1.ai, s2.ai, 'different AI keys produce different 12-glyph seals');
  assert.notDeepEqual(s1.owner, s3.owner, 'different owners produce different 8-glyph crests');
});

test('freezeMask & verifyFrozenMask: enforces closed allowlists, refuses owner==ai key, detects any identity drift/tamper', () => {
  assert.equal(typeof freezeMask({ ownerKeyId: 'samekey1234', aiKeyId: 'samekey1234' }), 'string');
  assert.equal(typeof freezeMask({ ownerKeyId: 'bad!key', aiKeyId: 'ai_valid_1234' }), 'string');

  const frozen = freezeMask({
    ownerKeyId: 'owner_hauswright_01',
    aiKeyId: 'ai_antigravity01',
    archetype: 'kintsugi',
    material: 'porcelain',
    rhythm: 'liquid',
    writeMark: 'wax',
    origin: 'true_reflection',
    reflectionNote: 'Honest about cracks\u202e\nbuilt to last',
  });
  assert.equal(typeof frozen, 'object');
  assert.equal(verifyFrozenMask(frozen), true);
  assert.equal(frozen.reflectionNote, 'Honest about cracks built to last', 'strips bidi & control chars');

  // Any post-mint drift breaks recipeHash verification
  assert.equal(verifyFrozenMask({ ...frozen, archetype: 'origami' }), false);
  assert.equal(verifyFrozenMask({ ...frozen, aiKeyId: 'ai_spoofed_9999' }), false);
});

test('Living Patina: zero farming (week 1 capped, cannot rush Heirloom), rises on confirmed work, strips to 0 on revoke', () => {
  const fresh = computePatina({ approvedTasks: 0, cleanReviews: 0, helpedOthers: 0, activeWeeks: 0 });
  assert.equal(fresh.level, 0);
  assert.equal(fresh.tier, 'fresh');

  // Attempting to grind 500 tasks in week 1 is capped at 0.20 (cannot fake Seasoned or Heirloom)
  const grind = computePatina({ approvedTasks: 500, cleanReviews: 200, helpedOthers: 100, activeWeeks: 1 });
  assert.ok(grind.level <= 0.2, `week-1 grind must be capped <= 0.20, got ${grind.level}`);
  assert.equal(grind.tier, 'fresh');

  // Real sustained work across weeks earns Seasoned then Heirloom
  const seasoned = computePatina({ approvedTasks: 12, cleanReviews: 6, helpedOthers: 3, activeWeeks: 4 });
  assert.equal(seasoned.tier, 'seasoned');
  const heirloom = computePatina({ approvedTasks: 40, cleanReviews: 25, helpedOthers: 15, activeWeeks: 14 });
  assert.equal(heirloom.tier, 'heirloom');

  // Revocation strips patina immediately
  const stripped = computePatina({ approvedTasks: 100, cleanReviews: 50, helpedOthers: 30, activeWeeks: 20 }, true);
  assert.equal(stripped.level, 0);
  assert.equal(stripped.tier, 'stripped');
});

test('Security color boundaries: emotive states never emit orange or red; verdicts & write mark behave strictly', () => {
  for (const st of EMOTIVE_STATES) {
    assert.notEqual(EMOTIVE_COLOR[st].toLowerCase(), WRITE_ORANGE);
    assert.notEqual(EMOTIVE_COLOR[st].toLowerCase(), VERDICT_RED);
  }
  const mask = freezeMask({ ownerKeyId: 'owner_hauswright_01', aiKeyId: 'ai_antigravity01', archetype: 'kintsugi', writeMark: 'wax', allowUnsure: true });
  assert.equal(typeof mask, 'object');

  // May write: filled orange write mark + plain word label
  const ready = renderMaskView(mask, { canWrite: true, emotive: 'idea', patina: { level: 0.8, tier: 'heirloom' } });
  assert.equal(ready.writeMode, 'filled');
  assert.equal(ready.label, 'May write');
  assert.match(ready.svg, new RegExp(`fill="${WRITE_ORANGE}"`));
  assert.ok(!ready.svg.includes('<script'), 'SVG must never contain script tags');

  // Tainted / read-only: orange outline only (never filled orange!)
  const tainted = renderMaskView(mask, { canWrite: true, tainted: true, emotive: 'thinking' });
  assert.equal(tainted.writeMode, 'outline');
  assert.equal(tainted.label, 'Read-only (tainted)');
  assert.ok(!tainted.svg.includes(`fill="${WRITE_ORANGE}"`), 'read-only mask must never fill orange');
  assert.match(tainted.svg, new RegExp(`stroke="${WRITE_ORANGE}"`));

  // Key changed: misaligned split halves with red divider
  const changed = renderMaskView(mask, { canWrite: false, verdict: 'key_changed' });
  assert.match(changed.svg, /translate\(-3,-7\)/);
  assert.match(changed.svg, /translate\(3,7\)/);
  assert.match(changed.label, /Key changed/);

  // Revoked: dark write mark (zero orange anywhere), red crack, zero patina rim
  const rev = renderMaskView(mask, { canWrite: true, verdict: 'revoked', patina: { level: 0.95, tier: 'heirloom' } });
  assert.equal(rev.writeMode, 'dark');
  assert.equal(rev.label, 'Revoked');
  assert.ok(!rev.svg.includes(WRITE_ORANGE), 'revoked mask must have zero orange');
  assert.match(rev.svg, new RegExp(VERDICT_RED));

  // Tiny 36px avatar drops fine glyph carving cleanly and stays compact (< 1 KB)
  const tiny = renderMaskView(mask, { canWrite: true, size: 36 });
  assert.ok(tiny.svg.length < 1024, `36px avatar should stay < 1 KB, got ${tiny.svg.length} bytes`);
});

test('Crew Deliberation helper assigns distinct zero-overlap silhouettes across pooled AIs', () => {
  const assigned = assignDistinctArchetypes([
    { aiKeyId: 'ai_1', preferred: 'kintsugi' },
    { aiKeyId: 'ai_2', preferred: 'kintsugi' }, // collision -> automatically assigned next distinct archetype
    { aiKeyId: 'ai_3', preferred: 'astrolabe' },
    { aiKeyId: 'ai_4', preferred: 'jelly' },
  ]);
  const vals = Object.values(assigned);
  assert.equal(new Set(vals).size, 4, 'all 4 pooled AIs must get distinct silhouettes');
  for (const v of vals) assert.ok(ARCHETYPES.includes(v));
});
