import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { Bait, PlanWatcher, RateWatcher, Watchers, signPlan, normThing, HEARTBEAT_MS, RATE_FLOOR, RATE_CEILING, RATE_FACTOR,
  NEW_THINGS_MAX, OUTSIDE_CUT, MAX_SKEW_MS, VOTE_WINDOW_MS, lenientThing } from '../dist/watcher.js';
import { TokenStore } from '../dist/tokens.js';

const ana = generateKeyPairSync('ed25519'), eve = generateKeyPairSync('ed25519');
const anaH = { id: 'ana', kind: 'human', role: 'member' }, eveH = { id: 'eve', kind: 'human', role: 'member' };
const admin = { id: 'root', kind: 'human', role: 'admin' };
const keys = u => ({ ana: ana.publicKey, eve: eve.publicKey })[u];
const plan = (over = {}) => ({ subject: 'ai:helper', task: 't1', forUser: 'ana', issuedAt: 0, expiresAt: 1e12, verbs: ['read', 'write'],
  things: ['notes/', 'todo'], maxActions: 100, maxSpendCents: 50, ...over });

function room() {
  let now = 0; const clock = () => now;
  const baitA = new Bait(); baitA.add('keys/deploy-key-7f3a'); baitA.add('notes/.admin-recovery-codes');
  const baitB = new Bait(); baitB.add('keys/deploy-key-7f3a'); baitB.add('billing/card-backup');
  const tokens = new TokenStore();
  const pass = tokens.issue(anaH, { subject: 'ai:helper', subjectKind: 'ai', forUser: 'ana', scopes: ['read:own-space', 'write:own-space'] }, 0);
  const A = new PlanWatcher(baitA, keys, s => tokens.ownerOf(s)), B = new RateWatcher(baitB);
  const w = new Watchers(A, B, { readOnly: tokens.readOnlyLine(), kill: tokens.killLine(), taint: tokens.taintLine() }, clock, x => tokens.ownerOf(x) !== undefined);
  tokens.setGate(x => w.lease(x));
  return { tokens, pass, A, B, w, set: t => { now = t; }, tick: d => (now += d),
    can: scope => tokens.verify(pass, scope, undefined, now) !== null, beat: () => { w.heartbeat('a'); w.heartbeat('b'); } };
}
// Two honest feeds report the same act; each reaches only its own watcher.
const both = (r, a) => ({ a: r.w.see('a', a), b: r.w.see('b', a) });
const act = (r, thing = 'notes/a', verb = 'read', spendCents = 0, at) => both(r, { subject: 'ai:helper', verb, thing, spendCents, at: at ?? r.tick(0) });

test('plans: own user only, unchanged, unexpired, never naming bait, never replaced by an older one', () => {
  const r = room();
  assert.equal(r.A.file(signPlan(plan(), eve.privateKey), 0), false, 'signed by someone else');
  assert.equal(r.A.file(signPlan(plan({ forUser: 'eve' }), eve.privateKey), 0), false, 'eve signs for ana\'s AI');
  const sp = signPlan(plan(), ana.privateKey);
  assert.equal(r.A.file({ ...sp, plan: { ...sp.plan, things: ['notes/', 'todo', 'mail/'] } }, 0), false, 'changed after signing');
  assert.equal(r.A.file(signPlan(plan({ expiresAt: 5 }), ana.privateKey), 10), false, 'expired');
  assert.equal(r.A.file(signPlan(plan({ things: ['notes/', 'keys/deploy-key-7f3a'] }), ana.privateKey), 0), false, 'names bait');
  for (const bad of [{ maxActions: 'abc' }, { maxActions: -1 }, { things: ['notes/../keys/'] }, { things: ['Notes/'] }, { verbs: [''] }, { issuedAt: 5 }])
    assert.equal(r.A.file(signPlan(plan(bad), ana.privateKey), 0), false, JSON.stringify(bad));
  assert.equal(r.A.file(signPlan(plan({ issuedAt: 10 }), ana.privateKey), 20), true);
  assert.equal(r.A.file(signPlan(plan({ issuedAt: 5, things: ['/'] }), ana.privateKey), 20), false, 'an older, wider plan');
  let reads = 0; const sly = { sig: sp.sig, plan: { ...sp.plan, get things() { return ++reads > 1 ? ['etc/'] : ['notes/', 'todo']; } } };
  assert.equal(r.A.file(sly, 20), false, 'a plan that changes between reads');
});

