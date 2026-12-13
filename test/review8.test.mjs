// Regression tests for the fresh review of 2026-12-13 (round 8): each case was a working exploit before the fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Ledger, DAY } from '../dist/ledger.js';
import { RateGate, RATE, RATE_KEYS, BurstWatch, InviteChain, wireHolds } from '../dist/abuse.js';
import { emptyScene, advance } from '../dist/play.js';
import { HAUS_PACKS, checkPack } from '../dist/packs.js';
const NOW = 1000 * DAY;

function alt() {   // viewer V, V's partner D, subject S, S's second account C (did one task with D)
  const L = new Ledger();
  for (const [id, h] of [['V', 'hv'], ['D', 'hd'], ['S', 'hs'], ['C', 'hc']]) L.addMember({ id, host: h, joinedAt: 0 });
  L.addTask({ id: 'vd', owner: 'V', partners: ['D'], finished: true, guardStepIns: 0, at: 1 });
  L.addTask({ id: 'cd', owner: 'C', partners: ['D'], finished: true, guardStepIns: 0, at: 1 });
  return L;
}

test('High 1: a second account repeating reuse or fixes adds at most 2x one person, and the same work counts once', () => {
  const L = alt();
  for (let i = 0; i < 15; i++) { L.addTask({ id: `w${i}`, owner: 'S', partners: [], finished: true, guardStepIns: 0, at: NOW - 30 * DAY }); L.addReuse({ by: 'C', of: 'S', task: `w${i}`, at: NOW - DAY }); }
  for (let i = 0; i < 20; i++) { L.addFix({ id: `f${i}`, reporter: 'C', fixer: 'S', at: NOW - DAY }); L.confirmFix('C', `f${i}`); }
  const v = L.standing('V', 'S', NOW).value;
  assert.ok(v < 2, `one alt account lifts S only so far (was 2.68): ${v}`);
  assert.equal(L.addReuse({ by: 'C', of: 'S', task: 'w0', at: NOW }), false, 'same work, same person: once');
  L.addTask({ id: 'joint', owner: 'S', partners: ['C'], finished: true, guardStepIns: 0, at: NOW - DAY });
  assert.equal(L.addReuse({ by: 'C', of: 'S', task: 'joint', at: NOW }), false, 'work you did yourself is not reuse');
});

test('High 2: fakes "helped" by a beneficiary do not raise that beneficiary\'s weight for an outside viewer', () => {
  const L = alt();
  L.addTask({ id: 'w', owner: 'S', partners: [], finished: true, guardStepIns: 0, at: NOW - 30 * DAY }); L.addReuse({ by: 'C', of: 'S', task: 'w', at: NOW - DAY });
  const before = L.standing('V', 'S', NOW).value;
  for (let i = 0; i < 30; i++) { L.addMember({ id: `z${i}`, host: 'hs', joinedAt: NOW - DAY }); L.addTask({ id: `z${i}`, owner: `z${i}`, partners: ['C'], finished: true, guardStepIns: 0, at: NOW - DAY }); }
  assert.equal(L.standing('V', 'S', NOW).value, before);
});

test('Medium 3-4: facts from the future are refused with a server clock; a held subject shows as new', () => {
  const L = new Ledger({ clock: () => NOW });
  for (const id of ['a', 'b']) L.addMember({ id, host: id, joinedAt: 0 });
  assert.equal(L.addTask({ id: 't', owner: 'b', partners: ['a'], finished: true, guardStepIns: 0, at: NOW + 400 * DAY }), false);
  assert.equal(L.addFix({ id: 'f', reporter: 'b', fixer: 'a', at: NOW + DAY }), false);
  assert.equal(L.addTask({ id: 'n', owner: 'b', partners: ['a'], finished: true, guardStepIns: 0, at: NOW }), true);
  assert.equal(L.confirm('b', 'a', NaN), false);
  assert.ok(L.standing('b', 'a', NOW).value > 1);
  const chain = new InviteChain(), burst = new BurstWatch(); wireHolds(L, chain, burst);
  chain.joined('a', 'root'); chain.revoke(true, 'a', 'test');
  assert.deepEqual(L.standing('b', 'a', NOW), { word: 'new to you', value: 1, recentWork: [], earlierHistory: false });
});

test('Medium 5 + Low 10: a spammer cannot refill by flooding other keys; NaN time or cost refuses', () => {
  const g = new RateGate();
  for (let i = 0; i < RATE.base; i++) g.take('spam', 1, NOW);
  assert.equal(g.take('spam', 1, NOW), false);
  for (let i = 0; i < RATE_KEYS + 5; i++) g.take(`k${i}`, 1, NOW);
  assert.equal(g.take('spam', 1, NOW), false, 'still empty: only refilled buckets are ever forgotten');
  assert.equal(g.take('nan', 1, NaN), false); assert.equal(g.take('nan2', 1, NOW, NaN), false); assert.equal(g.take('neg', 1, NOW, -5), false);
});

test('Medium 6: the burst watch stays small and fast when one sender repeats, and clamps future times', () => {
  const w = new BurstWatch(); const t0 = Date.now();
  for (let i = 0; i < 20000; i++) w.see({ subject: 's', from: 'one', fromJoinedAt: NOW, at: NOW + i }, NOW + 20000);
  assert.ok(Date.now() - t0 < 1000, 'was 4.2 s');
  w.see({ subject: 'x', from: 'far', fromJoinedAt: NOW, at: NOW + 1e12 }, NOW);
  assert.equal(w.see({ subject: 'x', from: 'near', fromJoinedAt: NOW + 2 * DAY, at: NOW + 2 * DAY }, NOW + 2 * DAY), false, 'the future event aged out like any other');
});

test('Low 8-9: play ignores steps without a real task and names that are not strings', () => {
  let s = emptyScene();
  for (let i = 0; i < 24; i++) s = advance(s, { kind: 'step', ai: 'claude', at: 1 }, 1);
  assert.equal(s.towersBanked, 0); assert.equal(s.tower.length, 0);
  s = advance(s, { kind: 'start', ai: ['claude'], task: 't', steps: 2, at: 1 }, 1);
  assert.equal(s.lanes.length, 0);
});

test('Low 11: pack names refuse invisible and direction-changing characters', () => {
  for (const bad of ['Grim‮oire', 'Grim​oire', 'Line\u2028two']) {
    const p = JSON.parse(JSON.stringify(HAUS_PACKS[0])); p.name = bad; assert.throws(() => checkPack(p));
  }
});
