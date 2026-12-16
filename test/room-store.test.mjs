import { readStoredJson } from './_seal-helper.mjs';
// The room kept on this computer (store.ts): text is made plain, the file is written whole, a plan is decided once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = () => mkdtempSync(join(tmpdir(), 'haus-store-'));
process.env.HAUS_HOME = tmp();
const { Room, plain, aiToken, STORE } = await import('../dist/store.js');

test('text is kept plain: control characters, direction overrides and line separators are removed', () => {
  assert.equal(plain('a\u0000b\u0007c\u001b[31md', 100), 'abc[31md');
  assert.equal(plain('safe\u202Eevil\u2066x\u200B', 100), 'safeevilx', 'bidi overrides and zero-width characters');
  assert.equal(plain('one\u2028two\u2029three', 100), 'onetwothree');
  assert.equal(plain('line 1\r\nline 2\rline 3\n\ttabbed', 100), 'line 1\nline 2\nline 3\n\ttabbed', 'new lines and tabs stay');
  assert.equal(plain('  padded  ', 100), 'padded');
  assert.equal(plain('x'.repeat(50), 10), 'x'.repeat(10));
  assert.equal(plain(undefined, 10), ''); assert.equal(plain(null, 10), ''); assert.equal(plain(42, 10), '42');
  assert.equal(plain({ toString() { return '<b>obj</b>'; } }, 100), '<b>obj</b>', 'markup is only ever text');
});

test('posting: empty is refused, the person is always "you", an AI name is one clean short line', () => {
  const r = new Room(tmp());
  assert.equal(r.post('you', false, '   \u0000 '), 'empty');
  const mine = r.post('Claude', false, 'hello');
  assert.equal(mine.who, 'you'); assert.equal(mine.ai, false);
  const ai = r.post('Clau\u202Ede\nthe  second' + 'x'.repeat(80), true, 'hi');
  assert.equal(ai.ai, true); assert.ok(ai.who.startsWith('Claude the secondxxx') && ai.who.length <= 40 && !/[\n\u202E]/.test(ai.who), ai.who);
  assert.equal(r.post('', true, 'x').who, 'AI');
  assert.equal(r.post('you', false, 'y'.repeat(STORE.maxText + 500)).text.length, STORE.maxText);
  assert.deepEqual(r.messages().map(m => m.id), [1, 2, 3, 4], 'ids count up');
  assert.deepEqual(r.messages(2).map(m => m.id), [3, 4], 'since');
});

test('saved whole: the file is valid after every write, no temp file is left, and a new start reads it back', () => {
  const dir = tmp();
  const r = new Room(dir);
  for (let i = 0; i < 25; i++) {
    r.post('you', false, `message ${i}`);
    const j = readStoredJson(dir, 'room.json');
    assert.equal(j.messages.length, i + 1);
  }
  assert.deepEqual(readdirSync(dir).filter(f => f.endsWith('.tmp')), []);
  const again = new Room(dir);
  assert.equal(again.messages().length, 25); assert.equal(again.lastId(), 25);
  assert.equal(again.post('you', false, 'next').id, 26, 'ids carry on');
});

test('a damaged or foreign room file is set aside, never overwritten', () => {
  for (const bad of ['{"v":1,"messages":[{"id":1', '{"v":7,"something":"else"}', '[]']) {
    const dir = tmp();
    writeFileSync(join(dir, 'room.json'), bad);
    const r = new Room(dir);
    assert.equal(r.messages().length, 0);
    r.post('you', false, 'fresh start');
    const aside = readdirSync(dir).filter(f => f.startsWith('room.json.unreadable-'));
    assert.equal(aside.length, 1, bad);
    assert.equal(readFileSync(join(dir, aside[0]), 'utf8'), bad, 'the old bytes are kept');
    assert.equal(readStoredJson(dir, 'room.json').messages.length, 1);
  }
});