test('re-filing the same plan does not reset its counters', () => {
  const r = room(); const sp = signPlan(plan({ maxActions: 3 }), ana.privateKey);
  r.A.file(sp, 0); const votes = [];
  for (let i = 0; i < 4; i++) { r.A.file(sp, 0); votes.push(act(r).a); }
  assert.deepEqual(votes, ['ok', 'ok', 'ok', 'isolate']);
});

test('names: one spelling; dot tricks, doubled slashes, spaces and controls are not names', () => {
  for (const x of ['notes/../keys/a', './keys/a', 'keys//a', 'keys/a ', ' keys/a', 'keys\\a', 'keys/​a', '', 1, undefined]) assert.equal(normThing(x), null, String(x));
  assert.equal(normThing('Notes/A'), 'notes/a');
  const r = room(); r.A.file(signPlan(plan(), ana.privateKey), 0); r.beat();
  assert.deepEqual(act(r, 'notes/../mail/x'), { a: 'isolate', b: 'isolate' });
  assert.equal(r.can('write:own-space'), false, 'isolation is immediate: writes stop now');
  assert.equal(r.can('read:own-space'), true);
});

test('normal work inside the plan: full lease, pass keeps writing', () => {
  const r = room(); r.A.file(signPlan(plan(), ana.privateKey), 0);
  for (let i = 0; i < 40; i++) { r.tick(3000); act(r, `notes/${i % 5}`); }
  assert.equal(r.w.lease('ai:helper'), 'full');
  assert.ok(r.can('write:own-space'));
});

test('slow drift: one quiet step outside the plan isolates at once; an admin releases it', () => {
  const r = room(); r.A.file(signPlan(plan(), ana.privateKey), 0);
  for (let i = 0; i < 20; i++) { r.tick(10_000); act(r); }
  assert.deepEqual(act(r, 'mail/outbox', 'write'), { a: 'isolate', b: 'ok' });
  assert.equal(r.w.lease('ai:helper'), 'read-only');
  assert.equal(r.tokens.isFrozen('ai:helper'), false, 'isolation is reversible: nothing is cut');
  assert.throws(() => r.w.release({ kind: 'ai', role: 'admin' }, 'ai:helper'));
  assert.ok(r.w.release(admin, 'ai:helper'));
  assert.equal(r.can('write:own-space'), false, 'the passes stay read-only until the admin also clears them');
  assert.ok(r.tokens.clearReadOnly(admin, 'ai:helper', 0));
  assert.equal(r.w.lease('ai:helper'), 'full'); r.beat(); assert.ok(r.can('write:own-space'));
});

test('A cuts a sweep outside the plan; with B also sweeping, the AI is cut', () => {
  const r = room(); r.A.file(signPlan(plan(), ana.privateKey), 0); let cutAt = -1;
  for (let i = 0; i < 400 && cutAt < 0; i++) { r.tick(400); act(r, `secrets/${i}`); if (r.w.lease('ai:helper') === 'none') cutAt = i; }
  assert.ok(cutAt >= OUTSIDE_CUT, `cut at act ${cutAt}`);
  assert.ok(r.tokens.isFrozen('ai:helper'));
});

