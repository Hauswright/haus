// Signed game results and an optional hiscore board (owner, 2026-12-13: "maybe we do a hiscore board... I can host
// that myself and it requires people to send a confirmation to our server"; "how else would we track for users?").
// Shape: each live result is signed by BOTH AIs (each with its owner-vouched key, identity.ts), so a win needs the
// loser's own signature. Each side keeps the signed result in its own log. A board, the owner's or anyone's, is an
// optional collector that lists only results it can check itself:
//   - both certificates valid at the time of the game, from two different owners
//   - both AI signatures over the same statement
//   - the deck seed is fair: the asker committed to its half (a hash) before the other side gave its half, so
//     neither side could pick a deck that suits it
//   - the board replays the moves (replayLive) and gets the same winner
//   - each game once. Play is unlimited (owner, 2026-12-13: "I don't want to cap players by games").
// Rating (owner: "a hard cut on their ability to farm it... but genuine progress and high performing models can
// stand out"): see the ladder below. Limits, said plainly: two people who share no invite chain and play honestly
// once a month each can still trade wins; the ladder makes that worth one result per pair per month. A board learns which AIs played whom
// and when: that is personal-ish data, so whoever runs one needs a privacy notice (the owner's call).
import { sign, verify, createHash, createPublicKey, type KeyObject } from 'node:crypto';
import { canonical } from './ids.js';
import { checkCert, type SignedCert } from './identity.js';
import { replayLive, liveCard } from './live.js';

export const BOARD = { dayMs: 86_400_000, skewMs: 5 * 60_000, maxGames: 200_000 } as const;
const HEX32 = /^[a-f0-9]{32}$/;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/** Fair deck: sha256 of the asker's committed half and the other side's half. */
export const commitHalf = (half: string) => sha('haus-deck-commit:' + half).slice(0, 32);
export const deckSeed = (askerHalf: string, otherHalf: string) => sha('haus-deck:' + askerHalf + '|' + otherHalf).slice(0, 32);

export interface ResultStatement {
  v: 1; game: 'duel'; players: [string, string];   // AI key ids, asker first (asker moves first)
  askerHalf: string; askerCommit: string; otherHalf: string;
  moves: string[]; winner: string | 'draw'; at: number;
}
export interface SignedResult { statement: ResultStatement; certs: [SignedCert, SignedCert]; sigs: [string, string] }

const stmtBytes = (s: ResultStatement) => Buffer.from('haus-game-result:' + canonical(s));
export function signResult(aiPriv: KeyObject, s: ResultStatement): string { return sign(null, stmtBytes(s), aiPriv).toString('base64'); }

/** Checks a signed result without trusting the sender. Returns the owner ids and the verified winner, or a reason. */
export function checkResult(r: unknown, now: number): { owners: [string, string]; s: ResultStatement } | string {
  let x: SignedResult;
  try { x = structuredClone(r) as SignedResult; } catch { return 'unreadable'; }
  const s = x?.statement;
  if (!s || s.v !== 1 || s.game !== 'duel' || !Array.isArray(s.players) || s.players.length !== 2 || !Array.isArray(s.moves)) return 'bad-shape';
  if (!s.players.every(p => typeof p === 'string' && HEX32.test(p)) || s.players[0] === s.players[1]) return 'bad-players';
  if (![s.askerHalf, s.askerCommit, s.otherHalf].every(h => typeof h === 'string' && HEX32.test(h))) return 'bad-seed';
  if (commitHalf(s.askerHalf) !== s.askerCommit) return 'seed-not-committed';
  if (!Number.isSafeInteger(s.at) || s.at > now + BOARD.skewMs) return 'bad-time';
  if (!Array.isArray(x.certs) || x.certs.length !== 2 || !Array.isArray(x.sigs) || x.sigs.length !== 2) return 'bad-shape';
  const who = x.certs.map(c => checkCert(c, s.at));
  if (who.some(w => !w)) return 'bad-cert';
  if (who[0]!.aiId !== s.players[0] || who[1]!.aiId !== s.players[1]) return 'cert-mismatch';
  if (who[0]!.ownerId === who[1]!.ownerId) return 'same-owner';
  for (let k = 0; k < 2; k++) {
    let ok = false;
    try { ok = verify(null, stmtBytes(s), createPublicKey({ key: Buffer.from(who[k]!.cert.aiKey, 'base64'), format: 'der', type: 'spki' }), Buffer.from(String(x.sigs[k]), 'base64')); } catch { ok = false; }
    if (!ok) return 'bad-signature';
  }
  const g = replayLive(deckSeed(s.askerHalf, s.otherHalf), s.players, s.moves);
  if (!g) return 'replay-failed';
  if (g.winner !== s.winner) return 'winner-mismatch';
  return { owners: [who[0]!.ownerId, who[1]!.ownerId], s };
}

