// Home's room, kept on this computer (first runnable build). One JSON file in the user's own data folder:
// Windows %APPDATA%\Haus, elsewhere ~/.haus. Written whole to a temp file and renamed, so a crash never leaves half a
// file. Nothing leaves the machine.
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';

export const STORE = { maxMessages: 5000, maxText: 8000, maxPlans: 500, maxSteps: 20, maxStep: 300,
  maxTasks: 200, maxTaskTitle: 200, maxTaskNotes: 2000, maxNotes: 16000, maxNotebooks: 24, maxSeen: 50,
  markSaveMs: 2000,                           // read marks are written at most this often (review round 10, L3)
  // v0.3: every new thing has its cap
  maxReason: 300, maxRefs: 8, maxRefPath: 260, maxAsks: 200, maxAsksWaiting: 3, maxQuestion: 500, maxOption: 120,
  maxChanges: 1000, maxGot: 200, maxPersonName: 40, maxStepNote: 200, maxQuery: 100, maxFound: 20 } as const;
export type Who = 'you' | string;            // 'you' = the person at this computer; otherwise an AI's display name
/** A file or a place in one that a post points at. Shown as a chip; never opened or read by Haus. */
export interface Ref { path: string; lines?: string }
// A line Haus writes itself (v0.3) when the person decides something: who 'haus', `sys` says about what. `actor` is
// always the person. `for`: the AI it concerns. `about`: words an AI wrote that the line is about (a plan's title),
// kept apart from `text` so the tool can hand them over as data when another AI wrote them.
export type SysKind = 'plan' | 'setup' | 'task' | 'ask';
// `to`: a message from the person to one AI only; no other AI is given it. `re`: the message it answers.
export interface Message { id: number; who: Who; ai: boolean; text: string; at: number; plan?: string; ask?: string;
  to?: string; re?: number; refs?: Ref[]; sys?: SysKind; for?: string; about?: { by: string; text: string } }
export type PlanState = 'waiting' | 'signed' | 'declined';
// `progress` (one entry per step) exists only on a signed plan: its author marks steps as it works (v0.3).
export const STEP_STATES = ['todo', 'doing', 'done', 'blocked'] as const;
export type StepState = typeof STEP_STATES[number];
export interface Plan { id: string; by: string; title: string; steps: string[]; at: number; state: PlanState; decidedAt?: number;
  reason?: string; progress?: StepState[]; stepNotes?: string[]; progressAt?: number }
// A question an AI asks the person, with 2 to 4 answers to tap (v0.3). Only the person answers it, in the browser.
export interface Ask { id: string; by: string; question: string; options: string[]; recommended?: number; at: number;
  state: 'waiting' | 'answered' | 'skipped' | 'withdrawn'; answer?: number; decidedAt?: number }
// What changed, in order (v0.3): every message, and what AIs did that is no message (board, plan steps, notes).
// `what` is written by Haus, never by an AI.
export interface Change { seq: number; at: number; by: string; kind: 'message' | 'task' | 'step' | 'setup' | 'ask' | 'notes'; ref: number | string; what: string }
// The shared task board (v0.2): the person and every AI see the same list. An AI takes a task by setting it to
// 'doing'; a task another AI is doing is not taken from it silently (updateTask).
export const TASK_STATES = ['open', 'doing', 'done', 'blocked'] as const;
export type TaskStatus = typeof TASK_STATES[number];
// `titleBy`, `notesBy`: who wrote the title and the notes as they stand, so the tool can tell an AI which text came
// from another AI (review round 10, L6).
// `suggest`: an AI thinks one of the person's tasks is done; only the person closes it (review round 10, M2).
export interface Task { id: number; title: string; status: TaskStatus; owner: string; notes: string; by: string; at: number; updatedAt: number; updatedBy: string;
  titleBy?: string; notesBy?: string[]; suggest?: { by: string; at: number } }
export interface TaskPatch { title?: unknown; status?: unknown; owner?: unknown; notes?: unknown; takeover?: unknown; suggestDone?: unknown;
  /** an AI's notes are added to the end of the task's notes; this replaces them instead (v0.3) */ replaceNotes?: unknown }
