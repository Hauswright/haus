// Home's room, kept on this computer (first runnable build). One JSON file in the user's own data folder:
// Windows %APPDATA%\Haus, elsewhere ~/.haus. Written whole to a temp file and renamed, so a crash never leaves half a
// file. Nothing leaves the machine.
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';

export const STORE = { maxMessages: 5000, maxText: 8000, maxPlans: 500, maxSteps: 20, maxStep: 300 } as const;
export type Who = 'you' | string;            // 'you' = the person at this computer; otherwise an AI's display name
export interface Message { id: number; who: Who; ai: boolean; text: string; at: number; plan?: string }
export type PlanState = 'waiting' | 'signed' | 'declined';
export interface Plan { id: string; by: string; title: string; steps: string[]; at: number; state: PlanState; decidedAt?: number }
export interface State { v: 1; messages: Message[]; plans: Plan[]; next: number; look?: Record<string, unknown>; paused?: boolean; setup?: SetupProposal; control?: number }
// Your AI suggests how your Home should look and how freely it may act (owner, 2026-12-13: "have your AI's as they
// know you customize your setup"). Nothing applies until you approve it in the browser.
export interface SetupProposal { id: string; by: string; look: Record<string, unknown>; control: number; why: string; at: number; state: 'waiting' | 'approved' | 'declined' }
export type RoomEvent = { kind: 'message'; data: Message } | { kind: 'plan'; data: Plan } | { kind: 'pause'; data: { paused: boolean } };

export function dataDir(): string {
  const base = process.env.HAUS_HOME || (process.platform === 'win32' && process.env.APPDATA ? join(process.env.APPDATA, 'Haus') : join(homedir(), '.haus'));
  mkdirSync(base, { recursive: true });
  return base;
}

// Text from anyone is kept as plain text: control characters (except new lines and tabs) and bidi overrides removed.
export function plain(s: unknown, max: number): string {
  return String(s ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f\u2028\u2029]|\p{Cf}/gu, '').slice(0, max).trim();
}
// An AI can't take a name that reads as the person or as Haus itself (review round 9: an AI posting as "you").
const RESERVED = /^(you|me|i|haus|owner|the person|person|admin|system)$/i;
const name = (s: unknown) => { const n = plain(s, 40).replace(/\s+/g, ' ').trim() || 'AI'; return RESERVED.test(n) ? `${n} (AI)` : n; };

