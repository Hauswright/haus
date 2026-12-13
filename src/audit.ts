// The audit log: append-only, each entry hashes the one before (a chain). Admin devices keep signed checkpoints of
// the latest hash, so a host or root user can't quietly rewrite history (review fix 12).
import { sign, verify, type KeyObject } from 'node:crypto';
import { sha256, canonical } from './ids.js';

export interface Entry { seq: number; at: number; actor: string; action: string; detail: Record<string, unknown>; prev: string; hash: string }
const GENESIS = '0'.repeat(64);

export class AuditLog {
  #entries: Entry[] = [];
  append(actor: string, action: string, detail: Record<string, unknown> = {}, at = Date.now()): Entry {
    const prev = this.#entries.at(-1)?.hash ?? GENESIS;
    const seq = this.#entries.length;
    const copy = JSON.parse(canonical(detail)) as Record<string, unknown>; // throws on anything that isn't plain JSON
    const hash = sha256(canonical({ seq, at, actor, action, detail: copy, prev }));
    const e = Object.freeze({ seq, at, actor, action, detail: copy, prev, hash });
    this.#entries.push(e);
    return { ...e, detail: structuredClone(copy) }; // the caller gets a copy, never the stored entry
  }
  entries(): readonly Entry[] { return this.#entries.map(e => ({ ...e, detail: structuredClone(e.detail) })); }
  head(): { seq: number; hash: string } { const e = this.#entries.at(-1); return { seq: e?.seq ?? -1, hash: e?.hash ?? GENESIS }; }
}

export function verifyChain(entries: readonly Entry[]): { ok: boolean; brokenAt?: number } {
  let prev = GENESIS;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    let want: string;
    try { want = sha256(canonical({ seq: e.seq, at: e.at, actor: e.actor, action: e.action, detail: e.detail, prev })); }
    catch { return { ok: false, brokenAt: i }; }
    if (e.seq !== i || e.prev !== prev || e.hash !== want) return { ok: false, brokenAt: i };
    prev = e.hash;
  }
  return { ok: true };
}

export interface Checkpoint { seq: number; hash: string; sig: string }
export function checkpoint(head: { seq: number; hash: string }, adminKey: KeyObject): Checkpoint {
  return { ...head, sig: sign(null, Buffer.from(`haus-audit:${head.seq}:${head.hash}`), adminKey).toString('base64') };
}
// A checkpoint held on an admin device must still match the log's entry at that position.
export function checkCheckpoint(entries: readonly Entry[], cp: Checkpoint, adminPub: KeyObject): boolean {
  if (!verify(null, Buffer.from(`haus-audit:${cp.seq}:${cp.hash}`), adminPub, Buffer.from(cp.sig, 'base64'))) return false;
  return cp.seq < 0 ? true : entries[cp.seq]?.hash === cp.hash && verifyChain(entries.slice(0, cp.seq + 1)).ok;
}
