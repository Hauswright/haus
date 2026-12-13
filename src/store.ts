// Home's room, kept on this computer (first runnable build). One JSON file in the user's own data folder:
// Windows %APPDATA%\Haus, elsewhere ~/.haus. Written whole to a temp file and renamed, so a crash never leaves half a
// file. Nothing leaves the machine.
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';

export const STORE = { maxMessages: 5000, maxText: 8000, maxPlans: 500, maxSteps: 20, maxStep: 300,
  maxTasks: 200, maxTaskTitle: 200, maxTaskNotes: 2000, maxNotes: 16000, maxNotebooks: 24, maxSeen: 50,
  markSaveMs: 2000 } as const;                // read marks are written at most this often (review round 10, L3)
export type Who = 'you' | string;            // 'you' = the person at this computer; otherwise an AI's display name
export interface Message { id: number; who: Who; ai: boolean; text: string; at: number; plan?: string }
export type PlanState = 'waiting' | 'signed' | 'declined';
export interface Plan { id: string; by: string; title: string; steps: string[]; at: number; state: PlanState; decidedAt?: number }
// The shared task board (v0.2): the person and every AI see the same list. An AI takes a task by setting it to
// 'doing'; a task another AI is doing is not taken from it silently (updateTask).
export const TASK_STATES = ['open', 'doing', 'done', 'blocked'] as const;
export type TaskStatus = typeof TASK_STATES[number];
// `titleBy`, `notesBy`: who wrote the title and the notes as they stand, so the tool can tell an AI which text came
// from another AI (review round 10, L6).
// `suggest`: an AI thinks one of the person's tasks is done; only the person closes it (review round 10, M2).
export interface Task { id: number; title: string; status: TaskStatus; owner: string; notes: string; by: string; at: number; updatedAt: number; updatedBy: string;
  titleBy?: string; notesBy?: string[]; suggest?: { by: string; at: number } }
export interface TaskPatch { title?: unknown; status?: unknown; owner?: unknown; notes?: unknown; takeover?: unknown; suggestDone?: unknown }
/** A task is the person's when they made it or it is theirs to do. An AI can't change its title, status or owner. */
export const personsTask = (t: Task) => t.by === 'you' || t.owner === 'you';
/** Everyone whose words are in the task's title or notes. A task from before v0.2.00's round 10 names who made it and who last changed it. */
export const taskAuthors = (t: Task): string[] => [...new Set(t.titleBy !== undefined ? [t.titleBy, ...(t.notes ? t.notesBy ?? [] : [])] : [t.by, t.updatedBy])];
export const PERSONS_TASK = 'is the person\'s: an AI can\'t change its title, status or owner. Send notes (they are added under your name) or suggestDone: true (the person confirms it in Haus).';
// An AI's handoff notes (v0.2): a scratchpad each AI keeps for its own next session. Only that AI writes it; the
// person and the other AIs can read it.
export interface Notes { ai: string; text: string; at: number }
export interface State { v: 1; messages: Message[]; plans: Plan[]; next: number; look?: Record<string, unknown>; paused?: boolean; setup?: SetupProposal; control?: number;
  tasks: Task[]; nextTask: number; notes: Notes[]; seen: { ai: string; id: number }[] }
