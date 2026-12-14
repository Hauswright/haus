// The deploy gate (T16, review fixes 1 and 13). Runs as its own small program under its own OS user, outside the
// code the AIs edit. Given the full new build and the running one, it hashes the build itself, works out which paths
// changed and whether any is protected, and deploys only with a human admin's signature over exactly that build, for
// this install, used once (nonces kept on disk), before a short expiry. The room server can ask; it cannot grant.
import { verify, type KeyObject } from 'node:crypto';
import { openSync, writeSync, fsyncSync, closeSync, mkdirSync, constants } from 'node:fs';
import { join } from 'node:path';
import { posix } from 'node:path';
import { sha256, canonical } from './ids.js';

export type Build = ReadonlyMap<string, Buffer>; // path -> file bytes
export interface Approval { installId: string; buildHash: string; nonce: string; expiresAt: number; admin: string; touchesProtected: boolean; sig: string }
export const MAX_APPROVAL_LIFE_MS = 15 * 60 * 1000;

const WIN_DOS_DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

// Paths are compared in one normal form: forward slashes, no ./ or //, lower case. Anything that leaves the build
// root or is absolute counts as protected.
export function normalisePath(p: string): string | null {
  const raw = String(p).normalize('NFC');
  if (raw.includes(':') || raw.includes('\0')) return null; // drive letters, Windows streams (x::$DATA)
  let n = posix.normalize(raw.replace(/\\/g, '/')).replace(/^(\.\/)+/, '').toLowerCase();
  n = n.split('/').map(seg => seg.replace(/[. ]+$/, '')).join('/'); // Windows ignores trailing dots and spaces
  if (n.startsWith('/') || n.startsWith('..') || n.split('/').some(seg => seg === '' || seg === '..' || WIN_DOS_DEVICE.test(seg))) return null;
  return n;
}

// Protected by default: everything except the UI folders below. A new file elsewhere is protected until moved.
export const UNPROTECTED_PREFIXES = ['src/client/', 'src/ui/', 'assets/', 'docs/'];
export function isProtectedPath(p: string): boolean {
  const n = normalisePath(p);
  return n === null || !UNPROTECTED_PREFIXES.some(pre => n.startsWith(pre));
}

export function buildHash(b: Build): string {
  const list = [...b.entries()].map(([p, bytes]) => [normalisePath(p) ?? `!${p}`, sha256(bytes)]).sort((x, y) => (x[0] < y[0] ? -1 : 1));
  return sha256(canonical(list));
}

export function changedPaths(prev: Build, next: Build): string[] {
  const out = new Set<string>();
  for (const [p, bytes] of next) { const old = prev.get(p); if (!old || !old.equals(bytes)) out.add(p); }
  for (const p of prev.keys()) if (!next.has(p)) out.add(p);
  return [...out];
}

export function approvalPayload(a: Omit<Approval, 'sig'>): Buffer {
  return Buffer.from('haus-deploy:' + canonical({ installId: a.installId, buildHash: a.buildHash, nonce: a.nonce, expiresAt: a.expiresAt, admin: a.admin, touchesProtected: a.touchesProtected }));
}

// Claiming a nonce is one atomic step: true the first time, false ever after, across restarts and parallel processes.
export interface NonceStore { claim(n: string): boolean }
export class FileNonceStore implements NonceStore {
  constructor(private dir: string) { mkdirSync(dir, { recursive: true }); }
  claim(n: string): boolean {
    let fd: number;
    try { fd = openSync(join(this.dir, sha256(n)), 'wx'); } catch { return false; } // exists: already used
    try { writeSync(fd, n); fsyncSync(fd); } finally { closeSync(fd); }
    // Sync the folder too on POSIX, so the new file's entry survives a power cut (Windows refuses O_RDONLY on directories).
    if (process.platform !== 'win32') {
      try {
        const dfd = openSync(this.dir, constants.O_RDONLY);
        try { fsyncSync(dfd); } finally { closeSync(dfd); }
      } catch { /* ignore filesystems without directory fsync */ }
    }
    return true;
  }
}
export class MemoryNonceStore implements NonceStore { #s = new Set<string>(); claim(n: string) { if (this.#s.has(n)) return false; this.#s.add(n); return true; } }

// A build may not hold two paths that mean the same file (case or form): which one lands would be undefined.
export function duplicatePaths(b: Build): string[] {
  const seen = new Map<string, string>(); const dup: string[] = [];
  for (const p of b.keys()) { const n = normalisePath(p) ?? `!${p}`; if (seen.has(n)) dup.push(p); else seen.set(n, p); }
  return dup;
}

export class Deployer {
  #admins: ReadonlyMap<string, KeyObject>;
  constructor(adminKeys: Map<string, KeyObject>, private installId: string, private nonces: NonceStore) { this.#admins = new Map(adminKeys); }

  check(running: Build, next: Build, a: Approval, now = Date.now()): { ok: boolean; reason: string; changed?: string[] } {
    const key = this.#admins.get(a?.admin);
    if (!key) return { ok: false, reason: 'not an admin key' };
    if (a.installId !== this.installId) return { ok: false, reason: 'approval is for another install' };
    if (buildHash(next) !== a.buildHash) return { ok: false, reason: 'build does not match the approved hash' };
    if (typeof a.expiresAt !== 'number' || !(now < a.expiresAt) || a.expiresAt - now > MAX_APPROVAL_LIFE_MS) return { ok: false, reason: 'approval expired or too long-lived' };
    if (typeof a.nonce !== 'string' || a.nonce.length < 16 || /\s/.test(a.nonce)) return { ok: false, reason: 'bad nonce' };
    if (duplicatePaths(next).length) return { ok: false, reason: 'build has two paths for the same file' };
    const changed = changedPaths(running, next);
    const prot = changed.some(isProtectedPath);
    if (prot && a.touchesProtected !== true) return { ok: false, reason: 'build touches the protected zone, approval did not say so' };
    const { sig, ...rest } = a;
    let good = false;
    try { good = verify(null, approvalPayload(rest), key, Buffer.from(String(sig), 'base64')); } catch { good = false; }
    if (!good) return { ok: false, reason: 'bad signature' };
    if (!this.nonces.claim(a.nonce)) return { ok: false, reason: 'approval already used' };
    return { ok: true, reason: 'approved', changed };
  }
}