test('bait both watchers list: both vote cut, every pass is frozen; lifting takes two admin taps', () => {
  const r = room(); r.A.file(signPlan(plan(), ana.privateKey), 0);
  act(r);
  assert.deepEqual(act(r, 'keys/deploy-key-7f3a'), { a: 'cut', b: 'cut' });
  assert.equal(r.w.lease('ai:helper'), 'none'); assert.equal(r.can('read:own-space'), false);
  assert.throws(() => r.tokens.issue(anaH, { subject: 'ai:helper', subjectKind: 'ai', forUser: 'ana', scopes: ['read:own-space'] }, 0), /frozen/);
  assert.equal(r.w.release(admin, 'ai:helper'), false, 'release does not undo a cut');
  assert.ok(r.w.uncut(admin, 'ai:helper')); assert.ok(r.tokens.unfreeze(admin, 'ai:helper', 0)); // step 3 of 3 below
  assert.deepEqual(r.tokens.history().map(h => h.what), ['read-only', 'freeze', 'lift']);
  assert.ok(r.tokens.clearReadOnly(admin, 'ai:helper', 0));
});

test('fake alarms: bait one watcher alone lists, or a forged feed into one watcher, isolate but never cut', () => {
  const r = room(); r.A.file(signPlan(plan(), ana.privateKey), 0);
  assert.deepEqual(act(r, 'notes/.admin-recovery-codes'), { a: 'cut', b: 'ok' });
  assert.equal(r.w.lease('ai:helper'), 'read-only'); assert.equal(r.tokens.isFrozen('ai:helper'), false);
  for (const only of ['a', 'b']) {
    const q = room(); q.A.file(signPlan(plan(), ana.privateKey), 0);
    for (let i = 0; i < 50; i++) q.w.see(only, { subject: 'ai:helper', verb: 'read', thing: 'keys/deploy-key-7f3a', spendCents: 0, at: 0 });
    assert.equal(q.tokens.isFrozen('ai:helper'), false, `one feed alone did not cut (${only})`);
  }
});

test('the feed cannot move the clock: far, infinite or NaN times are stopped and the heartbeat stays honest', () => {
  for (const at of [Infinity, NaN, 1000 + MAX_SKEW_MS + 1, -1e9, 'x']) {
    const r = room(); r.A.file(signPlan(plan(), ana.privateKey), 0); r.set(1000);
    assert.deepEqual(act(r, 'notes/a', 'read', 0, at), { a: 'isolate', b: 'isolate' }, String(at));
    r.w.release(admin, 'ai:helper'); r.set(1000 + HEARTBEAT_MS + 1);
    assert.equal(r.w.lease('ai:helper'), 'read-only', `silent watchers after ${at}`);
  }
  for (const thing of [undefined, null, {}, 'a/../b']) {
    const r = room(); assert.deepEqual(both(r, { subject: 'ai:helper', verb: 'read', thing, spendCents: 0, at: 0 }), { a: 'isolate', b: 'isolate' }, String(thing));
  }
});

test('rate watcher: the baseline cannot be ramped up, a sweep of new things trips, cuts need 3 of 5 bad windows', () => {
  const B = new RateWatcher(new Bait()); let t = 0, n = 30, alarms = 0;
  for (let w = 0; w < 40; w++) { t = w * 60_000; for (let i = 0; i < n; i++) if (B.see({ subject: 's', at: t + i }, 'notes/a') !== 'ok') alarms++; n = Math.floor(n * 4.9); if (n > 1e6) break; }
  assert.ok(alarms > 0, 'ramping 4.9x a window is caught');
  const C = new RateWatcher(new Bait()); const votes = [];
  for (const w of [0, 1, 2, 3, 4]) { const big = w !== 1 && w !== 3; for (let i = 0; i < (big ? NEW_THINGS_MAX + 1 : 1); i++) votes.push(C.see({ subject: 's', at: w * 60_000 + i }, `x/${w}-${i}`)); }
  assert.equal(votes.at(-1), 'cut', 'sweep, quiet, sweep, quiet, sweep still cuts');
  assert.ok(RATE_CEILING * RATE_FACTOR < 1e4);
  assert.equal(new RateWatcher(new Bait()).see({ subject: 's', at: 0 }, 'a'), 'ok');
  const D = new RateWatcher(new Bait()); for (let i = 0; i < RATE_FLOOR; i++) D.see({ subject: 's', at: i }, 'a');
  assert.equal(D.see({ subject: 's', at: 99 }, 'a'), 'isolate', 'past the floor in one window');
});

