import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KeyBroker } from '../dist/broker.js';
import { Invites, fingerprintWords } from '../dist/invites.js';

const KEY = 'sk-test-SECRET-123456';
const caps = { perMemberDayCents: 10, perRoomDayCents: 15, maxConcurrent: 2 };

test('the key goes out only in the header, never back in a reply or an error', async () => {
  let seen;
  const b = new KeyBroker(caps, async (p, body, h) => { seen = h; return { status: 200, body: { echo: `oops ${KEY}` }, costCents: 1 }; });
  b.setKey('claude', KEY);
  const r = await b.call('claude', { q: 1 }, { member: 'ana', room: 'r', estimateCents: 1 });
  assert.equal(seen['x-api-key'], KEY);
  assert.ok(!JSON.stringify(r).includes(KEY));
  assert.equal(b.getKey, undefined); assert.ok(!JSON.stringify(b).includes(KEY));
  const bad = new KeyBroker(caps, async () => { throw new Error(`401 for key ${KEY}`); });
  bad.setKey('gemini', KEY);
  await assert.rejects(bad.call('gemini', {}, { member: 'ana', room: 'r', estimateCents: 0 }), e => !e.message.includes(KEY));
});

test('caps: per member, per room, concurrency, and bad estimates', async () => {
  const b = new KeyBroker(caps, async () => ({ status: 200, body: {}, costCents: 4 }));
  b.setKey('claude', KEY);
  const m = (member, est = 4) => ({ member, room: 'r', estimateCents: est });
  await b.call('claude', {}, m('ana')); await b.call('claude', {}, m('ana'));
  await assert.rejects(b.call('claude', {}, m('ana')), /member daily cap/);
  await b.call('claude', {}, m('bob'));
  await assert.rejects(b.call('claude', {}, m('cy')), /room daily cap/);
  for (const est of [-1, NaN, Infinity]) await assert.rejects(b.call('claude', {}, { member: 'z', room: 'q', estimateCents: est }), /estimate/);
  let release; const slow = new KeyBroker({ ...caps, perRoomDayCents: 99, perMemberDayCents: 99 }, () => new Promise(r => { release = r; }));
  slow.setKey('claude', KEY);
  const p1 = slow.call('claude', {}, m('a', 1)); const p2 = slow.call('claude', {}, m('b', 1));
  await assert.rejects(slow.call('claude', {}, m('c', 1)), /at once/);
  release({ status: 200, body: {}, costCents: 1 }); // resolves the last pending call only
  await Promise.race([p1, p2]);
});

test('parallel calls cannot all slip under the cap', async () => {
  const b = new KeyBroker({ perMemberDayCents: 5, perRoomDayCents: 99, maxConcurrent: 10 }, async () => ({ status: 200, body: {}, costCents: 3 }));
  b.setKey('claude', KEY);
  const rs = await Promise.allSettled([1, 2, 3].map(() => b.call('claude', {}, { member: 'ana', room: 'r', estimateCents: 3 })));
  assert.equal(rs.filter(r => r.status === 'fulfilled').length, 1);
});

test('invites: fragment secret, used up only at device-key registration, expiry, approval for admins', () => {
  const inv = new Invites();
  assert.throws(() => inv.create({ createdBy: 'ana', creatorRole: 'member', hostAddress: 'h', hostKeyFingerprint: 'ab' }));
  const now = 1000;
  const { link, secret } = inv.create({ createdBy: 'root', creatorRole: 'admin', hostAddress: 'room.example:7443', hostKeyFingerprint: 'abcdef' }, now);
  assert.ok(link.split('#')[1] === secret && !link.split('#')[0].includes(secret));
  assert.ok(inv.peek(secret, now).valid); assert.ok(inv.peek(secret, now).valid); // previews use nothing
  assert.equal(inv.redeem(secret, false, now).ok, false);
  assert.equal(inv.redeem(secret, true, now).ok, true);
  assert.equal(inv.redeem(secret, true, now).ok, false, 'single use');
  const a = inv.create({ createdBy: 'root', creatorRole: 'admin', hostAddress: 'h', hostKeyFingerprint: 'ab', role: 'admin', ttlMs: 10 }, now);
  assert.equal(inv.redeem(a.secret, true, now).pendingApproval, true);
  const b = inv.create({ createdBy: 'root', creatorRole: 'admin', hostAddress: 'h', hostKeyFingerprint: 'ab', ttlMs: 10 }, now);
  assert.equal(inv.redeem(b.secret, true, now + 11).ok, false, 'expired');
  assert.equal(fingerprintWords('0f3a'), 'amber-prism-delta-kestrel');
});