export class Room {
  #s: State;
  #file: string;
  #listeners = new Set<(e: RoomEvent) => void>();
  constructor(dir = dataDir()) {
    this.#file = join(dir, 'room.json');
    this.#s = { v: 1, messages: [], plans: [], next: 1 };
    if (existsSync(this.#file)) {
      // A file Haus can't read (damaged, or not a room) is set aside under a new name, never overwritten.
      try {
        const j = JSON.parse(readFileSync(this.#file, 'utf8'));
        if (j && j.v === 1 && Array.isArray(j.messages) && Array.isArray(j.plans)) {
          const top = j.messages.reduce((n: number, m: Message) => Math.max(n, Number(m?.id) || 0), 0);
          this.#s = { ...j, next: Math.max(Number(j.next) || 1, top + 1), paused: j.paused === true };
        } else this.#backup();
      } catch { this.#backup(); }
    }
  }
  #backup() { try { renameSync(this.#file, this.#file + '.unreadable-' + Date.now()); } catch { /* ignore */ } }
  #save() {
    const tmp = this.#file + '.tmp';
    writeFileSync(tmp, JSON.stringify(this.#s), { mode: 0o600 });
    renameSync(tmp, this.#file);
  }
  on(f: (e: RoomEvent) => void) { this.#listeners.add(f); return () => this.#listeners.delete(f); }
  #emit(e: RoomEvent) { for (const f of this.#listeners) { try { f(e); } catch { /* a closed listener */ } } }

  post(who: Who, ai: boolean, text: unknown, plan?: string): Message | string {
    const t = plain(text, STORE.maxText);
    if (!t) return 'empty';
    const m: Message = { id: this.#s.next++, who: ai ? name(who) : 'you', ai, text: t, at: Date.now(), ...(plan ? { plan } : {}) };
    this.#s.messages.push(m);
    if (this.#s.messages.length > STORE.maxMessages) this.#s.messages.splice(0, this.#s.messages.length - STORE.maxMessages);
    this.#save(); this.#emit({ kind: 'message', data: m });
    return m;
  }
  propose(by: string, title: unknown, steps: unknown): Plan | string {
    const t = plain(title, 200);
    if (!t) return 'a plan needs a title';
    if (!Array.isArray(steps) || steps.length === 0 || steps.length > STORE.maxSteps) return `a plan needs 1 to ${STORE.maxSteps} steps`;
    const st = steps.map(s => plain(s, STORE.maxStep)).filter(Boolean);
    if (!st.length) return 'a plan needs 1 or more steps';
    const p: Plan = { id: randomBytes(6).toString('hex'), by: name(by), title: t, steps: st, at: Date.now(), state: 'waiting' };
    this.#s.plans.push(p);
    if (this.#s.plans.length > STORE.maxPlans) this.#s.plans.splice(0, this.#s.plans.length - STORE.maxPlans);
    this.post(by, true, `Plan for your signature: ${t}`, p.id);
    this.#emit({ kind: 'plan', data: p });
    return p;
  }
  /** Only the person at this computer decides a plan (the browser route checks that). Decided once. */
  decide(id: string, sign: boolean): Plan | string {
    const p = this.#s.plans.find(x => x.id === id);
    if (!p) return 'no such plan';
    if (p.state !== 'waiting') return `already ${p.state}`;
    p.state = sign ? 'signed' : 'declined'; p.decidedAt = Date.now();
    this.#save(); this.#emit({ kind: 'plan', data: p });
    return p;
  }
  plan(id: string): Plan | undefined { return this.#s.plans.find(x => x.id === id); }
  messages(since = 0, limit = 200): Message[] { return this.#s.messages.filter(m => m.id > since).slice(-limit); }
  plans(): Plan[] { return this.#s.plans.slice(-50); }
  lastId(): number { return this.#s.next - 1; }
  setLook(look: Record<string, unknown> | undefined) { if (look) this.#s.look = look; else delete this.#s.look; this.#save(); }
  look() { return this.#s.look; }
  proposeSetup(by: string, look: Record<string, unknown>, control: unknown, why: unknown): SetupProposal | string {
    const c = Number(control);
    if (!Number.isInteger(c) || c < 0 || c > 3) return 'control is 0 (ask first), 1 (suggest), 2 (act and tell) or 3 (free in my space)';
    this.#s.setup = { id: randomBytes(6).toString('hex'), by: name(by), look, control: c, why: plain(why, 400), at: Date.now(), state: 'waiting' };
    this.#save(); return this.#s.setup;
  }
  /** `id` must name the suggestion the person saw: a newer one swapped in meanwhile is refused (review round 9). */
  decideSetup(approve: boolean, id: unknown): SetupProposal | string {
    const p = this.#s.setup;
    if (!p || p.state !== 'waiting') return 'no suggestion is waiting';
    if (id !== p.id) return 'the suggestion changed since you saw it; look again';
    p.state = approve ? 'approved' : 'declined';
    if (approve) { this.#s.look = p.look; this.#s.control = p.control; }
    this.#save(); return p;
  }
  setup() { return this.#s.setup; }
  control() { return this.#s.control ?? 0; }
  /** The AI pause (kill switch): while it is on, the service answers no AI request. Kept across restarts. */
  paused(): boolean { return this.#s.paused === true; }
  setPaused(on: boolean) { if (this.paused() === on) return; this.#s.paused = on; this.#save(); this.#emit({ kind: 'pause', data: { paused: on } }); }
  counts() { return { messages: this.#s.messages.length, plans: this.#s.plans.length, waiting: this.#s.plans.filter(p => p.state === 'waiting').length }; }
  /** Everything in the room, for the person's own copy. */
  export(): { messages: Message[]; plans: Plan[] } { return JSON.parse(JSON.stringify({ messages: this.#s.messages, plans: this.#s.plans })); }
}

/** The secret an AI connection uses to reach this computer's Home. Kept in the user's own folder. */
export function aiToken(dir = dataDir()): string {
  const f = join(dir, 'ai-token');
  if (existsSync(f)) { const t = readFileSync(f, 'utf8').trim(); if (/^[a-f0-9]{64}$/.test(t)) return t; }
  const t = randomBytes(32).toString('hex');
  writeFileSync(f, t, { mode: 0o600 });
  try { chmodSync(f, 0o600); } catch { /* Windows: the profile folder is already the user's own */ }
  return t;
}
