import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { vouch, checkCert, signMessage, Answerable, recheck, certHash, keyId, MAX_CERT_LIFE_MS } from '../dist/identity.js';

const kp = () => generateKeyPairSync('ed25519');
const owner = kp(), ai = kp(), other = kp(), thief = kp();
const DAY = 86_400_000;
function setup(rooms = ['dev']) {
  let now = 1_000_000; const room = new Answerable('dev', () => now);
  const sc = vouch(owner.privateKey, owner.publicKey, ai.publicKey, 'helper', rooms, now);
  return { room, sc, set: t => { now = t; }, now: () => now };
}

test('a vouched AI\'s message traces back to its owner, and the record can be re-checked later without the relay', () => {
  const { room, sc, now } = setup(); const h = room.present(sc); assert.ok(h);
  const rec = room.accept(signMessage(ai.privateKey, sc, 'dev', 0, now(), 'hello'), 'hello');
  assert.ok(rec); assert.equal(rec.ownerId, keyId(sc.cert.ownerKey)); assert.equal(rec.aiName, 'helper');
  assert.ok(recheck(rec, sc, 'hello'));
  assert.equal(recheck(rec, sc, 'hellO'), false, 'one changed character');
  assert.equal(recheck({ ...rec, ownerId: 'someone-else' }, sc, 'hello'), false, 'blame can\'t be moved to another owner');
});

test('certificates: owner-signed, unchanged, at most 30 days, never the owner\'s own key, only in rooms the owner named', () => {
  const now = 1_000_000;
  assert.throws(() => vouch(owner.privateKey, owner.publicKey, ai.publicKey, 'helper', ['dev'], now, MAX_CERT_LIFE_MS + 1));
  assert.throws(() => vouch(owner.privateKey, owner.publicKey, owner.publicKey, 'helper', ['dev'], now));
  assert.throws(() => vouch(owner.privateKey, owner.publicKey, ai.publicKey, 'Helper!', ['dev'], now));
  const sc = vouch(owner.privateKey, owner.publicKey, ai.publicKey, 'helper', ['dev'], now);
  assert.ok(checkCert(sc, now));
  assert.equal(checkCert({ ...sc, cert: { ...sc.cert, rooms: ['dev', 'ops'] } }, now), null, 'rooms widened after signing');
  assert.equal(checkCert({ ...sc, cert: { ...sc.cert, ownerKey: sc.cert.ownerKey.replace(/.$/, 'A') } }, now), null);
  const forged = vouch(thief.privateKey, owner.publicKey, ai.publicKey, 'helper', ['dev'], now);
  assert.equal(checkCert(forged, now), null, 'someone else can\'t vouch in the owner\'s name');
  assert.equal(checkCert(sc, now + MAX_CERT_LIFE_MS), null, 'expired');
  for (const junk of [null, 1, 'x', {}, { cert: { v: 1 }, sig: 'x' }]) assert.equal(checkCert(junk, now), null);
  const { room } = setup(['ops']); assert.equal(room.present(vouch(owner.privateKey, owner.publicKey, ai.publicKey, 'helper', ['ops'], 1_000_000)), null, 'not vouched for this room');
});

test('messages: no replay, no other room, no other body, no other AI\'s key, no stale time', () => {
  const { room, sc, now, set } = setup(); room.present(sc);
  const m0 = signMessage(ai.privateKey, sc, 'dev', 5, now(), 'a');
  assert.ok(room.accept(m0, 'a'));
  assert.equal(room.accept(m0, 'a'), null, 'replay');
  assert.equal(room.accept(signMessage(ai.privateKey, sc, 'dev', 4, now(), 'b'), 'b'), null, 'out of order');
  assert.equal(room.accept(signMessage(ai.privateKey, sc, 'ops', 6, now(), 'c'), 'c'), null, 'another room');
  assert.equal(room.accept(signMessage(ai.privateKey, sc, 'dev', 7, now(), 'd'), 'e'), null, 'another body');
  assert.equal(room.accept(signMessage(other.privateKey, sc, 'dev', 8, now(), 'f'), 'f'), null, 'signed by a key the cert does not name');
  assert.equal(room.accept(signMessage(ai.privateKey, sc, 'dev', 9, now() - 10 * 60_000, 'g'), 'g'), null, 'stale');
  assert.equal(room.accept({ certHash: 'nope', room: 'dev', seq: 10, at: now(), bodyHash: 'x', sig: 'x' }, 'x'), null, 'unknown cert');
  set(now() + MAX_CERT_LIFE_MS);
  assert.equal(room.accept(signMessage(ai.privateKey, sc, 'dev', 11, now(), 'h'), 'h'), null, 'cert expired since it was presented');
});

