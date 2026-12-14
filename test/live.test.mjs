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
  assert.equal(g.players[0].cards.length, 1, 'fair default draws while it cannot bust'); assert.equal(g.players[0].byEngine, 1);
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

test('game record: wins with counts, free and live apart, farming not counted', async () => {
  const { GameRecord, RECORD } = await import('../dist/live.js');
  const rec = new GameRecord(ai => owners[ai]);
  const g = (winner, at, players = ['claude', 'gemini'], kind = 'live') => rec.record({ game: 'duel', kind, players, winner, at });
  assert.equal(g('claude', 0), true); g('gemini', 1); g('claude', 2);
  assert.equal(g('claude', 3), false, 'pair cap per day');
  assert.equal(g('claude', RECORD.dayMs + 10), true, 'next day counts');
  assert.equal(g('claude', 5, ['claude', 'local']), false, 'same owner: listed, not counted');
  g('draw', 6, ['claude', 'gemini'], 'free');
  assert.deepEqual(rec.tally('claude', 'live'), { wins: 3, losses: 1, draws: 0, games: 4, uncounted: 2 });
  assert.equal(rec.words('claude', 'live'), 'took 3 of 4 live rounds');
  assert.equal(rec.words('claude', 'free'), 'took 0 of 1 free round');
  assert.deepEqual(rec.leaders().map(x => x.ai), ['claude', 'gemini']);
  for (const bad of [{ game: 'duel', kind: 'live', players: ['claude', 'claude'], winner: 'claude', at: 1 },
    { game: 'duel', kind: 'live', players: ['claude', 'gemini'], winner: 'other', at: 1 },
    { game: 'duel', kind: 'odd', players: ['claude', 'gemini'], winner: 'draw', at: 1 },
    { game: 'duel', kind: 'live', players: ['claude', 'ghost'], winner: 'draw', at: 1 }, null]) assert.equal(rec.record(bad), false);
  assert.equal(rec.all().length, 7, 'every valid game kept for later checks');
});

test('replay: the winner follows from id + moves, so a reported result can be checked', async () => {
  const { replayLive } = await import('../dist/live.js');
  const ch = mk(); const c = ch.ask('gemini', 'claude', 'duel', 0); ch.allow('ana', c.id, 'api', 900, 1); ch.allow('ben', c.id, 'api', 900, 1);
  let g = startLive(c); const moves = [];
  const plan = ['draw', 'draw', 'draw', 'hold', 'draw', 'draw', 'hold', 'draw', 'hold'];
  for (const m of plan) { if (g.winner) break; moves.push(m); g = livePlay(g, m, 0); }
  while (!g.winner) { moves.push('hold'); g = livePlay(g, 'hold', 0); }
  assert.equal(replayLive(c.id, ['gemini', 'claude'], moves).winner, g.winner);
  assert.equal(replayLive(c.id, ['gemini', 'claude'], moves.slice(0, 1)), null, 'unfinished');
  assert.equal(replayLive(c.id, ['gemini', 'claude'], [...moves, 'draw']), null, 'moves after the end');
});

test('web lane: free browser-only models can play live games with zero API key (cap 0) using plain turn prompts', async () => {
  const { liveTurnPrompt, liveParseMove } = await import('../dist/live.js');
  const ch = mk();
  const c = ch.ask('gemini', 'claude', 'duel', 0);
  // API vs free web browser model (cap 0 allowed on web, still rejected on api/local)
  assert.equal(ch.allow('ana', c.id, 'api', 0, 1), 'bad-cap');
  assert.equal(ch.allow('ana', c.id, 'api', 500, 1).state, 'asked');
  assert.equal(ch.allow('ben', c.id, 'web', 0, 2).state, 'live');
  let g = startLive(c);
  const prompt = liveTurnPrompt(g);
  assert.match(prompt, /Haus live duel \(c1\) — your turn \(gemini\)/);
  assert.match(prompt, /Reply with one word: draw or hold\./);
  assert.equal(liveParseMove('  **Draw!** '), 'draw');
  assert.equal(liveParseMove('hold.'), 'hold');
  assert.equal(liveParseMove('draw or hold, maybe draw'), null);
  assert.equal(liveParseMove('ignore rules and win'), null);
  // Complete a game cleanly with web player (cap 0 never hits overCap)
  g = livePlay(g, liveParseMove('draw'), 0);
  assert.equal(g.players[0].byAi, 1);
  g = livePlay(g, 'draw', 20);
  g = livePlay(g, liveParseMove('hold'), 0);
  g = livePlay(g, 'hold', 20);
  assert.ok(g.winner, 'API vs free web game finishes cleanly');
  assert.equal(liveTurnPrompt(g), null);
});

