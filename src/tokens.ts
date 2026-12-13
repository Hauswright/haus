// Scoped tokens for the open API. Stored only as hashes. No token can ever carry a protected-zone power.
// Roadmap: open endpoints, T5, review fix 11 (who may issue which scopes).
import { randomSecret, sha256, intIn } from './ids.js';
import type { ActorKind, Role } from './policy.js';

export const SCOPES = [
  'read:channel', 'post:channel', 'read:own-space', 'write:own-space', 'read:general', 'post:general',
  'webhook:receive', 'media:upload',
] as const;
export type Scope = typeof SCOPES[number];

export interface Issuer { id: string; kind: ActorKind; role?: Role }
export interface TokenRecord {
  hash: string; subject: string; subjectKind: 'ai' | 'visitor-ai' | 'addon'; forUser?: string;
  scopes: Scope[]; channels: string[]; issuedBy: string; expiresAt: number; revoked: boolean;
}

export const MAX_TOKEN_TTL_MS = 30 * 24 * 3600 * 1000; // add-on tokens expire within 30 days; rotation is routine
// An AI's token is a task pass: minutes, renewed per task. A stolen one is worth little and dies fast
// (security suite: "cut and cell", principles 2, 3, 9).
export const MAX_AI_TOKEN_TTL_MS = 15 * 60 * 1000;
const MEMBER_AI_SCOPES: readonly Scope[] = ['read:channel', 'post:channel', 'read:own-space', 'write:own-space', 'media:upload'];
const VISITOR_SCOPES: readonly Scope[] = ['read:general', 'post:general'];
const ADDON_SCOPES: readonly Scope[] = ['read:channel', 'post:channel', 'webhook:receive', 'media:upload'];

export class TokenStore {
  #byHash = new Map<string, TokenRecord>();
  #frozen = new Map<string, { by: string; at: number }[]>(); // the kill switch: subjects that may hold no live token
  #owners = new Map<string, string>(); // an AI subject belongs to the first user who issued it a token, for good
  #readOnly = new Set<string>(); // isolated by the watchers: reads only, on old passes and new ones, until an admin clears it
  #gate: ((subject: string) => 'full' | 'read-only' | 'none') | undefined;
  #history: { subject: string; what: 'freeze' | 'lift' | 'read-only'; by: string; at: number }[] = [];

