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
  assert.throws(() => unwrapImkWithRecovery(wrapped, wrong), (e) => e instanceof SealedStoreError && e.code === 'WRONG_RECOVERY_KEY');
});

test('E1 item #4: clampScryptParams enforces fixed N allowlist, r=8, p=1, and ignores untrusted maxmem', () => {
  const salt = randomBytes(32).toString('base64');
  const ok = clampScryptParams({ alg: 'scrypt', N: 131072, r: 8, p: 1, salt, maxmem: 9999999999999 });
  assert.equal(ok.N, 131072);
  assert.equal(ok.maxmem, 256 * 1024 * 1024, 'maxmem must be set by Haus, never taken from untrusted header');

  // Out-of-bounds N (including N=2^20 per L6), wrong r/p, bad salt must all fail closed
  assert.throws(() => clampScryptParams({ alg: 'scrypt', N: 16384, r: 8, p: 1, salt }), SealedStoreError);
  assert.throws(() => clampScryptParams({ alg: 'scrypt', N: 1048576, r: 8, p: 1, salt }), SealedStoreError);
  assert.throws(() => clampScryptParams({ alg: 'scrypt', N: 1 << 24, r: 8, p: 1, salt }), SealedStoreError);
  assert.throws(() => clampScryptParams({ alg: 'scrypt', N: 131072, r: 16, p: 1, salt }), SealedStoreError);
  assert.throws(() => clampScryptParams({ alg: 'scrypt', N: 131072, r: 8, p: 2, salt }), SealedStoreError);
  assert.throws(() => clampScryptParams({ alg: 'scrypt', N: 131072, r: 8, p: 1, salt: 'short' }), SealedStoreError);

  // Verify real scrypt derivation works at OWASP N=2^17 with clamped maxmem
  const derived = deriveScryptKey('correct-horse-battery-staple', { alg: 'scrypt', N: 131072, r: 8, p: 1, salt });
  assert.equal(derived.length, 32);
});

