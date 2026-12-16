// Unit & attack regression tests for #52 E1 core (src/seal.ts):
// Covers HAUSENC1 envelope, AAD cross-purpose swap rejection, 1-byte tamper fail-closed,
// wrong/missing IMK fail-closed, clamped scrypt KDF params (item 4), IMK recovery key (item 2),
// v0.2.x plain-to-sealed migration with .v02-backup, and old-Haus .unreadable-* recovery (item 3).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import {
  SEAL_MAGIC,
  SealedStoreError,
  clampScryptParams,
  derivePurposeKey,
  deriveScryptKey,
  generateRecoveryKey,
  isSealedBuffer,
  isSealedFile,
  keyfileWrapper,
  openInstallKey,
  readSealedText,
  recoverUnreadableSealedFiles,
  sealBytes,
  unsealBytes,
  unwrapImkWithRecovery,
  wrapImkWithRecovery,
  writeSealedText,
} from '../dist/seal.js';

test('E1: HAUSENC1 round-trip, fresh nonce per write, distinct per-purpose keys, and AAD cross-purpose rejection', () => {
  const imk = randomBytes(32);
  const kRoom = derivePurposeKey(imk, 'room');
  const kKeys = derivePurposeKey(imk, 'ai-keys');
  const kPatina = derivePurposeKey(imk, 'patina-secret');
  assert.notEqual(kRoom.toString('hex'), kKeys.toString('hex'), 'different purposes must never share a derived key');
  assert.notEqual(kRoom.toString('hex'), kPatina.toString('hex'));

  const pt = Buffer.from('{"hello":"world"}', 'utf8');
  const b1 = sealBytes(pt, kRoom, 'room');
  const b2 = sealBytes(pt, kRoom, 'room');
  assert.ok(isSealedBuffer(b1));
  assert.ok(b1.subarray(0, 8).equals(SEAL_MAGIC));
  assert.notEqual(b1.toString('hex'), b2.toString('hex'), 'every write must use a fresh random 96-bit nonce');
  assert.ok(!b1.toString('utf8').includes('world'), 'ciphertext must not contain plaintext');

  assert.equal(unsealBytes(b1, kRoom, 'room').plaintext.toString('utf8'), '{"hello":"world"}');

  // Attack: drop a sealed ai-keys blob in place of room.json -> must fail purpose/AAD check
  const keysBlob = sealBytes(Buffer.from('{"keys":[]}'), kKeys, 'ai-keys');
  assert.throws(() => unsealBytes(keysBlob, kKeys, 'room'), (e) => e instanceof SealedStoreError && e.code === 'PURPOSE_MISMATCH');
  assert.throws(() => unsealBytes(keysBlob, kRoom, 'room'), (e) => e instanceof SealedStoreError);
});

