// The work record (v0.4.0, workshop #79 and #50: "provable record first"). One file, work-record.log, in the data
// folder: append-only, one sealed line per entry, never rewritten or trimmed by Haus. Each entry is an audit.ts entry:
// it carries the hash of the entry before it, so a line that is removed, reordered or changed shows when checked.
//   who acted   'you' (the person, in Home), 'haus' (something Haus did by itself), or 'ai:<connection id>' with the
//               connection's name at the time in the details ('ai-unverified:<name>' for the old shared key)
//   how         'witnessed': Haus saw it itself (a request at its own door, the person's tap, its own act)
//               'reported': an AI's own account of work Haus did not see (a plan step marked done, a handoff)
// What it is not, said plainly: a lock. It records what reached Haus; work an AI does outside Haus is in it only as far
// as the AI reports it, and is marked so. Someone holding this install's key could write a whole new file; the signed
// checkpoints (identity, see checkpoint()) are what catch that, and only against a checkpoint kept somewhere else.
import { existsSync, renameSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { createPrivateKey, createPublicKey, createHash, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { AuditLog, verifyChain, checkpoint, checkCheckpoint, HOWS, type Checkpoint, type Entry, type How } from './audit.js';
import { appendSealedLine, readSealedLines, readSealedText, writeSealedText } from './seal.js';

export const WORK_RECORD_FILE = 'work-record.log';
/** The last signed checkpoint: which entry the record had reached, its hash, and the Home key's signature over both. */
export const WORK_RECORD_HEAD_FILE = 'work-record.head';
/** This Home's own signing key (Ed25519), sealed with the install key. Made once; its public half is in every export. */
export const HOME_KEY_FILE = 'home-key';
export const RECORD = { maxDetailText: 200, maxDetailJson: 2000, view: 40 } as const;

export interface RecordCheck {
  /** every line opened, numbers run 0, 1, 2 ... and each links to the one before */
  ok: boolean;
  entries: number;
  /** lines that could not be opened (damaged, or sealed with another install's key) */
  unreadable: number;
  /** the first entry where the chain breaks, when it does */
  brokenAt?: number;
  /** the last signed checkpoint, and whether the record still matches it */
  checkpoint: { seq: number; ok: boolean } | null;
  /** plain words for the person */
  line: string;
}

/** The Home key: made on first use, kept sealed. Never leaves the data folder; only its public half is shown. */
export interface HomeKey { priv: KeyObject; pub: KeyObject; pubB64: string; id: string }
export function homeKeyId(pubB64: string): string { return createHash('sha256').update(Buffer.from(pubB64, 'base64')).digest('hex').slice(0, 32); }
/** `create`: make a key when there is none. Haus passes false once a record has been signed, so a deleted key is
 *  reported as missing instead of being quietly replaced. */
export function loadHomeKey(file: string, imk: Buffer, create = true): HomeKey {
  const r = readSealedText(file, imk, 'home-key', { autoMigrate: false });
  if (r && !r.sealed) throw new Error('home-key is not encrypted. Haus always encrypts it, so something else put it there');
  let priv: KeyObject;
  if (r) priv = createPrivateKey({ key: Buffer.from(r.text.trim(), 'base64'), format: 'der', type: 'pkcs8' });
  else if (!create) throw new Error('home-key is missing');
  else {
    priv = generateKeyPairSync('ed25519').privateKey;
    writeSealedText(file, priv.export({ type: 'pkcs8', format: 'der' }).toString('base64'), imk, 'home-key');
  }
  if (priv.asymmetricKeyType !== 'ed25519') throw new Error('home-key is not an Ed25519 key');
  const pub = createPublicKey(priv);
  const pubB64 = pub.export({ type: 'spki', format: 'der' }).toString('base64');
  return { priv, pub, pubB64, id: homeKeyId(pubB64) };
}

/** Where the record had got to, as the room file (room.json, sealed, saved separately) last heard it. A second copy in
 *  another file: wiping or rolling back the record and its checkpoint together then still shows, unless the room file
 *  is rolled back too. After a crash it may lag behind by the entries of the last two seconds (it is saved with the room); it is never ahead. */
export interface Anchor { seq: number; hash: string }
export interface WorkRecordOptions { anchor?: () => Anchor | null; onAppend?: (head: Anchor) => void }

interface DiskState { entries: Entry[]; damaged: number; cp: Checkpoint | null; headProblem: string }
// Size, both times and the file's identity: a write by anything changes ctime, which no program can set back by itself.
const sig = (f: string) => { try { const s = statSync(f, { bigint: true }); return `${s.size}:${s.mtimeNs}:${s.ctimeNs}:${s.ino}`; } catch { return 'none'; } };

export class WorkRecord {
  #file: string; #headFile: string; #homeFile: string; #imk: () => Buffer; #opt: WorkRecordOptions;
  #log: AuditLog; #home: HomeKey | null = null; #cp: Checkpoint | null = null;
  /** why no further checkpoint is signed: set the moment any check fails, and kept until the person starts a new record */
  #frozen = '';
  /** the files as Haus itself last left them; anything else means something outside Haus wrote to them */
  #mine = { log: '', head: '' };
  #cached: RecordCheck | null = null;
  #mayMakeKey: boolean;
  /** Haus itself failed to write the newest checkpoint (a full disk, a file held by antivirus): it tries again with the
   *  next entry. Not a sign of tampering, so it doesn't stop signing; the check says so meanwhile. */
  #headBehind = false;
  /** `imk`: the install key as it is now (the Room may swap in a fresh copy of the same key). */
  constructor(file: string, imk: () => Buffer, opt: WorkRecordOptions = {}) {
    this.#file = file; this.#imk = imk; this.#opt = opt;
    this.#headFile = file.replace(/\.log$/, '') + '.head';
    this.#homeFile = join(dirname(file), HOME_KEY_FILE);
    // A Home key is made only for a Home that never had a record: once one exists, a missing key is reported, never replaced.
    this.#mayMakeKey = !existsSync(this.#headFile) && !existsSync(this.#file) && !opt.anchor?.();
    const d = this.#read();
    this.#log = AuditLog.resume(d.entries);
    this.#cp = d.cp;
    this.#disk = d;
    const c = this.#evaluate(d);
    if (c.freeze) this.#frozen = c.line;
    this.#mine = { log: sig(this.#file), head: sig(this.#headFile) };
    this.#cached = strip(c);
  }
  /** The files as they are now (for the list in Home when they changed outside Haus). */
  diskTail(n: number): readonly Entry[] { const e = this.#read().entries; return e.slice(Math.max(0, e.length - n)); }
  #read(): DiskState {
    let lines: string[], unreadable: number;
    try { ({ lines, unreadable } = readSealedLines(this.#file, this.#imk(), 'work-record')); }
    catch (e) { return { entries: [], damaged: 0, cp: null, headProblem: `the work record file could not be read (${String((e as Error)?.message ?? e).slice(0, 80)})` }; }
    const entries: Entry[] = []; let bad = 0;
    for (const l of lines) { try { entries.push(JSON.parse(l) as Entry); } catch { bad++; } }
    let cp: Checkpoint | null = null, headProblem = '';
    try {
      const r = readSealedText(this.#headFile, this.#imk(), 'work-record-head', { autoMigrate: false });
      if (r && !r.sealed) headProblem = 'the signed checkpoint file is not encrypted. Haus always encrypts it, so something else put it there';
      else if (r) {
        const j = JSON.parse(r.text) as Checkpoint;
        if (!Number.isSafeInteger(j.seq) || typeof j.hash !== 'string' || typeof j.sig !== 'string') throw new Error('bad checkpoint');
        cp = { seq: j.seq, hash: j.hash, sig: j.sig };
      }
    } catch { headProblem = 'the checkpoint file could not be read'; }
    return { entries, damaged: unreadable + bad, cp, headProblem };
  }
  /** The Home key. Made the first time it is needed, and never again once a record or its checkpoint exists. */
  /** `make`: only signing makes a key (and only for a Home that never had a record); looking at the record never does,
   *  so a key file on disk means this Home has signed a record before. */
  homeKey(make = false): HomeKey {
    return this.#home ??= loadHomeKey(this.#homeFile, this.#imk(), make && this.#mayMakeKey);
  }
  #evaluate(d: DiskState): RecordCheck & { freeze: boolean } {
    const entries = d.entries, last = entries.at(-1)?.seq ?? -1;
    const problems: string[] = []; let soft = 0;
    if (d.damaged) problems.push(`${d.damaged} line(s) could not be opened (changed, damaged, or cut short when Haus or the PC stopped in the middle of writing)`);
    const chain = verifyChain(entries);
    if (!chain.ok) problems.push(`entry ${chain.brokenAt} does not link to the one before it`);
    let cpOk = false;
    if (d.headProblem) problems.push(d.headProblem);
    else if (!d.cp) {
      if (entries.length || d.damaged) problems.push('there is no signed checkpoint for this record');
      else if (existsSync(this.#homeFile)) problems.push('this Home\'s signing key has signed a record before, but the record and its checkpoint are gone');
    }
    else {
      let pub: KeyObject | null = null;
      try { pub = this.homeKey().pub; } catch (e) { problems.push(`this Home's signing key (home-key) could not be opened (${String((e as Error).message).slice(0, 80)}), so the checkpoint can't be checked`); }
      if (pub) {
        if (d.cp.seq > last) problems.push(`the record ends at entry ${last} but its last signed checkpoint is at entry ${d.cp.seq}: entries are missing from the end`);
        else if (!checkCheckpoint(entries, d.cp, pub)) problems.push(`the record does not match its last signed checkpoint (entry ${d.cp.seq})`);
        else if (d.cp.seq < last && this.#headBehind) { problems.push(`Haus could not write the newest checkpoint (entries ${d.cp.seq + 1} to ${last} are after it); it tries again with the next entry`); soft++; }
        else if (d.cp.seq < last) problems.push(`entries ${d.cp.seq + 1} to ${last} come after the last signed checkpoint (entry ${d.cp.seq}): an older checkpoint was put back, or Haus stopped before it could write the newest one`);
        else cpOk = true;
      }
    }
    const a = this.#opt.anchor?.() ?? null;
    if (a && a.seq >= 0) {
      if (a.seq > last) problems.push(`the room file says the record had reached entry ${a.seq}, but it ends at entry ${last}: entries are missing, or the whole record was replaced`);
      else if (entries[a.seq]?.hash !== a.hash) problems.push(`entry ${a.seq} is not the one the room file remembers`);
    }
    const ok = problems.length === 0;
    const line = ok ? (entries.length ? `${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}; every entry links to the one before it, and the last one matches the checkpoint signed with this Home's key.` : 'No entries yet.')
      : problems.join('; ') + '. Something changed these files outside Haus, or they were damaged.';
    return { ok, entries: entries.length, unreadable: d.damaged, ...(chain.ok ? {} : { brokenAt: chain.brokenAt }), checkpoint: d.cp ? { seq: d.cp.seq, ok: cpOk } : null, line, freeze: problems.length > soft };
  }
  /** True when the files are as Haus last left them. */
  #untouched(): boolean { return sig(this.#file) === this.#mine.log && sig(this.#headFile) === this.#mine.head; }
  /** Adds one entry and writes it before returning. Throws when it can't be written: the caller says so, never quietly. */
  append(actor: string, action: string, detail: Record<string, unknown>, how: How, about?: string, at = Date.now()): Entry {
    if (!HOWS.includes(how)) throw new Error('how is witnessed or reported');
    // Something wrote to the files since Haus did: check them now, before signing anything over them.
    if (!this.#frozen && !this.#untouched()) this.check();   // check() stops signing when it finds a problem with the content
    const e = this.#log.append(actor, action, clip(detail), at, about, how);
    try { appendSealedLine(this.#file, JSON.stringify(e), this.#imk(), 'work-record'); }
    // A failed write may have left part of a line: the next check reads the file again.
    catch (err) { this.#log = AuditLog.resume(this.#log.entries().slice(0, -1)); this.#cached = null; this.#mine.log = ''; throw err; }
    // Then the checkpoint moves up to it, signed by the Home key. Never over a record that has failed a check: a new
    // checkpoint would hide that it was broken. Such a record stays failing until the person starts a new one.
    if (!this.#frozen) {
      try {
        const cp = checkpoint(this.#log.head(), this.homeKey(true).priv);
        writeSealedText(this.#headFile, JSON.stringify(cp), this.#imk(), 'work-record-head');
        this.#cp = cp; this.#headBehind = false;
      } catch { this.#headBehind = true; }
    }
    this.#mine = { log: sig(this.#file), head: sig(this.#headFile) };
    this.#cached = null;
    this.#opt.onAppend?.(this.#log.head());
    return e;
  }
  entries(): readonly Entry[] { return this.#log.entries(); }
  /** The newest `n` entries, oldest first (copies of those only). */
  tail(n: number): readonly Entry[] { return this.#log.tail(n); }
  head(): { seq: number; hash: string } { return this.#log.head(); }
  /** The check, made from the files themselves when anything but Haus wrote to them since; else from what Haus holds. */
  check(): RecordCheck {
    if (this.#cached && this.#untouched()) return this.#cached;
    const d = this.#untouched() ? { entries: this.#log.entries() as Entry[], damaged: this.#disk?.damaged ?? 0, cp: this.#cp, headProblem: this.#disk?.headProblem ?? '' } : this.#reread();
    const c = this.#evaluate(d);
    if (c.freeze && !this.#frozen) this.#frozen = c.line;
    this.#cached = strip(c);
    return this.#cached;
  }
  #disk: DiskState | null = null;
  #reread(): DiskState {
    const d = this.#read();
    this.#disk = d;
    this.#mine = { log: sig(this.#file), head: sig(this.#headFile) };
    return d;
  }
  /** Every entry as the files hold them now, with the check and the checkpoint (for the export). */
  exportView(): { entries: readonly Entry[]; check: RecordCheck; checkpoint: Checkpoint | null } {
    const d = this.#read();
    return { entries: d.entries, check: strip(this.#evaluate(d)), checkpoint: d.cp };
  }
  /** Why no new checkpoint is being signed, or ''. */
  frozen(): string { return this.#frozen; }
  /** The person starts a new record (a failed one stays failed otherwise). The old files are moved aside in the same
   *  folder, never deleted; the new record's first entry names them and where the old one had got to. */
  restart(now = Date.now()): { moved: string[]; old: { entries: number; seq: number; hash: string; ok: boolean; line: string }; newKey: string | null } {
    const d = this.#read(); const c = this.#evaluate(d);
    const tag = `.set-aside-${now}`, moved: [string, string][] = [];
    // A Home key that can't be opened is set aside too, and a new one is made: otherwise the new record could never be signed.
    let keyOk = true; try { this.homeKey(); } catch { keyOk = false; }
    const files = [this.#headFile, this.#file, ...(keyOk ? [] : [this.#homeFile])];
    try { for (const f of files) if (existsSync(f)) { renameSync(f, f + tag); moved.push([f, f + tag]); } }
    catch (e) { for (const [from, to] of moved.reverse()) { try { renameSync(to, from); } catch { /* left as is; the check says so */ } } throw e; }
    const last = d.entries.at(-1);
    const old = { entries: d.entries.length, seq: last?.seq ?? -1, hash: last?.hash ?? '', ok: c.ok, line: c.line };
    this.#log = AuditLog.resume([]); this.#cp = null; this.#frozen = ''; this.#cached = null; this.#disk = null; this.#headBehind = false;
    if (!keyOk) { this.#home = null; this.#mayMakeKey = true; }
    this.#mine = { log: sig(this.#file), head: sig(this.#headFile) };
    let newKey: string | null = null;
    if (!keyOk) { try { newKey = this.homeKey(true).id; } catch { newKey = null; } }
    return { moved: moved.map(([, to]) => basename(to)), old, newKey };
  }
  /** The last signed checkpoint, or null. */
  lastCheckpoint(): Checkpoint | null { return this.#cp ? { ...this.#cp } : null; }
}

const strip = (c: RecordCheck & { freeze?: boolean }): RecordCheck => { const { freeze: _f, ...rest } = c; return rest; };

// Details are kept small: ids, names, states, and at most a title or a handoff's one-line description. Never a message,
// a note or a step's text. One entry's details are at most RECORD.maxDetailJson characters of JSON, nested values too.
function clip(d: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(d)) {
    if (v === undefined) continue;
    out[k] = typeof v === 'string' ? v.slice(0, RECORD.maxDetailText) : v;
  }
  return JSON.stringify(out).length > RECORD.maxDetailJson ? { cut: 'details too long; left out' } : out;
}

/** Checks an exported work record on its own, with nothing but the file: every entry links to the one before, and the
 *  checkpoint's signature is good under the Home key the file names and matches the entry it points at. What this
 *  cannot show: that the file is the whole record of that Home. Compare `homeKeyId` and the checkpoint with an export
 *  you kept earlier, or with what the person who sent it reads to you from their Home. */
export function verifyExport(x: unknown): { ok: boolean; entries: number; homeKeyId: string; checkpointSeq: number; problems: string[] } {
  const problems: string[] = [];
  const j = (x && typeof x === 'object' ? x : {}) as { kind?: unknown; entries?: unknown; homeKey?: unknown; checkpoint?: unknown };
  if (j.kind !== 'haus-work-record') problems.push('not a Haus work record export');
  const entries = Array.isArray(j.entries) ? j.entries as Entry[] : [];
  const chain = verifyChain(entries);
  if (!chain.ok) problems.push(`entry ${chain.brokenAt} does not link to the one before it`);
  let pub: KeyObject | null = null, id = '';
  try {
    if (typeof j.homeKey !== 'string') throw new Error();
    pub = createPublicKey({ key: Buffer.from(j.homeKey, 'base64'), format: 'der', type: 'spki' });
    if (pub.asymmetricKeyType !== 'ed25519') throw new Error();
    id = homeKeyId(j.homeKey);
  } catch { problems.push('no readable Home key in the file'); }
  const cp = j.checkpoint as Checkpoint | undefined;
  let cpSeq = -1;
  if (!cp || !Number.isSafeInteger(cp.seq) || typeof cp.hash !== 'string' || typeof cp.sig !== 'string') problems.push('no signed checkpoint in the file');
  else {
    cpSeq = cp.seq;
    if (pub && !checkCheckpoint(entries, cp, pub)) problems.push('the checkpoint does not match the entries, or its signature is not from this Home key');
    if (cp.seq !== (entries.at(-1)?.seq ?? -1)) problems.push(`the checkpoint is at entry ${cp.seq} but the file ends at entry ${entries.at(-1)?.seq ?? -1}`);
  }
  return { ok: problems.length === 0, entries: entries.length, homeKeyId: id, checkpointSeq: cpSeq, problems };
}