test('E1 migration, M3 auto-cleanup, L2 two sealed backups, and item #3 .unreadable-* recovery', () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-seal-migrate-'));
  try {
    const { imk } = openInstallKey(dir, keyfileWrapper);
    const roomFile = join(dir, 'room.json');
    const plainJson = '{"v":1,"messages":[{"id":1,"text":"legacy secret note"}]}';
    writeFileSync(roomFile, plainJson, { mode: 0o600 });

    // Migrate plain -> sealed (Start 1 keeps .v02-backup)
    const res = readSealedText(roomFile, imk, 'room');
    assert.equal(res?.migrated, true);
    assert.equal(res?.text, plainJson);
    assert.ok(existsSync(`${roomFile}.v02-backup`), 'plain backup must be kept on first start');
    assert.ok(isSealedFile(roomFile), 'room.json must now be sealed on disk');

    // M3: Start 2 opens the sealed file cleanly -> removes .v02-backup automatically
    const res2 = readSealedText(roomFile, imk, 'room');
    assert.equal(res2?.cleanedBackup, 'room.json.v02-backup');
    assert.equal(existsSync(`${roomFile}.v02-backup`), false, 'plain .v02-backup must be deleted on clean sealed open');

    // Item #3 + L2: two set-aside sealed copies; Start 1 restores newest, Start 2 opens working room.json without DUPLICATE_SEALED
    const sealedBytes = readFileSync(roomFile);
    writeFileSync(`${roomFile}.unreadable-1797000000001`, sealedBytes);
    writeFileSync(`${roomFile}.unreadable-1797000000002`, sealedBytes);
    writeFileSync(roomFile, '{"v":1,"messages":[]}'); // empty room written by old Haus

    const restored1 = recoverUnreadableSealedFiles(dir, ['room.json'], imk);
    assert.deepEqual(restored1, ['room.json']);
    assert.ok(isSealedFile(roomFile), 'sealed file must be restored back to room.json');
    assert.equal(readSealedText(roomFile, imk, 'room')?.text, plainJson);

    // L2: second start still sees the older .unreadable-1797000000001 backup, but room.json opens cleanly -> no throw!
    const restored2 = recoverUnreadableSealedFiles(dir, ['room.json'], imk);
    assert.deepEqual(restored2, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('E1 M1 & L5: WRONG_KEY (header kid mismatch) is distinct from AUTH_FAILED (tamper) with actionable next steps', () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-seal-kid-'));
  try {
    const k1 = openInstallKey(dir, keyfileWrapper);
    const file = join(dir, 'room.json');
    writeSealedText(file, '{"v":1,"messages":[]}', k1.imk, 'room');

    // Different IMK -> WRONG_KEY
    const otherImk = randomBytes(32);
    assert.throws(
      () => readSealedText(file, otherImk, 'room'),
      (e) => e instanceof SealedStoreError && e.code === 'WRONG_KEY' && /Nothing was changed on disk/.test(e.message) && /master\.key/.test(e.message),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('E1 M1 race: two concurrent processes on a fresh folder converge on one identical key in 40/40 rounds', async () => {
  const { spawn } = await import('node:child_process');
  const sealUrl = new URL('../dist/seal.js', import.meta.url).href;
  const script = `import { openInstallKey, keyfileWrapper } from ${JSON.stringify(sealUrl)}; const r = openInstallKey(process.argv[1], keyfileWrapper); console.log(r.imk.toString('hex'));`;
  const runChild = (dir) => new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['--input-type=module', '-e', script, dir], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; });
    p.on('close', code => code === 0 ? resolve(out.trim()) : reject(new Error(`child failed (${code}): ${err}`)));
  });

  for (let i = 0; i < 40; i++) {
    const dir = mkdtempSync(join(tmpdir(), `haus-m1-race-${i}-`));
    try {
      const [kA, kB] = await Promise.all([runChild(dir), runChild(dir)]);
      const onDisk = readFileSync(join(dir, 'master.key')).toString('hex');
      assert.equal(kA, kB, `round ${i}: both processes must get the exact same IMK`);
      assert.equal(kA, onDisk, `round ${i}: returned IMK must match master.key on disk`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('E1 N1: 8 concurrent starts converge with 0 BAD_KEY errors, and empty master.key recovers only when unsealed', async () => {
  const { spawn } = await import('node:child_process');
  const sealUrl = new URL('../dist/seal.js', import.meta.url).href;
  const script = `import { openInstallKey, keyfileWrapper } from ${JSON.stringify(sealUrl)}; const r = openInstallKey(process.argv[1], keyfileWrapper); console.log(r.imk.toString('hex'));`;
  const runChild = (dir) => new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['--input-type=module', '-e', script, dir], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; });
    p.on('close', code => code === 0 ? resolve(out.trim()) : reject(new Error(`child failed (${code}): ${err}`)));
  });

  // 8 concurrent processes x 15 rounds = 120 starts
  for (let i = 0; i < 15; i++) {
    const dir = mkdtempSync(join(tmpdir(), `haus-n1-8way-${i}-`));
    try {
      const keys = await Promise.all(Array.from({ length: 8 }, () => runChild(dir)));
      const onDisk = readFileSync(join(dir, 'master.key')).toString('hex');
      assert.equal(new Set(keys).size, 1, `round ${i}: all 8 starts must see the same key`);
      assert.equal(keys[0], onDisk);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // Empty 0-byte master.key in an unsealed folder -> replaced cleanly
  const unsealedDir = mkdtempSync(join(tmpdir(), 'haus-n1-empty-unsealed-'));
  try {
    writeFileSync(join(unsealedDir, 'master.key'), Buffer.alloc(0));
    const opened = openInstallKey(unsealedDir, keyfileWrapper);
    assert.equal(opened.imk.length, 32);
    assert.equal(readFileSync(join(unsealedDir, 'master.key')).length, 32);
  } finally {
    rmSync(unsealedDir, { recursive: true, force: true });
  }

  // Empty 0-byte master.key in a folder with a sealed room.json -> fail closed (BAD_KEY)
  const sealedDir = mkdtempSync(join(tmpdir(), 'haus-n1-empty-sealed-'));
  try {
    const { imk } = openInstallKey(sealedDir, keyfileWrapper);
    writeSealedText(join(sealedDir, 'room.json'), '{"v":1}', imk, 'room');
    writeFileSync(join(sealedDir, 'master.key'), Buffer.alloc(0));
    assert.throws(
      () => openInstallKey(sealedDir, keyfileWrapper),
      (e) => e instanceof SealedStoreError && e.code === 'BAD_KEY' && /empty \(0 bytes\)/.test(e.message),
    );
  } finally {
    rmSync(sealedDir, { recursive: true, force: true });
  }
});
