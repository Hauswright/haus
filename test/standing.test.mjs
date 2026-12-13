import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Ledger, DAY, level, STANDING_MAX } from '../dist/ledger.js';

// tiny seeded random, so failures repeat
function rng(seed) { return () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32); }
const NOW = 2000 * DAY;

// Two people do exactly the same help for the same people; one stops `stopDays` before now, the other keeps going.
function twins(r, stopDays) {
  const L = new Ledger();
  L.addMember({ id: 'viewer', host: 'hv', joinedAt: 0 });
  for (const id of ['active', 'stopped', 'fresh']) L.addMember({ id, host: 'h-' + id, joinedAt: r() * NOW });
  const n = 1 + Math.floor(r() * 12), people = 1 + Math.floor(r() * 6);
  for (let i = 0; i < people; i++) { L.addMember({ id: `p${i}`, host: 'hp' + (i % 3), joinedAt: 0 }); L.addTask({ id: `seen${i}`, owner: 'viewer', partners: [`p${i}`], finished: true, guardStepIns: 0, at: 1 }); }
  const span = 300 * DAY;
  for (let i = 0; i < n; i++) {
    const p = `p${Math.floor(r() * people)}`, offset = r() * span, kind = Math.floor(r() * 3);
    for (const [who, end] of [['active', NOW], ['stopped', NOW - stopDays * DAY]]) {
      const at = Math.floor(end - span + offset), id = `${who}-${i}`;
      if (kind === 0) L.addTask({ id, owner: p, partners: [who], finished: true, guardStepIns: 0, at });
      if (kind === 1) { L.addTask({ id, owner: who, partners: [], finished: true, guardStepIns: 0, at: at - 1 }); L.addReuse({ by: p, of: who, task: id, at }); }
      if (kind === 2) { L.addFix({ id, reporter: p, fixer: who, at }); L.confirmFix(p, id); }
    }
  }
  return L;
}

test('owner\'s order across 500 random histories: still helping > did the same then stopped > fresh account', () => {
  const r = rng(7);
  for (let i = 0; i < 500; i++) {
    const stopDays = 120 + Math.floor(r() * 3000);
    const L = twins(r, stopDays);
    const a = L.standing('viewer', 'active', NOW), s = L.standing('viewer', 'stopped', NOW), f = L.standing('viewer', 'fresh', NOW);
    assert.ok(a.value > s.value, `case ${i}: active ${a.value} > stopped ${s.value}`);
    assert.ok(s.value > f.value, `case ${i}: stopped ${s.value} > fresh ${f.value}`);
    assert.equal(f.value, 1); assert.equal(f.word, 'new to you');
    if (a.recentWork.length) assert.equal(a.word, 'helping now');
    assert.ok(a.value < STANDING_MAX);
  }
});

test('stopping never sinks you to a fresh account, even after ten years', () => {
  const L = twins(rng(3), 0);
  const later = L.standing('viewer', 'stopped', NOW + 3650 * DAY);
  assert.ok(later.value > 1.05); assert.equal(later.word, 'helped before');
  assert.equal(later.recentWork.length, 0); assert.equal(later.earlierHistory, true, 'old work collapses to "has earlier history"');
});

test('more help never lowers standing; one friend repeating counts ever less', () => {
  const L = new Ledger();
  for (const [id, h] of [['v', 'hv'], ['s', 'hs'], ['f', 'hf'], ...Array.from({ length: 8 }, (_, i) => [`d${i}`, `hd${i}`])]) L.addMember({ id, host: h, joinedAt: 0 });
  for (let i = 0; i < 8; i++) L.addTask({ id: `k${i}`, owner: 'v', partners: [`d${i}`], finished: true, guardStepIns: 0, at: 1 });
  L.addTask({ id: 'kf', owner: 'v', partners: ['f'], finished: true, guardStepIns: 0, at: 1 });
  let last = 1;
  for (let i = 0; i < 100; i++) {
    L.addTask({ id: `x${i}`, owner: 'f', partners: ['s'], finished: true, guardStepIns: 0, at: NOW - 10 * DAY });
    const v = L.standing('v', 's', NOW).value; assert.ok(v >= last); last = v;
  }
  const L2 = new Ledger();
  for (const [id, h] of [['v', 'hv'], ['s', 'hs'], ...Array.from({ length: 8 }, (_, i) => [`d${i}`, `hd${i}`])]) L2.addMember({ id, host: h, joinedAt: 0 });
  for (let i = 0; i < 8; i++) { L2.addTask({ id: `k${i}`, owner: 'v', partners: [`d${i}`], finished: true, guardStepIns: 0, at: 1 }); L2.addTask({ id: `y${i}`, owner: `d${i}`, partners: ['s'], finished: true, guardStepIns: 0, at: NOW - 10 * DAY }); }
  assert.ok(L2.standing('v', 's', NOW).value > last, '8 different people helped beats 100 tasks for one friend');
});

