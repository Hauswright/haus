import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RateGate, RATE, InviteChain, BurstWatch, BURST } from '../dist/abuse.js';
import { Ledger, DAY } from '../dist/ledger.js';

const NOW = 1000 * DAY;

test('spam: a flood of 1,000 posts from one key gets its allowance, then waits; earned keys get more, never above 3x', () => {
  const g = new RateGate();
  let ok = 0; for (let i = 0; i < 1000; i++) if (g.take('spam', 1, NOW)) ok++;
  assert.equal(ok, RATE.base);
  assert.equal(g.take('spam', 1, NOW + 30000), true, 'refills slowly');
  let vet = 0; for (let i = 0; i < 1000; i++) if (g.take('vet', 99, NOW)) vet++;
  assert.equal(vet, RATE.base * RATE.max, 'a claimed level above 3 is capped');
  let bad = 0; for (let i = 0; i < 100; i++) if (g.take('nan', NaN, NOW)) bad++;
  assert.equal(bad, RATE.base);
  assert.equal(g.take('clock', 1, NOW), true); for (let i = 0; i < 30; i++) g.take('clock', 1, NOW);
  assert.equal(g.take('clock', 1, NOW - 10 * 60000), false, 'a clock going backwards refills nothing');
});

test('spam farm on a host of its own: 500 accounts, all helping each other, mean nothing to a real viewer', () => {
  const L = new Ledger();
  L.addMember({ id: 'me', host: 'mine', joinedAt: 0 }); L.addMember({ id: 'pal', host: 'other', joinedAt: 0 });
  L.addTask({ id: 'real', owner: 'me', partners: ['pal'], finished: true, guardStepIns: 0, at: NOW - DAY });
  for (let i = 0; i < 500; i++) L.addMember({ id: `bot${i}`, host: 'farm', joinedAt: NOW - DAY });
  for (let i = 0; i < 500; i++) L.addTask({ id: `t${i}`, owner: `bot${i}`, partners: [`bot${(i + 1) % 500}`, 'bot0'], finished: true, guardStepIns: 0, at: NOW - DAY });
  const s = L.standing('me', 'bot0', NOW);
  assert.equal(s.value, 1); assert.equal(s.word, 'new to you');
  assert.ok(L.standing('bot5', 'bot0', NOW).value > 2, 'inside the farm it looks great, to the farm');
});

test('a real member turns out to be a farm door: revoking them holds their whole subtree, everywhere at once', () => {
  const chain = new InviteChain(), L = new Ledger(); L.setHeld(id => chain.isHeld(id));
  for (const [id, host] of [['me', 'h'], ['door', 'h'], ['target', 'h2']]) L.addMember({ id, host, joinedAt: 0 });
  chain.joined('door', 'me');
  // door invites 50, each of whom invites 3 more (200 fakes), all "helping" target and confirming fixes
  let n = 0;
  for (let i = 0; i < 50; i++) { chain.joined(`f${i}`, 'door'); L.addMember({ id: `f${i}`, host: 'h', joinedAt: NOW - DAY });
    for (let j = 0; j < 3; j++) { chain.joined(`f${i}-${j}`, `f${i}`); L.addMember({ id: `f${i}-${j}`, host: 'h', joinedAt: NOW - DAY }); } }
  for (const id of ['door', ...Array.from({ length: 50 }, (_, i) => `f${i}`)]) { L.addTask({ id: `x${n++}`, owner: id, partners: ['target'], finished: true, guardStepIns: 0, at: NOW - DAY }); }
  const before = L.standing('me', 'target', NOW).value;
  assert.ok(before > 2, 'the fakes share my host, so before anyone notices they do count for me');
  assert.equal(chain.revoke(false, 'door', 'x'), 0, 'only an admin');
  assert.equal(chain.revoke(true, 'door', 'farm door'), 201);
  assert.equal(L.standing('me', 'target', NOW).value, 1, 'held people count for nothing');
  chain.joined('late', 'f3-1'); assert.ok(chain.isHeld('late'), 'joining through a held door is held too');
  assert.ok(chain.clear(true, 'f7') && !chain.isHeld('f7') && chain.isHeld('f7-0'), 'cleared one at a time');
  assert.equal(chain.joined('door', 'someone-else'), false, 'nobody rewrites who let them in');
  chain.joined('a', 'b'); assert.equal(chain.joined('b', 'a'), false, 'no loops');
});

test('burst watch: a wave of brand-new accounts crediting one person is flagged for an admin; a real launch can be cleared', () => {
  const w = new BurstWatch();
  for (let i = 0; i < BURST.limit; i++) assert.equal(w.see({ subject: 's', from: `n${i}`, fromJoinedAt: NOW - DAY, at: NOW + i }, NOW + 1000), false);
  for (let i = 0; i < 50; i++) w.see({ subject: 's', from: 'n0', fromJoinedAt: NOW - DAY, at: NOW + 100 + i }, NOW + 1000);
  assert.deepEqual(w.flagged(), [], 'one account repeating is not a wave');
  for (let i = 0; i < 20; i++) w.see({ subject: 'old', from: `vet${i}`, fromJoinedAt: 0, at: NOW }, NOW + 1000);
  assert.deepEqual(w.flagged(), [], 'established people crediting someone is fine');
  assert.equal(w.see({ subject: 's', from: 'n99', fromJoinedAt: NOW - DAY, at: NOW + 500 }, NOW + 1000), true);
  assert.deepEqual(w.flagged(), ['s']);
  assert.equal(w.clear(false, 's'), false); assert.ok(w.clear(true, 's')); assert.deepEqual(w.flagged(), []);
  const slow = new BurstWatch();
  for (let i = 0; i < 30; i++) slow.see({ subject: 'q', from: `m${i}`, fromJoinedAt: NOW + i * DAY - DAY, at: NOW + i * DAY }, NOW + i * DAY);
  assert.deepEqual(slow.flagged(), [], 'newcomers spread over weeks are normal growth');
});