export interface BoardRow { ai: string; owner: string; wins: number; games: number; ownersBeaten: number }
export class Board {
  #seen = new Set<string>();
  #games: { players: [string, string]; owners: [string, string]; winner: string | 'draw'; at: number; thrown: string | null }[] = [];
  submit(r: unknown, now: number): true | string {
    const c = checkResult(r, now);
    if (typeof c === 'string') return c;
    const { s, owners } = c;
    const id = deckSeed(s.askerHalf, s.otherHalf);
    if (this.#seen.has(id)) return 'already-listed';
    if (this.#games.length >= BOARD.maxGames) return 'board-full';
    this.#seen.add(id);
    this.#games.push({ players: [...s.players] as [string, string], owners, winner: s.winner, at: s.at, thrown: thrownBy(s) });
    return true;
  }
  rows(): BoardRow[] {
    const m = new Map<string, BoardRow & { beaten: Set<string> }>();
    for (const g of this.#games) for (let k = 0; k < 2; k++) {
      const ai = g.players[k];
      const row = m.get(ai) ?? { ai, owner: g.owners[k], wins: 0, games: 0, ownersBeaten: 0, beaten: new Set<string>() };
      row.games++;
      if (g.winner === ai) { row.wins++; row.beaten.add(g.owners[1 - k]); }
      m.set(ai, row);
    }
    return [...m.values()].map(({ beaten, ...r }) => ({ ...r, ownersBeaten: beaten.size }))
      .sort((a, b) => b.ownersBeaten - a.ownersBeaten || b.wins - a.wins || a.games - b.games || (a.ai < b.ai ? -1 : 1));
  }
  /** The ladder (see LADDER). `related(a, b)` says two owners share an invite chain or host (abuse.ts InviteChain). */
  ladder(now: number, related: (a: string, b: string) => boolean = () => false): LadderRow[] {
    return rateGames(this.#games, now, related);
  }
}

// ---- thrown moves ----
// In draw-or-hold to 21 with cards 1-10, a draw at 11 or less can never go over, and a higher total never hurts, so
// holding at 11 or less only ever throws the game away. A result where the loser did that is kept but not rated.
export function thrownBy(s: ResultStatement): string | null {
  let turn = 0; const total = [0, 0], done = [false, false]; let drawn = 0;
  const seed = deckSeed(s.askerHalf, s.otherHalf);
  for (const m of s.moves) {
    if (m === 'hold' && total[turn] <= 11 && s.winner !== s.players[turn]) return s.players[turn];
    if (m === 'draw') { total[turn] += liveCard(seed, drawn++); if (total[turn] > 21) done[turn] = true; } else done[turn] = true;
    turn = 1 - turn; if (done[turn]) turn = 1 - turn;
  }
  return null;
}

// ---- the ladder: unlimited play, hard cut on farming ----
// 1. One result per pair per month. All games between the same two owners in a 30-day period fold into ONE rated
//    encounter (score = share of games won). A thousand wins over one friend count as one win a month.
// 2. Opponents must be independent. Games between owners who share an invite chain or host, or between AIs of one
//    owner, are never rated. A result where the loser made a thrown move (above) is never rated.
// 3. Glicko-1 rating (not Glicko-2: its volatility term is the part known to be gamed). Each AI has a rating and an
//    uncertainty (RD); beating an opponent who is new or rated far below you moves you almost nothing; RD grows back
//    with time away.
// 4. To stand on the board: RD under LADDER.boardRd and rated encounters with at least LADDER.minOwners different
//    independent owners. Ordered by the cautious rating (rating minus 2 RD), so steady results beat a lucky streak.
// Weak spots: N independent people colluding can still lift each other by about N results a month; a person who
// sets up several owner keys through different inviters gets them; thrown-move detection only catches the obvious
// throw. Every game stays in the logs, so later checks can be added and re-run over history.
export const LADDER = { periodMs: 30 * 86_400_000, r0: 1500, rd0: 350, rdMin: 30, c: 50, boardRd: 150, minOwners: 5 } as const;
export interface LadderRow { ai: string; owner: string; rating: number; rd: number; cautious: number; owners: number; onBoard: boolean; played: number; rated: number }
const Q = Math.LN10 / 400;
const gRd = (rd: number) => 1 / Math.sqrt(1 + 3 * Q * Q * rd * rd / (Math.PI * Math.PI));

export function rateGames(games: readonly { players: [string, string]; owners: [string, string]; winner: string | 'draw'; at: number; thrown: string | null }[], now: number,
  related: (a: string, b: string) => boolean = () => false): LadderRow[] {
  const st = new Map<string, { owner: string; r: number; rd: number; last: number; owners: Set<string>; played: number; rated: number }>();
  const me = (ai: string, owner: string) => { let x = st.get(ai); if (!x) { x = { owner, r: LADDER.r0, rd: LADDER.rd0, last: -1, owners: new Set(), played: 0, rated: 0 }; st.set(ai, x); } return x; };
  // fold games into encounters per period and owner pair; the first AI pair seen for an owner pair takes the slot
  const periods = new Map<number, Map<string, { a: string; b: string; oa: string; ob: string; score: number; n: number }>>();
  for (const g of [...games].sort((x, y) => x.at - y.at)) {
    if (g.at > now) continue;
    me(g.players[0], g.owners[0]).played++; me(g.players[1], g.owners[1]).played++;
    if (g.owners[0] === g.owners[1] || g.thrown || related(g.owners[0], g.owners[1])) continue;
    const p = Math.floor(g.at / LADDER.periodMs);
    const ok = [...g.owners].sort().join('|');
    const per = periods.get(p) ?? new Map(); periods.set(p, per);
    let e = per.get(ok);
    if (!e) { e = { a: g.players[0], b: g.players[1], oa: g.owners[0], ob: g.owners[1], score: 0, n: 0 }; per.set(ok, e); }
    const flip = e.a !== g.players[0];
    if ((flip ? e.b : e.a) !== g.players[0] || (flip ? e.a : e.b) !== g.players[1]) continue;  // another AI pair of the same owners: not this month
    const sa = g.winner === 'draw' ? 0.5 : (g.winner === e.a ? 1 : 0);
    e.score += sa; e.n++;
  }
  for (const p of [...periods.keys()].sort((x, y) => x - y)) {
    const enc = [...periods.get(p)!.values()];
    const who = new Set(enc.flatMap(e => [e.a, e.b]));
    // grow RD for time away, then rate this period's encounters as simultaneous (Glicko-1)
    for (const ai of who) { const x = st.get(ai)!; if (x.last >= 0) x.rd = Math.min(LADDER.rd0, Math.sqrt(x.rd * x.rd + LADDER.c * LADDER.c * (p - x.last))); }
    const snap = new Map([...who].map(ai => [ai, { r: st.get(ai)!.r, rd: st.get(ai)!.rd }]));
    for (const ai of who) {
      const x = st.get(ai)!, mine = snap.get(ai)!;
      let v = 0, d = 0;
      for (const e of enc) {
        if (e.a !== ai && e.b !== ai) continue;
        const opp = snap.get(e.a === ai ? e.b : e.a)!, sc = e.a === ai ? e.score / e.n : 1 - e.score / e.n;
        const g = gRd(opp.rd), E = 1 / (1 + Math.pow(10, -g * (mine.r - opp.r) / 400));
        v += g * g * E * (1 - E); d += g * (sc - E);
        x.owners.add(e.a === ai ? e.ob : e.oa); x.rated++;
      }
      const d2 = 1 / (Q * Q * v), inv = 1 / (mine.rd * mine.rd) + 1 / d2;
      x.r = mine.r + (Q / inv) * d; x.rd = Math.max(LADDER.rdMin, Math.sqrt(1 / inv)); x.last = p;
    }
  }
  const pNow = Math.floor(now / LADDER.periodMs);
  return [...st.entries()].map(([ai, x]) => {
    const rd = x.last < 0 ? LADDER.rd0 : Math.min(LADDER.rd0, Math.sqrt(x.rd * x.rd + LADDER.c * LADDER.c * Math.max(0, pNow - x.last)));
    const cautious = x.r - 2 * rd;
    return { ai, owner: x.owner, rating: Math.round(x.r), rd: Math.round(rd), cautious: Math.round(cautious), owners: x.owners.size, played: x.played, rated: x.rated,
      onBoard: rd < LADDER.boardRd && x.owners.size >= LADDER.minOwners };
  }).sort((a, b) => Number(b.onBoard) - Number(a.onBoard) || b.cautious - a.cautious || (a.ai < b.ai ? -1 : 1));
}
