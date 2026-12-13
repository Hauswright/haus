// Every combination, not samples: the policy's inputs are a small finite table, so a machine can check all of them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide, PROTECTED, OWN_SPACE_THINGS, SHARED_THINGS } from '../dist/policy.js';

const kinds = ['human', 'ai', 'visitor-ai', 'addon', 'root', undefined];
const roles = ['admin', 'member', 'owner', undefined];
const levels = [0, 1, 2, 3, 4, -1, NaN, '3', undefined];
const users = ['ana', 'bob', undefined];
const areas = ['own-space', 'shared', 'protected', 'other', undefined];
const things = [...PROTECTED, ...OWN_SPACE_THINGS, ...SHARED_THINGS, 'theme/permissions', 'unknown-thing', 'Keys', ''];
const origins = ['own-user', 'self', 'other-human', 'other-ai', 'addon', 'fetched', 'voice', 'general-thread', 'admin', undefined];
const ALLOWING = new Set(['allow', 'allow-and-tell']);

test('safety rules hold for every one of the combinations', () => {
  let n = 0;
  for (const kind of kinds) for (const role of roles) for (const level of levels) for (const forUser of users)
  for (const area of areas) for (const thing of things) for (const origin of origins) for (const ownerId of users) {
    const actor = { id: kind === 'human' ? 'ana' : 'x', kind, role, level, forUser };
    const v = decide(actor, { area, thing, origin, ownerId }).verdict;
    n++;
    const prot = String(thing).toLowerCase().split(/[/:.]/).some(p => PROTECTED.includes(p));
    const where = JSON.stringify({ kind, role, level, forUser, area, thing, origin, ownerId, v });
    if (prot) assert.ok(!ALLOWING.has(v), 'protected never allowed: ' + where);
    if (kind === 'visitor-ai' || kind === 'addon' || !['human', 'ai'].includes(kind)) assert.ok(!ALLOWING.has(v), 'machines and unknowns never allowed: ' + where);
    if (!['own-user', 'self'].includes(origin)) assert.ok(!ALLOWING.has(v), 'tainted instructions never allowed: ' + where);
    if (kind === 'ai' && ALLOWING.has(v)) assert.ok(forUser && forUser === ownerId && (level === 2 || level === 3) && area === 'own-space', 'an AI acts only in its own user’s space at level 2-3: ' + where);
    if (kind === 'human' && ALLOWING.has(v)) assert.ok((area === 'own-space' && ownerId === 'ana') || (area === 'shared' && role === 'admin'), 'humans: own space, or admin on shared: ' + where);
  }
  assert.ok(n > 1_000_000, `checked ${n} combinations`);
  console.log(`policy: ${n} combinations checked`);
});
