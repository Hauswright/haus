// One key per AI connection (review round 10, M1). Before this every AI app shared one secret and said its own name,
// so any AI could write as any other. Now:
//   - the person's Connect actions in Home make (or reuse) a key for that one connection, with a name Haus fixes:
//     "Claude" for Claude Desktop, "Claude Code", "Gemini", or a name the person types for another app
//   - the key goes into that AI app's settings as HAUS_AI_KEY; the Haus tool sends it; the service takes the AI's
//     name from the key alone, never from what the AI says about itself
//   - two names that read alike (letter case, compatibility forms) are one name: they get one key
//   - the person sees the connections in Home and can revoke one; its next request is refused
// Review round 11 (H1): a name is one connection's for good. When the person revokes a connection, its name and
// every name it ever had go into `retired` in the same file and are never given out again: not by a Connect action,
// not by a rename, not when an AI names itself. Before, the next AI to take the name "Helper" was handed the old
// Helper's messages, plans and tasks, which the room keeps by name. A Connect action for the same AI app after a
// revoke makes a new connection under the next free name ("Claude 2"): a new key is a new member of the room.
// The file ai-keys.json sits in the data folder (0600 off Windows), written whole to a temp file and renamed.
// A key reads `<id>.<secret>`: 16 hex characters that name it (not secret) and 64 that are.
import { renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { dataDir, plain, fold, reservedName, TALK_ONLY } from './store.js';

/** The Claude API lane's name in the room (claude-api.ts CLAUDE_API_NAME). No connection may read like it: lines sent
 *  to that lane alone would reach it (outside review, 2026-12-17, Low). */
const API_LANE_NAME = 'Claude (API)';
export const KEYS = { max: 16, maxName: 40, maxOwnName: 24, maxOwnWords: 3, formerlyDays: 30, maxWas: 20, retryMs: 30_000 } as const;
/** The connections Home offers by name, and what each AI is called. */
export const KINDS = { 'claude-desktop': 'Claude', 'claude-code': 'Claude Code', gemini: 'Gemini' } as const;
export type Kind = keyof typeof KINDS | 'other';
// v0.2.10: a connection's name can change. `was`: every name it had before, when it changed and who changed it,
// kept for as long as the connection is. `chose`: when the AI picked its own name (once; the person had allowed it).
// The key itself never changes with the name: the connection is the same one, under a new name.
export interface Former { name: string; at: number; by: 'ai' | 'person' }
// `cap` (owner, 2026-12-13): the freedom level the person limits this one connection to (0 to 3), whatever level
// they set for all. Only the person changes it. v0.5.0: Haus sets it once, to TALK_ONLY (-1, read and talk only),
// when it makes a new connection; nothing in Haus but the person's own action raises it from there. A stored limit
// that can't be read as one (not a whole number from -1 to 3) loads as TALK_ONLY, never as "no limit".
// `model`: the model card (models.ts) the person connected it from, if they did.
export interface AiKey { id: string; name: string; kind: Kind; key: string; at: number; chose?: number; was?: Former[]; cap?: number; model?: string }
/** A connection the person revoked: its id, the names it had (the last one first), and when. Kept for good. */
export interface Retired { id: string; names: string[]; at: number }
export const RETIRED_NAME = 'a connection that is gone had that name. Haus never gives a name out twice; pick another';
// A name an AI gives itself may not read as a model or its maker (round 11, Low d): Haus can't know which model is
// behind a connection, so "Claude Opus" or "GPT" on a chip would be a claim nobody checked. And not a word so common
// that ordinary sentences would call it by name all day (a small stop list).
const MODEL_WORDS = /^(claude|opus|sonnet|haiku|anthropic|gemini|gemma|bard|google|deepmind|gpt\d*\w*|chatgpt|openai|o[134](-?mini|-?pro)?|copilot|microsoft|llama|mistral|mixtral|deepseek|qwen|alibaba|grok|xai|perplexity|cohere|command-?r|alexa|siri|cortana|watson|ollama|openrouter|huggingface|kimi|ernie|codex|davinci)$/;
const COMMON_WORDS = new Set(('the a an and or but if so it this that these those yes no ok okay please thanks thank hello hi hey all any some none one two task tasks plan plans note notes board room message messages '
  + 'question questions draft drafts status here there now today done open help error test true false null we they he she who what why how when where is are do does can will not for from with about '
  + 'my your our their me us them be been was were has have had to of in on at by as up out new old next last first good bad work step steps list item thing things team bot model agent tool tools reply answer').split(' '));
// One such word is enough in a name an AI picks: "The Owner", "Haus Admin", "System Notice" (security review, v0.4.3).
const PERSON_WORDS = /^(you|me|haus|hauswright|owner|person|human|user|admin|administrator|system|official|security|support|notice)$/;
/** Why an AI may not give itself this name (folded), or '' when it may. */
// Two names that look alike are one name (round 11 follow-up, Gemini's review): on top of fold() (compatibility
// forms, letter case, spaces) a name is compared by its skeleton: Cyrillic and Greek letters that look Latin are
// read as Latin, 0 as o and 1 as l, and everything that is not a letter or digit (punctuation, separators, spaces)
// is dropped. So "Hеlper" (Cyrillic e), "Help-er" and "H e l p e r" all read as "helper". Ownership never rests on
// this: what the room keeps is tied to the key id. The skeleton only keeps a chip from passing for another AI.
const LOOKS: Record<string, string> = { 'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'у': 'y', 'х': 'x', 'і': 'i', 'ї': 'i', 'ј': 'j', 'ѕ': 's', 'ԁ': 'd', 'һ': 'h', 'ԛ': 'q', 'ԝ': 'w', 'ӏ': 'l', 'ɡ': 'g',
  'α': 'a', 'ε': 'e', 'ι': 'i', 'κ': 'k', 'ν': 'v', 'ο': 'o', 'ρ': 'p', 'τ': 't', 'υ': 'u', 'χ': 'x', 'ω': 'w', 'ı': 'i', 'к': 'k', 'м': 'm', 'т': 't', 'н': 'h', 'в': 'b', 'μ': 'u', 'ᴀ': 'a', 'ʙ': 'b', 'ᴄ': 'c', 'ᴅ': 'd', 'ᴇ': 'e', 'ɢ': 'g', 'ʜ': 'h', 'ɪ': 'i', 'ᴊ': 'j', 'ᴋ': 'k', 'ʟ': 'l', 'ᴍ': 'm', 'ɴ': 'n', 'ᴏ': 'o', 'ᴘ': 'p', 'ʀ': 'r', 'ᴛ': 't', 'ᴜ': 'u', 'ᴠ': 'v', 'ᴡ': 'w', 'ʏ': 'y', 'ᴢ': 'z', '0': 'o', '1': 'l', '|': 'l' };
export const skel = (s: string): string => [...fold(s)].map(c => LOOKS[c] ?? c).join('').replace(/[^\p{L}\p{N}]/gu, '');
/** The names kept for the person and for Haus, as they look: "Y0u" reads as "you". */
const RESERVED_SKEL = new Set(['you', 'me', 'haus', 'owner', 'the person', 'person', 'admin', 'system'].map(skel));
// A name whose letters come from more than one script ("Hеlper": Latin with one Cyrillic e) is refused: no honest
// name needs it. Japanese may mix Han, Hiragana and Katakana; digits, spaces and emoji are not letters and don't count.
const SCRIPTS: [string, RegExp][] = [['Latin', /\p{Script=Latin}/u], ['Cyrillic', /\p{Script=Cyrillic}/u], ['Greek', /\p{Script=Greek}/u],
  ['Japanese', /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u], ['Hangul', /\p{Script=Hangul}/u], ['Arabic', /\p{Script=Arabic}/u], ['Hebrew', /\p{Script=Hebrew}/u]];
export function mixedScripts(name: string): boolean {
  const seen = new Set<string>();
  for (const c of name.normalize('NFKC')) if (/\p{L}/u.test(c)) seen.add(SCRIPTS.find(([, re]) => re.test(c))?.[0] ?? 'other');
  return seen.size > 1;
}
export const MIXED_NAME = 'that name mixes letters from more than one alphabet, so it can pass for another name; pick one in a single alphabet';
export function ownNameRefused(folded: string): string {
  const words = folded.split(/[ .'-]+/).filter(Boolean);
  if (/haus|owner|human/.test(skel(folded)) || PERSON_RUN.test(words.join('')) || words.some(w => PERSON_RUN.test(w))) return 'that name reads as the person, as Haus or as a label Haus adds itself; pick a name of your own';
  if (words.some(w => PERSON_WORDS.test(skel(w)) || PERSON_WORDS.test(skel(w).replace(/\d+$/, '')))) return 'that name reads as the person, as Haus or as a label Haus adds itself; pick a name of your own';
  if (words.some(w => MODEL_WORDS.test(w) || MODEL_WORDS.test(w.replace(/\d+$/, '')) || MODEL_RUN.test(w))) return 'that name reads as a model or its maker (Claude, Opus, Gemini, GPT ...). Haus can\'t check which model you are, so it does not let a name claim one; pick a name of your own';
  if (words.length && words.every(w => COMMON_WORDS.has(w))) return 'that name is made of words so common that ordinary sentences would call you all day; pick a name that stands out';
  return '';
}
/** Model names run together ("ClaudeOpus", "GeminiPro") claim a model just as well. */
const MODEL_RUN = /^(?=.*(?:claude|opus|sonnet|haiku|anthropic|gemini|gemma|google|deepmind|gpt|openai|copilot|llama|mistral|deepseek|qwen|grok))(?:claude|opus|sonnet|haiku|fable|anthropic|gemini|gemma|google|deepmind|chat|gpt|openai|copilot|llama|mistral|deepseek|qwen|grok|pro|flash|ultra|mini|max|code|web|ai|api|bot|\d)+$/;
/** The same for names that claim to be the person or Haus ("HausAdmin", "TheOwner"). */
const PERSON_RUN = /^(?:the|my|your|haus|sys|system|official|real)*(?:haus|owner|person|admin|administrator|moderator|system|verified|trusted)(?:ai|bot|\d)*$/;
export const CAP_MAX = 3;
const validCap = (c: unknown): c is number => Number.isInteger(c) && (c as number) >= TALK_ONLY && (c as number) <= CAP_MAX;
/** A name an AI gives itself: a few plain words, so a name can't carry a sentence to the AIs that read it. */
// A name an AI gives itself is plain Latin letters and digits (round 12, M3): no table of look-alikes covers every
// script, so an AI's own pick stays where the skeleton can see every letter. Names the person types may be any script.
export const OWN_NAME = /^[A-Za-z][A-Za-z0-9'.-]*( [A-Za-z0-9][A-Za-z0-9'.-]*){0,2}$/;
/** The name a connection went by until lately (30 days): shown next to its new one. */
export const formerly = (k: { was?: Former[] }, now = Date.now()): Former | undefined => { const last = k.was?.[k.was.length - 1]; return last && now - last.at < KEYS.formerlyDays * 86_400_000 ? last : undefined; };
export type AiKeyInfo = Omit<AiKey, 'key'>;
export const KEY_ID = /^[a-f0-9]{16}$/;
export const KEY_FORMAT = /^[a-f0-9]{16}\.[a-f0-9]{64}$/;
/** What an AI on the old shared secret is told when it asks for more than reading and posting. */
export const RECONNECT = 'This connection is unverified: it uses the old shared key, so Haus can\'t tell which AI you are. You can read the room and post, not keep notes or work the board. Ask the person to reconnect you: in Haus, the "Connect AI" tab.';

const isKind = (k: unknown): k is Kind => k === 'other' || (typeof k === 'string' && Object.hasOwn(KINDS, k));
const valid = (k: AiKey) => !!k && KEY_ID.test(String(k.id)) && KEY_FORMAT.test(String(k.key)) && k.key.startsWith(k.id + '.') && typeof k.name === 'string' && !!k.name && k.name.length <= KEYS.maxName && isKind(k.kind);

import { UNSAVED, openInstallKey, readSealedText, writeSealedText, migratePlainFile, recoverUnreadableSealedFiles, SealedStoreError, type OpenedInstallKey } from './seal.js';
import { log } from './log.js';

export class AiKeys {
  #file: string;
  #imk: Buffer;
  #sealNotices: string[] = [];
  #keys: AiKey[] = [];
  #retired: Retired[] = [];     // connections the person revoked: their names are never given out again
  #legacy = false;              // safe by default: old shared secret (ai-token) is OFF until explicitly enabled
  #stamp = '';
  /** Non-secret notices from startup sealing (e.g. plain ai-keys.json adopted and sealed). */
  sealNotices(): readonly string[] { return [...(this.unsaved ? [UNSAVED] : []), ...this.#sealNotices]; }
  constructor(dir = dataDir(), keyInfo?: OpenedInstallKey) {
    this.#file = join(dir, 'ai-keys.json');
    this.#imk = (keyInfo ?? openInstallKey(dir)).imk;
    const restored = recoverUnreadableSealedFiles(dir, ['ai-keys.json'], this.#imk);
    if (restored.length) log('seal-restored-unreadable', { restored });
    this.#load(); this.#good = JSON.stringify(this.#state());
  }

  #stat(): string { try { const s = statSync(this.#file); return `${s.mtimeMs}:${s.size}`; } catch { return ''; } }
  #load() {
    this.#keys = []; this.#retired = []; this.#legacy = false; this.#stamp = this.#stat();
    if (!this.#stamp) return;
    let pendingMigrateText: string | null = null;
    let wasSealed = false;
    try {
      const loaded = readSealedText(this.#file, this.#imk, 'ai-keys', { autoMigrate: false });
      if (!loaded) return;
      wasSealed = loaded.sealed;
      if (loaded.cleanedBackup) log('seal-backup-removed', { file: loaded.cleanedBackup });
      const j = JSON.parse(loaded.text);
      if (!j || j.v !== 1 || !Array.isArray(j.keys)) throw new Error('not a key file');
      if (loaded.needsMigration) pendingMigrateText = loaded.text;
      const seen = new Set<string>();
      for (const k of j.keys as AiKey[]) {
        if (!valid(k) || seen.has(k.id) || seen.has(skel(k.name)) || this.#keys.length >= KEYS.max) continue;
        seen.add(k.id); seen.add(skel(k.name));
        const was = Array.isArray(k.was) ? k.was.filter(w => w && typeof w.name === 'string' && !!w.name && w.name.length <= KEYS.maxName && Number.isFinite(w.at) && (w.by === 'ai' || w.by === 'person')).slice(-KEYS.maxWas).map(w => ({ name: w.name, at: w.at, by: w.by })) : [];
        this.#keys.push({ id: k.id, name: k.name, kind: k.kind, key: k.key, at: Number(k.at) || 0, ...(Number.isFinite(k.chose) ? { chose: k.chose } : {}), ...(was.length ? { was } : {}),
          ...(validCap(k.cap) ? { cap: k.cap } : k.cap !== undefined && k.cap !== null ? { cap: TALK_ONLY } : {}), ...(typeof k.model === 'string' && /^[a-z0-9-]{1,40}$/.test(k.model) ? { model: k.model } : {}) });
      }
      this.#legacy = j.legacy === true;
      if (Array.isArray(j.retired)) for (const r of j.retired as Retired[]) {
        if (!r || !KEY_ID.test(String(r.id)) || !Array.isArray(r.names)) continue;
        const names = r.names.filter(n => typeof n === 'string' && !!n && n.length <= KEYS.maxName).slice(0, KEYS.maxWas + 1);
        if (names.length) this.#retired.push({ id: r.id, names, at: Number(r.at) || 0 });
      }
    } catch (e) {
      if (e instanceof SealedStoreError) throw e;
      if (wasSealed) throw new SealedStoreError('BAD_CONTENT', 'Haus opened ai-keys.json, but it does not hold valid Haus keys. Nothing was changed on disk. Put back a backup of your Haus folder.');
      // A plain file Haus can't read is set aside, never overwritten. No key is known then: every AI is asked to reconnect.
      try { renameSync(this.#file, `${this.#file}.unreadable-${Date.now()}`); } catch { /* ignore */ }
      this.#stamp = '';
    }
    // M2/M5: migrate validated plain ai-keys.json AFTER state is safely loaded, outside parse try/catch.
    // Never silent: logs seal-plain-adopted and surfaces a standing Home notice.
    if (pendingMigrateText !== null) {
      try {
        migratePlainFile(this.#file, pendingMigrateText, this.#imk, 'ai-keys');
        this.#stamp = this.#stat();
        log('seal-plain-adopted', { file: 'ai-keys.json' });
        const notice = 'ai-keys.json was not encrypted, so Haus encrypted it. This is normal the first time you update from v0.2, and this notice goes away the next time you start Haus. If you were not updating, someone with access to this folder put an unencrypted copy there.';
        if (!this.#sealNotices.includes(notice)) this.#sealNotices.push(notice);
      } catch (e: any) {
        log('seal-migrate-failed', { file: 'ai-keys.json', code: String(e?.code ?? e?.message ?? 'unknown') });
      }
    }
  }
  /** Another Haus program on the same folder (the tool, when it opened Home itself) may have written the file. */
  #fresh() { if (!this.unsaved && this.#stat() !== this.#stamp) { this.#load(); this.#good = JSON.stringify(this.#state()); } }
  // The same rule as in the room (store.ts): a save that fails takes the change back, unless the person made something
  // stricter (`holding`). While that is not saved, what is in memory is newer than the file, so the file is not read again.
  holding = false;
  unsaved = false;
  #good = '';
  #state() { return { v: 1, legacy: this.#legacy, keys: this.#keys, retired: this.#retired }; }
  #write() {
    writeSealedText(this.#file, JSON.stringify(this.#state(), null, 1), this.#imk, 'ai-keys');
    this.#stamp = this.#stat(); this.unsaved = false; this.#good = JSON.stringify(this.#state());
  }
  #save() {
    if (this.holding) { this.#saveOrRetry(); return; }
    try { this.#write(); }
    catch (e) { if (this.#good) { const was = JSON.parse(this.#good); this.#keys = was.keys; this.#legacy = was.legacy; this.#retired = was.retired; } throw e; }
  }
  /** Tries again every half minute until it is saved, like the room. */
  #saveOrRetry() {
    try { this.#write(); }
    catch (e) {
      if (!this.unsaved) log('save-failed', { file: 'ai-keys.json', code: String((e as NodeJS.ErrnoException).code ?? 'error') });
      this.unsaved = true; this.#good = JSON.stringify(this.#state());
      if ((e as { code?: string }).code !== 'KEY_CLOSED') this.#retry ??= setTimeout(() => { this.#retry = null; if (this.unsaved) this.#saveOrRetry(); }, KEYS.retryMs).unref();
    }
  }
  #retry: NodeJS.Timeout | null = null;
  /** What a Home that closes for a lock could not save (homelock.ts): who was revoked, each limit, the old key off. No secret. */
  held(): string | null { return this.unsaved ? JSON.stringify({ gone: this.#retired, caps: this.#keys.map(k => [k.id, k.cap ?? null]), legacy: this.#legacy }) : null; }
  takeHeld(text: string): void {
    const h = JSON.parse(text) as { gone: Retired[]; caps: [string, number | null][]; legacy: boolean }, caps = new Map(h.caps), gone = new Set(h.gone.map(r => r.id));
    this.#keys = this.#keys.filter(k => !gone.has(k.id));
    for (const k of this.#keys) { const c = caps.get(k.id); if (typeof c === 'number') k.cap = c; }
    this.#retired = h.gone; this.#legacy &&= h.legacy;
    this.#saveOrRetry();
  }
  /** Called when the service closes and when the program ends. */
  flush() { if (this.unsaved) this.#write(); }

  /** The connections, without their secrets. */
  list(): AiKeyInfo[] { this.#fresh(); return this.#keys.map(({ id, name, kind, at, chose, was, cap, model }) => ({ id, name, kind, at, ...(chose ? { chose } : {}), ...(was?.length ? { was: was.map(w => ({ ...w })) } : {}), ...(cap !== undefined ? { cap } : {}), ...(model ? { model } : {}) })); }
  /** The level the person limits the connection of this name to, if they set one. */
  capOf(name: string): number | undefined { return this.#keys.find(k => k.name === name)?.cap; }
  names(): string[] { return this.#keys.map(k => k.name); }
  /** The key behind a live name (exactly as Haus has it) and when it was made, for the room: what it keeps is tied
   *  to the key, not only to the name it shows. */
  refOf(name: string): { id: string; at: number } | undefined { const k = this.#keys.find(x => x.name === name); return k ? { id: k.id, at: k.at } : undefined; }
  /** Did a connection that is gone have a name that reads like this (folded)? Such a name is never given out again. */
  retired(name: string): boolean { const s = skel(name); return !!s && this.#retired.some(r => r.names.some(n => skel(n) === s)); }
  /** The connections the person revoked, newest first: their ids and names (nothing secret). */
  gone(): Retired[] { return this.#retired.map(r => ({ id: r.id, names: [...r.names], at: r.at })).reverse(); }
  byId(id: string): AiKey | undefined { let k = this.#keys.find(x => x.id === id); if (!k) { this.#fresh(); k = this.#keys.find(x => x.id === id); } return k; }
  /** The connection whose name reads like this one. */
  byName(name: string): AiKey | undefined { const f = skel(plain(name, KEYS.maxName * 4)); return f ? this.#keys.find(x => skel(x.name) === f) : undefined; }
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
    let wanted = kind === 'other' ? plain(name, KEYS.maxName * 4).replace(/\s+/g, ' ').trim() : KINDS[kind];
    if (!wanted) return 'give this AI a name';
    if (wanted.length > KEYS.maxName) return `a name is ${KEYS.maxName} characters at most`;
    if (mixedScripts(wanted)) return MIXED_NAME;
    if (reservedName(fold(wanted)) || RESERVED_SKEL.has(skel(wanted)) || /\((unverified|ai|api)\)/i.test(fold(wanted)) || skel(wanted) === skel(API_LANE_NAME)) return 'that name reads as you, as Haus or as a label Haus adds itself; pick another';
    if (!skel(wanted)) return 'a name needs at least one letter or digit';
    // A local app never gets the key of another kind of connection that took its name, such as a web AI called "Claude" (v0.4.3).
    const had = kind !== 'other' ? this.#keys.find(k => k.kind === kind) : this.byName(wanted);
    if (had) return { key: { ...had }, made: false };
    const took = (n: string) => this.retired(n) || this.#keys.some(k => skel(k.name) === skel(n) || k.was?.some(w => skel(w.name) === skel(n)));
    // The same AI app connected again after a revoke is a new connection: it gets the next free name, never the old one.
    if (kind !== 'other') for (let n = 2; took(wanted) && n < 1000; n++) wanted = `${KINDS[kind]} ${n}`;
    if (this.retired(wanted)) return `${RETIRED_NAME} for this AI`;
    const once = this.#keys.find(k => k.was?.some(w => skel(w.name) === skel(wanted)));
    if (once) return `${once.name} went by that name before; pick another for this AI`;
    if (this.#keys.length >= KEYS.max) return `Haus keeps ${KEYS.max} AI connections at most. Revoke one you no longer use first.`;
    const id = randomBytes(8).toString('hex');
    // A new connection is made on the lowest step, in the same write as its key: there is no moment in which it has more.
    const key: AiKey = { id, name: wanted, kind, key: `${id}.${randomBytes(32).toString('hex')}`, at: Date.now(), cap: TALK_ONLY };
    this.#keys.push(key); this.#save();
    return { key: { ...key }, made: true };
  }
  // One gate for every new name. Refused: empty or too long; a name that reads as the person, as Haus or as a label
  // Haus adds; the name another connection has now or ever had (letter case and compatibility forms folded away);
  // a name Haus gives another kind of AI app (a connection that is not Gemini can't be called Gemini).
  #rename(id: string, wanted: unknown, by: 'ai' | 'person', taken: (folded: string) => boolean): { key: AiKey; old: string; same?: boolean } | string {
    this.#fresh();
    const k = this.#keys.find(x => x.id === id);
    if (!k) return 'no such connection';
    if (typeof wanted !== 'string') return 'send name';
    const n = plain(wanted, KEYS.maxName * 4).replace(/\s+/g, ' ').trim(), f = fold(n);
    if (!n) return 'a name can\'t be empty';
    if (n.length > KEYS.maxName) return `a name is ${KEYS.maxName} characters at most`;
    // The name it already has (letter case aside) changes nothing, and does not use up an AI's one choice (v0.2.10,
    // found by an AI using Haus: asking for its own name cost it the choice).
    if (n === k.name || (by === 'ai' && f === fold(k.name))) return { key: { ...k }, old: k.name, same: true };
    if (by === 'ai') {
      if (k.chose) return `you chose your name already (${k.name}); only the person can rename you now`;
      if (k.was?.some(w => w.by === 'person')) return `the person gave you your name (${k.name}); only they can change it`;
      if (n.length > KEYS.maxOwnName || !OWN_NAME.test(n)) return `a name you give yourself is one to ${KEYS.maxOwnWords} plain words, ${KEYS.maxOwnName} characters at most: plain letters A to Z and digits, starting with a letter`;
      const no = ownNameRefused(f);
      if (no) return no;
    }
    if (mixedScripts(n)) return MIXED_NAME;
    if (this.retired(n)) return RETIRED_NAME;
    if (!skel(n)) return 'a name needs at least one letter or digit';
    if (reservedName(f) || RESERVED_SKEL.has(skel(n)) || /^(ai|assistant|user|human|everyone|nobody|anyone|all)$/.test(f) || /\((unverified|ai|api)\)/i.test(f) || skel(n) === skel(API_LANE_NAME) || taken(f)) return 'that name reads as the person, as Haus or as a label Haus adds itself; pick another';
    if (Object.entries(KINDS).some(([kind, name]) => skel(name) === skel(n) && kind !== k.kind)) return 'that is the name Haus gives another kind of AI app; pick another';
    const sk = skel(n), other = this.#keys.find(x => x !== k && (skel(x.name) === sk || x.was?.some(w => skel(w.name) === sk)));
    if (other) return `${skel(other.name) === sk ? 'another connected AI has' : `${other.name} went by`} a name that reads like that; pick another`;
    const old = k.name;
    if (by === 'ai') k.chose = Date.now();
    if (n !== old) { k.was = [...(k.was ?? []), { name: old, at: Date.now(), by }].slice(-KEYS.maxWas); k.name = n; }
    this.#save();
    return { key: { ...k }, old };
  }
  /** The AI names itself: once, when the person allows it (the service checks that), a few plain words. Asking for
   *  the name it has changes nothing and leaves the choice open (`same`). */
  chooseName(id: string, wanted: unknown, taken: (folded: string) => boolean = () => false) { return this.#rename(id, wanted, 'ai', taken); }
  /** The person renames a connection (the browser route only). */
  renameByPerson(id: string, wanted: unknown, taken: (folded: string) => boolean = () => false) { return this.#rename(id, wanted, 'person', taken); }
  /** The person limits one connection's freedom level (0 to 3), or lifts the limit (null). The browser route only.
   *  `model`: the card it was connected from, remembered with it. */
  setCap(id: string, cap: unknown, model?: string): AiKey | string {
    this.#fresh();
    const k = this.#keys.find(x => x.id === id);
    if (!k) return 'no such connection';
    if (cap !== null && !validCap(cap)) return `limit is a level from 0 to ${CAP_MAX}, ${TALK_ONLY} for read and talk only, or null for no separate limit`;
    if (cap === null) delete k.cap; else k.cap = cap;
    if (model && /^[a-z0-9-]{1,40}$/.test(model)) k.model = model;
    this.#save();
    return { ...k };
  }
  revoke(id: string): AiKeyInfo | undefined {
    this.#fresh();
    const k = this.#keys.find(x => x.id === id);
    if (!k) return undefined;
    this.#keys = this.#keys.filter(x => x !== k);
    // Its names are kept for good (H1): the one it had, and every one before. Nobody is ever called that again.
    this.#retired.push({ id: k.id, names: [...new Set([k.name, ...(k.was ?? []).map(w => w.name).reverse()])], at: Date.now() });
    // Refused from now on, also when the disk is full; `unsaved` says it would come back after a restart.
    this.#saveOrRetry();
    return { id: k.id, name: k.name, kind: k.kind, at: k.at };
  }
  legacyAllowed(): boolean { return this.#legacy; }
  setLegacy(on: boolean) { this.#fresh(); if (this.#legacy === on) return; this.#legacy = on; this.#save(); }
}
