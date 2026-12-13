// Home's room, kept on this computer (first runnable build). One JSON file in the user's own data folder:
// Windows %APPDATA%\Haus, elsewhere ~/.haus. Written whole to a temp file and renamed, so a crash never leaves half a
// file. Nothing leaves the machine.
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { vaultCheck, type VaultCat } from './vault.js';

export const STORE = { maxMessages: 5000, maxText: 8000, maxPlans: 500, maxSteps: 20, maxStep: 300,
  maxTasks: 200, maxTaskTitle: 200, maxTaskNotes: 2000, maxNotes: 16000, maxNotebooks: 24, maxSeen: 50,
  markSaveMs: 2000,                           // read marks are written at most this often (review round 10, L3)
  // v0.2.10: every new thing has its cap
  maxReason: 300, maxRefs: 8, maxRefPath: 260, maxAsks: 200, maxAsksWaiting: 3, maxQuestion: 500, maxOption: 120,
  maxChanges: 1000, maxGot: 200, maxPersonName: 40, maxStepNote: 200, maxQuery: 100, maxFound: 20,
  // v0.2.10 (proactive AIs): drafts from talk, the record of what Haus signed for the person, tips
  maxDrafts: 100, maxDraftsWaiting: 3, maxDraftItems: 12, maxDraftNotes: 500, maxSources: 8, maxSummary: 300, maxAuto: 500, maxTips: 24,
  // v0.2.10 (the friction log, the model cards): what an AI found hard in Haus itself; which cards the person has read
  maxFriction: 200, maxFrictionText: 400, maxModelAcks: 40 } as const;
export type Who = 'you' | string;            // 'you' = the person at this computer; otherwise an AI's display name
/** A file or a place in one that a post points at. Shown as a chip; never opened or read by Haus. */
export interface Ref { path: string; lines?: string }
// A line Haus writes itself (v0.2.10) when the person decides something: who 'haus', `sys` says about what. `actor` is
// always the person. `for`: the AI it concerns. `about`: words an AI wrote that the line is about (a plan's title),
// kept apart from `text` so the tool can hand them over as data when another AI wrote them.
export type SysKind = 'plan' | 'setup' | 'task' | 'ask' | 'drafts' | 'control' | 'name';
// `to`: a message from the person to one AI only; no other AI is given it. `re`: the message it answers.
export interface Message { id: number; who: Who; ai: boolean; text: string; at: number; plan?: string; ask?: string; drafts?: string;
  to?: string; re?: number; refs?: Ref[]; sys?: SysKind; for?: string; about?: { by: string; text: string } }
export type PlanState = 'waiting' | 'signed' | 'declined';
// `progress` (one entry per step) exists only on a signed plan: its author marks steps as it works (v0.2.10).
export const STEP_STATES = ['todo', 'doing', 'done', 'blocked'] as const;
export type StepState = typeof STEP_STATES[number];
export interface Plan { id: string; by: string; title: string; steps: string[]; at: number; state: PlanState; decidedAt?: number;
  reason?: string; progress?: StepState[]; stepNotes?: string[]; progressAt?: number;
  /** what of the vault it touches (vault.ts): such a plan always waits for the person's own tap */ vault?: VaultCat[];
  /** Haus signed it for the person, under the level they had set at that moment (full freedom) */ auto?: { level: number; at: number } }
// What an AI drew out of a stretch of talk (v0.2.10): tasks, and a plan if the talk asked for one, each with the
// messages it comes from. One card for the person: accept all, pick, or dismiss. Under "act and tell me" and above,
// what does not touch the vault goes on the board at once and the person is told; they can take it off again.
export type DraftState = 'draft' | 'accepted' | 'dismissed';
export interface DraftItem { title: string; notes: string; owner: string; source: number[]; state: DraftState; vault?: VaultCat[]; task?: number }
export interface DraftPlan { title: string; steps: string[]; source: number[]; state: DraftState; vault?: VaultCat[]; plan?: string }
export interface DraftSet { id: string; by: string; from: number; to: number; summary: string; items: DraftItem[]; plan?: DraftPlan; at: number;
  state: 'waiting' | 'decided' | 'undone'; decidedAt?: number; auto?: { level: number; at: number } }
// Everything Haus did for the person without their tap, in order: kept in the room file and shown to them.
export interface AutoRecord { at: number; level: number; kind: 'plan' | 'drafts'; ref: string; by: string; what: string }
// The friction log (owner, 2026-12-13: "you'll know best how to use and improve it as we use it together"): what
// slowed or confused an AI in Haus itself. `what` happened, what it `tried`, what it `wished` Haus did instead, and
// how much it cost: 1 a small snag, 2 it cost real time, 3 it stopped the work. Kept in the room file on this
// computer, shown to the person, and theirs to save as the work list for the next version. Nothing sends it anywhere.
export const FRICTION_WORDS = ['', 'a small snag', 'cost real time', 'stopped the work'] as const;
export interface Friction { id: number; by: string; at: number; version: string; severity: 1 | 2 | 3; what: string; tried: string; wished: string }
// A model card the person has read (models.ts): when they tapped "I've read this", and the freedom level they chose
// to limit that model to, if they chose one. Only the person writes these.
export interface ModelAck { at: number; limit?: number }
// A question an AI asks the person, with 2 to 4 answers to tap (v0.2.10). Only the person answers it, in the browser.
export interface Ask { id: string; by: string; question: string; options: string[]; recommended?: number; at: number;
  state: 'waiting' | 'answered' | 'skipped' | 'withdrawn'; answer?: number; decidedAt?: number }
