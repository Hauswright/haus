import test from 'node:test';
import assert from 'node:assert/strict';
const { Reviews, REVIEWS } = await import('../dist/reviews.js');
const owners = { claude: 'ana', gemini: 'ben', local: 'cy', mine: 'dee' };
const tasks = { t1: { people: ['ana', 'dee'], endedAt: 100 }, t2: { people: ['ben', 'dee'], endedAt: 100 }, t3: { people: ['ana', 'dee'], endedAt: 100 } };
const mk = (extra = {}) => new Reviews({ ownerOf: a => owners[a], sharedTask: (t, a, b) => tasks[t] && tasks[t].people.includes(a) && tasks[t].people.includes(b) ? { endedAt: tasks[t].endedAt } : null, ...extra });
const W = REVIEWS.windowMs;

test('own AI: opt-in, labelled, counts for 0, no co-sign or reply', () => {
  const r = mk();
  const own = r.draft('mine', 'dee', 't1', ['clearAsk', 'creditGiven'], 'great to work with', 200);
  assert.equal(own.own, true);
  assert.equal(r.about('dee', 300).reviews.length, 0, 'hidden until the person publishes it');
  assert.equal(r.decideOwn('ana', own.id, true), false); assert.ok(r.decideOwn('dee', own.id, true));
  assert.equal(r.decideOwn('dee', own.id, false), false, 'decided once');
  assert.equal(r.withdraw('dee', own.id), false, 'the person cannot delete it either');
  assert.equal(r.draft('mine', 'dee', 't1', ['clearAsk'], '', 201), 'already-reviewed');
  const v = r.about('dee', 300);
  assert.equal(v.reviews.length, 1); assert.equal(v.reviews[0].own, true);
  assert.deepEqual(v.counts, {}); assert.equal(v.from, 0);
  assert.equal(r.cosign('dee', own.id), false); assert.equal(r.reply('dee', own.id, 'thanks', 300), false);
  const o = r.draft('claude', 'dee', 't1', ['clearAsk'], '', 200); r.cosign('ana', o.id);
  assert.equal(r.about('dee', 100 + W).counts.clearAsk, 1, 'only the other person\'s review counts');
});

test('only another person\'s AI that worked with them', () => {
  const r = mk();
  assert.equal(r.draft('local', 'dee', 't1', ['clearAsk'], '', 200), 'no-shared-task');
  assert.equal(r.draft('claude', 'dee', 't1', ['clearAsk'], '', 50), 'task-not-ended');
  assert.equal(r.draft('claude', 'dee', 't1', ['made-up'], '', 200), 'bad-statements');
  assert.equal(r.draft('claude', 'dee', 't1', ['scopeKept', 'scopeChanged'], '', 200), 'bad-statements');
  assert.equal(typeof r.draft('claude', 'dee', 't1', ['clearAsk'], 'good brief', 200), 'object');
  assert.equal(r.draft('claude', 'dee', 't1', ['answered'], '', 201), 'already-reviewed');
});

test('needs the human\'s co-sign; sealed until both sides are in or the window passes', () => {
  const r = mk();
  const a = r.draft('claude', 'dee', 't1', ['clearAsk'], '', 200);
  assert.equal(r.about('dee', 10 * W).reviews.length, 0, 'unsigned never shows');
  assert.equal(r.cosign('ben', a.id), false); assert.ok(r.cosign('ana', a.id));
  assert.equal(r.about('dee', 300).reviews.length, 0, 'sealed');
  const b = r.draft('mine', 'ana', 't1', ['answered'], '', 210); r.cosign('dee', b.id);
  assert.equal(r.about('dee', 300).reviews.length, 1, 'both in: both show');
  assert.equal(r.about('ana', 300).reviews.length, 1);
  const c = r.draft('gemini', 'dee', 't2', ['leftUnfinished'], '', 200); r.cosign('ben', c.id);
  assert.equal(r.about('dee', 100 + W - 1).reviews.length, 1);
  assert.equal(r.about('dee', 100 + W).reviews.length, 2, 'window passed');
});

test('one reply from the person reviewed, only once visible; text is cleaned', () => {
  const r = mk(); const a = r.draft('claude', 'dee', 't1', ['scopeChanged'], 'x<b>‮', 200); r.cosign('ana', a.id);
  assert.equal(r.reply('dee', a.id, 'agreed with them', 300), false, 'still sealed');
  assert.ok(r.reply('dee', a.id, 'we agreed the change on day 2\n', 100 + W));
  assert.equal(r.reply('dee', a.id, 'again', 100 + W), false);
  assert.equal(r.reply('ana', a.id, 'not mine', 100 + W), false);
  const v = r.about('dee', 100 + W).reviews[0];
  assert.ok(!/[<>‮\n]/.test(v.note + v.reply));
});