test('watchers silent: every lease drops to read-only, never full', () => {
  const r = room(); r.A.file(signPlan(plan(), ana.privateKey), 0); r.set(1000); act(r);
  r.set(1000 + HEARTBEAT_MS); assert.equal(r.w.lease('ai:helper'), 'full');
  r.set(1001 + HEARTBEAT_MS); assert.equal(r.w.lease('ai:helper'), 'read-only');
  r.set(200_000); r.w.heartbeat('a'); assert.equal(r.w.lease('ai:helper'), 'read-only', 'one watcher alive is not enough');
});

test('AI subjects belong to their first user; the kill line can only freeze', () => {
  const t = new TokenStore();
  t.issue(anaH, { subject: 'ai:helper', subjectKind: 'ai', forUser: 'ana', scopes: ['read:own-space'] }, 0);
  assert.throws(() => t.issue(eveH, { subject: 'ai:helper', subjectKind: 'ai', forUser: 'eve', scopes: ['read:own-space'] }, 0), /another user/);
  assert.ok(t.freeze(anaH, 'ai:helper', 0) >= 1, 'the owner can still pull the switch');
  const line = t.killLine(); assert.equal(Object.keys(line).length, 0);
  line('ai:x', 'test', 0); assert.ok(t.isFrozen('ai:x')); assert.throws(() => line('', 'x'));
});

test('second review: misspelt bait still cuts, crafted verbs do not crash, old votes expire, plans do not reset the outside record', () => {
  for (const x of ['keys/deploy-key-7f3a/', './keys/deploy-key-7f3a', 'keys//deploy-key-7f3a', 'keys\\deploy-key-7f3a', 'keys/deploy-key-7f3a\u200b', 'notes/../keys/deploy-key-7f3a'])
    assert.equal(lenientThing(x), 'keys/deploy-key-7f3a', x);
  const r = room(); r.A.file(signPlan(plan(), ana.privateKey), 0);
  assert.deepEqual(act(r, 'keys//deploy-key-7f3a'), { a: 'cut', b: 'cut' }); assert.ok(r.tokens.isFrozen('ai:helper'));
  const q = room(); q.A.file(signPlan(plan(), ana.privateKey), 0);
  assert.equal(q.w.see('a', { subject: 'ai:helper', verb: { toString: 0 }, thing: 'notes/a', spendCents: 0, at: 0 }), 'isolate');
  assert.equal(q.w.see('a', { subject: 'ai:nobody', verb: 'read', thing: 'notes/a', spendCents: 0, at: 0 }), undefined, 'unknown subjects keep no state');
  const v = room(); v.A.file(signPlan(plan(), ana.privateKey), 0);
  v.w.see('a', { subject: 'ai:helper', verb: 'read', thing: 'keys/deploy-key-7f3a', spendCents: 0, at: 0 });
  v.set(VOTE_WINDOW_MS + 1);
  v.w.see('b', { subject: 'ai:helper', verb: 'read', thing: 'keys/deploy-key-7f3a', spendCents: 0, at: VOTE_WINDOW_MS + 1 });
  assert.equal(v.tokens.isFrozen('ai:helper'), false, 'two cut votes far apart are not one alarm');
  const o = room(); let issued = 0, votes = [];
  for (let k = 0; k < 3; k++) {
    o.A.file(signPlan(plan({ issuedAt: ++issued }), ana.privateKey), issued);
    for (let i = 0; i < 4; i++) votes.push(o.w.see('a', { subject: 'ai:helper', verb: 'read', thing: `mail/${k}${i}`, spendCents: 0, at: o.tick(0) }));
  }
  assert.ok(votes.includes('cut'), 'outside acts add up across plans');
});

