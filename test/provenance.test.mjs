// Named security & tamper regression tests for Haus Public Provenance (v0.2.17, co-designed with Celadon).
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseStrictJson,
  parseEd25519PublicKeyHex,
  signAttestation,
  verifyCrewRegistryJson,
  verifyAttestationsJson,
} from '../dist/provenance.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RAW_CREW = readFileSync(join(ROOT, 'docs', 'CREW_KEYS.json'), 'utf8');

test('provenance: docs/CREW_KEYS.json verifies cleanly and --pin detects external trust root mismatch', () => {
  const ok = verifyCrewRegistryJson(RAW_CREW);
  assert.equal(ok.ok, true, ok.errors.join('; '));
  assert.equal(ok.verifiedMembers, 4);
  assert.equal(ok.registry.members.every(m => m.status === 'minted' && m.mask?.frozen), true);
  assert.match(ok.registrySha256, /^[0-9a-f]{64}$/);

  const pinOk = verifyCrewRegistryJson(RAW_CREW, ok.registrySha256);
  assert.equal(pinOk.ok, true);

  const pinBad = verifyCrewRegistryJson(RAW_CREW, '0'.repeat(64));
  assert.equal(pinBad.ok, false);
  assert.match(pinBad.errors[0], /SHA-256 pin mismatch/);
});

test('provenance attack: tampered mask recipe, spoofed callsign, duplicate JSON keys, unknown fields, trailing bytes, and private keys all fail closed', () => {
  // 1. Silent mask edit (swapping archetype without recomputing recipeHash)
  const tamperedMask = RAW_CREW.replace('"astrolabe"', '"sundial"');
  const r1 = verifyCrewRegistryJson(tamperedMask);
  assert.equal(r1.ok, false);
  assert.ok(r1.errors.some(e => /recipeHash verification FAILED/i.test(e)));

  // 2. Spoofed stored callsign string
  const tamperedCallsign = RAW_CREW.replace('"Calm Lens-4E"', '"Fake Hero-FF"');
  const r2 = verifyCrewRegistryJson(tamperedCallsign);
  assert.equal(r2.ok, false);
  assert.ok(r2.errors.some(e => /callsign mismatch/i.test(e)));

  // 3. Duplicate JSON keys
  const dup = parseStrictJson('{"a":1,"a":2}');
  assert.equal(dup.ok, false);
  assert.match(dup.error, /duplicate JSON key/);

  // 4. Trailing data after JSON
  const trail = parseStrictJson('{"a":1} trailing');
  assert.equal(trail.ok, false);
  assert.match(trail.error, /trailing data/);

  // 5. Embedded private key material refused immediately
  const priv = parseStrictJson('{"note":"-----BEGIN PRIVATE KEY-----abc"}');
  assert.equal(priv.ok, false);
  assert.match(priv.error, /private key/i);

  // 6. Unknown field in registry rejected
  const extraField = RAW_CREW.replace('"v": 1,', '"v": 1, "evil": true,');
  const r6 = verifyCrewRegistryJson(extraField);
  assert.equal(r6.ok, false);
  assert.ok(r6.errors.some(e => /unknown field "evil"/i.test(e)));
});

