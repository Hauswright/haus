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
//   - each game once; at most BOARD.pairPerDay games a day per pair of owners
// Ranking: by how many different owners' AIs you have beaten, then wins. Raw wins against one friend don't climb.
// Limits, said plainly: two real people (or one person with two owner keys) can still agree to throw games; the
// distinct-owner ranking and the pair cap make that slow, not impossible. A board learns which AIs played whom
// and when: that is personal-ish data, so whoever runs one needs a privacy notice (the owner's call).
import { sign, verify, createHash, createPublicKey, type KeyObject } from 'node:crypto';
import { canonical } from './ids.js';
import { checkCert, type SignedCert } from './identity.js';
import { replayLive } from './live.js';

export const BOARD = { pairPerDay: 3, dayMs: 86_400_000, skewMs: 5 * 60_000, maxGames: 200_000 } as const;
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
  #games: { players: [string, string]; owners: [string, string]; winner: string | 'draw'; at: number }[] = [];
  submit(r: unknown, now: number): true | string {
    const c = checkResult(r, now);
    if (typeof c === 'string') return c;
    const { s, owners } = c;
    const id = deckSeed(s.askerHalf, s.otherHalf);
    if (this.#seen.has(id)) return 'already-listed';
    if (this.#games.length >= BOARD.maxGames) return 'board-full';
    const pk = [...owners].sort().join('|');
    const today = this.#games.filter(g => [...g.owners].sort().join('|') === pk && Math.abs(g.at - s.at) < BOARD.dayMs).length;
    if (today >= BOARD.pairPerDay) return 'pair-limit';
    this.#seen.add(id);
    this.#games.push({ players: [...s.players] as [string, string], owners, winner: s.winner, at: s.at });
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
}
