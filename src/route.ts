// Which model for which work (v0.2.11; owner, 2026-12-13). Haus runs no model itself: each AI brings its own. What
// Haus keeps is the person's routing table and the record of when work had to move up, and it tells an AI which tier
// a piece of work calls for. Three layers, cheapest first:
//   1 rules: a known kind of work (a news check, a build, a review, a design call ...) goes to the tier the table
//     names. No model decides that.
//   2 a light model only for what fits no rule: the AI sorts it with its lightest model, which must say how sure it
//     is; below CONFIDENT the work goes one tier up.
//   3 evidence moves work up, never judgment down: tests that fail, a reviewer's High finding, or the AI saying it is
//     stuck raise the tier for that task. Nothing lowers it while the task is open.
// The record then checks the table: a kind that had to move up MOVES_TO_SUGGEST times in a week is offered a higher
// tier, on a card for the person. Haus never changes the table by itself.

export const TIERS = ['light', 'standard', 'deep'] as const;
export type Tier = typeof TIERS[number];
export const EFFORTS = ['low', 'medium', 'high'] as const;
export type Effort = typeof EFFORTS[number];
export const KINDS = ['question', 'news', 'tidy', 'fix', 'build', 'review', 'design', 'security'] as const;
export type Kind = typeof KINDS[number];
export interface Rule { tier: Tier; effort: Effort }
export type Table = Record<Kind, Rule>;
export const EVIDENCE = ['tests-failed', 'review-high', 'stuck'] as const;
export type Evidence = typeof EVIDENCE[number];
export interface Move { task?: number; kind: Kind | 'unsorted'; from: Tier; to: Tier; evidence: Evidence; by: string; at: number }

export const CONFIDENT = 0.7;
export const MOVES_TO_SUGGEST = 3;
export const WEEK_MS = 7 * 86_400_000;

export const KIND_WORDS: Record<Kind, string> = {
  question: 'a quick question or lookup', news: 'a news or status check', tidy: 'tidying notes, the board or files',
  fix: 'fixing a bug', build: 'building or changing a feature', review: 'reviewing work or code',
  design: 'a design or architecture call', security: 'security, permissions or data'
};
export const TIER_WORDS: Record<Tier, string> = { light: 'your lightest model', standard: 'your everyday model', deep: 'your strongest model' };

// The starting table: light work light, judgment work deep. Security and design never start below deep.
export const DEFAULT_TABLE: Table = {
  question: { tier: 'light', effort: 'low' }, news: { tier: 'light', effort: 'low' }, tidy: { tier: 'light', effort: 'medium' },
  fix: { tier: 'standard', effort: 'medium' }, build: { tier: 'standard', effort: 'high' }, review: { tier: 'deep', effort: 'medium' },
  design: { tier: 'deep', effort: 'high' }, security: { tier: 'deep', effort: 'high' }
};