test('provenance attack: Ed25519 pinning, small-order key rejection, signature tampering, and monotonic seq anti-rollback', () => {
  // Small-order Ed25519 keys must be rejected
  assert.equal(parseEd25519PublicKeyHex('00'.repeat(32)).ok, false);
  assert.equal(parseEd25519PublicKeyHex('01' + '00'.repeat(31)).ok, false);

  // Generate a real Ed25519 keypair in memory for test signing
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const spkiDer = publicKey.export({ format: 'der', type: 'spki' });
  const rawPubHex = spkiDer.subarray(spkiDer.length - 32).toString('hex');

  const regObj = JSON.parse(RAW_CREW);
  regObj.members[0].ed25519PublicKeyHex = rawPubHex;
  const verifiedReg = verifyCrewRegistryJson(JSON.stringify(regObj));
  assert.equal(verifiedReg.ok, true, verifiedReg.errors.join('; '));

  const basePayload = {
    v: 1,
    alg: 'Ed25519',
    releaseTag: 'v0.2.17',
    commit: '98ae9cb',
    seq: 1,
    actor: 'Vesper',
    aiKeyId: regObj.members[0].aiKeyId,
    recipeHash: regObj.members[0].mask.recipeHash,
    role: 'author',
    summary: 'Initial public launch v0.2.17',
    date: '2026-12-14',
  };
  const att1 = signAttestation(basePayload, privateKey);
  const att2 = signAttestation({ ...basePayload, seq: 2, summary: 'Follow-up check' }, privateKey);

  // Valid monotonic chain verifies cleanly
  const okChain = verifyAttestationsJson([JSON.stringify(att1), JSON.stringify(att2)], verifiedReg.registry);
  assert.equal(okChain.ok, true, okChain.errors.join('; '));
  assert.equal(okChain.verifiedAttestations, 2);

  // Tampered summary fails signature check
  const badSummary = { ...att1, summary: 'Tampered release claim' };
  assert.equal(verifyAttestationsJson([JSON.stringify(badSummary)], verifiedReg.registry).ok, false);

  // Non-Ed25519 alg refused
  const badAlg = { ...att1, alg: 'RS256' };
  const rAlg = verifyAttestationsJson([JSON.stringify(badAlg)], verifiedReg.registry);
  assert.equal(rAlg.ok, false);
  assert.ok(rAlg.errors.some(e => /unsupported alg/i.test(e)));

  // Replay / rollback (seq 2 followed by seq 1 or seq 2 again) refused
  const rollback = verifyAttestationsJson([JSON.stringify(att2), JSON.stringify(att1)], verifiedReg.registry);
  assert.equal(rollback.ok, false);
  assert.ok(rollback.errors.some(e => /non-monotonic seq/i.test(e)));
});

test('provenance keyHistory: ephemeral cloud sessions rotate Ed25519 keys cleanly and revoked/expired keys fail closed', () => {
  const kp1 = generateKeyPairSync('ed25519');
  const kp2 = generateKeyPairSync('ed25519');
  const hexOf = (pk) => {
    const der = pk.export({ format: 'der', type: 'spki' });
    return der.subarray(der.length - 32).toString('hex');
  };

  const regObj = JSON.parse(RAW_CREW);
  const lathe = regObj.members.find(m => m.nickname === 'Lathe');
  assert.ok(lathe && lathe.status === 'minted', 'Claude (Lathe) must be minted in CREW_KEYS.json');
  lathe.keyHistory = [
    { ed25519PublicKeyHex: hexOf(kp1.publicKey), validFrom: '2026-12-01', validUntil: '2026-12-31', revokedAt: '2026-12-15', note: 'session 1' },
    { ed25519PublicKeyHex: hexOf(kp2.publicKey), validFrom: '2026-12-15', validUntil: '2027-01-14', note: 'session 2' },
  ];
  const verifiedReg = verifyCrewRegistryJson(JSON.stringify(regObj));
  assert.equal(verifiedReg.ok, true, verifiedReg.errors.join('; '));

  const base = {
    v: 1,
    alg: 'Ed25519',
    releaseTag: 'v0.2.17',
    commit: '7de61be',
    actor: 'Claude (Lathe)',
    aiKeyId: lathe.aiKeyId,
    recipeHash: lathe.mask.recipeHash,
    role: 'reviewer',
  };
  const s1Ok = signAttestation({ ...base, seq: 1, summary: 'Session 1 audit', date: '2026-12-14' }, kp1.privateKey);
  const s2Ok = signAttestation({ ...base, seq: 2, summary: 'Session 2 audit', date: '2026-12-16' }, kp2.privateKey);
  const chain = verifyAttestationsJson([JSON.stringify(s1Ok), JSON.stringify(s2Ok)], verifiedReg.registry);
  assert.equal(chain.ok, true, chain.errors.join('; '));
  assert.equal(chain.verifiedAttestations, 2);

  // Session 1 key used on/after revokedAt (2026-12-15) must fail closed
  const s1Revoked = signAttestation({ ...base, seq: 3, summary: 'After revocation', date: '2026-12-15' }, kp1.privateKey);
  const revRes = verifyAttestationsJson([JSON.stringify(s1Revoked)], verifiedReg.registry);
  assert.equal(revRes.ok, false);

  // Session 2 key used after validUntil (2027-01-14) must fail closed
  const s2Expired = signAttestation({ ...base, seq: 4, summary: 'After expiry', date: '2027-01-20' }, kp2.privateKey);
  const expRes = verifyAttestationsJson([JSON.stringify(s2Expired)], verifiedReg.registry);
  assert.equal(expRes.ok, false);
  assert.ok(expRes.errors.some(e => /no active unrevoked Ed25519 key/i.test(e)));
});
