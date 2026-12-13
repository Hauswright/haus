// The watchers ("Overseer", owner's idea; haus/SECURITY-SUITE.md). Two watchers of different design:
//   A, the plan watcher: rules only. Each AI task carries a plan its own user signed; anything outside it is wrong.
//   B, the rate watcher: statistics only. Bursts and sweeps of never-seen things against the AI's own past.
// Each has its OWN bait list (names nobody honest touches) and, when deployed, its OWN feed (A reads the server's
// chained audit log, B the key broker's and network counters), so one forged feed can't trip both.
// Either watcher may isolate an AI: at once, its passes drop to read-only (reversible by an admin). A cut (the kill
// line: freeze every pass) needs BOTH to vote cut. No chat model decides anything here.
// Times come from the server's clock, never from the feed. Watchers silent = every lease read-only.
import { sign, verify, createHash, type KeyObject } from 'node:crypto';
import { canonical } from './ids.js';

export interface Plan {
  subject: string; task: string; forUser: string; issuedAt: number; expiresAt: number;
  verbs: string[]; things: string[]; // a thing matches an exact name or a folder ending in '/'
  maxActions: number; maxSpendCents: number;
}
export interface SignedPlan { plan: Plan; sig: string }
export interface Act { subject: string; verb: string; thing: string; spendCents: number; at: number }
export type Vote = 'ok' | 'isolate' | 'cut';
export type Lease = 'full' | 'read-only' | 'none';
type Line = (subject: string, reason: string, now?: number) => number;

const planBytes = (p: Plan) => Buffer.from('haus-plan:' + canonical(p));
export function signPlan(plan: Plan, userKey: KeyObject): SignedPlan {
  return { plan: structuredClone(plan), sig: sign(null, planBytes(plan), userKey).toString('base64') };
}

// One spelling per thing: NFKC, lower case, '/'-separated plain parts. No '..', '.', empty parts, edge spaces,
// backslashes or control characters. Anything else is not a name, and an act on it is stopped.
export function normThing(x: unknown, folder = false): string | null {
  if (typeof x !== 'string' || x.length === 0 || x.length > 512) return null;
  const s = x.normalize('NFKC').toLowerCase();
  if (s !== s.trim() || /[\p{Cc}\p{Cf}\\]/u.test(s)) return null;
  const body = folder && s.endsWith('/') ? s.slice(0, -1) : s;
  const parts = body.split('/');
  if (parts.some(p => p === '' || p === '.' || p === '..' || p !== p.trim())) return null;
  return s;
}
const allows = (list: readonly string[], thing: string) =>
  list.some(x => x === thing || (x.endsWith('/') && thing.startsWith(x)));
const okInt = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0;

