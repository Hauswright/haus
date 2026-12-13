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

test('pair of owners: at most 3 a day; ranking favours beating different owners', () => {
  const b = new Board();
  let ok = 0; for (let i = 0; i < 5; i++) if (b.submit(game(A, B, T + i), T + 10) === true) ok++;
  assert.equal(ok, BOARD.pairPerDay);
  assert.equal(b.submit(game(A, B, T + BOARD.dayMs + 1), T + BOARD.dayMs + 2), true, 'next day');
  b.submit(game(C, A, T + 5), T + 10);
  const rows = b.rows();
  for (const r of rows) assert.ok(r.ownersBeaten <= 2 && r.wins <= r.games);
  for (let k = 1; k < rows.length; k++) assert.ok(rows[k - 1].ownersBeaten >= rows[k].ownersBeaten);
});
