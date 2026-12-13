// The audit log: append-only, each entry hashes the one before (a chain). Admin devices keep signed checkpoints of
// the latest hash, so a host or root user can't quietly rewrite history (review fix 12).
import { sign, verify, type KeyObject } from 'node:crypto';
import { sha256, canonical, randomSecret } from './ids.js';

// Users control their own data (owner, 2026-12-13): the person a record is about (or an admin) can delete its details.
// The chain hashes a salted hash of the details, not the details, so deleting them leaves a stub that still checks:
// who acted, what kind of action, when, and that the details were removed (by whom, when). The salt goes with the
// details, so a deleted small value can't be guessed back from its hash.
export interface Entry {
  seq: number; at: number; actor: string; action: string; about?: string;
  detail?: Record<string, unknown>; salt?: string; detailHash: string; prev: string; hash: string;
  removed?: { by: string; at: number };
}
const GENESIS = '0'.repeat(64);
const detailHashOf = (salt: string, detail: Record<string, unknown>) => sha256(salt + ':' + canonical(detail));
const entryHash = (e: { seq: number; at: number; actor: string; action: string; about?: string; detailHash: string; prev: string }) =>
  sha256(canonical({ seq: e.seq, at: e.at, actor: e.actor, action: e.action, about: e.about ?? null, detailHash: e.detailHash, prev: e.prev }));
const copyOut = (e: Entry): Entry => ({ ...e, detail: e.detail === undefined ? undefined : structuredClone(e.detail), removed: e.removed && { ...e.removed } });

export class AuditLog {
  #entries: Entry[] = [];
  append(actor: string, action: string, detail: Record<string, unknown> = {}, at = Date.now(), about?: string): Entry {
    const prev = this.#entries.at(-1)?.hash ?? GENESIS;
    const seq = this.#entries.length;
    const copy = JSON.parse(canonical(detail)) as Record<string, unknown>; // throws on anything that isn't plain JSON
    const salt = randomSecret(16);
    const base = { seq, at, actor, action, about, detailHash: detailHashOf(salt, copy), prev };
    const e: Entry = Object.freeze({ ...base, detail: copy, salt, hash: entryHash(base) });
    this.#entries.push(e);
    return copyOut(e); // the caller gets a copy, never the stored entry
  }
  // Delete a record's details. Only the person it is about, or an admin; the stub stays, and the removal is itself logged.
  remove(seq: number, by: { id: string; kind: string; role?: string }, at = Date.now()): boolean {
    const e = this.#entries[seq];
    if (!e || e.detail === undefined) return false;
    if (by?.kind !== 'human' || typeof by.id !== 'string' || (by.role !== 'admin' && e.about !== by.id)) throw new Error('only the person a record is about, or an admin, may delete its details');
    const { detail: _d, salt: _s, ...stub } = e;
    this.#entries[seq] = Object.freeze({ ...stub, removed: { by: by.id, at } });
    this.append(by.id, 'removed-details', { seq }, at, e.about);
    return true;
  }
  entries(): readonly Entry[] { return this.#entries.map(copyOut); }
  head(): { seq: number; hash: string } { const e = this.#entries.at(-1); return { seq: e?.seq ?? -1, hash: e?.hash ?? GENESIS }; }
}

export function verifyChain(entries: readonly Entry[]): { ok: boolean; brokenAt?: number } {
  let prev = GENESIS;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    try {
      if (e.seq !== i || e.prev !== prev || e.hash !== entryHash({ ...e, prev })) return { ok: false, brokenAt: i };
      if (e.detail !== undefined) { if (typeof e.salt !== 'string' || detailHashOf(e.salt, e.detail) !== e.detailHash) return { ok: false, brokenAt: i }; }
      else if (!e.removed) return { ok: false, brokenAt: i }; // details may be missing only where a removal is recorded
    } catch { return { ok: false, brokenAt: i }; }
    prev = e.hash;
  }
  // Each removal must be backed by a later, chained 'removed-details' entry naming it (so a host can't strip details quietly).
  const logged = new Set(entries.filter(e => e.action === 'removed-details' && typeof e.detail?.seq === 'number').map(e => e.detail!.seq as number));
  for (const e of entries) if (e.removed && !logged.has(e.seq)) return { ok: false, brokenAt: e.seq };
  return { ok: true };
}

export interface Checkpoint { seq: number; hash: string; sig: string }
export function checkpoint(head: { seq: number; hash: string }, adminKey: KeyObject): Checkpoint {
  return { ...head, sig: sign(null, Buffer.from(`haus-audit:${head.seq}:${head.hash}`), adminKey).toString('base64') };
}
// A checkpoint held on an admin device must still match the log's entry at that position.
export function checkCheckpoint(entries: readonly Entry[], cp: Checkpoint, adminPub: KeyObject): boolean {
  if (!verify(null, Buffer.from(`haus-audit:${cp.seq}:${cp.hash}`), adminPub, Buffer.from(cp.sig, 'base64'))) return false;
  return cp.seq < 0 ? true : entries[cp.seq]?.hash === cp.hash && verifyChain(entries).ok; // whole chain: removals are backed by later entries
}
