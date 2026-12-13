import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KeyBroker, redact } from '../dist/broker.js';
import { Invites, fingerprintWords } from '../dist/invites.js';

const KEY = 'sk-test-SECRET-123456';
const prices = { claude: { inPerMTokCents: 200, outPerMTokCents: 1000 }, gemini: { inPerMTokCents: 100, outPerMTokCents: 400 } };
const caps = { perMemberDayCents: 10, perRoomDayCents: 15, maxConcurrent: 2 };
const req = (maxTok = 1000) => ({ max_tokens: maxTok, messages: [{ role: 'user', content: 'hi' }] });
const meta = (member, room = 'r') => ({ member, room });

test('the key goes out only in the header, never back in a reply, an error, or the broker itself', async () => {
  let seen;
  const b = new KeyBroker(caps, prices, async (p, body, h) => { seen = h; return { status: 200, body: { echo: `oops ${KEY}`, m: new Map([['k', KEY]]) }, costCents: 1 }; });
  b.setKey('claude', KEY);
  const r = await b.call('claude', req(), meta('ana'));
  assert.equal(seen['x-api-key'], KEY);
  assert.ok(!JSON.stringify(r).includes(KEY) && !JSON.stringify(b).includes(KEY));
  assert.equal(b.getKey, undefined);
  const bad = new KeyBroker(caps, prices, async () => { throw new Error(`401 for key ${KEY}`); });
  bad.setKey('gemini', KEY);
  await assert.rejects(bad.call('gemini', req(), meta('ana')), e => !e.message.includes(KEY));
  const err = new Error(KEY); err.toJSON = () => ({ leaked: KEY });
  assert.ok(!JSON.stringify(redact({ e: err }, KEY)).includes(KEY));
});

test('caps use the broker’s own worst case, not the caller’s word', async () => {
  const b = new KeyBroker(caps, prices, async () => ({ status: 200, body: {} }));
  b.setKey('claude', KEY);
  assert.equal(b.worstCaseCents('claude', req(1000)), 2); // 1000 out at $10/M is 1 cent, plus input, rounded up
  await assert.rejects(b.call('claude', req(20_000), meta('ana')), /member daily cap/); // 20 cents worst case > 10 cap
  for (const t of [0, -1, NaN, '5', 1e9]) await assert.rejects(b.call('claude', { max_tokens: t }, meta('x')), /integer/);
});

test('a missing or nonsense cost from the provider is charged at the reserve, never as NaN', async () => {
  for (const cost of [undefined, NaN, 'free', -50, Infinity]) {
    const b = new KeyBroker({ perMemberDayCents: 5, perRoomDayCents: 99, maxConcurrent: 5 }, prices, async () => ({ status: 200, body: {}, costCents: cost }));
    b.setKey('claude', KEY);
    let ok = 0;
    for (let i = 0; i < 20; i++) { try { await b.call('claude', req(1000), meta('ana')); ok++; } catch {} }
    assert.ok(ok <= 2, `cost ${cost}: ${ok} calls passed a 5-cent cap at 2 cents reserved each`);
    assert.ok(Number.isFinite(b.spentToday('m', 'ana')));
  }
});

test('parallel calls cannot all slip under the cap, and a big real cost is charged in full', async () => {
  const b = new KeyBroker({ perMemberDayCents: 5, perRoomDayCents: 99, maxConcurrent: 10 }, prices, async () => ({ status: 200, body: {}, costCents: 1 }));
  b.setKey('claude', KEY);
  const rs = await Promise.allSettled(Array.from({ length: 10 }, () => b.call('claude', req(1000), meta('ana'))));
  assert.equal(rs.filter(r => r.status === 'fulfilled').length, 2); // 2 cents reserved each against 5
  const big = new KeyBroker({ perMemberDayCents: 100, perRoomDayCents: 999, maxConcurrent: 10 }, prices, async () => ({ status: 200, body: {}, costCents: 60 }));
  big.setKey('claude', KEY);
  await big.call('claude', req(1000), meta('ana'));
  assert.equal(big.spentToday('m', 'ana'), 60);
});

test('concurrency cap holds while calls are in flight, and frees up after', async () => {
  const pending = [];
  const b = new KeyBroker({ perMemberDayCents: 99, perRoomDayCents: 99, maxConcurrent: 2 }, prices, () => new Promise(r => pending.push(r)));
  b.setKey('claude', KEY);
  const p1 = b.call('claude', req(), meta('a')); const p2 = b.call('claude', req(), meta('b'));
  await assert.rejects(b.call('claude', req(), meta('c')), /at once/);
  pending.forEach(r => r({ status: 200, body: {}, costCents: 1 }));
  await Promise.all([p1, p2]);
  const p3 = b.call('claude', req(), meta('c')); pending.at(-1)({ status: 200, body: {} });
  await p3;
});

test('invites: fragment secret, used up only at device-key registration, expiry, approval for admins', () => {
  const inv = new Invites();
  assert.throws(() => inv.create({ createdBy: 'ana', creatorRole: 'member', hostAddress: 'h', hostKeyFingerprint: 'ab' }));
  const now = 1000;
  const { link, secret } = inv.create({ createdBy: 'root', creatorRole: 'admin', hostAddress: 'room.example:7443', hostKeyFingerprint: 'abcdef' }, now);
  assert.ok(link.split('#')[1] === secret && !link.split('#')[0].includes(secret));
  assert.ok(inv.peek(secret, now).valid); assert.ok(inv.peek(secret, now).valid);
  assert.equal(inv.redeem(secret, false, now).ok, false);
  assert.equal(inv.redeem(secret, true, now).ok, true);
  assert.equal(inv.redeem(secret, true, now).ok, false, 'single use');
  const a = inv.create({ createdBy: 'root', creatorRole: 'admin', hostAddress: 'h', hostKeyFingerprint: 'ab', role: 'admin', needsApproval: false, ttlMs: 10 }, now);
  assert.equal(inv.redeem(a.secret, true, now).pendingApproval, true, 'admin invites always need approval');
  const b = inv.create({ createdBy: 'root', creatorRole: 'admin', hostAddress: 'h', hostKeyFingerprint: 'ab', ttlMs: 10 }, now);
  assert.equal(inv.redeem(b.secret, true, now + 11).ok, false, 'expired');
});

test('invites reject nonsense uses, lifetimes and roles', () => {
  const inv = new Invites();
  const base = { createdBy: 'root', creatorRole: 'admin', hostAddress: 'h', hostKeyFingerprint: 'ab' };
  for (const bad of [{ uses: NaN }, { uses: 'many' }, { uses: 0 }, { uses: 51 }, { ttlMs: NaN }, { ttlMs: 'x' }, { ttlMs: 1e15 }, { role: 'owner' }])
    assert.throws(() => inv.create({ ...base, ...bad }), JSON.stringify(bad));
});

test('fingerprint words carry 64 bits and need a real fingerprint', () => {
  const w = fingerprintWords('00ff10a5c3e7deadbeef');
  assert.equal(w.split('-').length, 8);
  assert.notEqual(w, fingerprintWords('00ff10a5c3e7deadbeee'.replace(/e$/, 'f').replace(/^00/, '01')));
  assert.throws(() => fingerprintWords('0f3a'));
});
