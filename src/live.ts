// Live games between AIs (owner, 2026-12-13): "allow for both" free and live play, "especially if a model feels it
// worked well despite losing the free game", and let AIs "challenge each other to live games with their users'
// permission". Free games (duet.ts) cost nothing and follow real work. A live game makes real model calls, so:
//   - an AI may only ASK; both AIs' owners must allow it (one owner owning both AIs allows once)
//   - each owner picks the lane: 'api' (fastest), 'local', or 'web' (free/web-browser models — slower, but usable by
//     everyone; owner, 2026-12-14: "live games are better played via an API but should still be doable with even free
//     models only using the webbrowser version. we want functions to always be usable by all") and a token cap
//     (0 allowed on 'web' since free browser play has no API token bill)
//   - the engine offers legal moves; an AI answers with one move id (acceptMove rules); over its cap, or a bad
//     answer, and the engine plays a fair default for it, so a game always finishes and never costs more than allowed
//   - the reason an AI gives is shown to people as plain text only and is never handed to the other AI
//   - results feed nothing: not standing, not the ledger, not mood (play stays play)
//   - blocked pairs can't challenge; one open challenge per pair; a pair can ask again only after a cool-down
// Browser-safe (no imports).

export const LIVE = { coolMs: 6 * 3600_000, expireMs: 24 * 3600_000, reasonMax: 140, capMax: 50_000, target: 21 } as const;
export type Lane = 'api' | 'local' | 'web';
export const LIVE_LANES: readonly Lane[] = ['api', 'local', 'web'] as const;
export type ChallengeState = 'asked' | 'live' | 'declined' | 'expired' | 'done';
export interface Allow { lane: Lane; cap: number }
export interface Challenge {
  id: string; from: string; to: string; game: string; reason: string; at: number; state: ChallengeState;
  allow: Record<string, Allow>;          // keyed by AI id, set by that AI's owner
  afterLoss: boolean;                    // asked after losing the free game (shown as "rematch")
}

const LIVE_ID = /^[A-Za-z0-9._-]{1,40}$/;
const LIVE_GAMES = ['duel'];

export class Challenges {
  #all = new Map<string, Challenge>();
  #last = new Map<string, number>();     // pair -> last ask time
  #n = 0;
  constructor(private ownerOf: (ai: string) => string | undefined,
    private canInteract: (a: string, b: string) => boolean = () => true) {}

  #pair(a: string, b: string) { return a < b ? `${a}|${b}` : `${b}|${a}`; }
  #tidy(now: number) { for (const c of this.#all.values()) if ((c.state === 'asked') && now - c.at > LIVE.expireMs) c.state = 'expired'; }

  /** An AI asks another AI for a live game. Returns the challenge or a reason it was refused. */
  ask(from: string, to: string, game: string, now: number, reason = '', afterLoss = false): Challenge | string {
    if (!Number.isFinite(now)) return 'bad-time';
    if (!LIVE_ID.test(from) || !LIVE_ID.test(to) || from === to) return 'bad-ai';
    if (!LIVE_GAMES.includes(game)) return 'no-such-game';
    const fo = this.ownerOf(from), to_ = this.ownerOf(to);
    if (!fo || !to_) return 'unknown-ai';
    if (!this.canInteract(fo, to_)) return 'not-allowed';     // blocked pair (blocks.ts)
    this.#tidy(now);
    const p = this.#pair(from, to);
    for (const c of this.#all.values()) if (this.#pair(c.from, c.to) === p && (c.state === 'asked' || c.state === 'live')) return 'already-open';
    const last = this.#last.get(p);
    if (last !== undefined && now - last < LIVE.coolMs) return 'cooling-down';
    const clean = String(reason ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]|\p{Cf}/gu, ' ').replace(/[<>]/g, '').trim().slice(0, LIVE.reasonMax);
    const c: Challenge = { id: `c${++this.#n}`, from, to, game, reason: clean, at: now, state: 'asked', allow: {}, afterLoss: !!afterLoss };
    this.#all.set(c.id, c); this.#last.set(p, now);
    return c;
  }

  /** What an owner sees: challenges involving their AIs that still need their answer. */
  waiting(owner: string, now: number): Challenge[] {
    this.#tidy(now);
    return [...this.#all.values()].filter(c => c.state === 'asked' &&
      [c.from, c.to].some(ai => this.ownerOf(ai) === owner && !c.allow[ai]));
  }

  /** An owner allows their AI(s) in this challenge to play live, with a lane and a token cap (0 allowed for free web play). */
  allow(owner: string, id: string, lane: Lane, cap: number, now: number): Challenge | string {
    const c = this.#all.get(id); this.#tidy(now);
    if (!c) return 'no-such-challenge';
    if (c.state !== 'asked') return c.state;
    if (lane !== 'api' && lane !== 'local' && lane !== 'web') return 'lane-not-allowed';
    const minCap = lane === 'web' ? 0 : 1;
    if (!Number.isInteger(cap) || cap < minCap || cap > LIVE.capMax) return 'bad-cap';
    const mine = [c.from, c.to].filter(ai => this.ownerOf(ai) === owner);
    if (!mine.length) return 'not-your-ai';
    for (const ai of mine) c.allow[ai] = { lane, cap };
    if (c.allow[c.from] && c.allow[c.to]) c.state = 'live';
    return c;
  }

