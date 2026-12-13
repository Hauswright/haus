import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { keyChime, chimeDistance, SCALE } from '../dist/chime.js';

test('same key, same chime; random keys sound different; always short and in tune', () => {
  const k = randomBytes(16).toString('hex');
  assert.deepEqual(keyChime(k), keyChime(k));
  let same = 0, total = 0;
  for (let i = 0; i < 2000; i++) {
    const c = keyChime(randomBytes(16).toString('hex'));
    assert.equal(c.notes.length, 6); assert.ok(c.totalMs <= 1800);
    for (const n of c.notes) assert.ok(SCALE.includes(n.semis));
    for (let j = 1; j < 6; j++) assert.notEqual(c.notes[j].semis, c.notes[j - 1].semis, 'no repeated note');
    const d = chimeDistance(keyChime(k), c); total += d; if (d <= 2) same++;
  }
  assert.ok(total / 2000 > 6, 'on average most of the chime differs');
  assert.ok(same <= 2, `near-identical chimes are rare (${same} of 2000)`);
  assert.throws(() => keyChime('short'));
});