/** A task is the person's when they made it or it is theirs to do. An AI can't change its title, status or owner. */
export const personsTask = (t: Task) => t.by === 'you' || t.owner === 'you';
/** Everyone whose words are in the task's title or notes. A task from before v0.2.00's round 10 names who made it and who last changed it. */
export const taskAuthors = (t: Task): string[] => [...new Set(t.titleBy !== undefined ? [t.titleBy, ...(t.notes ? t.notesBy ?? [] : [])] : [t.by, t.updatedBy])];
export const PERSONS_TASK = 'is the person\'s: an AI can\'t change its title, status or owner. Send notes (they are added under your name) or suggestDone: true (the person confirms it in Haus).';
// An AI's handoff notes (v0.2): a scratchpad each AI keeps for its own next session. Only that AI writes it; the
// person and the other AIs can read it.
export interface Notes { ai: string; text: string; at: number }
export interface State { v: 1; messages: Message[]; plans: Plan[]; next: number; look?: Record<string, unknown>; paused?: boolean; setup?: SetupProposal; control?: number;
  tasks: Task[]; nextTask: number; notes: Notes[]; seen: Seen[];
  person?: string; asks: Ask[]; changes: Change[]; nextChange: number }
// What one AI has read: `id` the message it read up to; `got` messages past that which a wait or the changes feed
// already handed it; `seq` how far it read the changes feed; `at` when it last read.
export interface Seen { ai: string; id: number; got?: number[]; seq?: number; at?: number }
export const PERSON = 'the person';
export interface PostMore { plan?: string; ask?: string; to?: string; re?: unknown; refs?: unknown }
// Your AI suggests how your Home should look and how freely it may act (owner, 2026-12-13: "have your AI's as they
// know you customize your setup"). Nothing applies until you approve it in the browser.
export interface SetupProposal { id: string; by: string; look: Record<string, unknown>; control: number; why: string; at: number; state: 'waiting' | 'approved' | 'declined' }
export const CONTROL_WORDS = ['ask me first', 'suggest', 'act and tell me', 'free in my space'];
export type RoomEvent = { kind: 'message'; data: Message } | { kind: 'plan'; data: Plan } | { kind: 'pause'; data: { paused: boolean } }
  | { kind: 'task'; data: Task } | { kind: 'notes'; data: Notes } | { kind: 'ask'; data: Ask } | { kind: 'person'; data: { name: string } };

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
const nameRe = (n: string, flags: string) => new RegExp(`(^|[^\\p{L}\\p{N}_])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[^\\p{L}\\p{N}_])`, flags);
/** Does this text call the AI by name ("Claude, ..." or "@claude")? The bare default name "AI" never counts.
 *  `names`: every connected AI's name. A longer name that holds this one ("Claude Code" for "Claude") is taken out
 *  first, so calling Claude Code does not call Claude. */
export function mentions(ai: string, text: string, names: readonly string[] = []): boolean {
  if (!ai || ai === 'AI') return false;
  const mine = fold(ai);
  for (const other of names) if (other.length > ai.length && fold(other) !== mine && fold(other).includes(mine)) text = text.replace(nameRe(other, 'giu'), '$1 ');
  return nameRe(ai, 'iu').test(text);
}
/** The files a post points at: up to 8, each a path (one line, 260 characters) and, if given, a line or a range. */
export function cleanRefs(refs: unknown): Ref[] | string {
  if (refs === undefined || refs === null) return [];
  const bad = `refs is a list of up to ${STORE.maxRefs} { path, lines? }: path a file path of ${STORE.maxRefPath} characters at most, lines like "12" or "12-40"`;
  if (!Array.isArray(refs) || refs.length > STORE.maxRefs) return bad;
  const out: Ref[] = [];
  for (const r of refs as { path?: unknown; lines?: unknown }[]) {
    if (!r || typeof r !== 'object' || typeof r.path !== 'string' || r.path.length > STORE.maxRefPath) return bad;
    const path = plain(r.path, STORE.maxRefPath).replace(/\s+/g, ' ');
    const lines = r.lines === undefined || r.lines === null || r.lines === '' ? '' : String(r.lines).replace(/\s+/g, '');
    if (!path || (lines && !/^\d{1,7}(-\d{1,7})?$/.test(lines))) return bad;
    out.push(lines ? { path, lines } : { path });
  }
  return out;
}
/** Is this message one the AI may be given? A message the person sent to one AI is that AI's alone. */
export const visibleTo = (m: Message, ai: string) => !m.to || m.to === ai;
// Who a task belongs to: nobody (''), the person ('you'), or an AI by name.
const taskOwner = (s: unknown) => { const n = plain(s, 40).replace(/\s+/g, ' ').trim(); return !n ? '' : /^(you|the person|person|owner)$/i.test(n) ? 'you' : name(n); };

