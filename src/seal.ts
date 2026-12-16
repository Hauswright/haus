// E1 & E2 encryption-at-rest core (#52): zero runtime dependencies (Node 22 built-in node:crypto only).
// Envelope format (HAUSENC1):
//   [8B ASCII "HAUSENC1"][4B uint32 BE headerLen][headerLen B UTF-8 JSON][12B random nonce][16B GCM tag][ciphertext]
// The entire prefix (magic || headerLen || headerBytes) is authenticated as AES-256-GCM AAD so files cannot be
// swapped across purposes (e.g., dropping ai-keys.json in place of room.json fails authentication immediately).
// Key hierarchy: one random 256-bit Install Master Key (IMK) per install; each file purpose derives its own
// 256-bit subkey via HKDF-SHA256(IMK, "haus-e1-v1", "haus:" + purpose).
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, scryptSync } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const SEAL_MAGIC = Buffer.from('HAUSENC1', 'ascii');
export const MAX_HEADER_BYTES = 4096;
export const NONCE_BYTES = 12;
export const TAG_BYTES = 16;
export const KEY_BYTES = 32;

export const SEAL_PURPOSES = ['room', 'ai-keys', 'patina-secret', 'imk-recovery', 'locked-store'] as const;
export type SealPurpose = (typeof SEAL_PURPOSES)[number];

/** Clamped scrypt allowlist (Lathe #52 item 4): N from fixed list, r=8, p=1, maxmem always set by Haus. */
export const ALLOWED_SCRYPT_N = [131072, 262144, 524288, 1048576] as const; // 2^17 .. 2^20
export const DEFAULT_SCRYPT_N = 131072; // 2^17 (OWASP minimum when Argon2id is unavailable)
export const SCRYPT_R = 8;
export const SCRYPT_P = 1;

export interface ScryptHeaderParams {
  alg: 'scrypt';
  N: number;
  r: number;
  p: number;
  salt: string; // base64 of 32 random bytes
}

export interface SealHeader {
  v: 1;
  alg: 'aes-256-gcm';
  purpose: SealPurpose;
  kdf?: ScryptHeaderParams;
  [k: string]: unknown;
}

export type ProtectionMode = 'dpapi' | 'keyfile';

export interface KeyWrapper {
  readonly mode: ProtectionMode;
  readonly keyFileName: string;
  readonly statusLine: string;
  wrap(imk: Buffer): Buffer;
  unwrap(wrapped: Buffer): Buffer;
}

/** Fail-closed error for sealed files: callers MUST NEVER overwrite or silently rename HAUSENC1 files on this error. */
export class SealedStoreError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'SealedStoreError';
    this.code = code;
  }
}

/** Plain key-file wrapper (Linux/macOS default in v0.3.0; honest wording: copying the folder copies the key). */
export const keyfileWrapper: KeyWrapper = {
  mode: 'keyfile',
  keyFileName: 'master.key',
  statusLine: 'Key file beside the data: a copied folder can be opened',
  wrap(imk: Buffer): Buffer {
    if (imk.length !== KEY_BYTES) throw new SealedStoreError('BAD_KEY', 'install master key must be 32 bytes');
    return Buffer.from(imk);
  },
  unwrap(wrapped: Buffer): Buffer {
    if (wrapped.length !== KEY_BYTES) throw new SealedStoreError('BAD_KEY', 'master.key is corrupted (expected 32 bytes)');
    return Buffer.from(wrapped);
  },
};

export function isSealedBuffer(buf: Buffer): boolean {
  return buf.length >= SEAL_MAGIC.length && buf.subarray(0, SEAL_MAGIC.length).equals(SEAL_MAGIC);
}

export function isSealedFile(file: string): boolean {
  if (!existsSync(file)) return false;
  try {
    const buf = readFileSync(file);
    return isSealedBuffer(buf);
  } catch {
    return false;
  }
}

/** Derives a distinct 256-bit AES key per file purpose via HKDF-SHA256. Different purposes never share a key. */
export function derivePurposeKey(imk: Buffer, purpose: SealPurpose): Buffer {
  if (imk.length !== KEY_BYTES) throw new SealedStoreError('BAD_KEY', 'IMK must be 32 bytes');
  if (!SEAL_PURPOSES.includes(purpose)) throw new SealedStoreError('BAD_PURPOSE', `unknown seal purpose: ${String(purpose)}`);
  return Buffer.from(hkdfSync('sha256', imk, Buffer.from('haus-e1-v1', 'ascii'), Buffer.from(`haus:${purpose}`, 'ascii'), KEY_BYTES));
}