// What changed, in order (v0.2.10): every message, and what AIs did that is no message (board, plan steps, notes).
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
  titleBy?: string; notesBy?: string[]; suggest?: { by: string; at: number };
  /** the draft it came from, and the messages that draft named for it */ from?: { draft: string; source: number[] } }
export interface TaskPatch { title?: unknown; status?: unknown; owner?: unknown; notes?: unknown; takeover?: unknown; suggestDone?: unknown;
  /** an AI's notes are added to the end of the task's notes; this replaces them instead (v0.2.10) */ replaceNotes?: unknown }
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
  person?: string; asks: Ask[]; changes: Change[]; nextChange: number;
  drafts: DraftSet[]; auto: AutoRecord[]; selfName?: boolean; tips?: string[];
  friction: Friction[]; nextFriction: number; models: Record<string, ModelAck> }
// What one AI has read: `id` the message it read up to; `got` messages past that which a wait or the changes feed
// already handed it; `seq` how far it read the changes feed; `at` when it last read.
export interface Seen { ai: string; id: number; got?: number[]; seq?: number; at?: number }
export const PERSON = 'the person';
export interface PostMore { plan?: string; ask?: string; drafts?: string; to?: string; re?: unknown; refs?: unknown }
// Your AI suggests how your Home should look and how freely it may act (owner, 2026-12-13: "have your AI's as they
// know you customize your setup"). Nothing applies until you approve it in the browser.
export interface SetupProposal { id: string; by: string; look: Record<string, unknown>; control: number; why: string; at: number; state: 'waiting' | 'approved' | 'declined' }
// 4 (owner, 2026-12-13): the AIs act without asking, except on the vault (vault.ts). Only the person sets a level.
export const CONTROL_WORDS = ['ask me first', 'suggest', 'act and tell me', 'free in my space', 'full freedom'];
export const CONTROL = { max: 4, actAndTell: 2, fullFreedom: 4 } as const;
/** The tips the page may show once and retire (v0.2.10). The page names one when its feature was used. */
export const TIPS = ['sign', 'ask', 'board', 'direct', 'drafts', 'level', 'reply', 'name'] as const;
export type RoomEvent = { kind: 'message'; data: Message } | { kind: 'plan'; data: Plan } | { kind: 'pause'; data: { paused: boolean } }
  | { kind: 'task'; data: Task } | { kind: 'notes'; data: Notes } | { kind: 'ask'; data: Ask } | { kind: 'person'; data: { name: string } }
  | { kind: 'drafts'; data: DraftSet } | { kind: 'control'; data: { control: number } } | { kind: 'auto'; data: AutoRecord }
  | { kind: 'gone'; data: { tasks: number[] } } | { kind: 'tips'; data: { tips: string[] } } | { kind: 'selfname'; data: { allow: boolean } }
  | { kind: 'friction'; data: Friction } | { kind: 'models'; data: Record<string, ModelAck> };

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
  #caps: (ai: string) => number | undefined = () => undefined;   // the level the person limits one connection to, if any
  /** The service hands the room each connection's own limit (keys.ts `cap`), set by the person alone. */
  setCaps(f: (ai: string) => number | undefined) { this.#caps = f; }
  /** How freely this one AI may act right now: the level the person set for all, or its own lower limit. */
  levelFor(ai: string): number { const cap = this.#caps(name(ai)); return Number.isInteger(cap) ? Math.max(0, Math.min(this.control(), cap as number)) : this.control(); }
  constructor(dir = dataDir()) {
    this.#file = join(dir, 'room.json');
    this.#s = { v: 1, messages: [], plans: [], next: 1, tasks: [], nextTask: 1, notes: [], seen: [], asks: [], changes: [], nextChange: 1, drafts: [], auto: [], friction: [], nextFriction: 1, models: {} };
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
            // A room from before v0.2.10 has no questions, no feed of changes and no name for the person: they start empty.
            asks: Array.isArray(j.asks) ? j.asks.filter((a: Ask) => a && typeof a.id === 'string' && typeof a.by === 'string' && typeof a.question === 'string' && Array.isArray(a.options)) : [],
            changes: Array.isArray(j.changes) ? j.changes.filter((c: Change) => c && Number.isInteger(c.seq) && typeof c.by === 'string' && typeof c.what === 'string').slice(-STORE.maxChanges) : [],
            nextChange: 1,
            // A room from before v0.2.10 has no drafts and no record of auto-signed actions; its level is 0 to 3.
            drafts: Array.isArray(j.drafts) ? j.drafts.filter((d: DraftSet) => d && typeof d.id === 'string' && typeof d.by === 'string' && Array.isArray(d.items)).slice(-STORE.maxDrafts) : [],
            auto: Array.isArray(j.auto) ? j.auto.filter((a: AutoRecord) => a && Number.isFinite(a.at) && typeof a.ref === 'string' && typeof a.what === 'string').slice(-STORE.maxAuto) : [],
            // A room from before the friction log and the model cards has neither: they start empty.
            friction: Array.isArray(j.friction) ? j.friction.filter((f: Friction) => f && Number.isInteger(f.id) && typeof f.by === 'string' && typeof f.what === 'string' && [1, 2, 3].includes(f.severity))
              .map((f: Friction) => ({ id: f.id, by: f.by, at: Number(f.at) || 0, version: plain(f.version, 20), severity: f.severity, what: plain(f.what, STORE.maxFrictionText), tried: plain(f.tried, STORE.maxFrictionText), wished: plain(f.wished, STORE.maxFrictionText) })).slice(-STORE.maxFriction) : [],
            nextFriction: 1, models: {} };
          this.#s.nextFriction = Math.max(Number(j.nextFriction) || 1, this.#s.friction.reduce((n, f) => Math.max(n, f.id), 0) + 1);
          if (j.models && typeof j.models === 'object' && !Array.isArray(j.models)) for (const [id, a] of Object.entries(j.models as Record<string, ModelAck>).slice(0, STORE.maxModelAcks)) {
            if (/^[a-z0-9-]{1,40}$/.test(id) && a && Number.isFinite(a.at)) this.#s.models[id] = { at: a.at, ...(Number.isInteger(a.limit) && a.limit! >= 0 && a.limit! < CONTROL.max ? { limit: a.limit } : {}) };
          }
          const level = Number(j.control);
          if (Number.isInteger(level) && level >= 0 && level <= CONTROL.max) this.#s.control = level; else delete this.#s.control;
          if (j.selfName === true) this.#s.selfName = true; else delete this.#s.selfName;
          if (Array.isArray(j.tips)) this.#s.tips = j.tips.filter((t: unknown) => (TIPS as readonly unknown[]).includes(t)); else delete this.#s.tips;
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
    const m: Message = { id: this.#s.next++, who: by, ai, text: t, at: Date.now(), ...(more.plan ? { plan: more.plan } : {}), ...(more.ask ? { ask: more.ask } : {}), ...(more.drafts ? { drafts: more.drafts } : {}),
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
  /** `more.vault`: what of the vault the AI says the plan touches. Haus reads the words too (vault.ts); either one
   *  makes it a plan only the person's own tap signs. Under full freedom (level 4) a plan that touches nothing of the
   *  vault is signed by Haus for the person at once, and that is written down (autoLog) and said in the room. */
  propose(by: string, title: unknown, steps: unknown, more: { vault?: unknown; unverified?: boolean } = {}): Plan | string {
    const t = plain(title, 200);
    if (!t) return 'a plan needs a title';
    if (!Array.isArray(steps) || steps.length === 0 || steps.length > STORE.maxSteps) return `a plan needs 1 to ${STORE.maxSteps} steps`;
    const st = steps.map(s => plain(s, STORE.maxStep)).filter(Boolean);
    if (!st.length) return 'a plan needs 1 or more steps';
    const v = vaultCheck([t, ...st], more.vault);
    if (typeof v === 'string') return v;
    const p: Plan = { id: randomBytes(6).toString('hex'), by: name(by), title: t, steps: st, at: Date.now(), state: 'waiting', ...(v.cats.length ? { vault: v.cats } : {}) };
    // Nothing is signed for a connection Haus can't tell apart (the old shared key): its plans wait, at every level.
    // The level is this AI's own: the one the person set for all, or the lower one they limited this connection to.
    const level = this.levelFor(p.by), free = level >= CONTROL.fullFreedom && !v.cats.length && more.unverified !== true;
    this.#s.plans.push(p);
    if (this.#s.plans.length > STORE.maxPlans) this.#s.plans.splice(0, this.#s.plans.length - STORE.maxPlans);
    this.post(by, true, free ? `Plan, signed for you under full freedom: ${t}` : `Plan for your signature: ${t}`, { plan: p.id });
    this.#emit({ kind: 'plan', data: p });
    if (free) this.#autoSign(p);
    return p;                                                   // (a plan from an unverified connection is never `free`)
  }
  // Haus signs for the person. Only here, only at level 4 as it stands at this moment, never a plan with a vault mark.
  #autoSign(p: Plan) {
    const level = this.levelFor(p.by), now = Date.now();
    if (level < CONTROL.fullFreedom || p.vault?.length || p.state !== 'waiting') return;
    p.state = 'signed'; p.decidedAt = now; p.auto = { level, at: now };
    p.progress = p.steps.map(() => 'todo' as StepState);
    this.#record({ at: now, level, kind: 'plan', ref: p.id, by: p.by, what: `signed plan ${p.id} (${p.steps.length} step${p.steps.length === 1 ? '' : 's'})` });
    this.#emit({ kind: 'plan', data: p });
    this.#sys('plan', `Haus signed plan ${p.id} by ${p.by} for the person: auto-signed under full freedom (level ${level}). Its steps can be marked now (haus_plan_step). The person can take it back.`, { for: p.by, about: { by: p.by, text: p.title } });
  }
  #record(r: AutoRecord) {
    this.#s.auto.push(r);
    if (this.#s.auto.length > STORE.maxAuto) this.#s.auto.splice(0, this.#s.auto.length - STORE.maxAuto);
    this.#emit({ kind: 'auto', data: r });
  }
  /** What Haus did for the person without their tap, newest first. */
  autoLog(limit = 100): AutoRecord[] { return this.#s.auto.slice(-limit).reverse(); }
  /** Only the person at this computer decides a plan (the browser route checks that). Decided once. A line in the
   *  room says so (v0.2.10), with the reason the person typed, if any: the AI that proposed it need not ask. */
  decide(id: string, sign: boolean, reason?: unknown): Plan | string {
    const p = this.#s.plans.find(x => x.id === id);
    if (!p) return 'no such plan';
    const why = plain(reason, STORE.maxReason);
    // A signature Haus gave for the person (full freedom) is theirs to take back: the plan is declined from then on.
    if (p.state === 'signed' && p.auto && !sign) {
      p.state = 'declined'; p.decidedAt = Date.now();
      if (why) p.reason = why;
      this.#emit({ kind: 'plan', data: p });
      this.#sys('plan', `The person took back plan ${p.id} by ${p.by} (Haus had signed it for them under full freedom): stop work on it.${why ? ` Why: ${why}` : ''}`, { for: p.by, about: { by: p.by, text: p.title } });
      return p;
    }
    if (p.state !== 'waiting') return `already ${p.state}`;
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

  // ---- questions for the person (v0.2.10) ----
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
    if (!Number.isInteger(c) || c < 0 || c > CONTROL.max) return 'control is 0 (ask first), 1 (suggest), 2 (act and tell), 3 (free in my space) or 4 (full freedom, except the vault)';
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
    if (approve) { this.#s.look = p.look; this.#s.control = p.control; this.#emit({ kind: 'control', data: { control: p.control } }); }
    this.#sys('setup', `The person ${approve ? 'approved' : 'declined'} the setup ${p.by} suggested${approve ? ` (how freely an AI may act: ${CONTROL_WORDS[p.control] ?? p.control})` : ''}.${why ? ` Why: ${why}` : ''}`, { for: p.by });
    return p;
  }
  setup() { return this.#s.setup; }
  control() { return this.#s.control ?? 0; }
  /** Only the person sets how freely their AIs act (the browser route checks that). It holds from this moment: a
   *  plan proposed after the level dropped is not signed for them. A line in the room tells the AIs. */
  setControl(level: unknown): number | string {
    if (!Number.isInteger(level) || (level as number) < 0 || (level as number) > CONTROL.max) return `level is 0 to ${CONTROL.max}`;
    const was = this.control(), now = level as number;
    if (was === now) return now;
    this.#s.control = now;
    this.#emit({ kind: 'control', data: { control: now } });
    this.#sys('control', `The person set how freely AIs may act here: ${CONTROL_WORDS[now]} (level ${now}; it was ${was}).${now >= CONTROL.fullFreedom ? ' Plans that touch nothing of the vault are signed for them at once; the vault (security, permissions and keys, money, deleting data, anything outside Haus\'s own data) still needs their tap.' : was >= CONTROL.fullFreedom ? ' Haus signs nothing for them any more: every plan waits for their own signature.' : ''}`);
    return now;
  }
  /** May a connected AI choose its own name (once)? The person's switch. */
  selfName(): boolean { return this.#s.selfName === true; }
  setSelfName(allow: boolean) { if (this.selfName() === allow) return; if (allow) this.#s.selfName = true; else delete this.#s.selfName; this.#save(); this.#emit({ kind: 'selfname', data: { allow } }); }
  /** Tips the page has retired because their feature was used. Only names from TIPS are kept. */
  tips(): string[] { return [...(this.#s.tips ?? [])]; }
  tipDone(tip: unknown): string[] | string {
    if (!(TIPS as readonly unknown[]).includes(tip)) return `tip is one of: ${TIPS.join(', ')}`;
    const had = this.#s.tips ?? [];
    if (!had.includes(tip as string)) { this.#s.tips = [...had, tip as string].slice(-STORE.maxTips); this.#save(); this.#emit({ kind: 'tips', data: { tips: this.tips() } }); }
    return this.tips();
  }
  /** The AI pause (kill switch): while it is on, the service answers no AI request. Kept across restarts. */
  paused(): boolean { return this.#s.paused === true; }
  setPaused(on: boolean) { if (this.paused() === on) return; this.#s.paused = on; this.#save(); this.#emit({ kind: 'pause', data: { paused: on } }); }
  counts() { return { messages: this.#s.messages.length, plans: this.#s.plans.length, waiting: this.#s.plans.filter(p => p.state === 'waiting').length,
    tasks: this.#s.tasks.length, notebooks: this.#s.notes.length, asks: this.#s.asks.length, asksWaiting: this.#s.asks.filter(a => a.state === 'waiting').length,
    drafts: this.#s.drafts.length, draftsWaiting: this.#s.drafts.filter(d => d.state === 'waiting').length, autoSigned: this.#s.auto.length, friction: this.#s.friction.length }; }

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
    // An AI's notes are added to the end (v0.2.10: a second note used to wipe the first); replaceNotes: true rewrites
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
  // ---- the feed of changes (v0.2.10) ----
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
  // ---- drafts from talk (v0.2.10) ----
  /** An AI turns a stretch of talk (messages `from` to `to`) into drafted tasks, and a plan if the talk asked for
   *  one. Every draft names the messages it comes from, inside that stretch and visible to that AI. `ownerOf` reads
   *  an owner as the task routes do. What happens next follows the level the person set:
   *    0, 1  the card waits: they accept all, pick, or dismiss
   *    2, 3  what touches nothing of the vault goes on the board now, and a line tells them (they can undo it)
   *    4     the same, and a drafted plan that touches nothing of the vault is signed for them
   *  A draft that touches the vault waits for their tap at every level. */
  draftFromTalk(by: string, j: { from?: unknown; to?: unknown; summary?: unknown; tasks?: unknown; plan?: unknown }, ownerOf: (o: unknown) => { owner?: string } | string): DraftSet | string {
    const who = name(by), from = Number(j.from), to = Number(j.to);
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from) return 'from and to are the ids of the first and last message of the talk you drew this from';
    const talk = new Set(this.#s.messages.filter(m => m.id >= from && m.id <= to && visibleTo(m, who) && !m.sys).map(m => m.id));
    if (!talk.size) return `no message you can see lies between #${from} and #${to}`;
    const sources = (s: unknown, what: string): number[] | string => {
      if (!Array.isArray(s) || !s.length || s.length > STORE.maxSources) return `${what} needs source: 1 to ${STORE.maxSources} ids of the messages it comes from`;
      const bad = s.find(id => !Number.isInteger(id) || !talk.has(id as number));
      return bad !== undefined ? `${what} names source #${String(bad).slice(0, 12)}, which is no message you can see between #${from} and #${to}` : [...new Set(s as number[])].sort((a, b) => a - b);
    };
    const list = j.tasks === undefined || j.tasks === null ? [] : j.tasks;
    if (!Array.isArray(list) || list.length > STORE.maxDraftItems) return `tasks is a list of up to ${STORE.maxDraftItems} { title, source, notes?, owner? }`;
    const items: DraftItem[] = [];
    for (const [i, raw] of (list as { title?: unknown; notes?: unknown; owner?: unknown; source?: unknown; vault?: unknown }[]).entries()) {
      if (!raw || typeof raw !== 'object') return `task ${i + 1} is not { title, source }`;
      const title = plain(raw.title, STORE.maxTaskTitle).replace(/\s+/g, ' ');
      if (!title) return `task ${i + 1} needs a title`;
      const src = sources(raw.source, `task ${i + 1}`);
      if (typeof src === 'string') return src;
      const o = ownerOf(raw.owner);
      if (typeof o === 'string') return `task ${i + 1}: ${o}`;
      const notes = plain(raw.notes, STORE.maxDraftNotes);
      const v = vaultCheck([title, notes], raw.vault);
      if (typeof v === 'string') return `task ${i + 1}: ${v}`;
      items.push({ title, notes, owner: o.owner ?? '', source: src, state: 'draft', ...(v.cats.length ? { vault: v.cats } : {}) });
    }
    let plan: DraftPlan | undefined;
    if (j.plan !== undefined && j.plan !== null) {
      const p = j.plan as { title?: unknown; steps?: unknown; source?: unknown; vault?: unknown };
      const title = plain(p?.title, 200), steps = Array.isArray(p?.steps) ? p.steps.map(s => plain(s, STORE.maxStep)).filter(Boolean) : [];
      if (!title || !steps.length || steps.length > STORE.maxSteps) return `plan is { title, steps (1 to ${STORE.maxSteps}), source }`;
      const src = sources(p.source, 'the plan');
      if (typeof src === 'string') return src;
      const v = vaultCheck([title, ...steps], p.vault);
      if (typeof v === 'string') return `the plan: ${v}`;
      plan = { title, steps, source: src, state: 'draft', ...(v.cats.length ? { vault: v.cats } : {}) };
    }
    if (!items.length && !plan) return 'draft one task or more, or a plan';
    if (this.#s.drafts.filter(d => d.by === who && d.state === 'waiting').length >= STORE.maxDraftsWaiting) return `${STORE.maxDraftsWaiting} of your drafts are waiting for the person already: wait for them to decide`;
    const set: DraftSet = { id: randomBytes(6).toString('hex'), by: who, from, to, summary: plain(j.summary, STORE.maxSummary).replace(/\s+/g, ' '), items, ...(plan ? { plan } : {}), at: Date.now(), state: 'waiting' };
    this.#s.drafts.push(set);
    if (this.#s.drafts.length > STORE.maxDrafts) { const old = this.#s.drafts.findIndex(x => x.state !== 'waiting'); this.#s.drafts.splice(old < 0 ? 0 : old, 1); }
    const n = items.length;
    this.post(who, true, `Drafted from the talk (#${from} to #${to}): ${n ? `${n} task${n === 1 ? '' : 's'}` : ''}${n && plan ? ' and ' : ''}${plan ? 'a plan' : ''}.`, { drafts: set.id });
    const level = this.levelFor(who);
    if (level >= CONTROL.actAndTell) {
      // Act and tell: what does not touch the vault is accepted by default, now. The rest stays on the card.
      const made = this.#acceptDrafts(set, i => !i.vault?.length, !plan?.vault?.length);
      if (made.tasks.length || made.plan) {
        set.auto = { level, at: Date.now() };
        const what = [made.tasks.length ? `${made.tasks.length} drafted task${made.tasks.length === 1 ? '' : 's'} on the board (${made.tasks.map(t => `task ${t}`).join(', ')})` : '', made.plan ? `the drafted plan up as plan ${made.plan}` : ''].filter(Boolean).join(' and ');
        this.#record({ at: set.auto.at, level, kind: 'drafts', ref: set.id, by: who, what: `put ${what}` });
        const left = set.items.filter(i => i.state === 'draft').length + (set.plan?.state === 'draft' ? 1 : 0);
        this.#sys('drafts', `Haus put ${what} for the person, from ${who}'s draft ${set.id} of the talk #${from} to #${to}: accepted by default under "${CONTROL_WORDS[level]}" (level ${level}).${left ? ` ${left} more touch${left === 1 ? 'es' : ''} the vault and wait${left === 1 ? 's' : ''} for the person's tap.` : ''} The person can take them off again.`, { for: who });
      }
      this.#settleDrafts(set);
    }
    this.#save(); this.#emit({ kind: 'drafts', data: set });
    return set;
  }
  // Accepted drafts become tasks (made by the AI that drafted them) and, for the plan, a plan put up as any other:
  // it waits for the person's signature, or is signed for them under full freedom when it touches no vault.
  #acceptDrafts(set: DraftSet, pick: (i: DraftItem, n: number) => boolean, withPlan: boolean): { tasks: number[]; plan?: string } {
    const tasks: number[] = [];
    set.items.forEach((item, n) => {
      if (item.state !== 'draft' || !pick(item, n)) return;
      const t = this.addTask(set.by, true, item.title, { notes: item.notes, ...(item.owner ? { owner: item.owner } : {}) });
      if (typeof t === 'string') return;                       // a full board: the draft stays a draft
      t.from = { draft: set.id, source: item.source };
      item.state = 'accepted'; item.task = t.id; tasks.push(t.id);
    });
    let plan: string | undefined;
    if (withPlan && set.plan && set.plan.state === 'draft') {
      const p = this.propose(set.by, set.plan.title, set.plan.steps, { vault: set.plan.vault });
      if (typeof p !== 'string') { set.plan.state = 'accepted'; set.plan.plan = p.id; plan = p.id; }
    }
    return { tasks, ...(plan ? { plan } : {}) };
  }
  #settleDrafts(set: DraftSet) {
    if (set.state === 'waiting' && !set.items.some(i => i.state === 'draft') && set.plan?.state !== 'draft') { set.state = 'decided'; set.decidedAt = Date.now(); }
  }
  /** The person's answer to a draft card (the browser route checks that): 'all', 'none', or the numbers of the tasks
   *  they pick (from 1); `plan` true takes the drafted plan too. What is not taken is dismissed. Decided once. */
  decideDrafts(id: string, accept: unknown, plan?: unknown): DraftSet | string {
    const set = this.#s.drafts.find(x => x.id === id);
    if (!set) return 'no such draft';
    if (set.state !== 'waiting') return `already ${set.state}`;
    const open = set.items.map((i, n) => i.state === 'draft' ? n + 1 : 0).filter(Boolean);
    let picks: number[];
    if (accept === 'all') picks = open; else if (accept === 'none') picks = [];
    else if (Array.isArray(accept) && accept.every(n => Number.isInteger(n) && open.includes(n as number))) picks = [...new Set(accept as number[])];
    else return `accept is "all", "none", or the numbers of the drafts still open (${open.join(', ') || 'none'})`;
    const takePlan = !!set.plan && set.plan.state === 'draft' && (accept === 'all' || plan === true);
    const made = this.#acceptDrafts(set, (_, n) => picks.includes(n + 1), takePlan);
    for (const i of set.items) if (i.state === 'draft') i.state = 'dismissed';
    if (set.plan?.state === 'draft') set.plan.state = 'dismissed';
    set.state = 'decided'; set.decidedAt = Date.now();
    const total = open.length + (takePlan || set.plan?.state === 'dismissed' ? 1 : 0);
    this.#emit({ kind: 'drafts', data: set });
    this.#sys('drafts', made.tasks.length || made.plan
      ? `The person accepted ${made.tasks.length + (made.plan ? 1 : 0)} of ${total} drafts from ${set.by} (draft ${set.id}): ${[made.tasks.length ? made.tasks.map(t => `task ${t}`).join(', ') : '', made.plan ? `plan ${made.plan}${this.plan(made.plan)?.state === 'waiting' ? ', which still waits for their signature' : ''}` : ''].filter(Boolean).join('; ')}.`
      : `The person dismissed the drafts from ${set.by} (draft ${set.id}).`, { for: set.by });
    return set;
  }
  /** The person takes back what Haus put on the board for them from a draft (act and tell): those tasks leave the
   *  board. A plan that came with it is theirs to decline or take back on its own card. */
  undoDrafts(id: string): DraftSet | string {
    const set = this.#s.drafts.find(x => x.id === id);
    if (!set) return 'no such draft';
    if (!set.auto) return 'nothing was added by default from this draft';
    if (set.state === 'undone') return 'already undone';
    const ids = set.items.filter(i => i.state === 'accepted' && i.task !== undefined).map(i => i.task!);
    this.#s.tasks = this.#s.tasks.filter(t => !(ids.includes(t.id) && t.from?.draft === set.id));
    for (const i of set.items) if (i.state !== 'dismissed') { i.state = 'dismissed'; delete i.task; }
    if (set.plan?.state === 'draft') set.plan.state = 'dismissed';
    set.state = 'undone'; set.decidedAt = Date.now();
    this.#emit({ kind: 'gone', data: { tasks: ids } }); this.#emit({ kind: 'drafts', data: set });
    this.#sys('drafts', `The person took the drafted tasks from ${set.by} off the board again (draft ${set.id}${ids.length ? `: ${ids.map(t => `task ${t}`).join(', ')}` : ''}): do not work on them.`, { for: set.by });
    return set;
  }
  draftsById(id: string): DraftSet | undefined { return this.#s.drafts.find(x => x.id === id); }
  /** Drafts still waiting, and those decided in the last day. */
  drafts(): DraftSet[] { const since = Date.now() - 86_400_000; return this.#s.drafts.filter(d => d.state === 'waiting' || (d.decidedAt ?? d.at) > since).slice(-30); }

  // ---- a connection's name changed (v0.2.10): everything kept under the old name follows it ----
  /** `how`: the AI chose its own name (the person had allowed that), or the person renamed it. The line Haus writes
   *  stays in the room for good; the connection keeps both names in its own history (keys.ts). */
  renameAi(old: string, neu: string, how: 'chose' | 'person') {
    const o = name(old), n = name(neu), s = this.#s;
    if (o === n) return;
    const sw = (x: string) => x === o ? n : x;
    for (const m of s.messages) { if (m.ai && m.who === o) m.who = n; if (m.to === o) m.to = n; if (m.for === o) m.for = n; if (m.about?.by === o) m.about.by = n; }
    for (const p of s.plans) p.by = sw(p.by);
    for (const a of s.asks) a.by = sw(a.by);
    for (const d of s.drafts) { d.by = sw(d.by); for (const i of d.items) i.owner = sw(i.owner); }
    for (const t of s.tasks) { t.owner = sw(t.owner); t.by = sw(t.by); t.updatedBy = sw(t.updatedBy); if (t.titleBy) t.titleBy = sw(t.titleBy); if (t.notesBy) t.notesBy = [...new Set(t.notesBy.map(sw))]; if (t.suggest) t.suggest.by = sw(t.suggest.by); }
    // Notes and read marks left under the new name by a connection that is gone give way to this AI's own.
    if (s.notes.some(x => x.ai === o)) s.notes = s.notes.filter(x => x.ai !== n);
    if (s.seen.some(x => x.ai === o)) s.seen = s.seen.filter(x => x.ai !== n);
    for (const x of s.notes) x.ai = sw(x.ai);
    for (const x of s.seen) x.ai = sw(x.ai);
    for (const c of s.changes) c.by = sw(c.by);
    for (const a of s.auto) a.by = sw(a.by);
    for (const f of s.friction) f.by = sw(f.by);
    if (s.setup) s.setup.by = sw(s.setup.by);
    const at = this.#hereSaved.get(o); this.#hereSaved.delete(o); if (at) this.#hereSaved.set(n, at);
    this.#sys('name', how === 'chose' ? `${n} chose its own name (formerly ${o}). It is the same AI on the same connection.` : `The person renamed an AI: ${n} (formerly ${o}). It is the same AI on the same connection.`, { for: n });
  }

  // ---- picking up where it left off (v0.2.10) ----
  /** What an AI joining needs, small: what is new since it last looked and who wrote it, the lines that speak to
   *  it, the person's decisions on its own plans, questions and drafts, its tasks and which of them someone else
   *  changed, what waits on it, what waits on the person for it, the head of its own notes, and the last few lines.
   *  It reads only: the read mark stays where it is, so the next read still hands over what is new, in full. */
  catchUp(ai: string) {
    const n = name(ai), mark = this.#s.seen.find(x => x.ai === n), since = mark?.at ?? 0, at = mark?.id ?? 0, got = mark?.got ?? [];
    const fresh = this.#s.messages.filter(m => m.id > at && !(m.ai && m.who === n) && visibleTo(m, n) && !got.includes(m.id));
    const from: Record<string, number> = {};
    for (const m of fresh) { const k = m.sys ? 'haus' : m.ai ? m.who : 'you'; from[k] = (from[k] ?? 0) + 1; }
    const calls = fresh.filter(m => !m.sys && this.addresses(n, m));
    const mine = this.#s.plans.filter(p => p.by === n);
    const decided = [
      ...mine.filter(p => p.state !== 'waiting' && (p.decidedAt ?? 0) > since).map(p => ({ kind: 'plan', id: p.id, state: p.state, at: p.decidedAt ?? 0, title: p.title, ...(p.reason ? { reason: p.reason } : {}), ...(p.auto ? { auto: true } : {}) })),
      ...this.#s.asks.filter(a => a.by === n && (a.state === 'answered' || a.state === 'skipped') && (a.decidedAt ?? 0) > since).map(a => ({ kind: 'ask', id: a.id, state: a.state as string, at: a.decidedAt ?? 0, title: a.question, ...(a.answer ? { answer: a.options[a.answer - 1] } : {}) })),
      ...this.#s.drafts.filter(d => d.by === n && d.state !== 'waiting' && (d.decidedAt ?? 0) > since).map(d => ({ kind: 'drafts', id: d.id, state: d.state as string, at: d.decidedAt ?? 0, title: d.summary, tasks: d.items.filter(i => i.task !== undefined).map(i => i.task!) })),
    ].sort((a, b) => b.at - a.at);
    const yours = this.#s.tasks.filter(t => t.owner === n && t.status !== 'done').sort((a, b) => b.updatedAt - a.updatedAt)
      .map(t => ({ id: t.id, status: t.status, changed: t.updatedAt > since && t.updatedBy !== n, by: t.updatedBy, ...(t.titleBy === 'you' || t.titleBy === n ? { title: t.title } : {}) }));
    const steps = mine.filter(p => p.state === 'signed').map(p => ({ id: p.id, title: p.title, left: p.steps.filter((_, i) => (p.progress?.[i] ?? 'todo') !== 'done').length, of: p.steps.length })).filter(p => p.left > 0).reverse();
    const notes = this.#s.notes.find(x => x.ai === n);
    return { first: !mark, since, last: this.lastId(), control: this.levelFor(n),
      fresh: { count: fresh.length, calls: calls.length, direct: fresh.filter(m => m.to === n).length, from, firstId: fresh[0]?.id ?? 0 },
      calls: calls.slice(-3), decided: decided.slice(0, 5), decidedMore: Math.max(0, decided.length - 5),
      yours: yours.slice(0, 6), yoursMore: Math.max(0, yours.length - 6), boardChanged: this.#s.tasks.filter(t => t.updatedAt > since && t.updatedBy !== n).length,
      steps: steps.slice(0, 3), stepsMore: Math.max(0, steps.length - 3),
      waiting: { plans: mine.filter(p => p.state === 'waiting').map(p => ({ id: p.id, ...(p.vault?.length ? { vault: p.vault } : {}) })).slice(-5),
        asks: this.#s.asks.filter(a => a.by === n && a.state === 'waiting').map(a => a.id), drafts: this.#s.drafts.filter(d => d.by === n && d.state === 'waiting').map(d => d.id) },
      notes: notes ? { at: notes.at, size: notes.text.length, head: notes.text.replace(/\s+/g, ' ').slice(0, 200) } : null,
      tail: this.#s.messages.filter(m => visibleTo(m, n)).slice(-3) };
  }
  /** The AI looked (a catch-up): "last here" moves, the read mark does not. */
  looked(ai: string) { this.#here(this.#mark(ai), false); }

  // ---- the friction log (v0.2.10): what slowed or confused an AI in Haus itself ----
  /** An AI records one thing. `what` is needed; `tried` and `wished` may be empty; severity 1 to 3 (2 when left out).
   *  A full log drops the oldest entry of whoever has the most, so one AI in a loop can't push the others' out. */
  addFriction(by: string, j: { what?: unknown; tried?: unknown; wished?: unknown; severity?: unknown }, version: string): Friction | string {
    for (const k of ['what', 'tried', 'wished'] as const) {
      if (j[k] !== undefined && j[k] !== null && typeof j[k] !== 'string') return `${k} is plain text`;
      if (typeof j[k] === 'string' && (j[k] as string).length > STORE.maxFrictionText) return `${k} is ${STORE.maxFrictionText} characters at most: say it shortly`;
    }
    const what = plain(j.what, STORE.maxFrictionText);
    if (!what) return 'say what slowed or confused you (what), and if you can: what you tried (tried) and what you wished Haus did (wished)';
    const sev = j.severity === undefined || j.severity === null ? 2 : j.severity;
    if (sev !== 1 && sev !== 2 && sev !== 3) return 'severity is 1 (a small snag), 2 (it cost real time) or 3 (it stopped the work)';
    const f: Friction = { id: this.#s.nextFriction++, by: name(by), at: Date.now(), version: plain(version, 20), severity: sev, what, tried: plain(j.tried, STORE.maxFrictionText), wished: plain(j.wished, STORE.maxFrictionText) };
    const log = this.#s.friction;
    if (log.length >= STORE.maxFriction) {
      const n = new Map<string, number>(); for (const x of log) n.set(x.by, (n.get(x.by) ?? 0) + 1);
      const most = [...n.entries()].sort((a, b) => b[1] - a[1])[0][0];
      log.splice(log.findIndex(x => x.by === most), 1);
    }
    log.push(f);
    this.#save(); this.#emit({ kind: 'friction', data: f });
    return f;
  }
  /** The log, newest first. */
  friction(limit: number = STORE.maxFriction): Friction[] { return this.#s.friction.slice(-limit).reverse().map(f => ({ ...f })); }
  /** The person takes entries out of the log (the browser route checks that): one by its number, or all of them. */
  clearFriction(id?: unknown): number | string {
    const had = this.#s.friction.length;
    if (id === undefined || id === null) this.#s.friction = [];
    else if (!Number.isInteger(id) || !this.#s.friction.some(f => f.id === id)) return 'no such entry';
    else this.#s.friction = this.#s.friction.filter(f => f.id !== id);
    this.#save();
    return had - this.#s.friction.length;
  }

  // ---- model cards the person has read (v0.2.10) ----
  modelAcks(): Record<string, ModelAck> { return JSON.parse(JSON.stringify(this.#s.models)); }
  /** The person tapped "I've read this" on a model's card (the browser route checks that, and that the model is one
   *  Haus lists). `limit`: the level they limit that model to (0 to 3), null for no limit of its own, undefined to keep. */
  ackModel(id: string, limit?: unknown): ModelAck | string {
    if (!/^[a-z0-9-]{1,40}$/.test(id)) return 'no such model';
    if (limit !== undefined && limit !== null && (!Number.isInteger(limit) || (limit as number) < 0 || (limit as number) >= CONTROL.max)) return `limit is a level from 0 to ${CONTROL.max - 1}, or null for no limit of its own`;
    const had = this.#s.models[id];
    if (!had && Object.keys(this.#s.models).length >= STORE.maxModelAcks) return 'too many cards read; this should not happen';
    const now: ModelAck = { at: had?.at ?? Date.now(), ...(limit === undefined ? (had?.limit !== undefined ? { limit: had.limit } : {}) : limit === null ? {} : { limit: limit as number }) };
    this.#s.models[id] = now;
    this.#save(); this.#emit({ kind: 'models', data: this.modelAcks() });
    return { ...now };
  }

  // ---- search (v0.2.10) ----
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
  export(): { person: string; control: number; messages: Message[]; plans: Plan[]; tasks: Task[]; notes: Notes[]; asks: Ask[]; drafts: DraftSet[]; auto: AutoRecord[]; friction: Friction[]; models: Record<string, ModelAck> } {
    return JSON.parse(JSON.stringify({ person: this.person(), control: this.control(), messages: this.#s.messages, plans: this.#s.plans, tasks: this.#s.tasks, notes: this.#s.notes, asks: this.#s.asks, drafts: this.#s.drafts, auto: this.#s.auto, friction: this.#s.friction, models: this.#s.models })); }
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
