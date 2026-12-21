// The vault (owner, 2026-12-13): what always needs the person's own tap, however freely they let their AIs act.
// Five kinds of thing: security settings; permissions, keys and connections; money and spending; deleting data; and
// anything that reaches outside the work kept in Haus (other people, accounts, services, the system itself).
// Two checks decide whether a plan or a drafted task touches it:
//   - the AI says so itself (`vault: ['money']`): it knows what it means to do, and is asked to flag honestly
//   - Haus reads the words (the net below): a plan that names such a thing is held back whatever the AI flagged
// The net catches plain wording, not intent: it is a second look, and it errs towards asking. Review round 11 (M1)
// showed how much real wording it misses ("git clean -fdx", "Order 3 monitors", a Cyrillic e), so it no longer
// decides what Haus signs by itself. That is an allow-list now (the second half of this file): under full freedom
// Haus signs only a plan it can read, word by word, as work inside Haus. The net stays as an extra flag, and says
// which part of the vault a plan names. What is held back just waits for the person, as every plan did before.
export const VAULT = ['security', 'permissions', 'money', 'delete', 'outside'] as const;
export type VaultCat = typeof VAULT[number];
export const VAULT_WORDS: Record<VaultCat, string> = {
  security: 'security settings', permissions: 'permissions, keys or connections', money: 'money or spending',
  delete: 'deleting data', outside: 'something outside Haus' };