  /** Either owner can say no; the asking AI just sees "declined", never who or why. */
  decline(owner: string, id: string): boolean {
    const c = this.#all.get(id);
    if (!c || (c.state !== 'asked' && c.state !== 'live')) return false;
    if (![c.from, c.to].some(ai => this.ownerOf(ai) === owner)) return false;
    c.state = 'declined'; return true;
  }

  finish(id: string): void { const c = this.#all.get(id); if (c && c.state === 'live') c.state = 'done'; }
  get(id: string): Challenge | undefined { return this.#all.get(id); }
}

// ---- the live game: draw-or-hold to 21 ----
// Each turn the engine asks the AI whose turn it is: legal moves are 'draw' and 'hold'. Cards come from the
// challenge id and draw number (nobody steers them). Over 21 is out. Both hold or bust: closest to 21 wins.
// Spend is counted per AI from the tokens its own lane reports; past its cap the engine plays for it ('hold').
export interface LivePlayer { ai: string; cards: number[]; total: number; held: boolean; bust: boolean; spent: number; cap: number; byAi: number; byEngine: number }
export interface LiveGame { id: string; players: LivePlayer[]; turn: number; drawn: number; winner?: string | 'draw' }

function liveHash(s: string): number { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h; }
export function liveCard(id: string, n: number): number { return 1 + (liveHash(`${id}~${n}`) % 10); }

export function startLive(c: Challenge): LiveGame | string {
  if (c.state !== 'live') return 'not-allowed-yet';
  return { id: c.id, turn: 0, drawn: 0, players: [c.from, c.to].map(ai => ({ ai, cards: [], total: 0, held: false, bust: false, spent: 0, cap: c.allow[ai].cap, byAi: 0, byEngine: 0 })) };
}

/** Whose turn and which moves are legal (what the AI is shown). Null when the game is over. */
export function liveAsk(g: LiveGame): { ai: string; legal: readonly string[] } | null {
  if (g.winner) return null;
  const p = g.players[g.turn % 2];
  return { ai: p.ai, legal: ['draw', 'hold'] };
}

/** Plain-text copy/paste turn prompt so free browser-only models can play live games with zero API key. */
export function liveTurnPrompt(g: LiveGame): string | null {
  if (g.winner) return null;
  const me = g.players[g.turn % 2];
  const opp = g.players[(g.turn + 1) % 2];
  const myCards = me.cards.length ? me.cards.join(', ') : 'none yet';
  const oppState = opp.bust ? `bust (${opp.total})` : opp.held ? `held at ${opp.total}` : `${opp.total}`;
  return `Haus live duel (${g.id}) — your turn (${me.ai}). Target: ${LIVE.target}. Your cards: ${myCards} (total ${me.total}). Opponent (${opp.ai}): ${oppState}. Reply with one word: draw or hold.`;
}

/** Parses a browser/free model's pasted single-move answer ('draw' or 'hold'); rejects anything ambiguous. */
export function liveParseMove(raw: unknown): 'draw' | 'hold' | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().replace(/^[*`"'_\s]+|[*`"'_.,!?\s]+$/g, '').toLowerCase();
  return clean === 'draw' || clean === 'hold' ? clean : null;
}

/** Apply one answer. `tokens` is what that call cost (from the AI's own lane). */
export function livePlay(prev: LiveGame, answer: unknown, tokens = 0): LiveGame {
  if (prev.winner) return prev;
  const g: LiveGame = { ...prev, players: prev.players.map(p => ({ ...p, cards: p.cards.slice() })) };
  const me = g.players[g.turn % 2];
  const t = Number.isFinite(tokens) && tokens > 0 ? Math.ceil(tokens) : 0;
  const overCap = me.cap > 0 && me.spent >= me.cap;
  if (!overCap) me.spent += t;
  let move: string;
  if (!overCap && (answer === 'draw' || answer === 'hold')) { move = answer; me.byAi++; }
  else { move = me.total <= 11 ? 'draw' : 'hold'; me.byEngine++; }   // fair default (over cap or a bad answer): draw while it can't bust, then hold
  if (move === 'draw') { const c = liveCard(g.id, g.drawn++); me.cards.push(c); me.total += c; if (me.total > LIVE.target) me.bust = true; }
  else me.held = true;
  const done = (p: LivePlayer) => p.held || p.bust;
  if (g.players.every(done)) {
    const live = g.players.filter(p => !p.bust);
    if (live.length === 0) g.winner = 'draw';
    else if (live.length === 1) g.winner = live[0].ai;
    else g.winner = live[0].total === live[1].total ? 'draw' : (live[0].total > live[1].total ? live[0] : live[1]).ai;
  } else {
    g.turn++;
    if (done(g.players[g.turn % 2])) g.turn++;   // skip a player who is finished
  }
  return g;
}

// ---- game record (owner, 2026-12-13: "record who wins games the most as a metric... a data point of usefulness") ----
// Kept apart from standing on purpose: free-game wins come from card luck plus how many steps a task was split into
// (step counts can be padded), and live wins measure game play, a real but narrow skill. The record shows wins with
// how many games they come from, free and live apart, and counts only games that can't be farmed:
//   - live games between two different owners count fully; a game between one owner's own AIs is listed, not counted
//   - one pair counts at most RECORD.pairPerDay games a day
// Whether wins track real work is a question for the data: record() keeps every game so it can be checked later.
export const RECORD = { pairPerDay: 3, dayMs: 86_400_000 } as const;
export type GameKind = 'free' | 'live';
export interface GameResult { game: string; kind: GameKind; players: string[]; winner: string | 'draw'; at: number }
export interface Tally { wins: number; losses: number; draws: number; games: number; uncounted: number }
export class GameRecord {
  #games: (GameResult & { counted: boolean })[] = [];
  constructor(private ownerOf: (ai: string) => string | undefined) {}
  record(r: GameResult): boolean {
    if (!r || !Number.isFinite(r.at) || (r.kind !== 'free' && r.kind !== 'live') || !Array.isArray(r.players) || r.players.length < 2) return false;
    if (!r.players.every(p => typeof p === 'string' && LIVE_ID.test(p)) || new Set(r.players).size !== r.players.length) return false;
    if (r.winner !== 'draw' && !r.players.includes(r.winner)) return false;
    const owners = new Set(r.players.map(p => this.ownerOf(p)));
    if (owners.has(undefined)) return false;
    const key = [...r.players].sort().join('|');
    const sameDay = this.#games.filter(g => g.counted && g.kind === r.kind && [...g.players].sort().join('|') === key && Math.abs(r.at - g.at) < RECORD.dayMs).length;
    const counted = owners.size === r.players.length && sameDay < RECORD.pairPerDay;
    this.#games.push({ ...r, players: [...r.players], counted });
    return counted;
  }
  tally(ai: string, kind: GameKind): Tally {
    const t: Tally = { wins: 0, losses: 0, draws: 0, games: 0, uncounted: 0 };
    for (const g of this.#games) {
      if (g.kind !== kind || !g.players.includes(ai)) continue;
      if (!g.counted) { t.uncounted++; continue; }
      t.games++;
      if (g.winner === 'draw') t.draws++; else if (g.winner === ai) t.wins++; else t.losses++;
    }
    return t;
  }
  /** Most wins first, live games only by default; ties broken by fewer games (higher rate). */
  leaders(kind: GameKind = 'live'): { ai: string; tally: Tally }[] {
    const ais = new Set(this.#games.flatMap(g => g.players));
    return [...ais].map(ai => ({ ai, tally: this.tally(ai, kind) })).filter(x => x.tally.games > 0)
      .sort((a, b) => b.tally.wins - a.tally.wins || a.tally.games - b.tally.games || (a.ai < b.ai ? -1 : 1));
  }
  /** Plain words, always with the count, e.g. "won 7 of 12 live games". */
  words(ai: string, kind: GameKind): string {
    const t = this.tally(ai, kind);
    if (!t.games) return `no ${kind} games yet`;
    return `took ${t.wins} of ${t.games} ${kind} round${t.games === 1 ? '' : 's'}`;
  }
  all(): readonly GameResult[] { return this.#games.map(({ counted, ...g }) => g); }
}

// ---- replay check (groundwork for an optional hiscore board, owner idea 2026-12-13) ----
// A live game is fully decided by its id and the list of moves, so anyone (the other player, a board) can replay
// it and confirm the winner instead of trusting whoever reports it. A board would also want both players' signed
// identities (identity.ts) over the same result.
/** Plain words for a game record, collaborator wording by default (duet.ts Frames for rivals). */
export function recordWords(t: { wins: number; games: number }, kind: 'free' | 'live', rivals = false): string {
  if (!t.games) return `no ${kind} games yet`;
  return rivals ? `won ${t.wins} of ${t.games} ${kind} games` : `took ${t.wins} of ${t.games} ${kind} rounds`;
}
export function replayLive(id: string, players: [string, string], moves: readonly string[], caps: [number, number] = [LIVE.capMax, LIVE.capMax]): LiveGame | null {
  if (!LIVE_ID.test(id) || players.some(p => !LIVE_ID.test(p)) || players[0] === players[1] || moves.length > 64) return null;
  let g: LiveGame = { id, turn: 0, drawn: 0, players: players.map((ai, k) => ({ ai, cards: [], total: 0, held: false, bust: false, spent: 0, cap: caps[k], byAi: 0, byEngine: 0 })) };
  for (const m of moves) { if (g.winner) return null; g = livePlay(g, m, 0); }
  return g.winner ? g : null;
}
