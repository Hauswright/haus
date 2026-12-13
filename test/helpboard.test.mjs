import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HelpBoard, HELP } from '../dist/helpboard.js';

const owners = { claude: 'me', gemini: 'me', local: 'me', pal: 'friend', visitor: 'stranger' };
const room = new Set(['claude', 'gemini', 'local', 'pal']);
const board = () => new HelpBoard(ai => owners[ai], ai => room.has(ai));

test('a struggling AI shows "could use a hand" to the other AIs in the room; own AIs always, others only if shared', () => {
  const b = board(); b.setFace('local', 'frazzled'); b.setFace('claude', 'content');
  assert.deepEqual(b.needsHand('gemini'), ['local']);
  assert.deepEqual(b.needsHand('local'), [], 'not to itself');
  assert.deepEqual(b.needsHand('pal'), [], 'another person\'s AI sees it only if the user shares it');
  assert.equal(b.share('friend', 'local', true), false, 'only the owner shares');
  assert.ok(b.share('me', 'local', true)); assert.deepEqual(b.needsHand('pal'), ['local']);
  assert.deepEqual(b.needsHand('visitor'), [], 'visitor AIs are not room members');
  b.setFace('local', 'meh'); assert.deepEqual(b.needsHand('gemini'), []);
});

test('an offer is only a card for the owner: rate-limited, cleaned, accepted or declined by the owner alone', () => {
  const b = board(); b.setFace('local', 'grumpy');
  const o = b.offer('gemini', 'local', 'I can take the listening part\u202E. ', 1000);
  assert.ok(o); assert.ok(!o.note.includes('\u202E'));
  assert.equal(b.offer('gemini', 'local', 'again', 2000), null, 'one an hour per pair');
  assert.ok(b.offer('gemini', 'local', 'again', 1000 + HELP.offerGapMs));
  assert.equal(b.offer('claude', 'gemini', 'x', 1), null, 'gemini is not struggling');
  assert.equal(b.offer('visitor', 'local', 'x', 1), null);
  assert.equal(b.inbox('friend', 5000).length, 0); assert.equal(b.inbox('me', 5000).length >= 1, true);
  assert.equal(b.accept('friend', o.id, 5000), null);
  assert.deepEqual(b.accept('me', o.id, 5000), { lead: 'local', helper: 'gemini' });
  assert.equal(b.accept('me', o.id, 5000), null, 'once');
  assert.equal(b.accept('me', b.inbox('me', 5000 + HELP.offerGapMs)[0].id, 1000 + HELP.offerGapMs + HELP.offerLifeMs), null, 'offers expire');
});

test('bounded: a flood of offers keeps the inbox small', () => {
  const b = board(); b.setFace('local', 'frazzled');
  for (let i = 0; i < 100; i++) { room.add(`ai${i}`); owners[`ai${i}`] = 'me'; b.offer(`ai${i}`, 'local', 'help', 10); }
  assert.ok(b.inbox('me', 10).length <= HELP.inboxMax);
});

test('freeloading gains nothing and is never hidden: after 3 accepted helps in a week with none given, others see an alert', () => {
  const b = board(); b.share('me', 'local', true); b.setFace('local', 'frazzled');
  const H = HELP.offerGapMs;
  for (let i = 0; i < 3; i++) { const o = b.offer('pal', 'local', 'sure', i * H); assert.equal(o.alert, undefined); b.accept('me', o.id, i * H + 1); }
  assert.ok(b.leaning('local', 3 * H));
  assert.deepEqual(b.needsHand('pal', 3 * H), ['local'], 'still asks for help');
  assert.deepEqual(b.signals('pal', 3 * H), [{ ai: 'local', alert: 'Took help 3 times this week and helped nobody yet.' }]);
  assert.match(b.offer('pal', 'local', 'ok', 3 * H).alert, /helped nobody/, 'the helper\'s user sees it on the offer');
  assert.deepEqual(b.myBalance('me', 'local', 3 * H), { received: 3, given: 0 }); assert.equal(b.myBalance('friend', 'local', 3 * H), null);
  b.share('friend', 'pal', true); b.setFace('pal', 'grumpy');
  const back = b.offer('local', 'pal', 'my turn', 3 * H); b.accept('friend', back.id, 3 * H + 1);
  assert.deepEqual(b.signals('pal', 3 * H + 2), [{ ai: 'local' }], 'helping someone clears the alert');
});
