// Home's room, kept on this computer (first runnable build). One JSON file in the user's own data folder:
// Windows %APPDATA%\Haus, elsewhere ~/.haus. Written whole to a temp file and renamed, so a crash never leaves half a
// file. Nothing leaves the machine.
import { DEFAULT_TABLE, TIERS, advise, escalate, suggestions, cleanTable, higher, KINDS, CONFIDENT, learn, unlearn, tally, wordsOf, type Table, type Move, type Tier, type Kind, type Advice, type Learned, type Outcome } from './route.js';
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, chmodSync, unlinkSync } from 'node:fs';
import { UNSAVED, hasHomePassword, openInstallKey, readSealedText, isSealedBuffer, writeSealedText, migratePlainFile, recoverUnreadableSealedFiles, hasRecoveryKey, generateRecoveryKey, writeRecoveryKeyFile, SealedStoreError, type OpenedInstallKey } from './seal.js';
import { log } from './log.js';
import { WorkRecord, WORK_RECORD_FILE, RECORD, type RecordCheck } from './worklog.js';
/** How many of its own reports an AI may add to the work record in an hour (see Room.record). */
export const RECORD_CAP = { reported: 120, windowMs: 3_600_000 } as const;
import { cleanReactions, oneEmoji, REACTIONS, REACTION_LIMITS, saneTime, type Reaction } from './reactions.js';
import type { Entry, How, Checkpoint } from './audit.js';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes, randomInt, timingSafeEqual, createHash } from 'node:crypto';
import { vaultCheck, readPlan, verdict, labelHeld, classifyPlanEffects, type VaultCat, type Held, type Verdict, type EffectClass } from './vault.js';
import { EXPERIENCE_TAIL_MAX, EXPERIENCE_FOLD_BATCH, verifyFrozenMask, keyMark, appendExperienceLink, verifyExperienceChain, foldExperienceCheckpoint, parseSafeBigInt, type FrozenMask, type ExperienceKind, type ExperienceLink, type ExperienceCheckpoint, type ExperienceChainVerification } from './masks.js';

export const STORE = { maxMessages: 5000, maxText: 8000, maxPlans: 500, maxSteps: 20, maxStep: 300,
  maxTasks: 200, maxTaskTitle: 200, maxTaskNotes: 2000, maxNotes: 16000, maxNotebooks: 24, maxSeen: 50,
  markSaveMs: 2000,                           // read marks are written at most this often (review round 10, L3)
  // v0.2.10: every new thing has its cap
  maxReason: 300, maxRefs: 8, maxRefPath: 260, maxAsks: 200, maxAsksWaiting: 3, maxQuestion: 500, maxOption: 120,
  maxChanges: 1000, maxGot: 200, maxPersonName: 40, maxStepNote: 200, maxQuery: 100, maxFound: 20,
  // v0.2.10 (proactive AIs): drafts from talk, the record of what Haus signed for the person, tips
  maxDrafts: 100, maxDraftsWaiting: 3, maxDraftItems: 12, maxDraftNotes: 500, maxSources: 8, maxSummary: 300, maxAuto: 500, maxTips: 24,
  // v0.2.10 (the friction log, the model cards): what an AI found hard in Haus itself; which cards the person has read
  maxFriction: 200, maxFrictionText: 400, maxModelAcks: 40,
  // review round 11: one connection can't flood what waits for the person or what Haus did for them unseen (M3);
  // a search reads at most this many characters of messages, newest first (M2); an AI's own reading of its plan
  maxPlansWaiting: 10, maxAutoUnseen: 20, maxPersonTasks: 20, maxTaskPlans: 10, searchChars: 12_000_000, maxReading: 300,
  // v0.2.12: safe-by-default permission grant log; v0.2.15: owner-minted AI masks, experience chain, and structured AI handoffs
  // v0.4.3: the page Claude (API) keeps, how many earlier versions of it stay, and how many open notes it may leave for the person
  maxPage: 3000, maxPageBack: 5, maxPageLater: 3,
  maxPermLog: 500, maxMasks: 64, maxExperienceLinks: 2000, maxHandoffs: 100 } as const;
export type Who = 'you' | string;            // 'you' = the person at this computer; otherwise an AI's display name
/** A file or a place in one that a post points at. Shown as a chip; never opened or read by Haus. */
export interface Ref { path: string; lines?: string }
// A line Haus writes itself (v0.2.10) when the person decides something: who 'haus', `sys` says about what. `actor` is
// always the person. `for`: the AI it concerns. `about`: words an AI wrote that the line is about (a plan's title),
// kept apart from `text` so the tool can hand them over as data when another AI wrote them.
export type SysKind = 'plan' | 'setup' | 'task' | 'ask' | 'drafts' | 'control' | 'name' | 'claude';
// `to`: a message from the person to one AI only; no other AI is given it. `re`: the message it answers.
export interface Message { id: number; who: Who; ai: boolean; text: string; at: number; plan?: string; ask?: string; drafts?: string;
  to?: string; re?: number; refs?: Ref[]; sys?: SysKind; for?: string; about?: { by: string; text: string; /** that AI carried the "from outside" mark when it wrote it */ taint?: string }; /** v0.4.3, on Haus's line that an AI asked Claude: the task text that goes along, as it was then. For the person: other AIs aren't given it */ sent?: SentTask[]; /** v0.4.3, set by Haus on its own line only: Claude (API) isn't sent anything up to here */ clean?: true;
  /** the key id of the verified AI that posted this message (binds mask strictly to key, never name) */ key?: string;
  /** the key ids behind `to` and `for` (round 11, H1): a later connection under the same name is not that AI */ toKey?: string; forKey?: string;
  /** on a line Haus wrote because an AI did something (handed a task on): that AI. The line is not news to it. */ actor?: string;
  /** taint (round 11, from Gemini's review): why this text may carry instructions from outside the room */ taint?: string;
  /** #59 G2: set to 'remote' when posted through the Remote Mode network gate */ via?: 'remote';
  /** v0.4.3: what Claude (API) did besides answering, as Haus did it (never its own claim) */ did?: PageDid[]; /** lines its page change adds and takes away */ lines?: [number, number]; /** which waiting change (Notes.held.at) */ held?: number;
  /** emoji on this message (reactions.ts): never an approval, never news that wakes anyone */ reactions?: Reaction[] }
export interface SentTask { task: number; title: string; notes: string; by: string[]; /** the task it was asked about; the others are Claude's own open tasks, shown to it too */ asked?: true; /** only the start of the notes goes along */ cut?: true }
export type PageDid = 'page-waits' | 'page-busy' | 'page-moved' | 'page-long' | 'page-cut' | 'page-two' | 'page-odd' | 'later' | 'later-odd' | 'later-full' | 'later-board' | 'later-private';
export type PlanState = 'waiting' | 'signed' | 'declined';
// `progress` (one entry per step) exists only on a signed plan: its author marks steps as it works (v0.2.10).
export const STEP_STATES = ['todo', 'doing', 'done', 'blocked'] as const;
export type StepState = typeof STEP_STATES[number];
export interface Plan { /** the author's taint when it put the plan up, kept for good (Gemini: a warning never vanishes mid-review) */ taint?: string; id: string; by: string; title: string; steps: string[]; at: number; state: PlanState; decidedAt?: number;
  reason?: string; progress?: StepState[]; stepNotes?: string[]; progressAt?: number;
  /** what of the vault it touches (vault.ts): such a plan always waits for the person's own tap */ vault?: VaultCat[];
  /** Haus signed it for the person, under the level they had set at that moment (full freedom). `seen`: when the
   *  person said they had looked at it; until then Haus never drops it (round 11, M3) */ auto?: { level: number; at: number; seen?: number };
  /** the key id of the connection that proposed it (absent: a connection without its own key) */ key?: string;
  /** what the AI itself said of the vault: the parts it flagged, or `none` when it said "nothing of it" */ flagged?: VaultCat[]; none?: boolean;
  /** what Haus's own net found */ found?: VaultCat[];
  /** the lines Haus did not read as work inside Haus, and why (vault.ts): such a plan is never signed by Haus */ held?: Held[];
  /** the AI's own one-line reading of what signing does: its words, shown to the person as such */ reading?: string;
  /** A2/A4: AI's 1-line summary (plain text <=120 chars, single line, fenced), Haus computed effects, mismatch list, and canonical plan hash */
  summary?: string; effects?: EffectClass[]; stepEffects?: EffectClass[][]; declaredEffects?: EffectClass[];
  mismatches?: EffectClass[]; mismatchedSteps?: number[]; planHash?: string;
  /** the board task this plan is for, if its AI named one */ task?: number }
// What an AI drew out of a stretch of talk (v0.2.10): tasks, and a plan if the talk asked for one, each with the
// messages it comes from. One card for the person: accept all, pick, or dismiss. Under "act and tell me" and above,
// what does not touch the vault goes on the board at once and the person is told; they can take it off again.
export type DraftState = 'draft' | 'accepted' | 'dismissed';
// `held` on a task: what its words name that Haus can't read (a message id, a file, a command, a web address, a
// letter outside plain English): it waits for the person's tap like a vault draft. On the plan: as on any plan.
export interface DraftItem { title: string; notes: string; owner: string; source: number[]; state: DraftState; vault?: VaultCat[]; held?: string[]; task?: number }
export interface DraftPlan { title: string; steps: string[]; source: number[]; state: DraftState; vault?: VaultCat[]; held?: Held[]; flagged?: VaultCat[]; none?: boolean; plan?: string }
export interface DraftSet { taint?: string; id: string; by: string; from: number; to: number; summary: string; items: DraftItem[]; plan?: DraftPlan; at: number;
  state: 'waiting' | 'decided' | 'undone'; decidedAt?: number; auto?: { level: number; at: number; seen?: number }; key?: string }
// Everything Haus did for the person without their tap, in order: kept in the room file and shown to them. `seen`:
// when the person said they had looked at it. A record they have not seen is never dropped (round 11, M3).
export interface AutoRecord { at: number; level: number; kind: 'plan' | 'drafts'; ref: string; by: string; what: string; seen?: number; key?: string }
// The friction log (owner, 2026-12-13: "you'll know best how to use and improve it as we use it together"): what
// slowed or confused an AI in Haus itself. `what` happened, what it `tried`, what it `wished` Haus did instead, and
// how much it cost: 1 a small problem, 2 it cost a lot of time, 3 it stopped the work. Kept in the room file on this
// computer, shown to the person, and theirs to save as the work list for the next version. Nothing sends it anywhere.
export const FRICTION_WORDS = ['', 'a small problem', 'cost a lot of time', 'stopped the work'] as const;
export interface Friction { id: number; by: string; at: number; version: string; severity: 1 | 2 | 3; /** its AI carried the "from outside" mark */ taint?: string; what: string; tried: string; wished: string }
// A model card the person has read (models.ts): when they tapped "I've read this", and the freedom level they chose
// to limit that model to, if they chose one. Only the person writes these.
export interface ModelAck { at: number; limit?: number }
// A question an AI asks the person, with 2 to 4 answers to tap (v0.2.10). Only the person answers it, in the browser.
export interface Ask { /** its AI carried the "from outside" mark */ taint?: string; id: string; by: string; question: string; options: string[]; recommended?: number; at: number;
  state: 'waiting' | 'answered' | 'skipped' | 'withdrawn'; answer?: number; decidedAt?: number; key?: string }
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
export interface Task { /** text in it came from a tainted AI (round 12, M1) */ taint?: string; /** the AIs whose marked text it holds */ taintBy?: string[]; /** the person wrote in it through Remote Mode */ via?: 'remote'; id: number; title: string; status: TaskStatus; owner: string; notes: string; by: string; at: number; updatedAt: number; updatedBy: string;
  titleBy?: string; notesBy?: string[]; suggest?: { by: string; at: number };
  /** the draft it came from, and the messages that draft named for it */ from?: { draft: string; source: number[] };
  /** the key id behind `owner`, when an AI holds it (round 11, H1) */ ownerKey?: string;
  /** plans an AI put up for this task, oldest first (v0.2.10: a plan can name its task) */ plans?: string[] }
export interface TaskPatch { title?: unknown; status?: unknown; owner?: unknown; notes?: unknown; takeover?: unknown; suggestDone?: unknown;
  /** set by Haus itself: why this text may carry instructions from outside the room */ taint?: string;
  /** an AI's notes are added to the end of the task's notes; this replaces them instead (v0.2.10) */ replaceNotes?: unknown }
/** A task is the person's when they made it or it is theirs to do. An AI can't change its title, status or owner. */
export const personsTask = (t: Task) => t.by === 'you' || t.owner === 'you';
/** Everyone whose words are in the task's title or notes. A task from before v0.2.00's round 10 names who made it and who last changed it. */
export const taskAuthors = (t: Task): string[] => [...new Set(t.titleBy !== undefined ? [t.titleBy, ...(t.notes ? t.notesBy ?? [] : [])] : [t.by, t.updatedBy])];
export const PERSONS_TASK = 'is the person\'s: an AI can\'t change its title, status or owner. Send notes (they are added under your name) or suggestDone: true (the person confirms it in Haus).';
// An AI's handoff notes (v0.2): a scratchpad each AI keeps for its own next session. Only that AI writes it; the
// person and the other AIs can read it.
export interface Notes { ai: string; text: string; at: number; key?: string; /** written while its AI was tainted (round 12, M1) */ taint?: string;
  /** v0.4.3: the page of Claude (API), which has no tools: Haus sends it with every answer. The person can change it too. */ page?: true;
  /** the person changed it last */ by?: 'you'; /** may hold what the person wrote to this AI alone: no other AI gets it */ alone?: true;
  /** earlier versions, newest first */ prev?: PageText[]; /** a change this AI proposes: nothing until the person keeps it. `outside`: it had text from outside in front of it */ held?: PageText;
  /** Claude had text from outside in front of it when it wrote this: stays until the person takes it off */ outside?: true; /** random, for the digest in the work record; erased with the text */ salt?: string; unrecorded?: true }
/** How many lines were added and taken away between two versions, in order: a line that moved counts as one of each, because
 *  a line under another heading can mean the opposite. `changedLines` in ui/room.js shows the same difference. */
export function lineDiff(was: string, now: string): [number, number] {
  const split = (s: string) => s ? s.split('\n') : [], a = split(was), b = split(now);
  let row = new Uint16Array(b.length + 1);   // the longest run of lines both have, in order
  for (const l of a) {
    const next = new Uint16Array(b.length + 1);
    for (let k = 0; k < b.length; k++) next[k + 1] = l === b[k] ? row[k] + 1 : Math.max(row[k + 1], next[k]);
    row = next;
  }
  return [b.length - row[b.length], a.length - row[b.length]];
}
/** A page read back from the file: anything that is not what Haus writes (too long, or no usable time) is left out. */
const cleanPage = (n: Notes): Notes => {
  const { prev, held, ...rest } = n, time = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= 8.64e15;
  const ok = (v: unknown): v is PageText => !!v && typeof v === 'object' && typeof (v as PageText).text === 'string' && (v as PageText).text.length <= STORE.maxPage && time((v as PageText).at);
  const salted = <T extends { salt?: string }>(v: T): T => { const { salt, ...x } = v; return (typeof salt === 'string' && /^[0-9a-f]{64}$/.test(salt) ? { ...x, salt } : x) as T; };
  return n.page ? { ...salted(rest), text: n.text.length <= STORE.maxPage ? n.text : '', at: time(n.at) ? n.at : 1, ...(Array.isArray(prev) && prev.some(ok) ? { prev: prev.filter(ok).slice(0, STORE.maxPageBack).map(salted) } : {}), ...(ok(held) ? { held: salted(held) } : {}) } : rest;
};
const PAGE_DID: readonly PageDid[] = ['page-waits', 'page-busy', 'page-moved', 'page-long', 'page-cut', 'page-two', 'page-odd', 'later', 'later-odd', 'later-full', 'later-board', 'later-private'];
/** What Haus noted on a message about the notes page, read back from the file: only what Haus itself writes there. */
const cleanDid = (m: Message): Message => {
  if (!m || typeof m !== 'object' || (m.did === undefined && m.lines === undefined && m.held === undefined)) return m;
  const { did, lines, held, ...rest } = m, known = Array.isArray(did) ? did.filter(d => PAGE_DID.includes(d)) : [];
  if (!known.length) return rest;
  return { ...rest, did: known, ...(Array.isArray(lines) && lines.length === 2 && lines.every(x => Number.isSafeInteger(x) && x >= 0) ? { lines } : {}), ...(Number.isSafeInteger(held) ? { held } : {}) };
};
/** A line by Haus, and a message that carries something to decide (a plan, a question, drafts, a change to Claude's page),
 *  takes no reactions in any state: a thumbs up next to Sign or Keep could be taken for one. */
export const takesReactions = (m: Message): boolean => !m.sys && !m.plan && !m.ask && !m.drafts && !m.held;
export const REACT_NOT_HERE = 'Reactions go on ordinary messages, not on plans, questions, drafts, page changes or lines by Haus: those need a real decision.';
const cleanReacted = (m: Message): Message => {
  if (!m || typeof m !== 'object' || m.reactions === undefined) return m;
  const { reactions, ...rest } = m, ok = takesReactions(m) ? cleanReactions(reactions, name) : [];
  return ok.length ? { ...rest, reactions: ok } : rest;
};
export interface PageText { text: string; at: number; by?: 'you'; alone?: true; outside?: true; salt?: string; /** its entry could not be written to the work record, so there is nothing to compare it with */ unrecorded?: true }
/** What the person's own page gets: no salt, and whether the text is the one the work record says was last kept or saved. */
export type PageCheck = 'match' | 'differs' | 'unknown';
export type PageView = Notes & { check?: PageCheck; held?: PageText & { check?: PageCheck } };
/** Ties an entry in the work record to the exact words without holding them. The salt (32 random bytes) is kept only with
 *  the text in the room file, so once both are erased the words can't be guessed from the digest (Vigil's review). */
export const pageDigest = (salt: string, text: string): string => createHash('sha256').update(Buffer.from(salt, 'hex')).update(text, 'utf8').digest('hex');
const PAGE_ENTRIES = ['page-changed', 'page-mark-off', 'page-erased'] as const;
/** What an entry about the page says it was from then on: its length, a digest of its words, and its marks. */
const pageState = (x: { text: string; salt?: string; outside?: true; alone?: true }) => ({ size: x.text.length, ...(x.text && x.salt ? { digest: pageDigest(x.salt, x.text) } : {}), outside: !!x.outside, private: !!x.alone });
/** Compares words and marks with such an entry. */
const sameState = (x: PageText | Notes, d: Record<string, unknown> | undefined): PageCheck => {
  if (!d) return 'unknown';
  if ((typeof d.outside === 'boolean' && d.outside !== !!x.outside) || (typeof d.private === 'boolean' && d.private !== !!x.alone)) return 'differs';
  if (d.size !== 0 && typeof d.digest !== 'string') return 'unknown';
  if (d.size === 0 ? x.text : !x.text || !x.salt || d.digest !== pageDigest(x.salt, x.text)) return 'differs';
  return typeof d.outside === 'boolean' && typeof d.private === 'boolean' ? 'match' : 'unknown';
};
const newSalt = () => randomBytes(32).toString('hex');
// Safe-by-default first run & permission grant log (v0.2.12). Every permission grant, change, skip, or undo is logged.
export interface FirstRunState { state: 'pending' | 'done' | 'skipped'; at?: number }
export type PermKind = 'first_run' | 'control' | 'self_name' | 'legacy_key' | 'ai_connect' | 'ai_revoke' | 'ai_limit' | 'claude_desktop_config' | 'ai_pause' | 'setup_proposal' | 'file_scope' | 'outside_access' | 'mask_mint' | 'mask_revoke' | 'mode' | 'extra' | 'ask_claude';
export interface PermissionEvent { id: string; at: number; perm: PermKind; action: 'grant' | 'revoke' | 'change' | 'skip' | 'undo'; from: string; to: string;
  risk: 'normal' | 'high'; confirmed: 'single' | 'double' | 'none' | 'password'; source: 'first_run' | 'permissions' | 'connect' | 'room' | 'setup_proposal' | 'undo' | 'masks' | 'security'; detail?: string;
  /** who made the change, as the work record names actors; left out = the person in Home ("you"). No caller sets it yet: every change comes from a person-only route. */ by?: string }
export interface ExternalConfigWrite { file: string; backup?: string; created: boolean; at: number }
/** An AI's mask record in room.json. Immutable once made; revoking the key leaves a tombstone. Since v0.3.5 `mask` is the
 *  recipe drawn from the AI's key (`keyMark: true`); a record without `keyMark` holds a look picked at minting before
 *  v0.3.5, kept as history only (the mark shown is always drawn from the key). An `expression` an AI set before v0.3.5
 *  is dropped when the room loads. */
export interface StoredMask { mask: FrozenMask; aiName: string; mintedAt: number; revokedAt?: number; experienceCheckpoint?: ExperienceCheckpoint; experience?: ExperienceLink[]; keyMark?: true }
export const HANDOFF_STATES = ['ready_for_review', 'in_progress', 'blocked', 'shipped'] as const;
export type HandoffState = typeof HANDOFF_STATES[number];
export const HANDOFF_VERIFICATIONS = ['passed', 'partial', 'unverified'] as const;
export type HandoffVerification = typeof HANDOFF_VERIFICATIONS[number];
/** Structured shared-workspace AI handoff card (co-designed with Claude). Only human verification feeds ExperienceChain. */
export interface HandoffCard { /** its AI carried the "from outside" mark */ taint?: string; id: string; by: string; ai: boolean; key?: string; to?: string; task: string; state: HandoffState;
  files: string[]; openQuestions: string[]; verification: HandoffVerification; proof?: string; at: number; verifiedAt?: number }
export interface State { v: 1; messages: Message[]; plans: Plan[]; next: number; look?: Record<string, unknown>; paused?: boolean; setup?: SetupProposal; control?: number;
  /** v0.4.0: where the work record had got to (worklog.ts Anchor), kept here too so a wiped or rolled-back record shows */ recordHead?: { seq: number; hash: string };
  tasks: Task[]; nextTask: number; notes: Notes[]; seen: Seen[];
  person?: string; asks: Ask[]; changes: Change[]; nextChange: number;
  drafts: DraftSet[]; auto: AutoRecord[]; selfName?: boolean; /** the person folded their AIs away */ aisHidden?: boolean; askClaude?: boolean; tips?: string[]; /** v0.4.3: Claude API's limits across restarts */ claudeUse?: ClaudeUse;
  friction: Friction[]; nextFriction: number; models: Record<string, ModelAck>; taints?: Taint[];
  /** v0.2.11: the person's routing table, the record of work that moved up, and each open task's tier now */ routing?: Table; moves?: Move[]; tiers?: Record<string, Tier>;
  /** what routing learned here (route.ts) and how each task was routed last */ learned?: Learned[]; outcomes?: Outcome[]; routed?: Record<string, { by: string; kind: Kind | 'unsorted'; tier: Tier; ai?: string; words?: string[] }>;
  /** v0.2.12: first-launch setup state, structured permission grant log, and external config backups for one-tap undo */
  firstRun?: FirstRunState; permissionsLog?: PermissionEvent[]; externalWrites?: ExternalConfigWrite[];
  /** v0.2.15: stable Home owner key fingerprint (non-secret), owner-minted frozen AI masks, and structured AI handoffs */
  ownerKeyId?: string; masks?: Record<string, StoredMask>; handoffs?: HandoffCard[];
  /** v0.3.0 (#52 item 2): person acknowledged the plain warning before skipping the DPAPI recovery key offer */
  recoveryDismissed?: boolean;
  /** when the recovery key was last replaced; shown in Home until the person dismisses it (outside review finding 2) */
  recoveryReplacedAt?: number;
  /** v0.3.4: when the person last typed back the recovery key now on disk (proof it was seen, not that it is kept safe) */
  recoveryConfirmedAt?: number;
  /** v0.3.4 (review round 2): SHA-256 of the master.key.recovery that was typed back, so another file does not count */
  recoveryConfirmedHash?: string;
  /** v0.3.2 (owner, 12-17): when the person said they understand what having no Home password means (or never) */
  noPasswordAckAt?: number;
  /** v0.3.3 (owner, 12-18): how Haus runs here, chosen on the first-run split screen (unset = not chosen yet, and
   *  Institution rules apply), and the extras the owner allowed one by one while in Institution mode */
  mode?: HausMode; extrasAllowed?: ExtraId[];
  /** Home password (#68): lock Home after this many minutes with no activity from the person (0 = never). */
  autoLockMin?: number;
  /** v0.3.0 (A3, #58): per-AI unprompted idle limit policy and persisted usage (sealed in room.json; survives restarts) */
  idlePolicy?: IdlePolicy; idleUsage?: Record<string, IdleUsage>; lastPersonAt?: number }
