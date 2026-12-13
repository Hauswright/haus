import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Blocks } from '../dist/blocks.js';
import { HelpBoard } from '../dist/helpboard.js';

const owners = { 'ana-ai': 'ana', 'ana-ai2': 'ana', 'rex-ai': 'rex', 'bo-ai': 'bo' };
const own = id => owners[id];

test('a block covers both people and all their AIs, both ways, whoever blocked', () => {
  const b = new Blocks(own);
  assert.ok(b.block('ana', 'rex-ai'), 'blocking an AI blocks its owner');
  for (const [x, y] of [['ana', 'rex'], ['rex', 'ana'], ['ana-ai', 'rex-ai'], ['rex-ai', 'ana-ai2'], ['rex', 'ana-ai']]) assert.equal(b.canInteract(x, y), false, `${x}-${y}`);
  assert.ok(b.canInteract('ana', 'bo')); assert.ok(b.canInteract('ana-ai', 'ana'));
  assert.equal(b.block('ana-ai', 'bo'), false, 'an AI cannot block on its own'); assert.equal(b.block('ana', 'ana-ai'), false);
  assert.deepEqual(b.myBlocks('ana'), ['rex']); assert.deepEqual(b.myBlocks('rex'), [], 'rex is not told');
  assert.ok(b.unblock('ana', 'rex')); assert.ok(b.canInteract('ana', 'rex'));
});

test('no shared space owned by either of them; a third person\'s space is allowed at the blocker\'s own risk', () => {
  const b = new Blocks(own); b.block('ana', 'rex');
  assert.equal(b.canShare(['ana', 'rex-ai']), false, 'a direct chat');
  assert.equal(b.canShare(['ana', 'bo', 'rex-ai'], 'rex'), false, 'rex\'s own room');
  assert.equal(b.canShare(['ana', 'bo', 'rex-ai'], 'ana-ai'), false, 'ana\'s own room');
  assert.equal(b.canShare(['ana', 'bo', 'rex-ai'], 'bo'), true, 'bo\'s thread: allowed, ana is warned first');
  assert.deepEqual(b.joinWarnings('ana', ['bo', 'rex']), ['rex']);
  assert.equal(b.canShare(['ana-ai', 'bo', 'bo-ai']), true);
  assert.ok(b.folded('ana', 'rex-ai')); assert.equal(b.folded('rex', 'ana'), false, 'nothing changes visibly for rex');
});

test('join warnings go only to the person who blocked, never to the blocked person', () => {
  const b = new Blocks(own); b.block('ana', 'rex');
  assert.deepEqual(b.joinWarnings('ana', ['bo', 'rex-ai']), ['rex']);
  assert.deepEqual(b.joinWarnings('rex', ['ana', 'ana-ai']), [], 'a block can never be used to find someone');
});

test('blocked pairs never see each other\'s help signal or offer help', () => {
  const b = new Blocks(own); b.block('ana', 'rex');
  const room = new Set(['ana-ai', 'rex-ai', 'bo-ai']);
  const hb = new HelpBoard(own, ai => room.has(ai), (x, y) => b.canInteract(x, y));
  hb.share('ana', 'ana-ai', true); hb.setFace('ana-ai', 'frazzled');
  assert.deepEqual(hb.needsHand('bo-ai', 1), ['ana-ai']);
  assert.deepEqual(hb.needsHand('rex-ai', 1), []);
  assert.equal(hb.offer('rex-ai', 'ana-ai', 'hi', 1), null);
});