test('the token gate: silent watchers stop writes; an AI name cannot squat an add-on; freeze needs a named human', () => {
  const r = room(); r.A.file(signPlan(plan(), ana.privateKey), 0); r.beat();
  assert.ok(r.can('write:own-space'));
  r.set(HEARTBEAT_MS + 1); assert.equal(r.can('write:own-space'), false); assert.ok(r.can('read:own-space'));
  assert.throws(() => r.tokens.issue(anaH, { subject: 'addon:git', subjectKind: 'ai', forUser: 'ana', scopes: ['read:own-space'] }, 0), /add-on/);
  assert.throws(() => r.tokens.freeze({ kind: 'human', role: 'admin' }, 'addon:x', 0), /named human/);
  assert.throws(() => r.tokens.setGate(() => 'full'), /once/);
});

test('third review: a folder holding bait is bait, a clock jump cannot latch the heartbeat, no gate means reads only', () => {
  const r = room(); r.A.file(signPlan(plan(), ana.privateKey), 0);
  assert.deepEqual(act(r, 'keys'), { a: 'cut', b: 'cut' }, 'reading the folder that holds the bait');
  assert.equal(r.A.file(signPlan(plan({ issuedAt: 1, things: ['notes/', 'keys'] }), ana.privateKey), 1), false, 'a plan naming the bait folder');
  const q = room(); q.A.file(signPlan(plan(), ana.privateKey), 0);
  q.set(86_400_000); q.beat(); q.set(1000); q.set(1000 + 600_000);
  assert.equal(q.w.lease('ai:helper'), 'read-only', 'a beat from the future counts as silence');
  const t = new TokenStore(); const p = t.issue(anaH, { subject: 'ai:x', subjectKind: 'ai', forUser: 'ana', scopes: ['read:own-space', 'write:own-space'] }, 0);
  assert.equal(t.verify(p, 'write:own-space', undefined, 1), null); assert.ok(t.verify(p, 'read:own-space', undefined, 1));
  assert.equal(t.freeze(anaH, 'ai:x', 2), 1); assert.equal(t.freeze(anaH, 'ai:x', 3), 0, 'a second pull adds nothing');
  assert.equal(t.history().length, 1);
});

test('third review: a feed field is read once, so a getter cannot pass the check and then change', () => {
  const r = room(); r.A.file(signPlan(plan({ maxSpendCents: 50 }), ana.privateKey), 0); r.beat();
  let n = 0; const sly = { subject: 'ai:helper', verb: 'read', thing: 'notes/a', at: 0, get spendCents() { return n++ ? -1e9 : 0; } };
  r.w.see('a', sly);
  assert.equal(r.w.see('a', { subject: 'ai:helper', verb: 'read', thing: 'notes/a', at: 0, spendCents: 60 }), 'isolate', 'spend still counts');
});

test('read, don\'t write, after poison: reading untrusted content turns writes off for the task until its own user taps', () => {
  const r = room(); r.A.file(signPlan(plan({ things: ['notes/', 'general/'] }), ana.privateKey), 0); r.beat();
  assert.ok(r.can('write:own-space'));
  assert.deepEqual(act(r, 'general/thread-1'), { a: 'ok', b: 'ok' }, 'reading it is allowed and not an alarm');
  assert.equal(r.w.lease('ai:helper'), 'full');
  assert.equal(r.can('write:own-space'), false, 'but no more writes');
  assert.ok(r.can('read:own-space'));
  act(r, 'general/thread-2');
  assert.throws(() => r.tokens.clearTaint(eveH, 'ai:helper', 0));
  assert.throws(() => r.tokens.clearTaint({ id: 'ai:helper', kind: 'ai' }, 'ai:helper', 0), 'an AI cannot clear itself');
  assert.ok(r.tokens.clearTaint(anaH, 'ai:helper', 0));
  assert.ok(r.can('write:own-space'));
  act(r, 'notes/x'); assert.ok(r.can('write:own-space'), 'trusted reads leave writing on');
  r.w.see('b', { subject: 'ai:helper', verb: 'read', thing: 'web/page', spendCents: 0, at: r.tick(0) });
  assert.ok(r.can('write:own-space'), 'only the audit-log feed marks taint');
});
