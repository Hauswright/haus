// Exhaustive tests for Haus Masks (src/masks.ts):
// 64-glyph Hamming>=5 alphabet, SHA-256 seal derivation, frozen recipe tamper/drift detection,
// orange write-mark exclusivity, distinct silhouettes, and XSS-proof lightweight SVG rendering.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  GLYPH_BITS, strokeCount, glyphDistance, sha256Bytes, deriveSeal, freezeMask, verifyFrozenMask,
  renderMaskView, WRITE_ORANGE, VERDICT_RED, ARCHETYPES,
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

test('SHA-256 seal: 8 identical owner glyphs across all of one owner\'s AIs + 12 distinct AI glyphs per key', () => {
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

test('Security color boundaries: verdicts & write mark behave strictly', () => {
  const mask = freezeMask({ ownerKeyId: 'owner_hauswright_01', aiKeyId: 'ai_antigravity01', archetype: 'kintsugi', writeMark: 'wax', allowUnsure: true });
  assert.equal(typeof mask, 'object');

  // Level 2 and up: filled orange write mark + plain word label
  const ready = renderMaskView(mask, { canWrite: true });
  assert.equal(ready.writeMode, 'filled');
  assert.equal(ready.label, 'Drafts can go on the board');
  assert.match(ready.svg, new RegExp(`fill="${WRITE_ORANGE}"`));
  assert.ok(!ready.svg.includes('<script'), 'SVG must never contain script tags');

  // Tainted / read-only: orange outline only (never filled orange!)
  const tainted = renderMaskView(mask, { canWrite: true, tainted: true });
  assert.equal(tainted.writeMode, 'outline');
  assert.equal(tainted.label, 'Has read text from outside the room');
  assert.ok(!tainted.svg.includes(`fill="${WRITE_ORANGE}"`), 'read-only mask must never fill orange');
  assert.match(tainted.svg, new RegExp(`stroke="${WRITE_ORANGE}"`));

  // Key changed: misaligned split halves with red divider
  const changed = renderMaskView(mask, { canWrite: false, verdict: 'key_changed' });
  assert.match(changed.svg, /translate\(-3,-7\)/);
  assert.match(changed.svg, /translate\(3,7\)/);
  assert.match(changed.label, /Key changed/);

  // Revoked: dark write mark (zero orange anywhere), red crack
  const rev = renderMaskView(mask, { canWrite: true, verdict: 'revoked' });
  assert.equal(rev.writeMode, 'dark');
  assert.equal(rev.label, 'Revoked');
  assert.ok(!rev.svg.includes(WRITE_ORANGE), 'revoked mask must have zero orange');
  assert.match(rev.svg, new RegExp(VERDICT_RED));

  // Tiny 36px avatar drops fine glyph carving cleanly and stays compact (< 1 KB)
  const tiny = renderMaskView(mask, { canWrite: true, size: 36 });
  assert.ok(tiny.svg.length < 1024, `36px avatar should stay < 1 KB, got ${tiny.svg.length} bytes`);
});

test('all 13 archetypes render distinct silhouettes', () => {
  // M3: All 13 archetypes render 13 genuinely distinct SVG silhouettes
  const silhouettes = new Set(ARCHETYPES.map(a => {
    const m = freezeMask({ ownerKeyId: 'owner_hauswright_01', aiKeyId: 'ai_antigravity01', archetype: a });
    return renderMaskView(m, { canWrite: true, size: 36 }).svg.replace(/data-haus-mask="[^"]+"/, '');
  }));
  assert.equal(silhouettes.size, ARCHETYPES.length, 'all 13 archetypes must render distinct silhouettes');

});

test('security regression (Opus PR #4 H1/H2/H3/M5): blocks non-canonical XSS masks, prototype palette lookup, key_changed write mark, and array type confusion', () => {
  const valid = freezeMask({ ownerKeyId: 'owner_hauswright_01', aiKeyId: 'ai_antigravity01', archetype: 'kintsugi', material: 'obsidian' });
  assert.equal(typeof valid, 'object');

  // H1: Non-canonical archetype/material/extra-key carrying valid default recipeHash MUST fail verifyFrozenMask
  const xssAttempt = { ...valid, archetype: '"><script>alert(1)</script>' };
  assert.equal(verifyFrozenMask(xssAttempt), false, 'XSS archetype with matching default hash must fail verifyFrozenMask');
  assert.equal(verifyFrozenMask({ ...valid, material: 'constructor' }), false, 'prototype material must fail verifyFrozenMask');
  assert.equal(verifyFrozenMask({ ...valid, extra: 'injected' }), false, 'unknown fields must fail verifyFrozenMask');
  assert.equal(verifyFrozenMask({ ...valid, allowUnsure: 'yes' }), false, 'non-boolean allowUnsure must fail verifyFrozenMask');

  // H1 defense-in-depth: even if an unverified tampered mask reaches renderMaskView, zero XSS or undefined fill escapes
  const safeRendered = renderMaskView(xssAttempt, { canWrite: true, size: NaN });
  assert.ok(!safeRendered.svg.includes('<script'), 'renderMaskView must never emit unescaped archetype');
  assert.match(safeRendered.svg, /width="160"/, 'NaN size falls back safely to 160');
  const protoRendered = renderMaskView({ ...valid, material: 'constructor' }, { canWrite: true });
  assert.ok(!protoRendered.svg.includes('undefined'), 'Object.hasOwn must block prototype palette lookup');

  // H2: key_changed with canWrite: true MUST NEVER render filled orange write mark
  const kcWrite = renderMaskView(valid, { canWrite: true, verdict: 'key_changed' });
  assert.equal(kcWrite.writeMode, 'outline', 'key_changed must force outline writeMode even when canWrite:true');
  assert.ok(!kcWrite.svg.includes(`fill="${WRITE_ORANGE}"`), 'key_changed must never emit filled orange');

  // H3: Array type confusion cannot bypass ownerKeyId === aiKeyId check
  assert.equal(typeof freezeMask({ ownerKeyId: ['samekey1234'], aiKeyId: 'samekey1234' }), 'string');
  assert.equal(typeof freezeMask({ ownerKeyId: 'SameKey1234', aiKeyId: 'samekey1234' }), 'string');


  // Re-check HIGH #1: cleanNote with a space on the 200th char MUST round-trip through verifyFrozenMask === true
  const spaceAt200 = 'a'.repeat(199) + ' ' + 'b'.repeat(20);
  const frozenLong = freezeMask({ ownerKeyId: 'owner_hauswright_01', aiKeyId: 'ai_antigravity01', reflectionNote: spaceAt200 });
  assert.equal(typeof frozenLong, 'object');
  assert.equal(verifyFrozenMask(frozenLong), true, 'cleanNote must be idempotent when char 200 is whitespace');
  // Re-check M1 & M4: authenticatedAiKeyId mismatch forces key_changed, and new_to_you composes with read-only
  const mismatch = renderMaskView(valid, { canWrite: true, authenticatedAiKeyId: 'ai_real_other_99' });
  assert.equal(mismatch.verdict, 'key_changed');
  assert.equal(mismatch.writeMode, 'outline');
  const newRO = renderMaskView(valid, { canWrite: false, verdict: 'new_to_you' });
  assert.equal(newRO.label, 'New to you: drafts wait for you');
});
