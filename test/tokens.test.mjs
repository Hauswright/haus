import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TokenStore, MAX_TOKEN_TTL_MS } from '../dist/tokens.js';

const admin = { id: 'root', kind: 'human', role: 'admin' };
const ana = { id: 'ana', kind: 'human', role: 'member' };

test('no token can carry a protected power, an unknown scope, or be issued by a machine', () => {
  const t = new TokenStore();
  assert.throws(() => t.issue(admin, { subject: 'x', subjectKind: 'addon', scopes: ['permissions'] }));
  assert.throws(() => t.issue(admin, { subject: 'x', subjectKind: 'addon', scopes: ['admin:*'] }));
  assert.throws(() => t.issue({ id: 'bot', kind: 'ai' }, { subject: 'x', subjectKind: 'addon', scopes: ['read:channel'] }));
});

test('who issues what', () => {
  const t = new TokenStore();
  assert.throws(() => t.issue(ana, { subject: 'ui', subjectKind: 'addon', scopes: ['read:channel'] }), /admin/);
  assert.throws(() => t.issue(ana, { subject: 'bob-ai', subjectKind: 'ai', forUser: 'bob', scopes: ['read:own-space'] }), /own AI/);
  assert.throws(() => t.issue(ana, { subject: 'ana-ai', subjectKind: 'ai', forUser: 'ana', scopes: ['read:general'] }));
  assert.throws(() => t.issue(ana, { subject: 'v', subjectKind: 'visitor-ai', forUser: 'ana', scopes: ['read:own-space'] }), /general-thread/);
  assert.ok(t.issue(ana, { subject: 'ana-ai', subjectKind: 'ai', forUser: 'ana', scopes: ['read:own-space', 'write:own-space'] }));
  assert.ok(t.issue(ana, { subject: 'v', subjectKind: 'visitor-ai', forUser: 'ana', scopes: ['read:general', 'post:general'] }));
});

test('verify checks scope, channel, expiry and revocation', () => {
  const t = new TokenStore();
  const now = 1_000_000;
  const s = t.issue(admin, { subject: 'ui', subjectKind: 'addon', scopes: ['read:channel'], channels: ['dev'], ttlMs: 10 * MAX_TOKEN_TTL_MS }, now);
  assert.ok(t.verify(s, 'read:channel', 'dev', now + 1));
  assert.equal(t.verify(s, 'post:channel', 'dev', now + 1), null);
  assert.equal(t.verify(s, 'read:channel', 'secret', now + 1), null);
  assert.equal(t.verify(s, 'read:channel', 'dev', now + MAX_TOKEN_TTL_MS), null, 'ttl capped at the maximum');
  assert.equal(t.verify('x'.repeat(43), 'read:channel', 'dev', now), null);
  t.revoke(s);
  assert.equal(t.verify(s, 'read:channel', 'dev', now + 1), null);
});