/** Validates and clamps untrusted scrypt parameters from a file header; maxmem is ALWAYS set by Haus. */
export function clampScryptParams(kdf: unknown): { N: number; r: number; p: number; salt: Buffer; maxmem: number } {
  if (!kdf || typeof kdf !== 'object') throw new SealedStoreError('BAD_KDF', 'missing scrypt KDF parameters');
  const o = kdf as Record<string, unknown>;
  if (o.alg !== 'scrypt') throw new SealedStoreError('BAD_KDF', `unsupported KDF: ${String(o.alg)}`);
  const N = Number(o.N);
  if (!(ALLOWED_SCRYPT_N as readonly number[]).includes(N)) {
    throw new SealedStoreError('BAD_KDF', `scrypt N=${String(o.N)} outside allowed set (${ALLOWED_SCRYPT_N.join(', ')})`);
  }
  if (o.r !== SCRYPT_R || o.p !== SCRYPT_P) {
    throw new SealedStoreError('BAD_KDF', `scrypt r/p must be ${SCRYPT_R}/${SCRYPT_P}`);
  }
  if (typeof o.salt !== 'string' || o.salt.length < 32 || o.salt.length > 128) {
    throw new SealedStoreError('BAD_KDF', 'invalid scrypt salt');
  }
  const salt = Buffer.from(o.salt, 'base64');
  if (salt.length !== 32) throw new SealedStoreError('BAD_KDF', 'scrypt salt must decode to 32 bytes');
  // Never trust maxmem from the file header: compute a safe bound for the allowed N.
  const maxmem = Math.max(256 * 1024 * 1024, 128 * N * SCRYPT_R * 2);
  return { N, r: SCRYPT_R, p: SCRYPT_P, salt, maxmem };
}

/** Derives a 256-bit key from a user phrase using clamped scrypt parameters. */
export function deriveScryptKey(phrase: string, kdf: unknown): Buffer {
  const { N, r, p, salt, maxmem } = clampScryptParams(kdf);
  return scryptSync(Buffer.from(phrase, 'utf8'), salt, KEY_BYTES, { N, r, p, maxmem });
}

/** Seals plaintext bytes into a HAUSENC1 binary envelope with a fresh 96-bit nonce and authenticated header AAD. */
export function sealBytes(plaintext: Buffer, key: Buffer, purpose: SealPurpose, extraHeader: Record<string, unknown> = {}): Buffer {
  if (key.length !== KEY_BYTES) throw new SealedStoreError('BAD_KEY', 'encryption key must be 32 bytes');
  const header: SealHeader = { ...extraHeader, v: 1, alg: 'aes-256-gcm', purpose };
  const headerBytes = Buffer.from(JSON.stringify(header), 'utf8');
  if (headerBytes.length > MAX_HEADER_BYTES) throw new SealedStoreError('HEADER_TOO_LARGE', 'seal header exceeds 4096 bytes');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(headerBytes.length, 0);
  const aad = Buffer.concat([SEAL_MAGIC, lenBuf, headerBytes]);
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(aad);
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([aad, nonce, tag, ct]);
}

/** Parses and authenticates a HAUSENC1 envelope; fails closed with SealedStoreError on any tamper or purpose mismatch. */
export function parseSealHeader(blob: Buffer): { header: SealHeader; aad: Buffer; offset: number } {
  if (!isSealedBuffer(blob) || blob.length < SEAL_MAGIC.length + 4 + NONCE_BYTES + TAG_BYTES) {
    throw new SealedStoreError('BAD_ENVELOPE', 'not a valid HAUSENC1 sealed file');
  }
  const headerLen = blob.readUInt32BE(SEAL_MAGIC.length);
  const offset = SEAL_MAGIC.length + 4 + headerLen;
  if (headerLen === 0 || headerLen > MAX_HEADER_BYTES || offset + NONCE_BYTES + TAG_BYTES > blob.length) {
    throw new SealedStoreError('BAD_HEADER', 'corrupted HAUSENC1 header length');
  }
  const aad = blob.subarray(0, offset);
  let header: SealHeader;
  try {
    header = JSON.parse(blob.subarray(SEAL_MAGIC.length + 4, offset).toString('utf8')) as SealHeader;
  } catch {
    throw new SealedStoreError('BAD_HEADER', 'corrupted HAUSENC1 header JSON');
  }
  if (!header || header.v !== 1 || header.alg !== 'aes-256-gcm' || !SEAL_PURPOSES.includes(header.purpose)) {
    throw new SealedStoreError('BAD_HEADER', 'unsupported HAUSENC1 header fields');
  }
  return { header, aad, offset };
}

