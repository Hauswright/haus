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
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createPrivateKey, createPublicKey, createHash, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { AuditLog, verifyChain, checkpoint, checkCheckpoint, type Checkpoint, type Entry, type How } from './audit.js';
import { appendSealedLine, readSealedLines, readSealedText, writeSealedText } from './seal.js';

export const WORK_RECORD_FILE = 'work-record.log';
/** The last signed checkpoint: which entry the record had reached, its hash, and the Home key's signature over both. */
export const WORK_RECORD_HEAD_FILE = 'work-record.head';
/** This Home's own signing key (Ed25519), sealed with the install key. Made once; its public half is in every export. */
export const HOME_KEY_FILE = 'home-key';
export const RECORD = { maxDetailText: 200, view: 200 } as const;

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
export function loadHomeKey(file: string, imk: Buffer): HomeKey {
  let r: ReturnType<typeof readSealedText>;
  r = readSealedText(file, imk, 'home-key', { autoMigrate: false });
  if (r && !r.sealed) throw new Error('home-key is not sealed: Haus never writes it in plain text, so it was put there from outside');
  let priv: KeyObject;
  if (r) priv = createPrivateKey({ key: Buffer.from(r.text.trim(), 'base64'), format: 'der', type: 'pkcs8' });
  else {
    priv = generateKeyPairSync('ed25519').privateKey;
    writeSealedText(file, priv.export({ type: 'pkcs8', format: 'der' }).toString('base64'), imk, 'home-key');
  }
  if (priv.asymmetricKeyType !== 'ed25519') throw new Error('home-key is not an Ed25519 key');
  const pub = createPublicKey(priv);
  const pubB64 = pub.export({ type: 'spki', format: 'der' }).toString('base64');
  return { priv, pub, pubB64, id: homeKeyId(pubB64) };
}

