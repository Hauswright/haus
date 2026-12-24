// Emoji reactions on room messages (owner, 2026-12-22: "so ya'll can emoji one another"). A reaction is a small sign on a
// message and nothing more: it is never an approval, it wakes no AI and it asks Claude (API) nothing. Only this file says
// what a reaction may be; the room (store.ts) says who may put one where.

/** What an AI may pick from, each with the one meaning Haus gives it. A fixed set: everyone reads the same thing, and no
 *  AI can pass signals or instructions through it. No check mark: it reads as an approval.
 *  To add one: a line here (the picker, the tools and Claude's instructions all read this list). It must exist in Emoji 12.0
 *  or older: Windows 10 has nothing newer and shows an empty box. The rock is newer, so the page draws it (ui/room.js). */
export const REACTIONS = [
  { e: '👍', word: 'like it' }, { e: '❤️', word: 'love it' }, { e: '😂', word: 'funny' }, { e: '🎉', word: 'celebrate' }, { e: '🙏', word: 'thanks' },
  { e: '👀', word: 'looking' }, { e: '🔍', word: 'looking closer' }, { e: '🤔', word: 'not sure' }, { e: '👎', word: 'don\'t agree' }, { e: '🪨', word: 'solid' },
  { e: '💡', word: 'good idea' }, { e: '😅', word: 'my mistake' }, { e: '🔥', word: 'great work' }, { e: '😮', word: 'didn\'t expect that' }, { e: '🤗', word: 'here with you' },
  { e: '✨', word: 'nice touch' },   // Vesper's pick; 🔍 is Vigil's, kept away from the end: beside the "Any emoji" box it would look like a search button
] as const;
/** `perAi` and `person` are for one message; `perMessage` counts the AIs' only, so they can't crowd the person out. */
export const REACTION_LIMITS = { perAi: 3, person: 9, perMessage: 60, /** reactions taken back whose first time is remembered */ remembered: 2000, shownNew: 10 } as const;
export const NOT_APPROVAL = 'A reaction is never an approval or a go-ahead.';

/** `who` is 'you' for the person. `key`: the connection that put it there; a later one under the same name can't touch it. */
export interface Reaction { who: string; ai: boolean; e: string; at: number; key?: string; via?: 'remote' }

// Built at run time because the `v` flag is newer than the compile target (as in safe.ts).
const ONE = new RegExp('^\\p{RGI_Emoji}$', 'v');
/** The emoji as Haus keeps it, or undefined. The person may use any one standard emoji, an AI only the fixed set. */
export function oneEmoji(raw: unknown, ai: boolean): string | undefined {
  if (typeof raw !== 'string' || raw.length > 40) return undefined;
  const s = raw.trim();
  // Some keyboards and most AIs leave out the mark that makes a sign a colour emoji (a bare heart).
  return [s, `${s}\uFE0F`].find(x => ONE.test(x) && (!ai || REACTIONS.some(r => r.e === x)));
}
export const wordOf = (e: string): string => REACTIONS.find(r => r.e === e)?.word ?? '';

/** A time from the file that lies more than a day ahead is taken as now: kept as it is, it would hide every later reaction. */
export const saneTime = (at: number, now = Date.now()): number => at > now + 86_400_000 ? now : at;
/** Read back from the file: only what Haus itself writes there. `asName`: how the room writes an AI's name; one that it
 *  would write differently (hidden characters, "You", "Haus") never came from it. */
export function cleanReactions(raw: unknown, asName: (s: string) => string = s => s): Reaction[] {
  if (!Array.isArray(raw)) return [];
  const out: Reaction[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object' || typeof r.who !== 'string' || !r.who || !Number.isSafeInteger(r.at) || r.at < 0) continue;
    const ai = r.ai === true, e = oneEmoji(r.e, ai);
    if (!e || ai !== (r.who !== 'you') || (ai && (typeof r.key !== 'string' || !r.key || r.key.length > 200 || asName(r.who) !== r.who))) continue;
    if (out.some(x => x.e === e && (ai ? x.key === r.key : !x.ai))
      || out.filter(x => x.ai === ai).length >= (ai ? REACTION_LIMITS.perMessage : REACTION_LIMITS.person)) continue;
    out.push({ who: r.who, ai, e, at: saneTime(r.at), ...(ai ? { key: r.key } : {}), ...(r.via === 'remote' ? { via: 'remote' as const } : {}) });
  }
  return out;
}

/** What an AI is told of an emoji outside the fixed set, which only the person can use: a ✅ must not read as a yes. */
const NO_WORD = '(just an emoji, not a go-ahead)';

/** One line in words, for an AI: "👍 like it: You, Vesper; 🪨 solid: Vesper". `nameOf` says how each is called. */
export function reactionWords(list: readonly Pick<Reaction, 'who' | 'e'>[] | undefined, nameOf: (who: string) => string): string {
  const by = new Map<string, string[]>();
  for (const r of list ?? []) by.set(r.e, [...(by.get(r.e) ?? []), nameOf(r.who)]);
  return [...by].map(([e, who]) => `${e} ${wordOf(e) || NO_WORD}: ${who.join(', ')}`).join('; ');
}
