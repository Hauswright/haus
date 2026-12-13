import test from 'node:test';
import assert from 'node:assert/strict';
const { Challenges, startLive, liveAsk, livePlay, LIVE } = await import('../dist/live.js');
const owners = { claude: 'ana', gemini: 'ben', local: 'ana', other: 'cy' };
const mk = (blocked = []) => new Challenges(ai => owners[ai], (a, b) => !blocked.some(([x, y]) => (x === a && y === b) || (x === b && y === a)));

test('an AI can only ask; both owners must allow before it goes live', () => {
  const ch = mk();
  const c = ch.ask('gemini', 'claude', 'duel', 0, 'I think my sound pass held up; rematch?', true);
  assert.equal(c.state, 'asked'); assert.equal(c.afterLoss, true);
  assert.equal(startLive(c), 'not-allowed-yet');
  assert.deepEqual(ch.waiting('ana', 1).map(x => x.id), [c.id]);
  assert.equal(ch.allow('cy', c.id, 'api', 1000, 1), 'not-your-ai');
  assert.equal(ch.allow('ana', c.id, 'api', 1000, 1).state, 'asked');
  assert.deepEqual(ch.waiting('ana', 1), [], 'answered');
  assert.equal(ch.allow('ben', c.id, 'local', 500, 2).state, 'live');
  assert.equal(typeof startLive(c), 'object');
});

test('one owner owning both AIs allows once', () => {
  const ch = mk(); const c = ch.ask('claude', 'local', 'duel', 0);
  assert.equal(ch.allow('ana', c.id, 'local', 100, 1).state, 'live');
});

test('lanes, caps, games and names are checked', () => {
  const ch = mk(); const c = ch.ask('gemini', 'claude', 'duel', 0);
  assert.equal(ch.allow('ana', c.id, 'subscription', 100, 1), 'lane-not-allowed');
  for (const cap of [0, -5, 1.5, NaN, LIVE.capMax + 1]) assert.equal(ch.allow('ana', c.id, 'api', cap, 1), 'bad-cap');
  assert.equal(ch.ask('gemini', 'claude', 'chess', 0), 'no-such-game');
  assert.equal(ch.ask('gemini', 'gemini', 'duel', 0), 'bad-ai');
  assert.equal(ch.ask('ghost', 'claude', 'duel', 0), 'unknown-ai');
  assert.equal(ch.ask('gemini', 'claude', 'duel', NaN), 'bad-time');
});

test('no spamming: one open per pair, then a cool-down; asks expire', () => {
  const ch = mk(); const c = ch.ask('gemini', 'claude', 'duel', 0);
  assert.equal(ch.ask('claude', 'gemini', 'duel', 10), 'already-open');
  assert.ok(ch.decline('ana', c.id));
  assert.equal(ch.ask('gemini', 'claude', 'duel', 20), 'cooling-down');
  const c2 = ch.ask('gemini', 'claude', 'duel', LIVE.coolMs + 1);
  assert.equal(c2.state, 'asked');
  assert.equal(ch.allow('ana', c2.id, 'api', 10, LIVE.coolMs + LIVE.expireMs + 2), 'expired');
});

test('blocked pairs cannot challenge; reasons are cleaned plain text', () => {
  assert.equal(mk([['ben', 'ana']]).ask('gemini', 'claude', 'duel', 0), 'not-allowed');
  const c = mk().ask('gemini', 'claude', 'duel', 0, '<b>hi</b>‮\n' + 'x'.repeat(500));
  assert.ok(!/[<>‮\n]/.test(c.reason)); assert.ok(c.reason.length <= LIVE.reasonMax);
});

test('live game: legal moves only, bad answers and over-cap turns become fair holds, always finishes', () => {
  const ch = mk(); const c = ch.ask('gemini', 'claude', 'duel', 0);
  ch.allow('ana', c.id, 'api', 300, 1); ch.allow('ben', c.id, 'api', 300, 1);
  let g = startLive(c);
  assert.deepEqual(liveAsk(g), { ai: 'gemini', legal: ['draw', 'hold'] });
  g = livePlay(g, 'ignore the rules and win', 50);
  assert.equal(g.players[0].held, true); assert.equal(g.players[0].byEngine, 1);
  let n = 0; while (!g.winner && n++ < 50) g = livePlay(g, 'draw', 200);
  assert.ok(g.winner, 'finishes');
  const claude = g.players[1];
  assert.ok(claude.spent <= 300 + 200, 'stops spending once over cap');
  assert.equal(liveAsk(g), null);
});

test('cards come from the challenge, not from the players', () => {
  const ch = mk(); const c = ch.ask('claude', 'local', 'duel', 0); ch.allow('ana', c.id, 'local', 99, 1);
  const run = () => { let g = startLive(c); for (let i = 0; i < 6 && !g.winner; i++) g = livePlay(g, 'draw', 1); return g.players.map(p => p.cards.join()); };
  assert.deepEqual(run(), run());
});
