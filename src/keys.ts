// One key per AI connection (review round 10, M1). Before this every AI app shared one secret and said its own name,
// so any AI could write as any other. Now:
//   - the person's Connect actions in Home make (or reuse) a key for that one connection, with a name Haus fixes:
//     "Claude" for Claude Desktop, "Claude Code", "Gemini", or a name the person types for another app
//   - the key goes into that AI app's settings as HAUS_AI_KEY; the Haus tool sends it; the service takes the AI's
//     name from the key alone, never from what the AI says about itself
//   - two names that read alike (letter case, compatibility forms) are one name: they get one key
//   - the person sees the connections in Home and can revoke one; its next request is refused
// The file ai-keys.json sits in the data folder (0600 off Windows), written whole to a temp file and renamed.
// A key reads `<id>.<secret>`: 16 hex characters that name it (not secret) and 64 that are.
import { readFileSync, writeFileSync, renameSync, chmodSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { dataDir, plain, fold, reservedName } from './store.js';

export const KEYS = { max: 16, maxName: 40, maxOwnName: 24, maxOwnWords: 3, formerlyDays: 30, maxWas: 20 } as const;
/** The connections Home offers by name, and what each AI is called. */
export const KINDS = { 'claude-desktop': 'Claude', 'claude-code': 'Claude Code', gemini: 'Gemini' } as const;
export type Kind = keyof typeof KINDS | 'other';
// v0.2.10: a connection's name can change. `was`: every name it had before, when it changed and who changed it,
// kept for as long as the connection is. `chose`: when the AI picked its own name (once; the person had allowed it).
// The key itself never changes with the name: the connection is the same one, under a new name.
export interface Former { name: string; at: number; by: 'ai' | 'person' }
// `cap` (owner, 2026-12-13): the freedom level the person limits this one connection to (0 to 3), whatever level
// they set for all. Optional for any AI, never set by Haus on its own, and only the person changes it.
// `model`: the model card (models.ts) the person connected it from, if they did.
export interface AiKey { id: string; name: string; kind: Kind; key: string; at: number; chose?: number; was?: Former[]; cap?: number; model?: string }
export const CAP_MAX = 3;
const validCap = (c: unknown): c is number => Number.isInteger(c) && (c as number) >= 0 && (c as number) <= CAP_MAX;
/** A name an AI gives itself: a few plain words, so a name can't carry a sentence to the AIs that read it. */
export const OWN_NAME = /^\p{L}[\p{L}\p{N}'.-]*( [\p{L}\p{N}][\p{L}\p{N}'.-]*){0,2}$/u;
/** The name a connection went by until lately (30 days): shown next to its new one. */
export const formerly = (k: { was?: Former[] }, now = Date.now()): Former | undefined => { const last = k.was?.[k.was.length - 1]; return last && now - last.at < KEYS.formerlyDays * 86_400_000 ? last : undefined; };
export type AiKeyInfo = Omit<AiKey, 'key'>;
export const KEY_ID = /^[a-f0-9]{16}$/;
export const KEY_FORMAT = /^[a-f0-9]{16}\.[a-f0-9]{64}$/;
/** What an AI on the old shared secret is told when it asks for more than reading and posting. */
export const RECONNECT = 'This connection is unverified: it uses the old shared key, so Haus can\'t tell which AI you are. You can read the room and post, not keep notes or work the board. Ask the person to reconnect you: in Haus, the "Connect your AI" tab.';

const isKind = (k: unknown): k is Kind => k === 'other' || (typeof k === 'string' && Object.hasOwn(KINDS, k));
const valid = (k: AiKey) => !!k && KEY_ID.test(String(k.id)) && KEY_FORMAT.test(String(k.key)) && k.key.startsWith(k.id + '.') && typeof k.name === 'string' && !!k.name && k.name.length <= KEYS.maxName && isKind(k.kind);