export function unsealBytes(blob: Buffer, key: Buffer, expectedPurpose: SealPurpose): { plaintext: Buffer; header: SealHeader } {
  if (key.length !== KEY_BYTES) throw new SealedStoreError('BAD_KEY', 'decryption key must be 32 bytes');
  const { header, aad, offset } = parseSealHeader(blob);
  if (header.purpose !== expectedPurpose) {
    throw new SealedStoreError('PURPOSE_MISMATCH', `sealed file purpose "${header.purpose}" does not match expected "${expectedPurpose}"`);
  }
  const nonce = blob.subarray(offset, offset + NONCE_BYTES);
  const tag = blob.subarray(offset + NONCE_BYTES, offset + NONCE_BYTES + TAG_BYTES);
  const ct = blob.subarray(offset + NONCE_BYTES + TAG_BYTES);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, nonce);
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ct), decipher.final()]);
    return { plaintext, header };
  } catch {
    throw new SealedStoreError('AUTH_FAILED', `could not decrypt ${expectedPurpose}: wrong key or file was modified`);
  }
}

/** Generates a 128-bit random recovery key formatted in 8 readable 4-hex-char groups. */
export function generateRecoveryKey(): string {
  const hex = randomBytes(16).toString('hex').toUpperCase();
  return hex.match(/.{1,4}/g)!.join('-');
}

function deriveRecoveryWrappingKey(recoveryKey: string): Buffer {
  const clean = recoveryKey.replace(/[^0-9a-fA-F]/g, '').toUpperCase();
  if (clean.length !== 32) throw new SealedStoreError('BAD_RECOVERY_KEY', 'recovery key must be 32 hex characters (128 bits)');
  return Buffer.from(hkdfSync('sha256', Buffer.from(clean, 'hex'), Buffer.from('haus-recovery-v1', 'ascii'), Buffer.from('haus:imk-recovery', 'ascii'), KEY_BYTES));
}

export function wrapImkWithRecovery(imk: Buffer, recoveryKey: string): Buffer {
  const wk = deriveRecoveryWrappingKey(recoveryKey);
  try {
    return sealBytes(imk, wk, 'imk-recovery');
  } finally {
    wk.fill(0);
  }
}

export function unwrapImkWithRecovery(blob: Buffer, recoveryKey: string): Buffer {
  const wk = deriveRecoveryWrappingKey(recoveryKey);
  try {
    const { plaintext } = unsealBytes(blob, wk, 'imk-recovery');
    if (plaintext.length !== KEY_BYTES) throw new SealedStoreError('BAD_KEY', 'recovered IMK has invalid length');
    return plaintext;
  } finally {
    wk.fill(0);
  }
}

/**
 * Item #3 recovery: an older v0.2.x Haus build renames HAUSENC1 files it cannot parse to `<name>.unreadable-<ts>`.
 * Before creating any new files, restore any such sealed `.unreadable-*` file if the target is missing or empty,
 * or fail closed if both the target and an `.unreadable-*` file are sealed.
 */
export function recoverUnreadableSealedFiles(dir: string, targets: readonly string[] = ['room.json', 'ai-keys.json', 'patina-secret']): string[] {
  if (!existsSync(dir)) return [];
  const entries = readdirSync(dir);
  const restored: string[] = [];
  for (const name of targets) {
    const prefix = `${name}.unreadable-`;
    const candidates = entries
      .filter(f => f.startsWith(prefix))
      .map(f => ({ name: f, path: join(dir, f) }))
      .filter(c => isSealedFile(c.path))
      .sort((a, b) => b.name.localeCompare(a.name)); // newest timestamp first
    if (candidates.length === 0) continue;
    const dest = join(dir, name);
    if (existsSync(dest)) {
      if (isSealedFile(dest)) {
        throw new SealedStoreError('DUPLICATE_SEALED', `Both ${name} and sealed backup ${candidates[0].name} exist in ${dir}. Move one aside before starting Haus so nothing is lost.`);
      }
      // Target is a plain file (likely an empty room created by an older Haus after renaming the real one): back it up and restore the sealed file.
      const plainBackup = `${dest}.older-plain-${Date.now()}`;
      renameSync(dest, plainBackup);
    }
    renameSync(candidates[0].path, dest);
    restored.push(name);
  }
  return restored;
}

