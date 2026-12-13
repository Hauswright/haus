import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TokenStore, MAX_TOKEN_TTL_MS } from '../dist/tokens.js';

const admin = { id: 'root', kind: 'human', role: 'admin' };
const ana = { id: 'ana', kind: 'human', role: 'member' };

test('no token can carry a protected power, an unknown scope, or be issued by a machine', () => {
  const t = new TokenStore();
  assert.throws(() => t.issue(admin, { subject: 'addon:x', subjectKind: 'addon', scopes: ['permissions'] }));
  assert.throws(() => t.issue(admin, { subject: 'addon:x', subjectKind: 'addon', scopes: ['admin:*'] }));
  assert.throws(() => t.issue({ id: 'bot', kind: 'ai' }, { subject: 'addon:x', subjectKind: 'addon', scopes: ['read:channel'] }));
});

test('who issues what', () => {
  const t = new TokenStore();
  assert.throws(() => t.issue(ana, { subject: 'addon:ui', subjectKind: 'addon', scopes: ['read:channel'] }), /admin/);
  assert.throws(() => t.issue(ana, { subject: 'bob-ai', subjectKind: 'ai', forUser: 'bob', scopes: ['read:own-space'] }), /its own user/);
  assert.throws(() => t.issue(admin, { subject: 'ana-ai', subjectKind: 'ai', forUser: 'ana', scopes: ['write:own-space'] }), /its own user/, 'not even an admin mints a token for someone else’s AI');
  assert.throws(() => t.issue(ana, { subject: 'ana-ai', subjectKind: 'ai', forUser: 'ana', scopes: ['read:general'] }));
  assert.throws(() => t.issue(ana, { subject: 'v', subjectKind: 'visitor-ai', forUser: 'ana', scopes: ['read:own-space'] }), /general-thread/);
  assert.ok(t.issue(ana, { subject: 'ana-ai', subjectKind: 'ai', forUser: 'ana', scopes: ['read:own-space', 'write:own-space'] }));
  assert.ok(t.issue(ana, { subject: 'v', subjectKind: 'visitor-ai', forUser: 'ana', scopes: ['read:general', 'post:general'] }));
});

test('verify checks scope, channel, expiry and revocation', () => {
  const t = new TokenStore();
  const now = 1_000_000;
  assert.throws(() => t.issue(admin, { subject: 'addon:ui', subjectKind: 'addon', scopes: ['read:channel'], ttlMs: 10 * MAX_TOKEN_TTL_MS }));
  const s = t.issue(admin, { subject: 'addon:ui', subjectKind: 'addon', scopes: ['read:channel'], channels: ['dev'] }, now);
  assert.ok(t.verify(s, 'read:channel', 'dev', now + 1));
  assert.equal(t.verify(s, 'post:channel', 'dev', now + 1), null);
  assert.equal(t.verify(s, 'read:channel', 'secret', now + 1), null);
  assert.equal(t.verify(s, 'read:channel', 'dev', now + MAX_TOKEN_TTL_MS), null, 'expires at the maximum');
  assert.equal(t.verify(s, 'read:channel', undefined, now + 1), null, 'a route that forgets the channel gets nothing');
  assert.equal(t.verify('x'.repeat(43), 'read:channel', 'dev', now), null);
  t.revoke(s);
  assert.equal(t.verify(s, 'read:channel', 'dev', now + 1), null);
});

test('nonsense lifetimes and channel lists are refused', () => {
  const t = new TokenStore();
  for (const ttlMs of [NaN, 'abc', -5, 0, 1.5]) assert.throws(() => t.issue(admin, { subject: 'addon:ui', subjectKind: 'addon', scopes: ['read:channel'], channels: ['dev'], ttlMs }), String(ttlMs));
  assert.throws(() => t.issue(admin, { subject: 'addon:ui', subjectKind: 'addon', scopes: ['read:channel'], channels: 'devops' }));
  assert.throws(() => t.issue(admin, { subject: 'addon:ui', subjectKind: 'addon', scopes: 'read:channel' }));
});

test('an add-on acts for nobody and holds no own-space or general-thread scope', () => {
  const t = new TokenStore();
  assert.throws(() => t.issue(admin, { subject: 'addon:ui', subjectKind: 'addon', forUser: 'bob', scopes: ['read:channel'], channels: ['dev'] }), /no user/);
  for (const sc of ['write:own-space', 'read:own-space', 'post:general', 'read:general'])
    assert.throws(() => t.issue(admin, { subject: 'addon:ui', subjectKind: 'addon', scopes: [sc] }), new RegExp(sc));
});

test('an add-on name can never pass for a person', () => {
  const t = new TokenStore();
  for (const subject of ['bob', 'root', 'addon:', 'addon:Bob', 'ai:ana', undefined])
    assert.throws(() => t.issue(admin, { subject, subjectKind: 'addon', scopes: ['read:channel'], channels: ['dev'] }), /addon:<name>/);
});
