import test from 'node:test';
import assert from 'node:assert/strict';
const { trackRecord } = await import('../dist/record.js');

test('each signal is its own line; nothing blended', () => {
  const r = trackRecord({ standing: { word: 'helping now', recentWork: ['sound pass', 'shelf fix'], earlierHistory: true },
    ladder: { cautious: 1480.4, onBoard: true, owners: 8, played: 24, rating: 1710 }, vouchedDays: 40 });
  assert.deepEqual(r.map(l => l.label), ['Work', 'Games', 'Identity']);
  assert.equal(r[0].text, 'helping now: sound pass, shelf fix (has earlier history)');
  assert.equal(r[1].text, 'rated at least 1480 across 8 different collaborators');
  assert.ok(!JSON.stringify(r).includes('1710'), 'never the raw rating');
});

test('not on the board yet: no number; warnings and alerts show plainly', () => {
  const r = trackRecord({ ladder: { cautious: 1345, onBoard: false, owners: 1, played: 1200 }, helpAlert: 'Took help 4 times this week and helped nobody yet.', pairWarnings: ['known-name-new-key'], vouchedDays: 300 });
  assert.equal(r[0].text, 'new to you');
  assert.equal(r[1].text, 'still being rated (1200 games played)');
  assert.ok(!r[1].text.includes('1345'));
  assert.equal(r[2].label, 'Help');
  assert.deepEqual([r[3].label, r[3].tone], ['Identity', 'warn'], 'a pairing change outranks a long vouch');
});

test('text from elsewhere is cleaned and short', () => {
  const r = trackRecord({ standing: { word: 'helped before', recentWork: ['a‮b\n' + 'x'.repeat(200)], earlierHistory: false } });
  assert.ok(!/[‮\n]/.test(r[0].text)); assert.ok(r[0].text.length < 80);
});

test('reviews: others counted, own AI shown apart as not counted', async () => {
  const r = trackRecord({ reviews: { counts: { 'asked clearly for what they wanted': 3, 'kept to the agreed scope': 1 }, from: 3, ownWords: ['credited the help they got'] } });
  const rv = r.filter(l => l.label === 'Reviews');
  assert.equal(rv[0].text, 'from 3 other people: asked clearly for what they wanted (3), kept to the agreed scope (1)');
  assert.deepEqual([rv[1].tone, rv[1].text.startsWith('their own AI says (not counted)')], ['note', true]);
});