function atomicWriteBufferSync(dest: string, data: Buffer, mode = 0o600): void {
  const tmp = `${dest}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, data, { mode });
  try {
    renameSync(tmp, dest);
  } catch (e) {
    try { unlinkSync(tmp); } catch { /* ignore */ }
    throw e;
  }
}

export interface OpenedInstallKey {
  readonly imk: Buffer;
  readonly mode: ProtectionMode;
  readonly statusLine: string;
  readonly created: boolean;
}

/**
 * Opens or initializes the per-install 256-bit Master Key (IMK).
 * Fails closed if sealed data files already exist in `dir` while the wrapped key file is missing
 * (never generates a fresh key over an existing sealed store).
 */
export function openInstallKey(dir: string, wrapper: KeyWrapper = keyfileWrapper, sealedCheckFiles: readonly string[] = ['room.json', 'ai-keys.json', 'patina-secret']): OpenedInstallKey {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const keyPath = join(dir, wrapper.keyFileName);
  if (existsSync(keyPath)) {
    const wrapped = readFileSync(keyPath);
    const imk = wrapper.unwrap(wrapped);
    if (imk.length !== KEY_BYTES) throw new SealedStoreError('BAD_KEY', `${wrapper.keyFileName} unwrapped to invalid length`);
    return { imk, mode: wrapper.mode, statusLine: wrapper.statusLine, created: false };
  }
  // Key file is missing: refuse to generate a brand-new key if any sealed data file already exists!
  for (const name of sealedCheckFiles) {
    if (isSealedFile(join(dir, name))) {
      throw new SealedStoreError('MISSING_KEY', `Sealed file ${name} exists, but ${wrapper.keyFileName} is missing. Restore ${wrapper.keyFileName} or use your recovery key.`);
    }
  }
  const imk = randomBytes(KEY_BYTES);
  const wrapped = wrapper.wrap(imk);
  atomicWriteBufferSync(keyPath, wrapped, 0o600);
  return { imk, mode: wrapper.mode, statusLine: wrapper.statusLine, created: true };
}

/** Writes UTF-8 text sealed with the per-purpose key, verifying round-trip decryption before atomic rename. */
export function writeSealedText(file: string, text: string, imk: Buffer, purpose: SealPurpose): void {
  const key = derivePurposeKey(imk, purpose);
  try {
    const blob = sealBytes(Buffer.from(text, 'utf8'), key, purpose);
    // Verify round-trip before replacing the file on disk
    unsealBytes(blob, key, purpose);
    atomicWriteBufferSync(file, blob, 0o600);
  } finally {
    key.fill(0);
  }
}

export interface ReadSealedResult {
  readonly text: string;
  readonly migrated: boolean;
  readonly needsMigration?: boolean;
  readonly backupPath?: string;
}

/** Backs up a validated plain v0.2.x file to `<file>.v02-backup` and seals it atomically. */
export function migratePlainFile(file: string, text: string, imk: Buffer, purpose: SealPurpose): string {
  const backupPath = `${file}.v02-backup`;
  if (!existsSync(backupPath)) {
    copyFileSync(file, backupPath);
  }
  writeSealedText(file, text, imk, purpose);
  return backupPath;
}

/**
 * Reads a sealed file (or a plain v0.2.x file, optionally migrating it in place with a `.v02-backup` copy).
 * Throws SealedStoreError if a HAUSENC1 file fails decryption (leaving the file untouched on disk).
 */
export function readSealedText(file: string, imk: Buffer, purpose: SealPurpose, opts: { autoMigrate?: boolean } = {}): ReadSealedResult | null {
  if (!existsSync(file)) return null;
  const raw = readFileSync(file);
  if (isSealedBuffer(raw)) {
    const key = derivePurposeKey(imk, purpose);
    try {
      const { plaintext } = unsealBytes(raw, key, purpose);
      return { text: plaintext.toString('utf8'), migrated: false };
    } finally {
      key.fill(0);
    }
  }
  const text = raw.toString('utf8');
  if (opts.autoMigrate === false) {
    return { text, migrated: false, needsMigration: true };
  }
  const backupPath = migratePlainFile(file, text, imk, purpose);
  return { text, migrated: true, backupPath };
}
