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
  assert.deepEqual({ ...r, confirmations: 0 }, { sharedTasks: 12, cleanTasks: 11, guardStepIns: 1, activeWeeks: 6, partners: 2, confirmations: 0 });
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

test('new accounts cannot vouch until they have weeks of real work', () => {
  const L = world(); L.showMine('ana', true);
  L.addMember({ id: 'new', host: 'h2', joinedAt: 0 });
  L.addTask({ id: 'n1', owner: 'new', partners: ['ana'], finished: true, guardStepIns: 0, at: 6 * WEEK });
  L.confirm('new', 'ana', 6 * WEEK + 1);
  assert.equal(L.view('viewer', 'ana', 7 * WEEK).confirmations, 0);
});