const KEY_PROBLEM = 'this Home\'s signing key (home-key) could not be opened, so the checkpoint can\'t be checked';
export class WorkRecord {
  #file: string; #imk: () => Buffer; #log: AuditLog; #unreadable: number; #parseErrors: number;
  #home: HomeKey | null = null; #headFile: string; #homeFile: string; #cp: Checkpoint | null = null; #cpProblem = '';
  /** `imk`: the install key as it is now (the Room may swap in a fresh copy of the same key). */
  constructor(file: string, imk: () => Buffer) {
    this.#file = file; this.#imk = imk;
    const { lines, unreadable } = readSealedLines(file, imk(), 'work-record');
    const entries: Entry[] = []; let bad = 0;
    for (const l of lines) { try { entries.push(JSON.parse(l) as Entry); } catch { bad++; } }
    this.#unreadable = unreadable; this.#parseErrors = bad;
    this.#log = AuditLog.resume(entries);
    this.#headFile = file.replace(/\.log$/, '') + '.head';
    this.#homeFile = join(dirname(file), HOME_KEY_FILE);
    this.#readHead();
    // A record that no longer matches its checkpoint when Haus starts keeps saying so: no new checkpoint is signed over it.
    try { if (this.#cp && !checkCheckpoint(this.#log.entries(), this.#cp, this.homeKey().pub)) this.#cpProblem = 'mismatch'; }
    catch { this.#cpProblem = KEY_PROBLEM; }
  }
  #readHead() {
    try {
      const r = readSealedText(this.#headFile, this.#imk(), 'work-record', { autoMigrate: false });
      if (!r) { this.#cp = null; this.#cpProblem = this.#log.entries().length ? 'there is no signed checkpoint for this record' : ''; return; }
      if (!r.sealed) { this.#cp = null; this.#cpProblem = 'the checkpoint file is not sealed: Haus never writes it in plain text'; return; }
      const j = JSON.parse(r.text) as Checkpoint;
      if (!Number.isSafeInteger(j.seq) || typeof j.hash !== 'string' || typeof j.sig !== 'string') throw new Error('bad checkpoint');
      this.#cp = { seq: j.seq, hash: j.hash, sig: j.sig }; this.#cpProblem = '';
    } catch { this.#cp = null; this.#cpProblem = 'the checkpoint file could not be read'; }
  }
  /** The Home key, made the first time it is needed. */
  homeKey(): HomeKey { return this.#home ??= loadHomeKey(this.#homeFile, this.#imk()); }
  /** Adds one entry and writes it before returning. Throws when it can't be written: the caller says so, never quietly. */
  append(actor: string, action: string, detail: Record<string, unknown>, how: How, about?: string, at = Date.now()): Entry {
    const e = this.#log.append(actor, action, clip(detail), at, about, how);
    try { appendSealedLine(this.#file, JSON.stringify(e), this.#imk(), 'work-record'); }
    catch (err) { this.#log = AuditLog.resume(this.#log.entries().slice(0, -1)); throw err; }
    // Then the checkpoint moves up to it, signed by the Home key. A cut-off end of the file then shows: the checkpoint
    // names an entry the file no longer has. Only a problem found before this append is kept (a new checkpoint over a
    // broken record would hide that the record was broken), so a failing check stays failing.
    if (!this.#cpProblem) {
      try {
        const cp = checkpoint(this.#log.head(), this.homeKey().priv);
        writeSealedText(this.#headFile, JSON.stringify(cp), this.#imk(), 'work-record');
        this.#cp = cp; this.#cpProblem = '';
      } catch { this.#cpProblem = 'the newest checkpoint could not be written'; }
    }
    return e;
  }
  entries(): readonly Entry[] { return this.#log.entries(); }
  head(): { seq: number; hash: string } { return this.#log.head(); }
  exists(): boolean { return existsSync(this.#file); }
  check(): RecordCheck {
    const entries = this.#log.entries();
    const chain = verifyChain(entries);
    const damaged = this.#unreadable + this.#parseErrors;
    let cpOk = false, cpWhy = this.#cpProblem === 'mismatch' ? '' : this.#cpProblem;
    if (this.#cp && this.#cpProblem !== KEY_PROBLEM) {
      try { cpOk = checkCheckpoint(entries, this.#cp, this.homeKey().pub); } catch { cpOk = false; }
      if (!cpOk) cpWhy = this.#cp.seq > (entries.at(-1)?.seq ?? -1)
        ? `the record ends at entry ${entries.at(-1)?.seq ?? -1} but its last signed checkpoint is at entry ${this.#cp.seq}: entries are missing from the end`
        : `the record does not match its last signed checkpoint (entry ${this.#cp.seq})`;
    }
    const ok = chain.ok && damaged === 0 && !cpWhy && (cpOk || entries.length === 0);
    const line = ok ? `${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}; every entry links to the one before it, and the last one matches the checkpoint signed with this Home's key.`
      : [damaged ? `${damaged} line(s) could not be opened` : '', !chain.ok ? `the chain breaks at entry ${chain.brokenAt}` : '', cpWhy].filter(Boolean).join('; ')
        + '. Something changed these files outside Haus, or they were damaged.';
    return { ok, entries: entries.length, unreadable: damaged, ...(chain.ok ? {} : { brokenAt: chain.brokenAt }), checkpoint: this.#cp ? { seq: this.#cp.seq, ok: cpOk } : null, line };
  }
  /** The last signed checkpoint (for the export), or null. */
  lastCheckpoint(): Checkpoint | null { return this.#cp ? { ...this.#cp } : null; }
}

// Details are kept small: ids, names, states, and at most a title. Never a message, a note or a step's text.
function clip(d: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(d)) {
    if (v === undefined) continue;
    out[k] = typeof v === 'string' ? v.slice(0, RECORD.maxDetailText) : v;
  }
  return out;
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
  if (!chain.ok) problems.push(`the chain breaks at entry ${chain.brokenAt}`);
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