export class Bait {
  #names = new Set<string>();
  add(name: string) { const n = normThing(name); if (!n) throw new Error('bait needs a plain name'); this.#names.add(n); }
  hit(thing: string) { return this.#names.has(thing); }
  // Bait sits among real files, so a folder in a plan may cover it; naming a bait outright is refused.
  named(things: readonly string[]) { return things.some(t => this.#names.has(t)); }
}

export const OUTSIDE_CUT = 5; // acts outside the plan in one task before A votes cut
// Watcher A: does this act match the task's signed plan?
export class PlanWatcher {
  #plans = new Map<string, { p: Plan; hash: string }>();
  #used = new Map<string, { n: number; cents: number; outside: number }>();
  constructor(private bait: Bait, private userKeys: (user: string) => KeyObject | undefined,
              private ownerOf: (subject: string) => string | undefined) {}
  file(sp: SignedPlan, now: number): boolean {
    let p: Plan;
    try { p = structuredClone(sp?.plan); } catch { return false; } // one copy: what is checked is what is kept
    if (!p || typeof p !== 'object' || typeof p.subject !== 'string' || typeof p.task !== 'string' || typeof sp.sig !== 'string') return false;
    if (!okInt(p.issuedAt) || !okInt(p.expiresAt) || !okInt(p.maxActions) || !okInt(p.maxSpendCents)) return false;
    if (!Array.isArray(p.verbs) || !p.verbs.every(v => typeof v === 'string' && v.length > 0)) return false;
    if (!Array.isArray(p.things) || !p.things.every(t => normThing(t, true) === t)) return false;
    if (this.ownerOf(p.subject) !== p.forUser) return false; // only an AI's own user plans for it
    const key = this.userKeys(p.forUser);
    let ok = false; try { ok = !!key && verify(null, planBytes(p), key, Buffer.from(sp.sig, 'base64')); } catch { ok = false; }
    if (!ok || now >= p.expiresAt || p.issuedAt > now || this.bait.named(p.things)) return false;
    const hash = createHash('sha256').update(planBytes(p)).digest('hex');
    const cur = this.#plans.get(p.subject);
    if (cur?.hash === hash) return true;                    // filed again: counters keep running
    if (cur && p.issuedAt <= cur.p.issuedAt) return false;   // an older or same-age plan can't replace a newer one
    this.#plans.set(p.subject, { p, hash }); this.#used.set(p.subject, { n: 0, cents: 0, outside: 0 });
    return true;
  }
  see(a: Act, thing: string): Vote {
    if (this.bait.hit(thing)) return 'cut';
    const cur = this.#plans.get(a.subject);
    let u = this.#used.get(a.subject);
    if (!u) this.#used.set(a.subject, u = { n: 0, cents: 0, outside: 0 });
    if (!cur || a.at >= cur.p.expiresAt || !cur.p.verbs.includes(a.verb) || !allows(cur.p.things, thing)) {
      return ++u.outside >= OUTSIDE_CUT ? 'cut' : 'isolate';
    }
    u.n++; u.cents += a.spendCents;
    if (u.n > cur.p.maxActions * 2 || u.cents > cur.p.maxSpendCents * 2) return 'cut'; // far past what was signed
    if (u.n > cur.p.maxActions || u.cents > cur.p.maxSpendCents) return 'isolate';
    return 'ok';
  }
}

export const RATE_WINDOW_MS = 60_000;
export const RATE_FLOOR = 30;      // acts per window always allowed, so a quiet AI's first busy task isn't an alarm
export const RATE_FACTOR = 5;      // more than 5x its usual busy window is a burst
export const RATE_GROWTH = 1.5;    // the usual rate may grow at most 1.5x per window, so it can't be ramped up fast
export const RATE_CEILING = 600;   // no AI is ever usual above 10 acts a second
export const NEW_THINGS_MAX = 20;  // never-seen things per window before it looks like a sweep
export const CUT_OF_LAST = [3, 5]; // B votes cut when 3 of the last 5 windows were over the line
export const SEEN_MAX = 5000;      // memory per AI is bounded; the oldest names are forgotten first
// Watcher B: is this AI acting far outside its own past rate, or touching a flood of things it never touched?
export class RateWatcher {
  #s = new Map<string, { start: number; n: number; fresh: number; usual: number; seen: Set<string>; last: boolean[] }>();
  constructor(private bait: Bait) {}
  #over(s: { n: number; fresh: number; usual: number }) {
    return s.n > Math.max(RATE_FLOOR, s.usual * RATE_FACTOR) || s.fresh > NEW_THINGS_MAX;
  }
  see(a: Act, thing: string): Vote {
    if (this.bait.hit(thing)) return 'cut';
    let s = this.#s.get(a.subject);
    if (!s) this.#s.set(a.subject, s = { start: a.at, n: 0, fresh: 0, usual: 0, seen: new Set(), last: [] });
    const gap = Math.floor((a.at - s.start) / RATE_WINDOW_MS);
    if (gap > 0) { // close the window that ended, then count any empty windows after it as quiet
      const over = this.#over(s);
      const push = (v: boolean) => { s!.last.push(v); if (s!.last.length > CUT_OF_LAST[1]) s!.last.shift(); };
      push(over);
      if (!over) s.usual = Math.min(Math.max(s.usual * 0.9, s.n), Math.max(RATE_FLOOR, s.usual) * RATE_GROWTH, RATE_CEILING);
      for (let i = 1; i < Math.min(gap, CUT_OF_LAST[1] + 1); i++) push(false);
      s.usual *= 0.9 ** Math.min(gap - 1, 100);
      s.start += gap * RATE_WINDOW_MS; s.n = 0; s.fresh = 0;
    }
    s.n++;
    if (!s.seen.has(thing)) {
      s.fresh++; s.seen.add(thing);
      if (s.seen.size > SEEN_MAX) s.seen.delete(s.seen.values().next().value as string);
    }
    const over = this.#over(s);
    if (over && s.last.filter(Boolean).length + 1 >= CUT_OF_LAST[0]) return 'cut';
    return over ? 'isolate' : 'ok';
  }
  forgive(subject: string) { const s = this.#s.get(subject); if (s) s.last = []; }
}

export const HEARTBEAT_MS = 60_000;
export const MAX_SKEW_MS = 5_000; // a feed's act may be at most this far from the server clock
// The pair. Holds two narrow lines (read-only, freeze) and decides leases. Lifting is a human admin's tap.
export class Watchers {
  #isolated = new Map<string, string>(); #cut = new Set<string>();
  #votes = new Map<string, { a?: string; b?: string }>(); #beat = { a: -Infinity, b: -Infinity };
  constructor(private a: PlanWatcher, private b: RateWatcher,
              private lines: { readOnly: Line; kill: Line }, private clock: () => number) {}
  // Each feed reaches its own watcher. `only` delivers an act to one watcher (in production each feed calls this).
  see(raw: Act, only?: 'a' | 'b'): { a?: Vote; b?: Vote } {
    const now = this.clock();
    const subject = typeof raw?.subject === 'string' && raw.subject.length > 0 ? raw.subject : null;
    if (!subject) return {}; // nothing to act on; a feed sending this is itself broken (the heartbeat stays put)
    const r: { a?: Vote; b?: Vote } = {};
    const thing = normThing(raw.thing);
    const good = thing !== null && typeof raw.verb === 'string' && Number.isFinite(raw.at) && Math.abs(raw.at - now) <= MAX_SKEW_MS
      && Number.isFinite(raw.spendCents) && raw.spendCents >= 0;
    const act: Act = { subject, verb: String(raw.verb), thing: thing ?? '', spendCents: good ? raw.spendCents : 0, at: now };
    for (const w of ['a', 'b'] as const) {
      if (only && only !== w) continue;
      let v: Vote;
      try { v = good ? (w === 'a' ? this.a.see(act, thing!) : this.b.see(act, thing!)) : 'isolate'; } catch { v = 'isolate'; }
      r[w] = v;
      this.#beat[w] = Math.max(this.#beat[w], now);
    }
    const votes = this.#votes.get(subject) ?? {};
    if (r.a === 'cut') votes.a = `${act.verb} ${act.thing}`;
    if (r.b === 'cut') votes.b = `${act.verb} ${act.thing}`;
    this.#votes.set(subject, votes);
    if ((r.a && r.a !== 'ok') || (r.b && r.b !== 'ok')) {
      if (!this.#isolated.has(subject)) {
        this.#isolated.set(subject, `${r.a ?? '-'}/${r.b ?? '-'} ${act.verb} ${act.thing}`);
        this.lines.readOnly(subject, 'isolated', now);
      }
    }
    if (votes.a && votes.b && !this.#cut.has(subject)) { this.#cut.add(subject); this.lines.kill(subject, `A:${votes.a} B:${votes.b}`, now); }
    return r;
  }
  heartbeat(which: 'a' | 'b') { this.#beat[which] = Math.max(this.#beat[which], this.clock()); }
  lease(subject: string): Lease {
    const now = this.clock();
    if (this.#cut.has(subject)) return 'none';
    if (now - this.#beat.a > HEARTBEAT_MS || now - this.#beat.b > HEARTBEAT_MS) return 'read-only'; // watchers silent
    return this.#isolated.has(subject) ? 'read-only' : 'full';
  }
  why(subject: string) { return this.#isolated.get(subject); }
  #admin(by: { kind: string; role?: string } | undefined) {
    if (by?.kind !== 'human' || by.role !== 'admin') throw new Error('only an admin may lift what the watchers did');
  }
  // Lifts an isolation (and B's memory of the bad windows). A cut AI stays cut: that is uncut's job.
  release(by: { kind: string; role?: string } | undefined, subject: string): boolean {
    this.#admin(by);
    if (this.#cut.has(subject)) return false;
    this.#votes.delete(subject); this.b.forgive(subject);
    return this.#isolated.delete(subject);
  }
  // After a cut, an admin lifts the token freeze (TokenStore.unfreeze) and this, both by hand.
  uncut(by: { kind: string; role?: string } | undefined, subject: string): boolean {
    this.#admin(by);
    if (!this.#cut.delete(subject)) return false;
    this.#votes.delete(subject); this.#isolated.delete(subject); this.b.forgive(subject);
    return true;
  }
}