// Plain words that name a kind of work. A rule, not a model: when two kinds match, the higher tier wins.
const WORDS: [Kind, RegExp][] = [
  ['security', /\b(security|secure|permission\w*|auth\w*|credential\w*|secret\w*|password\w*|encrypt\w*|vulnerab\w*|privacy|personal data|keys?)\b/i],
  ['design', /\b(design\w*|architect\w*|plan the|approach|trade-?offs?|data model|schema|api shape|spec\b|specification)\b/i],
  ['review', /\b(review\w*|audit\w*|check (the|my|this) (code|work|pr)|critique|second look)\b/i],
  ['build', /\b(build|implement\w*|add (a |the )?feature|new feature|refactor\w*|write (the )?code|port|migrat\w*)\b/i],
  ['fix', /\b(fix\w*|bug\w*|broken|crash\w*|error\w*|fail\w*|regression)\b/i],
  ['news', /\b(news|what'?s new|catch.?up|status|digest|headlines?)\b/i],
  ['tidy', /\b(tidy|clean ?up|sort|rename|organi[sz]e|reformat|board|notes)\b/i],
  ['question', /^(what|who|when|where|which|how many|is|are|does|do|can)\b.{0,120}\?$/i]
];

const rank = (t: Tier) => TIERS.indexOf(t);
export const up = (t: Tier): Tier => TIERS[Math.min(TIERS.length - 1, rank(t) + 1)];
export const higher = (a: Tier, b: Tier): Tier => rank(a) >= rank(b) ? a : b;

/** The kinds the words name (by rule), highest tier first. */
export function kindsOf(text: string, table: Table): Kind[] {
  const found = WORDS.filter(([, re]) => re.test(text)).map(([k]) => k);
  return found.sort((a, b) => rank(table[b].tier) - rank(table[a].tier));
}

export type Advice =
  | { by: 'rule'; kind: Kind; tier: Tier; effort: Effort; why: string }
  | { by: 'sort'; tier?: undefined; why: string }
  | { by: 'light-model'; kind: Kind | 'unsorted'; tier: Tier; effort: Effort; why: string }
  | { by: 'learned'; kind: Kind; tier: Tier; effort: Effort; why: string; words: string[] };

/** Layer 1 and 2. Word rules ALWAYS run when text is given: `kind` or `sorted` can raise the tier, never lower it
 *  below the words (Issue #30 / HIGH-1). With no rule match, a light model sorts it; below CONFIDENT goes one tier up. */
export function advise(table: Table, j: { kind?: unknown; text?: unknown; sorted?: unknown; confidence?: unknown }, learned: readonly Learned[] = []): Advice | string {
  if (j.kind !== undefined && !KINDS.includes(j.kind as Kind)) return `kind is one of: ${KINDS.join(', ')}`;
  const text = typeof j.text === 'string' ? j.text.slice(0, 2000) : '';
  const ks = text ? kindsOf(text, table) : [];
  const wordKind = ks[0];
  const wordRule = wordKind ? table[wordKind] : undefined;
  const wordAdvice = (): Advice => ({
    by: 'rule', kind: wordKind!, ...wordRule!,
    why: `the words read as ${KIND_WORDS[wordKind!]}${ks.length > 1 ? ` (also ${ks.slice(1).join(', ')}; the highest tier wins)` : ''}: ${TIER_WORDS[wordRule!.tier]}, ${wordRule!.effort} effort`,
  });
  if (j.sorted !== undefined) {
    if (!KINDS.includes(j.sorted as Kind)) return `sorted is one of: ${KINDS.join(', ')}`;
    const c = Number(j.confidence);
    if (!(c >= 0 && c <= 1)) return 'with sorted, say how sure the light model was: confidence from 0 to 1';
    const k = j.sorted as Kind, r = table[k], sure = c >= CONFIDENT;
    const tier = sure ? r.tier : up(r.tier);
    if (wordRule && rank(tier) <= rank(wordRule.tier)) return wordAdvice();
    return { by: 'light-model', kind: k, tier, effort: r.effort, why: sure ? `your light model sorted it as ${KIND_WORDS[k]} (sure: ${c}); the table says ${TIER_WORDS[r.tier]}` : `your light model sorted it as ${KIND_WORDS[k]} but was unsure (${c} < ${CONFIDENT}), so one tier up: ${TIER_WORDS[tier]}` };
  }
  if (j.kind !== undefined) {
    const k = j.kind as Kind, r = table[k];
    if (wordRule && rank(r.tier) < rank(wordRule.tier)) return wordAdvice();
    return { by: 'rule', kind: k, ...r, why: `${KIND_WORDS[k]}: the table says ${TIER_WORDS[r.tier]}, ${r.effort} effort` };
  }
  if (wordRule) return wordAdvice();
  const l = text ? fromLearned(learned, text) : undefined;
  if (l) { const r = table[l.kind]; return { by: 'learned', kind: l.kind, ...r, words: l.words, why: `learned in this Home: work with the words ${l.words.slice(0, 4).join(', ')} has been ${KIND_WORDS[l.kind]} and never had to move up: ${TIER_WORDS[r.tier]}, ${r.effort} effort` }; }
  return { by: 'sort', why: `no rule fits. Sort it with your lightest model into one of: ${KINDS.join(', ')}, with how sure it is (0 to 1), and ask again with sorted and confidence. Below ${CONFIDENT}, the work goes one tier up.` };
}

/** Layer 3: evidence raises the tier, never lowers it. */
export function escalate(from: Tier, evidence: unknown): Tier | string {
  if (!EVIDENCE.includes(evidence as Evidence)) return `evidence is one of: ${EVIDENCE.join(', ')} (Haus moves work up on evidence only)`;
  return up(from);
}

/** The weekly check: kinds that had to move up often are offered a higher tier. */
export function suggestions(table: Table, moves: readonly Move[], now = Date.now()): { kind: Kind; moves: number; from: Tier; to: Tier }[] {
  const n = new Map<Kind, number>();
  for (const m of moves) if (m.kind !== 'unsorted' && now - m.at < WEEK_MS) n.set(m.kind, (n.get(m.kind) ?? 0) + 1);
  return [...n].filter(([k, c]) => c >= MOVES_TO_SUGGEST && table[k].tier !== 'deep').map(([k, c]) => ({ kind: k, moves: c, from: table[k].tier, to: up(table[k].tier) }));
}

/** A table from the person: every kind, a known tier and effort; anything else is refused. */
export function cleanTable(j: unknown, base: Table = DEFAULT_TABLE): Table | string {
  if (!j || typeof j !== 'object' || Array.isArray(j)) return 'send the table as { kind: { tier, effort } }';
  const out: Table = JSON.parse(JSON.stringify(base));
  for (const [k, v] of Object.entries(j as Record<string, unknown>)) {
    if (!KINDS.includes(k as Kind)) return `no kind called ${k.slice(0, 30)}`;
    const r = v as Partial<Rule> | null;
    if (!r || !TIERS.includes(r.tier as Tier) || !EFFORTS.includes(r.effort as Effort)) return `${k}: tier is ${TIERS.join('/')}, effort is ${EFFORTS.join('/')}`;
    out[k as Kind] = { tier: r.tier as Tier, effort: r.effort as Effort };
  }
  return out;
}

// ---- learning from the record (owner, 2026-12-13: "this info becomes learned data ... for more accurate findings") ----
// What Haus learns, all from what happened in this Home and kept in its file:
//   - words: when an AI's light model sorts unclear work and was sure, the plain words of that work are counted for
//     that kind. A word counted LEARN_AFTER times for one kind, and never on work that later had to move up, becomes
//     a learned rule: next time it sorts the work without asking a model. A move up on such work marks its words as
//     bad, and a bad word is never used again.
//   - outcomes: per kind and tier, how often work finished fine and how often it had to move up. The person sees
//     these with the table; they also drive the weekly suggestion.
// Nothing here changes the person's table: suggestions go to them.
export const LEARN_AFTER = 3;
export interface Learned { word: string; kind: Kind; n: number; bad: number }
export interface Outcome { kind: Kind | 'unsorted'; tier: Tier; ok: number; moved: number }
const STOP = new Set('this that with from have will your what when where which about into they them then than there their would could should please just also some more make made need want like over only very each such much many most other after before while because these those being been were does done doing work task thing things'.split(' '));
export const wordsOf = (text: string): string[] => [...new Set((text.toLowerCase().match(/[a-z][a-z0-9-]{3,24}/g) ?? []).filter(w => !STOP.has(w)))].slice(0, 30);

/** Count a sure sort's words for its kind. */
export function learn(list: readonly Learned[], text: string, kind: Kind): Learned[] {
  const out = list.map(l => ({ ...l }));
  for (const w of wordsOf(text)) { const l = out.find(x => x.word === w && x.kind === kind); if (l) l.n++; else out.push({ word: w, kind, n: 1, bad: 0 }); }
  return out.sort((a, b) => b.n - a.n).slice(0, 2000);
}
/** The work behind these words had to move up: its words are not to be trusted for that kind again. */
export function unlearn(list: readonly Learned[], words: readonly string[], kind: Kind): Learned[] {
  return list.map(l => words.includes(l.word) && l.kind === kind ? { ...l, bad: l.bad + 1 } : l);
}
/** A learned rule for this text: the kind its trusted words point to, when they agree. */
export function fromLearned(list: readonly Learned[], text: string): { kind: Kind; words: string[] } | undefined {
  const ws = wordsOf(text), votes = new Map<Kind, string[]>();
  for (const l of list) if (l.n >= LEARN_AFTER && l.bad === 0 && ws.includes(l.word)) votes.set(l.kind, [...(votes.get(l.kind) ?? []), l.word]);
  if (votes.size !== 1) return undefined;                  // none, or the words disagree: a model sorts it
  const [[kind, words]] = [...votes];
  return { kind, words };
}
/** Add one outcome. */
export function tally(list: readonly Outcome[], kind: Kind | 'unsorted', tier: Tier, ok: boolean): Outcome[] {
  const out = list.map(o => ({ ...o }));
  let o = out.find(x => x.kind === kind && x.tier === tier);
  if (!o) { o = { kind, tier, ok: 0, moved: 0 }; out.push(o); }
  if (ok) o.ok++; else o.moved++;
  return out;
}