export class AiKeys {
  #file: string;
  #keys: AiKey[] = [];
  #legacy = true;               // may the old shared secret (ai-token) still read and post, as "<name> (unverified)"?
  #stamp = '';
  constructor(dir = dataDir()) { this.#file = join(dir, 'ai-keys.json'); this.#load(); }

  #stat(): string { try { const s = statSync(this.#file); return `${s.mtimeMs}:${s.size}`; } catch { return ''; } }
  #load() {
    this.#keys = []; this.#legacy = true; this.#stamp = this.#stat();
    if (!this.#stamp) return;
    try {
      const j = JSON.parse(readFileSync(this.#file, 'utf8'));
      if (!j || j.v !== 1 || !Array.isArray(j.keys)) throw new Error('not a key file');
      const seen = new Set<string>();
      for (const k of j.keys as AiKey[]) {
        if (!valid(k) || seen.has(k.id) || seen.has(fold(k.name)) || this.#keys.length >= KEYS.max) continue;
        seen.add(k.id); seen.add(fold(k.name));
        const was = Array.isArray(k.was) ? k.was.filter(w => w && typeof w.name === 'string' && !!w.name && w.name.length <= KEYS.maxName && Number.isFinite(w.at) && (w.by === 'ai' || w.by === 'person')).slice(-KEYS.maxWas).map(w => ({ name: w.name, at: w.at, by: w.by })) : [];
        this.#keys.push({ id: k.id, name: k.name, kind: k.kind, key: k.key, at: Number(k.at) || 0, ...(Number.isFinite(k.chose) ? { chose: k.chose } : {}), ...(was.length ? { was } : {}),
          ...(validCap(k.cap) ? { cap: k.cap } : {}), ...(typeof k.model === 'string' && /^[a-z0-9-]{1,40}$/.test(k.model) ? { model: k.model } : {}) });
      }
      this.#legacy = j.legacy !== false;
    } catch {
      // A file Haus can't read is set aside, never overwritten. No key is known then: every AI is asked to reconnect.
      try { renameSync(this.#file, `${this.#file}.unreadable-${Date.now()}`); } catch { /* ignore */ }
      this.#stamp = '';
    }
  }
  /** Another Haus program on the same folder (the tool, when it opened Home itself) may have written the file. */
  #fresh() { if (this.#stat() !== this.#stamp) this.#load(); }
  #save() {
    const tmp = this.#file + '.tmp';
    writeFileSync(tmp, JSON.stringify({ v: 1, legacy: this.#legacy, keys: this.#keys }, null, 1), { mode: 0o600 });
    try { chmodSync(tmp, 0o600); } catch { /* Windows: the profile folder is already the user's own */ }
    renameSync(tmp, this.#file);
    this.#stamp = this.#stat();
  }

  /** The connections, without their secrets. */
  list(): AiKeyInfo[] { this.#fresh(); return this.#keys.map(({ id, name, kind, at, chose, was, cap, model }) => ({ id, name, kind, at, ...(chose ? { chose } : {}), ...(was?.length ? { was: was.map(w => ({ ...w })) } : {}), ...(cap !== undefined ? { cap } : {}), ...(model ? { model } : {}) })); }
  /** The level the person limits the connection of this name to, if they set one. */
  capOf(name: string): number | undefined { return this.#keys.find(k => k.name === name)?.cap; }
  names(): string[] { return this.#keys.map(k => k.name); }
  byId(id: string): AiKey | undefined { let k = this.#keys.find(x => x.id === id); if (!k) { this.#fresh(); k = this.#keys.find(x => x.id === id); } return k; }
  /** The connection whose name reads like this one. */
  byName(name: string): AiKey | undefined { const f = fold(plain(name, KEYS.maxName * 4)); return f ? this.#keys.find(x => fold(x.name) === f) : undefined; }
  /** Whose key is this? Compared in constant time against the one key its id names. */
  find(bearer: string): AiKey | undefined {
    if (!KEY_FORMAT.test(bearer)) return undefined;
    const k = this.byId(bearer.slice(0, 16));
    if (!k) return undefined;
    const a = Buffer.from(bearer), b = Buffer.from(k.key);
    return a.length === b.length && timingSafeEqual(a, b) ? k : undefined;
  }
  /** The key of a connection: the one it already has, or a new one. A name that reads like a connected AI's name
   *  gets that AI's key back (it can't be made twice). Refused: a name that reads as the person or Haus, or one that
   *  claims to be unverified; a 17th connection. */
  mint(kind: unknown, name?: unknown): { key: AiKey; made: boolean } | string {
    if (!isKind(kind)) return 'no such kind of connection';
    this.#fresh();
    const wanted = kind === 'other' ? plain(name, KEYS.maxName * 4).replace(/\s+/g, ' ').trim() : KINDS[kind];
    if (!wanted) return 'give this AI a name';
    if (wanted.length > KEYS.maxName) return `a name is ${KEYS.maxName} characters at most`;
    if (reservedName(fold(wanted)) || /\((unverified|ai)\)/i.test(fold(wanted))) return 'that name reads as you, as Haus or as a label Haus adds itself; pick another';
    const had = (kind !== 'other' && this.#keys.find(k => k.kind === kind)) || this.byName(wanted);
    if (had) return { key: { ...had }, made: false };
    const once = this.#keys.find(k => k.was?.some(w => fold(w.name) === fold(wanted)));
    if (once) return `${once.name} went by that name before; pick another for this AI`;
    if (this.#keys.length >= KEYS.max) return `Haus keeps ${KEYS.max} AI connections at most. Revoke one you no longer use first.`;
    const id = randomBytes(8).toString('hex');
    const key: AiKey = { id, name: wanted, kind, key: `${id}.${randomBytes(32).toString('hex')}`, at: Date.now() };
    this.#keys.push(key); this.#save();
    return { key: { ...key }, made: true };
  }
  // One gate for every new name. Refused: empty or too long; a name that reads as the person, as Haus or as a label
  // Haus adds; the name another connection has now or ever had (letter case and compatibility forms folded away);
  // a name Haus gives another kind of AI app (a connection that is not Gemini can't be called Gemini).
  #rename(id: string, wanted: unknown, by: 'ai' | 'person', taken: (folded: string) => boolean): { key: AiKey; old: string } | string {
    this.#fresh();
    const k = this.#keys.find(x => x.id === id);
    if (!k) return 'no such connection';
    if (typeof wanted !== 'string') return 'send name';
    const n = plain(wanted, KEYS.maxName * 4).replace(/\s+/g, ' ').trim(), f = fold(n);
    if (!n) return 'a name can\'t be empty';
    if (n.length > KEYS.maxName) return `a name is ${KEYS.maxName} characters at most`;
    if (by === 'ai') {
      if (k.chose) return `you chose your name already (${k.name}); only the person can rename you now`;
      if (k.was?.some(w => w.by === 'person')) return `the person gave you your name (${k.name}); only they can change it`;
      if (n.length > KEYS.maxOwnName || !OWN_NAME.test(n)) return `a name you give yourself is one to ${KEYS.maxOwnWords} plain words, ${KEYS.maxOwnName} characters at most: letters and digits, starting with a letter`;
    }
    if (reservedName(f) || /^(ai|assistant|user|human|everyone|nobody|anyone|all)$/.test(f) || /\((unverified|ai)\)/i.test(f) || taken(f)) return 'that name reads as the person, as Haus or as a label Haus adds itself; pick another';
    if (Object.entries(KINDS).some(([kind, name]) => fold(name) === f && kind !== k.kind)) return 'that is the name Haus gives another kind of AI app; pick another';
    const other = this.#keys.find(x => x !== k && (fold(x.name) === f || x.was?.some(w => fold(w.name) === f)));
    if (other) return `${fold(other.name) === f ? 'another connected AI has' : `${other.name} went by`} a name that reads like that; pick another`;
    const old = k.name;
    if (by === 'ai') k.chose = Date.now();
    if (n !== old) { k.was = [...(k.was ?? []), { name: old, at: Date.now(), by }].slice(-KEYS.maxWas); k.name = n; }
    this.#save();
    return { key: { ...k }, old };
  }
  /** The AI names itself: once, when the person allows it (the service checks that), a few plain words. Keeping
   *  the name it has counts as its choice too. */
  chooseName(id: string, wanted: unknown, taken: (folded: string) => boolean = () => false) { return this.#rename(id, wanted, 'ai', taken); }
  /** The person renames a connection (the browser route only). */
  renameByPerson(id: string, wanted: unknown, taken: (folded: string) => boolean = () => false) { return this.#rename(id, wanted, 'person', taken); }
  /** The person limits one connection's freedom level (0 to 3), or lifts the limit (null). The browser route only.
   *  `model`: the card it was connected from, remembered with it. */
  setCap(id: string, cap: unknown, model?: string): AiKey | string {
    this.#fresh();
    const k = this.#keys.find(x => x.id === id);
    if (!k) return 'no such connection';
    if (cap !== null && !validCap(cap)) return `limit is a level from 0 to ${CAP_MAX}, or null for no limit of its own`;
    if (cap === null) delete k.cap; else k.cap = cap;
    if (model && /^[a-z0-9-]{1,40}$/.test(model)) k.model = model;
    this.#save();
    return { ...k };
  }
  revoke(id: string): AiKeyInfo | undefined {
    this.#fresh();
    const k = this.#keys.find(x => x.id === id);
    if (!k) return undefined;
    this.#keys = this.#keys.filter(x => x !== k); this.#save();
    return { id: k.id, name: k.name, kind: k.kind, at: k.at };
  }
  legacyAllowed(): boolean { return this.#legacy; }
  setLegacy(on: boolean) { this.#fresh(); if (this.#legacy === on) return; this.#legacy = on; this.#save(); }
}
