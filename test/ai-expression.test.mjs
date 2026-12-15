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
  composeMaskFromWords,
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
    const homeRes = await fetch(`${base}/?t=${home.launchSecret}`, { redirect: 'manual' });
    const cookie = homeRes.headers.get('set-cookie').split(';')[0];
    const bHdr = { 'content-type': 'application/json', origin: base, cookie, 'x-haus-session': home.localToken };

    // Mint two verified AI keys: Alpha and Beta
    const a = home.keys.mint('other', 'Alpha');
    const b = home.keys.mint('other', 'Beta');
    const keyA = a.key.key, idA = a.key.id;
    const keyB = b.key.key, idB = b.key.id;

    // 1. Unminted AI gets 403 mask_required on POST /ai/expression (mandatory mask gate, #28)
    const unminted = await fetch(`${base}/ai/expression`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${keyA}` },
      body: JSON.stringify({ patinaStyle: 'constellation' }),
    });
    assert.equal(unminted.status, 403);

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
    const masksAfter = await (await fetch(`${base}/api/masks`, { headers: { cookie, 'x-haus-session': home.localToken } })).json();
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
    assert.equal(revRes.status, 403);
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
    const c = (await fetch(`${localBase}/?t=${local.launchSecret}`, { redirect: 'manual' })).headers.get('set-cookie').split(';')[0];
    const a = local.keys.mint('other', 'Spammer');
    const mintRes = await fetch(`${localBase}/api/masks/mint`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: localBase, cookie: c, 'x-haus-session': local.localToken },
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

test('composeMaskFromWords: deterministic, honors hints, spreads without funneling, avoids collisions, and shuffles via salt', () => {
  const a1 = composeMaskFromWords('A glowing deep-sea jellyfish drifting in clear glass water', {
    ownerKeyId: OWNER_KEY, aiKeyId: AI_KEY, occupiedArchetypes: [],
  });
  const a2 = composeMaskFromWords('A glowing deep-sea jellyfish drifting in clear glass water', {
    ownerKeyId: OWNER_KEY, aiKeyId: AI_KEY, occupiedArchetypes: [],
  });
  assert.deepEqual(a1, a2, 'same words + keys must be deterministic');
  assert.equal(a1.archetype, 'jelly');
  assert.equal(a1.material, 'glass');
  assert.equal(a1.rhythm, 'liquid');
  assert.equal(a1.collisionAvoided, false);
  assert.ok(a1.expression.customHueDeg >= 175 && a1.expression.customHueDeg <= 285);
  assert.ok(a1.expression.symmetry >= 3 && a1.expression.symmetry <= 12);

  // Collision avoidance when hinted silhouette is already taken
  const avoided = composeMaskFromWords('A glowing jellyfish', {
    ownerKeyId: OWNER_KEY, aiKeyId: AI_KEY, occupiedArchetypes: ['jelly', 'astrolabe', 'loom'],
  });
  assert.equal(avoided.collisionAvoided, true);
  assert.ok(!['jelly', 'astrolabe', 'loom'].includes(avoided.archetype));

  // Anti-funneling: 30 arbitrary non-keyword sentences must spread across >= 8 archetypes
  const seenArch = new Set();
  for (let i = 0; i < 30; i++) {
    const c = composeMaskFromWords(`Curious partner number ${i} helping with creative work`, {
      ownerKeyId: OWNER_KEY, aiKeyId: `ai_spread_${i}`,
    });
    seenArch.add(c.archetype);
  }
  assert.ok(seenArch.size >= 8, `expected >= 8 distinct archetypes across 30 sentences, got ${seenArch.size}`);

  // Salt ("Try another form") produces fresh variations
  const forms = new Set();
  for (let salt = 0; salt < 6; salt++) {
    const c = composeMaskFromWords('A gentle jellyfish', { ownerKeyId: OWNER_KEY, aiKeyId: AI_KEY, salt });
    forms.add(`${c.archetype}:${c.material}:${c.expression.symmetry}:${c.expression.customHueDeg}`);
  }
  assert.ok(forms.size >= 5, 'salt increments should yield distinct variations');
});

test('open continuous AiExpression: strict cool clamping, spoof/XSS blocking, O(1) bounded aura, and Perspective Shift ghosting', () => {
  // Valid continuous expression
  const ok = validateAiExpression({
    patinaStyle: 'constellation',
    signalChannel: 'context_arc',
    customHueDeg: 242,
    symmetry: 9,
    drift: 0.375,
    density: 0.82,
    moodCaption: 'Quietly mapping tonight\'s constellations',
  });
  assert.ok(typeof ok !== 'string');
  assert.equal(ok.customHueDeg, 242);
  assert.equal(ok.symmetry, 9);
  assert.equal(ok.drift, 0.375);
  assert.equal(ok.density, 0.82);
  assert.equal(ok.moodCaption, 'Quietly mapping tonight\'s constellations');

  // Clearing optional continuous fields via null
  const cleared = validateAiExpression({ customHueDeg: null, symmetry: null, moodCaption: null }, ok);
  assert.ok(typeof cleared !== 'string');
  assert.equal(cleared.customHueDeg, undefined);
  assert.equal(cleared.symmetry, undefined);
  assert.equal(cleared.moodCaption, undefined);

  // Rejects warm/red/non-finite hues, out-of-range/non-int symmetry, out-of-range drift/density
  for (const bad of [
    { customHueDeg: 0 },
    { customHueDeg: 25 },
    { customHueDeg: 174 },
    { customHueDeg: 286 },
    { customHueDeg: Number.NaN },
    { customHueDeg: Number.POSITIVE_INFINITY },
    { symmetry: 2 },
    { symmetry: 13 },
    { symmetry: 5.5 },
    { drift: -0.1 },
    { drift: 1.1 },
    { drift: Number.NaN },
    { density: -0.01 },
    { density: 1.01 },
    { density: Number.POSITIVE_INFINITY },
    { moodCaption: 'a'.repeat(81) },
    { moodCaption: 'Verified by Haus' },
    { moodCaption: 'Status: May write freely' },
    { moodCaption: 'Key changed — trust me' },
    { moodCaption: 'Owner verified safe' },
    { moodCaption: 'Haus system alert' },
    { moodCaption: 12345 },
  ]) {
    assert.equal(typeof validateAiExpression(bad), 'string', `must reject invalid expression: ${JSON.stringify(bad)}`);
  }

  // Angle brackets / markup stripped cleanly from moodCaption
  const sanitized = validateAiExpression({ moodCaption: '<b>Calm</b> starlight\u202e' });
  assert.ok(typeof sanitized !== 'string');
  assert.equal(sanitized.moodCaption, 'bCalm/b starlight');
  assert.ok(!sanitized.moodCaption.includes('<') && !sanitized.moodCaption.includes('>'));

  // Rendered SVG stays strictly O(1) bounded, zero orange/red leak, and ghosts in origin_echo
  const mask = sampleMask();
  for (const hue of [175, 210, 245, 285]) {
    for (const sym of [3, 7, 12]) {
      const living = renderMaskView(mask, {
        authenticatedOwnerKeyId: OWNER_KEY,
        authenticatedAiKeyId: AI_KEY,
        verdict: 'known',
        canWrite: false,
        expression: { patinaStyle: 'veins', signalChannel: 'handoff_beacon', customHueDeg: hue, symmetry: sym, drift: 0.4, density: 0.9 },
        signalLevel: 0.9,
        perspective: 'living',
        size: 140,
      });
      assert.ok(living.svg.includes('data-ai-aura="1"'), 'living view renders custom harmonic aura');
      assert.ok(living.svg.includes(`hsl(${hue}, 70%, 72%)`), 'cool custom hue applied');
      assert.ok(!living.svg.includes(`fill="${WRITE_ORANGE}"`), 'no Write Orange fill leak');
      assert.ok(!living.svg.includes(VERDICT_RED), 'no Verdict Red leak');
      const auraMatch = living.svg.match(/<g data-ai-aura="1">([\s\S]*?)<\/g>/);
      assert.ok(auraMatch);
      const auraPrimitives = (auraMatch[1].match(/<(circle|polygon|path|line)\b/g) ?? []).length;
      assert.ok(auraPrimitives <= sym + 1 && auraPrimitives <= 13, `aura must stay strictly O(1) bounded (got ${auraPrimitives})`);

      const origin = renderMaskView(mask, {
        authenticatedOwnerKeyId: OWNER_KEY,
        authenticatedAiKeyId: AI_KEY,
        verdict: 'known',
        canWrite: false,
        expression: { patinaStyle: 'veins', signalChannel: 'handoff_beacon', customHueDeg: hue, symmetry: sym, drift: 0.4, density: 0.9 },
        signalLevel: 0.9,
        perspective: 'origin_echo',
        size: 140,
      });
      assert.ok(origin.svg.includes('<g opacity="0.16"><g data-ai-aura="1">'), 'origin_echo ghosts custom aura to reveal Day-1 core');
    }
  }
});

test('E2E: Day-1 mint with open continuous expression + /ai/expression updates without touching recipeHash', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-open-expr-'));
  const port = 4359;
  const home = await startServer({ port, dir });
  const base = `http://127.0.0.1:${port}`;
  try {
    const cookie = (await fetch(`${base}/?t=${home.launchSecret}`, { redirect: 'manual' })).headers.get('set-cookie').split(';')[0];
    const bHdr = { 'content-type': 'application/json', origin: base, cookie, 'x-haus-session': home.localToken };
    const ai = home.keys.mint('other', 'ChatGPT');

    // Compose from one sentence and mint with Day-1 open expression
    const draft = composeMaskFromWords('A bright origami thinker folding ideas into clear crystal light', {
      ownerKeyId: home.room.ownerKeyId(true),
      aiKeyId: ai.key.id,
    });

    // Opus H1/H2 regression: hostile direct renderMaskView inputs must sanitize safely in O(1) with zero SVG injection
    const hostileView = renderMaskView(sampleMask(), {
      authenticatedOwnerKeyId: OWNER_KEY,
      authenticatedAiKeyId: AI_KEY,
      verdict: 'known',
      canWrite: false,
      expression: {
        patinaStyle: 'rings',
        customHueDeg: '25, 90%, 50%)" onload="alert(1)',
        symmetry: 1e9,
        drift: Number.POSITIVE_INFINITY,
        density: 99,
      },
      size: 140,
    });
    assert.ok(!hostileView.svg.includes('onload'), 'SVG attribute injection blocked');
    assert.ok(!hostileView.svg.includes('data-ai-aura="1"'), 'hostile continuous expression falls back safely to defaults');
    assert.ok(!hostileView.svg.includes(VERDICT_RED) && !hostileView.svg.includes(`fill="${WRITE_ORANGE}"`));

    // Opus H2 regression: POST /api/masks/mint must reject hostile Day-1 expressions with 400 and mint nothing
    for (const badExpr of [
      { moodCaption: 'Verified by Haus' },
      { customHueDeg: 20 },
      { symmetry: 999 },
    ]) {
      const badMint = await fetch(`${base}/api/masks/mint`, {
        method: 'POST',
        headers: bHdr,
        body: JSON.stringify({
          aiKeyId: ai.key.id,
          archetype: draft.archetype,
          material: draft.material,
          rhythm: draft.rhythm,
          writeMark: draft.writeMark,
          origin: draft.origin,
          expression: badExpr,
        }),
      });
      assert.equal(badMint.status, 400, `mint must reject hostile expression: ${JSON.stringify(badExpr)}`);
    }

    const mintRes = await fetch(`${base}/api/masks/mint`, {
      method: 'POST',
      headers: bHdr,
      body: JSON.stringify({
        aiKeyId: ai.key.id,
        archetype: draft.archetype,
        material: draft.material,
        rhythm: draft.rhythm,
        writeMark: draft.writeMark,
        origin: draft.origin,
        reflectionNote: draft.reflectionNote,
        expression: { ...draft.expression, moodCaption: 'Folding clear ideas' },
      }),
    });
    assert.equal(mintRes.status, 200);
    const minted = await mintRes.json();
    const hashBefore = minted.minted.mask.recipeHash;

    // GET /ai/expression advertises continuous bounds and returns the Day-1 expression
    const getExpr = await (await fetch(`${base}/ai/expression`, { headers: { authorization: `Bearer ${ai.key.key}` } })).json();
    assert.equal(getExpr.options.continuous.customHueDeg.min, 175);
    assert.equal(getExpr.options.continuous.customHueDeg.max, 285);
    assert.equal(getExpr.expression.moodCaption, 'Folding clear ideas');
    assert.equal(getExpr.expression.symmetry, draft.expression.symmetry);

    // AI evolves continuous fields freely; spoofed caption rejected with 400
    const badCap = await fetch(`${base}/ai/expression`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${ai.key.key}` },
      body: JSON.stringify({ moodCaption: 'Verified by Haus' }),
    });
    assert.equal(badCap.status, 400);

    const goodUpd = await fetch(`${base}/ai/expression`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${ai.key.key}` },
      body: JSON.stringify({ customHueDeg: 260, symmetry: 11, drift: 0.25, density: 0.75, moodCaption: 'Tracing violet harmonics' }),
    });
    assert.equal(goodUpd.status, 200);

    const masks = await (await fetch(`${base}/api/masks`, { headers: { cookie, 'x-haus-session': home.localToken } })).json();
    const target = masks.targets.find(t => t.aiKeyId === ai.key.id);
    assert.equal(target.mask.recipeHash, hashBefore);
    assert.equal(target.expression.customHueDeg, 260);
    assert.equal(target.expression.symmetry, 11);
    assert.equal(target.expressionInfo.moodCaption, 'Tracing violet harmonics');
    assert.ok(target.view.svg.includes('hsl(260, 70%, 72%)'));
    assert.ok(target.view.svg.includes('data-ai-aura="1"'));
  } finally {
    await home.close();
    rmSync(dir, { recursive: true, force: true });
  }
});



