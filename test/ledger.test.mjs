import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Ledger, WEEK, CONFIRM_LIFE } from '../dist/ledger.js';

function world() {
  const L = new Ledger();
  for (const [id, host] of [['ana', 'h1'], ['bo', 'h2'], ['cy', 'h3'], ['viewer', 'h2'], ['solo', 'h1']]) L.addMember({ id, host, joinedAt: 0 });
  // bo and cy have worked with ana across 6 weeks; bo also with the viewer
  for (let w = 0; w < 6; w++) {
    L.addTask({ id: `a${w}`, owner: 'ana', partners: ['bo'], finished: true, guardStepIns: w === 2 ? 1 : 0, at: w * WEEK + 1 });
    L.addTask({ id: `c${w}`, owner: 'cy', partners: ['ana'], finished: true, guardStepIns: 0, at: w * WEEK + 2 });
  }
  L.addTask({ id: 'v1', owner: 'viewer', partners: ['bo'], finished: true, guardStepIns: 0, at: 3 });
  return L;
}

test('counts come only from finished work with other people; nothing typed is read', () => {
  const L = world(); L.showMine('ana', true);
  const r = L.view('viewer', 'ana', 7 * WEEK);
  assert.deepEqual({ ...r, confirmations: 0, helpedFinish: 0, reusedBy: 0, fixesConfirmed: 0 }, { helpedFinish: 0, reusedBy: 0, fixesConfirmed: 0, sharedTasks: 12, cleanTasks: 11, guardStepIns: 1, activeWeeks: 6, partners: 2, confirmations: 0 });
  L.addTask({ id: 'alone', owner: 'solo', partners: [], finished: true, guardStepIns: 0, at: 1 });
  L.addTask({ id: 'self', owner: 'solo', partners: ['solo'], finished: true, guardStepIns: 0, at: 2 });
  assert.equal(L.view('solo', 'solo', WEEK).sharedTasks, 0, 'solo work and listing yourself do not count');
});

test('opt-in: nobody else sees it until the person turns it on', () => {
  const L = world();
  assert.equal(L.view('viewer', 'ana', WEEK), null);
  assert.ok(L.view('ana', 'ana', WEEK), 'you always see your own');
});

test('confirmations: real shared work, a different front door, weeks of history, recent, and reachable from the viewer', () => {
  const L = world(); L.showMine('ana', true);
  assert.ok(L.confirm('bo', 'ana', 6 * WEEK));
  assert.ok(L.confirm('cy', 'ana', 6 * WEEK));
  assert.equal(L.view('viewer', 'ana', 7 * WEEK).confirmations, 1, 'cy is a stranger to the viewer; only bo counts');
  assert.equal(L.view('cy', 'ana', 7 * WEEK).confirmations, 1, 'cy cannot reach bo either: each viewer sees only their own network');
  assert.equal(L.view('viewer', 'ana', 6 * WEEK + CONFIRM_LIFE + 1).confirmations, 0, 'confirmations fade');
  assert.equal(L.confirm('viewer', 'ana', 6 * WEEK), false, 'never worked with ana');
  assert.equal(L.confirm('ana', 'ana', 1), false);
  L.confirm('bo', 'ana', 6 * WEEK + 5); assert.equal(L.view('viewer', 'ana', 7 * WEEK).confirmations, 1, 'one per pair');
});

test('a ring of fake accounts and linked fake rooms convinces nobody outside it', () => {
  const L = world(); L.showMine('ana', true);
  // the faker makes 20 accounts behind 20 hosts he controls, all "working" with each other and with ana for 8 weeks
  for (let i = 0; i < 20; i++) L.addMember({ id: `fake${i}`, host: `fakehost${i}`, joinedAt: 0 });
  for (let w = 0; w < 8; w++) for (let i = 0; i < 20; i++) L.addTask({ id: `f${w}-${i}`, owner: `fake${i}`, partners: ['ana', `fake${(i + 1) % 20}`], finished: true, guardStepIns: 0, at: w * WEEK + 9 });
  for (let i = 0; i < 20; i++) L.confirm(`fake${i}`, 'ana', 8 * WEEK);
  assert.equal(L.view('viewer', 'ana', 8 * WEEK + 1).confirmations, 0, 'the honest viewer sees none of them');
  assert.ok(L.view('fake0', 'ana', 8 * WEEK + 1).confirmations >= 2, 'only the ring sees the ring');
  // accounts behind the subject's own host never count
  L.addMember({ id: 'twin', host: 'h1', joinedAt: 0 });
  for (let w = 0; w < 6; w++) L.addTask({ id: `t${w}`, owner: 'twin', partners: ['ana', 'viewer'], finished: true, guardStepIns: 0, at: w * WEEK + 4 });
  L.confirm('twin', 'ana', 6 * WEEK);
  assert.equal(L.view('viewer', 'ana', 7 * WEEK).confirmations, 0, 'same front door as ana');
});

