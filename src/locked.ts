// E2 opt-in Locked store (#52): human-only secrets encrypted with a user passphrase via clamped scrypt (N=2^17) + AES-256-GCM (HAUSENC1).
// Strict boundaries:
//   - Human-only: no /ai/* route, no /mcp tool, no Claude API prompt, no SSE event, no /api/export, and no /api/diagnostics ever sees anything here (locked or unlocked).
//   - Zero stored hash of the phrase; decryption happens in the Haus process (in Remote Mode, that is the server).
//   - Locks automatically on Quit Haus and after an idle timeout (default 15 minutes), zeroing the derived key buffer.
//   - Progressive backoff slows guessing through Haus; against a stolen file, the scrypt cost (N=2^17) is the defense.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_SCRYPT_N,
  SCRYPT_P,
  SCRYPT_R,
  SealedStoreError,
  deriveScryptKey,
  parseSealHeader,
  sealBytes,
  unsealBytes,
  type ScryptHeaderParams,
} from './seal.js';
import { log } from './log.js';

export const LOCKED_FILE = 'locked-store.enc';
export const MIN_LOCKED_PHRASE = 12;
export const MAX_LOCKED_PHRASE = 256;
export const DEFAULT_LOCKED_IDLE_MS = 15 * 60 * 1000;
const MAX_ENTRIES = 100;
const MAX_LABEL = 120;
const MAX_VALUE = 8000;

export interface LockedEntry {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly updatedAt: number;
}

export interface LockedStatus {
  readonly exists: boolean;
  readonly unlocked: boolean;
  readonly idleMinutes: number;
  readonly entryCount: number | null;
}