/** What Claude API's limits count, kept so that a restart does not start them again: what was used (claude-api.ts reads
 *  it back), the person's own daily limit and Off, and the requests AIs made (server.ts: ASK_CLAUDE). */
export interface ClaudeUse { used?: unknown; cap?: number; off?: true; asks?: ClaudeAsks }
export interface ClaudeAsks { times: { slot: string; at: number }[]; chain: [number, number][]; read: [string, number][]; about: [string, number][] }
export interface IdlePolicy { timeoutMinutes: number; maxCalls: number }
export interface IdleUsage { calls: number; minutes: number; lastUnpromptedAt: number; paused?: boolean; pausedReason?: string }
export const IDLE_DEFAULT: IdlePolicy = { timeoutMinutes: 15, maxCalls: 20 };
// Taint through the room (round 11; Gemini's review). Haus can't see what an AI reads outside it, so taint starts
// where Haus can see it: a post its author marks as drawing on outside content (a web page, a file from elsewhere,
// a paste), the person's own post marked as a paste from outside, and any post by an AI that is tainted. An AI that
// is handed a tainted post (read, wait, catch-up, changes, search) is tainted itself. A tainted AI gets nothing
// signed or accepted by Haus at any level: its plans and drafts wait for the person's tap, and its cards say why.
// It clears when the person signs one of its plans, or clears it in Home. Haus only sees what passes through it.
export interface Taint { ai: string; key?: string; why: string; at: number }
// What one AI has read: `id` the message it read up to; `got` messages past that which a wait or the changes feed
// already handed it; `seq` how far it read the changes feed; `at` when it last read.
export interface Seen { ai: string; id: number; got?: number[]; seq?: number; /** the newest reaction to its own messages it was told of */ rx?: number; at?: number; key?: string }
export const PERSON = 'the person';
export interface PostMore { /** told the message's number before anyone hears of the message */ first?: (id: number) => void; /** from a connection Haus can't tell apart (the old shared key) */ unverified?: boolean; /** explicit key id (e.g. Claude API key fingerprint) */ key?: string; plan?: string; ask?: string; drafts?: string; to?: string; re?: unknown; refs?: unknown; /** the text draws on content from outside the room */ outside?: unknown; /** #59 G2: message arrived via Remote Mode network gate */ via?: 'remote'; did?: PageDid[]; lines?: [number, number]; held?: number }
// Your AI suggests how your Home should look and how freely it may act (owner, 2026-12-13: "have your AI's as they
// know you customize your setup"). Nothing applies until you approve it in the browser.
export interface SetupProposal { id: string; by: string; look: Record<string, unknown>; control: number; why: string; at: number; state: 'waiting' | 'approved' | 'declined'; key?: string }
// 4 (owner, 2026-12-13): the AIs act without asking, except on the vault (vault.ts). Only the person sets a level.
export const CONTROL_WORDS = ['ask me first', 'suggest', 'act and tell me', 'free in my space', 'full freedom'];
export const CONTROL = { max: 4, actAndTell: 2, fullFreedom: 4 } as const;
/** v0.3.3 (owner, 12-18): two ways to run Haus. Institution (the default): the extras below are off, their routes
 *  answer "not found" before any of their code runs, and AI freedom stops at level 2. Everyday: the extras can be
 *  turned on, each still off until the owner turns it on. Only extras that exist in this build are listed here. */
export type HausMode = 'institution' | 'everyday';
export const MODES: readonly HausMode[] = ['institution', 'everyday'];
export const EXTRAS = [
  { id: 'claude-api', name: 'Claude API in the room', what: 'Haus itself sends the room\'s messages to Anthropic with an API key you paste, and Claude answers in the room.' },
  { id: 'remote-ai', name: 'Web AIs through Remote Mode', what: 'AIs on the web sign in to your Home over the internet (only when Haus was started with --remote). Your own Remote Mode sign-in works in both modes.' },
  { id: 'high-freedom', name: 'AI freedom levels 3 and 4', what: '"Free in my space" and "full freedom". Institution mode stops at level 2, "act and tell me". Every plan still waits for your signature at every level.' },
  { id: 'self-name', name: 'AIs choose their own names', what: 'A connected AI may rename itself once. In Institution mode every AI keeps the name you gave it.' },
] as const;
export type ExtraId = typeof EXTRAS[number]['id'];
export const EXTRA_IDS: readonly ExtraId[] = EXTRAS.map(e => e.id);
/** The highest AI freedom level while 'high-freedom' is off. */
/** v0.3.5: a stored recipe counts as drawn from the key only if it is exactly the one `keyMark` draws. */
const isKeyMark = (m: FrozenMask, owner: string, kid: string): boolean => { const k = keyMark(owner, kid); return typeof k !== 'string' && k.recipeHash === m.recipeHash; };
/** v0.3.4: wrong last groups allowed before a shown recovery key is dropped (review round 1). */
export const RECOVERY_CONFIRM_TRIES = 3;
export const INSTITUTION_MAX_LEVEL = CONTROL.actAndTell;
export const LEVEL_CAPPED = 'Institution mode stops at level 2 ("act and tell me"). The person who runs this Haus can allow levels 3 and 4 on the Security tab, under "How Haus runs".';
/** The tips the page may show once and retire (v0.2.10). The page names one when its feature was used. */
export const TIPS = ['sign', 'ask', 'board', 'direct', 'drafts', 'level', 'reply', 'name', 'guide'] as const;
export type RoomEvent = { kind: 'message'; data: Message } | { kind: 'reaction'; data: { id: number; reactions: Reaction[] } } | { kind: 'reactionsCleared'; data: { key: string } } | { kind: 'plan'; data: Plan } | { kind: 'pause'; data: { paused: boolean } }
  | { kind: 'task'; data: Task } | { kind: 'notes'; data: PageView } | { kind: 'ask'; data: Ask } | { kind: 'person'; data: { name: string } }
  | { kind: 'drafts'; data: DraftSet } | { kind: 'control'; data: { control: number } } | { kind: 'auto'; data: AutoRecord; /** a plan Haus signed: its words, for the log */ text?: { title: string; steps: string[] } }
  | { kind: 'autoseen'; data: AutoRecord[] }
  | { kind: 'gone'; data: { tasks: number[] } } | { kind: 'tips'; data: { tips: string[] } } | { kind: 'selfname'; data: { allow: boolean } } | { kind: 'taint'; data: Taint[] } | { kind: 'routing'; data: { table: Table; suggest: ReturnType<typeof suggestions> } }
  | { kind: 'friction'; data: Friction } | { kind: 'models'; data: Record<string, ModelAck> }
  | { kind: 'permissions'; data: { firstRun: FirstRunState; log: PermissionEvent[] } }
  | { kind: 'masks'; data: Record<string, StoredMask> }
  | { kind: 'handoff'; data: HandoffCard };

let atomicTmpSeq = 0;
const WIN_RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
const WAIT_BUF = new Int32Array(new SharedArrayBuffer(4));

/** Retries atomic rename across transient Windows 10 Defender / Search Indexer file locks without leaving orphan .tmp files. */
export function atomicRenameSync(tmp: string, dest: string, renameFn: (a: string, b: string) => void = renameSync): void {
  const delays = [5, 10, 20, 40, 80];
  for (let i = 0; ; i++) {
    try {
      renameFn(tmp, dest);
      return;
    } catch (e) {
      const code = String((e as NodeJS.ErrnoException)?.code ?? '');
      if (i < delays.length && WIN_RETRY_CODES.has(code)) {
        try { Atomics.wait(WAIT_BUF, 0, 0, delays[i]); } catch { /* main thread fallback */ }
        continue;
      }
      try { unlinkSync(tmp); } catch { /* ignore */ }
      throw e;
    }
  }
}

export function atomicWriteSync(dest: string, content: string, mode = 0o600): void {
  const tmp = `${dest}.${process.pid}.${++atomicTmpSeq}.tmp`;
  writeFileSync(tmp, content, { mode });
  if (process.platform !== 'win32') {
    try { chmodSync(tmp, mode); } catch { /* ignore */ }
  }
  atomicRenameSync(tmp, dest);
  if (process.platform !== 'win32') {
    try { chmodSync(dest, mode); } catch { /* ignore */ }
  }
}

const hardenedDirs = new Set<string>();
export function hardenDataDirAcl(dir: string): void {
  if (hardenedDirs.has(dir)) return;
  hardenedDirs.add(dir);
  if (process.platform !== 'win32') {
    try { chmodSync(dir, 0o700); } catch { /* ignore read-only mounts */ }
  }
}

export function dataDir(): string {
  const base = process.env.HAUS_HOME || (process.platform === 'win32' && process.env.APPDATA ? join(process.env.APPDATA, 'Haus') : join(homedir(), '.haus'));
  mkdirSync(base, { recursive: true, mode: 0o700 });
  hardenDataDirAcl(base);
  return base;
}

// Text from anyone is kept as plain text: control characters (except new lines and tabs) and bidi overrides removed.
export function plain(s: unknown, max: number): string {
  return String(s ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f\u2028\u2029]|\p{Cf}/gu, '').slice(0, max).replace(/\p{Cs}/gu, '').trim();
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
/** Is this message one an AI of this name may be given? By name only: the room's own check (`Room.sees`) also
 *  holds the key behind the name against the one the message was sent to. */
export const visibleTo = (m: Message, ai: string) => !m.to || m.to === ai;
/** What Haus made of a plan before it is put up (`dry`), or right after: the same reading either way. */
export interface PlanPreview { dry: true; verdict: Verdict; level: number; vault: VaultCat[]; flagged: VaultCat[]; found: VaultCat[]; none: boolean; held: Held[]; steps: number; /** why a real proposal would be refused right now, if it would */ refused?: string }
// A search reads a copy of each text made once, with letter case and compatibility forms folded away (round 11, M2:
// folding 5000 messages on every call took 846 ms and held the whole service). Plain English takes the short way.
const foldFast = (s: string) => /^[\x00-\x7f]*$/.test(s) ? s.toLowerCase() : s.normalize('NFKC').toUpperCase().toLowerCase().normalize('NFKC');
// Who a task belongs to: nobody (''), the person ('you'), or an AI by name.
const taskOwner = (s: unknown) => { const n = plain(s, 40).replace(/\s+/g, ' ').trim(); return !n ? '' : /^(you|the person|person|owner)$/i.test(n) ? 'you' : name(n); };

