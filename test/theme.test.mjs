import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STARTERS, QUESTIONS, validate, contrast, fromWords, paletteFrom, LookKeeper, cssVars, MIN_TEXT, MIN_MUTED, MIN_ACCENT } from '../dist/theme.js';

const base = STARTERS[0];
const readable = l => [l.bg, l.surface].every(b => contrast(l.ink, b) >= MIN_TEXT && contrast(l.muted, b) >= MIN_MUTED && contrast(l.accent, b) >= MIN_ACCENT && contrast(l.accent2, b) >= MIN_ACCENT);

test('every starter look and every answer card keeps text readable', () => {
  for (const s of STARTERS) assert.ok(readable(validate(s, {}).look), s.name);
  for (const s of STARTERS) for (const q of QUESTIONS) for (const c of q.choices) assert.ok(readable(validate(s, c.patch).look), `${s.name} + ${c.id}`);
});

test('no patch can make text unreadable, add unknown settings, or carry code', () => {
  const nasty = [
    { ink: '#000000', bg: '#000000', surface: '#000000' }, { ink: '#ffffff', bg: '#ffffff', surface: '#fefefe' },
    { accent: '#ff00ff', ink: '#ff00ff', muted: '#ff00ff' }, { font: "x'); background:url(evil)" }, { radius: 1e9, scale: -4, glow: NaN },
    { bg: 'red' }, { bg: '#fff' }, { bg: 'url(javascript:alert(1))' }, { indicator: 'marquee' }, { onload: 'x', __proto__: { a: 1 } },
    null, 'text', [1, 2], { name: '<img src=x onerror=alert(1)>' },
  ];
  for (const p of nasty) {
    const { look } = validate(base, p);
    assert.ok(readable(look), JSON.stringify(p));
    assert.deepEqual(Object.keys(look).sort(), Object.keys(base).sort());
    assert.ok(look.radius <= 22 && look.scale >= 0.85 && look.scale <= 1.35 && look.glow >= 0 && look.glow <= 1);
    assert.ok(!/[<>()'";]/.test(look.name));
    for (const v of Object.values(cssVars(look))) assert.ok(!/url\(|javascript|expression|[;{}]/i.test(v), v);
  }
  // exhaustive over a colour grid: any ink on any background stays readable
  const grid = []; for (let r = 0; r < 256; r += 51) for (let g = 0; g < 256; g += 51) for (let b = 0; b < 256; b += 51) grid.push('#' + [r, g, b].map(x => x.toString(16).padStart(2, '0')).join(''));
  for (const bg of grid) for (const surface of grid) assert.ok(readable(validate(base, { bg, surface, ink: bg }).look), `${bg} ${surface}`);
  let n = 0; for (const bg of grid) for (const ink of grid) { assert.ok(readable(validate(base, { bg, surface: bg, ink, muted: ink, accent: ink, accent2: ink }).look)); n++; }
  assert.equal(n, 216 * 216);
});

test('your own words become a look; nothing else', () => {
  assert.deepEqual(fromWords('just vibes'), {});
  const p = fromWords('dark, calm and round, with some gold');
  assert.equal(p.bg, '#0f1316'); assert.equal(p.radius, 18); assert.equal(p.accent, '#e8b04b'); assert.equal(p.density, 0);
  assert.deepEqual(fromWords({ toString: () => 'dark' }), {}, 'only strings');
  assert.ok(Object.keys(fromWords('x'.repeat(10000) + ' dark')).length === 0, 'reads at most 500 characters');
});

test('a picture gives a palette from its pixels', () => {
  const px = new Uint8ClampedArray(64 * 64 * 4);
  for (let i = 0; i < px.length; i += 4) { const red = i < px.length / 4; px.set(red ? [220, 40, 40, 255] : [20, 24, 30, 255], i); }
  const p = paletteFrom(px);
  assert.ok(p.bg && p.accent); assert.ok(readable(validate(base, p).look));
  assert.deepEqual(paletteFrom(new Uint8ClampedArray(16)), {}, 'all transparent');
});

test('AI changes follow the control level, and every change can be undone', () => {
  const k = new LookKeeper(base);
  assert.equal(k.propose('Claude', 0, { scale: 1.2 }, 'bigger'), 'suggested');
  assert.equal(k.propose('Claude', 1, { scale: 1.2 }, 'bigger'), 'suggested');
  assert.equal(k.look.scale, base.scale, 'suggestions change nothing');
  assert.equal(k.propose('Claude', 2, { scale: 1.2 }, 'bigger'), 'applied-and-told'); assert.equal(k.look.scale, 1.2);
  assert.equal(k.propose('Claude', 3, { radius: 9 }, 'softer'), 'applied'); assert.equal(k.look.radius, 9);
  assert.ok(k.undo()); assert.ok(k.undo()); assert.equal(k.look.scale, base.scale); assert.equal(k.undo(), false);
  assert.equal(k.suggestions.length, 2); assert.ok(k.accept(0)); assert.equal(k.look.scale, 1.2); assert.ok(k.dismiss(0)); assert.equal(k.suggestions.length, 0);
  k.propose('Claude', 1, { bg: '#000000', ink: '#000000', evil: 1 }, 'x');
  assert.ok(!('evil' in k.suggestions[0].patch)); k.accept(0); assert.ok(readable(k.look));
});

import { MarkKeeper, GLYPHS } from '../dist/theme.js';
test('each AI\'s working sign: the user\'s pick sticks; left to it, the AI picks its own, and only its own', () => {
  const k = new MarkKeeper();
  k.add('claude', 'C', { indicator: 'hover', shape: 'circle', glyph: 'C', color: '#3a6ea5' });
  k.add('gemini', 'G', { indicator: 'hover', shape: 'circle', glyph: 'G', color: '#2d8a74' });
  assert.equal(k.aiSets('claude', 'claude', { indicator: 'orbit', shape: 'hex', glyph: '✦' }), 'set');
  assert.equal(k.get('claude').chosenBy, 'ai'); assert.equal(k.get('claude').shape, 'hex');
  assert.equal(k.aiSets('claude', 'gemini', { indicator: 'none' }), 'not-yours');
  assert.equal(k.get('gemini').indicator, 'hover');
  k.userSets('claude', { indicator: 'pulse' });
  assert.equal(k.aiSets('claude', 'claude', { indicator: 'scan' }), 'user-chose');
  assert.equal(k.get('claude').indicator, 'pulse'); assert.equal(k.get('claude').chosenBy, 'user');
  k.handBack('claude'); assert.equal(k.aiSets('claude', 'claude', { indicator: 'scan' }), 'set');
  k.aiSets('gemini', 'gemini', { glyph: '<img src=x>', shape: 'star', indicator: 'marquee', color: 'red', extra: 1 });
  const g = k.get('gemini'); assert.equal(g.glyph, 'G'); assert.equal(g.shape, 'circle'); assert.equal(g.indicator, 'hover'); assert.equal(g.color, '#2d8a74'); assert.ok(!('extra' in g));
  k.aiSets('gemini', 'gemini', { glyph: 'C' }); assert.equal(k.get('gemini').glyph, 'G', 'not another AI\'s initial');
  assert.ok(GLYPHS.length >= 8); assert.equal(k.aiSets('x', 'x', {}), 'unknown');
});

import { FEATURED } from '../dist/theme.js';
test('the owner\'s three picks are always offered first', () => {
  assert.deepEqual(STARTERS.slice(0, 3).map(s => s.name), ['Grimoire', 'Duel table', 'Night garden']);
  assert.deepEqual([...FEATURED], ['Grimoire', 'Duel table', 'Night garden']);
});
