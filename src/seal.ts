// E1 & E2 encryption-at-rest core (#52): zero runtime dependencies (Node 22 built-in node:crypto only).
// Envelope format (HAUSENC1):
//   [8B ASCII "HAUSENC1"][4B uint32 BE headerLen][headerLen B UTF-8 JSON][12B random nonce][16B GCM tag][ciphertext]
// The entire prefix (magic || headerLen || headerBytes) is authenticated as AES-256-GCM AAD so files cannot be
// swapped across purposes (e.g., dropping ai-keys.json in place of room.json fails authentication immediately).
// Key hierarchy: one random 256-bit Install Master Key (IMK) per install; each file purpose derives its own
// 256-bit subkey via HKDF-SHA256(IMK, "haus-e1-v1", "haus:" + purpose).
import { execFileSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, scryptSync } from 'node:crypto';
import { appendFileSync, closeSync, openSync, readSync, copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { winSystemExe } from './connect.js';

export const SEAL_MAGIC = Buffer.from('HAUSENC1', 'ascii');
export const MAX_HEADER_BYTES = 4096;
export const NONCE_BYTES = 12;
export const TAG_BYTES = 16;
export const KEY_BYTES = 32;
export const RECOVERY_KEY_FILE = 'master.key.recovery';

export const SEAL_PURPOSES = ['room', 'ai-keys', 'patina-secret', 'imk-recovery', 'locked-store', 'imk-password', 'work-record', 'work-record-head', 'home-key'] as const;
export type SealPurpose = (typeof SEAL_PURPOSES)[number];

/** Clamped scrypt allowlist (Lathe #52 item 4 + L6): accept only N=2^17 (what Haus writes) until a setting exists. */
export const ALLOWED_SCRYPT_N = [131072] as const; // 2^17 (OWASP minimum when Argon2id is unavailable)
export const DEFAULT_SCRYPT_N = 131072;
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
  kid?: string; // 16 hex chars (8 bytes of HKDF(IMK, "haus:kid")) so wrong-key vs tampered-file give distinct errors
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

/**
 * Constant PowerShell scripts for Windows DPAPI (#52 item 1 & M6):
 * - Zero key material is ever interpolated into script text or CLI arguments (safe under Event 4104 script block logging).
 * - Key bytes travel exclusively over stdin ([Console]::In) and stdout ([Console]::Out) via .NET ProtectedData (CurrentUser).
 * - No PowerShell cmdlet ever receives key bytes as a parameter.
 * - Executed via full System32\WindowsPowerShell\v1.0\powershell.exe path (never CWD/PATH) and without -ExecutionPolicy Bypass.
 */
export const DPAPI_WRAP_SCRIPT = [
  'Add-Type -AssemblyName System.Security',
  '$b = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())',
  '$o = [System.Security.Cryptography.ProtectedData]::Protect($b, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
  '[Array]::Clear($b, 0, $b.Length)',
  '[Console]::Out.Write([Convert]::ToBase64String($o))',
].join('; ');

export const DPAPI_UNWRAP_SCRIPT = [
  'Add-Type -AssemblyName System.Security',
  '$b = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())',
  '$o = [System.Security.Cryptography.ProtectedData]::Unprotect($b, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
  '[Console]::Out.Write([Convert]::ToBase64String($o))',
  '[Array]::Clear($o, 0, $o.Length)',
].join('; ');

function runDpapiScript(script: string, inputBuf: Buffer, op: 'wrap' | 'unwrap', psExe: string): Buffer {
  try {
    const out = execFileSync(
      psExe,
      ['-NoProfile', '-NonInteractive', '-Command', script],
      {
        input: inputBuf.toString('base64'),
        encoding: 'utf8',
        windowsHide: true,
        timeout: 45_000,
        maxBuffer: 1024 * 1024,
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    ).trim();
    if (!out) throw new Error('empty output from DPAPI');
    return Buffer.from(out, 'base64');
  } catch (e: any) {
    const detail = String(e?.code ?? e?.message ?? 'unknown').slice(0, 160);
    const guidance = op === 'unwrap'
      ? 'Could not unlock master.key.dpapi with your Windows account (this happens on another PC, another Windows account, or after an administrator password reset). Nothing was changed on disk. If you saved a recovery key, run Haus with --recover-key (set HAUS_RECOVERY_KEY) to restore access.'
      : 'Could not protect master.key.dpapi with Windows DPAPI (PowerShell may be blocked on this PC). Nothing was changed on disk. Haus does not silently fall back to an unprotected key file; if you understand the trade-off and want a plain key file beside the data, start Haus with --allow-keyfile-fallback.';
    throw new SealedStoreError('DPAPI_FAILED', `${guidance} (${detail})`);
  }
}

/** Creates a Windows DPAPI KeyWrapper. Production callers omit psExe to use full SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe. */
export function createDpapiWrapper(psExe?: string): KeyWrapper {
  const exe = psExe ?? winSystemExe('WindowsPowerShell\\v1.0\\powershell.exe');
  return {
    mode: 'dpapi',
    keyFileName: 'master.key.dpapi',
    statusLine: 'Protected by your Windows account',
    wrap(imk: Buffer): Buffer {
      if (imk.length !== KEY_BYTES) throw new SealedStoreError('BAD_KEY', 'install master key must be 32 bytes');
      return runDpapiScript(DPAPI_WRAP_SCRIPT, imk, 'wrap', exe);
    },
    unwrap(wrapped: Buffer): Buffer {
      if (wrapped.length < 32) throw new SealedStoreError('BAD_KEY', 'master.key.dpapi is corrupted. Nothing was changed on disk; restore master.key.dpapi or use your recovery key.');
      const imk = runDpapiScript(DPAPI_UNWRAP_SCRIPT, wrapped, 'unwrap', exe);
      if (imk.length !== KEY_BYTES) {
        imk.fill(0);
        throw new SealedStoreError('BAD_KEY', 'master.key.dpapi unwrapped to invalid length. Nothing was changed on disk.');
      }
      return imk;
    },
  };
}

/** Windows DPAPI key wrapper (CurrentUser scope, constant PowerShell script, full System32 path, stdin/stdout only, fail-closed). */
export const dpapiWrapper: KeyWrapper = createDpapiWrapper();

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
    if (wrapped.length !== KEY_BYTES) throw new SealedStoreError('BAD_KEY', 'master.key is corrupted (expected 32 bytes). Nothing was changed on disk; restore master.key or a backup of your Haus folder.');
    return Buffer.from(wrapped);
  },
};

