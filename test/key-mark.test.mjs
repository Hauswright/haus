// v0.3.5 (workshop #86: AIs are tools, not characters): an AI's mark is drawn from its key and the Home key alone.
// Lathe's test from the #86 vote: it fails if any pixel of a mark depends on anything but the two keys and the status.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WRITE_ORANGE, VERDICT_RED, keyMark, renderKeyMark, verifyFrozenMask } from '../dist/masks.js';
import * as masks from '../dist/masks.js';
import { Room } from '../dist/store.js';
import { startServer } from '../dist/server.js';

const OWNER = 'owner-0123456789abcdef0123456789abcdef';
const AI = 'ai_key_99887766554433221100';
const STATUSES = [
  { verdict: 'known', canWrite: true }, { verdict: 'known', canWrite: false }, { verdict: 'new_to_you', canWrite: true },
  { verdict: 'revoked', canWrite: false }, { verdict: 'known', canWrite: true, paused: true }, { verdict: 'known', canWrite: true, tainted: true },
];

test('the mark depends on the two keys and the status, and on nothing else', () => {
  for (const st of STATUSES) {
    const a = renderKeyMark(OWNER, AI, { ...st, size: 140 });
    assert.equal(renderKeyMark(OWNER, AI, { ...st, size: 140 }).svg, a.svg, 'same keys and status, same picture');
    // a status object carrying anything else (an old expression, a patina level, a caption) changes nothing
    const noisy = { ...st, size: 140, expression: { customHueDeg: 222, symmetry: 8, moodCaption: 'hi' }, patina: { level: 1, tier: 'heirloom' }, emotive: 'idea', perspective: 'origin_echo', signalLevel: 1 };
    assert.equal(renderKeyMark(OWNER, AI, noisy).svg, a.svg, 'nothing outside the keys and status reaches the picture');
    assert.notEqual(renderKeyMark(OWNER, 'ai_key_other_000000000000', { ...st, size: 140 }).svg, a.svg, 'another AI key, another picture');
    assert.notEqual(renderKeyMark('owner-ffffffffffffffffffffffffffffffff', AI, { ...st, size: 140 }).svg, a.svg, 'another Home key changes the 8 Home glyphs');
  }
  // the recipe is drawn from the AI key only, and it is a canonical frozen recipe the mask gate accepts
  const r1 = keyMark(OWNER, AI), r2 = keyMark('owner-ffffffffffffffffffffffffffffffff', AI);
  assert.ok(verifyFrozenMask(r1));
  assert.equal(r1.archetype, r2.archetype); assert.equal(r1.material, r2.material); assert.equal(r1.writeMark, r2.writeMark);
  assert.equal(r1.rhythm, 'still'); assert.equal(r1.allowUnsure, false); assert.equal(r1.note, undefined);
});