test('E1: 1-byte flip in header, nonce, tag, or ciphertext fails closed and leaves file untouched on disk', () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-seal-tamper-'));
  try {
    const { imk } = openInstallKey(dir, keyfileWrapper);
    const file = join(dir, 'room.json');
    writeSealedText(file, '{"v":1,"messages":[{"text":"keep safe"}]}', imk, 'room');
    const original = readFileSync(file);
    assert.ok(isSealedFile(file));

    // Flip 1 byte in header JSON, nonce, auth tag, and ciphertext
    for (const pos of [14, original.length - 30, original.length - 20, original.length - 1]) {
      const tampered = Buffer.from(original);
      tampered[pos] ^= 0x01;
      writeFileSync(file, tampered);
      assert.throws(() => readSealedText(file, imk, 'room'), (e) => e instanceof SealedStoreError);
      assert.ok(readFileSync(file).equals(tampered), 'failed decrypt must leave file untouched on disk');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('E1: missing master.key with existing sealed file fails closed (never creates a new key over sealed data)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-seal-missing-'));
  try {
    const { imk } = openInstallKey(dir, keyfileWrapper);
    const file = join(dir, 'room.json');
    writeSealedText(file, '{"v":1,"messages":[]}', imk, 'room');
    // Delete master.key while sealed room.json exists
    rmSync(join(dir, 'master.key'));
    assert.throws(() => openInstallKey(dir, keyfileWrapper), (e) => e instanceof SealedStoreError && e.code === 'MISSING_KEY');
    assert.equal(existsSync(join(dir, 'master.key')), false, 'must not generate a fresh master.key over a sealed room');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('E1 item #2: 128-bit IMK recovery key wraps/unwraps IMK and rejects wrong recovery key', () => {
  const imk = randomBytes(32);
  const rk = generateRecoveryKey();
  assert.match(rk, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/, 'recovery key must be 128 bits in 8x4 hex groups');
  const wrapped = wrapImkWithRecovery(imk, rk);
  assert.ok(isSealedBuffer(wrapped));
  assert.ok(unwrapImkWithRecovery(wrapped, rk).equals(imk));

  const wrong = generateRecoveryKey();
  assert.throws(() => unwrapImkWithRecovery(wrapped, wrong), (e) => e instanceof SealedStoreError && e.code === 'AUTH_FAILED');
});

test('E1 item #4: clampScryptParams enforces fixed N allowlist, r=8, p=1, and ignores untrusted maxmem', () => {
  const salt = randomBytes(32).toString('base64');
  const ok = clampScryptParams({ alg: 'scrypt', N: 131072, r: 8, p: 1, salt, maxmem: 9999999999999 });
  assert.equal(ok.N, 131072);
  assert.equal(ok.maxmem, 256 * 1024 * 1024, 'maxmem must be set by Haus, never taken from untrusted header');

  // Out-of-bounds N, wrong r/p, bad salt must all fail closed
  assert.throws(() => clampScryptParams({ alg: 'scrypt', N: 16384, r: 8, p: 1, salt }), SealedStoreError);
  assert.throws(() => clampScryptParams({ alg: 'scrypt', N: 1 << 24, r: 8, p: 1, salt }), SealedStoreError);
  assert.throws(() => clampScryptParams({ alg: 'scrypt', N: 131072, r: 16, p: 1, salt }), SealedStoreError);
  assert.throws(() => clampScryptParams({ alg: 'scrypt', N: 131072, r: 8, p: 2, salt }), SealedStoreError);
  assert.throws(() => clampScryptParams({ alg: 'scrypt', N: 131072, r: 8, p: 1, salt: 'short' }), SealedStoreError);

  // Verify real scrypt derivation works at OWASP N=2^17 with clamped maxmem
  const derived = deriveScryptKey('correct-horse-battery-staple', { alg: 'scrypt', N: 131072, r: 8, p: 1, salt });
  assert.equal(derived.length, 32);
});

test('E1 migration & item #3: plain v0.2.x migrates with .v02-backup, and old-Haus .unreadable-* sealed files are recovered', () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-seal-migrate-'));
  try {
    const { imk } = openInstallKey(dir, keyfileWrapper);
    const roomFile = join(dir, 'room.json');
    const plainJson = '{"v":1,"messages":[{"id":1,"text":"legacy secret note"}]}';
    writeFileSync(roomFile, plainJson, { mode: 0o600 });

    // Migrate plain -> sealed
    const res = readSealedText(roomFile, imk, 'room');
    assert.equal(res?.migrated, true);
    assert.equal(res?.text, plainJson);
    assert.ok(existsSync(`${roomFile}.v02-backup`), 'plain backup must be kept until user confirms');
    assert.equal(readFileSync(`${roomFile}.v02-backup`, 'utf8'), plainJson);
    assert.ok(isSealedFile(roomFile), 'room.json must now be sealed on disk');
    assert.ok(!readFileSync(roomFile).toString('utf8').includes('legacy secret note'));

    // Item #3: simulate an older v0.2.x Haus renaming sealed room.json to room.json.unreadable-<ts> and writing an empty plain room.json
    const sealedBytes = readFileSync(roomFile);
    writeFileSync(`${roomFile}.unreadable-1797000000000`, sealedBytes);
    writeFileSync(roomFile, '{"v":1,"messages":[]}'); // empty room written by old Haus

    const restored = recoverUnreadableSealedFiles(dir, ['room.json']);
    assert.deepEqual(restored, ['room.json']);
    assert.ok(isSealedFile(roomFile), 'sealed file must be restored back to room.json');
    assert.equal(readSealedText(roomFile, imk, 'room')?.text, plainJson);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