test('blocked, related or held reviewers count for nothing; one per reviewer-owner per month in counts', () => {
  assert.equal(mk({ canInteract: () => false }).draft('claude', 'dee', 't1', ['clearAsk'], '', 200), 'not-allowed');
  assert.equal(mk({ related: () => true }).draft('claude', 'dee', 't1', ['clearAsk'], '', 200), 'related');
  const r = mk();
  for (const t of ['t1', 't3']) { const x = r.draft('claude', 'dee', t, ['clearAsk'], '', 200); r.cosign('ana', x.id); }
  const v = r.about('dee', 100 + W);
  assert.equal(v.reviews.length, 2, 'both readable'); assert.equal(v.counts.clearAsk, 1); assert.equal(v.from, 1);
  const h = mk({ held: o => o === 'ana' }); const y = h.draft('claude', 'dee', 't1', ['clearAsk'], '', 200); h.cosign('ana', y.id);
  assert.equal(h.about('dee', 100 + W).reviews.length, 0);
});

test('safer: the public sees no task, no note, only the month; the note is the person\'s to delete; others\' reviews can\'t be hidden', () => {
  const r = mk(); const a = r.draft('claude', 'dee', 't1', ['scopeChanged'], 'the shader rewrite for her game', 200); r.cosign('ana', a.id);
  const pub = r.about('dee', 100 + W).reviews[0];
  assert.deepEqual(Object.keys(pub).sort(), ['byAi', 'byOwner', 'history', 'id', 'month', 'own', 'stamped', 'statements', 'v']);
  assert.ok(!JSON.stringify(pub).includes('shader') && !JSON.stringify(pub).includes('t1'));
  assert.equal(r.notesFor('dee', 100 + W)[0].note, 'the shader rewrite for her game');
  assert.equal(r.notesFor('ana', 100 + W).length, 0);
  assert.ok(r.deleteNote('dee', a.id)); assert.equal(r.notesFor('dee', 100 + W).length, 0);
  assert.equal(r.about('dee', 100 + W).reviews.length, 1, 'the review itself stays');
  assert.equal(r.withdraw('dee', a.id), false, 'only its writer can withdraw it');
});

test('own AI review declined: stays unpublished, and the decline is on record', () => {
  const r = mk(); const own = r.draft('mine', 'dee', 't1', ['scopeChanged'], '', 200);
  assert.ok(r.decideOwn('dee', own.id, false));
  const v = r.about('dee', 300);
  assert.equal(v.reviews.length, 0); assert.equal(v.ownDeclined, 1);
  assert.equal(r.draft('mine', 'dee', 't1', ['clearAsk'], '', 201), 'already-reviewed', 'no redraft for the same task');
});

test('rewrites are stamped and dated; earlier versions stay on record', () => {
  const D = 86_400_000, T0 = 20 * D;
  const r = mk(); const own = r.draft('mine', 'dee', 't1', ['scopeChanged'], '', T0);
  r.decideOwn('dee', own.id, false);
  r.revise('mine', own.id, ['scopeKept'], '', T0 + D); r.decideOwn('dee', own.id, false);
  r.revise('mine', own.id, ['scopeKept', 'clearAsk'], '', T0 + 2 * D); r.decideOwn('dee', own.id, true);
  const v = r.about('dee', T0 + 3 * D);
  assert.equal(v.reviews.length, 1);
  const pub = v.reviews[0];
  assert.equal(pub.v, 3); assert.equal(pub.stamped, new Date(T0 + 2 * D).toISOString().slice(0, 10));
  assert.deepEqual(pub.history.map(h => h.state), ['declined', 'declined']);
  assert.deepEqual(pub.history[0].statements, [], 'declined words stay hidden; the fact and date show');
  assert.equal(v.ownDeclined, 2);
  assert.equal(r.revise('claude', own.id, ['clearAsk'], '', T0), 'not-yours');
  // others' review: a rewrite needs the human's co-sign again; the shown version stays readable in history
  const o = r.draft('claude', 'dee', 't1', ['clearAsk'], '', T0); r.cosign('ana', o.id);
  r.revise('claude', o.id, ['leftUnfinished'], '', T0 + 20 * D);
  let w = r.about('dee', T0 + 30 * D).reviews.find(x => x.byAi === 'claude');
  assert.equal(w, undefined, 'new version waits for its co-sign');
  r.cosign('ana', o.id);
  w = r.about('dee', T0 + 30 * D).reviews.find(x => x.byAi === 'claude');
  assert.deepEqual(w.history[0], { v: 1, statements: ['clearAsk'], stamped: new Date(T0).toISOString().slice(0, 10), state: 'shown' });
});