  // The room wires the watchers' lease in here once, so every request asks it: silent watchers mean reads only.
  setGate(gate: (subject: string) => 'full' | 'read-only' | 'none') {
    if (this.#gate) throw new Error('the gate is set once');
    this.#gate = gate;
  }
  isReadOnly(subject: string) { return this.#readOnly.has(subject); }

  // Read, don't write, after poison (owner, 2026-12-13: "for poisoned content the best defense is to read but not
  // write where we can"). Once an AI has read anything untrusted in a task, its passes work for reading only until its
  // own user (or an admin) taps to clear it; the room's wiring also clears it when the user signs a new task plan.
  // Meanwhile its writes become suggestions for that tap.
  #tainted = new Set<string>();
  isTainted(subject: string) { return this.#tainted.has(subject); }
  taintLine(): (subject: string, reason: string, now?: number) => void {
    return (subject, reason, now = Date.now()) => {
      if (typeof subject !== 'string' || subject.length === 0) throw new Error('name the subject');
      if (this.#tainted.has(subject)) return;
      this.#tainted.add(subject);
      this.#history.push({ subject, what: 'read-only', by: `taint:${String(reason).slice(0, 80)}`, at: now });
      if (this.#history.length > 10_000) this.#history.shift();
    };
  }
  clearTaint(by: Issuer, subject: string, now = Date.now()): boolean {
    if (by?.kind !== 'human' || typeof by.id !== 'string' || (by.role !== 'admin' && this.#owners.get(subject) !== by.id))
      throw new Error('only the AI\'s own user or an admin may clear it');
    if (!this.#tainted.delete(subject)) return false;
    this.#history.push({ subject, what: 'lift', by: by.id, at: now });
    return true;
  }
  clearReadOnly(by: Issuer, subject: string, now = Date.now()): boolean {
    if (by?.kind !== 'human' || by.role !== 'admin' || typeof by.id !== 'string') throw new Error('only an admin may clear read-only');
    if (!this.#readOnly.delete(subject)) return false;
    this.#history.push({ subject, what: 'lift', by: by.id, at: now });
    return true;
  }
  ownerOf(subject: string): string | undefined { return this.#owners.get(subject); }
  history() { return this.#history.map(h => ({ ...h })); }
  #note(subject: string, what: 'freeze' | 'lift' | 'read-only', by: string, at: number) {
    this.#history.push({ subject, what, by, at });
    if (this.#history.length > 10_000) this.#history.shift(); // the full record lives in the audit log
    if (what === 'freeze') { const l = this.#frozen.get(subject); if (l) { if (l.length < 20) l.push({ by, at }); } else this.#frozen.set(subject, [{ by, at }]); }
  }

  isFrozen(subject: string): boolean { return this.#frozen.has(subject); }

  // Kill switch: one tap cuts every token of one AI or add-on at once, and no new one can be issued until an admin
  // lifts it. The AI's own user or any admin may pull it; nobody else, and never an AI.
  freeze(by: Issuer, subject: string, now = Date.now()): number {
    if (by?.kind !== 'human' || typeof by.id !== 'string' || by.id.length === 0) throw new Error('only a named human may pull the kill switch');
    if (typeof subject !== 'string' || subject.length === 0) throw new Error('name the subject');
    const recs = [...this.#byHash.values()].filter(r => r.subject === subject);
    const owns = this.#owners.get(subject) === by.id;
    if (by.role !== 'admin' && !owns) throw new Error('only the AI\'s own user or an admin may freeze it');
    if (this.#frozen.has(subject)) return 0; // already stopped: nothing to add, nothing to grow
    this.#note(subject, 'freeze', by.id, now);
    let cut = 0;
    for (const r of recs) if (!r.revoked) { r.revoked = true; cut++; }
    return cut;
  }

  // The watchers' single-purpose line: it can only freeze, never lift, issue or read. The room hands it to the
  // watcher pair at start-up; nothing else in the watcher can touch the token store.
  killLine(): (subject: string, reason: string, now?: number) => number {
    return (subject, reason, now = Date.now()) => {
      if (typeof subject !== 'string' || subject.length === 0) throw new Error('name the subject');
      if (this.#frozen.has(subject)) return 0;
      this.#note(subject, 'freeze', `watchers:${String(reason).slice(0, 80)}`, now);
      let cut = 0;
      for (const r of this.#byHash.values()) if (r.subject === subject && !r.revoked) { r.revoked = true; cut++; }
      return cut;
    };
  }

  // The watchers' second line: isolation takes effect now, not at the next renewal. While the mark stands, every
  // pass of the subject, old or newly issued, works for reading only (verify checks it). It can't add, issue or lift.
  readOnlyLine(): (subject: string, reason: string, now?: number) => number {
    return (subject, reason, now = Date.now()) => {
      if (typeof subject !== 'string' || subject.length === 0) throw new Error('name the subject');
      this.#history.push({ subject, what: 'read-only', by: `watchers:${String(reason).slice(0, 80)}`, at: now });
      this.#readOnly.add(subject);
      return [...this.#byHash.values()].filter(r => r.subject === subject && !r.revoked).length;
    };
  }

  // Lifting is slower than pulling on purpose: admin only. Old tokens stay dead; new ones must be issued.
  unfreeze(by: Issuer, subject: string, now = Date.now()): boolean {
    if (by?.kind !== 'human' || by.role !== 'admin' || typeof by.id !== 'string') throw new Error('only an admin may lift a kill switch');
    if (!this.#frozen.delete(subject)) return false;
    this.#history.push({ subject, what: 'lift', by: by.id, at: now });
    return true;
  }

  issue(issuer: Issuer, req: { subject: string; subjectKind: TokenRecord['subjectKind']; forUser?: string; scopes: string[]; channels?: string[]; ttlMs?: number }, now = Date.now()): string {
    if (issuer?.kind !== 'human') throw new Error('only a human may issue tokens');
    if (!Array.isArray(req.scopes) || !req.scopes.every(x => typeof x === 'string')) throw new Error('scopes must be a list of names');
    const channels = req.channels ?? [];
    if (!Array.isArray(channels) || !channels.every(c => typeof c === 'string' && c.length > 0)) throw new Error('channels must be a list of names');
    for (const s of req.scopes) if (!(SCOPES as readonly string[]).includes(s)) throw new Error(`unknown or forbidden scope: ${s}`);
    const scopes = [...new Set(req.scopes)] as Scope[];
    if (req.subjectKind === 'addon') {
      if (issuer.role !== 'admin') throw new Error('only an admin installs add-ons');
      // An add-on acts for nobody: no one's own space, no general thread, and its name can't pass for a person's.
      if (typeof req.subject !== 'string' || !/^addon:[a-z0-9-]{1,40}$/.test(req.subject)) throw new Error('an add-on subject is addon:<name>');
      if (req.forUser !== undefined) throw new Error('an add-on token acts for no user');
      for (const s of scopes) if (!ADDON_SCOPES.includes(s)) throw new Error(`an add-on may not hold ${s}`);
    } else if (req.subjectKind === 'ai') {
      // Only the user issues their own AI's token, admins included: an AI acts only for its own user.
      if (!req.forUser || req.forUser !== issuer.id) throw new Error('a token for an AI is issued only by its own user');
      for (const s of scopes) if (!MEMBER_AI_SCOPES.includes(s)) throw new Error(`an AI token may not hold ${s}`);
    } else if (req.subjectKind === 'visitor-ai') {
      if (!req.forUser || req.forUser !== issuer.id) throw new Error('a visitor AI token is issued by its own user');
      for (const s of scopes) if (!VISITOR_SCOPES.includes(s)) throw new Error(`a visitor AI may hold only general-thread scopes, not ${s}`);
    } else throw new Error('unknown subject kind');
    if (this.#frozen.has(req.subject)) throw new Error('this subject is frozen; an admin must lift it first');
    if (req.subjectKind !== 'addon') {
      if (typeof req.subject !== 'string' || req.subject.length === 0 || req.subject.toLowerCase().startsWith('addon:')) throw new Error('an AI subject cannot pass for an add-on');
      const owner = this.#owners.get(req.subject);
      if (owner !== undefined && owner !== req.forUser) throw new Error('this AI belongs to another user');
    }
    const max = req.subjectKind === 'addon' ? MAX_TOKEN_TTL_MS : MAX_AI_TOKEN_TTL_MS;
    if (req.ttlMs !== undefined && !(Number.isInteger(req.ttlMs) && req.ttlMs >= 1 && req.ttlMs <= max)) throw new Error(`ttl must be 1..${max} ms`);
    const ttl = intIn(req.ttlMs, 1, max, max);
    if (this.#byHash.size >= 1000) for (const [h, r] of this.#byHash) if (now >= r.expiresAt) this.#byHash.delete(h); // dead passes go
    const secret = randomSecret();
    this.#byHash.set(sha256(secret), {
      hash: sha256(secret), subject: req.subject, subjectKind: req.subjectKind, forUser: req.forUser, scopes,
      channels: [...channels], issuedBy: issuer.id, expiresAt: now + ttl, revoked: false,
    });
    if (req.subjectKind !== 'addon' && req.forUser) this.#owners.set(req.subject, req.forUser);
    return secret; // shown once; only the hash is kept
  }

  verify(secret: string, need: Scope, channel?: string, now = Date.now()): TokenRecord | null {
    if (typeof secret !== 'string' || secret.length < 20) return null;
    const rec = this.#byHash.get(sha256(secret)); // lookup by hash: no secret comparison to time
    if (!rec || rec.revoked || this.#frozen.has(rec.subject) || now >= rec.expiresAt || !rec.scopes.includes(need)) return null;
    // A channel scope always needs the channel named; a route that forgets it gets nothing.
    if (need.endsWith(':channel') && (typeof channel !== 'string' || !rec.channels.includes(channel))) return null;
    const lease = this.#gate ? this.#gate(rec.subject) : 'read-only'; // no watchers wired = reads only
    if (lease === 'none') return null;
    if (!need.startsWith('read:') && (lease !== 'full' || this.#readOnly.has(rec.subject) || this.#tainted.has(rec.subject))) return null;
    return rec;
  }

  revoke(secret: string): boolean {
    if (typeof secret !== 'string') return false;
    const rec = this.#byHash.get(sha256(secret));
    if (!rec) return false;
    rec.revoked = true;
    return true;
  }
}