test('no waiting period: a newcomer the viewer can reach counts at once, one the viewer cannot reach never does', () => {
  const L = world(); L.showMine('ana', true);
  L.addMember({ id: 'new', host: 'h2', joinedAt: 0 });          // came in through the viewer's own host
  L.addMember({ id: 'far', host: 'h9', joinedAt: 0 });          // nobody the viewer knows
  for (const who of ['new', 'far']) { L.addTask({ id: `n-${who}`, owner: who, partners: ['ana'], finished: true, guardStepIns: 0, at: 6 * WEEK }); L.confirm(who, 'ana', 6 * WEEK + 1); }
  assert.equal(L.view('viewer', 'ana', 7 * WEEK).confirmations, 1);
});

test('rise all boats: credit only from someone else\'s gain, counted per person, fakes convince no stranger', () => {
  const L = world(); L.showMine('ana', true);
  // ana helped cy finish cy's own tasks (6 tasks, one person)
  assert.equal(L.view('viewer', 'ana', 7 * WEEK).helpedFinish, 0, 'cy is a stranger to the viewer');
  assert.equal(L.view('ana', 'ana', 7 * WEEK).helpedFinish, 1, 'ana can see cy');
  assert.equal(L.view('viewer', 'cy', 7 * WEEK) === null, true);
  // reuse: bo builds on ana's finished task; reusing your own or unfinished work is refused
  assert.ok(L.addReuse({ by: 'bo', of: 'ana', task: 'a1', at: 2 * WEEK }));
  assert.ok(L.addReuse({ by: 'bo', of: 'ana', task: 'a2', at: 3 * WEEK }));
  assert.equal(L.addReuse({ by: 'ana', of: 'ana', task: 'a1', at: 1 }), false);
  L.addTask({ id: 'open', owner: 'ana', partners: ['bo'], finished: false, guardStepIns: 0, at: 1 });
  assert.equal(L.addReuse({ by: 'bo', of: 'ana', task: 'open', at: 1 }), false);
  assert.equal(L.view('viewer', 'ana', 7 * WEEK).reusedBy, 1, 'one person, however often');
  // fixes: only the reporter confirms
  assert.ok(L.addFix({ id: 'f1', reporter: 'bo', fixer: 'ana', at: WEEK }));
  assert.equal(L.confirmFix('ana', 'f1'), false, 'the fixer cannot confirm their own fix');
  assert.equal(L.view('viewer', 'ana', 7 * WEEK).fixesConfirmed, 0);
  assert.ok(L.confirmFix('bo', 'f1'));
  assert.equal(L.view('viewer', 'ana', 7 * WEEK).fixesConfirmed, 1);
  assert.equal(L.addFix({ id: 'f2', reporter: 'ana', fixer: 'ana', at: 1 }), false);
  // a farm of fresh accounts behind ana's own host: ana "helps" them all
  for (let i = 0; i < 20; i++) {
    L.addMember({ id: `fake${i}`, host: 'h1', joinedAt: 0 });
    L.addTask({ id: `fk${i}`, owner: `fake${i}`, partners: ['ana'], finished: true, guardStepIns: 0, at: 5 });
    L.addReuse({ by: `fake${i}`, of: 'ana', task: 'a1', at: 6 });
    L.addFix({ id: `ff${i}`, reporter: `fake${i}`, fixer: 'ana', at: 7 }); L.confirmFix(`fake${i}`, `ff${i}`);
  }
  const v = L.view('viewer', 'ana', 7 * WEEK);
  assert.deepEqual([v.helpedFinish, v.reusedBy, v.fixesConfirmed], [0, 1, 1], 'the farm adds nothing for an outside viewer');
  assert.equal(L.view('fake0', 'ana', 7 * WEEK).helpedFinish, 20, 'inside the farm it convinces only itself');
});
