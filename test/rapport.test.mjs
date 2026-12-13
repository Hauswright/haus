import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RapportBook, MIN_GAP_MS } from '../dist/rapport.js';

const owners = { 'ai:ana-helper': 'ana', 'ai:bo-helper': 'bo' };
const book = () => new RapportBook(ai => owners[ai]);

test('an AI writes notes only about its own user, as a three-step signal with plain observations', () => {
  const b = book();
  const n = b.write('ai:ana-helper', 'ana', 'sound check', 'some-friction', ['The goal changed four times in this task.'], 0);
  assert.equal(n.signal, 'some-friction');
  assert.throws(() => b.write('ai:ana-helper', 'bo', 't', 'struggling', ['x'], MIN_GAP_MS), /own user/);
  assert.throws(() => b.write('ai:nobody', 'ana', 't', 'struggling', ['x'], MIN_GAP_MS), /own user/);
  for (const bad of [7, 'happy', 'score:1', null]) assert.throws(() => b.write('ai:ana-helper', 'ana', 't', bad, ['x'], MIN_GAP_MS * 2), /signal/);
  for (const obs of [[], ['x'.repeat(201)], Array(6).fill('x'), [' '], 'text', [{}]]) assert.throws(() => b.write('ai:ana-helper', 'ana', 't', 'going-well', obs, MIN_GAP_MS * 3));
});

test('notes are private to the user unless they share one; nobody else can share or read them', () => {
  const b = book();
  const n = b.write('ai:ana-helper', 'ana', 't', 'struggling', ['Three messages used insults.'], 0);
  assert.equal(b.read('ana').length, 1);
  assert.equal(b.read('root').length, 0, 'not even a room admin');
  assert.equal(b.read('ai:ana-helper').length, 0, 'the AI cannot read back the store');
  assert.throws(() => b.share('root', n.id, 'root'), /about/);
  assert.ok(b.share('ana', n.id, 'root')); assert.equal(b.read('root').length, 1);
  assert.ok(b.unshare('ana', n.id, 'root')); assert.equal(b.read('root').length, 0);
  const copy = b.read('ana')[0]; copy.signal = 'going-well'; copy.observations.push('edited');
  assert.equal(b.read('ana')[0].signal, 'struggling', 'what read returns is a copy');
});

test('notes, not a stream: at most one per AI per 10 minutes', () => {
  const b = book();
  b.write('ai:ana-helper', 'ana', 't', 'going-well', ['Clear goal, thanks given.'], 0);
  assert.throws(() => b.write('ai:ana-helper', 'ana', 't', 'going-well', ['again'], MIN_GAP_MS - 1), /10 minutes/);
  assert.ok(b.write('ai:ana-helper', 'ana', 't', 'going-well', ['again'], MIN_GAP_MS));
  assert.ok(b.write('ai:bo-helper', 'bo', 't', 'going-well', ['other AI unaffected'], 1));
});
