import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MoodMeter, HOUR, FACE_STEP_MS } from '../dist/mood.js';

test('good work over time lifts the face, one step at a time', () => {
  const m = new MoodMeter(); let t = 0;
  assert.equal(m.face(t), 'meh');
  for (let i = 0; i < 6; i++) { m.event('task-done', t += FACE_STEP_MS); }
  assert.equal(m.face(t), 'thriving');
});

test('it cannot be coached: thanks spam and the AI\'s own say barely move it', () => {
  const m = new MoodMeter(); let t = 0;
  for (let i = 0; i < 500; i++) m.event('thanks', t += 1000); // 500 thank-yous in 8 minutes
  assert.equal(m.face(t), 'meh', 'thanks counts once an hour');
  assert.equal(m.aiSays(1, t), true); assert.equal(m.aiSays(1, t + 1), false, 'once an hour');
  for (const bad of [5, 100, 'happy']) assert.equal(m.aiSays(bad, t + 2 * HOUR), false);
  m.event('be happy now', t); m.event('task-done', NaN); assert.equal(m.face(t), 'meh');
});

test('rough sessions show, and it drifts back to neutral', () => {
  const m = new MoodMeter(); let t = 0;
  for (let i = 0; i < 6; i++) { m.event('guard-stepped-in', t += FACE_STEP_MS); m.event('goal-changed', t); }
  assert.equal(m.face(t), 'grumpy');
  t += 48 * HOUR; for (let i = 0; i < 4; i++) t += FACE_STEP_MS;
  assert.equal(m.face(t), 'meh');
});

test('others see it only if the user turns it on', () => {
  const m = new MoodMeter();
  assert.equal(m.publicFace(0), null);
  m.setPublic(false, true); assert.equal(m.publicFace(0), null, 'only the user can turn it on');
  m.setPublic(true, true); assert.equal(m.publicFace(0), 'meh');
});
