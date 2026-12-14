// Open AI Expression & Creative Telemetry Signals (v0.2.15+) — feature + security invariants.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  PATINA_STYLES, SIGNAL_CHANNELS, CHOREOGRAPHIES, MARKER_STYLES,
  WRITE_ORANGE, VERDICT_RED,
  freezeMask, renderMaskView, verifyFrozenMask, appendExperienceLink,
  verifyExperienceChain, deriveExperiencePatinaDNA, validateAiExpression, describeAiExpression,
} from '../dist/masks.js';
import { startServer } from '../dist/server.js';

const OWNER_KEY = 'owner_expr_00112233445566778899aabbccdd';
const AI_KEY = 'ai_expr_99887766554433221100ffeeddccbb';
const SECRET = 'a'.repeat(64);

function sampleMask() {
  const m = freezeMask({
    ownerKeyId: OWNER_KEY,
    aiKeyId: AI_KEY,
    archetype: 'astrolabe',
    material: 'obsidian',
    rhythm: 'breath',
    writeMark: 'diamond',
    origin: 'co_designed',
  });
  assert.ok(typeof m !== 'string');
  return m;
}

test('all 5 patinaStyle x 5 signalChannel combinations stay strictly cool-spectrum and distinct', () => {
  const mask = sampleMask();
  const link = appendExperienceLink({
    homeSecret: SECRET,
    mask,
    prevLinks: [],
    kind: 'handoff_verified',
    eventId: 'handoff:expr1',
    dayBucket: 20800,
    contextSummary: 'verified expression test',
  });
  assert.ok(typeof link !== 'string');
  const check = verifyExperienceChain(mask, [link], SECRET);
  const xp = deriveExperiencePatinaDNA(mask, check);

  const svgsByPatina = new Set();
  const svgsBySignal = new Set();
  for (const patinaStyle of PATINA_STYLES) {
    for (const signalChannel of SIGNAL_CHANNELS) {
      const view = renderMaskView(mask, {
        authenticatedOwnerKeyId: OWNER_KEY,
        authenticatedAiKeyId: AI_KEY,
        verdict: 'known',
        canWrite: false,
        emotive: 'ready',
        patina: { level: 0.4, tier: 'seasoned' },
        experiencePatina: xp,
        expression: { patinaStyle, signalChannel },
        signalLevel: 0.8,
        size: 140,
      });
      // Read-only mask must NEVER contain Write Orange filled or Verdict Red
      assert.ok(!view.svg.includes(`fill="${WRITE_ORANGE}"`), `orange fill leaked for ${patinaStyle}/${signalChannel}`);
      assert.ok(!view.svg.includes(VERDICT_RED), `red leaked for ${patinaStyle}/${signalChannel}`);
      assert.ok(view.svg.includes(`data-patina-style="${patinaStyle}"`));
      assert.ok(view.svg.includes(`data-signal="${signalChannel}"`));
      if (signalChannel === 'none') svgsByPatina.add(view.svg);
      if (patinaStyle === 'veins') svgsBySignal.add(view.svg);
    }
  }
  assert.equal(svgsByPatina.size, PATINA_STYLES.length, 'all 5 patina styles produce visually distinct SVG geometry');
  assert.equal(svgsBySignal.size, SIGNAL_CHANNELS.length, 'all 5 signal channels produce visually distinct SVG geometry');

  // Revoked mask strips BOTH patina and signal channel cleanly
  const rev = renderMaskView(mask, {
    authenticatedOwnerKeyId: OWNER_KEY,
    authenticatedAiKeyId: AI_KEY,
    verdict: 'revoked',
    canWrite: true,
    experiencePatina: xp,
    expression: { patinaStyle: 'constellation', signalChannel: 'handoff_beacon' },
    signalLevel: 1,
    size: 140,
  });
  assert.ok(!rev.svg.includes('#7dd3fc') && !rev.svg.includes('#a5b4fc'), 'revoked mask strips signal overlay');
});

test('validateAiExpression and describeAiExpression enforce closed allowlists and plain English', () => {
  const ok = validateAiExpression({ patinaStyle: 'prism_facets', signalChannel: 'context_arc', choreography: 'web', markerStyle: 'spires' });
  assert.ok(typeof ok !== 'string');
  assert.equal(ok.patinaStyle, 'prism_facets');
  assert.equal(ok.signalChannel, 'context_arc');
  const desc = describeAiExpression(ok);
  assert.match(desc.patinaLabel, /Prism facets/i);
  assert.match(desc.signalLabel, /Context arc/i);

  assert.equal(typeof validateAiExpression({}), 'string');
  assert.equal(typeof validateAiExpression({ aiKeyId: 'other' }), 'string');
  assert.equal(typeof validateAiExpression({ patinaStyle: 'orange_hack' }), 'string');
  assert.equal(typeof validateAiExpression({ signalChannel: '<script>' }), 'string');
  assert.ok(CHOREOGRAPHIES.includes('hybrid') && MARKER_STYLES.includes('constellation'));
});