/** Selects the active KeyWrapper for this platform. Never falls back silently from DPAPI on Windows. */
export function defaultKeyWrapper(): KeyWrapper {
  if (process.platform === 'win32' && process.env.HAUS_ALLOW_KEYFILE_FALLBACK !== '1') {
    return dpapiWrapper;
  }
  return keyfileWrapper;
}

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

/** Derives a non-secret 8-byte (16 hex char) key ID from the IMK via HKDF so wrong-key vs modified-file are distinguishable (M1). */
export function deriveKeyId(imk: Buffer): string {
  if (imk.length !== KEY_BYTES) throw new SealedStoreError('BAD_KEY', 'IMK must be 32 bytes');
  return Buffer.from(hkdfSync('sha256', imk, Buffer.from('haus-e1-v1', 'ascii'), Buffer.from('haus:kid', 'ascii'), 8)).toString('hex');
}

/** Derives a distinct 256-bit AES key per file purpose via HKDF-SHA256. Different purposes never share a key. */
export function derivePurposeKey(imk: Buffer, purpose: SealPurpose): Buffer {
  if (imk.length !== KEY_BYTES) throw new SealedStoreError('BAD_KEY', 'IMK must be 32 bytes');
  // Home password (#68): a lock zero-fills the install key. Anything still running after that is refused here,
  // so a late write can never seal a file with a key made of zeros (which would make it unopenable).
  if (imk.every(b => b === 0)) throw new SealedStoreError('KEY_CLOSED', 'Home is locked: the install key is closed. Nothing was read or written.');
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
  // Never trust maxmem from the file header: compute a safe bound for the allowed N (256 MiB for N=2^17).
  const maxmem = 256 * 1024 * 1024;
  return { N, r: SCRYPT_R, p: SCRYPT_P, salt, maxmem };
}

/** Derives a 256-bit key from a user phrase using clamped scrypt parameters (library-only until E2). */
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

/** Parses and validates a HAUSENC1 header; fails closed with SealedStoreError on any tamper or malformed length. */
export function parseSealHeader(blob: Buffer): { header: SealHeader; aad: Buffer; offset: number } {
  if (!isSealedBuffer(blob) || blob.length < SEAL_MAGIC.length + 4 + NONCE_BYTES + TAG_BYTES) {
    throw new SealedStoreError('BAD_ENVELOPE', 'not a valid HAUSENC1 sealed file; nothing was changed on disk.');
  }
  const headerLen = blob.readUInt32BE(SEAL_MAGIC.length);
  const offset = SEAL_MAGIC.length + 4 + headerLen;
  if (headerLen === 0 || headerLen > MAX_HEADER_BYTES || offset + NONCE_BYTES + TAG_BYTES > blob.length) {
    throw new SealedStoreError('BAD_HEADER', 'corrupted HAUSENC1 header length; nothing was changed on disk.');
  }
  const aad = blob.subarray(0, offset);
  let header: SealHeader;
  try {
    header = JSON.parse(blob.subarray(SEAL_MAGIC.length + 4, offset).toString('utf8')) as SealHeader;
  } catch {
    throw new SealedStoreError('BAD_HEADER', 'corrupted HAUSENC1 header JSON; nothing was changed on disk.');
  }
  if (!header || header.v !== 1 || header.alg !== 'aes-256-gcm' || !SEAL_PURPOSES.includes(header.purpose)) {
    throw new SealedStoreError('BAD_HEADER', 'unsupported HAUSENC1 header fields; nothing was changed on disk.');
  }
  return { header, aad, offset };
}

