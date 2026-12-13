import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HAUS_PACKS, checkPack, layout, findSign, allRefs, signRef, LIMITS } from '../dist/packs.js';

test('the first three packs pass the same gate any pack must pass, one per featured look', () => {
  assert.deepEqual(HAUS_PACKS.map(p => p.name), ['Grimoire', 'Duel table', 'Night garden']);
  for (const p of HAUS_PACKS) assert.deepEqual(checkPack(JSON.parse(JSON.stringify(p))), p);
  assert.equal(allRefs().length, 9);
});

test('pieces sit around the mark, inside the 40x40 box, spread as asked', () => {
  for (const p of HAUS_PACKS) for (const s of p.signs) for (const piece of layout(s)) {
    assert.ok(Math.hypot(piece.x, piece.y) <= 19.01, `${s.id} inside`);
    assert.ok(piece.delayMs <= 0 && piece.delayMs > -piece.periodMs);
  }
  const ff = layout(findSign('pack:night-garden/fireflies'));
  assert.equal(new Set(ff.filter(x => x.size < 2).map(x => x.delayMs)).size, 5, 'staggered fireflies never blink together');
});

test('data only: anything outside the vocabulary is refused whole', () => {
  const base = () => JSON.parse(JSON.stringify(HAUS_PACKS[0]));
  const bad = [
    p => { p.signs[0].layers[0].kind = 'image'; },
    p => { p.signs[0].layers[0].url = 'https://x'; },
    p => { p.signs[0].layers[0].motion = 'shake-screen'; },
    p => { p.signs[0].layers[0].paint = '#ff0000'; },
    p => { p.signs[0].layers[0].radius = 400; },
    p => { p.signs[0].layers[0].periodMs = 50; },
    p => { p.signs[0].layers[0].count = 99; },
    p => { p.signs[0].name = '<script>'; },
    p => { p.signs[1].layers[1].glyph = '💣'; },
    p => { p.signs[0].layers[0].glyph = '✦'; },
    p => { p.id = 'Grimoire!'; },
    p => { p.signs[1].id = p.signs[0].id; },
    p => { p.onload = 'x'; },
    p => { p.signs = Array(7).fill(p.signs[0]); },
    p => { p.signs[0].layers = Array(5).fill(p.signs[0].layers[0]); },
    p => { p.signs[0].layers[0].stagger = 'yes'; },
  ];
  for (const [i, f] of bad.entries()) { const p = base(); f(p); assert.throws(() => checkPack(p), undefined, `case ${i}`); }
  const many = base(); many.signs[0].layers = [0, 1, 2].map(() => ({ ...many.signs[0].layers[0], count: 8 }));
  assert.throws(() => checkPack(many), /pieces/, 'piece budget');
});

test('sign references resolve only to known packs', () => {
  assert.ok(findSign(signRef('grimoire', 'candle')));
  for (const r of ['pack:grimoire/nope', 'pack:../x/y', 'grimoire/candle', 42, 'pack:Grimoire/candle']) assert.equal(findSign(r), undefined);
  assert.ok(LIMITS.items <= 16);
});

test('outside packs: admin-trusted publisher, valid signature, valid data, newer only, no squatting our names', async () => {
  const { generateKeyPairSync } = await import('node:crypto');
  const { PackShelf, signPack } = await import('../dist/packsign.js');
  const a = generateKeyPairSync('ed25519'), b = generateKeyPairSync('ed25519');
  const mine = { ...JSON.parse(JSON.stringify(HAUS_PACKS[2])), id: 'tide-pool', by: 'studio-a' };
  const shelf = new PackShelf();
  assert.equal(shelf.offer(mine, signPack(mine, a.privateKey)), 'unknown-publisher');
  assert.equal(shelf.trust(false, 'studio-a', a.publicKey), false, 'only an admin');
  assert.equal(shelf.trust(true, 'haus', a.publicKey), false, 'nobody else signs as Haus');
  assert.ok(shelf.trust(true, 'studio-a', a.publicKey));
  assert.equal(shelf.offer(mine, signPack(mine, b.privateKey)), 'bad-signature');
  const sig = signPack(mine, a.privateKey);
  assert.equal(shelf.offer({ ...mine, blurb: 'changed after signing' }, sig), 'bad-signature');
  assert.equal(shelf.offer(mine, sig), 'ok');
  assert.equal(shelf.offer(mine, sig), 'older', 'replay of the same version');
  assert.equal(shelf.offer({ ...mine, signs: [{ ...mine.signs[0], layers: [{ ...mine.signs[0].layers[0], kind: 'iframe' }] }] }, sig), 'bad-data');
  shelf.trust(true, 'studio-b', b.publicKey);
  const squat = { ...mine, by: 'studio-b', version: 9 };
  assert.equal(shelf.offer(squat, signPack(squat, b.privateKey)), 'taken');
  const fake = { ...mine, id: 'grimoire', version: 5 };
  assert.equal(shelf.offer(fake, signPack(fake, a.privateKey)), 'taken', 'our pack names are ours');
  assert.equal(shelf.list().length, 1);
  assert.ok(shelf.distrust(true, 'studio-a')); assert.equal(shelf.list().length, 0, 'distrust removes their packs');
});

test('an AI or its user can pick a pack sign only from packs the room offers', async () => {
  const { MarkKeeper } = await import('../dist/theme.js');
  const k = new MarkKeeper(allRefs());
  k.add('claude', 'C', { indicator: 'orbit', shape: 'hex', glyph: 'C', color: '#336699' });
  assert.equal(k.aiSets('claude', 'claude', { indicator: 'pack:night-garden/moon' }), 'set');
  assert.equal(k.get('claude').indicator, 'pack:night-garden/moon');
  k.aiSets('claude', 'claude', { indicator: 'pack:someone/else' });
  assert.equal(k.get('claude').indicator, 'pack:night-garden/moon', 'unknown packs are ignored');
  const bare = new MarkKeeper(); bare.add('g', 'G', { indicator: 'pulse', shape: 'ring', glyph: 'G', color: '#336699' });
  bare.userSets('g', { indicator: 'pack:grimoire/candle' });
  assert.equal(bare.get('g').indicator, 'pulse', 'a room without the pack cannot show it');
});