test('a look sent when the mask is made never reaches the record or the picture', () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-keymark-'));
  try {
    const room = new Room(dir);
    const made = room.mintMask({ aiKeyId: AI, aiName: 'Helper', archetype: 'jelly', material: 'glass', rhythm: 'breath', writeMark: 'orb', origin: 'co_designed', reflectionNote: 'a vibe', expression: { customHueDeg: 200 } });
    assert.equal(typeof made, 'object');
    assert.equal(made.keyMark, true); assert.equal(made.expression, undefined); assert.equal(made.mask.note, undefined);
    assert.deepEqual(made.mask, keyMark(room.ownerKeyId(), AI), 'the stored recipe is the one drawn from the key');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('only Haus colours: orange only on the write mark (filled exactly when it may write), verdict red only for revoked', () => {
  for (let i = 0; i < 40; i++) {
    const id = `ai_scan_${String(i).padStart(4, '0')}_abcdef`;
    for (const st of STATUSES) {
      const svg = renderKeyMark(OWNER, id, { ...st, size: 140 }).svg;
      if (st.verdict !== 'revoked') assert.ok(!svg.includes(VERDICT_RED), 'red only for revoked');
      // every orange element sits in the write mark's spot (centre 100,148): nothing else in the picture is orange
      for (const tag of svg.split('<').filter(t => t.includes(WRITE_ORANGE))) {
        const xs = [...tag.matchAll(/\b(?:cx|x)="([\d.]+)"/g)].map(m => +m[1]), ys = [...tag.matchAll(/\b(?:cy|y)="([\d.]+)"/g)].map(m => +m[1]);
        for (const [x, y] of [...tag.matchAll(/([\d.]+),([\d.]+)/g)].map(m => [+m[1], +m[2]])) { xs.push(x); ys.push(y); }
        assert.ok(xs.length && ys.length && xs.every(x => Math.abs(x - 100) <= 20) && ys.every(y => Math.abs(y - 148) <= 12), `orange only on the write mark: <${tag}`);
      }
      const filled = svg.includes(`fill="${WRITE_ORANGE}"`);
      assert.equal(filled, !!(st.canWrite && !st.paused && !st.tainted && st.verdict !== 'revoked'), 'a filled write mark exactly when it may write');
    }
  }
});

test('the expression, patina and persona code is gone', () => {
  for (const gone of ['validateAiExpression', 'normalizeAiExpression', 'describeAiExpression', 'composeMaskFromWords', 'computePatina',
    'deriveExperiencePatinaDNA', 'computeDeepTimeGravitas', 'deriveMaskDNA', 'buildAsyncOnboardingInvite', 'EMOTIVE_STATES', 'DEFAULT_AI_EXPRESSION']) {
    assert.equal(gone in masks, false, `${gone} is cut`);
  }
  const server = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8');
  assert.ok(!server.includes("'/ai/expression'"), 'no route lets an AI style itself');
});

test('/setup saveLook forwards x-haus-csrf for remote mode and uses zero unsafe DOM sinks', async () => {
  const appJs = readFileSync(new URL('../ui/app.js', import.meta.url), 'utf8');
  assert.ok(appJs.includes("'x-haus-csrf': csrf"), 'ui/app.js must forward x-haus-csrf when saving look');
  assert.ok(appJs.includes('drawBalance()'), 'ui/app.js must render the You vs Your AI balance bridge');
  assert.ok(!appJs.includes('innerHTML'), 'ui/app.js must never use innerHTML');
  for (const gone of ['/mood.js', '/play.js', '/duet.js', '/chime.js', '/packs.js', 'Moods, just for fun', 'Let it choose']) assert.ok(!appJs.includes(gone), `${gone} is gone from the look page`);
});

test('security regression (Opus H1 follow-up): /api/look enforces CSRF in remote mode and /api/room sends no CORS', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-look-sec-'));
  const port = 4357;
  const adminSecret = 's'.repeat(40);
  const home = await startServer({ plainAddressForTests: true,
    port,
    dir,
    remote: { publicUrl: `http://127.0.0.1:${port}`, adminSecret },
  });
  const base = `http://127.0.0.1:${port}`;
  try {
    // Log into remote mode to get session cookie + CSRF token
    const login = await fetch(`${base}/remote/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({ secret: adminSecret }),
      redirect: 'manual',
    });
    assert.equal(login.status, 302);
    const cookie = login.headers.get('set-cookie').split(';')[0];

    // GET /api/room hands out csrf and sends NO permissive CORS header
    const roomRes = await fetch(`${base}/api/room`, { headers: { cookie } });
    assert.equal(roomRes.status, 200);
    assert.equal(roomRes.headers.get('access-control-allow-origin'), null, '/api/room must never send permissive CORS');
    const roomJson = await roomRes.json();
    assert.ok(typeof roomJson.csrf === 'string' && roomJson.csrf.length >= 16);

    // POST /api/look WITHOUT x-haus-csrf MUST fail with 403 in remote mode
    const noCsrf = await fetch(`${base}/api/look`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base, cookie },
      body: JSON.stringify({ look: { name: 'NoCsrf' } }),
    });
    assert.equal(noCsrf.status, 403);

    // POST /api/look WITH valid x-haus-csrf MUST succeed with 200
    const withCsrf = await fetch(`${base}/api/look`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base, cookie, 'x-haus-csrf': roomJson.csrf },
      body: JSON.stringify({ look: { name: 'WithCsrf' } }),
    });
    assert.equal(withCsrf.status, 200);
  } finally {
    await home.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a stored record marked as drawn from the key counts as one only if its recipe is the one the key draws', async () => {
  const { readStoredJson, writeStoredJson } = await import('./_seal-helper.mjs');
  const { freezeMask } = await import('../dist/masks.js');
  const dir = mkdtempSync(join(tmpdir(), 'haus-keymark-load-'));
  try {
    const room = new Room(dir);
    assert.equal(typeof room.mintMask({ aiKeyId: AI, aiName: 'Helper' }), 'object');
    const raw = readStoredJson(dir, 'room.json');
    const owner = raw.masks[AI].mask.ownerKeyId;
    raw.masks[AI].mask = freezeMask({ ownerKeyId: owner, aiKeyId: AI, archetype: 'jelly', material: 'glass', rhythm: 'breath', writeMark: 'orb', origin: 'co_designed' });
    writeStoredJson(dir, 'room.json', raw);
    assert.equal(new Room(dir).masks()[AI].keyMark, undefined, 'a hand-picked recipe is history, whatever the flag says');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// v0.3.6 (Vigil's v0.3.5 review): a record that fails its check must read as a warning, never as an empty record.
test('a failed log check shows a warning tag and says the count is withheld', () => {
  const src = readFileSync(new URL('../ui/room.js', import.meta.url), 'utf8');
  const body = src.match(/const signedWorkLine = \(w\) => \{([\s\S]*?)\n\};/);
  assert.ok(body, 'signedWorkLine is in ui/room.js');
  const signedWorkLine = new Function('w', body[1]);
  const failed = signedWorkLine({ checked: false });
  assert.match(failed, /^Log check failed: count withheld\./);
  assert.notEqual(failed, signedWorkLine({ checked: true, total: 0 }), 'a failed check never reads like "no signed work yet"');
  assert.match(signedWorkLine(undefined), /^Log check failed/, 'a missing result is treated as failed, not as empty');
  assert.match(src, /!t\.revoked && t\.signedWork && !t\.signedWork\.checked \? el\('span', \{ class: 'tag risk-high', 'data-log-check': 'failed', text: 'Log check failed' \}\)/,
    'the card carries a red "Log check failed" tag when the check fails');
});