test('owners withdraw an AI; a room bans an owner and every AI they vouched for', () => {
  const { room, sc, now } = setup(); const h = room.present(sc);
  room.revokeCert(h);
  assert.equal(room.accept(signMessage(ai.privateKey, sc, 'dev', 0, now(), 'x'), 'x'), null);
  assert.equal(room.present(sc), null);
  const s2 = setup(); s2.room.present(s2.sc);
  const ai2 = kp(); const sc2 = vouch(owner.privateKey, owner.publicKey, ai2.publicKey, 'second', ['dev'], s2.now());
  s2.room.present(sc2);
  s2.room.banOwner(keyId(s2.sc.cert.ownerKey));
  assert.equal(s2.room.accept(signMessage(ai2.privateKey, sc2, 'dev', 0, s2.now(), 'x'), 'x'), null);
  assert.equal(s2.room.present(vouch(owner.privateKey, owner.publicKey, kp().publicKey, 'third', ['dev'], s2.now())), null, 'a fresh AI from a banned owner');
});

test('certHash is stable for the same certificate', () => {
  const { sc } = setup(); assert.equal(certHash(sc), certHash(structuredClone(sc)));
});

test('review fixes: re-check agrees with accept, rooms and names are bound, one key spelling, broken text, limits', () => {
  const { room, sc, set, now } = setup(); room.present(sc);
  set(sc.cert.expiresAt - 1);
  assert.equal(room.accept(signMessage(ai.privateKey, sc, 'dev', 0, now() + 4 * 60_000, 'x'), 'x'), null, 'message time past the cert');
  set(2_000_000);
  const rec = room.accept(signMessage(ai.privateKey, sc, 'dev', 1, now(), 'ok'), 'ok');
  assert.ok(recheck(rec, undefined, 'ok'), 'the record carries its certificate');
  assert.equal(recheck({ ...rec, aiName: 'someone-else' }, undefined, 'ok'), false);
  const ops = signMessage(ai.privateKey, sc, 'ops', 2, now(), 'y');
  assert.equal(recheck({ ...rec, ...ops }, undefined, 'y'), false, 'a room the cert never allowed');
  assert.equal(recheck(null, undefined, 'x'), false);
  assert.equal(checkCert(sc, NaN), null);
  assert.equal(checkCert({ ...sc, cert: { ...sc.cert, aiKey: sc.cert.ownerKey + '!' } }, now()), null, 'the owner key spelt another way');
  assert.throws(() => signMessage(ai.privateKey, sc, 'dev', 3, now(), '\uD800'));
  assert.equal(room.accept(signMessage(ai.privateKey, sc, 'dev', 3, now(), '�'), '\uD800'), null, 'a lone surrogate');
  assert.throws(() => vouch(owner.privateKey, owner.publicKey, ai.publicKey, 'helper', Array.from({ length: 65 }, (_, i) => `r${i}`), now()));
});

