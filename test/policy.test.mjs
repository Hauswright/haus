import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide, PROTECTED } from '../dist/policy.js';

const ana = { id: 'ana', kind: 'human', role: 'member' };
const admin = { id: 'root', kind: 'human', role: 'admin' };
const ai = lvl => ({ id: 'ana-ai', kind: 'ai', forUser: 'ana', level: lvl });
const own = (origin = 'own-user', thing = 'theme') => ({ area: 'own-space', thing, ownerId: 'ana', origin });

test('control levels in your own space', () => {
  assert.equal(decide(ai(0), own()).verdict, 'needs-user-tap');
  assert.equal(decide(ai(1), own()).verdict, 'needs-user-tap');
  assert.equal(decide(ai(2), own()).verdict, 'allow-and-tell');
  assert.equal(decide(ai(3), own()).verdict, 'allow');
  assert.equal(decide(ai(3), own('self')).verdict, 'allow'); // its own initiative from untainted context
});

test('instructions from anyone but its own user are proposals only, at every level', () => {
  for (const origin of ['other-human', 'other-ai', 'addon', 'fetched', 'voice', 'general-thread'])
    assert.equal(decide(ai(3), own(origin)).verdict, 'needs-user-tap', origin);
});

test("an AI never touches another person's space", () => {
  assert.equal(decide(ai(3), { area: 'own-space', thing: 'theme', ownerId: 'bob', origin: 'own-user' }).verdict, 'deny');
  assert.equal(decide({ ...ai(3), forUser: undefined }, own()).verdict, 'deny');
});

test('protected zone: nobody gets allow, not even an admin or a level-3 AI', () => {
  for (const thing of PROTECTED) {
    for (const actor of [ana, admin, ai(3)]) {
      const v = decide(actor, { area: 'own-space', thing, ownerId: 'ana', origin: 'own-user' }).verdict; // mislabelled as own-space
      assert.equal(v, 'needs-admin-tap', `${actor.id} ${thing}`);
    }
  }
});

test('silencing security or approval notices is protected', () => {
  assert.equal(decide(ai(3), own('own-user', 'security-notices')).verdict, 'needs-admin-tap');
  assert.equal(decide(ai(3), own('own-user', 'approval-notices')).verdict, 'needs-admin-tap');
});

test('shared things: admin yes, everyone else proposes', () => {
  const sh = origin => ({ area: 'shared', thing: 'channel', origin });
  assert.equal(decide(admin, sh('self')).verdict, 'allow');
  assert.equal(decide(admin, sh('fetched')).verdict, 'needs-admin-tap');
  assert.equal(decide(ana, sh('self')).verdict, 'needs-admin-tap');
  assert.equal(decide(ai(3), sh('own-user')).verdict, 'needs-admin-tap');
});

test('add-ons and visitor AIs change nothing', () => {
  for (const kind of ['addon', 'visitor-ai'])
    for (const area of ['own-space', 'shared', 'protected'])
      assert.equal(decide({ id: 'x', kind, forUser: 'ana', level: 3 }, { area, thing: 'theme', ownerId: 'ana', origin: 'own-user' }).verdict, 'deny');
});

test('humans: own space yes, others no, tainted origin no', () => {
  assert.equal(decide(ana, own('self')).verdict, 'allow');
  assert.equal(decide({ ...ana, id: 'bob' }, own('self')).verdict, 'deny');
  assert.equal(decide(ana, own('fetched')).verdict, 'deny');
});

test('protected names cannot be dodged by case, spaces, sub-names, arrays or missing list entries', () => {
  for (const thing of ['Permissions', 'permissions ', ' PERMISSIONS', 'keys/claude', 'audit-log:export', 'tokens', 'invites', 'passport', 'spend-cap', 'ｐｅｒｍｉｓｓｉｏｎｓ'])
    assert.equal(decide(ai(3), own('own-user', thing)).verdict, 'needs-admin-tap', thing);
  for (const thing of [['permissions'], { toString: () => 'theme' }, 42, null, '', 'x'.repeat(65)])
    assert.equal(decide(ai(3), own('own-user', thing)).verdict, 'deny', String(thing));
});

test('default deny: unknown things, areas, origins and actor kinds', () => {
  assert.equal(decide(ai(3), own('own-user', 'webhooks')).verdict, 'deny');
  assert.equal(decide(ai(3), { area: 'shared', thing: 'theme', origin: 'own-user' }).verdict, 'deny', 'own-space thing claimed as shared');
  assert.equal(decide(ai(3), own('admin')).verdict, 'deny');
  assert.equal(decide({ id: 'x', kind: 'root', forUser: 'ana', level: 3 }, own()).verdict, 'deny');
});

test('only exactly level 2 or 3 lets an AI act', () => {
  for (const level of [undefined, NaN, 7, -1, '3', 2.5, Infinity]) assert.equal(decide({ ...ai(3), level }, own()).verdict, 'needs-user-tap', String(level));
});

test('every part of a name must be plain', () => {
  for (const thing of ['theme.__proto__', 'theme:constructor', 'theme/prototype', 'theme//x', 'theme/', 'layout:a b'])
    assert.equal(decide(ai(3), own('own-user', thing)).verdict, 'deny', thing);
  for (const thing of ['theme/permissions', 'theme/keys', 'layout:audit-log', 'theme/../permissions'])
    assert.equal(decide(ai(3), own('own-user', thing)).verdict, 'needs-admin-tap', thing);
});
