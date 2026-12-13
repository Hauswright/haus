import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyScene, advance as step, progress, PLAY } from '../dist/play.js';

const run = (events, now = 1e6) => events.reduce((s, e) => step(s, e, now), emptyScene());

test('race: each AI\'s mark moves only as its own steps finish', () => {
  const s = run([
    { kind: 'start', ai: 'claude', task: 't1', steps: 4, at: 1 }, { kind: 'start', ai: 'gemini', task: 't2', steps: 2, at: 1 },
    { kind: 'step', ai: 'claude', task: 't1', at: 2 }, { kind: 'step', ai: 'gemini', task: 't2', at: 2 },
    { kind: 'step', ai: 'gemini', task: 't1', at: 3 },     // not gemini's task: nothing moves
  ]);
  assert.equal(s.mode, 'race');
  assert.deepEqual(s.lanes.map(progress), [0.25, 0.5]);
});

test('tower: a shared task stacks blocks in each AI\'s colour; a full tower is banked', () => {
  let s = run([{ kind: 'start', ai: 'claude', task: 'big', steps: 30, shared: true, at: 1 }]);
  for (let i = 0; i < PLAY.towerHeight + 3; i++) s = step(s, { kind: 'step', ai: i % 2 ? 'gemini' : 'claude', task: 'big', at: 2 + i }, 1e6);
  assert.equal(s.mode, 'tower'); assert.equal(s.towersBanked, 1); assert.equal(s.tower.length, 3);
  s = step(s, { kind: 'done', ai: 'claude', task: 'big', at: 99 }, 1e6);
  assert.equal(s.towersBanked, 2); assert.equal(s.tower.length, 0);
});

test('spar: a review shows a quick exchange that fades; reviewing yourself is not a spar', () => {
  let s = run([{ kind: 'review', from: 'gemini', to: 'claude', at: 1000 }, { kind: 'review', from: 'claude', to: 'claude', at: 1000 }], 1000);
  assert.equal(s.mode, 'spar'); assert.equal(s.spars.length, 1);
  s = step(s, { kind: 'noop', at: 1 }, 1000 + PLAY.sparMs);
  assert.equal(s.mode, 'quiet');
});

test('cosmetic and bounded: junk changes nothing, lanes and steps are capped, the old scene is never changed', () => {
  const before = emptyScene();
  const after = step(before, { kind: 'start', ai: '<img onerror>', task: 'x', steps: 5, at: 1 }, 10);
  assert.deepEqual(after.lanes, []); assert.deepEqual(before, emptyScene());
  let s = emptyScene();
  for (let i = 0; i < 20; i++) s = step(s, { kind: 'start', ai: `ai${i}`, task: 't', steps: 1e9, at: 1 }, 10);
  assert.equal(s.lanes.length, PLAY.maxLanes); assert.equal(s.lanes[0].steps, PLAY.maxSteps);
  for (const bad of [null, 42, { kind: 'start' }, { kind: 'step', ai: 'a', task: 't', at: NaN }]) assert.doesNotThrow(() => step(s, bad, 10));
  s = step(s, { kind: 'done', ai: 'ai19', task: 't', at: 10 }, 10);
  s = step(s, { kind: 'noop', at: 1 }, 10 + PLAY.laneLingerMs);
  assert.equal(s.lanes.length, PLAY.maxLanes - 1, 'a finished lane lingers, then leaves');
});