// Your AI suggests how your Home should look and how freely it may act (owner, 2026-12-13: "have your AI's as they
// know you customize your setup"). Nothing applies until you approve it in the browser.
export interface SetupProposal { id: string; by: string; look: Record<string, unknown>; control: number; why: string; at: number; state: 'waiting' | 'approved' | 'declined' }
export type RoomEvent = { kind: 'message'; data: Message } | { kind: 'plan'; data: Plan } | { kind: 'pause'; data: { paused: boolean } }
  | { kind: 'task'; data: Task } | { kind: 'notes'; data: Notes };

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
/** The name an AI goes by in the room, on the board and on its notes. */
export const aiName = name;
export const reservedName = (s: string) => RESERVED.test(s.trim());
/** Two names that read alike compare equal: compatibility forms (NFKC) and letter case folded away, spaces collapsed. */
export const fold = (s: string) => s.normalize('NFKC').toUpperCase().toLowerCase().normalize('NFKC').replace(/\s+/g, ' ').trim();
/** Does this text call the AI by name ("Claude, ..." or "@claude")? The bare default name "AI" never counts. */
export function mentions(ai: string, text: string): boolean {
  if (!ai || ai === 'AI') return false;
  const n = ai.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}\\p{N}_])${n}($|[^\\p{L}\\p{N}_])`, 'iu').test(text);
}
// Who a task belongs to: nobody (''), the person ('you'), or an AI by name.
const taskOwner = (s: unknown) => { const n = plain(s, 40).replace(/\s+/g, ' ').trim(); return !n ? '' : /^(you|the person|person|owner)$/i.test(n) ? 'you' : name(n); };

export class Room {
  #s: State;
  #file: string;
  #listeners = new Set<(e: RoomEvent) => void>();
  #later: NodeJS.Timeout | null = null;       // a read mark waiting to be written
  constructor(dir = dataDir()) {
    this.#file = join(dir, 'room.json');
    this.#s = { v: 1, messages: [], plans: [], next: 1, tasks: [], nextTask: 1, notes: [], seen: [] };
    if (existsSync(this.#file)) {
      // A file Haus can't read (damaged, or not a room) is set aside under a new name, never overwritten.
      try {
        const j = JSON.parse(readFileSync(this.#file, 'utf8'));
        if (j && j.v === 1 && Array.isArray(j.messages) && Array.isArray(j.plans)) {
          const top = j.messages.reduce((n: number, m: Message) => Math.max(n, Number(m?.id) || 0), 0);
          // A room from v0.1 has no board, notes or read marks yet: they start empty.
          const tasks: Task[] = Array.isArray(j.tasks) ? j.tasks.filter((t: Task) => t && Number.isInteger(t.id) && typeof t.title === 'string') : [];
          this.#s = { ...j, next: Math.max(Number(j.next) || 1, top + 1), paused: j.paused === true, tasks,
            nextTask: Math.max(Number(j.nextTask) || 1, tasks.reduce((n, t) => Math.max(n, t.id), 0) + 1),
            notes: Array.isArray(j.notes) ? j.notes.filter((n: Notes) => n && typeof n.ai === 'string' && typeof n.text === 'string') : [],
            seen: Array.isArray(j.seen) ? j.seen.filter((x: { ai: string; id: number }) => x && typeof x.ai === 'string' && Number.isInteger(x.id)) : [] };
        } else this.#backup();
      } catch { this.#backup(); }
    }
  }
  #backup() { try { renameSync(this.#file, this.#file + '.unreadable-' + Date.now()); } catch { /* ignore */ } }
  #save() {
    if (this.#later) { clearTimeout(this.#later); this.#later = null; }
    const tmp = this.#file + '.tmp';
    writeFileSync(tmp, JSON.stringify(this.#s), { mode: 0o600 });
    renameSync(tmp, this.#file);
  }
  /** Writes what is still waiting (read marks). Called when the service closes and when the program ends. */
  flush() { if (this.#later) this.#save(); }
  // Read marks change on every read: they are written together, a moment later, not once per request.
  #saveSoon() {
    if (this.#later) return;
    this.#later = setTimeout(() => { this.#later = null; try { this.#save(); } catch { /* the next save carries it */ } }, STORE.markSaveMs);
    this.#later.unref();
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
  counts() { return { messages: this.#s.messages.length, plans: this.#s.plans.length, waiting: this.#s.plans.filter(p => p.state === 'waiting').length,
    tasks: this.#s.tasks.length, notebooks: this.#s.notes.length }; }

  // ---- the shared task board ----
  /** `ai` false = the person. A full board drops its oldest finished task that is not the person's; an AI's new task
   *  never pushes out one the person made or holds (review round 10, M2). With nothing to drop, the task is refused. */
  addTask(by: string, ai: boolean, title: unknown, more: TaskPatch = {}): Task | string {
    const t = plain(title, STORE.maxTaskTitle).replace(/\s+/g, ' ');
    if (!t) return 'a task needs a title';
    const status = more.status === undefined ? 'open' : more.status;
    if (!TASK_STATES.includes(status as TaskStatus)) return `status is one of: ${TASK_STATES.join(', ')}`;
    if (this.#s.tasks.length >= STORE.maxTasks) {
      let old = this.#s.tasks.findIndex(x => x.status === 'done' && !personsTask(x));
      if (old < 0 && !ai) old = this.#s.tasks.findIndex(x => x.status === 'done');     // the person makes room among their own
      if (old < 0) return ai ? `the board is full (${STORE.maxTasks} tasks) and no finished AI task is left to drop: finish one of the AIs' tasks, or ask the person to make room. Haus never drops the person's tasks for an AI's.`
        : `the board is full (${STORE.maxTasks} tasks, none done): finish or close some first`;
      this.#s.tasks.splice(old, 1);
    }
    const who = ai ? name(by) : 'you', now = Date.now();
    const owner = more.owner !== undefined ? taskOwner(more.owner) : status === 'doing' ? who : '';
    const task: Task = { id: this.#s.nextTask++, title: t, status: status as TaskStatus, owner, notes: plain(more.notes, STORE.maxTaskNotes), by: who, at: now, updatedAt: now, updatedBy: who, titleBy: who, notesBy: [who] };
    this.#s.tasks.push(task);
    this.#save(); this.#emit({ kind: 'task', data: task });
    return task;
  }
  /** Changes only the fields given. An AI is refused on a task another AI is doing, unless it says takeover: true.
   *  On the person's task an AI only adds a note under its own name, or suggests it is done. */
  updateTask(id: unknown, by: string, ai: boolean, patch: TaskPatch): Task | string {
    const task = this.#s.tasks.find(x => x.id === Number(id));
    if (!task) return 'no such task';
    const who = ai ? name(by) : 'you';
    if (patch.status !== undefined && !TASK_STATES.includes(patch.status as TaskStatus)) return `status is one of: ${TASK_STATES.join(', ')}`;
    // Text from before these fields existed is counted for whoever made the task and whoever last changed it.
    if (task.titleBy === undefined) { task.titleBy = task.by; task.notesBy = [...new Set([task.by, task.updatedBy])]; }
    // A task the person handed to this AI (they made it, it is the owner): the AI may move its status, nothing else.
    const handed = ai && task.by === 'you' && task.owner !== 'you' && task.owner === who;
    if (handed && patch.status !== undefined && patch.title === undefined && patch.owner === undefined && patch.takeover !== true) {
      const st = String(patch.status);
      if (!['open', 'doing', 'blocked', 'done'].includes(st)) return 'status is open, doing, blocked or done';
      const add = patch.notes === undefined ? '' : plain(patch.notes, STORE.maxTaskNotes);
      if (add) { const next = `${task.notes ? task.notes + '\n' : ''}${who} (AI): ${add}`; if (next.length > STORE.maxTaskNotes) return `the notes on task ${task.id} would be too long; write shorter`; task.notes = next; task.notesBy = [...new Set([...(task.notesBy ?? []), who])].slice(-24); }
      task.status = st as Task['status']; delete task.suggest;
      task.updatedAt = Date.now(); task.updatedBy = who;
      this.#save(); this.#emit({ kind: 'task', data: task });
      return task;
    }
    if (ai && personsTask(task)) {
      if (patch.title !== undefined || patch.status !== undefined || patch.owner !== undefined || patch.takeover === true) return `Task ${task.id} ${PERSONS_TASK}`;
      const add = patch.notes === undefined ? '' : plain(patch.notes, STORE.maxTaskNotes);
      if (!add && patch.suggestDone !== true) return `Task ${task.id} ${PERSONS_TASK}`;
      if (add) {
        const next = `${task.notes ? task.notes + '\n' : ''}${who} (AI): ${add}`;
        if (next.length > STORE.maxTaskNotes) return `the notes on task ${task.id} would be ${next.length} characters; Haus keeps ${STORE.maxTaskNotes}. Write shorter, or post in the room.`;
        task.notes = next; task.notesBy = [...new Set([...(task.notesBy ?? []), who])].slice(-24);
      }
      if (patch.suggestDone === true && task.status !== 'done') task.suggest = { by: who, at: Date.now() };
      task.updatedAt = Date.now(); task.updatedBy = who;
      this.#save(); this.#emit({ kind: 'task', data: task });
      return task;
    }
    if (ai && task.status === 'doing' && task.owner && task.owner !== who && patch.takeover !== true)
      return `${task.owner === 'you' ? 'The person' : task.owner} is doing task ${task.id}. Ask in the room first; if it was left behind, send takeover: true.`;
    if (patch.title !== undefined) { const t = plain(patch.title, STORE.maxTaskTitle).replace(/\s+/g, ' '); if (!t) return 'a task needs a title'; task.title = t; task.titleBy = who; }
    if (patch.notes !== undefined) { task.notes = plain(patch.notes, STORE.maxTaskNotes); task.notesBy = [who]; }
    if (patch.status !== undefined) task.status = patch.status as TaskStatus;
    // The person answered an AI's "this looks done" (by closing it, or by saying not yet); any status change settles it.
    if (patch.status !== undefined || patch.suggestDone === false) delete task.suggest;
    if (patch.owner !== undefined) task.owner = taskOwner(patch.owner);
    else if (patch.takeover === true || (patch.status === 'doing' && !task.owner)) task.owner = who;
    task.updatedAt = Date.now(); task.updatedBy = who;
    this.#save(); this.#emit({ kind: 'task', data: task });
    return task;
  }
  /** Tasks not done, then done ones: all of them (`done` true) or those finished in the last day. */
  tasks(done = false): Task[] {
    const since = Date.now() - 86_400_000;
    return this.#s.tasks.filter(t => t.status !== 'done' || done || t.updatedAt > since);
  }
  board(ai?: string) {
    const n = (s: TaskStatus) => this.#s.tasks.filter(t => t.status === s).length;
    return { open: n('open'), doing: n('doing'), blocked: n('blocked'), done: n('done'), yours: ai ? this.#s.tasks.filter(t => t.status !== 'done' && t.owner === ai).map(t => t.id) : [] };
  }

  // ---- each AI's handoff notes ----
  notes(ai: string): Notes | undefined { const n = name(ai); return this.#s.notes.find(x => x.ai === n); }
  allNotes(): Notes[] { return this.#s.notes.map(n => ({ ...n })); }
  /** Replaces the AI's own notes, or adds to their end. Too long is refused whole, never cut: a handoff that lost
   *  its tail without saying so would mislead the next session. Empty text (not appending) clears them. */
  writeNotes(ai: string, text: unknown, append = false, live?: readonly string[]): Notes | string {
    const n = name(ai), had = this.#s.notes.find(x => x.ai === n);
    if (typeof text !== 'string') return 'send text';
    const clean = plain(text, STORE.maxNotes * 2);
    if (append && !clean) return 'nothing to add';
    const next = append && had?.text ? `${had.text}\n${clean}` : clean;
    if (next.length > STORE.maxNotes) return `your notes would be ${next.length} characters; Haus keeps ${STORE.maxNotes} per AI. ${append ? 'Rewrite them shorter (write without append).' : 'Shorten them.'}`;
    if (!had && !next) return { ai: n, text: '', at: 0 };
    if (!had && this.#s.notes.length >= STORE.maxNotebooks) {
      // Notebooks follow the connections the person made: with `live` (their names), the oldest one left behind by a
      // connection that is gone makes room. Without it, or with none left behind, the new one is refused.
      const gone = live ? this.#s.notes.filter(x => !live.includes(x.ai)).sort((a, b) => a.at - b.at)[0] : undefined;
      if (!gone) return `Haus keeps notes for ${STORE.maxNotebooks} AI names at most`;
      this.#s.notes = this.#s.notes.filter(x => x !== gone);
    }
    const note: Notes = { ai: n, text: next, at: Date.now() };
    this.#s.notes = this.#s.notes.filter(x => x.ai !== n);
    if (next) this.#s.notes.push(note);
    this.#save(); this.#emit({ kind: 'notes', data: note });
    return note;
  }

  // ---- what each AI has read ----
  /** The id of the last message this AI has read (0: it never read the room). */
  seen(ai: string): number { const n = name(ai); return this.#s.seen.find(x => x.ai === n)?.id ?? 0; }
  markSeen(ai: string, id: number) {
    const n = name(ai), had = this.#s.seen.find(x => x.ai === n);
    if (had ? had.id >= id : id <= 0) return;
    if (had) had.id = id; else { this.#s.seen.push({ ai: n, id }); if (this.#s.seen.length > STORE.maxSeen) this.#s.seen.shift(); }
    this.#saveSoon();
  }
  /** After a wait handed some messages over: the mark moves past them, as far as nothing unread lies in between. */
  sawThrough(ai: string, ids: number[]) {
    const n = name(ai); let at = this.seen(n);
    for (const m of this.#s.messages) { if (m.id <= at) continue; if ((m.ai && m.who === n) || ids.includes(m.id)) at = m.id; else break; }
    this.markSeen(n, at);
  }
  /** Messages newer than the AI's mark that it did not write itself, and how many of those call it by name. */
  unread(ai: string): { count: number; mentions: number } {
    const n = name(ai), at = this.seen(n);
    let count = 0, hits = 0;
    for (const m of this.#s.messages) if (m.id > at && !(m.ai && m.who === n)) { count++; if (mentions(n, m.text)) hits++; }
    return { count, mentions: hits };
  }
  /** Everything in the room, for the person's own copy. */
  export(): { messages: Message[]; plans: Plan[]; tasks: Task[]; notes: Notes[] } { return JSON.parse(JSON.stringify({ messages: this.#s.messages, plans: this.#s.plans, tasks: this.#s.tasks, notes: this.#s.notes })); }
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