/** The settings a failed save puts back as they were. */
const LIMITS = ['paused', 'control', 'selfName', 'askClaude', 'idlePolicy', 'mode', 'extrasAllowed', 'models', 'taints', 'masks'] as const;
export class Room {
  #s: State;
  #file: string;
  readonly #startedAt = Date.now();
  #listeners = new Set<(e: RoomEvent) => void>();
  #later: NodeJS.Timeout | null = null;       // a read mark waiting to be written
  #hereSaved = new Map<string, number>();     // AI name -> when its "last here" was last put up for writing
  #names: () => readonly string[] = () => [];   // every connected AI's name, for telling "Claude" from "Claude Code"
  /** The service hands the room the names of the connections, so a mention is matched against the longest name. */
  setNames(f: () => readonly string[]) { this.#names = f; }
  #caps: (ai: string) => number | undefined = () => undefined;   // the level the person limits one connection to, if any
  /** The service hands the room each connection's own limit (keys.ts `cap`), set by the person alone. */
  setCaps(f: (ai: string) => number | undefined) { this.#caps = f; }
  // The key behind a live name and when that connection was made (round 11, H1). What the room keeps for an AI is
  // tied to that key: a message for it alone, its plans, the tasks it holds, its notes and its read mark. A name
  // alone is not enough, so a later connection that came by the same name is not handed any of it.
  #ids: (ai: string) => { id: string; at: number } | undefined = () => undefined;
  /** The service hands the room the key id behind each connection's name (keys.ts). */
  setIds(f: (ai: string) => { id: string; at: number } | undefined) { this.#ids = f; }
  #kid(ai: string | undefined): string | undefined { return ai && ai !== 'you' ? this.#ids(ai)?.id : undefined; }
  /** Is the thing kept under `recName` (and, since round 11, the key `recKey`) this AI's? A record from before keys
   *  were kept is this AI's only if its connection already existed when the record was made (`recAt`). */
  #owns(recName: string | undefined, recKey: string | undefined, recAt: number, ai: string): boolean {
    if (!recName || recName !== ai) return false;
    const k = this.#ids(ai);
    return recKey !== undefined ? k?.id === recKey : !k || k.at <= recAt;
  }
  /** Is this line this AI's own doing: one it wrote, or one Haus wrote because of what it did? Never news to it. */
  wrote(m: Message, ai: string): boolean { return (m.ai && m.who === ai) || m.actor === ai; }
  /** Is this message one the AI may be given? A message the person sent to one AI is that AI's alone: the AI of
   *  that name on that very connection. */
  sees(m: Message, ai: string): boolean { return !m.to || this.#owns(m.to, m.toKey, m.at, ai); }
  /** Does this AI hold this task? */
  holds(t: Task, ai: string): boolean { return this.#owns(t.owner, t.ownerKey, t.updatedAt, ai); }
  /** Is this plan this AI's own? */
  planOf(p: Plan, ai: string): boolean { return this.#owns(p.by, p.key, p.at, ai); }
  /** Are the notes kept under this AI's name its own (written on this connection)? */
  notesMine(ai: string): boolean { const n = this.#s.notes.find(x => x.ai === name(ai)); return !n || this.#owns(n.ai, n.key, n.at, name(ai)); }
  /** Once, when the service starts: what the room kept by name alone (before round 11) is tied to the key that
   *  holds the name now, where that connection is old enough to have been the one meant. */
  bindKeys() {
    let any = false;
    const bind = <T extends object>(rec: T, nameOf: string | undefined, at: number, field: keyof T) => {
      if (!nameOf || nameOf === 'you' || rec[field] !== undefined) return;
      const k = this.#ids(nameOf);
      if (k && k.at <= at) { (rec as Record<keyof T, unknown>)[field] = k.id; any = true; }
    };
    const s = this.#s;
    for (const m of s.messages) { bind(m, m.to, m.at, 'toKey'); bind(m, m.for, m.at, 'forKey'); }
    for (const p of s.plans) bind(p, p.by, p.at, 'key');
    for (const t of s.tasks) bind(t, t.owner, t.updatedAt, 'ownerKey');
    for (const n of s.notes) bind(n, n.ai, n.at, 'key');
    for (const x of s.seen) bind(x, x.ai, x.at ?? 0, 'key');
    for (const a of s.asks) bind(a, a.by, a.at, 'key');
    for (const d of s.drafts) bind(d, d.by, d.at, 'key');
    if (any) this.#save();
  }
  #folded = new Map<number, string>();        // message id -> its text as a search reads it, made when it is written
  #foldedPlans = new WeakMap<Plan, string>();
  /** How freely this one AI may act right now: the level the person set for all, or its own lower limit. */
  levelFor(ai: string): number { const cap = this.#caps(name(ai)); return Number.isInteger(cap) ? Math.max(0, Math.min(this.control(), cap as number)) : this.control(); }
  #dir: string;
  #keyInfo: OpenedInstallKey;
  #sealNotices: string[] = [];
  #patinaSecretCache: string | null = null;
  #expCache = new Map<string, { ckptHead: string; len: number; head: string; revoked: boolean; check: ExperienceChainVerification }>();
  #maxExpSeq = new Map<string, bigint>();
  #pendingRecovery: string | null = null;
  #pendingMisses = 0;   // v0.3.4: a recovery key shown, not yet typed back (memory only)
  /** Honest protection posture currently in effect for this data folder (#52 item 7). */
  protection(): { mode: string; statusLine: string; hasRecoveryKey: boolean; recoveryDismissed: boolean; password: boolean; autoLockMin: number; recoveryReplacedAt: number | null; noPasswordAck: boolean; homeChoiceMade: boolean; recoveryConfirmed: boolean; recoveryPending: boolean } {
    return {
      mode: this.#keyInfo.mode,
      statusLine: this.#keyInfo.statusLine,
      hasRecoveryKey: hasRecoveryKey(this.#dir),
      recoveryDismissed: this.#s.recoveryDismissed === true,
      password: this.homePasswordOn() || hasHomePassword(this.#dir),
      autoLockMin: this.autoLockMinutes(),
      recoveryReplacedAt: typeof this.#s.recoveryReplacedAt === 'number' ? this.#s.recoveryReplacedAt : null,
      noPasswordAck: typeof this.#s.noPasswordAckAt === 'number',
      homeChoiceMade: this.homeChoiceMade(),
      recoveryConfirmed: this.recoveryConfirmed(),
      recoveryPending: this.#pendingRecovery !== null,
    };
  }
  /** v0.3.2 (owner, 12-17): before a first AI connects, the person either sets a Home password or says, in plain words,
   *  that they understand what having none means. Turning the password off asks again. */
  homeChoiceMade(): boolean { return this.homePasswordOn() || hasHomePassword(this.#dir) || typeof this.#s.noPasswordAckAt === 'number'; }
  ackNoPassword(): void { this.#s.noPasswordAckAt = Date.now(); this.#save(); log('home-no-password-understood', {}); }
  clearNoPasswordAck(): void { if (this.#s.noPasswordAckAt !== undefined) { delete this.#s.noPasswordAckAt; this.#save(); } }
  /** The recovery key was replaced: Home says so until the person dismisses it (outside review finding 2). */
  noteRecoveryReplaced(): void { this.#s.recoveryReplacedAt = Date.now(); this.#save(); }
  dismissRecoveryReplaced(): void { delete this.#s.recoveryReplacedAt; this.#save(); }
  /** Whether this run holds the install key through a Home password (opened or set with it), whatever the files say. */
  homePasswordOn(): boolean { return this.#keyInfo.password === true; }
  /** The install key now in use, after the Home password was set, changed or turned off (#68): same key, new wording. */
  setKeyInfo(k: OpenedInstallKey): void { if (k.kid !== this.#keyInfo.kid) throw new Error('a different install key'); this.#keyInfo = k; }
  /** Home password (#68): minutes with no activity from the person before Home locks itself; 0 = never. */
  autoLockMinutes(): number { const m = this.#s.autoLockMin; return typeof m === 'number' && (AUTO_LOCK_CHOICES as readonly number[]).includes(m) ? m : AUTO_LOCK_DEFAULT; }
  setAutoLockMinutes(m: unknown): string | null {
    if (typeof m !== 'number' || !(AUTO_LOCK_CHOICES as readonly number[]).includes(m)) return `Auto-lock is one of ${AUTO_LOCK_CHOICES.join(', ')} minutes (0 = never).`;
    this.#s.autoLockMin = m; this.#save(); log('home-autolock', { minutes: m }); return null;
  }
  /** Generates master.key.recovery once (never logged or stored plain) and returns the 128-bit recovery key. */
  /** v0.3.4 (owner's Win10 run, 12-18: a key made but never seen left a password with no way back): a new recovery
   *  key is only shown at first. It is written to disk, replacing any key there, only once the person types its last
   *  group back (confirmRecoveryKey). Until then the key already on disk keeps working, and a restart forgets the new one. */
  createRecoveryKey(): string {
    const key = generateRecoveryKey();
    this.#pendingRecovery = key; this.#pendingMisses = 0;
    log('seal-recovery-shown', { mode: this.#keyInfo.mode });
    return key;
  }
  /** The last group of the key shown, typed back (case and spaces ignored). Writes the key and returns 'replaced' or
   *  'created'; 'no-key' when no new key is waiting, 'mismatch' when the group is not right (the key keeps waiting). */
  confirmRecoveryKey(lastGroup: string): 'created' | 'replaced' | 'no-key' | 'mismatch' | 'dropped' {
    const key = this.#pendingRecovery;
    if (!key) return 'no-key';
    const want = Buffer.from(key.split('-').at(-1)!), got = Buffer.from(String(lastGroup).replace(/[^0-9a-z]/gi, '').toUpperCase());
    if (got.length !== want.length || !timingSafeEqual(got, want)) {
      // Review round 1 (attack): 4 hex characters are 65,536 guesses, so a key that is typed back wrong too often is
      // dropped and nothing on disk changes; the person makes a new one.
      this.#pendingMisses++;
      log('seal-recovery-confirm-mismatch', { misses: this.#pendingMisses });
      if (this.#pendingMisses >= RECOVERY_CONFIRM_TRIES) { this.#pendingRecovery = null; this.#pendingMisses = 0; return 'dropped'; }
      return 'mismatch';
    }
    const replacing = hasRecoveryKey(this.#dir);
    writeRecoveryKeyFile(this.#dir, this.#keyInfo.imk, key);
    this.#pendingRecovery = null; this.#pendingMisses = 0;
    delete this.#s.recoveryDismissed;
    this.#s.recoveryConfirmedAt = Date.now(); this.#s.recoveryConfirmedHash = this.#recoveryFileHash();
    this.#save();
    log('seal-recovery-created', { mode: this.#keyInfo.mode, confirmed: true });
    return replacing ? 'replaced' : 'created';
  }
  /** A key shown but not typed back is dropped (the person closed it, or started over). */
  dropPendingRecoveryKey(): boolean { const had = this.#pendingRecovery !== null; this.#pendingRecovery = null; this.#pendingMisses = 0; return had; }
  /** Whether the recovery key on disk was typed back by the person (v0.3.4), or proven by a reset with it. A key made
   *  by v0.3.3 or older counts as not confirmed: Haus can't tell whether it was ever seen. */
  recoveryConfirmed(): boolean {
    return hasRecoveryKey(this.#dir) && typeof this.#s.recoveryConfirmedAt === 'number' && this.#s.recoveryConfirmedHash === this.#recoveryFileHash();
  }
  #recoveryFileHash(): string {
    try { return createHash('sha256').update(readFileSync(join(this.#dir, 'master.key.recovery'))).digest('hex'); } catch { return ''; }
  }
  /** A reset with the recovery key on the lock screen proves the person has it. */
  markRecoveryConfirmed(): void { if (hasRecoveryKey(this.#dir)) { this.#s.recoveryConfirmedAt = Date.now(); this.#s.recoveryConfirmedHash = this.#recoveryFileHash(); this.#save(); } }
  /** Records that the person read the plain warning and chose to skip creating a recovery key for now. */
  dismissRecoveryOffer(): void {
    this.#s.recoveryDismissed = true;
    this.#save();
    log('seal-recovery-dismissed', { mode: this.#keyInfo.mode });
  }
  /** Non-secret notices from startup sealing (restored .unreadable-* files, migration errors, remaining plain .v02-backup copies). */
  sealNotices(): readonly string[] {
    const out = [...(this.#unsaved ? [UNSAVED] : []), ...this.#sealNotices];
    const backups = ['room.json.v02-backup', 'ai-keys.json.v02-backup', 'patina-secret.v02-backup'].filter(f => existsSync(join(this.#dir, f)));
    if (backups.length) {
      out.push(`An unencrypted backup from v0.2 is still on this computer (${backups.join(', ')}). Haus deletes it the next time it starts without a problem.`);
    }
    return out;
  }
  constructor(dir = dataDir(), keyInfo?: OpenedInstallKey) {
    this.#dir = dir;
    this.#file = join(dir, 'room.json');
    this.#keyInfo = keyInfo ?? openInstallKey(dir);
    const restored = recoverUnreadableSealedFiles(dir, ['room.json', 'ai-keys.json', 'patina-secret'], this.#keyInfo.imk);
    if (restored.length) {
      log('seal-restored-unreadable', { restored });
      this.#sealNotices.push(`Haus put back encrypted files that an older version of Haus had renamed: ${restored.join(', ')}.`);
    }
    this.#s = { v: 1, messages: [], plans: [], next: 1, tasks: [], nextTask: 1, notes: [], seen: [], asks: [], changes: [], nextChange: 1, drafts: [], auto: [], friction: [], nextFriction: 1, models: {}, handoffs: [] };
    let pendingMigrateText: string | null = null;
    if (existsSync(this.#file)) {
      // A plain file Haus can't read (damaged, or not a room) is set aside under a new name, never overwritten.
      // A sealed HAUSENC1 file that fails decryption OR decrypts to non-room data throws SealedStoreError (never renamed or overwritten).
      let wasSealed = false;
      try {
        const loaded = readSealedText(this.#file, this.#keyInfo.imk, 'room', { autoMigrate: false });
        wasSealed = !!loaded?.sealed;
        if (loaded?.cleanedBackup) {
          log('seal-backup-removed', { file: loaded.cleanedBackup });
        }
        const j = loaded ? JSON.parse(loaded.text) : null;
        if (j && j.v === 1 && Array.isArray(j.messages) && Array.isArray(j.plans)) {
          j.messages = j.messages.map(cleanDid).map(cleanReacted);
          if (loaded?.needsMigration) pendingMigrateText = loaded.text;
          const top = j.messages.reduce((n: number, m: Message) => Math.max(n, Number(m?.id) || 0), 0);
          // A room from v0.1 has no board, notes or read marks yet: they start empty.
          const tasks: Task[] = Array.isArray(j.tasks) ? j.tasks.filter((t: Task) => t && Number.isInteger(t.id) && typeof t.title === 'string') : [];
          this.#s = { ...j, next: Math.max(Number(j.next) || 1, top + 1), paused: j.paused === true, tasks,
            nextTask: Math.max(Number(j.nextTask) || 1, tasks.reduce((n, t) => Math.max(n, t.id), 0) + 1),
            notes: Array.isArray(j.notes) ? j.notes.filter((n: Notes) => n && typeof n.ai === 'string' && typeof n.text === 'string').map(cleanPage) : [],
            seen: Array.isArray(j.seen) ? j.seen.filter((x: Seen) => x && typeof x.ai === 'string' && Number.isInteger(x.id))
              .map((x: Seen) => ({ ai: x.ai, id: x.id, ...(Array.isArray(x.got) ? { got: x.got.filter(Number.isInteger).slice(-STORE.maxGot) } : {}), ...(Number.isInteger(x.seq) ? { seq: x.seq } : {}), ...(Number.isSafeInteger(x.rx) ? { rx: saneTime(x.rx!) } : {}), ...(Number.isFinite(x.at) ? { at: x.at } : {}) })) : [],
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
            nextFriction: 1, models: {},
            routing: j.routing ? (r => typeof r === 'string' ? undefined : r)(cleanTable(j.routing)) : undefined,
            moves: Array.isArray(j.moves) ? j.moves.filter((m: Move) => m && Number.isFinite(m.at) && typeof m.to === 'string').slice(-500) : [],
            tiers: j.tiers && typeof j.tiers === 'object' && !Array.isArray(j.tiers) ? Object.fromEntries(Object.entries(j.tiers).filter(([k, v]) => /^\d+$/.test(k) && ['light', 'standard', 'deep'].includes(v as string))) as Record<string, Tier> : {},
            learned: Array.isArray(j.learned) ? j.learned.filter((l: Learned) => l && typeof l.word === 'string' && KINDS.includes(l.kind)).slice(0, 2000) : [],
            outcomes: Array.isArray(j.outcomes) ? j.outcomes.filter((o: Outcome) => o && typeof o.tier === 'string').slice(0, 100) : [],
            routed: j.routed && typeof j.routed === 'object' && !Array.isArray(j.routed) ? j.routed : {},
            taints: Array.isArray(j.taints) ? j.taints.filter((t: Taint) => t && typeof t.ai === 'string' && typeof t.why === 'string' && Number.isFinite(t.at)).slice(-STORE.maxSeen) : [],
            firstRun: j.firstRun && typeof j.firstRun === 'object' && ['pending', 'done', 'skipped'].includes(j.firstRun.state)
              ? { state: j.firstRun.state, ...(Number.isFinite(j.firstRun.at) ? { at: j.firstRun.at } : {}) }
              : (j.messages.length || j.plans.length || tasks.length || (Number(j.control) || 0) > 0) ? { state: 'done' } : { state: 'pending' },
            permissionsLog: Array.isArray(j.permissionsLog) ? j.permissionsLog.filter((e: PermissionEvent) => e && typeof e.id === 'string' && Number.isFinite(e.at) && typeof e.perm === 'string' && typeof e.action === 'string').slice(-STORE.maxPermLog) : [],
            externalWrites: Array.isArray(j.externalWrites) ? j.externalWrites.filter((w: ExternalConfigWrite) => w && typeof w.file === 'string' && Number.isFinite(w.at)).slice(-16) : [],
            ownerKeyId: typeof j.ownerKeyId === 'string' && /^owner-[a-f0-9]{16,64}$/.test(j.ownerKeyId) ? j.ownerKeyId : undefined,
            masks: {},
            handoffs: Array.isArray(j.handoffs) ? j.handoffs
              .filter((h: HandoffCard) => h && typeof h.id === 'string' && /^[a-f0-9]{12}$/.test(h.id) && typeof h.by === 'string' && typeof h.task === 'string' && HANDOFF_STATES.includes(h.state) && HANDOFF_VERIFICATIONS.includes(h.verification) && Number.isFinite(h.at))
              .map((h: HandoffCard) => ({
                id: h.id,
                by: plain(h.by, 40) || 'AI',
                ai: h.ai === true,
                ...(typeof h.key === 'string' && /^[a-z0-9_-]{8,64}$/i.test(h.key) ? { key: h.key } : {}),
                ...(typeof h.to === 'string' && plain(h.to, 40) ? { to: plain(h.to, 40) } : {}),
                task: plain(h.task, 160),
                state: h.state,
                files: Array.isArray(h.files) ? h.files.filter((f): f is string => typeof f === 'string').map(f => plain(f, 180)).filter(Boolean).slice(0, 12) : [],
                openQuestions: Array.isArray(h.openQuestions) ? h.openQuestions.filter((q): q is string => typeof q === 'string').map(q => plain(q, 200)).filter(Boolean).slice(0, 6) : [],
                verification: h.verification,
                ...(typeof h.proof === 'string' && plain(h.proof, 200) ? { proof: plain(h.proof, 200) } : {}),
                at: h.at,
                ...(Number.isFinite(h.verifiedAt) ? { verifiedAt: h.verifiedAt } : {}),
              }))
              .slice(-STORE.maxHandoffs) : [] };
          if (this.#s.ownerKeyId && j.masks && typeof j.masks === 'object' && !Array.isArray(j.masks)) {
            const loadedMasks: Record<string, StoredMask> = {};
            const expectedOwner = this.#s.ownerKeyId;
            for (const [kid, rec] of Object.entries(j.masks as Record<string, StoredMask>).slice(0, STORE.maxMasks * 4)) {
              if (!/^[a-z0-9_-]{8,64}$/i.test(kid) || !rec || typeof rec !== 'object' || !verifyFrozenMask(rec.mask)) continue;
              if (rec.mask.aiKeyId !== kid || rec.mask.ownerKeyId !== expectedOwner || !Number.isFinite(rec.mintedAt) || rec.mintedAt <= 0) continue;
              const exp = Array.isArray(rec.experience) ? rec.experience.slice(0, STORE.maxExperienceLinks) : undefined;
              const ck = rec.experienceCheckpoint;
              const validCkpt = ck && typeof ck === 'object' && !Array.isArray(ck)
                && parseSafeBigInt(ck.lastSeq) !== null
                && parseSafeBigInt(ck.totalCount) !== null
                && parseSafeBigInt(ck.epochsFolded) !== null
                && parseSafeBigInt(ck.activeWeeks) !== null
                && typeof ck.headDigest === 'string' && /^[a-f0-9]{64}$/.test(ck.headDigest)
                && typeof ck.checkpointMac === 'string' && /^[a-f0-9]{64}$/.test(ck.checkpointMac)
                ? ck : undefined;
              loadedMasks[kid] = {
                mask: rec.mask,
                aiName: plain(rec.aiName, 40) || 'AI',
                mintedAt: rec.mintedAt,
                ...(Number.isFinite(rec.revokedAt) ? { revokedAt: rec.revokedAt } : {}),
                ...(validCkpt ? { experienceCheckpoint: validCkpt } : {}),
                ...(exp?.length ? { experience: exp } : {}),
                ...(rec.keyMark === true && isKeyMark(rec.mask, expectedOwner, kid) ? { keyMark: true as const } : {}),
              };
            }
            this.#s.masks = loadedMasks;
          }
          this.#s.nextFriction = Math.max(Number(j.nextFriction) || 1, this.#s.friction.reduce((n, f) => Math.max(n, f.id), 0) + 1);
          if (j.models && typeof j.models === 'object' && !Array.isArray(j.models)) for (const [id, a] of Object.entries(j.models as Record<string, ModelAck>).slice(0, STORE.maxModelAcks)) {
            if (/^[a-z0-9-]{1,40}$/.test(id) && a && Number.isFinite(a.at)) this.#s.models[id] = { at: a.at, ...(Number.isInteger(a.limit) && a.limit! >= 0 && a.limit! < CONTROL.max ? { limit: a.limit } : {}) };
          }
          const level = Number(j.control);
          if (Number.isInteger(level) && level >= 0 && level <= CONTROL.max) this.#s.control = level; else delete this.#s.control;
          if (j.selfName === true) this.#s.selfName = true; else delete this.#s.selfName;
          if (j.aisHidden === true) this.#s.aisHidden = true; else delete this.#s.aisHidden;
          if (j.askClaude === true) this.#s.askClaude = true; else delete this.#s.askClaude;
          if (!j.claudeUse || typeof j.claudeUse !== 'object' || Array.isArray(j.claudeUse)) delete this.#s.claudeUse;
          if (Array.isArray(j.tips)) this.#s.tips = j.tips.filter((t: unknown) => (TIPS as readonly unknown[]).includes(t)); else delete this.#s.tips;
          this.#s.nextChange = Math.max(Number(j.nextChange) || 1, this.#s.changes.reduce((n, c) => Math.max(n, c.seq), 0) + 1);
          if (typeof j.person === 'string' && plain(j.person, STORE.maxPersonName)) this.#s.person = plain(j.person, STORE.maxPersonName); else delete this.#s.person;
          if (j.recoveryDismissed === true) this.#s.recoveryDismissed = true; else delete this.#s.recoveryDismissed;
          if (typeof j.recoveryReplacedAt === 'number' && Number.isFinite(j.recoveryReplacedAt)) this.#s.recoveryReplacedAt = j.recoveryReplacedAt; else delete this.#s.recoveryReplacedAt;
          if (typeof j.recoveryConfirmedAt === 'number' && Number.isFinite(j.recoveryConfirmedAt)) this.#s.recoveryConfirmedAt = j.recoveryConfirmedAt; else delete this.#s.recoveryConfirmedAt;
          if (typeof j.recoveryConfirmedHash === 'string') this.#s.recoveryConfirmedHash = j.recoveryConfirmedHash; else delete this.#s.recoveryConfirmedHash;
          if (typeof j.noPasswordAckAt === 'number' && Number.isFinite(j.noPasswordAckAt)) this.#s.noPasswordAckAt = j.noPasswordAckAt; else delete this.#s.noPasswordAckAt;
          if ((MODES as readonly unknown[]).includes(j.mode)) this.#s.mode = j.mode; else delete this.#s.mode;
          if (Array.isArray(j.extrasAllowed)) { const ok = [...new Set(j.extrasAllowed.filter((x: unknown) => (EXTRA_IDS as readonly unknown[]).includes(x)))] as ExtraId[]; if (ok.length) this.#s.extrasAllowed = ok; else delete this.#s.extrasAllowed; } else delete this.#s.extrasAllowed;
        } else if (wasSealed) {
          throw new SealedStoreError('BAD_CONTENT', 'Haus opened room.json, but it does not hold a valid Haus room. Nothing was changed on disk. Put back a backup of your Haus folder.');
        } else this.#setAside(dir);
      } catch (e) {
        if (e instanceof SealedStoreError) throw e;
        if (wasSealed) throw new SealedStoreError('BAD_CONTENT', 'Haus opened room.json, but its contents are damaged. Nothing was changed on disk. Put back a backup of your Haus folder.');
        this.#setAside(dir);
      }
      // M2/M5: migrate validated plain room.json AFTER state is safely loaded, outside the parse try/catch.
      // Never silent: logs seal-plain-adopted and surfaces a standing Home notice.
      if (pendingMigrateText !== null) {
        try {
          migratePlainFile(this.#file, pendingMigrateText, this.#keyInfo.imk, 'room');
          log('seal-plain-adopted', { file: 'room.json' });
          this.#sealNotices.push('room.json was not encrypted, so Haus encrypted it. This is normal the first time you update from v0.2, and this notice goes away the next time you start Haus. If you were not updating, someone with access to this folder put an unencrypted copy there.');
        } catch (e: any) {
          const code = String(e?.code ?? e?.message ?? 'unknown');
          log('seal-migrate-failed', { file: 'room.json', code });
          this.#sealNotices.push(`Haus could not encrypt room.json yet (${code}). It is still using the unencrypted file, and will try to encrypt it at the next save or start.`);
        }
      }
    }
    for (const m of this.#s.messages) for (const r of m.reactions ?? []) this.#lastReact = Math.max(this.#lastReact, r.at);
    for (const x of this.#s.seen ?? []) this.#lastReact = Math.max(this.#lastReact, x.rx ?? 0);
    // N2 & M6: migrate an existing v0.2 plain patina-secret at startup using the already-opened keyInfo.
    if (existsSync(join(dir, 'patina-secret'))) {
      this.#patinaSecretCache = patinaSecretFor(dir, this.#keyInfo, (notice) => this.#sealNotices.push(notice));
    }
    // v0.3.3: a Home from before the mode choice runs under Institution rules until the person picks. What an extra
    // left stored (a level above 2, self-naming on) is taken down now, on disk too, so picking Everyday later raises
    // nothing by itself: the person raises again with the usual confirmations (review round 1).
    // Also on every start in Institution mode: a stored value an add-on left (written into the file by hand, say)
    // is brought down, so allowing the add-on later raises nothing by itself (review round 2).
    if (this.#s.mode !== 'everyday' && this.#s.mode !== undefined && this.#tighten()) { this.#save(); log('mode-institution-tightened', {}); }
    if (this.#s.mode === undefined && this.#tighten()) {
      this.#save();
      log('mode-unset-tightened', { control: this.#s.control ?? 0 });
      this.#sys('control', 'Haus now asks the person how it runs (Institution or Everyday). Until they pick, Institution rules apply: AI freedom is at level 2 ("act and tell me") at most, and AIs keep the names they have.');
    }
    this.#limits = this.#limitsNow();
  }
  // A room.json that is empty or not a room, next to files this Home encrypted, is a damaged room and not a new one: opening
  // an empty room would drop the pause, the limits and every key mark without a word (security review, v0.4.3).
  #setAside(dir: string) {
    if (['ai-keys.json', 'work-record.head', 'home-key'].some(f => { try { return isSealedBuffer(readFileSync(join(dir, f))); } catch { return false; } }))
      throw new SealedStoreError('BAD_CONTENT', 'room.json is empty or damaged, and other files here show this Haus was in use. Nothing was changed on disk. Put back a backup of your Haus folder. To start with an empty room instead, move room.json somewhere else, then start Haus again.');
    this.#backup();
  }
  #backup() { try { renameSync(this.#file, this.#file + '.unreadable-' + Date.now()); } catch { /* ignore */ } }
  #write() {
    if (this.#later) { clearTimeout(this.#later); this.#later = null; }
    writeSealedText(this.#file, JSON.stringify(this.#s), this.#keyInfo.imk, 'room');
    this.#unsaved = false; this.#limits = this.#limitsNow();
  }
  // A save that fails takes back any limit or permission that changed since the last good one, so a loosening nobody could
  // save never counts. While the person makes something stricter (`holding`, set by the server for that one request), the
  // change holds instead: Home says it is not saved yet, and Haus tries again every half minute (security review, v0.4.3).
  holding = false;
  #unsaved = false;
  #limits = '';
  unsaved(): boolean { return this.#unsaved; }
  /** What a Home that closes for a lock could not save, for the next one (homelock.ts): settings, the plans the person said no to
   *  and the Claude API switch. No message, note or key is in it. */
  held(): string | null { return this.#unsaved ? JSON.stringify({ limits: JSON.parse(this.#limitsNow()), no: this.#s.plans.filter(p => p.state === 'declined').map(p => p.id), claudeOff: this.claudeUse().off === true }) : null; }
  takeHeld(text: string): void {
    const h = JSON.parse(text) as { limits: Record<string, unknown>; no: string[]; claudeOff: boolean };
    this.#putLimits(h.limits);
    for (const p of this.#s.plans) if (p.state !== 'declined' && h.no.includes(p.id)) { p.state = 'declined'; p.decidedAt = Date.now(); }
    if (h.claudeOff) this.#s.claudeUse = { ...this.#s.claudeUse, off: true } as ClaudeUse;
    this.#saveOrSay();
  }
  #putLimits(was: Record<string, unknown>) { const s = this.#s as unknown as Record<string, unknown>; for (const k of LIMITS) if (was[k] === undefined) delete s[k]; else s[k] = was[k]; }
  #limitsNow(): string { return JSON.stringify(Object.fromEntries(LIMITS.map(k => [k, this.#s[k]]))); }
  #save() {
    if (this.holding) { this.#saveOrSay(); return; }
    try { this.#write(); }
    catch (e) {
      if (this.#limits) this.#putLimits(JSON.parse(this.#limits));
      throw e;
    }
  }
  #saveOrSay() {
    try { this.#write(); }
    catch (e) {
      if (e instanceof SealedStoreError) throw e;
      if (!this.#unsaved) log('save-failed', { file: 'room.json', code: String((e as NodeJS.ErrnoException).code ?? 'error') });
      this.#unsaved = true; this.#limits = this.#limitsNow();
      this.#retry ??= setTimeout(() => { this.#retry = null; if (this.#unsaved) { try { this.#saveOrSay(); } catch { /* Home is closed or locked */ } } }, 30_000).unref();
    }
  }
  #retry: NodeJS.Timeout | null = null;
  /** Writes what is still waiting (read marks, and what a full disk held back). Called when the service closes and when the program ends. */
  flush() { if (this.#later || this.#unsaved) this.#write(); }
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
    this.#folded.set(m.id, this.#foldOf(m));                   // the search's copy is made now, once (round 11, M2)
    if (this.#s.messages.length > STORE.maxMessages) for (const old of this.#s.messages.splice(0, this.#s.messages.length - STORE.maxMessages)) this.#folded.delete(old.id);
    this.#change(m.ai ? m.who : m.actor ?? 'you', 'message', m.id, m.actor ? `told (${m.sys})` : m.sys ? `decision (${m.sys})` : 'message');
    this.#save(); this.#emit({ kind: 'message', data: m });
  }
  #foldOf(m: Message): string { return foldFast(`${m.text}\n${m.about?.text ?? ''}\n${(m.refs ?? []).map(r => r.path).join('\n')}`); }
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
      if (!Number.isInteger(more.re) || !to || (ai && !this.sees(to, by))) return `reply_to names no message you can see (${String(more.re).slice(0, 12)})`;
      re = to.id;
    }
    if (more.to !== undefined && ai) return 'only the person writes to one AI alone';
    if (more.outside !== undefined && typeof more.outside !== 'boolean') return 'outside is true or false';
    const tw = more.outside === true ? (ai ? `${by} marked it as using text from outside the room` : 'the person marked it as pasted from outside')
      : ai && more.unverified === true ? 'came from a connection Haus can\'t tell apart (the old shared key)'
      : ai ? this.taintOf(by) && `${by} had read text from outside the room` : undefined;
    if (ai && more.outside === true) this.taint(by, 'this AI marked one of its posts as using text from outside the room');
    const senderKey = ai && !more.unverified ? (more.key ?? this.#kid(by)) : undefined;
    const m: Message = { id: this.#s.next++, who: by, ai, text: t, at: Date.now(), ...(senderKey ? { key: senderKey } : {}), ...(more.plan ? { plan: more.plan } : {}), ...(more.ask ? { ask: more.ask } : {}), ...(more.drafts ? { drafts: more.drafts } : {}),
      ...(more.to ? { to: more.to, ...(this.#kid(more.to) ? { toKey: this.#kid(more.to) } : {}) } : {}), ...(re !== undefined ? { re } : {}), ...(refs.length ? { refs } : {}), ...(tw ? { taint: tw } : {}), ...(more.via === 'remote' || !ai && this.overNetwork ? { via: 'remote' as const } : {}), ...(more.did?.length ? { did: more.did } : {}), ...(more.lines ? { lines: more.lines } : {}), ...(more.held ? { held: more.held } : {}) };
    more.first?.(m.id);
    this.#push(m);
    return m;
  }
  /** Puts an emoji on a message, or takes one's own back. It tells the open page and nothing else: no new line, no entry in
   *  the changes feed, no unread count, so it wakes no AI and asks Claude (API) nothing. `key`: an AI's own connection. */
  react(who: Who, ai: boolean, id: unknown, emoji: unknown, more: { remove?: unknown; key?: string; via?: 'remote' } = {}): { id: number; reactions: Reaction[] } | string {
    const by = ai ? name(who) : 'you';
    if (ai && !more.key) return 'only an AI with a connection of its own can react';
    if (more.remove !== undefined && more.remove !== null && typeof more.remove !== 'boolean') return 'remove is true or false';
    const m = Number.isInteger(id) ? this.message(id as number) : undefined;
    // A message for another AI alone and one that isn't there get the same answer: the refusal tells nothing.
    if (!m || (ai && !this.sees(m, by))) return `there is no message #${String(id).slice(0, 12)} you can see`;
    if (!takesReactions(m)) return REACT_NOT_HERE;
    const e = oneEmoji(emoji, ai);
    if (!e) return ai ? `emoji is one of: ${REACTIONS.map(r => `${r.e} (${r.word})`).join(', ')}` : 'pick one emoji';
    const was = m.reactions ?? [], own = (r: Reaction) => ai ? r.ai && r.key === more.key : !r.ai, there = was.some(r => own(r) && r.e === e);
    if (there === (more.remove !== true)) return { id: m.id, reactions: was };
    let now: Reaction[];
    if (more.remove === true) {
      now = was.filter(r => !(own(r) && r.e === e));
      // Its time is remembered only when the author was told of it: one never seen is news when it comes back.
      const at = was.find(r => own(r) && r.e === e)!.at;
      if (m.ai && (this.#seenOf(m.who)?.rx ?? 0) >= at) this.#putBefore.set(`${m.id} ${more.key ?? ''} ${e}`, at);
      if (this.#putBefore.size > REACTION_LIMITS.remembered) this.#putBefore.delete(this.#putBefore.keys().next().value!);
    }
    else {
      const max = ai ? REACTION_LIMITS.perAi : REACTION_LIMITS.person;
      if (was.filter(own).length >= max) return `${max} of your reactions are on that message already; take one back first`;
      if (ai && was.filter(r => r.ai).length >= REACTION_LIMITS.perMessage) return 'that message has no room for more reactions';
      // Always later than the one before, so "new since you looked" holds within one millisecond and when the clock is set back.
      // One put back after it was taken away keeps its first time: taking it off and on again is not news each time.
      const first = this.#putBefore.get(`${m.id} ${more.key ?? ''} ${e}`);
      if (first === undefined) this.#lastReact = Math.max(Date.now(), this.#lastReact + 1);
      now = [...was, { who: by, ai, e, at: first ?? this.#lastReact, ...(ai ? { key: more.key } : {}), ...(more.via === 'remote' || !ai && this.overNetwork ? { via: 'remote' as const } : {}) }];
    }
    const put = (l: Reaction[]) => { if (l.length) m.reactions = l; else delete m.reactions; };
    put(now);
    try { this.#save(); } catch (x) { put(was); throw x; }
    this.#emit({ kind: 'reaction', data: { id: m.id, reactions: now } });
    return { id: m.id, reactions: now };
  }
  #lastReact = 0;
  #putBefore = new Map<string, number>();   // in memory: after a restart one repeat is possible
  /** The person takes away every reaction one connection put anywhere, also after it was revoked. No AI has a way here. */
  clearReactions(key: unknown): { key: string; cleared: number } | string {
    if (typeof key !== 'string' || !key) return 'say whose: the key id of the connection';
    const had = this.#s.messages.filter(m => m.reactions?.some(r => r.key === key)).map(m => [m, m.reactions!] as const);
    if (!had.length) return { key, cleared: 0 };
    let cleared = 0;
    for (const [m, was] of had) { const left = was.filter(r => r.key !== key); cleared += was.length - left.length; if (left.length) m.reactions = left; else delete m.reactions; }
    try { this.#save(); } catch (x) { for (const [m, was] of had) m.reactions = was; throw x; }
    this.#emit({ kind: 'reactionsCleared', data: { key } });
    return { key, cleared };
  }
  /** Reactions others put on this AI's own messages since it last read the room in full, oldest first. */
  reactedTo(ai: string, key: string | undefined): { list: { id: number; who: string; e: string }[]; more: number; upTo: number } {
    const n = name(ai), from = this.#seenOf(n)?.rx ?? 0;
    const all = !key ? [] : this.#s.messages.filter(m => m.ai && m.key === key && this.sees(m, n)).flatMap(m => (m.reactions ?? []).filter(r => r.at > from && r.key !== key).map(r => ({ id: m.id, who: r.who, e: r.e, at: r.at }))).sort((a, b) => a.at - b.at);
    const list = all.slice(-REACTION_LIMITS.shownNew);
    return { list: list.map(({ at: _at, ...r }) => r), more: all.length - list.length, upTo: all.at(-1)?.at ?? from };
  }
  toldReactions(ai: string, upTo: number) { const had = this.#mark(name(ai)); if (upTo > (had.rx ?? 0)) { had.rx = upTo; this.#here(had, true); } }
  // A line Haus writes when the person decided something. It wakes waiting AIs like the person's own words do.
  #sys(kind: SysKind, text: string, more: { for?: string; about?: Message['about']; actor?: string; clean?: true; sent?: SentTask[] } = {}): Message {
    const m: Message = { id: this.#s.next++, who: 'haus', ai: false, text, at: Date.now(), sys: kind, ...(more.sent?.length ? { sent: more.sent } : {}), ...(more.actor ? { actor: more.actor } : {}), ...(more.clean ? { clean: true } : {}),
      ...(more.for && more.for !== 'you' ? { for: more.for, ...(this.#kid(more.for) ? { forKey: this.#kid(more.for) } : {}) } : {}), ...(more.about && more.about.by !== 'you' ? { about: more.about } : {}) };
    this.#push(m);
    return m;
  }
  /** Remote Mode: what the person writes comes over the network, and says so (messages, questions to Claude, tasks). */
  overNetwork = false;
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
  // One reading for a plan about to be put up and for one only tried out (`dry`): the same words, the same checks.
  #readPlan(by: string, title: unknown, steps: unknown, more: { vault?: unknown; unverified?: boolean; reading?: unknown; task?: unknown }) {
    const t = plain(title, 200);
    if (!t) return 'a plan needs a title';
    if (!Array.isArray(steps) || steps.length === 0 || steps.length > STORE.maxSteps) return `a plan needs 1 to ${STORE.maxSteps} steps`;
    if (steps.some(x => typeof x !== 'string')) return 'each step is plain text';
    const st = steps.map(x => plain(x, STORE.maxStep)).filter(Boolean);
    if (!st.length) return 'a plan needs 1 or more steps';
    if (more.reading !== undefined && more.reading !== null && typeof more.reading !== 'string') return 'reading is plain text: one line, in your own words, on what signing lets you do';
    let task: Task | undefined;
    if (more.task !== undefined && more.task !== null) {
      task = Number.isInteger(more.task) ? this.#s.tasks.find(x => x.id === more.task) : undefined;
      if (!task) return `task names no task on the board (${String(more.task).slice(0, 12)}); haus_tasks lists them`;
    }
    const r = readPlan(t, st, more.vault);
    if (typeof r === 'string') return r;
    const who = name(by), key = more.unverified === true ? undefined : this.#kid(who), level = this.levelFor(who);
    // Nothing is signed for a connection Haus can't tell apart (the old shared key): its plans wait, at every level.
    // The level is this AI's own: the one the person set for all, or the lower one they limited this connection to.
    let v = verdict(r, level, more.unverified !== true), note = '';
    // Haus signs no further plan for a connection while the person has not looked at what it already signed for it.
    const tainted = this.taintOf(who);
    if (v === 'auto' && tainted) { v = 'tap'; note = `You have read text from outside the room (${tainted.why}), so your drafted tasks wait for the person's approval until they sign one of your plans or remove the "from outside" warning.`; }
    if (v === 'auto' && !this.#autoRoom(who, key)) { v = 'tap'; note = `Haus has signed or added ${STORE.maxAutoUnseen} things for you that the person has not looked at yet, so this one waits for their approval.`; }
    return { t, st, r, who, key, level, v, note, task, reading: plain(more.reading, STORE.maxReading).replace(/\s+/g, ' ') };
  }
  // Why a new plan can't be taken right now (round 11, M3): one connection may have only so many waiting, and Haus
  // never drops a plan that still waits or one it signed that the person has not seen, to make room.
  #noRoomForPlan(who: string, key: string | undefined, legacy = false): string {
    // Connections on the old shared key say their own names: they share one allowance, whatever each calls itself.
    const same = (p: Plan) => key !== undefined ? p.key === key : p.key === undefined && (legacy ? / \(unverified\)$/.test(p.by) : p.by === who);
    if (this.#s.plans.filter(p => p.state === 'waiting' && same(p)).length >= STORE.maxPlansWaiting) return `you have ${STORE.maxPlansWaiting} plans waiting for the person already. Haus takes no more from you until they decide some (haus_plans mine: true, state: "waiting"); tell them in the room if it is urgent`;
    if (this.#s.plans.length >= STORE.maxPlans && !this.#s.plans.some(Room.#droppable)) return `Haus holds ${STORE.maxPlans} plans that wait for the person or that they have not looked at yet, and drops none of those. Tell the person: they decide or look at some in Haus first`;
    return '';
  }
  static #droppable(p: Plan): boolean { return p.state !== 'waiting' && !(p.state === 'signed' && p.auto && !p.auto.seen); }
  /** May Haus do one more thing by itself for this connection? Not while the person has `maxAutoUnseen` of its
   *  auto-signed plans and auto-added drafts still to look at, and not when the record of them is full of unseen ones. */
  #autoRoom(who: string, key: string | undefined): boolean {
    const mine = (a: AutoRecord) => key !== undefined ? a.key === key : a.key === undefined && a.by === who;
    if (this.#s.auto.filter(a => !a.seen && mine(a)).length >= STORE.maxAutoUnseen) return false;
    return this.#s.auto.length < STORE.maxAuto || this.#s.auto.some(a => a.seen);
  }
  /** What Haus would make of this plan, without putting it up: its verdict at this AI's level, what of the vault it
   *  found and was told, and each line it does not read as work inside Haus. Nothing is kept and nobody is told. */
  previewPlan(by: string, title: unknown, steps: unknown, more: { vault?: unknown; unverified?: boolean; reading?: unknown; task?: unknown } = {}): PlanPreview | string {
    const x = this.#readPlan(by, title, steps, more);
    if (typeof x === 'string') return x;
    const refused = this.#noRoomForPlan(x.who, x.key, more.unverified === true);
    return { dry: true, verdict: x.v, level: x.level, vault: x.r.cats, flagged: x.r.flagged, found: x.r.found, none: x.r.none, held: x.r.held, steps: x.st.length, ...(refused ? { refused } : {}) };
  }
  /** `more.vault`: what of the vault the AI says the plan touches. Haus reads the words too (vault.ts).
   *  v0.3.0 (A1): Every AI plan waits for the person's signature at every level (0-4), including Full Freedom.
   *  `more.reading`: the AI's own line on what signing does. `more.task`: the board task the plan is for. */
  propose(by: string, title: unknown, steps: unknown, more: { vault?: unknown; unverified?: boolean; reading?: unknown; task?: unknown; summary?: unknown; declaredEffects?: unknown } = {}): Plan | string {
    const x = this.#readPlan(by, title, steps, more);
    if (typeof x === 'string') return x;
    const full = this.#noRoomForPlan(x.who, x.key, more.unverified === true);
    if (full) return full;
    const { t, st, r } = x;
    const fx = classifyPlanEffects(t, st, more.declaredEffects);
    const summary = more.summary !== undefined ? plain(more.summary, 120).replace(/\s+/g, ' ').trim() : '';
    const p: Plan = { id: randomBytes(6).toString('hex'), by: x.who, title: t, steps: st, at: Date.now(), state: 'waiting', ...(x.key ? { key: x.key } : {}), ...(this.taintOf(x.who) ? { taint: this.taintOf(x.who)!.why } : {}),
      ...(r.cats.length ? { vault: r.cats } : {}), ...(r.flagged.length ? { flagged: r.flagged } : {}), ...(r.none ? { none: true } : {}), ...(r.found.length ? { found: r.found } : {}),
      ...(r.held.length ? { held: r.held } : {}), ...(x.reading ? { reading: x.reading } : {}), ...(summary ? { summary } : {}),
      effects: fx.effects, stepEffects: fx.stepEffects, declaredEffects: fx.declaredEffects,
      ...(fx.mismatches.length ? { mismatches: fx.mismatches, mismatchedSteps: fx.mismatchedSteps } : {}),
      planHash: fx.planHash, ...(x.task ? { task: x.task.id } : {}) };
    this.#s.plans.push(p);
    // A full list drops its oldest plan that is settled: never one that waits, never one Haus signed unseen (M3).
    if (this.#s.plans.length > STORE.maxPlans) { const old = this.#s.plans.findIndex(Room.#droppable); if (old >= 0) { const [gone] = this.#s.plans.splice(old, 1); for (const k of this.#s.tasks) if (k.plans?.includes(gone.id)) { k.plans = k.plans.filter(i => i !== gone.id); if (!k.plans.length) delete k.plans; } } }
    if (x.task) { x.task.plans = [...(x.task.plans ?? []), p.id].slice(-STORE.maxTaskPlans); this.#emit({ kind: 'task', data: x.task }); }
    this.post(by, true, `Plan for your signature: ${t}`, { plan: p.id });
    this.record(this.#aiActor(x.who, x.key), 'plan-proposed', { plan: p.id, name: x.who, title: t, steps: st.length }, 'witnessed');
    this.#emit({ kind: 'plan', data: p });
    return p;
  }
  // A full record drops its oldest entry the person has seen. One they have not seen is never dropped: whoever
  // calls this has checked there is room (#autoRoom).
  #record(r: AutoRecord, text?: { title: string; steps: string[] }) {
    if (this.#s.auto.length >= STORE.maxAuto) { const old = this.#s.auto.findIndex(a => a.seen); if (old >= 0) this.#s.auto.splice(old, 1); }
    this.#s.auto.push(r);
    this.#emit({ kind: 'auto', data: r, ...(text ? { text } : {}) });
  }
  /** The person has looked at what Haus did for them (the browser route checks it is them): one thing by its plan
   *  or draft id, or everything. From then on it may be dropped when the lists are full. */
  seeAuto(ref?: unknown): AutoRecord[] | string {
    if (ref !== undefined && ref !== null && (typeof ref !== 'string' || !this.#s.auto.some(a => a.ref === ref))) return 'no such record';
    const now = Date.now(), hit = this.#s.auto.filter(a => !a.seen && (ref === undefined || ref === null || a.ref === ref));
    for (const a of hit) {
      a.seen = now;
      if (a.kind === 'plan') { const p = this.#s.plans.find(x => x.id === a.ref); if (p?.auto && !p.auto.seen) { p.auto.seen = now; this.#emit({ kind: 'plan', data: p }); } }
      else { const d = this.#s.drafts.find(x => x.id === a.ref); if (d?.auto && !d.auto.seen) { d.auto.seen = now; this.#emit({ kind: 'drafts', data: d }); } }
    }
    if (hit.length) { this.#save(); this.#emit({ kind: 'autoseen', data: hit }); }
    return hit;
  }
  /** Plans Haus signed that still stand (not taken back), oldest first. */
  autoSigned(): Plan[] { return this.#s.plans.filter(p => p.state === 'signed' && !!p.auto); }
  /** What Haus did for the person without their tap, newest first. */
  autoLog(limit = 100): AutoRecord[] { return this.#s.auto.slice(-limit).reverse(); }
  /** Only the person at this computer decides a plan (the browser route checks that). Decided once. A line in the
   *  room says so (v0.2.10), with the reason the person typed, if any: the AI that proposed it need not ask. */
  /** Is this AI tainted (on this very connection)? */
  taintOf(ai: string): Taint | undefined { const n = name(ai); return (this.#s.taints ?? []).find(t => this.#owns(t.ai, t.key, t.at, n)); }
  taints(): Taint[] { return [...(this.#s.taints ?? [])]; }
  /** Taint an AI; the first reason is kept until it clears. */
  taint(ai: string, why: string): boolean {
    const n = name(ai);
    if (n === 'you' || this.taintOf(n)) return false;
    // Only a keyed connection is tainted: one Haus can't tell apart (the old shared key) has every post tainted
    // instead (round 12, M2), so nothing it writes passes as clean and nobody can flush this list by naming.
    const k = this.#kid(n);
    if (!k) return false;
    const t: Taint = { ai: n, key: k, why: plain(why, 200), at: Date.now() };
    this.#s.taints = [...(this.#s.taints ?? []).filter(x => x.ai !== n), t];
    this.#emit({ kind: 'taint', data: this.taints() }); this.#save();
    return true;
  }
  /** Handing a task, a plan or notes to an AI: a tainted one written by another taints it (round 12, M1). */
  handedRecord(ai: string, r: { taint?: string; taintBy?: string[]; by?: string; ai?: string } | undefined, what: string) {
    if (r?.taint && (r.taintBy ?? [r.by ?? r.ai]).some(n => n !== name(ai))) this.taint(ai, `this AI was given ${what} (${r.taint})`);
  }
  /** Handing a message to an AI: a tainted one, not its own, taints it. */
  handed(ai: string, m: Message) {
    if (m.taint && !this.wrote(m, ai)) this.taint(ai, `this AI was given #${m.id} (${m.taint})`);
    // Haus's own line can carry an AI's title or question along: marked when that AI was.
    if (m.about?.taint && m.about.by !== name(ai)) this.taint(ai, `this AI was given #${m.id} (${m.about.taint})`);
  }
  // Every way a marked AI's words get into a task goes through here (security review, v0.4.3: a note on the person's task did not).
  #markTask(task: Task, who: string, why = `${who} wrote in it after reading text from outside the room`) {
    task.taintBy = [...new Set([...(task.taintBy ?? (task.taint ? [task.by] : [])), who])].slice(-24);
    task.taint ??= why;
  }
  // The title of a task as Haus's line carries it: marked when the AI that wrote it had put marked text in this task.
  #titleOf(task: Task): Message['about'] {
    const by = task.titleBy ?? task.by;
    return { by, text: task.title, ...(task.taint && (task.taintBy ?? [task.by]).includes(by) ? { taint: task.taint } : {}) };
  }
  clearTaint(ai: string): boolean {
    const n = name(ai), had = this.taintOf(n);
    if (!had) return false;
    this.#s.taints = (this.#s.taints ?? []).filter(x => x !== had);
    this.#emit({ kind: 'taint', data: this.taints() }); this.#save();
    return true;
  }
  // ---- which model for which work (v0.2.11; route.ts) ----
  routing(): { table: Table; suggest: ReturnType<typeof suggestions>; moves: Move[]; outcomes: Outcome[]; learned: number; learnedWords: { word: string; kind: Kind; n: number }[] } {
    const table = this.#s.routing ?? DEFAULT_TABLE;
    const learned = (this.#s.learned ?? []).filter(l => l.n >= 3 && l.bad === 0);
    return { table: JSON.parse(JSON.stringify(table)), suggest: suggestions(table, this.#s.moves ?? []), moves: (this.#s.moves ?? []).slice(-50), outcomes: [...(this.#s.outcomes ?? [])], learned: learned.length, learnedWords: learned.slice(0, 40).map(l => ({ word: l.word, kind: l.kind, n: l.n })) };
  }
  /** The person changes the table (only the person: the route needs the browser's cookie). */
  setRouting(j: unknown): Table | string {
    const t = cleanTable(j, this.#s.routing ?? DEFAULT_TABLE);
    if (typeof t === 'string') return t;
    this.#s.routing = t; this.#save(); this.#emit({ kind: 'routing', data: { table: t, suggest: suggestions(t, this.#s.moves ?? []) } });
    return t;
  }
  /** Advice for one piece of work. A task that already moved up keeps its tier: never down while it is open. */
  route(j: { kind?: unknown; text?: unknown; sorted?: unknown; confidence?: unknown; task?: unknown }, keep = true, ai = ''): (Advice & { held?: Tier }) | string {
    const table = this.#s.routing ?? DEFAULT_TABLE, text = typeof j.text === 'string' ? j.text : '';
    const a = advise(table, j, this.#s.learned ?? [], ai);
    if (typeof a === 'string') return a;
    // Issue #30 (HIGH-2): self-certified sorted+confidence NEVER teaches the room's learned table directly.
    // Words are only learned in routeDone() into that AI's own key-scoped bucket when a task finishes without escalating.
    const sure = keep && a.by === 'light-model' && Number(j.confidence) >= CONFIDENT;
    if (keep && j.task !== undefined && a.tier && Number.isInteger(Number(j.task))) {
      const existing = this.#s.routed?.[String(j.task)];
      if (existing?.ai && existing.ai !== ai) return 'only the AI that routed this task can update its route';
      const words = a.by === 'learned' ? a.words : sure && text ? wordsOf(text) : undefined;
      this.#s.routed = { ...(this.#s.routed ?? {}), [String(j.task)]: { by: a.by, kind: a.kind, tier: a.tier, ...(ai ? { ai } : {}), ...(words ? { words } : {}) } };
      const keys = Object.keys(this.#s.routed); if (keys.length > 500) delete this.#s.routed[keys[0]];
      this.#save();
    }
    const now = j.task !== undefined ? this.#s.tiers?.[String(j.task)] : undefined;
    if (now && a.tier && higher(now, a.tier) !== a.tier) return { ...a, tier: now, held: now, why: `${a.why}; but task ${String(j.task)} already moved up to ${now} on evidence, and work never moves down while it is open` };
    return a;
  }
  /** Evidence moves a task up one tier: tests failed, a reviewer's High, or the AI is stuck. */
  escalate(by: string, j: { task?: unknown; kind?: unknown; evidence?: unknown }, ai = ''): Move | string {
    const task = j.task === undefined ? undefined : Number(j.task);
    if (task !== undefined && !this.#s.tasks.some(t => t.id === task)) return 'no such task';
    const routedAs = task !== undefined ? this.#s.routed?.[String(task)] : undefined;
    if (routedAs?.ai && routedAs.ai !== ai) return 'only the AI that routed this task can escalate its route';
    const kind = j.kind === undefined ? routedAs?.kind ?? 'unsorted' : j.kind as Kind;
    if (kind !== 'unsorted' && !KINDS.includes(kind)) return `kind is one of: ${KINDS.join(', ')}`;
    const table = this.#s.routing ?? DEFAULT_TABLE;
    const from: Tier = (task !== undefined ? this.#s.tiers?.[String(task)] : undefined) ?? routedAs?.tier ?? (kind === 'unsorted' ? 'standard' : table[kind].tier);
    const to = escalate(from, j.evidence);
    if (!(TIERS as readonly string[]).includes(to)) return to;   // a reason, not a tier
    const tier = to as Tier;
    const m: Move = { ...(task !== undefined ? { task } : {}), kind, from, to: tier, evidence: j.evidence as Move['evidence'], by: name(by), at: Date.now() };
    this.#s.moves = [...(this.#s.moves ?? []), m].slice(-500);
    this.#s.outcomes = tally(this.#s.outcomes ?? [], kind, from, false);
    // work routed by learned or sorted words had to move up: those words are not trusted for that kind again
    const r = task !== undefined ? this.#s.routed?.[String(task)] : undefined;
    if (r?.words?.length && r.kind !== 'unsorted') this.#s.learned = unlearn(this.#s.learned ?? [], r.words, r.kind, r.ai ?? '');
    if (task !== undefined) this.#s.tiers = { ...(this.#s.tiers ?? {}), [String(task)]: tier };
    this.#save(); this.#emit({ kind: 'routing', data: { table, suggest: suggestions(table, this.#s.moves) } });
    return m;
  }
  /** The work on a task finished well at the tier it ran at: counted, and the task's tier and route are let go. */
  routeDone(by: string, j: { task?: unknown }, ai = ''): Outcome | string {
    const task = String(Number(j.task));
    const r = this.#s.routed?.[task], escalatedTier = this.#s.tiers?.[task], tier = escalatedTier ?? r?.tier;
    if (!r || !tier) return 'Haus has no route for that task: ask haus_route with task first';
    if (r.ai && r.ai !== ai) return 'only the AI that routed this task can mark its route done';
    this.#s.outcomes = tally(this.#s.outcomes ?? [], r.kind, tier, true);
    if (!escalatedTier && r.by === 'light-model' && r.words?.length && r.kind !== 'unsorted') {
      this.#s.learned = learn(this.#s.learned ?? [], r.words.join(' '), r.kind, r.ai ?? '');
    }
    delete this.#s.routed![task]; if (this.#s.tiers) delete this.#s.tiers[task];
    this.#save();
    return this.#s.outcomes.find(o => o.kind === r.kind && o.tier === tier)!;
  }
  decide(id: string, sign: boolean, reason?: unknown, opts?: { planHash?: string }): Plan | string {
    const p = this.#s.plans.find(x => x.id === id);
    if (!p) return 'no such plan';
    const why = plain(reason, STORE.maxReason);
    // A signature Haus gave for the person (legacy v0.2) is theirs to take back: the plan is declined from then on.
    if (p.state === 'signed' && p.auto && !sign) {
      p.state = 'declined'; p.decidedAt = Date.now();
      if (!p.auto.seen) p.auto.seen = p.decidedAt;
      for (const a of this.#s.auto) if (a.kind === 'plan' && a.ref === p.id && !a.seen) a.seen = p.decidedAt;
      if (why) p.reason = why;
      this.record('you', 'plan-taken-back', { plan: p.id, ai: p.key ?? null, name: p.by, title: p.title }, 'witnessed');
      this.#emit({ kind: 'plan', data: p });
      this.#sys('plan', `The person took back plan ${p.id} by ${p.by} (an early version of Haus had signed it for them): stop work on it.${why ? ` Why: ${why}` : ''}`, { for: p.by, about: { by: p.by, text: p.title, ...(p.taint ? { taint: p.taint } : {}) } });
      return p;
    }
    if (p.state !== 'waiting') return `already ${p.state}`;
    if (sign && p.planHash && opts?.planHash !== p.planHash) {
      return 'this plan changed after the page showed it. Read the updated card, then sign';
    }
    p.state = sign ? 'signed' : 'declined'; p.decidedAt = Date.now();
    if (why) p.reason = why;
    if (sign) {
      p.progress = p.steps.map(() => 'todo' as StepState);
      if (p.taint) this.clearTaint(p.by);
      if (p.key) this.recordExperience(p.key, 'plan_signed', `plan:${p.id}`, p.title);
    }   // round 12 (L1): only a plan the person saw the warning on
    this.record('you', sign ? 'plan-signed' : 'plan-declined', { plan: p.id, ai: p.key ?? null, name: p.by, title: p.title, ...(p.planHash ? { planHash: p.planHash } : {}) }, 'witnessed');
    this.#emit({ kind: 'plan', data: p });
    this.#sys('plan', `The person ${sign ? 'signed' : 'declined'} plan ${p.id} by ${p.by}.${why ? ` Why: ${why}` : ''}${sign ? ' Its steps can be marked now (haus_plan_step).' : ''}`, { for: p.by, about: { by: p.by, text: p.title, ...(p.taint ? { taint: p.taint } : {}) } });
    return p;
  }
  /** The plan's own AI marks a step as it works. Only on a plan the person signed: nothing moves before that. */
  stepPlan(id: unknown, by: string, step: unknown, state: unknown, note?: unknown): Plan | string {
    const p = this.#s.plans.find(x => x.id === id);
    if (!p) return 'no such plan';
    const who = name(by);
    if (!this.planOf(p, who)) return `plan ${p.id} is ${p.by === who ? 'another connection\'s' : `${p.by}'s`}: only its own AI marks its steps`;
    if (p.state !== 'signed') return p.state === 'waiting' ? `plan ${p.id} is not signed yet: the person signs it in Haus before any step can be marked` : `plan ${p.id} was declined: no step of it can be marked`;
    const k = Number(step);
    if (!Number.isInteger(k) || k < 1 || k > p.steps.length) return `step is 1 to ${p.steps.length}`;
    if (!STEP_STATES.includes(state as StepState)) return `state is one of: ${STEP_STATES.join(', ')}`;
    const progress = p.steps.map((_, i) => p.progress?.[i] ?? 'todo'), notes = p.steps.map((_, i) => p.stepNotes?.[i] ?? '');
    const changedState = progress[k - 1] !== state;
    progress[k - 1] = state as StepState;
    if (note !== undefined) {
      notes[k - 1] = plain(note, STORE.maxStepNote);
      if (notes[k - 1] && this.taintOf(who)) p.taint ??= `${who} wrote a step note in it after reading text from outside the room`;
    }
    p.progress = progress; p.progressAt = Date.now();
    if (notes.some(Boolean)) p.stepNotes = notes; else delete p.stepNotes;
    this.#change(who, 'step', p.id, `step ${k} of ${p.steps.length} ${state}`);
    // The AI's own word about work Haus did not see: 'reported'.
    if (changedState) this.record(this.#aiActor(who, p.key), 'plan-step', { plan: p.id, name: who, step: k, of: p.steps.length, state: String(state) }, 'reported');
    this.#save(); this.#emit({ kind: 'plan', data: p });
    return p;
  }
  plan(id: string): Plan | undefined { return this.#s.plans.find(x => x.id === id); }
  /** `viewer`: the AI asking; a message the person sent to another AI alone is left out. */
  messages(since = 0, limit = 200, viewer?: string): Message[] { return this.#s.messages.filter(m => m.id > since && (viewer === undefined || this.sees(m, viewer))).slice(-limit); }
  message(id: number): Message | undefined { return this.#s.messages.find(m => m.id === id); }
  plans(): Plan[] { return this.#s.plans.slice(-50); }
  /** Plans, newest first: all of one AI's (`by`) or in one state, 50 at most. */
  plansOf(by?: string, state?: string): Plan[] { return this.#s.plans.filter(p => (!by || this.planOf(p, by)) && (!state || p.state === state)).slice(-50).reverse(); }
  /** Plans that are not plans yet: drafted from talk and still on a draft card, waiting for the person's tap (a
   *  vault plan stays there at every level). Shown with haus_plans, so an AI finds what it put up. Newest first. */
  draftedPlans(by?: string): { draft: string; by: string; at: number; title: string; steps: string[]; vault?: VaultCat[]; held?: Held[]; taint?: string }[] {
    return this.#s.drafts.filter(d => d.state === 'waiting' && d.plan?.state === 'draft' && (!by || this.#owns(d.by, d.key, d.at, by)))
      .map(d => ({ draft: d.id, by: d.by, at: d.at, ...(d.taint ? { taint: d.taint } : {}), title: d.plan!.title, steps: d.plan!.steps, ...(d.plan!.vault?.length ? { vault: d.plan!.vault } : {}), ...(d.plan!.held?.length ? { held: d.plan!.held } : {}) })).slice(-20).reverse();
  }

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
    const a: Ask = { id: randomBytes(6).toString('hex'), by: who, question: q, options: opts, ...(rec ? { recommended: rec } : {}), at: Date.now(), state: 'waiting', ...(this.#kid(who) ? { key: this.#kid(who) } : {}), ...(this.taintOf(who) ? { taint: this.taintOf(who)!.why } : {}) };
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
      { for: a.by, about: { by: a.by, ...(a.taint ? { taint: a.taint } : {}), text: option === null ? a.question : `${a.question}\nAnswer: ${a.options[a.answer! - 1]}` } });
    return a;
  }
  /** The AI that asked takes its question back. */
  withdrawAsk(id: unknown, by: string): Ask | string {
    const a = this.#s.asks.find(x => x.id === id), who = name(by);
    if (!a) return 'no such question';
    if (!this.#owns(a.by, a.key, a.at, who)) return `question ${a.id} is ${a.by === who ? 'another connection\'s' : `${a.by}'s`}`;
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
    if (!Number.isInteger(c) || c < 0 || c > CONTROL.max) return 'control is 0 (ask first), 1 (suggest), 2 (act and tell), 3 (free in my space) or 4 (full freedom; plans and anything sensitive still wait for the person)';
    this.#s.setup = { id: randomBytes(6).toString('hex'), by: name(by), look, control: c, why: plain(why, 400), at: Date.now(), state: 'waiting', ...(this.#kid(name(by)) ? { key: this.#kid(name(by)) } : {}) };
    this.#change(this.#s.setup.by, 'setup', this.#s.setup.id, 'suggested a setup');
    this.#save(); return this.#s.setup;
  }
  /** `id` must name the suggestion the person saw: a newer one swapped in meanwhile is refused (review round 9). */
  decideSetup(approve: boolean, id: unknown, reason?: unknown): SetupProposal | string {
    const p = this.#s.setup;
    if (!p || p.state !== 'waiting') return 'no suggestion is waiting';
    if (id !== p.id) return 'the suggestion changed since you saw it; look again';
    if (approve && p.control > INSTITUTION_MAX_LEVEL && !this.extraOn('high-freedom')) return LEVEL_CAPPED;
    const why = plain(reason, STORE.maxReason);
    p.state = approve ? 'approved' : 'declined';
    if (approve) { this.#s.look = p.look; this.#s.control = p.control; this.#emit({ kind: 'control', data: { control: p.control } }); }
    this.#sys('setup', `The person ${approve ? 'approved' : 'declined'} the setup ${p.by} suggested${approve ? ` (how freely an AI may act: ${CONTROL_WORDS[p.control] ?? p.control})` : ''}.${why ? ` Why: ${why}` : ''}`, { for: p.by });
    return p;
  }
  setup() { return this.#s.setup; }
  /** How freely AIs may act now. In Institution mode (unless the owner allowed 'high-freedom') it never reads above
   *  level 2, whatever an older room file holds: every check that asks the level gets the capped one. */
  control() { const c = this.#s.control ?? 0; return this.extraOn('high-freedom') ? c : Math.min(c, INSTITUTION_MAX_LEVEL); }
  /** v0.3.3: Institution or Everyday. Not chosen yet reads as Institution (secure by default); modeChosen() tells. */
  mode(): HausMode { return this.#s.mode ?? 'institution'; }
  modeChosen(): boolean { return this.#s.mode !== undefined; }
  extrasAllowed(): ExtraId[] { return [...(this.#s.extrasAllowed ?? [])]; }
  /** Is this extra usable now: always in Everyday mode, in Institution mode only when the owner allowed it. */
  extraOn(id: ExtraId): boolean { return this.mode() === 'everyday' || (this.#s.extrasAllowed ?? []).includes(id); }
  /** What the page and the docs show: the mode, whether it was chosen, and each extra with its state. */
  modeView() {
    return { mode: this.mode(), chosen: this.modeChosen(), maxLevel: this.extraOn('high-freedom') ? CONTROL.max : INSTITUTION_MAX_LEVEL,
      extras: EXTRAS.map(e => ({ id: e.id, name: e.name, what: e.what, on: this.extraOn(e.id), allowed: (this.#s.extrasAllowed ?? []).includes(e.id) })) };
  }
  /** The owner's choice (the server checks the password and who asks). Moving to Institution also brings a stored
   *  level above 2 down to 2 and turns AI self-naming off, so switching back later raises nothing by itself. */
  setMode(m: HausMode): void {
    const was = this.#s.mode;
    this.#s.mode = m;
    // Institution starts from nothing allowed: extras allowed one by one before are taken back too.
    if (m === 'institution') delete this.#s.extrasAllowed;
    const tightened = m === 'institution' ? this.#tighten() : false;
    this.#save();
    // A line for the AIs when the mode changes, or when the first choice took something away from them.
    if ((was !== undefined && was !== m) || tightened) this.#sys('control', m === 'institution'
      ? 'The person runs Haus in Institution mode: add-ons are off (Claude API in the room, web AIs through Remote Mode, AI freedom levels 3 and 4, AIs naming themselves), and AI freedom stops at level 2.'
      : 'The person runs Haus in Everyday mode: add-ons can be turned on, each by the person. Every plan still waits for their signature.');
  }
  /** Allow or take back one extra while in Institution mode. */
  allowExtra(id: ExtraId, on: boolean): void {
    const had = this.#s.extrasAllowed ?? [];
    const next = on ? [...new Set([...had, id])] : had.filter(x => x !== id);
    if (next.length) this.#s.extrasAllowed = next; else delete this.#s.extrasAllowed;
    if (!on && this.mode() === 'institution') this.#tighten();
    this.#save();
  }
  /** Stored settings that an extra being off must not leave behind. */
  #tighten(): boolean {
    let did = false;
    if (!this.extraOn('high-freedom') && (this.#s.control ?? 0) > INSTITUTION_MAX_LEVEL) { this.#s.control = INSTITUTION_MAX_LEVEL; this.#emit({ kind: 'control', data: { control: INSTITUTION_MAX_LEVEL } }); did = true; }
    if (!this.extraOn('self-name') && this.#s.selfName) { delete this.#s.selfName; this.#emit({ kind: 'selfname', data: { allow: false } }); did = true; }
    if (!this.extraOn('claude-api') && this.#s.askClaude) { delete this.#s.askClaude; did = true; }
    return did;
  }
  /** Only the person sets how freely their AIs act (the browser route checks that). It holds from this moment: a
   *  plan proposed after the level dropped is not signed for them. A line in the room tells the AIs. */
  setControl(level: unknown): number | string {
    if (!Number.isInteger(level) || (level as number) < 0 || (level as number) > CONTROL.max) return `level is 0 to ${CONTROL.max}`;
    if ((level as number) > INSTITUTION_MAX_LEVEL && !this.extraOn('high-freedom')) return LEVEL_CAPPED;
    const was = this.control(), now = level as number;
    if (was === now) return now;
    this.#s.control = now;
    // Lower holds at once; higher needs the save first.
    if (now < was) this.#saveOrSay(); else { try { this.#save(); } catch (e) { this.#s.control = was; throw e; } }
    this.#emit({ kind: 'control', data: { control: now } });
    // Coming down from full freedom changes what happens next, not what was done: plans Haus already signed stay
    // signed. The line says so and names them, so the person can take back the ones they do not want (round 11, Low a).
    const kept = this.autoSigned(), stay = !kept.length ? ' No plan that Haus signed is still in force.'
      : ` Plans Haus already signed stay signed (${kept.length}: ${kept.slice(-8).map(p => `plan ${p.id}`).join(', ')}${kept.length > 8 ? ', and earlier ones' : ''}); the person can take each back on its card or under Help and data.`;
    this.#sys('control', `The person set how freely AIs may act here: ${CONTROL_WORDS[now]} (level ${now}; it was ${was}).${now >= CONTROL.fullFreedom ? ' Drafted tasks go on the board at once if they touch nothing sensitive and name no file, command or message. The person can take them off. Every plan still waits for their own signature. Anything sensitive (security, permissions and keys, money, deleting data, or anything outside Haus) always waits for their approval.' : was >= CONTROL.fullFreedom ? ` Every plan waits for their own signature, as at every level.${stay}` : ''}`);
    return now;
  }
  /** May a connected AI choose its own name (once)? The person's switch. */
  aisHidden(): boolean { return this.#s.aisHidden === true; }
  setAisHidden(on: boolean) { if (this.aisHidden() === on) return; if (on) this.#s.aisHidden = true; else delete this.#s.aisHidden; this.#save(); }
  selfName(): boolean { return this.#s.selfName === true && this.extraOn('self-name'); }
  setSelfName(allow: boolean) { if ((this.#s.selfName === true) === allow) return; if (allow) this.#s.selfName = true; else delete this.#s.selfName; this.#save(); this.#emit({ kind: 'selfname', data: { allow } }); }
  /** v0.4.3: may the person's AIs ask Claude API for an answer (it spends the person's API credit)? Off until they allow it. */
  claudeUse(): ClaudeUse { return this.#s.claudeUse ?? {}; }
  /** Saved at once: a limit counts only once it is on disk. */
  setClaudeUse(patch: { [K in keyof ClaudeUse]: ClaudeUse[K] | undefined }): void { this.#s.claudeUse = { ...this.#s.claudeUse, ...patch } as ClaudeUse; this.#save(); }
  /** The requests AIs made of Claude API, as last saved; what does not read as Haus wrote it is left out. */
  claudeAsks(now = Date.now()): ClaudeAsks {
    const a = (this.#s.claudeUse?.asks ?? {}) as Partial<ClaudeAsks>, list = <T>(v: T[] | undefined, ok: (x: any) => boolean): T[] => Array.isArray(v) ? v.filter(ok) : [];
    const pair = (k: string) => (x: any) => Array.isArray(x) && typeof x[0] === k && Number.isFinite(x[1]);
    const past = <K>(l: [K, number][]): [K, number][] => l.map(([k, at]) => [k, Math.min(at, now)]);   // the clock was ahead: it must not hold an AI back for days
    return { times: list(a.times, x => x && typeof x.slot === 'string' && Number.isFinite(x.at)).map(x => ({ slot: x.slot, at: Math.min(x.at, now) })), chain: past(list(a.chain, pair('number'))), read: past(list(a.read, pair('string'))), about: past(list(a.about, pair('string'))) };
  }
  askClaude(): boolean { return this.#s.askClaude === true && this.extraOn('claude-api'); }
  setAskClaude(allow: boolean) { if ((this.#s.askClaude === true) === allow) return; if (allow) this.#s.askClaude = true; else delete this.#s.askClaude; this.#save(); }
  /** The newest line where the person started Claude clean (0: never). */
  cleanFrom(): number { return this.#s.messages.reduce((n, m) => m.sys && m.clean ? Math.max(n, m.id) : n, 0); }
  /** The person starts Claude (API) clean: no message up to this line is sent to it again. Its own answers carry the "from
   *  outside" mark on to its next ones, so without this one paste would mark everything it writes for good (Vigil). No mark
   *  is taken off here: marked text is simply no longer sent. `still`: what is sent anyway and is marked. */
  startClaudeClean(ai: string, still: string[]): Message {
    this.record('you', 'claude-clean-start', { name: ai, upTo: this.lastId() }, 'witnessed');
    return this.#sys('claude', `The person started ${ai} clean: it isn't sent any message from before this line.${still.length ? ` Still open, still marked "from outside", and it can still be sent: ${still.join(', ')}.` : ''}`, { clean: true });
  }
  /** One entry in the work record for each such request, under the AI that asked. `sent`: the task text that goes to Claude
   *  with it, kept on the line, because an AI can rewrite its task afterwards (security review, v0.4.3). */
  recordAsk(ai: string, on: { message: number } | { task: number }, sent: SentTask[] = []): Message {
    this.record(this.#aiActor(ai, this.#kid(ai)), 'claude-asked', { name: ai, ...on }, 'witnessed');
    return this.#sys('claude', `${ai} asked Claude (API) to answer ${'message' in on ? `#${on.message}` : `task ${on.task}`}, on the person's API credit.`, { for: ai, actor: ai, sent });
  }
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
  // Pausing counts at once, also when it can't be saved; letting AIs back in needs the save first.
  setPaused(on: boolean) { if (this.paused() === on) return; this.#s.paused = on; if (on) this.#saveOrSay(); else { try { this.#save(); } catch (e) { this.#s.paused = true; throw e; } } this.record('you', on ? 'home-paused' : 'home-resumed', {}, 'witnessed'); this.#emit({ kind: 'pause', data: { paused: on } }); }
  /** Safe-by-default first-launch setup state (v0.2.12). Pending on a fresh install until completed or skipped. */
  firstRun(): FirstRunState { return this.#s.firstRun ? { ...this.#s.firstRun } : { state: 'pending' }; }
  finishFirstRun(action: 'done' | 'skipped'): FirstRunState {
    const prev = this.firstRun().state;
    this.#s.firstRun = { state: action, at: Date.now() };
    this.logPermission({ perm: 'first_run', action: action === 'skipped' ? 'skip' : 'change', from: prev, to: action === 'skipped' ? 'skipped (all permissions off)' : 'completed', risk: 'normal', confirmed: 'single', source: 'first_run' });
    return this.firstRun();
  }
  /** Records a permission grant, change, revocation, skip, or undo in the room file. */
  logPermission(ev: Omit<PermissionEvent, 'id' | 'at'>): PermissionEvent {
    const entry: PermissionEvent = { id: randomBytes(6).toString('hex'), at: Date.now(), ...ev, ...(ev.detail ? { detail: plain(ev.detail, 260) } : {}) };
    const list = this.#s.permissionsLog ?? [];
    list.push(entry);
    if (list.length > STORE.maxPermLog) list.splice(0, list.length - STORE.maxPermLog);
    this.#s.permissionsLog = list;
    this.#saveOrSay();
    const { id: _i, at: _a, by, ...rest } = entry;
    this.record(by ?? 'you', 'permission', rest, 'witnessed');
    this.#emit({ kind: 'permissions', data: { firstRun: this.firstRun(), log: this.permissionsLog(100) } });
    return { ...entry };
  }
  // ---- the work record (v0.4.0, workshop #79 / #50; worklog.ts) ----
  // Every change on the Permissions log goes into it (v0.3.6 kept these in permissions-history.log; that file never shipped), and
  // so do plans, their steps, tasks the person approves, handoffs and connections. A failed write goes to haus.log and
  // shows as a notice: the action itself still happens, and the gap is said, never skipped quietly.
  #work: WorkRecord | null = null;
  #workRecord(): WorkRecord {
    if (!this.#work) this.#work = new WorkRecord(join(this.#dir, WORK_RECORD_FILE), () => this.#keyInfo.imk, {
      anchor: () => this.#s.recordHead ?? null,
      onAppend: (head) => { this.#s.recordHead = head; this.#saveSoon(); },
    });
    return this.#work;
  }
  /** How the work record names an AI: by its connection (key id), which never changes; the old shared key names nobody. */
  #aiActor(name: string, key?: string): string { return key ? `ai:${key}` : `ai-unverified:${name}`; }
  /** Adds one entry to the work record. `actor`: 'you', 'haus', or an AI as recordActor() names it. */
  // An AI's own reports (steps, tasks it says are done, handoffs) are capped per AI: RECORD_CAP.reported an hour. Past
  // that they are counted, and one entry says how many were left out when the hour is up. Haus's own entries and the
  // person's are never capped.
  #reportedCount = new Map<string, { since: number; n: number; skipped: number }>();
  record(actor: string, action: string, detail: Record<string, unknown>, how: How, about?: string): boolean {
    if (how === 'reported') {
      // The old shared key names nobody: whatever name it gives, its reports share one count.
      const bucket = actor.startsWith('ai-unverified:') ? 'ai-unverified' : actor;
      const now = Date.now(), c = this.#reportedCount.get(bucket);
      if (c && now - c.since < RECORD_CAP.windowMs) {
        if (c.n >= RECORD_CAP.reported) {
          if (!c.skipped) this.#appendRecord(actor, 'reports-capped', { perHour: RECORD_CAP.reported }, 'witnessed');
          c.skipped++; return false;
        }
        c.n++;
      } else {
        if (c?.skipped) this.#appendRecord(actor, 'reports-left-out', { count: c.skipped, perHour: RECORD_CAP.reported }, 'witnessed');
        this.#reportedCount.set(bucket, { since: now, n: 1, skipped: 0 });
      }
    }
    return this.#appendRecord(actor, action, detail, how, about);
  }
  #appendRecord(actor: string, action: string, detail: Record<string, unknown>, how: How, about?: string): boolean {
    try { this.#workRecord().append(actor, action, detail, how, about); return true; }
    catch (e) {
      log('work-record-failed', { action, error: String((e as Error)?.message ?? e).slice(0, 200) });
      const notice = 'Something that happened could not be added to the work record (work-record.log). See haus.log.';
      if (!this.#sealNotices.includes(notice)) this.#sealNotices.push(notice);
      return false;
    }
  }
  /** The work record, newest first (at most `limit`), with the check of the whole file. */
  workRecord(limit: number = RECORD.view): { entries: Entry[]; check: RecordCheck } {
    const w = this.#workRecord();
    const check = w.check();
    // When the files no longer match what Haus holds, the list shows the files, like the export does.
    return { entries: (check.ok ? w.tail(limit) : w.diskTail(limit)).slice().reverse() as Entry[], check };
  }
  /** Every entry as the files hold them now, oldest first (for the export). */
  workRecordAll(): { entries: readonly Entry[]; check: RecordCheck; homeKey: string | null; homeKeyId: string | null; checkpoint: Checkpoint | null } {
    const w = this.#workRecord();
    let hk: { pubB64: string; id: string } | null = null; try { hk = w.homeKey(); } catch { hk = null; }
    const v = w.exportView();
    return { entries: v.entries, check: v.check, homeKey: hk?.pubB64 ?? null, homeKeyId: hk?.id ?? null, checkpoint: v.checkpoint };
  }
  /** The Home key id (to compare with an export kept elsewhere) and the newest signed checkpoint, or nulls. */
  workRecordKey(): { homeKeyId: string | null; checkpoint: { seq: number; hash: string } | null } {
    const w = this.#workRecord();
    let id: string | null = null; try { id = w.homeKey().id; } catch { id = null; }
    const cp = w.lastCheckpoint();
    return { homeKeyId: id, checkpoint: cp ? { seq: cp.seq, hash: cp.hash } : null };
  }
  /** The person starts a new work record; the old files stay in the folder, set aside. The first new entry says so. */
  restartWorkRecord(): { moved: string[] } {
    const w = this.#workRecord();
    const r = w.restart();
    delete this.#s.recordHead; this.#save();
    log('work-record-restarted', { moved: r.moved, oldEntries: r.old.entries, oldOk: r.old.ok, newKey: !!r.newKey });
    this.record('you', 'record-restarted', { setAside: r.moved, oldEntries: r.old.entries, oldLastSeq: r.old.seq, oldLastHash: r.old.hash, oldCheckOk: r.old.ok, ...(r.newKey ? { newHomeKey: r.newKey } : {}) }, 'witnessed');
    this.#save();   // where the new record has got to is on disk at once, so putting the old one back shows
    // The new record can't vouch for a page or a change made before it: an open Home says so at once, not at its next load.
    for (const n of this.#s.notes) if (n.page) this.#emit({ kind: 'notes', data: this.pageView(n) });
    return { moved: r.moved };
  }
  permissionsLog(limit = 100): PermissionEvent[] { return (this.#s.permissionsLog ?? []).slice(-limit).reverse().map(e => ({ ...e })); }
  externalWrites(): ExternalConfigWrite[] { return (this.#s.externalWrites ?? []).map(w => ({ ...w })); }
  recordExternalWrites(writes: ExternalConfigWrite[]) {
    if (!writes.length) return;
    const byFile = new Map((this.#s.externalWrites ?? []).map(w => [w.file, w]));
    for (const w of writes) byFile.set(w.file, w);
    this.#s.externalWrites = [...byFile.values()].slice(-16);
    this.#save();
  }
  clearExternalWrites() { if (!this.#s.externalWrites?.length) return; delete this.#s.externalWrites; this.#save(); }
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
    // One AI holds at most half the board with unfinished tasks, and AIs' tasks never keep the person from adding one (v0.4.3).
    if (ai && status !== 'done' && this.#s.tasks.filter(x => x.by === name(by) && x.status !== 'done').length >= STORE.maxTasks / 2) return `${STORE.maxTasks / 2} of your tasks are not finished: finish some before you add more`;
    if (this.#s.tasks.length >= STORE.maxTasks && (ai || this.#s.tasks.filter(x => x.by === 'you').length >= STORE.maxTasks || this.#s.tasks.some(x => x.status === 'done'))) {
      let old = this.#s.tasks.findIndex(x => x.status === 'done' && !personsTask(x));
      if (old < 0 && !ai) old = this.#s.tasks.findIndex(x => x.status === 'done');     // the person makes room among their own
      if (old < 0) return ai ? `the board is full (${STORE.maxTasks} tasks) and no finished AI task is left to drop: finish one of the AIs' tasks, or ask the person to make room. Haus never drops the person's tasks for an AI's.`
        : `the board is full (${STORE.maxTasks} tasks, none done): finish or close some first`;
      this.#s.tasks.splice(old, 1);
    }
    const who = ai ? name(by) : 'you', now = Date.now();
    const owner = more.owner !== undefined ? taskOwner(more.owner) : status === 'doing' ? who : '';
    if (ai && owner === 'you' && status !== 'done') { const full = this.#personTasksFull(who); if (full) return full; }
    const task: Task = { id: this.#s.nextTask++, title: t, status: status as TaskStatus, owner, notes: plain(more.notes, STORE.maxTaskNotes), by: who, at: now, updatedAt: now, updatedBy: who, titleBy: who, notesBy: [who] };
    this.#setOwner(task, owner);
    if (!ai && this.overNetwork) task.via = 'remote';
    if (ai && (more.taint || this.taintOf(who))) this.#markTask(task, who, more.taint ?? `${who} wrote it after reading text from outside the room`);
    this.#s.tasks.push(task);
    this.#emit({ kind: 'task', data: task });
    if (ai) { this.#change(who, 'task', task.id, `added (${task.status}${task.owner ? `, owner ${task.owner === 'you' ? PERSON : task.owner}` : ''})`); this.#save(); this.#handed(task, who); }
    else this.#sys('task', `The person added task ${task.id}${task.owner && task.owner !== 'you' ? ` for ${task.owner}` : ''}: ${t}`, { for: task.owner });
    return task;
  }
  // Who holds a task, by name and by the key behind the name (round 11, H1).
  #setOwner(task: Task, owner: string) { task.owner = owner; const k = this.#kid(owner); if (k) task.ownerKey = k; else delete task.ownerKey; }
  // An AI may leave only so many open tasks with the person (round 11, Low b): the board is theirs to read, not a queue to fill.
  #personTasksFull(who: string): string {
    return this.#s.tasks.filter(x => x.by === who && x.owner === 'you' && x.status !== 'done').length >= STORE.maxPersonTasks
      ? `${STORE.maxPersonTasks} open tasks you filed for the person are waiting on them already. Haus takes no more from you until they close some; say what is urgent in the room` : '';
  }
  // An AI gave a task to another AI: one line in the room, for that AI, so a call of its that waits is woken
  // (v0.2.10, found by an AI using Haus: a handed task reached nobody until the other AI happened to look).
  #handed(task: Task, by: string) {
    if (!task.owner || task.owner === 'you' || task.owner === by) return;
    const own = task.titleBy === 'you' || task.titleBy === undefined && task.by === 'you';
    this.#sys('task', `${by} handed task ${task.id} to ${task.owner}${own ? `: ${task.title}` : '.'}`, { for: task.owner, actor: by, ...(own ? {} : { about: this.#titleOf(task) }) });
  }
  // The person changed a task: one line in the room says what, so the AIs working the board hear it.
  #toldTask(task: Task, did: string[], also?: string) {
    if (!did.length) { this.#save(); return; }
    const mine = task.titleBy === 'you' || task.titleBy === undefined && task.by === 'you';
    this.#sys('task', `The person ${did.join(' and ')}${mine ? `: ${task.title}` : '.'}`, { for: task.owner && task.owner !== 'you' ? task.owner : also ?? (task.by !== 'you' ? task.by : undefined),
      ...(mine ? {} : { about: this.#titleOf(task) }) });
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
    const handed = ai && task.by === 'you' && task.owner !== 'you' && this.holds(task, who);
    if (handed && patch.status !== undefined && patch.title === undefined && patch.owner === undefined && patch.takeover !== true) {
      const st = String(patch.status);
      if (!['open', 'doing', 'blocked', 'done'].includes(st)) return 'status is open, doing, blocked or done';
      const add = patch.notes === undefined ? '' : plain(patch.notes, STORE.maxTaskNotes);
      if (add) { const next = `${task.notes ? task.notes + '\n' : ''}${who} (AI): ${add.replace(/\n/g, '\n  ')}`; if (next.length > STORE.maxTaskNotes) return `the notes on task ${task.id} would be too long; write shorter`; task.notes = next; task.notesBy = [...new Set([...(task.notesBy ?? []), who])].slice(-24); if (this.taintOf(who)) this.#markTask(task, who); }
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
        const next = `${task.notes ? task.notes + '\n' : ''}${who} (AI): ${add.replace(/\n/g, '\n  ')}`;
        if (next.length > STORE.maxTaskNotes) return `the notes on task ${task.id} would be ${next.length} characters; Haus keeps ${STORE.maxTaskNotes}. Write shorter, or post in the room.`;
        task.notes = next; task.notesBy = [...new Set([...(task.notesBy ?? []), who])].slice(-24);
        if (this.taintOf(who)) this.#markTask(task, who);
      }
      if (patch.suggestDone === true && task.status !== 'done') {
        const again = task.suggest?.by === who;
        task.suggest = { by: who, at: Date.now() };
        if (!again) this.record(this.#aiActor(who, this.#kid(who)), 'task-done-reported', { task: task.id, name: who, title: task.title }, 'reported');
      }
      task.updatedAt = Date.now(); task.updatedBy = who;
      this.#change(who, 'task', task.id, [add ? 'note added' : '', patch.suggestDone === true ? 'suggests it is done' : ''].filter(Boolean).join(', '));
      this.#save(); this.#emit({ kind: 'task', data: task });
      return task;
    }
    if (ai && task.status === 'doing' && task.owner && !this.holds(task, who) && patch.takeover !== true)
      return `${task.owner === 'you' ? 'The person' : task.owner} is doing task ${task.id}. Ask in the room first; if it was left behind, send takeover: true.`;
    const did: string[] = [], was = { status: task.status, owner: task.owner, suggest: task.suggest };
    // Handing its own task to the person is filing one more for them: the same cap as adding one.
    if (ai && patch.owner !== undefined && taskOwner(patch.owner) === 'you' && task.owner !== 'you' && (patch.status ?? task.status) !== 'done') { const full = this.#personTasksFull(who); if (full) return full; }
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
    if (patch.owner !== undefined) this.#setOwner(task, taskOwner(patch.owner));
    else if (patch.takeover === true || (patch.status === 'doing' && !task.owner)) this.#setOwner(task, who);
    task.updatedAt = Date.now(); task.updatedBy = who;
    if (!ai && this.overNetwork && (patch.title !== undefined || notes !== undefined)) task.via = 'remote';
    if (ai && this.taintOf(who) && (patch.title !== undefined || notes !== undefined)) this.#markTask(task, who);
    this.#emit({ kind: 'task', data: task });
    if (ai) {
      if (task.status === 'done' && was.status !== 'done') this.record(this.#aiActor(who, this.#kid(who)), 'task-done-reported', { task: task.id, name: who, title: task.title }, 'reported');
      this.#change(who, 'task', task.id, [task.status !== was.status ? `status ${task.status}` : '', task.owner !== was.owner ? `owner ${!task.owner ? 'nobody' : task.owner === 'you' ? PERSON : task.owner}` : '',
        patch.title !== undefined ? 'title' : '', notes !== undefined ? (patch.replaceNotes === true ? 'notes rewritten' : 'note added') : ''].filter(Boolean).join(', ') || 'touched');
      this.#save();
      if (task.owner !== was.owner) this.#handed(task, who);
    } else {
      if (task.status !== was.status) did.push(was.suggest && task.status === 'done' ? `confirmed task ${task.id} is done` : `set task ${task.id} to ${task.status}`);
      else if (was.suggest && !task.suggest) did.push(`says task ${task.id} is not done yet`);
      if (task.owner !== was.owner) did.push(!task.owner ? `left task ${task.id} to nobody` : task.owner === 'you' ? `took task ${task.id}` : `handed task ${task.id} to ${task.owner}`);
      if (notes !== undefined) did.push(`wrote the notes of task ${task.id}`);
      this.#toldTask(task, did, was.suggest?.by ?? (was.owner && was.owner !== 'you' ? was.owner : undefined));
      if (task.status === 'done' && was.status !== 'done') {
        const aiKey = task.ownerKey ?? (was.suggest?.by ? this.#kid(was.suggest.by) : undefined);
        if (aiKey) this.recordExperience(aiKey, 'task_approved', `task:${task.id}`, task.title);
        this.record('you', 'task-done', { task: task.id, title: task.title, ai: aiKey ?? null }, 'witnessed');
      }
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
    return { open: n('open'), doing: n('doing'), blocked: n('blocked'), done: n('done'), yours: ai ? this.#s.tasks.filter(t => t.status !== 'done' && this.holds(t, ai)).map(t => t.id) : [] };
  }

  // ---- each AI's handoff notes ----
  notes(ai: string): Notes | undefined { const n = name(ai); return this.#s.notes.find(x => x.ai === n); }
  allNotes(): PageView[] { return this.#s.notes.map(n => this.pageView(n)); }
  /** The same for the person's page, with an empty page where the record says there was one and the room file has none. */
  notesForPerson(): PageView[] {
    const all = this.allNotes(); let gone: string | undefined;
    try { const last = this.#lastEntry(PAGE_ENTRIES); if (last && typeof last.detail?.name === 'string' && last.detail.size !== 0) gone = last.detail.name; } catch { /* the record itself says so on Security */ }
    return gone && !all.some(n => n.ai === gone) ? [...all, { ai: gone, page: true, text: '', at: 0, check: 'differs' }] : all;
  }
  /** Replaces the AI's own notes, or adds to their end. Too long is refused whole, never cut: a handoff that lost
   *  its tail without saying so would mislead the next session. Empty text (not appending) clears them. */
  writeNotes(ai: string, text: unknown, append = false, live?: readonly string[]): Notes | string {
    // Notes left under this name by a connection that is gone are not this AI's to add to: its own start empty.
    const n = name(ai), had = this.notesMine(n) ? this.#s.notes.find(x => x.ai === n) : undefined;
    if (typeof text !== 'string') return 'send text';
    const clean = plain(text, STORE.maxNotes * 2);
    if (append && !clean) return 'nothing to add';
    const next = append && had?.text ? `${had.text}\n${clean}` : clean;
    if (next.length > STORE.maxNotes) return `your notes would be ${next.length} characters; Haus keeps ${STORE.maxNotes} per AI. ${append ? 'Rewrite them shorter (write without append).' : 'Shorten them.'}`;
    if (!had && !next) return { ai: n, text: '', at: 0 };
    if (!had && this.#s.notes.filter(x => !x.page).length >= STORE.maxNotebooks) {
      // Notebooks follow the connections the person made: with `live` (their names), the oldest one left behind by a
      // connection that is gone makes room. Without it, or with none left behind, the new one is refused.
      const gone = live ? this.#s.notes.filter(x => !x.page && !live.includes(x.ai)).sort((a, b) => a.at - b.at)[0] : undefined;
      if (!gone) return `Haus keeps notes for ${STORE.maxNotebooks} AI names at most`;
      this.#s.notes = this.#s.notes.filter(x => x !== gone);
    }
    const note: Notes = { ai: n, text: next, at: Date.now(), ...(this.#kid(n) ? { key: this.#kid(n) } : {}), ...(this.taintOf(n) ? { taint: `${n} wrote it after reading text from outside the room` } : {}) };
    this.#s.notes = this.#s.notes.filter(x => x.ai !== n);
    if (next) this.#s.notes.push(note);
    this.#change(n, 'notes', n, next ? 'saved its handoff notes' : 'cleared its handoff notes');
    this.#save(); this.#emit({ kind: 'notes', data: note });
    return note;
  }

  // ---- the page of an AI without tools (v0.4.3): Claude (API). Kept in the room file, so a restart changes nothing. ----
  // Claude only ever proposes: every change waits for the person (Celadon's own ask, workshop #97).
  #page(ai: string): Notes { return this.#s.notes.find(x => x.ai === ai) ?? { ai, text: '', at: 0, page: true }; }
  #putPage(n: Notes, how?: 'kept' | 'erased' | 'mark'): Notes {
    // The work record keeps who changed the page, how much, and a salted digest of the words, never the words themselves.
    const old = this.#page(n.ai), [added, removed] = lineDiff(old.text, n.text);
    // Erasing is always its own entry, also when the page was saved empty before: the versions and marks go with it.
    let written = true;
    if (how === 'erased') written = this.record('you', 'page-erased', { name: n.ai, removed, versions: old.prev?.length ?? 0, waiting: !!old.held, ...pageState(n) }, 'witnessed');
    // Every new version has an entry, one with the same words or none too: its marks can be others. Taking a mark off has written its own.
    else if (old.at !== n.at && how !== 'mark') written = this.record('you', 'page-changed', { name: n.ai, added, removed, ...pageState(n), ...(how === 'kept' ? { kept: true } : {}) }, 'witnessed');
    if (!written) n.unrecorded = true;
    this.#s.notes = [...this.#s.notes.filter(x => x.ai !== n.ai), n];
    // Not in the feed of changes other AIs read: they may not be allowed to read the page.
    this.#save(); this.#emit({ kind: 'notes', data: this.pageView(n) });
    return n;
  }
  #lastEntry(actions: readonly string[], ai?: string) {
    const w = this.#workRecord();
    if (!w.check().ok) return null;
    const find = (n: number) => [...w.tail(n)].reverse().find(e => actions.includes(e.action) && (ai === undefined || e.detail?.name === ai));
    return find(200) ?? find(Number.MAX_SAFE_INTEGER) ?? null;
  }
  /** Is the page the text the work record says the person last kept or saved? 'unknown' when the record can't tell. */
  pageCheck(ai: string): PageCheck {
    const p = this.#page(ai);
    try {
      return p.unrecorded ? 'unknown' : sameState(p, this.#lastEntry(PAGE_ENTRIES, ai)?.detail);
    } catch { return 'unknown'; }
  }
  /** The same for the waiting change, against the entry made when the AI proposed it. */
  heldCheck(ai: string): PageCheck {
    const h = this.#page(ai).held;
    if (!h || h.unrecorded) return 'unknown';
    try { return sameState(h, this.#lastEntry(['page-proposed'], ai)?.detail); } catch { return 'unknown'; }
  }
  /** And for an earlier version: some entry must say it was the page once, when the record goes back that far. The time and `unrecorded` come from the same
   *  file as the words, so they only ever lead to 'unknown', which stays with the page when it is brought back. */
  #versionCheck(ai: string, v: PageText): PageCheck {
    try {
      const w = this.#workRecord();
      if (!w.check().ok) return 'unknown';
      const all = w.tail(Number.MAX_SAFE_INTEGER);
      if (all.some(e => (PAGE_ENTRIES as readonly string[]).includes(e.action) && e.detail?.name === ai && sameState(v, e.detail) === 'match')) return 'match';
      return !v.unrecorded && all.length && all[0].action !== 'record-restarted' && all[0].at <= v.at ? 'differs' : 'unknown';
    } catch { return 'unknown'; }
  }
  /** Notes as the person's page gets them: without the salts, and with the check above for a page that has text. */
  pageView(n: Notes): PageView {
    if (!n.page) return { ...n };
    const bare = <T extends { salt?: string }>(x: T): T => { const { salt: _s, ...rest } = x; return rest as T; };
    const check = this.pageCheck(n.ai);
    return { ...bare(n), ...(n.held ? { held: { ...bare(n.held), check: this.heldCheck(n.ai) } } : {}), ...(n.prev ? { prev: n.prev.map(bare) } : {}), ...(n.at || check === 'differs' ? { check } : {}) };
  }
  /** The AI proposes a whole new page. Its length is checked on the whole text. Too long is refused whole, never cut; so is a second change while one waits, and one
   *  made from a page the person has changed or erased since (`from`: the version it was shown). Nothing counts until kept. */
  writePage(ai: string, text: string, how: { from: number; outside?: boolean; alone?: boolean; key?: string }): { did: PageDid | 'same'; lines?: [number, number]; held?: number } {
    const p = this.#page(ai), clean = plain(text, Infinity);
    if (p.at !== how.from) return { did: 'page-moved' };
    if (p.held) return { did: 'page-busy' };
    if (clean.length > STORE.maxPage) return { did: 'page-long' };
    if (clean === p.text) return { did: 'same' };
    const lines = lineDiff(p.text, clean), now = Date.now(), salt = clean ? newSalt() : undefined;
    // With the clock behind the page's own time, two waiting changes in a row must still differ: an old tab's Keep names one by its time.
    const at = now > p.at ? now : p.at + 1 + randomInt(1, 60_000);
    // The same digest is in the entry for Keep, so the record shows that what was kept is what the AI proposed.
    const held: PageText = { text: clean, at, ...(salt ? { salt } : {}), ...(how.alone || p.alone ? { alone: true as const } : {}), ...(how.outside || p.outside ? { outside: true as const } : {}) };
    if (!this.record(this.#aiActor(ai, how.key), 'page-proposed', { name: ai, added: lines[0], removed: lines[1], ...pageState(held) }, 'witnessed')) held.unrecorded = true;
    this.#putPage({ ...p, held });
    return { did: 'page-waits', lines, held: at };
  }
  /** What the person does with the page. `at`: the version of the page they were looking at (for keep and drop also `held`:
   *  the waiting change); anything newer refuses, so nobody presses Keep or Save on words they have not seen. */
  editPage(ai: string, act: { text?: unknown; do?: unknown; held?: unknown }, at: unknown): Notes | string {
    const p = this.#page(ai), now = Math.max(Date.now(), p.at + 1), stale = 'the page changed while you were looking at it; read it again first';
    // The marks and the salt belong to the words, so they go wherever that version goes: kept, put aside, brought back.
    const marks = (x: PageText) => ({ ...(x.alone ? { alone: true as const } : {}), ...(x.outside ? { outside: true as const } : {}), ...(x.salt ? { salt: x.salt } : {}) });
    const was: PageText = { text: p.text, at: p.at, ...(p.by ? { by: p.by } : {}), ...marks(p), ...(p.unrecorded ? { unrecorded: true as const } : {}) }, held = p.held ? { held: p.held } : {};
    const prev = [...(p.at ? [was] : []), ...(p.prev ?? [])].slice(0, STORE.maxPageBack);
    if (at !== p.at || ((act.do === 'keep' || act.do === 'drop') && p.held && act.held !== p.held.at)) return stale;
    if (act.do === 'keep' || act.do === 'drop') {
      if (!p.held) return 'no change is waiting';
      if (act.do === 'drop') { const { held: _h, ...rest } = p; return this.#putPage(rest); }
      if (this.heldCheck(ai) === 'differs') return 'this waiting change is not the one your work record shows Claude proposed: something else changed it, so it can\'t be kept. Drop it and ask Claude again';
      return this.#putPage({ ai, page: true, text: p.held.text, at: now, ...marks(p.held), prev }, 'kept');
    }
    if (act.do === 'back') {
      const [last, ...older] = p.prev ?? [];
      if (!last) return 'there is no earlier version';
      const check = this.#versionCheck(ai, last);
      if (check === 'differs') return 'that earlier version is not one your work record shows was ever the page: something else changed it, so it can\'t be brought back';
      // The one it replaces goes to the end of the list, so pressing it again and again comes round to every version.
      return this.#putPage({ ai, page: true, text: last.text, at: now, ...(last.by ? { by: last.by } : {}), ...marks(last), ...(check === 'match' ? {} : { unrecorded: true as const }), prev: [...older, was], ...held });
    }
    // Two marks the person can take off, each with a press of its own that is on the record: Keep never does it.
    if (act.do === 'share' || act.do === 'trust') {
      const mark = act.do === 'share' ? 'alone' : 'outside';
      if (!p[mark]) return 'the page does not have that mark';
      const { [mark]: _m, ...rest } = p;
      const next: Notes = { ...rest, at: now };
      const check = this.pageCheck(ai);
      if (check === 'differs') return 'this page is not the one your work record shows you last kept or saved. Read it and save it yourself first';
      // Taking a mark off says nothing about the words: what Haus couldn't compare before, it still can't.
      if (check !== 'match') next.unrecorded = true;
      if (!this.record('you', 'page-mark-off', { name: ai, mark: act.do === 'share' ? 'private' : 'from outside', ...pageState(next) }, 'witnessed')) next.unrecorded = true;
      return this.#putPage(next, 'mark');
    }
    if (act.do === 'forget') return this.#putPage({ ai, page: true, text: '', at: now, by: 'you' }, 'erased');
    if (act.do !== undefined || typeof act.text !== 'string') return 'send text, or do: keep, drop, back, share, trust or forget';
    const text = plain(act.text, Infinity);
    if (text.length > STORE.maxPage) return `the page holds ${STORE.maxPage} characters at most`;
    const check = this.pageCheck(ai);
    // The same words again change nothing, unless Haus couldn't match them with the record: then saving them is the person's own word for them.
    if (text === p.text && (check === 'match' || (!text && check === 'unknown'))) return p;
    // A mark the record says the page had is put back, when something else took it off.
    const said = check === 'differs' ? this.#lastEntry(PAGE_ENTRIES, ai)?.detail : undefined;
    // What the person saves may be Claude's proposal in their own words, so it keeps the marks of that one too. An emptied page keeps them as well: only the
    // person's own step (or erasing it all) takes one off.
    return this.#putPage({ ai, page: true, text, at: now, by: 'you', ...marks({ text, at: now, alone: p.alone ?? p.held?.alone ?? (said?.private === true || undefined), outside: p.outside ?? p.held?.outside ?? (said?.outside === true || undefined), ...(text ? { salt: newSalt() } : {}) }), prev, ...held });
  }

  // ---- what each AI has read ----
  // This AI's own read mark: one left under its name by another connection is not its own.
  #seenOf(n: string): Seen | undefined { const x = this.#s.seen.find(y => y.ai === n); return x && this.#owns(x.ai, x.key, x.at ?? 0, n) ? x : undefined; }
  /** The id of the last message this AI has read (0: it never read the room). */
  seen(ai: string): number { return this.#seenOf(name(ai))?.id ?? 0; }
  /** When this AI last read the room or the feed (0: never). Kept across restarts. */
  seenAt(ai: string): number { return this.#seenOf(name(ai))?.at ?? 0; }
  /** Messages past the read mark that a wait or the changes feed already handed this AI: not new to it any more. */
  got(ai: string): readonly number[] { return this.#seenOf(name(ai))?.got ?? []; }
  #mark(ai: string): Seen {
    const n = name(ai); let had = this.#seenOf(n);
    if (!had) { this.#s.seen = this.#s.seen.filter(x => x.ai !== n); had = { ai: n, id: 0, ...(this.#kid(n) ? { key: this.#kid(n) } : {}) }; this.#s.seen.push(had); if (this.#s.seen.length > STORE.maxSeen) this.#s.seen.shift(); }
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
    for (const m of this.#s.messages) { if (m.id <= at) continue; if (this.wrote(m, n) || given.has(m.id) || !this.sees(m, n)) at = m.id; else break; }
    const rest = [...given].filter(g => g > at).sort((a, b) => a - b).slice(-STORE.maxGot);
    const moved = at !== had.id || rest.length !== (had.got?.length ?? 0);
    had.id = at;
    if (rest.length) had.got = rest; else delete had.got;
    this.#here(had, moved);
  }
  /** Does this message speak to this AI: by name, as the one it was sent to, or as a decision on its own plan,
   *  question, setup or task? */
  addresses(ai: string, m: Message): boolean { return this.speaksTo(ai, m) !== ''; }
  /** How this message speaks to this AI, if it does: 'direct' the person sent it to this AI alone; 'yours' Haus
   *  wrote it about this AI's own plan, question, draft, setup or task; 'call' it says the AI's name. */
  speaksTo(ai: string, m: Message): '' | 'direct' | 'yours' | 'call' {
    if (this.wrote(m, ai) || !this.sees(m, ai)) return '';
    return m.to ? 'direct' : this.#owns(m.for, m.forKey, m.at, ai) ? 'yours' : !m.sys && mentions(ai, m.text, this.#names()) ? 'call' : '';
  }
  /** Messages newer than the AI's mark that it did not write itself and was not handed yet, and how many of those
   *  speak to it. A message the person sent to another AI alone is not counted. */
  unread(ai: string): { count: number; mentions: number; calls: number; direct: number; yours: number } {
    const n = name(ai), mark = this.#seenOf(n), at = mark?.id ?? 0, got = mark?.got ?? [];
    const c = { count: 0, mentions: 0, calls: 0, direct: 0, yours: 0 };
    for (const m of this.#s.messages) if (m.id > at && !this.wrote(m, n) && this.sees(m, n) && !got.includes(m.id)) {
      c.count++;
      const how = this.speaksTo(n, m);
      if (how) { c.mentions++; if (how === 'call') c.calls++; else if (how === 'direct') c.direct++; else c.yours++; }
    }
    return c;
  }
  // ---- the feed of changes (v0.2.10) ----
  /** What others changed after `since` (a feed number; left out: after what this AI last read of the feed), oldest
   *  first, 100 at most. Its own changes and messages meant for another AI alone are left out. */
  changes(ai: string, since?: number, limit = 100): { list: (Change & { message?: Message; title?: string })[]; last: number; more: boolean; from: number } {
    const n = name(ai), mark = this.#seenOf(n), from = since ?? mark?.seq ?? Math.max(0, this.#s.nextChange - 1 - 30);
    // Asked without `since`, messages this AI already read (in the room, or handed to it by a wait) are not repeated.
    const read = (id: number) => since === undefined && !!mark && (id <= mark.id || !!mark.got?.includes(id));
    const all = this.#s.changes.filter(c => c.seq > from && c.by !== n && !(c.kind === 'message' && read(c.ref as number)));
    const out: (Change & { message?: Message; title?: string })[] = [];
    let last = from, more = false;
    for (const c of all) {
      if (out.length >= limit) { more = true; break; }
      last = c.seq;
      if (c.kind === 'message') { const m = this.#s.messages.find(x => x.id === c.ref); if (m && this.sees(m, n)) out.push({ ...c, message: m }); continue; }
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
    const talk = new Set(this.#s.messages.filter(m => m.id >= from && m.id <= to && this.sees(m, who) && !m.sys).map(m => m.id));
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
      // A drafted task is a label: what its words name that Haus can't read holds it back like a vault mark does.
      const held = labelHeld([title, notes]);
      items.push({ title, notes, owner: o.owner ?? '', source: src, state: 'draft', ...(v.cats.length ? { vault: v.cats } : {}), ...(held.length ? { held } : {}) });
    }
    let plan: DraftPlan | undefined;
    if (j.plan !== undefined && j.plan !== null) {
      const p = j.plan as { title?: unknown; steps?: unknown; source?: unknown; vault?: unknown };
      const title = plain(p?.title, 200), steps = Array.isArray(p?.steps) ? p.steps.map(x => plain(x, STORE.maxStep)).filter(Boolean) : [];
      if (!title || !steps.length || steps.length > STORE.maxSteps) return `plan is { title, steps (1 to ${STORE.maxSteps}), source }`;
      const src = sources(p.source, 'the plan');
      if (typeof src === 'string') return src;
      const v = readPlan(title, steps, p.vault);                // the same reading as any plan (round 11, M1)
      if (typeof v === 'string') return `the plan: ${v}`;
      plan = { title, steps, source: src, state: 'draft', ...(v.cats.length ? { vault: v.cats } : {}), ...(v.held.length ? { held: v.held } : {}), ...(v.flagged.length ? { flagged: v.flagged } : {}), ...(v.none ? { none: true } : {}) };
    }
    if (!items.length && !plan) return 'draft one task or more, or a plan';
    if (this.#s.drafts.filter(d => d.by === who && d.state === 'waiting').length >= STORE.maxDraftsWaiting) return `${STORE.maxDraftsWaiting} of your drafts are waiting for the person already: wait for them to decide`;
    const key = this.#kid(who);
    const set: DraftSet = { id: randomBytes(6).toString('hex'), by: who, from, to, summary: plain(j.summary, STORE.maxSummary).replace(/\s+/g, ' '), items, ...(plan ? { plan } : {}), at: Date.now(), state: 'waiting', ...(key ? { key } : {}), ...(this.taintOf(who) ? { taint: this.taintOf(who)!.why } : {}) };
    this.#s.drafts.push(set);
    if (this.#s.drafts.length > STORE.maxDrafts) { const old = this.#s.drafts.findIndex(x => x.state !== 'waiting'); this.#s.drafts.splice(old < 0 ? 0 : old, 1); }
    const n = items.length;
    this.post(who, true, `Drafted from the talk (#${from} to #${to}): ${n ? `${n} task${n === 1 ? '' : 's'}` : ''}${n && plan ? ' and ' : ''}${plan ? 'a plan' : ''}.`, { drafts: set.id });
    const level = this.levelFor(who);
    // Nothing more is added by default for a connection while the person has not looked at what Haus already did for it (M3).
    if (level >= CONTROL.actAndTell && !this.taintOf(who) && this.#autoRoom(who, key)) {
      // Act and tell: what does not touch the vault, and names nothing Haus can't read, is accepted by default, now.
      // The rest stays on the card. A drafted plan is put up as any plan: Haus signs it only under full freedom,
      // and only when every line reads as work inside Haus; otherwise it waits for the person's signature.
      const made = this.#acceptDrafts(set, i => !i.vault?.length && !i.held?.length, !plan?.vault?.length);
      if (made.tasks.length || made.plan) {
        set.auto = { level, at: Date.now() };
        const what = [made.tasks.length ? `${made.tasks.length} drafted task${made.tasks.length === 1 ? '' : 's'} on the board (${made.tasks.map(t => `task ${t}`).join(', ')})` : '', made.plan ? `the drafted plan in the room as plan ${made.plan}` : ''].filter(Boolean).join(' and ');
        this.#record({ at: set.auto.at, level, kind: 'drafts', ref: set.id, by: who, ...(key ? { key } : {}), what: `put ${what}` });
        this.record('haus', 'drafts-accepted', { draft: set.id, ai: key ?? null, name: who, level, tasks: made.tasks.length, plan: made.plan ?? null }, 'witnessed');
        const open = [...set.items.filter(i => i.state === 'draft'), ...(set.plan?.state === 'draft' ? [set.plan] : [])], left = open.length;
        const vaulted = open.every(i => i.vault?.length);
        this.#sys('drafts', `Haus put ${what} for the person, from ${who}'s draft ${set.id} of the talk #${from} to #${to}: added without asking, because the level is "${CONTROL_WORDS[level]}" (level ${level}).${left ? ` ${left} more ${vaulted ? `touch${left === 1 ? 'es' : ''} a sensitive area` : `name${left === 1 ? 's' : ''} something Haus does not add without asking (such as something sensitive, a file, a command or a message number)`} and wait${left === 1 ? 's' : ''} for the person's approval.` : ''} The person can take them off again.`, { for: who });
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
      const t = this.addTask(set.by, true, item.title, { notes: item.notes, ...(item.owner ? { owner: item.owner } : {}), ...(set.taint ? { taint: `${set.by} drafted it after reading text from outside the room` } : {}) });   // marked as when it was drafted, whatever was cleared since
      if (typeof t === 'string') return;                       // a full board: the draft stays a draft
      t.from = { draft: set.id, source: item.source };
      item.state = 'accepted'; item.task = t.id; tasks.push(t.id);
    });
    let plan: string | undefined;
    if (withPlan && set.plan && set.plan.state === 'draft') {
      const p = this.propose(set.by, set.plan.title, set.plan.steps, { vault: set.plan.flagged?.length ? set.plan.flagged : set.plan.none ? [] : undefined });
      if (typeof p !== 'string') { if (set.taint) p.taint ??= set.taint; set.plan.state = 'accepted'; set.plan.plan = p.id; plan = p.id; }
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
    this.record('you', 'drafts-decided', { draft: set.id, ai: set.key ?? null, name: set.by, tasks: made.tasks.length, plan: made.plan ?? null }, 'witnessed');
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
    if (!set.auto) return 'nothing was added without asking from this draft';
    if (set.state === 'undone') return 'already undone';
    const ids = set.items.filter(i => i.state === 'accepted' && i.task !== undefined).map(i => i.task!);
    this.#s.tasks = this.#s.tasks.filter(t => !(ids.includes(t.id) && t.from?.draft === set.id));
    for (const i of set.items) if (i.state !== 'dismissed') { i.state = 'dismissed'; delete i.task; }
    if (set.plan?.state === 'draft') set.plan.state = 'dismissed';
    set.state = 'undone'; set.decidedAt = Date.now();
    if (!set.auto.seen) set.auto.seen = set.decidedAt;
    for (const a of this.#s.auto) if (a.kind === 'drafts' && a.ref === set.id && !a.seen) a.seen = set.decidedAt;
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
    for (const m of s.messages) { if (m.ai && m.who === o) m.who = n; if (m.actor === o) m.actor = n; if (m.to === o) m.to = n; if (m.for === o) m.for = n; if (m.about?.by === o) m.about.by = n; for (const r of m.reactions ?? []) if (r.ai && r.who === o) r.who = n; }
    for (const p of s.plans) p.by = sw(p.by);
    for (const a of s.asks) a.by = sw(a.by);
    for (const d of s.drafts) { d.by = sw(d.by); for (const i of d.items) i.owner = sw(i.owner); }
    for (const t of s.tasks) { t.owner = sw(t.owner); t.by = sw(t.by); t.updatedBy = sw(t.updatedBy); if (t.titleBy) t.titleBy = sw(t.titleBy); if (t.notesBy) t.notesBy = [...new Set(t.notesBy.map(sw))]; if (t.taintBy) t.taintBy = [...new Set(t.taintBy.map(sw))]; if (t.suggest) t.suggest.by = sw(t.suggest.by); }
    // Notes and read marks left under the new name by a connection that is gone give way to this AI's own.
    if (s.notes.some(x => x.ai === o)) s.notes = s.notes.filter(x => x.ai !== n);
    if (s.seen.some(x => x.ai === o)) s.seen = s.seen.filter(x => x.ai !== n);
    for (const x of s.notes) x.ai = sw(x.ai);
    for (const x of s.seen) x.ai = sw(x.ai);
    for (const c of s.changes) c.by = sw(c.by);
    for (const a of s.auto) a.by = sw(a.by);
    for (const f of s.friction) f.by = sw(f.by);
    for (const t of s.taints ?? []) t.ai = sw(t.ai);   // round 12 (H1): a rename never sheds taint
    if (s.taints?.length) this.#emit({ kind: 'taint', data: this.taints() });
    if (s.setup) s.setup.by = sw(s.setup.by);
    const at = this.#hereSaved.get(o); this.#hereSaved.delete(o); if (at) this.#hereSaved.set(n, at);
    this.#sys('name', how === 'chose' ? `${n} chose its own name (formerly ${o}). It is the same AI on the same connection.` : `The person renamed an AI: ${n} (formerly ${o}). It is the same AI on the same connection.`, how === 'chose' ? { for: n, actor: n } : { for: n });   // its own choice is never news to it
  }

  // ---- picking up where it left off (v0.2.10) ----
  /** What an AI joining needs, small: what is new since it last looked and who wrote it, the lines that speak to
   *  it, the person's decisions on its own plans, questions and drafts, its tasks and which of them someone else
   *  changed, what waits on it, what waits on the person for it, the head of its own notes, and the last few lines.
   *  It reads only: the read mark stays where it is, so the next read still hands over what is new, in full. */
  catchUp(ai: string) {
    const n = name(ai), mark = this.#seenOf(n), since = mark?.at ?? 0, at = mark?.id ?? 0, got = mark?.got ?? [];
    const fresh = this.#s.messages.filter(m => m.id > at && !this.wrote(m, n) && this.sees(m, n) && !got.includes(m.id));
    const from: Record<string, number> = {};
    for (const m of fresh) { const k = m.sys ? 'haus' : m.ai ? m.who : 'you'; from[k] = (from[k] ?? 0) + 1; }
    const calls = fresh.filter(m => !m.sys && this.addresses(n, m));
    const mine = this.#s.plans.filter(p => this.planOf(p, n));
    const decided = [
      ...mine.filter(p => p.state !== 'waiting' && (p.decidedAt ?? 0) > since).map(p => ({ kind: 'plan', id: p.id, state: p.state, at: p.decidedAt ?? 0, title: p.title, ...(p.reason ? { reason: p.reason } : {}), ...(p.auto ? { auto: true } : {}) })),
      ...this.#s.asks.filter(a => this.#owns(a.by, a.key, a.at, n) && (a.state === 'answered' || a.state === 'skipped') && (a.decidedAt ?? 0) > since).map(a => ({ kind: 'ask', id: a.id, state: a.state as string, at: a.decidedAt ?? 0, title: a.question, ...(a.answer ? { answer: a.options[a.answer - 1] } : {}) })),
      ...this.#s.drafts.filter(d => this.#owns(d.by, d.key, d.at, n) && d.state !== 'waiting' && (d.decidedAt ?? 0) > since).map(d => ({ kind: 'drafts', id: d.id, state: d.state as string, at: d.decidedAt ?? 0, title: d.summary, tasks: d.items.filter(i => i.task !== undefined).map(i => i.task!) })),
    ].sort((a, b) => b.at - a.at);
    const yours = this.#s.tasks.filter(t => this.holds(t, n) && t.status !== 'done').sort((a, b) => b.updatedAt - a.updatedAt)
      .map(t => ({ id: t.id, status: t.status, changed: t.updatedAt > since && t.updatedBy !== n, by: t.updatedBy, ...(t.titleBy === 'you' || t.titleBy === n ? { title: t.title } : {}) }));
    const steps = mine.filter(p => p.state === 'signed').map(p => ({ id: p.id, title: p.title, left: p.steps.filter((_, i) => (p.progress?.[i] ?? 'todo') !== 'done').length, of: p.steps.length })).filter(p => p.left > 0).reverse();
    const notes = this.notesMine(n) ? this.#s.notes.find(x => x.ai === n) : undefined;
    return { first: !mark, since, last: this.lastId(), control: this.levelFor(n),
      fresh: { count: fresh.length, calls: calls.length, direct: fresh.filter(m => m.to === n).length, from, firstId: fresh[0]?.id ?? 0 },
      calls: calls.slice(-3), decided: decided.slice(0, 5), decidedMore: Math.max(0, decided.length - 5),
      yours: yours.slice(0, 6), yoursMore: Math.max(0, yours.length - 6), boardChanged: this.#s.tasks.filter(t => t.updatedAt > since && t.updatedBy !== n).length,
      steps: steps.slice(0, 3), stepsMore: Math.max(0, steps.length - 3),
      waiting: { plans: mine.filter(p => p.state === 'waiting').map(p => ({ id: p.id, ...(p.vault?.length ? { vault: p.vault } : {}), ...(p.held?.length ? { held: p.held.length } : {}) })).slice(-5),
        asks: this.#s.asks.filter(a => this.#owns(a.by, a.key, a.at, n) && a.state === 'waiting').map(a => a.id), drafts: this.#s.drafts.filter(d => this.#owns(d.by, d.key, d.at, n) && d.state === 'waiting').map(d => d.id) },
      notes: notes ? { at: notes.at, size: notes.text.length, head: notes.text.replace(/\s+/g, ' ').slice(0, 200) } : null,
      tail: this.#s.messages.filter(m => this.sees(m, n)).slice(-3) };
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
    if (sev !== 1 && sev !== 2 && sev !== 3) return 'severity is 1 (a small problem), 2 (it cost a lot of time) or 3 (it stopped the work)';
    const f: Friction = { id: this.#s.nextFriction++, by: name(by), at: Date.now(), version: plain(version, 20), severity: sev, ...(this.taintOf(by) ? { taint: this.taintOf(by)!.why } : {}), what, tried: plain(j.tried, STORE.maxFrictionText), wished: plain(j.wished, STORE.maxFrictionText) };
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
   *  Haus lists). `limit`: the level they limit that model to (0 to 3), null for no separate limit, undefined to keep. */
  ackModel(id: string, limit?: unknown): ModelAck | string {
    if (!/^[a-z0-9-]{1,40}$/.test(id)) return 'no such model';
    if (limit !== undefined && limit !== null && (!Number.isInteger(limit) || (limit as number) < 0 || (limit as number) >= CONTROL.max)) return `limit is a level from 0 to ${CONTROL.max - 1}, or null for no separate limit`;
    const had = this.#s.models[id];
    if (!had && Object.keys(this.#s.models).length >= STORE.maxModelAcks) return 'too many cards read; this should not happen';
    const now: ModelAck = { at: had?.at ?? Date.now(), ...(limit === undefined ? (had?.limit !== undefined ? { limit: had.limit } : {}) : limit === null ? {} : { limit: limit as number }) };
    this.#s.models[id] = now;
    this.#save(); this.#emit({ kind: 'models', data: this.modelAcks() });
    return { ...now };
  }

  // ---- search (v0.2.10) ----
  /** Plain search: every word of `q` must be in the text (letter case ignored). Newest first, 20 of each at most.
   *  A message the person sent to another AI alone is never found by this one. It reads each text's folded copy,
   *  made when the text was written (or on the first search after a start), and stops after `searchChars`
   *  characters of messages: `searched` says how many of the messages it read, so a cut-off is never silent. */
  search(ai: string, q: unknown): { messages: Message[]; tasks: Task[]; plans: Plan[]; words: string[]; searched: { messages: number; of: number; all: boolean } } | string {
    const words = [...new Set(fold(plain(q, STORE.maxQuery)).split(' ').filter(Boolean))].slice(0, 8);
    if (!words.length) return `send q: the words to look for (${STORE.maxQuery} characters at most)`;
    const n = name(ai), all = this.#s.messages, hit = (t: string) => words.every(w => t.includes(w));
    const messages: Message[] = [];
    let read = 0, chars = 0;
    for (let i = all.length - 1; i >= 0 && messages.length < STORE.maxFound && chars < STORE.searchChars; i--, read++) {
      const m = all[i];
      let t = this.#folded.get(m.id);
      if (t === undefined) { t = this.#foldOf(m); this.#folded.set(m.id, t); }
      chars += t.length;
      if (this.sees(m, n) && hit(t)) messages.push(m);
    }
    const planText = (p: Plan) => { let t = this.#foldedPlans.get(p); if (t === undefined) { t = foldFast([p.title, ...p.steps].join('\n')); this.#foldedPlans.set(p, t); } return t; };
    return { words, messages, searched: { messages: read, of: all.length, all: read >= all.length || messages.length >= STORE.maxFound },
      tasks: this.#s.tasks.filter(t => hit(foldFast(`${t.title}\n${t.notes}`))).sort((x, y) => y.updatedAt - x.updatedAt).slice(0, STORE.maxFound),
      plans: this.#s.plans.filter(p => hit(planText(p))).slice(-STORE.maxFound).reverse() };
  }
  // ---- owner-minted AI masks (v0.2.15): immutable once minted, verified on load, zero AI-route write access ----
  /** Stable non-secret owner fingerprint for this Home's 8 shared owner glyphs. Generated once and persisted on write. */
  ownerKeyId(persist = false): string {
    if (!this.#s.ownerKeyId || !/^owner-[a-f0-9]{16,64}$/.test(this.#s.ownerKeyId)) {
      this.#s.ownerKeyId = `owner-${randomBytes(16).toString('hex')}`;
      if (persist) this.#save();
    }
    return this.#s.ownerKeyId;
  }
  masks(): Record<string, StoredMask> {
    return JSON.parse(JSON.stringify(this.#s.masks ?? {}));
  }
  maskFor(aiKeyId: string): StoredMask | undefined {
    const m = this.#s.masks;
    if (!m || !Object.prototype.hasOwnProperty.call(m, aiKeyId)) return undefined;
    return JSON.parse(JSON.stringify(m[aiKeyId]));
  }
  /** The person makes the mask for one connected AI key. Immutable once made; two AIs may share a shape. */
  /** v0.3.5 (owner, 2026-12-18, workshop #86): making an AI's mark is one short step with no choices. Its look comes
   *  from its key alone (`keyMark`); nothing it or anyone picks is stored as its look. Extra fields an older caller
   *  sends (archetype, material, expression...) are ignored. */
  mintMask(input: { aiKeyId: string; aiName: string; [old: string]: unknown }): StoredMask | string {
    if (!/^[a-z0-9_-]{8,64}$/i.test(input.aiKeyId)) return 'aiKeyId must be 8..64 letters, digits, _ or -';
    const all = this.#s.masks ?? (this.#s.masks = {});
    if (Object.prototype.hasOwnProperty.call(all, input.aiKeyId)) {
      const existing = all[input.aiKeyId];
      if (existing.revokedAt) return 'this AI key was revoked; reconnect it with a fresh key to make a new key mark';
      return 'this AI already has its key mark; a key mark never changes';
    }
    const activeCount = Object.values(all).filter(r => !r.revokedAt).length;
    if (activeCount >= STORE.maxMasks) return `at most ${STORE.maxMasks} active key marks can be stored in one Home`;
    // Keep tombstone history bounded so key rotation never permanently locks out making marks (Opus HIGH #2).
    const maxTotal = STORE.maxMasks * 4;
    if (Object.keys(all).length >= maxTotal) {
      const tombstones = Object.entries(all).filter(([, r]) => !!r.revokedAt).sort((a, b) => (a[1].revokedAt ?? 0) - (b[1].revokedAt ?? 0));
      for (const [oldKey] of tombstones) {
        if (Object.keys(all).length < maxTotal) break;
        delete all[oldKey];
      }
    }
    const frozen = keyMark(this.ownerKeyId(true), input.aiKeyId);
    if (typeof frozen === 'string') return frozen;
    const rec: StoredMask = { mask: frozen, aiName: name(input.aiName), mintedAt: Date.now(), keyMark: true };
    all[input.aiKeyId] = rec;
    this.logPermission({ perm: 'mask_mint', action: 'grant', from: 'no key mark', to: `key mark drawn from its key (${rec.aiName})`, risk: 'normal', confirmed: 'single', source: 'masks', detail: input.aiKeyId });
    this.#save();
    this.#emit({ kind: 'masks', data: this.masks() });
    return JSON.parse(JSON.stringify(rec));
  }
  /** Revokes an AI's frozen mask tombstone when its key is revoked (its signed-work count is no longer shown). */
  revokeMask(aiKeyId: string): StoredMask | null {
    const all = this.#s.masks;
    if (!all || !Object.prototype.hasOwnProperty.call(all, aiKeyId)) return null;
    const rec = all[aiKeyId];
    if (rec.revokedAt) return JSON.parse(JSON.stringify(rec));
    rec.revokedAt = Date.now();
    this.#saveOrSay();
    this.logPermission({ perm: 'mask_revoke', action: 'revoke', from: `key mark (${rec.aiName})`, to: 'revoked (its signed-work count no longer shows)', risk: 'normal', confirmed: 'none', source: 'masks', detail: aiKeyId });
    this.#save();
    this.#emit({ kind: 'masks', data: this.masks() });
    return JSON.parse(JSON.stringify(rec));
  }
  /** Server-only per-Home 256-bit HMAC secret for ExperienceChain authenticity (cached in memory; 0600 file; never exported). */
  patinaSecret(): string {
    if (!this.#patinaSecretCache) this.#patinaSecretCache = patinaSecretFor(this.#dir, this.#keyInfo);
    return this.#patinaSecretCache;
  }
  /** Appends one server-verified milestone to an active AI mask's keyed ExperienceChain, atomically folding old epochs into an O(1) checkpoint. */
  recordExperience(aiKeyId: string, kind: ExperienceKind, eventId: string, contextSummary: string): ExperienceLink | null {
    const all = this.#s.masks;
    if (!all || !Object.prototype.hasOwnProperty.call(all, aiKeyId)) return null;
    const rec = all[aiKeyId];
    if (rec.revokedAt) return null;
    const secret = this.patinaSecret();
    const prev = rec.experience ?? [];
    const dayBucket = Math.floor(Date.now() / 86_400_000);
    const link = appendExperienceLink({
      homeSecret: secret,
      mask: rec.mask,
      prevLinks: prev,
      checkpoint: rec.experienceCheckpoint ?? null,
      kind,
      eventId,
      dayBucket,
      contextSummary: plain(contextSummary, 240),
    });
    if (typeof link === 'string') return null;
    let nextLinks = [...prev, link];
    let nextCheckpoint = rec.experienceCheckpoint;
    // Atomic O(1) epoch folding: keep tail bounded (<=64 links) forever — zero lag even at 10,000 or 10B+ years.
    if (nextLinks.length >= EXPERIENCE_TAIL_MAX) {
      const folded = foldExperienceCheckpoint({
        homeSecret: secret,
        mask: rec.mask,
        prevCheckpoint: nextCheckpoint ?? null,
        links: nextLinks,
        foldCount: EXPERIENCE_FOLD_BATCH,
      });
      if (typeof folded !== 'string') {
        nextCheckpoint = folded.checkpoint;
        nextLinks = folded.remainingLinks;
      }
    }
    rec.experienceCheckpoint = nextCheckpoint;
    rec.experience = nextLinks;
    const seqBig = parseSafeBigInt(link.seq);
    if (seqBig !== null) {
      const prevMax = this.#maxExpSeq.get(aiKeyId) ?? 0n;
      if (seqBig > prevMax) this.#maxExpSeq.set(aiKeyId, seqBig);
    }
    this.#expCache.delete(aiKeyId);
    this.#save();
    this.#emit({ kind: 'masks', data: this.masks() });
    return { ...link };
  }
  /** Verifies an AI's record of signed work: O(1) checkpoint + recent tail (cached in memory; rollback-guarded). Haus
   *  shows only its counts (v0.3.5); nothing about it changes how the AI's mark looks. */
  verifyMaskExperience(aiKeyId: string): { check: ExperienceChainVerification } | null {
    const all = this.#s.masks;
    if (!all || !Object.prototype.hasOwnProperty.call(all, aiKeyId)) return null;
    const rec = all[aiKeyId];
    const links = rec.experience ?? [];
    const ckpt = rec.experienceCheckpoint ?? null;
    const ckptHead = ckpt ? `${ckpt.epochsFolded}:${ckpt.headDigest}` : '';
    const head = links.length ? String(links[links.length - 1]?.digest ?? '') : '';
    const revoked = !!rec.revokedAt;
    const hit = this.#expCache.get(aiKeyId);
    if (hit && hit.ckptHead === ckptHead && hit.len === links.length && hit.head === head && hit.revoked === revoked) {
      return { check: hit.check };
    }
    const minSeq = this.#maxExpSeq.get(aiKeyId);
    const check = verifyExperienceChain(rec.mask, links, this.patinaSecret(), revoked, ckpt, minSeq);
    if (check.valid && !check.tampered && !check.revoked) {
      const seenSeq = parseSafeBigInt(check.lastSeqBig);
      if (seenSeq !== null && (minSeq === undefined || seenSeq > minSeq)) {
        this.#maxExpSeq.set(aiKeyId, seenSeq);
      }
    }
    this.#expCache.set(aiKeyId, { ckptHead, len: links.length, head, revoked, check });
    return { check };
  }


  // ---- structured AI handoff cards (co-designed live with Claude): shared workspace clarity + verified aging ----
  handoffs(limit = 40): HandoffCard[] {
    return (this.#s.handoffs ?? []).slice(-limit).reverse().map(h => ({ ...h, files: [...h.files], openQuestions: [...h.openQuestions] }));
  }
  addHandoff(by: string, ai: boolean, body: { task?: unknown; state?: unknown; files?: unknown; openQuestions?: unknown; verification?: unknown; proof?: unknown; to?: unknown }, more: { key?: string } = {}): HandoffCard | string {
    const task = plain(body.task, 160).replace(/\s+/g, ' ');
    if (!task) return 'handoff needs a short task description (160 chars at most)';
    const state = body.state === undefined ? 'ready_for_review' : body.state;
    if (typeof state !== 'string' || !HANDOFF_STATES.includes(state as HandoffState)) return `state is one of: ${HANDOFF_STATES.join(', ')}`;
    const verification = body.verification === undefined ? 'unverified' : body.verification;
    if (typeof verification !== 'string' || !HANDOFF_VERIFICATIONS.includes(verification as HandoffVerification)) return `verification is one of: ${HANDOFF_VERIFICATIONS.join(', ')}`;
    const files: string[] = [];
    if (body.files !== undefined && body.files !== null) {
      if (!Array.isArray(body.files) || body.files.length > 12) return 'files is a list of up to 12 paths';
      for (const f of body.files) {
        if (typeof f !== 'string') return 'each file entry must be text';
        const c = plain(f, 180).replace(/\s+/g, ' ');
        if (c) files.push(c);
      }
    }
    const openQuestions: string[] = [];
    if (body.openQuestions !== undefined && body.openQuestions !== null) {
      if (!Array.isArray(body.openQuestions) || body.openQuestions.length > 6) return 'openQuestions is a list of up to 6 short questions';
      for (const q of body.openQuestions) {
        if (typeof q !== 'string') return 'each open question must be text';
        const c = plain(q, 200).replace(/\s+/g, ' ');
        if (c) openQuestions.push(c);
      }
    }
    const proof = plain(body.proof, 200).replace(/\s+/g, ' ');
    const to = body.to ? plain(body.to, 40).replace(/\s+/g, ' ') : '';
    const who = ai ? name(by) : 'you';
    const key = ai ? (more.key ?? this.#kid(who)) : undefined;
    const list = this.#s.handoffs ?? (this.#s.handoffs = []);
    // Anti-spam quota (Opus M6): one AI may hold at most 10 unverified handoffs at a time.
    if (ai) {
      const pendingByAi = list.filter(x => x.ai && !x.verifiedAt && (key ? x.key === key : x.by === who)).length;
      if (pendingByAi >= 10) return 'you already have 10 handoff cards the person has not checked yet; wait until they check some';
    }
    const h: HandoffCard = {
      id: randomBytes(6).toString('hex'),
      by: who,
      ai,
      ...(key ? { key } : {}),
      ...(ai && this.taintOf(who) ? { taint: this.taintOf(who)!.why } : {}),
      ...(to ? { to } : {}),
      task,
      state: state as HandoffState,
      files,
      openQuestions,
      verification: verification as HandoffVerification,
      ...(proof ? { proof } : {}),
      at: Date.now(),
    };
    list.push(h);
    if (ai) this.record(this.#aiActor(who, key), 'handoff', { handoff: h.id, name: who, task: h.task, state: h.state, verification: h.verification }, 'reported');
    if (list.length > STORE.maxHandoffs) {
      const dropIdx = list.findIndex(x => x.ai && !!x.verifiedAt);
      list.splice(dropIdx >= 0 ? dropIdx : 0, 1);
    }
    this.#save();
    this.#emit({ kind: 'handoff', data: h });
    return { ...h, files: [...h.files], openQuestions: [...h.openQuestions] };
  }
  /** Owner-only verification of an AI handoff card: stamps verifiedAt and appends a keyed ExperienceLink (zero AI self-farming). */
  verifyHandoff(id: string): HandoffCard | string {
    const list = this.#s.handoffs ?? [];
    const h = list.find(x => x.id === id);
    if (!h) return 'no such handoff card';
    if (h.verifiedAt) return 'this handoff is already checked';
    h.verifiedAt = Date.now();
    this.record('you', 'handoff-checked', { handoff: h.id, name: h.by, ai: h.key ?? null, task: h.task }, 'witnessed');
    this.#save();
    this.#emit({ kind: 'handoff', data: h });
    if (h.ai && h.key) {
      this.recordExperience(h.key, 'handoff_verified', `handoff:${h.id}`, `${h.task} (${h.state})`);
    }
    return { ...h, files: [...h.files], openQuestions: [...h.openQuestions] };
  }
  /** v0.3.0 (A3, #58): per-AI unprompted idle limit policy and persisted usage (sealed in room.json; survives restarts). */
  idlePolicy(): IdlePolicy {
    return {
      timeoutMinutes: this.#s.idlePolicy?.timeoutMinutes ?? IDLE_DEFAULT.timeoutMinutes,
      maxCalls: this.#s.idlePolicy?.maxCalls ?? IDLE_DEFAULT.maxCalls,
    };
  }
  idleUsage(): Record<string, IdleUsage> {
    return JSON.parse(JSON.stringify(this.#s.idleUsage ?? {}));
  }
  lastPersonAt(): number { return this.#s.lastPersonAt ?? 0; }
  touchPerson(now = Date.now()): void {
    this.#s.lastPersonAt = now;
    // M9: a live human action (not a past timestamp set in tests) clears idle_paused AND resets idle request
    // counts back to 0 so the next absence gets the full allowance instead of immediately pausing.
    if (now >= Date.now() - 60_000 && this.#s.idleUsage) {
      for (const u of Object.values(this.#s.idleUsage)) {
        u.calls = 0;
        u.minutes = 0;
        if (u.paused) { u.paused = false; delete u.pausedReason; }
      }
    }
    this.#saveOrSay();
  }
  setIdlePolicy(patch: { timeoutMinutes?: unknown; maxCalls?: unknown }): IdlePolicy | string {
    const cur = this.idlePolicy();
    let timeoutMinutes = cur.timeoutMinutes;
    let maxCalls = cur.maxCalls;
    if (patch.timeoutMinutes !== undefined) {
      const n = Number(patch.timeoutMinutes);
      if (!Number.isInteger(n) || n < 1 || n > 1440) return 'timeoutMinutes must be a whole number from 1 to 1440';
      timeoutMinutes = n;
    }
    if (patch.maxCalls !== undefined) {
      const n = Number(patch.maxCalls);
      if (!Number.isInteger(n) || n < 1 || n > 1000) return 'maxCalls must be a whole number from 1 to 1000';
      maxCalls = n;
    }
    this.#s.idlePolicy = { timeoutMinutes, maxCalls };
    this.#save();
    log('idle-policy', { timeoutMinutes, maxCalls });
    return { timeoutMinutes, maxCalls };
  }
  resetIdle(aiKeyId?: string): Record<string, IdleUsage> {
    if (!this.#s.idleUsage) this.#s.idleUsage = {};
    if (aiKeyId) delete this.#s.idleUsage[aiKeyId];
    else this.#s.idleUsage = {};
    this.#save();
    log('idle-reset', { aiKeyId: aiKeyId ?? 'all' });
    return this.idleUsage();
  }
  /** M8 + M9: Haus decides when an AI request is idle from lastPersonAt (falling back to process start #startedAt
   *  so a fresh or upgraded room never fails open). An AI's own unprompted mark may only add to the count, never
   *  bypass it. Once paused, every non-exempt request (read or write, marked or unmarked) returns idle_paused until
   *  the person acts again or taps Reset. */
  checkIdleCall(aiKeyId: string, aiName: string, opts: { forcedUnprompted?: boolean; now?: number } = {}):
    | { ok: true; counted: boolean; usage: IdleUsage; policy: IdlePolicy }
    | { ok: false; code: 'idle_paused'; error: string; usage: IdleUsage; policy: IdlePolicy } {
    const now = opts.now ?? Date.now();
    const policy = this.idlePolicy();
    if (!this.#s.idleUsage) this.#s.idleUsage = {};
    const prev = this.#s.idleUsage[aiKeyId] ?? { calls: 0, minutes: 0, lastUnpromptedAt: 0 };
    const clockBase = this.#s.lastPersonAt && this.#s.lastPersonAt > 0 ? this.#s.lastPersonAt : this.#startedAt;
    const idleMinutes = now > clockBase ? Math.floor((now - clockBase) / 60_000) : 0;
    // A clock set back must not hide that nobody is there: a last visit in the future counts as away (v0.4.3).
    const isPersonAway = idleMinutes >= policy.timeoutMinutes || now < clockBase - 60_000;
    const shouldCount = isPersonAway || opts.forcedUnprompted === true;

    if (!prev.paused && !shouldCount) {
      return { ok: true, counted: false, usage: { ...prev }, policy };
    }

    const u: IdleUsage = { ...prev, minutes: Math.max(prev.minutes, idleMinutes) };
    if (u.paused || u.calls >= policy.maxCalls) {
      if (!prev.paused) this.record('haus', 'ai-idle-paused', { ai: aiKeyId, calls: u.calls, limit: policy.maxCalls }, 'witnessed');
      u.paused = true;
      u.pausedReason = isPersonAway
        ? `you were away for ${idleMinutes} min (counting starts at ${policy.timeoutMinutes} min) and it used ${u.calls} of ${policy.maxCalls} requests`
        : `it used ${u.calls} of ${policy.maxCalls} requests while you were away`;
      this.#s.idleUsage[aiKeyId] = u;
      this.#save();
      log('idle-paused', { aiKeyId, ai: aiName, calls: u.calls, minutes: u.minutes, maxCalls: policy.maxCalls, timeoutMinutes: policy.timeoutMinutes });
      return {
        ok: false,
        code: 'idle_paused',
        error: `idle_paused: ${aiName} has used its ${policy.maxCalls} requests for the time the person is away (no activity from them for ${u.minutes} min). Stop calling Haus until the person does something in Home or presses "Let it continue". Progress updates on a plan the person already signed still run.`,
        usage: { ...u },
        policy,
      };
    }
    u.calls += 1;
    u.lastUnpromptedAt = now;
    this.#s.idleUsage[aiKeyId] = u;
    this.#save();
    log('idle-call', { aiKeyId, ai: aiName, calls: u.calls, minutes: u.minutes, maxCalls: policy.maxCalls, timeoutMinutes: policy.timeoutMinutes });
    return { ok: true, counted: true, usage: { ...u }, policy };
  }
  recordUnpromptedCall(aiKeyId: string, aiName: string, now = Date.now()) {
    return this.checkIdleCall(aiKeyId, aiName, { forcedUnprompted: true, now });
  }
  /** Everything in the room, for the person's own copy (never includes patina-secret). */
  export(): { person: string; control: number; firstRun: FirstRunState; permissionsLog: PermissionEvent[]; masks: Record<string, StoredMask>; handoffs: HandoffCard[]; messages: Message[]; plans: Plan[]; tasks: Task[]; notes: Notes[]; asks: Ask[]; drafts: DraftSet[]; auto: AutoRecord[]; friction: Friction[]; models: Record<string, ModelAck> } {
    return JSON.parse(JSON.stringify({ person: this.person(), control: this.control(), firstRun: this.firstRun(), permissionsLog: this.permissionsLog(STORE.maxPermLog), masks: this.masks(), handoffs: this.handoffs(STORE.maxHandoffs), messages: this.#s.messages, plans: this.#s.plans, tasks: this.#s.tasks, notes: this.#s.notes, asks: this.#s.asks, drafts: this.#s.drafts, auto: this.#s.auto, friction: this.#s.friction, models: this.#s.models })); }
}

/** Server-only 256-bit HMAC secret for ExperienceChain authenticity (E1 sealed; never exported or sent over API). */
export function patinaSecretFor(dir = dataDir(), keyInfo?: OpenedInstallKey, onNotice?: (notice: string) => void): string {
  mkdirSync(dir, { recursive: true });
  const f = join(dir, 'patina-secret');
  const { imk } = keyInfo ?? openInstallKey(dir);
  const existing = readSealedText(f, imk, 'patina-secret', { autoMigrate: false });
  if (existing) {
    if (existing.cleanedBackup) log('seal-backup-removed', { file: existing.cleanedBackup });
    const t = existing.text.trim();
    if (/^[a-f0-9]{64}$/.test(t)) {
      if (existing.needsMigration) {
        try {
          migratePlainFile(f, t, imk, 'patina-secret');
          log('seal-plain-adopted', { file: 'patina-secret' });
          onNotice?.('patina-secret was not encrypted, so Haus encrypted it. This is normal the first time you update from v0.2, and this notice goes away the next time you start Haus. If you were not updating, someone with access to this folder put an unencrypted copy there.');
        } catch (e: any) { log('seal-migrate-failed', { file: 'patina-secret', code: String(e?.code ?? 'unknown') }); }
      }
      return t;
    }
    if (existing.sealed) {
      throw new SealedStoreError('BAD_CONTENT', 'Haus opened patina-secret, but its contents are damaged. Nothing was changed on disk. Put back a backup of your Haus folder.');
    }
  }
  const t = randomBytes(32).toString('hex');
  writeSealedText(f, t, imk, 'patina-secret');
  try { chmodSync(f, 0o600); } catch { /* Windows: profile folder is owner-only */ }
  return t;
}

/** The secret an AI connection uses to reach this computer's Home. Kept in the user's own folder. */
/** Home password auto-lock (#68): the choices in Help and data, in minutes (0 = never), and the default. */
export const AUTO_LOCK_CHOICES = [0, 5, 15, 30, 60] as const;
export const AUTO_LOCK_DEFAULT = 30;

export function aiToken(dir = dataDir()): string {
  const f = join(dir, 'ai-token');
  if (existsSync(f)) { const t = readFileSync(f, 'utf8').trim(); if (/^[a-f0-9]{64}$/.test(t)) return t; }
  const t = randomBytes(32).toString('hex');
  writeFileSync(f, t, { mode: 0o600 });
  try { chmodSync(f, 0o600); } catch { /* Windows: the profile folder is already the user's own */ }
  return t;
}