export class Room {
  #s: State;
  #file: string;
  #listeners = new Set<(e: RoomEvent) => void>();
  #later: NodeJS.Timeout | null = null;       // a read mark waiting to be written
  #hereSaved = new Map<string, number>();     // AI name -> when its "last here" was last put up for writing
  #names: () => readonly string[] = () => [];   // every connected AI's name, for telling "Claude" from "Claude Code"
  /** The service hands the room the names of the connections, so a mention is matched against the longest name. */
  setNames(f: () => readonly string[]) { this.#names = f; }
  constructor(dir = dataDir()) {
    this.#file = join(dir, 'room.json');
    this.#s = { v: 1, messages: [], plans: [], next: 1, tasks: [], nextTask: 1, notes: [], seen: [], asks: [], changes: [], nextChange: 1 };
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
            seen: Array.isArray(j.seen) ? j.seen.filter((x: Seen) => x && typeof x.ai === 'string' && Number.isInteger(x.id))
              .map((x: Seen) => ({ ai: x.ai, id: x.id, ...(Array.isArray(x.got) ? { got: x.got.filter(Number.isInteger).slice(-STORE.maxGot) } : {}), ...(Number.isInteger(x.seq) ? { seq: x.seq } : {}), ...(Number.isFinite(x.at) ? { at: x.at } : {}) })) : [],
            // A room from before v0.3 has no questions, no feed of changes and no name for the person: they start empty.
            asks: Array.isArray(j.asks) ? j.asks.filter((a: Ask) => a && typeof a.id === 'string' && typeof a.by === 'string' && typeof a.question === 'string' && Array.isArray(a.options)) : [],
            changes: Array.isArray(j.changes) ? j.changes.filter((c: Change) => c && Number.isInteger(c.seq) && typeof c.by === 'string' && typeof c.what === 'string').slice(-STORE.maxChanges) : [],
            nextChange: 1 };
          this.#s.nextChange = Math.max(Number(j.nextChange) || 1, this.#s.changes.reduce((n, c) => Math.max(n, c.seq), 0) + 1);
          if (typeof j.person === 'string' && plain(j.person, STORE.maxPersonName)) this.#s.person = plain(j.person, STORE.maxPersonName); else delete this.#s.person;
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

  // Every change gets the next number in one feed (haus_changes). `what` is Haus's own word for it.
  #change(by: string, kind: Change['kind'], ref: number | string, what: string) {
    this.#s.changes.push({ seq: this.#s.nextChange++, at: Date.now(), by, kind, ref, what });
    if (this.#s.changes.length > STORE.maxChanges) this.#s.changes.splice(0, this.#s.changes.length - STORE.maxChanges);
  }
  #push(m: Message) {
    this.#s.messages.push(m);
    if (this.#s.messages.length > STORE.maxMessages) this.#s.messages.splice(0, this.#s.messages.length - STORE.maxMessages);
    this.#change(m.ai ? m.who : 'you', 'message', m.id, m.sys ? `decision (${m.sys})` : 'message');
    this.#save(); this.#emit({ kind: 'message', data: m });
  }
  /** `more.to`: the one AI a message from the person is for (the service has checked it names a connection).
   *  `more.re`: the message this one answers; it must be one the writer can see. `more.refs`: files it points at. */
  post(who: Who, ai: boolean, text: unknown, more: PostMore = {}): Message | string {
    const t = plain(text, STORE.maxText);
    if (!t) return 'empty';
    const by = ai ? name(who) : 'you';
    const refs = cleanRefs(more.refs);
    if (typeof refs === 'string') return refs;
    let re: number | undefined;
    if (more.re !== undefined && more.re !== null) {
      const to = this.#s.messages.find(x => x.id === Number(more.re));
      if (!Number.isInteger(more.re) || !to || (ai && !visibleTo(to, by))) return `reply_to names no message you can see (${String(more.re).slice(0, 12)})`;
      re = to.id;
    }
    if (more.to !== undefined && ai) return 'only the person writes to one AI alone';
    const m: Message = { id: this.#s.next++, who: by, ai, text: t, at: Date.now(), ...(more.plan ? { plan: more.plan } : {}), ...(more.ask ? { ask: more.ask } : {}),
      ...(more.to ? { to: more.to } : {}), ...(re !== undefined ? { re } : {}), ...(refs.length ? { refs } : {}) };
    this.#push(m);
    return m;
  }
  // A line Haus writes when the person decided something. It wakes waiting AIs like the person's own words do.
  #sys(kind: SysKind, text: string, more: { for?: string; about?: { by: string; text: string } } = {}): Message {
    const m: Message = { id: this.#s.next++, who: 'haus', ai: false, text, at: Date.now(), sys: kind,
      ...(more.for && more.for !== 'you' ? { for: more.for } : {}), ...(more.about && more.about.by !== 'you' ? { about: more.about } : {}) };
    this.#push(m);
    return m;
  }
  /** The name the person goes by in the room ("the person" until they set one). */
  person(): string { return this.#s.person || PERSON; }
  /** Set by the person in the browser only. Empty goes back to "the person". A name that reads like a connected AI's,
   *  or like Haus itself, is refused. */
  setPerson(n: unknown): string {
    const p = plain(n, STORE.maxPersonName * 4).replace(/\s+/g, ' ').trim();
    if (p.length > STORE.maxPersonName) return `a name is ${STORE.maxPersonName} characters at most`;
    if (p && (/^(haus|system|admin|ai)$/i.test(fold(p)) || /\((unverified|ai)\)/i.test(fold(p)) || this.#names().some(x => fold(x) === fold(p)))) return 'that name reads as Haus or as one of your AIs; pick another';
    if (!p || fold(p) === fold(PERSON)) delete this.#s.person; else this.#s.person = p;
    this.#save(); this.#emit({ kind: 'person', data: { name: this.person() } });
    return '';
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
    this.post(by, true, `Plan for your signature: ${t}`, { plan: p.id });
    this.#emit({ kind: 'plan', data: p });
    return p;
  }
  /** Only the person at this computer decides a plan (the browser route checks that). Decided once. A line in the
   *  room says so (v0.3), with the reason the person typed, if any: the AI that proposed it need not ask. */
  decide(id: string, sign: boolean, reason?: unknown): Plan | string {
    const p = this.#s.plans.find(x => x.id === id);
    if (!p) return 'no such plan';
    if (p.state !== 'waiting') return `already ${p.state}`;
    const why = plain(reason, STORE.maxReason);
    p.state = sign ? 'signed' : 'declined'; p.decidedAt = Date.now();
    if (why) p.reason = why;
    if (sign) p.progress = p.steps.map(() => 'todo' as StepState);
    this.#emit({ kind: 'plan', data: p });
    this.#sys('plan', `The person ${sign ? 'signed' : 'declined'} plan ${p.id} by ${p.by}.${why ? ` Why: ${why}` : ''}${sign ? ' Its steps can be marked now (haus_plan_step).' : ''}`, { for: p.by, about: { by: p.by, text: p.title } });
    return p;
  }
  /** The plan's own AI marks a step as it works. Only on a plan the person signed: nothing moves before that. */
  stepPlan(id: unknown, by: string, step: unknown, state: unknown, note?: unknown): Plan | string {
    const p = this.#s.plans.find(x => x.id === id);
    if (!p) return 'no such plan';
    const who = name(by);
    if (p.by !== who) return `plan ${p.id} is ${p.by}'s: only its own AI marks its steps`;
    if (p.state !== 'signed') return p.state === 'waiting' ? `plan ${p.id} is not signed yet: the person signs it in Haus before any step can be marked` : `plan ${p.id} was declined: no step of it can be marked`;
    const k = Number(step);
    if (!Number.isInteger(k) || k < 1 || k > p.steps.length) return `step is 1 to ${p.steps.length}`;
    if (!STEP_STATES.includes(state as StepState)) return `state is one of: ${STEP_STATES.join(', ')}`;
    const progress = p.steps.map((_, i) => p.progress?.[i] ?? 'todo'), notes = p.steps.map((_, i) => p.stepNotes?.[i] ?? '');
    progress[k - 1] = state as StepState;
    if (note !== undefined) notes[k - 1] = plain(note, STORE.maxStepNote);
    p.progress = progress; p.progressAt = Date.now();
    if (notes.some(Boolean)) p.stepNotes = notes; else delete p.stepNotes;
    this.#change(who, 'step', p.id, `step ${k} of ${p.steps.length} ${state}`);
    this.#save(); this.#emit({ kind: 'plan', data: p });
    return p;
  }
  plan(id: string): Plan | undefined { return this.#s.plans.find(x => x.id === id); }
  /** `viewer`: the AI asking; a message the person sent to another AI alone is left out. */
  messages(since = 0, limit = 200, viewer?: string): Message[] { return this.#s.messages.filter(m => m.id > since && (viewer === undefined || visibleTo(m, viewer))).slice(-limit); }
  message(id: number): Message | undefined { return this.#s.messages.find(m => m.id === id); }
  plans(): Plan[] { return this.#s.plans.slice(-50); }
  /** Plans, newest first: all of one AI's (`by`) or in one state, 50 at most. */
  plansOf(by?: string, state?: string): Plan[] { return this.#s.plans.filter(p => (!by || p.by === by) && (!state || p.state === state)).slice(-50).reverse(); }

  // ---- questions for the person (v0.3) ----
  /** An AI asks; the question shows in the room as a card with its answers to tap. */
  ask(by: string, question: unknown, options: unknown, recommended?: unknown): Ask | string {
    const who = name(by), q = plain(question, STORE.maxQuestion);
    if (!q) return 'a question needs its text';
    if (!Array.isArray(options) || options.length < 2 || options.length > 4) return 'give 2 to 4 options';
    if (options.some(o => typeof o !== 'string' || o.length > STORE.maxOption)) return `an option is text of ${STORE.maxOption} characters at most`;
    const opts = (options as string[]).map(o => plain(o, STORE.maxOption).replace(/\s+/g, ' '));
    if (opts.some(o => !o) || new Set(opts.map(fold)).size !== opts.length) return 'the options must be different and not empty';
    let rec: number | undefined;
    if (recommended !== undefined && recommended !== null) { rec = Number(recommended); if (!Number.isInteger(rec) || rec < 1 || rec > opts.length) return `recommended is the number of an option, 1 to ${opts.length}`; }
    if (this.#s.asks.filter(a => a.by === who && a.state === 'waiting').length >= STORE.maxAsksWaiting) return `you have ${STORE.maxAsksWaiting} questions waiting for the person already: wait for an answer, or withdraw one`;
    const a: Ask = { id: randomBytes(6).toString('hex'), by: who, question: q, options: opts, ...(rec ? { recommended: rec } : {}), at: Date.now(), state: 'waiting' };
    this.#s.asks.push(a);
    if (this.#s.asks.length > STORE.maxAsks) { const old = this.#s.asks.findIndex(x => x.state !== 'waiting'); this.#s.asks.splice(old < 0 ? 0 : old, 1); }
    this.post(who, true, `Question for you: ${q}`, { ask: a.id });
    this.#emit({ kind: 'ask', data: a });
    return a;
  }
  /** Only the person answers (the browser route checks that): one of the options by its number, or `null` to set
   *  the question aside. Answered once. A line in the room carries the answer back to the AI. */
  answerAsk(id: string, option: unknown): Ask | string {
    const a = this.#s.asks.find(x => x.id === id);
    if (!a) return 'no such question';
    if (a.state !== 'waiting') return `already ${a.state}`;
    if (option !== null && (!Number.isInteger(option) || (option as number) < 1 || (option as number) > a.options.length)) return `option is 1 to ${a.options.length}, or null to set the question aside`;
    a.state = option === null ? 'skipped' : 'answered'; a.decidedAt = Date.now();
    if (option !== null) a.answer = option as number;
    this.#emit({ kind: 'ask', data: a });
    this.#sys('ask', option === null ? `The person set aside question ${a.id} from ${a.by} without an answer.` : `The person answered question ${a.id} from ${a.by}: option ${a.answer}.`,
      { for: a.by, about: { by: a.by, text: option === null ? a.question : `${a.question}\nAnswer: ${a.options[a.answer! - 1]}` } });
    return a;
  }
  /** The AI that asked takes its question back. */
  withdrawAsk(id: unknown, by: string): Ask | string {
    const a = this.#s.asks.find(x => x.id === id), who = name(by);
    if (!a) return 'no such question';
    if (a.by !== who) return `question ${a.id} is ${a.by}'s`;
    if (a.state !== 'waiting') return `already ${a.state}`;
    a.state = 'withdrawn'; a.decidedAt = Date.now();
    this.#change(who, 'ask', a.id, 'withdrawn');
    this.#save(); this.#emit({ kind: 'ask', data: a });
    return a;
  }
  askById(id: string): Ask | undefined { return this.#s.asks.find(x => x.id === id); }
  /** Questions still waiting, and those decided in the last day. */
  asks(): Ask[] { const since = Date.now() - 86_400_000; return this.#s.asks.filter(a => a.state === 'waiting' || (a.decidedAt ?? a.at) > since).slice(-50); }
  lastId(): number { return this.#s.next - 1; }
  setLook(look: Record<string, unknown> | undefined) { if (look) this.#s.look = look; else delete this.#s.look; this.#save(); }
  look() { return this.#s.look; }
  proposeSetup(by: string, look: Record<string, unknown>, control: unknown, why: unknown): SetupProposal | string {
    const c = Number(control);
    if (!Number.isInteger(c) || c < 0 || c > 3) return 'control is 0 (ask first), 1 (suggest), 2 (act and tell) or 3 (free in my space)';
    this.#s.setup = { id: randomBytes(6).toString('hex'), by: name(by), look, control: c, why: plain(why, 400), at: Date.now(), state: 'waiting' };
    this.#change(this.#s.setup.by, 'setup', this.#s.setup.id, 'suggested a setup');
    this.#save(); return this.#s.setup;
  }
  /** `id` must name the suggestion the person saw: a newer one swapped in meanwhile is refused (review round 9). */
  decideSetup(approve: boolean, id: unknown, reason?: unknown): SetupProposal | string {
    const p = this.#s.setup;
    if (!p || p.state !== 'waiting') return 'no suggestion is waiting';
    if (id !== p.id) return 'the suggestion changed since you saw it; look again';
    const why = plain(reason, STORE.maxReason);
    p.state = approve ? 'approved' : 'declined';
    if (approve) { this.#s.look = p.look; this.#s.control = p.control; }
    this.#sys('setup', `The person ${approve ? 'approved' : 'declined'} the setup ${p.by} suggested${approve ? ` (how freely an AI may act: ${CONTROL_WORDS[p.control] ?? p.control})` : ''}.${why ? ` Why: ${why}` : ''}`, { for: p.by });
    return p;
  }
  setup() { return this.#s.setup; }
  control() { return this.#s.control ?? 0; }
  /** The AI pause (kill switch): while it is on, the service answers no AI request. Kept across restarts. */
  paused(): boolean { return this.#s.paused === true; }
  setPaused(on: boolean) { if (this.paused() === on) return; this.#s.paused = on; this.#save(); this.#emit({ kind: 'pause', data: { paused: on } }); }
  counts() { return { messages: this.#s.messages.length, plans: this.#s.plans.length, waiting: this.#s.plans.filter(p => p.state === 'waiting').length,
    tasks: this.#s.tasks.length, notebooks: this.#s.notes.length, asks: this.#s.asks.length, asksWaiting: this.#s.asks.filter(a => a.state === 'waiting').length }; }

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
    this.#emit({ kind: 'task', data: task });
    if (ai) { this.#change(who, 'task', task.id, `added (${task.status}${task.owner ? `, owner ${task.owner === 'you' ? PERSON : task.owner}` : ''})`); this.#save(); }
    else this.#sys('task', `The person added task ${task.id}${task.owner && task.owner !== 'you' ? ` for ${task.owner}` : ''}: ${t}`, { for: task.owner });
    return task;
  }
  // The person changed a task: one line in the room says what, so the AIs working the board hear it.
  #toldTask(task: Task, did: string[], also?: string) {
    if (!did.length) { this.#save(); return; }
    const mine = task.titleBy === 'you' || task.titleBy === undefined && task.by === 'you';
    this.#sys('task', `The person ${did.join(' and ')}${mine ? `: ${task.title}` : '.'}`, { for: task.owner && task.owner !== 'you' ? task.owner : also ?? (task.by !== 'you' ? task.by : undefined),
      ...(mine ? {} : { about: { by: task.titleBy ?? task.by, text: task.title } }) });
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
      this.#change(who, 'task', task.id, `status ${st}${add ? ', note added' : ''}`);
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
      this.#change(who, 'task', task.id, [add ? 'note added' : '', patch.suggestDone === true ? 'suggests it is done' : ''].filter(Boolean).join(', '));
      this.#save(); this.#emit({ kind: 'task', data: task });
      return task;
    }
    if (ai && task.status === 'doing' && task.owner && task.owner !== who && patch.takeover !== true)
      return `${task.owner === 'you' ? 'The person' : task.owner} is doing task ${task.id}. Ask in the room first; if it was left behind, send takeover: true.`;
    const did: string[] = [], was = { status: task.status, owner: task.owner, suggest: task.suggest };
    // An AI's notes are added to the end (v0.3: a second note used to wipe the first); replaceNotes: true rewrites
    // them. Checked before anything is changed, so a refused note changes nothing.
    let notes: string | undefined, notesBy: string[] | undefined;
    if (patch.notes !== undefined) {
      const clean = plain(patch.notes, STORE.maxTaskNotes);
      if (ai && patch.replaceNotes !== true && task.notes && clean) {
        const others = (task.notesBy ?? []).some(n => n !== who);
        notes = `${task.notes}\n${others ? `${who} (AI): ` : ''}${clean}`;
        if (notes.length > STORE.maxTaskNotes) return `the notes on task ${task.id} would be ${notes.length} characters; Haus keeps ${STORE.maxTaskNotes}. Send replaceNotes: true with a shorter summary of them all.`;
        notesBy = [...new Set([...(task.notesBy ?? []), who])].slice(-24);
      } else if (ai && patch.replaceNotes !== true && !clean) notes = undefined;      // an empty note adds nothing
      else { notes = clean; notesBy = [who]; }
    }
    if (patch.title !== undefined) { const t = plain(patch.title, STORE.maxTaskTitle).replace(/\s+/g, ' '); if (!t) return 'a task needs a title'; if (t !== task.title) did.push(`renamed task ${task.id}`); task.title = t; task.titleBy = who; }
    if (notes !== undefined) { task.notes = notes; task.notesBy = notesBy; }
    if (patch.status !== undefined) task.status = patch.status as TaskStatus;
    // The person answered an AI's "this looks done" (by closing it, or by saying not yet); any status change settles it.
    if (patch.status !== undefined || patch.suggestDone === false) delete task.suggest;
    if (patch.owner !== undefined) task.owner = taskOwner(patch.owner);
    else if (patch.takeover === true || (patch.status === 'doing' && !task.owner)) task.owner = who;
    task.updatedAt = Date.now(); task.updatedBy = who;
    this.#emit({ kind: 'task', data: task });
    if (ai) {
      this.#change(who, 'task', task.id, [task.status !== was.status ? `status ${task.status}` : '', task.owner !== was.owner ? `owner ${!task.owner ? 'nobody' : task.owner === 'you' ? PERSON : task.owner}` : '',
        patch.title !== undefined ? 'title' : '', notes !== undefined ? (patch.replaceNotes === true ? 'notes rewritten' : 'note added') : ''].filter(Boolean).join(', ') || 'touched');
      this.#save();
    } else {
      if (task.status !== was.status) did.push(was.suggest && task.status === 'done' ? `confirmed task ${task.id} is done` : `set task ${task.id} to ${task.status}`);
      else if (was.suggest && !task.suggest) did.push(`says task ${task.id} is not done yet`);
      if (task.owner !== was.owner) did.push(!task.owner ? `left task ${task.id} to nobody` : task.owner === 'you' ? `took task ${task.id}` : `handed task ${task.id} to ${task.owner}`);
      if (notes !== undefined) did.push(`wrote the notes of task ${task.id}`);
      this.#toldTask(task, did, was.suggest?.by ?? (was.owner && was.owner !== 'you' ? was.owner : undefined));
    }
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
    this.#change(n, 'notes', n, next ? 'saved its handoff notes' : 'cleared its handoff notes');
    this.#save(); this.#emit({ kind: 'notes', data: note });
    return note;
  }

  // ---- what each AI has read ----
  /** The id of the last message this AI has read (0: it never read the room). */
  seen(ai: string): number { const n = name(ai); return this.#s.seen.find(x => x.ai === n)?.id ?? 0; }
  /** When this AI last read the room or the feed (0: never). Kept across restarts. */
  seenAt(ai: string): number { const n = name(ai); return this.#s.seen.find(x => x.ai === n)?.at ?? 0; }
  /** Messages past the read mark that a wait or the changes feed already handed this AI: not new to it any more. */
  got(ai: string): readonly number[] { const n = name(ai); return this.#s.seen.find(x => x.ai === n)?.got ?? []; }
  #mark(ai: string): Seen {
    const n = name(ai); let had = this.#s.seen.find(x => x.ai === n);
    if (!had) { had = { ai: n, id: 0 }; this.#s.seen.push(had); if (this.#s.seen.length > STORE.maxSeen) this.#s.seen.shift(); }
    return had;
  }
  // "Last here" is kept in memory on every read, and written with the next save: a read that moves no mark makes
  // a write of its own at most once a minute (review round 10, L3: reads must stay cheap).
  #here(had: Seen, moved: boolean) {
    const now = Date.now(), old = had.at ?? 0;
    had.at = now;
    if (moved || now - (this.#hereSaved.get(had.ai) ?? old) > 60_000) { this.#hereSaved.set(had.ai, now); this.#saveSoon(); }
  }
  markSeen(ai: string, id: number) {
    const had = this.#mark(ai), moved = id > had.id;
    if (moved) { had.id = id; if (had.got) { had.got = had.got.filter(g => g > id); if (!had.got.length) delete had.got; } }
    this.#here(had, moved);
  }
  /** After a wait (or the feed) handed some messages over: the mark moves past them as far as nothing unread lies
   *  in between; those further on are remembered one by one, so the next wait does not hand them over again. */
  sawThrough(ai: string, ids: number[]) {
    const n = name(ai), had = this.#mark(n), given = new Set([...(had.got ?? []), ...ids]);
    let at = had.id;
    for (const m of this.#s.messages) { if (m.id <= at) continue; if ((m.ai && m.who === n) || given.has(m.id) || !visibleTo(m, n)) at = m.id; else break; }
    const rest = [...given].filter(g => g > at).sort((a, b) => a - b).slice(-STORE.maxGot);
    const moved = at !== had.id || rest.length !== (had.got?.length ?? 0);
    had.id = at;
    if (rest.length) had.got = rest; else delete had.got;
    this.#here(had, moved);
  }
  /** Does this message speak to this AI: by name, as the one it was sent to, or as a decision on its own plan,
   *  question, setup or task? */
  addresses(ai: string, m: Message): boolean { return !(m.ai && m.who === ai) && visibleTo(m, ai) && (m.to === ai || m.for === ai || (!m.sys && mentions(ai, m.text, this.#names()))); }
  /** Messages newer than the AI's mark that it did not write itself and was not handed yet, and how many of those
   *  speak to it. A message the person sent to another AI alone is not counted. */
  unread(ai: string): { count: number; mentions: number } {
    const n = name(ai), mark = this.#s.seen.find(x => x.ai === n), at = mark?.id ?? 0, got = mark?.got ?? [];
    let count = 0, hits = 0;
    for (const m of this.#s.messages) if (m.id > at && !(m.ai && m.who === n) && visibleTo(m, n) && !got.includes(m.id)) { count++; if (this.addresses(n, m)) hits++; }
    return { count, mentions: hits };
  }
  // ---- the feed of changes (v0.3) ----
  /** What others changed after `since` (a feed number; left out: after what this AI last read of the feed), oldest
   *  first, 100 at most. Its own changes and messages meant for another AI alone are left out. */
  changes(ai: string, since?: number, limit = 100): { list: (Change & { message?: Message; title?: string })[]; last: number; more: boolean; from: number } {
    const n = name(ai), mark = this.#s.seen.find(x => x.ai === n), from = since ?? mark?.seq ?? Math.max(0, this.#s.nextChange - 1 - 30);
    // Asked without `since`, messages this AI already read (in the room, or handed to it by a wait) are not repeated.
    const read = (id: number) => since === undefined && !!mark && (id <= mark.id || !!mark.got?.includes(id));
    const all = this.#s.changes.filter(c => c.seq > from && c.by !== n && !(c.kind === 'message' && read(c.ref as number)));
    const out: (Change & { message?: Message; title?: string })[] = [];
    let last = from, more = false;
    for (const c of all) {
      if (out.length >= limit) { more = true; break; }
      last = c.seq;
      if (c.kind === 'message') { const m = this.#s.messages.find(x => x.id === c.ref); if (m && visibleTo(m, n)) out.push({ ...c, message: m }); continue; }
      // A task's title goes along only when the person or this AI wrote it; another AI's words are read with haus_tasks.
      const t = c.kind === 'task' ? this.#s.tasks.find(x => x.id === c.ref) : undefined;
      out.push({ ...c, ...(t && (t.titleBy === 'you' || t.titleBy === n) ? { title: t.title } : {}) });
    }
    if (!more) last = Math.max(last, this.#s.nextChange - 1);
    return { list: out, last, more, from };
  }
  /** The AI has read the feed up to here. */
  markFeed(ai: string, seq: number) { const had = this.#mark(ai), moved = seq > (had.seq ?? 0); if (moved) had.seq = seq; this.#here(had, moved); }
  lastChange(): number { return this.#s.nextChange - 1; }
  // ---- search (v0.3) ----
  /** Plain search: every word of `q` must be in the text (letter case ignored). Newest first, 20 of each at most.
   *  A message the person sent to another AI alone is never found by this one. */
  search(ai: string, q: unknown): { messages: Message[]; tasks: Task[]; plans: Plan[]; words: string[] } | string {
    const words = [...new Set(fold(plain(q, STORE.maxQuery)).split(' ').filter(Boolean))].slice(0, 8);
    if (!words.length) return `send q: the words to look for (${STORE.maxQuery} characters at most)`;
    const n = name(ai), has = (...texts: string[]) => { const t = fold(texts.join('\n')); return words.every(w => t.includes(w)); };
    return { words,
      messages: this.#s.messages.filter(m => visibleTo(m, n) && has(m.text, m.about?.text ?? '', ...(m.refs ?? []).map(r => r.path))).slice(-STORE.maxFound).reverse(),
      tasks: this.#s.tasks.filter(t => has(t.title, t.notes)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, STORE.maxFound),
      plans: this.#s.plans.filter(p => has(p.title, ...p.steps)).slice(-STORE.maxFound).reverse() };
  }
  /** Everything in the room, for the person's own copy. */
  export(): { person: string; messages: Message[]; plans: Plan[]; tasks: Task[]; notes: Notes[]; asks: Ask[] } { return JSON.parse(JSON.stringify({ person: this.person(), messages: this.#s.messages, plans: this.#s.plans, tasks: this.#s.tasks, notes: this.#s.notes, asks: this.#s.asks })); }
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
