// Live Owner Mask Minting tests (v0.2.15): browser-only mint/preview, key-only binding (never name),
// active-cap tombstone pruning, Claude API key fingerprint rotation, ownerKeyId pre-mint persistence,
// remote-mode CSRF enforcement, reflectionNote cap, and revocation strip.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../dist/server.js';
import { everydayDir } from './_mask-helper.mjs';
import { deriveSeal } from '../dist/masks.js';

const PORT = 4349;
const ORIGIN = `http://127.0.0.1:${PORT}`;

async function req(method, path, { headers = {}, body, port = PORT } = {}) {
  const r = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    redirect: 'manual',
    headers: { Connection: 'close', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return { status: r.status, headers: Object.fromEntries(r.headers.entries()), text, json };
}

test('owner mask minting: auth/origin gates, key-only binding, live preview, immutable freeze, collision guard, restart persistence & revocation strip', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-masks-mint-'));
  const claudeKey1 = 'sk-ant-test-valid-key-1111111111abcdef';
  const claudeKey2 = 'sk-ant-test-valid-key-2222222222fedcba';
  await everydayDir(dir);   // v0.3.3: Claude API is an extra
  let home = await startServer({
    port: PORT,
    dir,
    claudeApi: { apiKey: claudeKey1, enabled: true, model: 'claude-haiku-5-5' },
  });
  try {
    const landing = await req('GET', `/?t=${home.launchSecret}`);
    const cookie = String(landing.headers['set-cookie']).split(';')[0];
    const me = (method, path, body) => req(method, path, {
      headers: { Cookie: cookie, 'X-Haus-Session': home.localToken, ...(method !== 'GET' ? { Origin: ORIGIN } : {}) },
      body,
    });

    const ag = home.keys.mint('other', 'Antigravity');
    const ai2 = home.keys.mint('other', 'Helper');
    const agKeyId = ag.key.id;
    const ai2KeyId = ai2.key.id;
    const agBearer = ag.key.key;

    // 1. Security: AI bearer cannot reach /api/masks* and /ai/masks does not exist
    assert.equal((await req('GET', '/api/masks', { headers: { Authorization: `Bearer ${agBearer}` } })).status, 401);
    assert.equal((await req('POST', '/api/masks/mint', { headers: { Authorization: `Bearer ${agBearer}`, Origin: ORIGIN }, body: { aiKeyId: agKeyId, archetype: 'astrolabe', material: 'obsidian', rhythm: 'breath', writeMark: 'diamond', origin: 'co_designed' } })).status, 401);
    assert.equal((await req('POST', '/ai/masks', { headers: { Authorization: `Bearer ${agBearer}` }, body: {} })).status, 403);
    // Cross-origin browser request blocked (403)
    assert.equal((await req('POST', '/api/masks/mint', { headers: { Cookie: cookie, 'X-Haus-Session': home.localToken, Origin: 'https://evil.example' }, body: { aiKeyId: agKeyId, archetype: 'astrolabe', material: 'obsidian', rhythm: 'breath', writeMark: 'diamond', origin: 'co_designed' } })).status, 403);

    // 2. Opus M4: GET /api/masks persists ownerKeyId BEFORE any mint so 8 owner glyphs never drift on restart
    const initial = await me('GET', '/api/masks');
    assert.equal(initial.status, 200);
    assert.match(initial.json.ownerKeyId, /^owner-[a-f0-9]{32}$/);
    const claudeKeyId1 = initial.json.claudeApiKeyId;
    assert.match(claudeKeyId1, /^claude-[a-f0-9]{16}$/, 'Claude API binds to SHA-256 key fingerprint, not constant pseudo-key');
    assert.equal('byName' in initial.json, false, 'never expose display-name mask lookup (Opus HIGH #1)');

    // Restart BEFORE minting -> ownerKeyId MUST remain identical!
    await home.close();
    home = await startServer({ port: PORT, dir, claudeApi: { apiKey: claudeKey1, enabled: true, model: 'claude-haiku-5-5' } });
    home.room.ackNoPassword(); home.room.setMode('everyday');   // v0.3.2: the person's Home protection choice, made; v0.3.3: these tests use extras (Everyday mode)
    const cookiePre = String((await req('GET', `/?t=${home.launchSecret}`)).headers['set-cookie']).split(';')[0];
    const mePre = (method, path, body) => req(method, path, { headers: { Cookie: cookiePre, 'X-Haus-Session': home.localToken, ...(method !== 'GET' ? { Origin: ORIGIN } : {}) }, body });
    assert.equal((await mePre('GET', '/api/masks')).json.ownerKeyId, initial.json.ownerKeyId, 'ownerKeyId persists across restart before first mint');

    // 3. Live preview works without persisting and rejects >200 char reflectionNote (Opus M7)
    const prev = await mePre('POST', '/api/masks/preview', {
      aiKeyId: agKeyId, archetype: 'astrolabe', material: 'obsidian', rhythm: 'sweep', writeMark: 'diamond', origin: 'co_designed',
      reflectionNote: 'Built with <script>alert(1)</script> safety check',
    });
    assert.equal(prev.status, 200);
    assert.equal(prev.json.ok, true);
    assert.match(prev.json.view.svg, /^<svg\b/);
    assert.ok(!prev.json.view.svg.includes('<script'), 'SVG never contains raw script tags');
    assert.equal((await mePre('POST', '/api/masks/preview', {
      aiKeyId: agKeyId, archetype: 'astrolabe', material: 'obsidian', rhythm: 'sweep', writeMark: 'diamond', origin: 'co_designed',
      reflectionNote: 'x'.repeat(201),
    })).status, 400, 'preview rejects >200 char reflectionNote');
    assert.equal((await mePre('POST', '/api/masks/mint', {
      aiKeyId: agKeyId, archetype: 'astrolabe', material: 'obsidian', rhythm: 'sweep', writeMark: 'diamond', origin: 'co_designed',
      reflectionNote: 'x'.repeat(201),
    })).status, 400, 'mint rejects >200 char reflectionNote');

    // 4. Reject invalid/XSS/prototype-pollution inputs cleanly (400)
    assert.equal((await mePre('POST', '/api/masks/mint', { aiKeyId: agKeyId, archetype: 'constructor', material: 'obsidian', rhythm: 'breath', writeMark: 'diamond', origin: 'co_designed' })).status, 400);
    assert.equal((await mePre('POST', '/api/masks/mint', { aiKeyId: agKeyId, archetype: 'astrolabe', material: '__proto__', rhythm: 'breath', writeMark: 'diamond', origin: 'co_designed' })).status, 400);
    assert.equal((await mePre('POST', '/api/masks/mint', { aiKeyId: 'nonexistent-key', archetype: 'astrolabe', material: 'obsidian', rhythm: 'breath', writeMark: 'diamond', origin: 'co_designed' })).status, 404);

    // 5. Mint Antigravity's mask -> keyed strictly under byKey[agKeyId]; verified AI posts carry m.key === agKeyId
    const mintedAg = await mePre('POST', '/api/masks/mint', {
      aiKeyId: agKeyId, archetype: 'astrolabe', material: 'obsidian', rhythm: 'sweep', writeMark: 'diamond', origin: 'co_designed',
      reflectionNote: 'Co-forged on day 1',
    });
    assert.equal(mintedAg.status, 200);
    assert.equal(mintedAg.json.minted.mask.archetype, 'astrolabe');
    assert.ok(mintedAg.json.masks.byKey[agKeyId]?.miniSvg.startsWith('<svg'));
    const posted = await req('POST', '/ai/messages', { headers: { Authorization: `Bearer ${agBearer}` }, body: { text: 'hello from verified key' } });
    assert.equal(posted.status, 200);
    assert.equal(posted.json.key, agKeyId, 'verified AI message binds strictly to its key id');
    // Unverified/other key cannot inherit Antigravity's mask even if renamed later
    assert.equal(mintedAg.json.masks.byKey[ai2KeyId], undefined);

    // Re-minting same AI fails with 409 (immutable)
    assert.equal((await mePre('POST', '/api/masks/mint', {
      aiKeyId: agKeyId, archetype: 'jelly', material: 'glass', rhythm: 'breath', writeMark: 'orb', origin: 'co_designed',
    })).status, 409);

    // 6. Room silhouette collision + Claude API fingerprint binding & rotation (Opus M3)
    const collide = await mePre('POST', '/api/masks/mint', {
      aiKeyId: claudeKeyId1, archetype: 'astrolabe', material: 'titanium', rhythm: 'breath', writeMark: 'bar', origin: 'co_designed',
    });
    assert.equal(collide.status, 409);
    const mintedClaude = await mePre('POST', '/api/masks/mint', {
      aiKeyId: claudeKeyId1, archetype: 'jelly', material: 'titanium', rhythm: 'breath', writeMark: 'bar', origin: 'co_designed',
    });
    assert.equal(mintedClaude.status, 200);
    const sealAg = deriveSeal(mintedAg.json.minted.mask.ownerKeyId, mintedAg.json.minted.mask.aiKeyId);
    const sealCl = deriveSeal(mintedClaude.json.minted.mask.ownerKeyId, mintedClaude.json.minted.mask.aiKeyId);
    assert.deepEqual(sealCl.owner, sealAg.owner, 'shared 8 owner glyphs across crew');
    assert.notDeepEqual(sealCl.ai, sealAg.ai, 'unique 12 AI glyphs per key');

    // Rotate Claude API key -> old fingerprint mask is automatically tombstoned & new fingerprint is distinct & unminted
    home.room.ackModel('claude');
    const rotated = await mePre('POST', '/api/claude/config', { apiKey: claudeKey2, enabled: true });
    assert.equal(rotated.status, 200);
    const afterRotate = await mePre('GET', '/api/masks');
    assert.notEqual(afterRotate.json.claudeApiKeyId, claudeKeyId1);
    assert.ok(home.room.maskFor(claudeKeyId1)?.revokedAt > 0, 'rotating Claude API key tombstones previous key mask');
    assert.equal(afterRotate.json.targets.find(t => t.aiKeyId === afterRotate.json.claudeApiKeyId).hasMask, false);

    // 7. Persistence across restart + key revocation strip
    await home.close();
    home = await startServer({ port: PORT, dir, claudeApi: { apiKey: claudeKey2, enabled: true, model: 'claude-haiku-5-5' } });
    home.room.ackNoPassword(); home.room.setMode('everyday');   // v0.3.2: the person's Home protection choice, made; v0.3.3: these tests use extras (Everyday mode)
    const cookie2 = String((await req('GET', `/?t=${home.launchSecret}`)).headers['set-cookie']).split(';')[0];
    const me2 = (method, path, body) => req(method, path, { headers: { Cookie: cookie2, 'X-Haus-Session': home.localToken, ...(method !== 'GET' ? { Origin: ORIGIN } : {}) }, body });
    assert.equal((await me2('GET', '/api/masks')).json.targets.find(t => t.aiKeyId === agKeyId).mask.archetype, 'astrolabe');

    assert.equal((await me2('POST', '/api/masks/mint', {
      aiKeyId: ai2KeyId, archetype: 'kintsugi', material: 'cedar', rhythm: 'still', writeMark: 'wax', origin: 'true_reflection',
    })).status, 200);
    assert.equal((await me2('POST', '/api/permissions/undo', { target: 'ai_revoke', keyId: ai2KeyId })).status, 200);
    assert.ok(home.room.maskFor(ai2KeyId)?.revokedAt > 0, 'revoking AI key tombstones its mask');

    // 8. Opus HIGH #2: 70 revoked tombstones do NOT exhaust the 64 active-mask cap
    for (let i = 0; i < 70; i++) {
      const kid = `rotkey_${String(i).padStart(4, '0')}_abcd`;
      const r = home.room.mintMask({ aiKeyId: kid, aiName: `Rot${i}`, archetype: 'origami', material: 'glass', rhythm: 'still', writeMark: 'orb', origin: 'co_designed', activeKeyIds: [kid] });
      assert.equal(typeof r, 'object', `mint #${i} succeeds even after >64 revocations`);
      home.room.revokeMask(kid);
    }
    const finalMint = home.room.mintMask({ aiKeyId: 'fresh_key_after_70', aiName: 'Fresh', archetype: 'origami', material: 'glass', rhythm: 'still', writeMark: 'orb', origin: 'co_designed', activeKeyIds: ['fresh_key_after_70'] });
    assert.equal(typeof finalMint, 'object', 'active mint still succeeds after 70 revocations');
  } finally {
    await home.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('security regression (Opus M8): remote mode enforces X-Haus-Csrf on POST /api/masks/mint', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-masks-remote-'));
  const port = PORT + 1;
  const pubOrigin = 'https://haus.example.test';
  const adminSecret = 'super-long-random-remote-secret-value-123456';
  const home = await startServer({
    port,
    dir,
    remote: { publicUrl: pubOrigin, adminSecret },
  });
  try {
    const ag = home.keys.mint('other', 'Antigravity');
    const login = await req('POST', '/remote/login', {
      port,
      headers: { Host: 'haus.example.test', Origin: pubOrigin },
      body: { secret: adminSecret },
    });
    assert.equal(login.status, 302);
    const cookie = String(login.headers['set-cookie']).split(';')[0];
    const roomRes = await req('GET', '/api/room', { port, headers: { Host: 'haus.example.test', Cookie: cookie } });
    const csrf = roomRes.json.csrf;
    assert.ok(csrf);

    // Missing CSRF header -> 403
    const noCsrf = await req('POST', '/api/masks/mint', {
      port,
      headers: { Host: 'haus.example.test', Origin: pubOrigin, Cookie: cookie },
      body: { aiKeyId: ag.key.id, archetype: 'astrolabe', material: 'obsidian', rhythm: 'breath', writeMark: 'diamond', origin: 'co_designed' },
    });
    assert.equal(noCsrf.status, 403);

    // Valid CSRF header -> 200
    const withCsrf = await req('POST', '/api/masks/mint', {
      port,
      headers: { Host: 'haus.example.test', Origin: pubOrigin, Cookie: cookie, 'X-Haus-Csrf': csrf },
      body: { aiKeyId: ag.key.id, archetype: 'astrolabe', material: 'obsidian', rhythm: 'breath', writeMark: 'diamond', origin: 'co_designed' },
    });
    assert.equal(withCsrf.status, 200);
  } finally {
    await home.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