test('a plan needs a title and 1 to 20 real steps, and is cleaned like any text', () => {
  const r = new Room(tmp());
  assert.equal(typeof r.propose('Claude', '', ['a']), 'string');
  assert.equal(typeof r.propose('Claude', 'T', []), 'string');
  assert.equal(typeof r.propose('Claude', 'T', 'not a list'), 'string');
  assert.equal(typeof r.propose('Claude', 'T', Array(STORE.maxSteps + 1).fill('s')), 'string');
  assert.equal(typeof r.propose('Claude', 'T', ['\u0000', '  ']), 'string', 'steps that clean to nothing');
  const p = r.propose('Claude', 'Tidy\u202E up', ['one\u0007', 'x'.repeat(1000)]);
  assert.match(p.id, /^[a-f0-9]{12}$/); assert.equal(p.state, 'waiting'); assert.equal(p.title, 'Tidy up');
  assert.deepEqual(p.steps, ['one', 'x'.repeat(STORE.maxStep)]);
  const m = r.messages().at(-1);
  assert.equal(m.plan, p.id); assert.equal(m.ai, true);
});

test('a plan is decided once', () => {
  const dir = tmp();
  const r = new Room(dir);
  const a = r.propose('Claude', 'A', ['s']), b = r.propose('Claude', 'B', ['s']);
  assert.equal(r.decide('000000000000', true), 'no such plan');
  assert.equal(r.decide(a.id, true, undefined, { planHash: a.planHash }).state, 'signed');
  assert.equal(r.decide(a.id, false), 'already signed'); assert.equal(r.decide(a.id, true), 'already signed');
  assert.equal(r.plan(a.id).state, 'signed');
  assert.equal(r.decide(b.id, false).state, 'declined');
  assert.equal(r.decide(b.id, true), 'already declined');
  const again = new Room(dir);
  assert.equal(again.plan(a.id).state, 'signed', 'kept across a restart');
  assert.equal(again.decide(a.id, false), 'already signed');
  assert.ok(again.plan(a.id).decidedAt >= a.at);
});

test('listeners hear messages, plans and the pause; the pause is kept across a restart', () => {
  const dir = tmp();
  const r = new Room(dir);
  const heard = [];
  const off = r.on(e => heard.push(e.kind));
  r.post('you', false, 'hi'); const p = r.propose('Claude', 'P', ['s']); r.decide(p.id, true, undefined, { planHash: p.planHash });
  assert.equal(r.paused(), false);
  r.setPaused(true); r.setPaused(true);
  // v0.2.10: the person's decision is also a line in the room (written by Haus), so the AIs hear of it
  assert.deepEqual(heard, ['message', 'message', 'plan', 'plan', 'message', 'pause'], 'a repeated pause is not a new event');
  off(); r.post('you', false, 'unheard'); assert.equal(heard.length, 6);
  assert.equal(new Room(dir).paused(), true);
  r.setPaused(false); assert.equal(new Room(dir).paused(), false);
  assert.deepEqual(r.counts(), { messages: 4, plans: 1, waiting: 0, tasks: 0, notebooks: 0, asks: 0, asksWaiting: 0, drafts: 0, draftsWaiting: 0, autoSigned: 0, friction: 0 });
  const copy = r.export(); copy.messages[0].text = 'changed';
  assert.equal(r.messages()[0].text, 'hi', 'the export is a copy');
});

test('the AI secret: 64 hex characters, the same each time, made anew if the file is damaged', () => {
  const dir = tmp();
  const t = aiToken(dir);
  assert.match(t, /^[a-f0-9]{64}$/); assert.equal(aiToken(dir), t);
  assert.ok(existsSync(join(dir, 'ai-token')));
  writeFileSync(join(dir, 'ai-token'), 'short');
  const t2 = aiToken(dir);
  assert.match(t2, /^[a-f0-9]{64}$/); assert.notEqual(t2, t);
  assert.notEqual(aiToken(tmp()), t2, 'each Home has its own');
});