export function unsealBytes(
  blob: Buffer,
  key: Buffer,
  expectedPurpose: SealPurpose,
  opts: { expectedKid?: string; fileLabel?: string } = {},
): { plaintext: Buffer; header: SealHeader } {
  if (key.length !== KEY_BYTES) throw new SealedStoreError('BAD_KEY', 'decryption key must be 32 bytes');
  const label = opts.fileLabel ?? expectedPurpose;
  const { header, aad, offset } = parseSealHeader(blob);
  if (header.purpose !== expectedPurpose) {
    throw new SealedStoreError('PURPOSE_MISMATCH', `${label} has sealed purpose "${header.purpose}" (expected "${expectedPurpose}"); nothing was changed on disk.`);
  }
  if (opts.expectedKid && typeof header.kid === 'string' && header.kid !== opts.expectedKid) {
    throw new SealedStoreError(
      'WRONG_KEY',
      `${label} was sealed with a different install key (header key ${header.kid}, current key ${opts.expectedKid}). Nothing was changed on disk; put back the matching master.key or restore a backup of your Haus folder.`,
    );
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
    throw new SealedStoreError(
      'AUTH_FAILED',
      `Could not decrypt ${label}: the file was modified or corrupted (or the key does not match). Nothing was changed on disk; put back master.key or restore a backup of your Haus folder.`,
    );
  }
}

/** Generates a 128-bit random recovery key formatted in 8 readable 4-hex-char groups (library-only until Step 2 UI). */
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
    return sealBytes(imk, wk, 'imk-recovery', { kid: deriveKeyId(imk) });
  } finally {
    wk.fill(0);
  }
}

export function unwrapImkWithRecovery(blob: Buffer, recoveryKey: string): Buffer {
  const wk = deriveRecoveryWrappingKey(recoveryKey);
  try {
    const { plaintext } = unsealBytes(blob, wk, 'imk-recovery', { fileLabel: RECOVERY_KEY_FILE });
    if (plaintext.length !== KEY_BYTES) throw new SealedStoreError('BAD_KEY', 'recovered IMK has invalid length');
    return plaintext;
  } catch (e) {
    if (e instanceof SealedStoreError && (e.code === 'AUTH_FAILED' || e.code === 'WRONG_KEY')) {
      throw new SealedStoreError(
        'WRONG_RECOVERY_KEY',
        `This recovery key does not match ${RECOVERY_KEY_FILE}. If you replaced your recovery key, use the newest one. Nothing was changed on disk.`,
      );
    }
    throw e;
  } finally {
    wk.fill(0);
  }
}

export function hasRecoveryKey(dir: string): boolean {
  return existsSync(join(dir, RECOVERY_KEY_FILE));
}

/** Generates a 128-bit recovery key, writes master.key.recovery atomically, verifies round-trip, and returns the key ONCE (never logged or stored plain). */
export function createRecoveryKeyFile(dir: string, imk: Buffer): string {
  const recoveryKey = generateRecoveryKey();
  writeRecoveryKeyFile(dir, imk, recoveryKey);
  return recoveryKey;
}

/** Writes master.key.recovery for a key made earlier (v0.3.4: Home keeps a new key in memory until the person types
 *  its last group back, then writes it here), verified by a round trip. */
export function writeRecoveryKeyFile(dir: string, imk: Buffer, recoveryKey: string): void {
  const blob = wrapImkWithRecovery(imk, recoveryKey);
  const check = unwrapImkWithRecovery(blob, recoveryKey);
  try {
    if (!check.equals(imk)) throw new SealedStoreError('BAD_KEY', 'recovery key round-trip mismatch');
  } finally {
    check.fill(0);
  }
  atomicWriteBufferSync(join(dir, RECOVERY_KEY_FILE), blob, 0o600);
}

/** Unwraps master.key.recovery using the user's recovery key and re-wraps the IMK for the current machine/account. */
export function recoverInstallKey(dir: string, recoveryKey: string, wrapper: KeyWrapper = defaultKeyWrapper()): OpenedInstallKey {
  const recPath = join(dir, RECOVERY_KEY_FILE);
  if (!existsSync(recPath)) {
    throw new SealedStoreError('MISSING_RECOVERY', `No ${RECOVERY_KEY_FILE} file found in ${dir}. Nothing was changed on disk.`);
  }
  const imk = unwrapImkWithRecovery(readFileSync(recPath), recoveryKey);
  const wrapped = wrapper.wrap(imk);
  const keyPath = join(dir, wrapper.keyFileName);
  atomicWriteBufferSync(keyPath, wrapped, 0o600);
  const verify = wrapper.unwrap(readFileSync(keyPath));
  try {
    if (!verify.equals(imk)) throw new SealedStoreError('BAD_KEY', `${wrapper.keyFileName} failed round-trip verification after recovery.`);
  } finally {
    verify.fill(0);
  }
  // Home password (#68): the recovery key opened the install key and it is now protected the way it is without a
  // password, so the password files go (the person sets a new password in Home). Order: new key file verified first.
  const hadPassword = removePasswordFiles(dir, wrapper);
  return { imk, kid: deriveKeyId(imk), mode: wrapper.mode, statusLine: wrapper.statusLine, created: false, ...(hadPassword ? { passwordRemoved: true } : {}) };
}