const NET: Record<VaultCat, RegExp> = {
  security: /\b(security|firewalls?|anti-?virus|defender|passwords?|passphrases?|passcodes?|2fa|mfa|two-factor|encrypt\w*|decrypt\w*|certificates?|sandbox\w*|kill switch|ai pause|control level|full freedom|vault|safe mode|uac|gatekeeper|(haus|freedom|control|autonomy|trust|permission) (level|setting)s?|level [0-4]|(change|set|raise|lower|increase|bump|switch|turn|move)\w* (the |my |your |our |haus'?s? )?(haus )?levels?)\b/u,
  permissions: /\b(permissions?|privileges?|admin|administrators?|sudo|root access|access rights?|keys?|tokens?|secrets?|credentials?|log ?ins?|sign ?ins?|oauth|sso|connections?|reconnect\w*|revok\w*|invit\w*|chmod|chown|chgrp|icacls|cacls|takeown|setfacl|acl|grant\w*|everyone:|share (it |this |them |that )?with)\b/u,
  money: /\b(money|funds?|transfer\w*|wire (the |some )?(funds|money|cash)|cash|loan\w*|contracts?|sign (the |a )?(contract|lease|agreement|deal)|book (a |the )?(flight|hotel|table|ticket|room|trip)s?|pay|pays|paid|paying|payments?|purchas\w*|buy|buys|buying|bought|subscri\w*|renew\w*|billing|bills?|invoic\w*|credit cards?|debit|bank\w*|wire transfer|refund\w*|spend\w*|donat\w*|checkout|wallets?|crypto\w*|bitcoin|paypal|stripe|upgrade (the |my |your )?plan|(?<!in )order(s|ed|ing)? (\d+|an? |the |some |more |new |it\b|them\b)|pre-?order\w*|pric(e|es|ing) plan|netflix|spotify|amazon|ebay|shopping|cart)\b|[$€£]\s?\d/u,
  delete: /\b(delet\w*|eras\w*|wipe|wipes|wiped|wiping|purg\w*|destroy\w*|truncat\w*|rm|rmdir|unlink\w*|del|remov\w*|discard\w*|trash\w*|prun\w*|get rid of|throw (it |this |them |that )?away|clear(s|ed|ing)? (out|up|away|off|down|all|everything|the|my|your|our|this|that|these|those)|clean(s|ed|ing)? ?(up|out)|git (clean|reset|rm|checkout|restore|stash|rebase|gc)|reset --hard|drop(s|ped|ping)? (the |a |an |all |my |your |our |this |that )?[\w-]* ?(table|tables|database|databases|db|schema|index|collection|column|columns)|uninstall\w*|overwrit\w*|shred\w*|factory reset|format (the |a |my |your )?(disk|drive|volume)|drop (the |a )?(table|database|db)|reset (the |my |your )?(data|room|settings|database)|empty (the )?(trash|bin|recycle bin)|remov\w* [^.\n]{0,40}\b(data|files?|folders?|director\w+|records?|history|notes|messages|backups?|accounts?))\b/u,
  outside: /\b(e-?mails?|sms|cancel\w*|push|pushes|pushed|pushing|force-push\w*|repo|repos|repositor\w+|branch|branches|commit\w*|merg\w+|npm|npx|pnpm|yarn|pip|pip3|brew|apt|apt-get|choco|winget|cargo|curl|wget|powershell|bash|terminal|shell|command line|scripts?|run|runs|running|ran|execut\w*|launch\w*|text messages?|send\w* (it |this |them |that |a |an |the )?(to|out)|publish\w*|upload\w*|deploy\w*|git push|push to|pull requests?|install\w*|download\w*|registry|regedit|system32|program files|system settings|control panel|scheduled tasks?|cron\w*|browsers?|web ?sites?|https?|www|servers?|cloud|accounts?|sign ?up|other apps?|another app|third[- ]party|external\w*|outside|network\w*|wi-?fi|vpn|ssh|ftp|slack|discord|twitter|tweet\w*|facebook|instagram|linkedin|youtube|calendar invites?|contacts?|phone)\b/u,
};

/** Which parts of the vault these words touch: what the AI flagged itself, and what Haus's own reading finds.
 *  A flag that is not a list of the five names is refused (a string comes back). */
export function vaultCheck(texts: readonly string[], flagged?: unknown): { cats: VaultCat[]; flagged: VaultCat[]; found: VaultCat[]; none: boolean } | string {
  let said: VaultCat[] = [], none = false;
  if (flagged !== undefined && flagged !== null) {
    if (!Array.isArray(flagged) || flagged.length > VAULT.length || flagged.some(c => !VAULT.includes(c as VaultCat))) return `vault is a list of the sensitive areas the work touches, from: ${VAULT.join(', ')}`;
    said = [...new Set(flagged as VaultCat[])];
    none = said.length === 0;                                 // an empty list: the AI says it touches nothing of the vault
  }
  const t = texts.join('\n').normalize('NFKC').toLowerCase();
  const found = VAULT.filter(c => NET[c].test(t));
  return { cats: VAULT.filter(c => said.includes(c) || found.includes(c)), flagged: said, found, none };
}
export const vaultWords = (cats: readonly VaultCat[]) => cats.map(c => VAULT_WORDS[c]).join('; ');

// ---- what Haus signs by itself under full freedom: an allow-list (review round 11, M1) ----
// Before, Haus signed every plan the net above did not catch. Now it signs only a plan it can read as work inside
// Haus, and everything else waits for the person's tap:
//   - every step starts with a Haus action (HAUS_VERBS: post, add, update, draft, note, ask ...)
//   - every step names a Haus thing or who in Haus it is for (HAUS_THINGS: the room, the board, a task, notes ...)
//   - outside "double quotes" every word is one Haus knows (KNOWN): a closed list of plain English words, so a step
//     can't name a thing outside Haus or an action Haus does not have. The title is read the same way (it need not
//     start with an action)
//   - a subject, a task's title or the words of a post go in "double quotes": Haus reads that as a label, not an action
//   - nothing in it, quoted or not, names a message by its id (Haus can't know what that message asks for), a file,
//     path or script, a command, a web address, or holds a letter outside plain English text (a Cyrillic e reads
//     like a Latin one and hides a word from every list here): `names()`
//   - and the net above finds nothing of the vault in it
// A drafted task (draft_from_talk) is a label by its nature, the title of a task on the board: it goes on the board
// by default (level 2 and up) only when `names()` and the net find nothing. A drafted plan is read as any plan.
// What the AI says about its own plan can only make this stricter: a vault flag holds the plan back; "nothing of
// the vault" (an empty list) changes nothing.
// Limits, said plainly: this reads words, not intent. Inside quotes anything can stand that the net and `names()`
// miss; Haus signs "Add a task "..."" as what it is, a task put on the board, and the page says so to the person.
export const HAUS_VERBS: ReadonlySet<string> = new Set(('post write draft add update mark note summarise summarize list read review check ask answer reply '
  + 'propose suggest record collect outline sort group hand assign take finish reopen save set move close tidy tell report say show keep start wait name '
  + 'choose link turn put make give split go look pick plan count compare find gather log flag remind continue').split(' '));
export const HAUS_THINGS: ReadonlySet<string> = new Set(('room board task tasks note notes handoff draft drafts plan plans step steps question questions message messages '
  + 'reply replies summary summaries status talk thread friction recap overview haus home person everyone ai ais').split(' '));
const OTHER_WORDS = ('a an the of in on to for from with by at as and or then into onto off up out each every all any some both either neither one two three four five six seven '
  + 'eight nine ten first second third last next new old open done doing blocked todo short brief quick plain it its them this that these those what which who whom whose when '
  + 'how why where is are was were be been being so if not no about after before until while once per own also too again back there here now still yet their they we i me my mine '
  + 'our us you your will can may should would could must between since than more most less least few many much other others same such only just very well soon later today '
  + 'tomorrow yesterday week weekly day daily session sessions title titles owner owners option options decision decisions progress idea ideas point points result results finding '
  + 'findings work item items list lists line lines card cards name names order number numbers state states change changes update updates answer answers choice choices reason reasons '
  + 'waiting signed declined finished unread latest recent current whole full rest next-up under over through along across without within against during do does did has have had '
  + 'get gets got need needs needed want wants wanted think thinks prefer prefers like agree agreed said says asked decided far long clear clearer ready right left top end ends '
  + 'begin begins part parts kind kinds way ways time times date dates place together apart already never always often sometimes maybe yes ok okay please thanks').split(' ');
export const KNOWN: ReadonlySet<string> = new Set([...HAUS_VERBS, ...HAUS_THINGS, ...OTHER_WORDS]);
/** What an AI is told about the rule, in one breath (the tool's answers and descriptions use it). */
export const ALLOW_SAYS = 'Haus never signs a plan for the person: every plan waits for their signature, at every level. Haus also tells the person which lines it can read as work inside Haus. Such a line starts with a Haus action (post, add, update, draft, note, mark, ask, summarise ...) on a Haus thing (the room, the board, a task, notes, a draft, a question), in plain English words, with any subject or title in "double quotes", and names no message id, file, path, command or web address.';

const TYPOGRAPHY = /[“”‘’–—…•]/gu;   // curly quotes, dashes, an ellipsis, a bullet: plain English an AI writes
const cut = (s: string, n = 24) => s.length > n ? `${s.slice(0, n - 1)}…` : s;
const COMMANDS = /(?:^|[\s"'`(;|&])(rm|rmdir|unlink|shred|chmod|chown|chgrp|icacls|cacls|takeown|setfacl|sudo|doas|git|npm|npx|pnpm|yarn|pip3?|pipx|brew|apt|apt-get|dnf|yum|pacman|choco|winget|scoop|cargo|curl|wget|ssh|scp|sftp|rsync|bash|zsh|powershell|pwsh|cmd\.exe|python3?|perl|ruby|php|docker|podman|kubectl|regedit|mkfs|fdisk|diskpart|taskkill|killall|pkill|netsh|schtasks|crontab|systemctl|launchctl|osascript|iex|irm|xargs|mv|cp)(?=$|[\s"'`);|&:,.])/;
/** The least Haus refuses to sign or add by itself, wherever it stands in the text: what a line names that Haus
 *  can't read the meaning of. Each entry says what was found, in Haus's own words (shown to the person and the AI). */
export function names(raw: string): string[] {
  const t = String(raw).normalize('NFKC'), low = t.toLowerCase(), why: string[] = [];
  const odd = [...new Set(t.replace(TYPOGRAPHY, '').match(/[^\x20-\x7e\n\t]/gu) ?? [])];
  if (odd.length) why.push(`holds letters or signs outside plain English text (${odd.slice(0, 4).join(' ')}); a look-alike letter can hide a word from Haus`);
  const id = /#\s?\d+|\b(?:message|msg|post|line)s? (?:no\.? ?|number |id )?\d+/.exec(low);
  if (id) why.push(`names a message by its number (${cut(id[0])}); Haus can't know what that message asks for`);
  const url = /\b(?:https?|ftp|file):\/\/\S*|\bwww\.\S+/.exec(low);
  if (url) why.push(`holds a web address (${cut(url[0])})`);
  const rest = low.replace(/\b(?:https?|ftp|file):\/\/\S*|\bwww\.\S+/g, ' ').replace(/\band\/or\b/g, ' ').replace(/\b(?:e\.g|i\.e)\b\.?/g, ' ');
  const path = /(?:^|[\s"'(])(?:~|\.{1,2})?[\\/][\w.*-]+[\\/]|[\w.*~-]+[\\/][\w.*-]+|\b[a-z]:\\|\*\.\w+|\b[\w-]+\.(?!\d)[a-z0-9]{1,5}\b(?!\.\w)/.exec(rest);
  if (path) why.push(`names a file, a path, a script or a site (${cut(path[0].trim())})`);
  const cmd = COMMANDS.exec(low) ?? /(?:^|\s)-{1,2}[a-z][\w-]*|(?:^|\s)\/[a-z]{1,12}(?=$|[\s:])|[`|]|&&|\$[({]|>>|\s>\s|\d>/.exec(low) ?? /\b[A-Z][a-z]+-[A-Z][A-Za-z]+\b/.exec(t);
  if (cmd) why.push(`looks like a command (${cut((cmd[1] ?? cmd[0]).trim())})`);
  return why;
}
/** Why Haus does not read this line as work inside Haus; empty when it does. `title`: the plan's title, which need
 *  not start with an action or name a Haus thing; a step must do both. */
export function notHausWork(raw: string, title = false): string[] {
  const why = names(raw);
  const t = String(raw).normalize('NFKC').replace(/[“”]/g, '"').replace(/[‘’]/g, '\'');
  if ((t.match(/"/g) ?? []).length % 2) why.push('a "quote" is opened and not closed');
  // Quoted labels are taken out; what is left must be words Haus knows. A hyphen joins two words (follow-up).
  const bare = t.replace(/"[^"]*"/g, ' ').toLowerCase();
  const words = (bare.match(/[\p{L}\p{N}][\p{L}\p{N}']*/gu) ?? []).map(w => w.replace(/'s?$/, '')).filter(Boolean);
  const unknown = [...new Set(words.filter(w => !KNOWN.has(w) && !/^\d{1,4}$/.test(w)))];
  if (unknown.length) why.push(`has words Haus does not recognise as work inside Haus: ${unknown.slice(0, 6).map(w => cut(w, 20)).join(', ')}${unknown.length > 6 ? `, and ${unknown.length - 6} more` : ''} (a subject or a title goes in "double quotes")`);
  if (!title) {
    if (!words.length || !HAUS_VERBS.has(words[0])) why.push(`does not start with a Haus action (${words.length ? `"${cut(words[0], 20)}"` : 'nothing outside the quotes'}); those are: post, add, update, draft, note, mark, ask, summarise and the like`);
    if (!words.some(w => HAUS_THINGS.has(w))) why.push('does not say which part of Haus it works on: the room, the board, a task, notes, a draft, a plan, a question, the person');
  }
  return why;
}
/** One line Haus did not read as work inside Haus: `at` 0 is the title, 1 the first step. */
export interface Held { at: number; why: string[] }
export interface PlanReading { cats: VaultCat[]; flagged: VaultCat[]; found: VaultCat[]; /** the AI said: nothing of the vault */ none: boolean; held: Held[] }
/** Haus's whole reading of a plan: the vault (the AI's flags and the net) and the allow-list, line by line. A flag
 *  that is not a list of the five names is refused (a string comes back). */
export function readPlan(title: string, steps: readonly string[], flagged?: unknown): PlanReading | string {
  const v = vaultCheck([title, ...steps], flagged);
  if (typeof v === 'string') return v;
  const held: Held[] = [];
  [title, ...steps].forEach((line, at) => { const why = notHausWork(line, at === 0); if (why.length) held.push({ at, why }); });
  return { ...v, held };
}
/** What becomes of a plan with this reading: 'vault' and 'tap' both wait for the person's signature at every level (0-4).
 *  v0.3.0 (A1): Haus never auto-signs any plan at any level, including Full Freedom. */
export type Verdict = 'vault' | 'tap' | 'auto';
export function verdict(r: { cats: readonly VaultCat[]; held: readonly Held[] }, _level: number, _verified = true): Verdict {
  return r.cats.length ? 'vault' : 'tap';
}
/** A drafted task: may it go on the board by default? Only when nothing in its words is named that Haus can't read. */
export const labelHeld = (texts: readonly string[]): string[] => [...new Set(texts.flatMap(t => names(t)))];

// ---- A2/A4 deterministic effect classifier & mismatch detector (#58, Celadon's A4 spec) ----
import { createHash } from 'node:crypto';

export const EFFECT_CLASSES = ['keys', 'money', 'delete', 'outside', 'files', 'in_haus', 'unknown'] as const;
export type EffectClass = (typeof EFFECT_CLASSES)[number];

export const EFFECT_META: Record<EffectClass, { icon: string; label: string }> = {
  keys: { icon: '🔑', label: 'Touches keys or sign-in' },
  money: { icon: '💳', label: 'Can spend or move money' },
  delete: { icon: '🗑', label: 'Deletes things' },
  outside: { icon: '🌐', label: 'Sends or fetches outside Haus' },
  files: { icon: '📄', label: 'Changes files or runs commands' },
  in_haus: { icon: '🏠', label: 'Stays inside Haus (room and board only)' },
  unknown: { icon: '❓', label: "Haus can't tell what this does" },
};

const EFFECT_ORDER = new Map<EffectClass, number>(EFFECT_CLASSES.map((c, i) => [c, i]));
const sortEffects = (set: Iterable<EffectClass>): EffectClass[] =>
  [...new Set(set)].sort((a, b) => (EFFECT_ORDER.get(a) ?? 99) - (EFFECT_ORDER.get(b) ?? 99));

/** Classifies a single plan line deterministically from Haus code (never AI prose). Unclassifiable lines return ['unknown'], never ['in_haus']. */
export function classifyStepEffect(line: string, isTitle = false): EffectClass[] {
  const found = new Set<EffectClass>();
  const vc = vaultCheck([line]);
  if (typeof vc !== 'string') {
    for (const c of vc.found) {
      if (c === 'permissions' || c === 'security') found.add('keys');
      else if (c === 'money') found.add('money');
      else if (c === 'delete') found.add('delete');
      else if (c === 'outside') found.add('outside');
    }
  }
  const n = names(line);
  for (const why of n) {
    if (/web address/i.test(why)) found.add('outside');
    else if (/file, a path|command/i.test(why)) found.add('files');
  }
  if (found.size > 0) return sortEffects(found);
  if (notHausWork(line, isTitle).length === 0) return ['in_haus'];
  return isTitle ? [] : ['unknown'];
}

export interface PlanEffectsAnalysis {
  effects: EffectClass[];
  stepEffects: EffectClass[][];
  declaredEffects: EffectClass[];
  mismatches: EffectClass[];
  mismatchedSteps: number[];
  hasUnknown: boolean;
  planHash: string;
}

export function computePlanHash(title: string, steps: readonly string[], effects: readonly EffectClass[]): string {
  return createHash('sha256').update(JSON.stringify({ title, steps, effects }), 'utf8').digest('hex').slice(0, 32);
}

/**
 * Deterministic A4 effect & mismatch analysis:
 * - Card effects = union of all step/title effects (highest risk first); 'in_haus' only when nothing else applies.
 * - Missing/empty declared_effects counts as ['in_haus'] only.
 * - Mismatch = any computed class (other than 'in_haus') missing from declaredEffects. Over-declaring is not a mismatch.
 */
export function classifyPlanEffects(title: string, steps: readonly string[], declaredRaw?: unknown): PlanEffectsAnalysis {
  const titleEffects = classifyStepEffect(title, true);
  const stepEffects = steps.map(s => classifyStepEffect(s, false));
  const combined = new Set<EffectClass>([...titleEffects, ...stepEffects.flat()]);
  if (combined.size > 1) combined.delete('in_haus');
  if (combined.size === 0) combined.add('in_haus');
  const effects = sortEffects(combined);

  const declaredSet = new Set<EffectClass>();
  if (Array.isArray(declaredRaw)) {
    for (const item of declaredRaw) {
      if (typeof item === 'string' && (EFFECT_CLASSES as readonly string[]).includes(item)) {
        declaredSet.add(item as EffectClass);
      }
    }
  }
  if (declaredSet.size === 0) declaredSet.add('in_haus');
  const declaredEffects = sortEffects(declaredSet);

  const mismatches = effects.filter(e => e !== 'in_haus' && !declaredSet.has(e));
  const mismatchedSteps: number[] = [];
  stepEffects.forEach((se, idx) => {
    if (se.some(e => e !== 'in_haus' && !declaredSet.has(e))) mismatchedSteps.push(idx + 1);
  });

  return {
    effects,
    stepEffects,
    declaredEffects,
    mismatches,
    mismatchedSteps,
    hasUnknown: effects.includes('unknown'),
    planHash: computePlanHash(title, steps, effects),
  };
}