test('GET/POST /ai/expression lets verified AI evolve ONLY its own mask without touching recipeHash', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-expr-'));
  const port = 4356;
  const home = await startServer({ port, dir });
  const base = `http://127.0.0.1:${port}`;
  try {
    const homeRes = await fetch(`${base}/`);
    const cookie = homeRes.headers.get('set-cookie').split(';')[0];
    const bHdr = { 'content-type': 'application/json', origin: base, cookie };

    // Mint two verified AI keys: Alpha and Beta
    const a = home.keys.mint('other', 'Alpha');
    const b = home.keys.mint('other', 'Beta');
    const keyA = a.key.key, idA = a.key.id;
    const keyB = b.key.key, idB = b.key.id;

    // 1. Unminted AI gets 409 on POST /ai/expression
    const unminted = await fetch(`${base}/ai/expression`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${keyA}` },
      body: JSON.stringify({ patinaStyle: 'constellation' }),
    });
    assert.equal(unminted.status, 409);

    // 2. Legacy unverified key gets 403
    home.keys.setLegacy(true);
    const legacyToken = readFileSync(join(dir, 'ai-token'), 'utf8').trim();
    const legacyRes = await fetch(`${base}/ai/expression`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${legacyToken}` },
      body: JSON.stringify({ patinaStyle: 'rings' }),
    });
    assert.equal(legacyRes.status, 403);

    // 3. Owner mints masks for Alpha and Beta
    const mintA = await (await fetch(`${base}/api/masks/mint`, {
      method: 'POST',
      headers: bHdr,
      body: JSON.stringify({ aiKeyId: idA, archetype: 'jelly', material: 'glass', rhythm: 'liquid', writeMark: 'orb', origin: 'co_designed' }),
    })).json();
    const mintB = await (await fetch(`${base}/api/masks/mint`, {
      method: 'POST',
      headers: bHdr,
      body: JSON.stringify({ aiKeyId: idB, archetype: 'polyhedron', material: 'titanium', rhythm: 'sweep', writeMark: 'diamond', origin: 'co_designed' }),
    })).json();
    const hashBeforeA = mintA.minted.mask.recipeHash;
    const hashBeforeB = mintB.minted.mask.recipeHash;

    // 4. Alpha evolves its own expression; recipeHash stays frozen and Beta stays untouched
    const updA = await fetch(`${base}/ai/expression`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${keyA}` },
      body: JSON.stringify({ patinaStyle: 'constellation', signalChannel: 'handoff_beacon', choreography: 'orbit', markerStyle: 'spires' }),
    });
    assert.equal(updA.status, 200);
    const updJson = await updA.json();
    assert.equal(updJson.expression.patinaStyle, 'constellation');
    assert.equal(updJson.expression.signalChannel, 'handoff_beacon');
    assert.match(updJson.description.signalLabel, /Handoff beacon/i);

    // 5. Rejects unknown fields like aiKeyId or recipeHash (no cross-AI overwrite)
    const crossTry = await fetch(`${base}/ai/expression`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${keyA}` },
      body: JSON.stringify({ aiKeyId: idB, patinaStyle: 'filaments' }),
    });
    assert.equal(crossTry.status, 400);

    // 6. GET /api/masks reflects Alpha's expression, keeps Beta default, and freezes recipeHash
    const masksAfter = await (await fetch(`${base}/api/masks`, { headers: { cookie } })).json();
    const tA = masksAfter.targets.find(t => t.aiKeyId === idA);
    const tB = masksAfter.targets.find(t => t.aiKeyId === idB);
    assert.equal(tA.mask.recipeHash, hashBeforeA);
    assert.ok(verifyFrozenMask(tA.mask));
    assert.equal(tA.expression.patinaStyle, 'constellation');
    assert.equal(tA.expression.signalChannel, 'handoff_beacon');
    assert.ok(tA.view.svg.includes('data-patina-style="constellation"'));
    assert.ok(tA.view.svg.includes('data-signal="handoff_beacon"'));
    assert.equal(tB.mask.recipeHash, hashBeforeB);
    assert.equal(tB.expression.patinaStyle, 'veins');
    assert.equal(tB.expression.signalChannel, 'none');

    // 7. GET /ai/expression returns Alpha's current expression + options
    const getA = await (await fetch(`${base}/ai/expression`, { headers: { authorization: `Bearer ${keyA}` } })).json();
    assert.equal(getA.hasMask, true);
    assert.equal(getA.expression.patinaStyle, 'constellation');
    assert.deepEqual(getA.options.patinaStyles, [...PATINA_STYLES]);

    // 8. Revoking Alpha's mask blocks further expression edits cleanly
    home.room.revokeMask(idA);
    const revRes = await fetch(`${base}/ai/expression`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${keyA}` },
      body: JSON.stringify({ patinaStyle: 'rings' }),
    });
    assert.equal(revRes.status, 409);
  } finally {
    await home.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('/setup saveLook forwards x-haus-csrf for remote mode and uses zero unsafe DOM sinks', async () => {
  const appJs = readFileSync(new URL('../ui/app.js', import.meta.url), 'utf8');
  assert.ok(appJs.includes("'x-haus-csrf': csrf"), 'ui/app.js must forward x-haus-csrf when saving look');
  assert.ok(appJs.includes('drawBalance()'), 'ui/app.js must render the You vs Your AI balance bridge');
  assert.ok(!appJs.includes('innerHTML'), 'ui/app.js must never use innerHTML');
});

test('security regression (Opus H1/H?1/H?2): handoff_beacon uses open chevrons (never diamond polygons), /api/look enforces CSRF & no CORS, and /ai/expression is rate-limited', async () => {
  // Opus H1: handoff_beacon must render open directional chevrons, NOT diamond polygons (cannot mimic diamond write mark)
  const mask = sampleMask();
  const view = renderMaskView(mask, {
    authenticatedOwnerKeyId: OWNER_KEY,
    authenticatedAiKeyId: AI_KEY,
    verdict: 'known',
    canWrite: false,
    expression: { patinaStyle: 'veins', signalChannel: 'handoff_beacon' },
    signalLevel: 1,
    size: 140,
  });
  assert.ok(view.svg.includes('d="M-4.5,2.5 L0,-2.8 L4.5,2.5"'), 'handoff_beacon must render open directional chevrons');
  assert.ok(!view.svg.includes('stroke="#a5b4fc"') || !/<polygon[^>]*#a5b4fc/.test(view.svg), 'handoff_beacon must never render polygon diamonds');

  // Opus H?1 + H?2: remote-mode CSRF on POST /api/look, no CORS on GET /api/room, and 30/min write cap on POST /ai/expression
  const dir = mkdtempSync(join(tmpdir(), 'haus-expr-sec-'));
  const port = 4357;
  const adminSecret = 's'.repeat(40);
  const home = await startServer({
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

  // Opus H?2: POST /ai/expression counts against the 30/min per-AI write cap (31st call returns 429)
  const dir2 = mkdtempSync(join(tmpdir(), 'haus-expr-rl-'));
  const port2 = 4358;
  const local = await startServer({ port: port2, dir: dir2 });
  const localBase = `http://127.0.0.1:${port2}`;
  try {
    const c = (await fetch(`${localBase}/`)).headers.get('set-cookie').split(';')[0];
    const a = local.keys.mint('other', 'Spammer');
    const mintRes = await fetch(`${localBase}/api/masks/mint`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: localBase, cookie: c },
      body: JSON.stringify({ aiKeyId: a.key.id, archetype: 'loom', material: 'obsidian', rhythm: 'breath', writeMark: 'orb', origin: 'co_designed' }),
    });
    assert.equal(mintRes.status, 200);
    for (let i = 0; i < 30; i++) {
      const r = await fetch(`${localBase}/ai/expression`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${a.key.key}` },
        body: JSON.stringify({ patinaStyle: PATINA_STYLES[i % PATINA_STYLES.length] }),
      });
      assert.equal(r.status, 200, `write #${i + 1} should pass`);
    }
    const over = await fetch(`${localBase}/ai/expression`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${a.key.key}` },
      body: JSON.stringify({ patinaStyle: 'veins' }),
    });
    assert.equal(over.status, 429, '31st POST /ai/expression within 1 minute must return 429');
  } finally {
    await local.close();
    rmSync(dir2, { recursive: true, force: true });
  }
});


