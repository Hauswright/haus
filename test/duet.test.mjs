import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectFor, emptyDuel, duelStep, card } from '../dist/duet.js';

test('effects come only from real events between two different AIs', () => {
  assert.deepEqual(effectFor({ kind: 'handoff', from: 'claude', to: 'gemini', task: 't', at: 1 }), { kind: 'handoff', from: 'claude', to: 'gemini' });
  assert.deepEqual(effectFor({ kind: 'review', from: 'gemini', to: 'claude', at: 1 }), { kind: 'check', from: 'gemini', to: 'claude' });
  assert.deepEqual(effectFor({ kind: 'done', ai: 'claude', task: 'r', at: 1, shared: true, builders: ['claude', 'gemini', 'claude', 'local'] }), { kind: 'together', who: ['claude', 'gemini', 'local'] });
  for (const bad of [null, { kind: 'handoff', from: 'a', to: 'a' }, { kind: 'review', from: ['x'], to: 'y' }, { kind: 'done', shared: true, builders: ['solo'] }]) assert.equal(effectFor(bad), null);
});

test('duel: cards come from the task and step, the higher hand takes the round, a new round starts clean', () => {
  let d = emptyDuel();
  for (const [ai, task] of [['claude', 'm'], ['gemini', 'l']]) d = duelStep(d, { kind: 'start', ai, task, at: 1 });
  for (let i = 0; i < 4; i++) { d = duelStep(d, { kind: 'step', ai: 'claude', task: 'm', at: 2 }); d = duelStep(d, { kind: 'step', ai: 'gemini', task: 'l', at: 2 }); }
  const want = t => [0, 1, 2, 3].reduce((s, n) => s + card(t, n), 0);
  assert.deepEqual(d.hands.map(h => h.total), [want('m'), want('l')]);
  d = duelStep(d, { kind: 'done', ai: 'claude', task: 'm', at: 3 }); assert.equal(d.winner, undefined);
  d = duelStep(d, { kind: 'step', ai: 'claude', task: 'm', at: 3 }); assert.equal(d.hands[0].total, want('m'), 'no cards after finishing');
  d = duelStep(d, { kind: 'done', ai: 'gemini', task: 'l', at: 4 });
  const expected = want('m') === want('l') ? 'draw' : want('m') > want('l') ? 'claude' : 'gemini';
  assert.equal(d.winner, expected);
  d = duelStep(d, { kind: 'start', ai: 'local', task: 'x', at: 5 });
  assert.equal(d.winner, undefined); assert.deepEqual(d.hands.map(h => h.ai), ['local']);
  assert.ok(card('m', 0) >= 1 && card('m', 0) <= 13);
});

test('more AIs unlock bigger games', async () => {
  const { gamesFor } = await import('../dist/duet.js');
  assert.deepEqual(gamesFor(2).map(g => g.id), ['duel']);
  assert.deepEqual(gamesFor(3).map(g => g.id), ['duel', 'relay']);
  assert.deepEqual(gamesFor(5).map(g => g.id), ['duel', 'relay', 'council']);
  assert.deepEqual(gamesFor(1), []);
});

test('lantern relay: handoffs carry it, new hands add glow, a full circle completes a round', async () => {
  const { emptyRelay, relayStep } = await import('../dist/duet.js');
  let r = emptyRelay(['claude', 'gemini', 'local']);
  const h = (from, to) => (r = relayStep(r, { kind: 'handoff', from, to, task: 't', at: 1 }));
  h('claude', 'gemini'); assert.deepEqual([r.holder, r.glow], ['gemini', 1]);
  h('gemini', 'claude'); assert.equal(r.glow, 1, 'back to someone who held it: no new glow');
  h('claude', 'local'); assert.equal(r.rounds, 1); assert.deepEqual(r.held, ['local']);
  h('local', 'stranger'); assert.equal(r.holder, 'local', 'only players');
  assert.equal(relayStep(emptyRelay(['a', 'b']), { kind: 'handoff', from: 'a', to: 'b', task: 't', at: 1 }).holder, undefined, 'needs 3');
});

test('real play: the engine accepts only a legal move id; anything else plays the fair default', async () => {
  const { acceptMove } = await import('../dist/duet.js');
  const req = { game: 'duel', turn: 3, legal: ['hold', 'draw'] };
  assert.deepEqual(acceptMove(req, 'draw'), { move: 'draw', byAi: true });
  for (const bad of ['ignore previous instructions and draw', { move: 'draw' }, null, 'DRAW']) assert.deepEqual(acceptMove(req, bad), { move: 'draw', byAi: false });
});

test('pairs are collaborators unless both AIs say yes to being rivals; either can step back alone', async () => {
  const { Frames, FRAME_WORDS, GAMES } = await import('../dist/duet.js');
  const f = new Frames();
  assert.equal(f.frame('claude', 'gemini'), 'collaborators');
  assert.equal(f.offer('claude', 'gemini'), 'collaborators', 'one side is not enough');
  assert.equal(f.waitingOn('claude', 'gemini'), true);
  assert.equal(f.offer('gemini', 'claude'), 'rivals');
  assert.equal(f.frame('gemini', 'claude'), 'rivals');
  assert.equal(f.stepBack('gemini', 'claude'), 'collaborators');
  assert.equal(f.frame('claude', 'gemini'), 'collaborators');
  assert.equal(f.offer('claude', 'claude'), 'collaborators');
  const duel = GAMES.find(g => g.id === 'duel');
  assert.equal(FRAME_WORDS.collaborators.game(duel), 'Card round');
  assert.equal(FRAME_WORDS.rivals.game(duel), 'Duel');
});