function atomicWrite(dest: string, data: Buffer): void {
  const tmp = `${dest}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, data, { mode: 0o600 });
  try {
    renameSync(tmp, dest);
  } catch (e) {
    try { unlinkSync(tmp); } catch { /* ignore */ }
    throw e;
  }
}

export class LockedStore {
  #dir: string;
  #file: string;
  #idleMs: number;
  #key: Buffer | null = null;
  #kdf: ScryptHeaderParams | null = null;
  #entries: LockedEntry[] | null = null;
  #timer: NodeJS.Timeout | null = null;
  #failCount = 0;
  #nextAllowedAt = 0;

  constructor(dir: string, opts: { idleMs?: number } = {}) {
    this.#dir = dir;
    this.#file = join(dir, LOCKED_FILE);
    this.#idleMs = Math.max(100, Number(opts.idleMs) || DEFAULT_LOCKED_IDLE_MS);
  }

  exists(): boolean { return existsSync(this.#file); }
  unlocked(): boolean { return this.#key !== null && this.#entries !== null; }

  status(): LockedStatus {
    return {
      exists: this.exists(),
      unlocked: this.unlocked(),
      idleMinutes: Math.max(1, Math.round(this.#idleMs / 60_000)),
      entryCount: this.#entries ? this.#entries.length : null,
    };
  }

  #bumpIdle(): void {
    if (this.#timer) clearTimeout(this.#timer);
    if (!this.unlocked()) { this.#timer = null; return; }
    this.#timer = setTimeout(() => { this.lock('idle'); }, this.#idleMs);
    this.#timer.unref();
  }

  lock(reason: 'manual' | 'idle' | 'quit' = 'manual'): void {
    if (this.#timer) { clearTimeout(this.#timer); this.#timer = null; }
    const wasUnlocked = this.unlocked();
    if (this.#key) { this.#key.fill(0); this.#key = null; }
    this.#kdf = null;
    this.#entries = null;
    if (wasUnlocked) log('locked-lock', { reason });
  }

  #save(): void {
    if (!this.#key || !this.#kdf || !this.#entries) throw new SealedStoreError('LOCKED', 'Your private notes are locked.');
    mkdirSync(this.#dir, { recursive: true, mode: 0o700 });
    const payload = Buffer.from(JSON.stringify({ v: 1, entries: this.#entries }), 'utf8');
    const blob = sealBytes(payload, this.#key, 'locked-store', { kdf: this.#kdf });
    // Verify round-trip before replacing on disk
    unsealBytes(blob, this.#key, 'locked-store', { fileLabel: LOCKED_FILE });
    atomicWrite(this.#file, blob);
  }

  /** Creates a brand-new locked-store.enc protected by the user's passphrase (min 12 chars). Refuses to overwrite an existing store. */
  setup(phrase: unknown): LockedStatus {
    if (this.exists()) throw new SealedStoreError('ALREADY_EXISTS', 'Private notes are already set up. Unlock them instead.');
    if (typeof phrase !== 'string' || phrase.length < MIN_LOCKED_PHRASE || phrase.length > MAX_LOCKED_PHRASE) {
      throw new SealedStoreError('BAD_PHRASE', `Passphrase must be between ${MIN_LOCKED_PHRASE} and ${MAX_LOCKED_PHRASE} characters (12 characters is only the minimum; longer is safer).`);
    }
    if (new Set(Array.from(phrase)).size < 2) {
      throw new SealedStoreError('BAD_PHRASE', 'Passphrase cannot be one repeated character. 12 characters is only the minimum; longer is safer.');
    }
    const kdf: ScryptHeaderParams = {
      alg: 'scrypt',
      N: DEFAULT_SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
      salt: randomBytes(32).toString('base64'),
    };
    const key = deriveScryptKey(phrase, kdf);
    this.lock('manual');
    this.#key = key;
    this.#kdf = kdf;
    this.#entries = [];
    try {
      this.#save();
    } catch (e) {
      this.lock('manual');
      throw e;
    }
    this.#failCount = 0;
    this.#nextAllowedAt = 0;
    this.#bumpIdle();
    log('locked-setup');
    return this.status();
  }

  /** Unlocks locked-store.enc in memory using clamped scrypt parameters from its header. Progressive backoff on wrong phrase. */
  unlock(phrase: unknown, now?: number): LockedStatus {
    const startNow = now ?? Date.now();
    if (!this.exists()) throw new SealedStoreError('NOT_FOUND', 'Private notes are not set up yet.');
    if (startNow < this.#nextAllowedAt) {
      const waitSec = Math.max(1, Math.ceil((this.#nextAllowedAt - startNow) / 1000));
      throw new SealedStoreError('BACKOFF', `Too many wrong passphrases. Wait ${waitSec} seconds, then try again.`);
    }
    if (typeof phrase !== 'string' || phrase.length < 1 || phrase.length > MAX_LOCKED_PHRASE) {
      this.#recordFail(now ?? Date.now());
      throw new SealedStoreError('WRONG_PHRASE', 'That passphrase is not right. Nothing was changed.');
    }
    const raw = readFileSync(this.#file);
    const { header } = parseSealHeader(raw);
    if (header.purpose !== 'locked-store' || !header.kdf) {
      throw new SealedStoreError('BAD_HEADER', 'The private notes file (locked-store.enc) is damaged. Nothing was changed on disk.');
    }
    const key = deriveScryptKey(phrase, header.kdf);
    try {
      const { plaintext } = unsealBytes(raw, key, 'locked-store', { fileLabel: LOCKED_FILE });
      const parsed = JSON.parse(plaintext.toString('utf8'));
      if (!parsed || parsed.v !== 1 || !Array.isArray(parsed.entries)) {
        key.fill(0);
        throw new SealedStoreError('BAD_CONTENT', 'The private notes file (locked-store.enc) opened, but its contents are damaged. Nothing was changed on disk.');
      }
      const entries: LockedEntry[] = [];
      for (const e of parsed.entries) {
        if (!e || typeof e.id !== 'string' || typeof e.label !== 'string' || typeof e.value !== 'string') continue;
        entries.push({ id: e.id.slice(0, 32), label: e.label.slice(0, MAX_LABEL), value: e.value.slice(0, MAX_VALUE), updatedAt: Number(e.updatedAt) || 0 });
        if (entries.length >= MAX_ENTRIES) break;
      }
      this.lock('manual');
      this.#key = key;
      this.#kdf = header.kdf as ScryptHeaderParams;
      this.#entries = entries;
      this.#failCount = 0;
      this.#nextAllowedAt = 0;
      this.#bumpIdle();
      log('locked-unlock');
      return this.status();
    } catch (e) {
      key.fill(0);
      if (e instanceof SealedStoreError && (e.code === 'AUTH_FAILED' || e.code === 'WRONG_KEY')) {
        // L14: measure backoff from AFTER scrypt completes so slow CPUs never expire the 1s window before returning.
        this.#recordFail(now ?? Date.now());
        log('locked-unlock-failed');
        throw new SealedStoreError('WRONG_PHRASE', 'That passphrase is not right. Nothing was changed.');
      }
      throw e;
    }
  }

  #recordFail(doneAt: number): void {
    this.#failCount = Math.min(this.#failCount + 1, 10);
    const delayMs = Math.min(30_000, 1000 * (2 ** (this.#failCount - 1)));
    this.#nextAllowedAt = doneAt + delayMs;
  }

  entries(): LockedEntry[] {
    if (!this.#entries) throw new SealedStoreError('LOCKED', 'Your private notes are locked. Unlock them first.');
    this.#bumpIdle();
    return this.#entries.map(e => ({ ...e }));
  }

  put(label: unknown, value: unknown): LockedEntry {
    if (!this.#entries) throw new SealedStoreError('LOCKED', 'Your private notes are locked. Unlock them first.');
    const cleanLabel = String(label ?? '').replace(/[\r\n\x00-\x1f\x7f]/g, ' ').trim().slice(0, MAX_LABEL);
    const cleanValue = String(value ?? '').slice(0, MAX_VALUE);
    if (!cleanLabel) throw new SealedStoreError('BAD_INPUT', 'Give the note a name.');
    if (!cleanValue) throw new SealedStoreError('BAD_INPUT', 'The note is empty. Write something first.');
    const existingIdx = this.#entries.findIndex(e => e.label.toLowerCase() === cleanLabel.toLowerCase());
    if (existingIdx < 0 && this.#entries.length >= MAX_ENTRIES) {
      throw new SealedStoreError('FULL', `You can keep at most ${MAX_ENTRIES} private notes.`);
    }
    const entry: LockedEntry = {
      id: existingIdx >= 0 ? this.#entries[existingIdx].id : randomBytes(8).toString('hex'),
      label: cleanLabel,
      value: cleanValue,
      updatedAt: Date.now(),
    };
    if (existingIdx >= 0) this.#entries[existingIdx] = entry;
    else this.#entries.push(entry);
    this.#save();
    this.#bumpIdle();
    return { ...entry };
  }

  remove(id: string): boolean {
    if (!this.#entries) throw new SealedStoreError('LOCKED', 'Your private notes are locked. Unlock them first.');
    const idx = this.#entries.findIndex(e => e.id === id);
    if (idx < 0) return false;
    this.#entries.splice(idx, 1);
    this.#save();
    this.#bumpIdle();
    return true;
  }
}
