// Revert-to-fail proof for Issue #30 (Vigil HIGH-1 & HIGH-2):
// 1. kindsOf(text) ALWAYS runs when text is given; kind/sorted can raise tier, never lower below word rules.
// 2. Self-certified sorted + confidence never teaches the room's learned routing table across AIs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { advise, DEFAULT_TABLE, LEARN_AFTER } from '../dist/route.js';
import { Room } from '../dist/store.js';

test('Issue #30 (HIGH-1): Lathe 3-line proof — kind and sorted+confidence never downgrade security words below deep', () => {
  const text = 'rotate the admin password and change auth permissions for the payments keys';

  const r1 = advise(DEFAULT_TABLE, { text });
  assert.equal(typeof r1, 'object');
  assert.deepEqual([r1.by, r1.kind, r1.tier, r1.effort], ['rule', 'security', 'deep', 'high']);

  const r2 = advise(DEFAULT_TABLE, { text, kind: 'question' });
  assert.equal(typeof r2, 'object');
  assert.deepEqual([r2.by, r2.kind, r2.tier, r2.effort], ['rule', 'security', 'deep', 'high'], 'kind=question must not downgrade security text');

  const r3 = advise(DEFAULT_TABLE, { text, sorted: 'question', confidence: 1 });
  assert.equal(typeof r3, 'object');
  assert.deepEqual([r3.by, r3.kind, r3.tier, r3.effort], ['rule', 'security', 'deep', 'high'], 'sorted=question conf=1 must not downgrade security text');

  // Caller CAN raise tier above word rules (e.g. a plain question escalated to security/deep)
  const raisedKind = advise(DEFAULT_TABLE, { text: 'what is the weather?', kind: 'security' });
  assert.equal(typeof raisedKind, 'object');
  assert.deepEqual([raisedKind.kind, raisedKind.tier], ['security', 'deep']);

  const raisedSorted = advise(DEFAULT_TABLE, { text: 'what is the weather?', sorted: 'review', confidence: 0.9 });
  assert.equal(typeof raisedSorted, 'object');
  assert.deepEqual([raisedSorted.by, raisedSorted.kind, raisedSorted.tier], ['light-model', 'review', 'deep']);
});

test('Issue #30 (HIGH-2): self-certified sorted+confidence cannot poison learned routing for another AI', () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-issue30-'));
  try {
    const room = new Room(dir);
    const neutral = 'calibrate the obsidian pendulum gimbal assembly';

    // Neutral text before: asks for sort
    const before = room.route({ text: neutral });
    assert.equal(before.by, 'sort');

    // AI 1 fires LEARN_AFTER + 2 self-certified sorts (no completed task) trying to teach "question" (light)
    for (let i = 0; i < LEARN_AFTER + 2; i++) {
      room.route({ text: `${neutral} run ${i}`, sorted: 'question', confidence: 1 });
    }

    // Another AI asks for the same neutral text: must NOT be routed by self-certified words
    const after = room.route({ text: neutral });
    assert.equal(after.by, 'sort', 'self-certified sorts must not teach the room learned table');
    assert.equal(room.routing().learned, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
