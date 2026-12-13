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
  const s = x.normalize('NFKC').toLowerCase().normalize('NFKC');
  if (s !== s.trim() || /[\p{Cc}\p{Cf}\p{Co}\p{Default_Ignorable_Code_Point}\\]/u.test(s)) return null;
  const body = folder && s.endsWith('/') ? s.slice(0, -1) : s;
  const parts = body.split('/');
  if (parts.some(p => p === '' || p === '.' || p === '..' || p !== p.trim())) return null;
  return s;
}
// Only for the bait check on a name that failed normThing: the most forgiving reading a server might make of it.
export function lenientThing(x: unknown): string {
  let s = typeof x === 'string' ? x : '';
  s = s.normalize('NFKC').toLowerCase().normalize('NFKC').replace(/[\p{Cc}\p{Cf}\p{Co}\p{Default_Ignorable_Code_Point}\s]/gu, '').replace(/\\/g, '/');
  const out: string[] = [];
  for (const part of s.split('/')) { if (part === '' || part === '.') continue; if (part === '..') out.pop(); else out.push(part); }
  return out.join('/');
}
const allows = (list: readonly string[], thing: string) =>
  list.some(x => x === thing || (x.endsWith('/') && thing.startsWith(x)));
const okInt = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0;

export class Bait {
  #names = new Set<string>();
  add(name: string) { const n = normThing(name); if (!n) throw new Error('bait needs a plain name'); this.#names.add(n); }
  // A folder that holds bait counts as the bait: copying or listing it touches the trap too.
  hit(thing: string) {
    if (this.#names.has(thing)) return true;
    const pre = thing.endsWith('/') ? thing : thing + '/';
    for (const b of this.#names) if (b.startsWith(pre)) return true;
    return false;
  }
  // Bait sits among real files, so a folder in a plan (ending '/') may cover it; naming a bait, or a plain
  // name for a folder holding one, is refused.
  named(things: readonly string[]) { return things.some(t => !t.endsWith('/') && this.hit(t)); }
}

export const OUTSIDE_CUT = 5;            // acts outside any plan within an hour before A votes cut
export const OUTSIDE_WINDOW_MS = 3_600_000;
// Watcher A: does this act match the task's signed plan?
export class PlanWatcher {
  #plans = new Map<string, { p: Plan; hash: string }>();
  #used = new Map<string, { n: number; cents: number }>();
  #outside = new Map<string, number[]>(); // per AI, kept across plans: a new plan doesn't wipe the record
  constructor(readonly bait: Bait, private userKeys: (user: string) => KeyObject | undefined,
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
    this.#plans.set(p.subject, { p, hash }); this.#used.set(p.subject, { n: 0, cents: 0 });
    return true;
  }
  outside(subject: string, at: number): Vote {
    const list = (this.#outside.get(subject) ?? []).filter(t => at - t < OUTSIDE_WINDOW_MS).slice(-OUTSIDE_CUT);
    list.push(at); this.#outside.set(subject, list);
    return list.length >= OUTSIDE_CUT ? 'cut' : 'isolate';
  }
  see(a: Act, thing: string): Vote {
    if (this.bait.hit(thing)) return 'cut';
    const cur = this.#plans.get(a.subject);
    let u = this.#used.get(a.subject);
    if (!u) this.#used.set(a.subject, u = { n: 0, cents: 0 });
    if (!cur || a.at >= cur.p.expiresAt || !cur.p.verbs.includes(a.verb) || !allows(cur.p.things, thing)) return this.outside(a.subject, a.at);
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
  constructor(readonly bait: Bait) {}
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
      const push = (v: boolean) => { s!.last.push(v); if (s!.last.length > CUT_OF_LAST[1] - 1) s!.last.shift(); }; // + the open window = 5
      push(over);
      if (!over) s.usual = Math.min(Math.max(s.usual * 0.9, s.n), Math.max(RATE_FLOOR, s.usual) * RATE_GROWTH, RATE_CEILING);
      for (let i = 1; i < Math.min(gap, CUT_OF_LAST[1]); i++) push(false);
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
export const MAX_SKEW_MS = 5_000;       // a feed's act may be at most this far from the server clock
export const VOTE_WINDOW_MS = 600_000;
export const UNTRUSTED_DEFAULT: readonly string[] = ['general/', 'web/', 'uploads/', 'visitors/', 'inbox/'];  // both cut votes must fall within 10 minutes of each other
// The pair. Holds two narrow lines (read-only, freeze) and decides leases. Lifting is a human admin's tap.
export class Watchers {
  #isolated = new Map<string, string>(); #cut = new Set<string>();
  #votes = new Map<string, { a?: { why: string; at: number }; b?: { why: string; at: number } }>(); #beat = { a: -Infinity, b: -Infinity };
  // untrusted: where poison can come from (other people's messages, the general thread, the web, uploads).
  constructor(private a: PlanWatcher, private b: RateWatcher,
              private lines: { readOnly: Line; kill: Line; taint?: (s: string, why: string, now?: number) => void },
              private clock: () => number, private known: (subject: string) => boolean,
              private untrusted: readonly string[] = UNTRUSTED_DEFAULT) {}
  // Each feed calls with its own name: 'a' is the audit-log feed, 'b' the broker and network counters.
  see(feed: 'a' | 'b', raw: Act): Vote | undefined {
    if (feed !== 'a' && feed !== 'b') throw new Error('name the feed');
    const now = this.clock();
    let r0: { subject: unknown; verb: unknown; thing: unknown; spendCents: unknown; at: unknown };
    try { r0 = { subject: raw?.subject, verb: raw?.verb, thing: raw?.thing, spendCents: raw?.spendCents, at: raw?.at }; }
    catch { return undefined; } // each field is read once; what is checked is what is used
    const subject = typeof r0.subject === 'string' ? r0.subject : '';
    if (!subject || !this.known(subject)) return undefined; // no state for names that hold no pass (bounded memory)
    this.#beat[feed] = now; // the latest beat, not the highest: a clock set ahead then back can't latch it on
    const thing = normThing(r0.thing);
    const verb = typeof r0.verb === 'string' ? r0.verb : '';
    const good = thing !== null && verb !== '' && typeof r0.at === 'number' && Number.isFinite(r0.at) && Math.abs((r0.at as number) - now) <= MAX_SKEW_MS
      && typeof r0.spendCents === 'number' && Number.isFinite(r0.spendCents) && (r0.spendCents as number) >= 0;
    const act: Act = { subject, verb, thing: thing ?? '', spendCents: good ? r0.spendCents as number : 0, at: now };
    const w = feed === 'a' ? this.a : this.b;
    let v: Vote;
    try {
      // Feed A (the audit log) marks taint: an AI that read untrusted content writes nothing more this task.
      if (good && feed === 'a' && this.lines.taint && this.untrusted.some(u => thing === u.slice(0, -1) || thing!.startsWith(u)))
        this.lines.taint(subject, `${verb.slice(0, 20)} ${thing!.slice(0, 60)}`, now);
      if (good) v = w.see(act, thing!);
      else if (w.bait.hit(lenientThing(r0.thing))) v = 'cut';  // a misspelt bait name is still bait
      else v = feed === 'a' ? this.a.outside(subject, now) : 'isolate';
    } catch { v = 'isolate'; }
    const label = `${verb.slice(0, 40)} ${(thing ?? lenientThing(r0.thing)).slice(0, 120)}`;
    if (v !== 'ok' && !this.#isolated.has(subject)) {
      this.#isolated.set(subject, `${feed}:${v} ${label}`);
      this.lines.readOnly(subject, 'isolated', now);
    }
    if (v === 'cut') {
      const votes = this.#votes.get(subject) ?? {};
      votes[feed] = { why: label, at: now };
      this.#votes.set(subject, votes);
      const other = votes[feed === 'a' ? 'b' : 'a'];
      if (other && now >= other.at && now - other.at <= VOTE_WINDOW_MS && !this.#cut.has(subject)) {
        this.#cut.add(subject);
        this.lines.kill(subject, `A:${votes.a!.why} B:${votes.b!.why}`, now);
      }
    }
    return v;
  }
  heartbeat(which: 'a' | 'b') { this.#beat[which] = this.clock(); }
  lease(subject: string): Lease {
    const now = this.clock();
    if (this.#cut.has(subject)) return 'none';
    const silent = (t: number) => now < t || now - t > HEARTBEAT_MS; // a beat from the future means the clock moved
    if (silent(this.#beat.a) || silent(this.#beat.b)) return 'read-only'; // watchers silent
    return this.#isolated.has(subject) ? 'read-only' : 'full';
  }
  why(subject: string) { return this.#isolated.get(subject); }
  #admin(by: { kind: string; role?: string } | undefined) {
    if (by?.kind !== 'human' || by.role !== 'admin') throw new Error('only an admin may lift what the watchers did');
  }
  // Lifts an isolation here; the admin also clears the passes' read-only mark (TokenStore.clearReadOnly).
  // A cut AI stays cut: that is uncut's job.
  release(by: { kind: string; role?: string } | undefined, subject: string): boolean {
    this.#admin(by);
    if (this.#cut.has(subject)) return false;
    this.#votes.delete(subject); this.b.forgive(subject);
    return this.#isolated.delete(subject);
  }
  // After a cut, an admin lifts three things by hand: this, the token freeze (TokenStore.unfreeze) and the
  // passes' read-only mark (TokenStore.clearReadOnly).
  uncut(by: { kind: string; role?: string } | undefined, subject: string): boolean {
    this.#admin(by);
    if (!this.#cut.delete(subject)) return false;
    this.#votes.delete(subject); this.#isolated.delete(subject); this.b.forgive(subject);
    return true;
  }
}
