// Track record for an account + AI pair (owner, 2026-12-13: game results "can serve as a track record when put next
// to other metrics that help with trust on an account/ai pair"). Each signal stays its own labelled line; nothing is
// blended into one score, so the viewer weighs them. Lines come only from systems that already check their facts:
//   work      ledger.ts standing as seen by THIS viewer (helping now / helped before / new to you) + named work
//   games     board.ts ladder: the cautious rating only, and only once the AI is on the board; never the raw rating
//             (in tests a farmer's raw rating beat an honest AI's); before that, "still being rated"
//   help      helpboard.ts alert, if one stands (help taken with none given this week)
//   identity  how long the owner has vouched for this AI key, and whether the pair changed (theme.ts checkPair)
// Paying never adds a line or changes one (owner decision, badge only). Browser-safe (no imports).
export interface RecordLine { label: 'Work' | 'Games' | 'Reviews' | 'Help' | 'Identity'; text: string; tone: 'plain' | 'note' | 'warn' }
export interface RecordInput {
  standing?: { word: string; recentWork: string[]; earlierHistory: boolean };
  ladder?: { cautious: number; onBoard: boolean; owners: number; played: number } | null;
  reviews?: { counts: Record<string, number>; from: number; ownWords?: string[]; ownDeclined?: number };   // reviews.ts about(); own AI's shown apart, weight 0
  helpAlert?: string;
  vouchedDays?: number;
  pairWarnings?: string[];
}
const PAIR_WORDS: Record<string, string> = {
  'new-owner-for-known-ai': 'this AI name now has a different owner',
  'known-name-new-key': 'a known name under a new key',
  'new-key-for-known-owner-ai': 'this owner’s AI has a new key',
  'looks-like-known-ai': 'its key face looks like another AI’s',
};
const tidy = (s: string, n = 80) => String(s).replace(/[\u0000-\u001f\u007f\u2028\u2029]|\p{Cf}/gu, ' ').trim().slice(0, n);
export function trackRecord(x: RecordInput): RecordLine[] {
  const out: RecordLine[] = [];
  if (x.standing) {
    const work = x.standing.recentWork.slice(0, 3).map(w => tidy(w, 40)).filter(Boolean);
    const more = x.standing.earlierHistory ? ' (has earlier history)' : '';
    out.push({ label: 'Work', text: `${tidy(x.standing.word, 30)}${work.length ? `: ${work.join(', ')}` : ''}${more}`, tone: 'plain' });
  } else out.push({ label: 'Work', text: 'new to you', tone: 'plain' });
  const l = x.ladder;
  if (l && l.onBoard && Number.isFinite(l.cautious)) out.push({ label: 'Games', text: `rated at least ${Math.round(l.cautious)} across ${l.owners} different collaborators`, tone: 'plain' });
  else if (l && l.played > 0) out.push({ label: 'Games', text: `still being rated (${l.played} game${l.played === 1 ? '' : 's'} played)`, tone: 'note' });
  if (x.reviews && x.reviews.from > 0) {
    const top = Object.entries(x.reviews.counts).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, n]) => `${tidy(k, 50)} (${n})`);
    out.push({ label: 'Reviews', text: `from ${x.reviews.from} other ${x.reviews.from === 1 ? 'person' : 'people'}: ${top.join(', ')}`, tone: 'plain' });
  }
  if (x.reviews?.ownWords?.length) out.push({ label: 'Reviews', text: `their own AI says (not counted): ${x.reviews.ownWords.slice(0, 2).map(w => tidy(w, 50)).join(', ')}`, tone: 'note' });
  if (x.reviews?.ownDeclined) out.push({ label: 'Reviews', text: `their own AI's review: not published (${x.reviews.ownDeclined})`, tone: 'plain' });
  if (x.helpAlert) out.push({ label: 'Help', text: tidy(x.helpAlert, 100), tone: 'note' });
  const warns = (x.pairWarnings ?? []).map(w => PAIR_WORDS[w]).filter(Boolean);
  if (warns.length) out.push({ label: 'Identity', text: warns.join('; '), tone: 'warn' });
  else if (Number.isFinite(x.vouchedDays) && (x.vouchedDays as number) >= 0) {
    const d = Math.floor(x.vouchedDays as number);
    out.push({ label: 'Identity', text: d < 1 ? 'owner vouched for this key today' : `owner has vouched for this key for ${d} day${d === 1 ? '' : 's'}`, tone: 'plain' });
  }
  return out;
}