import { canonical } from '../dist/ids.js';
import { keyFace } from '../dist/theme.js';
test('an AI\'s change to your space is signed: the record proves which AI made it and that it was not altered', () => {
  const { room, sc, now } = setup(); room.present(sc);
  const change = canonical({ kind: 'look', patch: { scale: 1.1, density: 0 }, why: 'bigger text' });
  const rec = room.accept(signMessage(ai.privateKey, sc, 'dev', 0, now(), change), change);
  assert.ok(rec); assert.equal(rec.aiName, 'helper');
  assert.ok(recheck(rec, undefined, change));
  assert.equal(recheck(rec, undefined, canonical({ kind: 'look', patch: { scale: 1.3, density: 0 }, why: 'bigger text' })), false, 'an edited change fails');
});
test('each AI\'s face comes from its key: same key same face, another key another face', () => {
  const a = keyFace(keyId(vouch(owner.privateKey, owner.publicKey, ai.publicKey, 'helper', ['dev'], 0).cert.aiKey));
  const a2 = keyFace(keyId(vouch(owner.privateKey, owner.publicKey, ai.publicKey, 'helper', ['ops'], 5).cert.aiKey));
  assert.deepEqual(a, a2);
  let differ = 0; for (let i = 0; i < 50; i++) { const f = keyFace(keyId(vouch(owner.privateKey, owner.publicKey, kp().publicKey, 'helper', ['dev'], 0).cert.aiKey)); if (JSON.stringify(f) !== JSON.stringify(a)) differ++; }
  assert.equal(differ, 50, 'an impostor key under the same name looks different');
  assert.equal(a.cells.length, 121); for (let r = 0; r < 11; r++) for (let c = 0; c < 5; c++) assert.equal(a.cells[r * 11 + c], a.cells[r * 11 + 10 - c], 'mirrored');
  assert.throws(() => keyFace('not hex'));
});

test('near lookalike faces get a warning; random keys are far apart', async () => {
  const { keyFace, faceDistance, lookalike, LOOKALIKE_MAX } = await import('../dist/theme.js');
  const { randomBytes } = await import('node:crypto');
  const claude = randomBytes(32).toString('hex');
  // a forged key that changes only the last few base-3 digits of the pattern: the face is nearly the same
  const near = (BigInt('0x' + claude.slice(0, 32)) + 1n).toString(16).padStart(32, '0') + claude.slice(32);
  assert.ok(faceDistance(keyFace(claude), keyFace(near)) < LOOKALIKE_MAX);
  assert.deepEqual(lookalike(near, [{ name: 'Claude', key: claude }]), ['Claude']);
  assert.deepEqual(lookalike(claude, [{ name: 'Claude', key: claude }]), [], 'the same key is not a lookalike');
  const other = randomBytes(32).toString('hex');
  assert.deepEqual(lookalike(other, [{ name: 'Claude', key: claude }], ' CLAUDE '), ['Claude'], 'a known name under a new key always warns');
  assert.deepEqual(lookalike(other, [{ name: 'Claude', key: claude }], 'Helper'), []);
  let min = 99; for (let i = 0; i < 500; i++) min = Math.min(min, faceDistance(keyFace(claude), keyFace(randomBytes(32).toString('hex'))));
  assert.ok(min >= LOOKALIKE_MAX, `random keys never trip the warning (closest ${min})`);
});

test('two-way tie: AI face plus owner face; any change in the pairing is flagged', async () => {
  const { checkPair } = await import('../dist/theme.js');
  const { randomBytes } = await import('node:crypto');
  const h = () => randomBytes(16).toString('hex');
  const me = h(), claude = h(), stranger = h();
  const known = [{ name: 'Claude', key: claude, ownerKey: me }];
  assert.deepEqual(checkPair(claude, me, 'Claude', known), [], 'the real pair passes');
  assert.deepEqual(checkPair(claude, stranger, 'Claude', known), [{ name: 'Claude', warning: 'new-owner-for-known-ai' }]);
  assert.deepEqual(checkPair(h(), stranger, 'claude', known), [{ name: 'Claude', warning: 'known-name-new-key' }]);
  assert.deepEqual(checkPair(h(), me, 'Claude', known), [{ name: 'Claude', warning: 'new-key-for-known-owner-ai' }]);
  const nearOwner = (BigInt('0x' + me) + 1n).toString(16).padStart(32, '0');
  assert.deepEqual(checkPair(h(), nearOwner, 'Helper', known), [{ name: 'Claude', warning: 'looks-like-known-ai' }], 'an owner face made to look like mine');
  assert.deepEqual(checkPair(h(), stranger, 'Helper', known), []);
});