function purposeForFile(name: string): SealPurpose | null {
  if (name === 'room.json') return 'room';
  if (name === 'ai-keys.json') return 'ai-keys';
  if (name === 'patina-secret') return 'patina-secret';
  return null;
}

/**
 * Item #3 & L2 recovery: an older v0.2.x Haus build renames HAUSENC1 files it cannot parse to `<name>.unreadable-<ts>`.
 * Before creating any new files, restore the newest sealed `.unreadable-*` file if the target is missing or plain.
 * L2: if the target in place IS already sealed and decrypts cleanly with `imk`, leave it alone (do not throw).
 * Only throw DUPLICATE_SEALED if the sealed file in place cannot be opened with `imk`.
 */
export function recoverUnreadableSealedFiles(
  dir: string,
  targets: readonly string[] = ['room.json', 'ai-keys.json', 'patina-secret'],
  imk?: Buffer,
): string[] {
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
        // L2: if the sealed file already in place opens cleanly with the current key, keep using it without blocking startup.
        const purpose = purposeForFile(name);
        if (imk && purpose) {
          const key = derivePurposeKey(imk, purpose);
          try {
            unsealBytes(readFileSync(dest), key, purpose, { expectedKid: deriveKeyId(imk), fileLabel: name });
            continue;
          } catch {
            // Fall through to DUPLICATE_SEALED because the in-place sealed file cannot be opened.
          } finally {
            key.fill(0);
          }
        }
        throw new SealedStoreError(
          'DUPLICATE_SEALED',
          `Both ${name} and sealed backup ${candidates[0].name} exist in ${dir}, and ${name} could not be opened. Nothing was changed on disk; move one aside before starting Haus.`,
        );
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

/** What Home says while something the person made stricter could not be saved. */
export const UNSAVED = 'Haus could not save your last changes, most likely because the disk is full. What you made stricter still counts until Haus closes. Make some room on the disk; while Home is open, Haus tries again every half minute.';
function atomicWriteBufferSync(dest: string, data: Buffer, mode = 0o600): void {
  const tmp = `${dest}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    writeFileSync(tmp, data, { mode });
    renameSync(tmp, dest);
  } catch (e) {
    try { unlinkSync(tmp); } catch { /* ignore */ }
    throw e;
  }
}

const WAIT_BUF = new Int32Array(new SharedArrayBuffer(4));
function sleepMs(ms: number): void {
  Atomics.wait(WAIT_BUF, 0, 0, ms);
}

export interface OpenedInstallKey {
  readonly imk: Buffer;
  readonly kid: string;
  readonly mode: ProtectionMode;
  readonly statusLine: string;
  readonly created: boolean;
  /** recoverInstallKey only: a Home password was set and is now off. */
  readonly passwordRemoved?: boolean;
  /** Home password on (#68): opened with the password (and, on Windows, the account). */
  readonly password?: boolean;
}

function hasAnySealedFile(dir: string, files: readonly string[]): string | null {
  for (const name of files) {
    if (isSealedFile(join(dir, name))) return name;
  }
  return null;
}

/**
 * Opens or initializes the per-install 256-bit Master Key (IMK).
 * N1: Writes full key bytes to a temp file and uses `linkSync(tmp, keyPath)` so `master.key` appears atomically
 * with full content from the first instant (never 0-byte during concurrent races), falling back to `wx` + bounded
 * re-read only where hard links are unsupported. An empty 0-byte key file in a folder with nothing sealed is replaced.
 * Fails closed if sealed data files already exist in `dir` while the wrapped key file is missing or empty.
 */
export function openInstallKey(dir: string, wrapper: KeyWrapper = defaultKeyWrapper(), sealedCheckFiles: readonly string[] = ['room.json', 'ai-keys.json', 'patina-secret']): OpenedInstallKey {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Home password (#68): with a password set the install key opens only through unlockWithPassword; never make a new one.
  if (hasHomePassword(dir)) throw new SealedStoreError('HOME_LOCKED', 'This Haus folder has a Home password. Unlock it on the lock screen. Nothing was changed on disk.');
  const keyPath = join(dir, wrapper.keyFileName);
  const readExisting = (): OpenedInstallKey | null => {
    let wrapped = readFileSync(keyPath);
    // Bounded re-read loop for non-hardlink filesystems where a concurrent `wx` writer may still be flushing bytes.
    for (let attempt = 0; wrapped.length === 0 && attempt < 8; attempt++) {
      sleepMs(10);
      if (!existsSync(keyPath)) return null;
      wrapped = readFileSync(keyPath);
    }
    if (wrapped.length === 0) {
      // N1: An empty key file left by an interrupted create in a folder with nothing sealed is safely replaced.
      const existingSealed = hasAnySealedFile(dir, sealedCheckFiles);
      if (existingSealed) {
        throw new SealedStoreError(
          'BAD_KEY',
          `${wrapper.keyFileName} is empty (0 bytes) while sealed file ${existingSealed} exists. Nothing was changed on disk; restore ${wrapper.keyFileName} or a backup of your Haus folder.`,
        );
      }
      try { unlinkSync(keyPath); } catch { /* another start may have replaced it */ }
      return null;
    }
    const imk = wrapper.unwrap(wrapped);
    if (imk.length !== KEY_BYTES) throw new SealedStoreError('BAD_KEY', `${wrapper.keyFileName} unwrapped to invalid length. Nothing was changed on disk.`);
    return { imk, kid: deriveKeyId(imk), mode: wrapper.mode, statusLine: wrapper.statusLine, created: false };
  };

  if (existsSync(keyPath)) {
    const existing = readExisting();
    if (existing) return existing;
  }

  // Key file is missing (or was empty in an unsealed folder): refuse to generate a new key if any sealed file exists!
  const sealedName = hasAnySealedFile(dir, sealedCheckFiles);
  if (sealedName) {
    throw new SealedStoreError(
      'MISSING_KEY',
      `Sealed file ${sealedName} exists, but ${wrapper.keyFileName} is missing. Nothing was changed on disk; put back ${wrapper.keyFileName} or restore a backup of your Haus folder.`,
    );
  }

  const imk = randomBytes(KEY_BYTES);
  const wrapped = wrapper.wrap(imk);
  const tmp = join(dir, `.${wrapper.keyFileName}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  let linked = false;
  try {
    writeFileSync(tmp, wrapped, { mode: 0o600 });
    try {
      // N1: atomic hard-link publish — full content from instant 0, EEXIST if another start won.
      linkSync(tmp, keyPath);
      linked = true;
    } catch (e: any) {
      if (e?.code === 'EEXIST') {
        imk.fill(0);
        const winner = readExisting();
        if (winner) return winner;
        throw new SealedStoreError('BAD_KEY', `${wrapper.keyFileName} could not be read after concurrent creation. Nothing was changed on disk.`);
      }
      if (e?.code === 'EPERM' || e?.code === 'ENOTSUP' || e?.code === 'EXDEV' || e?.code === 'EINVAL') {
        // Filesystem without hard-link support: fall back to exclusive wx create.
        try {
          writeFileSync(keyPath, wrapped, { mode: 0o600, flag: 'wx' });
          linked = true;
        } catch (wxErr: any) {
          imk.fill(0);
          if (wxErr?.code === 'EEXIST') {
            const winner = readExisting();
            if (winner) return winner;
          }
          throw wxErr;
        }
      } else {
        imk.fill(0);
        throw e;
      }
    }
  } finally {
    try { unlinkSync(tmp); } catch { /* ignore */ }
  }

  if (linked) {
    return { imk, kid: deriveKeyId(imk), mode: wrapper.mode, statusLine: wrapper.statusLine, created: true };
  }
  imk.fill(0);
  throw new SealedStoreError('BAD_KEY', `Could not initialize ${wrapper.keyFileName}. Nothing was changed on disk.`);
}

/** Writes UTF-8 text sealed with the per-purpose key + authenticated key ID, verifying round-trip before atomic rename. */
export function writeSealedText(file: string, text: string, imk: Buffer, purpose: SealPurpose): void {
  const key = derivePurposeKey(imk, purpose);
  const kid = deriveKeyId(imk);
  try {
    const blob = sealBytes(Buffer.from(text, 'utf8'), key, purpose, { kid });
    // Verify round-trip before replacing the file on disk
    unsealBytes(blob, key, purpose, { expectedKid: kid, fileLabel: basename(file) });
    atomicWriteBufferSync(file, blob, 0o600);
  } finally {
    key.fill(0);
  }
}

function endsMidLine(file: string): boolean {
  try {
    const size = statSync(file).size; if (!size) return false;
    const fd = openSync(file, 'r'); const b = Buffer.alloc(1);
    try { readSync(fd, b, 0, 1, size - 1); } finally { closeSync(fd); }
    return b[0] !== 0x0a;
  } catch { return false; }
}
/** Appends one sealed line (base64 of a HAUSENC1 blob) to an append-only file. The file is never rewritten or
 *  trimmed by Haus; each line opens on its own, so one damaged line never hides the others. */
export function appendSealedLine(file: string, text: string, imk: Buffer, purpose: SealPurpose): void {
  const key = derivePurposeKey(imk, purpose);
  try {
    const blob = sealBytes(Buffer.from(text, 'utf8'), key, purpose, { kid: deriveKeyId(imk) });
    // A line cut short (Haus or the PC stopped mid-write) must not swallow the next one: start on a fresh line.
    appendFileSync(file, (endsMidLine(file) ? '\n' : '') + blob.toString('base64') + '\n', { mode: 0o600 });
  } finally {
    key.fill(0);
  }
}

/** Reads every line of an append-only sealed file. Lines that fail to open are counted, never dropped silently. */
export function readSealedLines(file: string, imk: Buffer, purpose: SealPurpose): { lines: string[]; raw: string[]; unreadable: number } {
  if (!existsSync(file)) return { lines: [], raw: [], unreadable: 0 };
  const key = derivePurposeKey(imk, purpose);
  const kid = deriveKeyId(imk);
  const lines: string[] = []; const raw: string[] = []; let unreadable = 0;
  try {
    for (const l of readFileSync(file, 'utf8').split('\n')) {
      if (!l.trim()) continue;
      raw.push(l);
      try { lines.push(unsealBytes(Buffer.from(l, 'base64'), key, purpose, { expectedKid: kid }).plaintext.toString('utf8')); }
      catch { unreadable++; }
    }
  } finally {
    key.fill(0);
  }
  return { lines, raw, unreadable };
}

export interface ReadSealedResult {
  readonly text: string;
  readonly sealed: boolean;
  readonly migrated: boolean;
  readonly needsMigration?: boolean;
  readonly backupPath?: string;
  readonly cleanedBackup?: string;
}

/** Backs up a validated plain v0.2.x file to `<file>.v02-backup` and seals it atomically. */
export function migratePlainFile(file: string, text: string, imk: Buffer, purpose: SealPurpose): string {
  const backupPath = `${file}.v02-backup`;
  if (existsSync(backupPath)) {
    if (!statSync(backupPath).isFile()) throw Object.assign(new Error(`${backupPath} is not a regular file`), { code: 'EISDIR' });
  } else {
    copyFileSync(file, backupPath);
  }
  writeSealedText(file, text, imk, purpose);
  return backupPath;
}

/**
 * Reads a sealed file (or a plain v0.2.x file, optionally migrating it in place with a `.v02-backup` copy).
 * M3: When a sealed HAUSENC1 file opens cleanly on a subsequent start and `<file>.v02-backup` is still present,
 * the plain backup is automatically deleted (caller logs `seal-backup-removed`).
 * M5: Valid plain files are adopted and sealed (callers log `seal-plain-adopted` and surface a visible Home notice).
 * Throws SealedStoreError if a HAUSENC1 file fails decryption (leaving the file untouched on disk).
 */
export function readSealedText(
  file: string,
  imk: Buffer,
  purpose: SealPurpose,
  opts: { autoMigrate?: boolean } = {},
): ReadSealedResult | null {
  if (!existsSync(file)) return null;
  const raw = readFileSync(file);
  if (isSealedBuffer(raw)) {
    const key = derivePurposeKey(imk, purpose);
    const kid = deriveKeyId(imk);
    try {
      const { plaintext } = unsealBytes(raw, key, purpose, { expectedKid: kid, fileLabel: basename(file) });
      // M3: sealed file opened cleanly -> remove leftover plain .v02-backup if present.
      let cleanedBackup: string | undefined;
      const backupPath = `${file}.v02-backup`;
      if (existsSync(backupPath)) {
        try {
          unlinkSync(backupPath);
          cleanedBackup = basename(backupPath);
        } catch { /* retry next start */ }
      }
      return { text: plaintext.toString('utf8'), sealed: true, migrated: false, ...(cleanedBackup ? { cleanedBackup } : {}) };
    } finally {
      key.fill(0);
    }
  }
  const text = raw.toString('utf8');
  if (opts.autoMigrate === false) {
    return { text, sealed: false, migrated: false, needsMigration: true };
  }
  const backupPath = migratePlainFile(file, text, imk, purpose);
  return { text, sealed: true, migrated: true, backupPath };
}

// ---------------------------------------------------------------------------------------------------------------
// Home password (#68). Optional; set by the person in Home.
// Password on:  master.key.device(.dpapi) = a random 32-byte device key D, wrapped like the install key is without a
//               password (DPAPI CurrentUser on Windows, a plain file elsewhere);
//               master.key.password = the install key (IMK) sealed (HAUSENC1, purpose imk-password) with
//               HKDF-SHA256(scrypt(password) || D). Opening needs the password and, on Windows, this Windows account.
//               The usual master.key.dpapi / master.key is removed once the new files are verified.
// Password off: as before (#52). master.key.recovery wraps the IMK either way and resets a forgotten password.
// ---------------------------------------------------------------------------------------------------------------
export const PASSWORD_KEY_FILE = 'master.key.password';
export const MIN_HOME_PASSWORD = 12;
export const MAX_HOME_PASSWORD = 256;

export function hasHomePassword(dir: string): boolean {
  return existsSync(join(dir, PASSWORD_KEY_FILE));
}

/** The device-key file for a wrapper: master.key.dpapi -> master.key.device.dpapi, master.key -> master.key.device. */
export function deviceKeyFileName(wrapper: KeyWrapper): string {
  return wrapper.keyFileName.replace(/^master\.key/, 'master.key.device');
}

/** Why a password can't be used, or null. Counted in characters, not bytes. */
export function homePasswordProblem(password: unknown): string | null {
  if (typeof password !== 'string') return 'Type a password.';
  const n = [...password].length;
  if (n < MIN_HOME_PASSWORD) return `Use at least ${MIN_HOME_PASSWORD} characters. A few words in a row works well.`;
  if (n > MAX_HOME_PASSWORD) return `Use at most ${MAX_HOME_PASSWORD} characters.`;
  return null;
}

function passwordWrappingKey(password: string, device: Buffer, kdf: unknown): Buffer {
  const stretched = deriveScryptKey(password, kdf);
  const ikm = Buffer.concat([stretched, device]);
  try {
    return Buffer.from(hkdfSync('sha256', ikm, Buffer.from('haus-pw-v1', 'ascii'), Buffer.from('haus:imk-password', 'ascii'), KEY_BYTES));
  } finally {
    stretched.fill(0);
    ikm.fill(0);
  }
}

function readDeviceKey(dir: string, wrapper: KeyWrapper): Buffer {
  const file = join(dir, deviceKeyFileName(wrapper));
  if (!existsSync(file)) throw new SealedStoreError('MISSING_DEVICE_KEY', `${deviceKeyFileName(wrapper)} is missing. Nothing was changed on disk; use your recovery key on the lock screen.`);
  const d = wrapper.unwrap(readFileSync(file));
  if (d.length !== KEY_BYTES) { d.fill(0); throw new SealedStoreError('BAD_KEY', `${deviceKeyFileName(wrapper)} is not a valid device key. Nothing was changed on disk.`); }
  return d;
}

function sealImkWithPassword(imk: Buffer, password: string, device: Buffer): Buffer {
  const kdf: ScryptHeaderParams = { alg: 'scrypt', N: DEFAULT_SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, salt: randomBytes(32).toString('base64') };
  const wk = passwordWrappingKey(password, device, kdf);
  try {
    return sealBytes(imk, wk, 'imk-password', { kid: deriveKeyId(imk), kdf });
  } finally {
    wk.fill(0);
  }
}

function openImkWithPassword(blob: Buffer, password: string, device: Buffer): Buffer {
  const { header } = parseSealHeader(blob);
  if (header.purpose !== 'imk-password') throw new SealedStoreError('PURPOSE_MISMATCH', `${PASSWORD_KEY_FILE} is not a password key file. Nothing was changed on disk.`);
  const wk = passwordWrappingKey(password, device, header.kdf);
  try {
    const { plaintext } = unsealBytes(blob, wk, 'imk-password', { fileLabel: PASSWORD_KEY_FILE });
    if (plaintext.length !== KEY_BYTES) { plaintext.fill(0); throw new SealedStoreError('BAD_KEY', 'opened install key has an invalid length'); }
    if (typeof header.kid === 'string' && header.kid !== deriveKeyId(plaintext)) { plaintext.fill(0); throw new SealedStoreError('BAD_KEY', `${PASSWORD_KEY_FILE} does not match its key id.`); }
    return plaintext;
  } catch (e) {
    if (e instanceof SealedStoreError && e.code === 'AUTH_FAILED') throw new SealedStoreError('WRONG_PASSWORD', 'That password is not right.');
    throw e;
  } finally {
    wk.fill(0);
  }
}

function passwordStatusLine(wrapper: KeyWrapper): string {
  return wrapper.mode === 'dpapi' ? 'Protected by your Home password and your Windows account' : 'Protected by your Home password';
}

/** Opens the install key with the Home password. Wrong password: SealedStoreError WRONG_PASSWORD; nothing changes on disk
 *  except that a leftover password-less key file (from a set or turn-off cut short) is removed after a good unlock. */
export function unlockWithPassword(dir: string, password: string, wrapper: KeyWrapper = defaultKeyWrapper()): OpenedInstallKey {
  if (typeof password !== 'string' || !password) throw new SealedStoreError('WRONG_PASSWORD', 'That password is not right.');
  if ([...password].length > MAX_HOME_PASSWORD) throw new SealedStoreError('WRONG_PASSWORD', 'That password is not right.');
  const file = join(dir, PASSWORD_KEY_FILE);
  if (!existsSync(file)) throw new SealedStoreError('NO_PASSWORD', 'This Haus folder has no Home password.');
  const blob = readFileSync(file);
  const device = readDeviceKey(dir, wrapper);
  let imk: Buffer;
  try {
    imk = openImkWithPassword(blob, password, device);
  } finally {
    device.fill(0);
  }
  // A set that was cut short after master.key.password was written leaves the old key file: it would open the folder
  // without the password, so it goes now that the password file is proven to work.
  const plainKey = join(dir, wrapper.keyFileName);
  if (existsSync(plainKey)) { try { unlinkSync(plainKey); } catch { /* tried again at the next unlock */ } }
  return { imk, kid: deriveKeyId(imk), mode: wrapper.mode, statusLine: passwordStatusLine(wrapper), created: false, password: true };
}

/**
 * Sets or changes the Home password for an open install key. Needs master.key.recovery (the only way back from a
 * forgotten password). Change keeps the device key, so master.key.password is the one file replaced (atomically).
 * A first set (or a device key this account can't open, after a reset on another PC) writes a new device key first.
 * Every new file is verified by opening it again from disk before the password-less key file is removed.
 */
export function setHomePassword(dir: string, imk: Buffer, password: string, wrapper: KeyWrapper = defaultKeyWrapper()): OpenedInstallKey {
  const problem = homePasswordProblem(password);
  if (problem) throw new SealedStoreError('BAD_PASSWORD', problem);
  if (!hasRecoveryKey(dir)) throw new SealedStoreError('NEED_RECOVERY', 'Create a recovery key first: it is the only way back if you forget the password.');
  if (imk.length !== KEY_BYTES) throw new SealedStoreError('BAD_KEY', 'install master key must be 32 bytes');
  const deviceFile = join(dir, deviceKeyFileName(wrapper));
  let device: Buffer | null = null;
  if (hasHomePassword(dir) && existsSync(deviceFile)) {
    try { device = readDeviceKey(dir, wrapper); } catch { device = null; }
  }
  if (!device) {
    device = randomBytes(KEY_BYTES);
    atomicWriteBufferSync(deviceFile, wrapper.wrap(device), 0o600);
    const back = readDeviceKey(dir, wrapper);
    try { if (!back.equals(device)) throw new SealedStoreError('BAD_KEY', `${deviceKeyFileName(wrapper)} failed round-trip verification.`); } finally { back.fill(0); }
  }
  try {
    atomicWriteBufferSync(join(dir, PASSWORD_KEY_FILE), sealImkWithPassword(imk, password, device), 0o600);
  } finally {
    device.fill(0);
  }
  const check = unlockWithPassword(dir, password, wrapper);   // also removes the password-less key file
  try {
    if (!check.imk.equals(imk)) throw new SealedStoreError('BAD_KEY', `${PASSWORD_KEY_FILE} failed round-trip verification.`);
  } finally {
    check.imk.fill(0);
  }
  if (existsSync(join(dir, wrapper.keyFileName))) {
    throw new SealedStoreError('KEYFILE_LEFT', `${wrapper.keyFileName} could not be removed, so the folder still opens without the password. Close other programs using the Haus folder and try again.`);
  }
  return { imk, kid: deriveKeyId(imk), mode: wrapper.mode, statusLine: passwordStatusLine(wrapper), created: false, password: true };
}

/** Removes the password files (after the password-less key file is in place). Returns whether there were any. */
function removePasswordFiles(dir: string, wrapper: KeyWrapper): boolean {
  const pw = join(dir, PASSWORD_KEY_FILE), dev = join(dir, deviceKeyFileName(wrapper));
  const had = existsSync(pw);
  if (had) unlinkSync(pw);
  if (existsSync(dev)) { try { unlinkSync(dev); } catch { /* harmless without master.key.password */ } }
  return had;
}

/** Turns the Home password off: the install key is protected as it is without one (#52), verified, then the password
 *  files go. A turn-off cut short leaves the password on (the leftover key file is removed at the next unlock). */
export function turnOffHomePassword(dir: string, imk: Buffer, wrapper: KeyWrapper = defaultKeyWrapper()): OpenedInstallKey {
  if (imk.length !== KEY_BYTES) throw new SealedStoreError('BAD_KEY', 'install master key must be 32 bytes');
  const keyPath = join(dir, wrapper.keyFileName);
  atomicWriteBufferSync(keyPath, wrapper.wrap(imk), 0o600);
  try {
    const verify = wrapper.unwrap(readFileSync(keyPath));
    try { if (!verify.equals(imk)) throw new SealedStoreError('BAD_KEY', `${wrapper.keyFileName} failed round-trip verification.`); } finally { verify.fill(0); }
    removePasswordFiles(dir, wrapper);
  } catch (e) {
    // Turning off failed halfway: take the password-less key file back out so the password stays fully on.
    if (hasHomePassword(dir)) {
      try { unlinkSync(keyPath); } catch {
        throw new SealedStoreError('KEYFILE_LEFT', `Haus could not turn the password off, and ${wrapper.keyFileName}, which opens the folder without the password, could not be removed. Haus still asks for the password and removes that file at the next unlock; until then a copy of the folder opens without it. Close other programs using the Haus folder and try again.`);
      }
    }
    throw e instanceof SealedStoreError ? e : new SealedStoreError('OFF_FAILED', 'Haus could not turn the password off (a key file is in use). The password is still on. Close other programs using the Haus folder and try again.');
  }
  return { imk, kid: deriveKeyId(imk), mode: wrapper.mode, statusLine: wrapper.statusLine, created: false };
}

/** Forgot the password: the recovery key opens the install key, and a new password replaces the old one. */
export function resetHomePasswordWithRecovery(dir: string, recoveryKey: string, newPassword: string, wrapper: KeyWrapper = defaultKeyWrapper()): OpenedInstallKey {
  const problem = homePasswordProblem(newPassword);
  if (problem) throw new SealedStoreError('BAD_PASSWORD', problem);
  const recPath = join(dir, RECOVERY_KEY_FILE);
  if (!existsSync(recPath)) throw new SealedStoreError('MISSING_RECOVERY', `No ${RECOVERY_KEY_FILE} file found. Nothing was changed on disk.`);
  const imk = unwrapImkWithRecovery(readFileSync(recPath), recoveryKey);
  try {
    return setHomePassword(dir, imk, newPassword, wrapper);
  } catch (e) {
    imk.fill(0);
    throw e;
  }
}
