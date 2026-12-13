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

// ---- Kill switch and task-length AI tokens (security suite step 1: "cut and cell") ----
import { MAX_AI_TOKEN_TTL_MS } from '../dist/tokens.js';
const bo = { id: 'bo', kind: 'human', role: 'member' };
const aiReq = (ttlMs) => ({ subject: 'ai:ana-helper', subjectKind: 'ai', forUser: 'ana', scopes: ['read:own-space'], ttlMs });

test('AI and visitor-AI tokens live minutes, add-ons up to 30 days', () => {
  const t = new TokenStore(); const now = 1_000_000;
  assert.equal(MAX_AI_TOKEN_TTL_MS, 15 * 60 * 1000);
  const s = t.issue(ana, aiReq(), now);
  assert.ok(t.verify(s, 'read:own-space', undefined, now + MAX_AI_TOKEN_TTL_MS - 1));
  assert.equal(t.verify(s, 'read:own-space', undefined, now + MAX_AI_TOKEN_TTL_MS), null, 'dead at 15 minutes by default');
  assert.throws(() => t.issue(ana, aiReq(MAX_AI_TOKEN_TTL_MS + 1), now), /ttl/);
  assert.throws(() => t.issue(ana, aiReq(MAX_TOKEN_TTL_MS), now), /ttl/, 'a 30-day AI token is refused');
  assert.throws(() => t.issue(ana, { subject: 'v:ana', subjectKind: 'visitor-ai', forUser: 'ana', scopes: ['read:general'], ttlMs: 3600_000 }, now));
  assert.ok(t.issue(admin, { subject: 'addon:ui', subjectKind: 'addon', scopes: ['read:channel'], channels: ['dev'], ttlMs: MAX_TOKEN_TTL_MS }, now));
});

test('kill switch cuts every token of one AI at once and blocks new ones until an admin lifts it', () => {
  const t = new TokenStore(); const now = 1_000_000;
  const a = t.issue(ana, aiReq(), now), b = t.issue(ana, aiReq(), now);
  const other = t.issue(ana, { ...aiReq(), subject: 'ai:ana-second' }, now);
  assert.equal(t.freeze(ana, 'ai:ana-helper', now), 2);
  assert.equal(t.verify(a, 'read:own-space', undefined, now), null);
  assert.equal(t.verify(b, 'read:own-space', undefined, now), null);
  assert.ok(t.verify(other, 'read:own-space', undefined, now), 'other AIs keep working (a cell, not a blackout)');
  assert.throws(() => t.issue(ana, aiReq(), now), /frozen/);
  assert.throws(() => t.unfreeze(ana, 'ai:ana-helper'), /admin/, 'the user can pull it but not lift it');
  assert.ok(t.unfreeze(admin, 'ai:ana-helper'));
  assert.equal(t.verify(a, 'read:own-space', undefined, now), null, 'old tokens stay dead after the lift');
  assert.ok(t.verify(t.issue(ana, aiReq(), now), 'read:own-space', undefined, now));
});

test('who may pull and lift the kill switch: every combination', () => {
  const pullers = { owner: ana, admin, stranger: bo, ai: { id: 'ai:x', kind: 'ai' }, addon: { id: 'addon:ui', kind: 'addon' }, adminAi: { id: 'ai:y', kind: 'ai', role: 'admin' }, missing: undefined };
  const expectPull = { owner: true, admin: true, stranger: false, ai: false, addon: false, adminAi: false, missing: false };
  const expectLift = { owner: false, admin: true, stranger: false, ai: false, addon: false, adminAi: false, missing: false };
  let n = 0;
  for (const [name, who] of Object.entries(pullers)) for (const subject of ['ai:ana-helper', 'addon:ui', 'nobody', '']) {
    const t = new TokenStore();
    t.issue(ana, aiReq(), 0); t.issue(admin, { subject: 'addon:ui', subjectKind: 'addon', scopes: ['read:channel'], channels: ['dev'] }, 0);
    const ownsIt = subject === 'ai:ana-helper';
    const may = subject !== '' && (name === 'admin' || (expectPull[name] && ownsIt));
    let pulled; try { t.freeze(who, subject, 0); pulled = true; } catch { pulled = false; }
    assert.equal(pulled, may, `pull ${name} ${subject}`);
    let lifted; try { t.unfreeze(who, subject); lifted = true; } catch { lifted = false; }
    assert.equal(lifted, expectLift[name], `lift ${name} ${subject}`);
    n++;
  }
  assert.equal(n, 28);
});
