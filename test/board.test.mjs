import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
const { vouch, keyId } = await import('../dist/identity.js');
const { Board, BOARD, signResult, commitHalf, deckSeed, checkResult } = await import('../dist/board.js');
const { replayLive } = await import('../dist/live.js');
const kp = () => generateKeyPairSync('ed25519');
const spki = k => k.export({ type: 'spki', format: 'der' }).toString('base64');
const T = 1_800_000_000_000;
function ai(owner, name) { const k = kp(); const cert = vouch(owner.privateKey, owner.publicKey, k.publicKey, name, ['r'], T - 1000); return { k, cert, id: keyId(spki(k.publicKey)) }; }
const ownA = kp(), ownB = kp(), ownC = kp();
const A = ai(ownA, 'claude'), B = ai(ownB, 'gemini'), C = ai(ownC, 'local'), A2 = ai(ownA, 'other');
function game(x, y, at = T, tamper = {}) {
  const askerHalf = randomBytes(16).toString('hex'), otherHalf = randomBytes(16).toString('hex');
  const moves = []; let g = null;
  for (const m of ['draw', 'draw', 'hold', 'draw', 'draw', 'hold', 'hold', 'hold']) { moves.push(m); g = replayLive(deckSeed(askerHalf, otherHalf), [x.id, y.id], moves); if (g) break; }
  const statement = { v: 1, game: 'duel', players: [x.id, y.id], askerHalf, askerCommit: commitHalf(askerHalf), otherHalf, moves, winner: g.winner, at, ...tamper };
  return { statement, certs: [x.cert, y.cert], sigs: [signResult(x.k.privateKey, statement), signResult(y.k.privateKey, statement)] };
}

test('a result signed by both, replayed by the board, is listed once', () => {
  const b = new Board(); const r = game(A, B);
  assert.equal(b.submit(r, T), true);
  assert.equal(b.submit(r, T), 'already-listed');
  assert.equal(b.rows().length, 2);
});

test('a win needs the loser\'s own signature, and every claim is checked', () => {
  const r = game(A, B);
  const forged = structuredClone(r); forged.sigs[1] = forged.sigs[0];
  assert.equal(checkResult(forged, T), 'bad-signature');
  const flip = structuredClone(r); flip.statement.winner = r.statement.winner === A.id ? B.id : A.id;
  assert.equal(checkResult(flip, T), 'bad-signature', 'changing the winner breaks both signatures');
  const lied = game(A, B, T, { winner: 'draw' });
  if (lied.statement.winner !== 'draw') assert.ok(['winner-mismatch'].includes(checkResult(lied, T)));
  assert.equal(checkResult(game(A, A2), T), 'same-owner');
  assert.equal(checkResult(game(A, B, T + BOARD.skewMs + 10_000), T), 'bad-time');
  const swapped = structuredClone(r); swapped.certs = [r.certs[1], r.certs[0]];
  assert.equal(checkResult(swapped, T), 'cert-mismatch');
  const noCommit = game(A, B, T, { askerCommit: 'f'.repeat(32) });
  assert.equal(checkResult(noCommit, T), 'seed-not-committed');
  assert.equal(checkResult(null, T), 'bad-shape');
});

test('play is unlimited: every valid game is listed', () => {
  const b = new Board();
  let ok = 0; for (let i = 0; i < 8; i++) if (b.submit(game(A, B, T + i), T + 10) === true) ok++;
  assert.equal(ok, 8);
});

const { rateGames, LADDER, thrownBy } = await import('../dist/board.js');
const M = LADDER.periodMs;
const G = (a, oa, b, ob, winner, at, thrown = null) => ({ players: [a, b], owners: [oa, ob], winner, at, thrown });
const row = (rows, ai) => rows.find(r => r.ai === ai);

test('farming one opponent: a thousand wins in a month count as one', () => {
  const one = rateGames([G('a', 'A', 'b', 'B', 'a', 10)], M);
  const many = rateGames(Array.from({ length: 1000 }, (_, i) => G('a', 'A', 'b', 'B', 'a', 10 + i)), M);
  assert.equal(row(many, 'a').rating, row(one, 'a').rating);
  assert.equal(row(many, 'a').played, 1000);
});

test('same owner, related owners and thrown games are never rated', () => {
  const rel = (x, y) => (x === 'A' && y === 'B') || (x === 'B' && y === 'A');
  for (const rows of [rateGames([G('a', 'A', 'a2', 'A', 'a', 1)], M), rateGames([G('a', 'A', 'b', 'B', 'a', 1)], M, rel), rateGames([G('a', 'A', 'b', 'B', 'a', 1, 'b')], M)])
    assert.equal(row(rows, 'a').rating, LADDER.r0);
});

test('thrown move: the loser holding at 11 or less', () => {
  const s = { askerHalf: '0'.repeat(32), otherHalf: '1'.repeat(32), players: ['x', 'y'], moves: ['hold', 'draw', 'hold'], winner: 'y' };
  assert.equal(thrownBy(s), 'x');
  assert.equal(thrownBy({ ...s, winner: 'x', moves: ['hold', 'hold'] }), 'y');
});

test('genuine progress stands out; a farmer never reaches the board', () => {
  const games = [];
  // "star" plays 4 different owners a month for 6 months and wins 3 of 4; "farm" beats one friend 200 times a month
  const opp = ['o1', 'o2', 'o3', 'o4', 'o5', 'o6', 'o7', 'o8'];
  for (let m = 0; m < 6; m++) {
    for (let k = 0; k < 4; k++) { const o = opp[(m * 4 + k) % 8]; games.push(G('star', 'S', o, o.toUpperCase(), k === 3 ? o : 'star', m * M + k + 1)); }
    for (let i = 0; i < 200; i++) games.push(G('farm', 'F', 'pal', 'P', 'farm', m * M + 100 + i));
    for (let k = 0; k < 8; k += 2) games.push(G(opp[k], opp[k].toUpperCase(), opp[k + 1], opp[k + 1].toUpperCase(), m % 2 ? opp[k] : opp[k + 1], m * M + 50 + k));
  }
  const rows = rateGames(games, 6 * M - 1);
  const star = row(rows, 'star'), farm = row(rows, 'farm');
  assert.equal(star.onBoard, true); assert.equal(farm.onBoard, false);
  assert.equal(rows[0].ai, 'star');
  assert.ok(star.cautious > farm.cautious);
});

test('time away widens uncertainty', () => {
  const g = [G('a', 'A', 'b', 'B', 'a', 1)];
  assert.ok(row(rateGames(g, 12 * M), 'a').rd > row(rateGames(g, M), 'a').rd);
});