test('reuse by an active helper counts more than by a fresh account, at most 3x', () => {
  const build = (helperActive) => {
    const L = new Ledger();
    for (const [id, h] of [['v', 'hv'], ['s', 'hs'], ['b', 'hb'], ...Array.from({ length: 6 }, (_, i) => [`o${i}`, `ho${i}`])]) L.addMember({ id, host: h, joinedAt: 0 });
    L.addTask({ id: 'vb', owner: 'v', partners: ['b'], finished: true, guardStepIns: 0, at: 1 });
    if (helperActive) for (let i = 0; i < 6; i++) L.addTask({ id: `bh${i}`, owner: `o${i}`, partners: ['b'], finished: true, guardStepIns: 0, at: NOW - 5 * DAY });
    L.addTask({ id: 'work', owner: 's', partners: [], finished: true, guardStepIns: 0, at: NOW - 20 * DAY });
    L.addReuse({ by: 'b', of: 's', task: 'work', at: NOW - 10 * DAY });
    return L.standing('v', 's', NOW).value;
  };
  const byFresh = build(false) - 1, byActive = build(true) - 1;
  assert.ok(byActive > byFresh * 1.5, `${byActive} vs ${byFresh}`);
  assert.ok(byActive <= byFresh * 3.2);
});

test('earned, not inherited: who invited you, your host and account age add nothing', () => {
  const L = new Ledger();
  L.addMember({ id: 'v', host: 'big', joinedAt: 0 });
  L.addMember({ id: 'old', host: 'big', joinedAt: 0 });
  L.addMember({ id: 'new', host: 'big', joinedAt: NOW - DAY });
  for (let i = 0; i < 20; i++) { L.addMember({ id: `q${i}`, host: 'big', joinedAt: 0 }); L.addTask({ id: `h${i}`, owner: `q${i}`, partners: ['v'], finished: true, guardStepIns: 0, at: NOW - DAY }); }
  for (const s of ['old', 'new']) assert.equal(L.standing('v', s, NOW).value, 1);
});

test('fake partners behind the subject\'s own door convince no outside viewer, and nobody can vouch through the subject', () => {
  const L = new Ledger();
  for (const [id, h] of [['out', 'h-out'], ['s', 'h-s'], ['real', 'h-real']]) L.addMember({ id, host: h, joinedAt: 0 });
  L.addTask({ id: 'met', owner: 'out', partners: ['s'], finished: true, guardStepIns: 0, at: 1 }); // the outsider has worked with s
  const before = L.standing('out', 's', NOW).value;   // s really did help the outsider once
  for (let i = 0; i < 30; i++) {
    L.addMember({ id: `fake${i}`, host: 'h-s', joinedAt: NOW - DAY });
    L.addTask({ id: `f${i}`, owner: `fake${i}`, partners: ['s'], finished: true, guardStepIns: 0, at: NOW - DAY });
  }
  assert.equal(L.standing('out', 's', NOW).value, before, 'reaching the fakes only through s does not count');
  assert.equal(L.standing('fake0', 's', NOW).word, 'helping now', 'inside the ring it convinces only itself');
});

test('the level curve: 1 with nothing, past alone tops out at 1.5, never reaches 3', () => {
  assert.equal(level(0, 0), 1);
  assert.ok(level(1e9, 0) <= 1.5 && level(1e9, 0) > 1.49);
  assert.ok(level(1e9, 1e9) <= STANDING_MAX);
});
