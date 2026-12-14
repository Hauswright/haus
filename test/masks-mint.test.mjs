// Live Owner Mask Minting tests (v0.2.15): browser-only mint/preview, persistence across restart,
// immutability, room silhouette collision enforcement, revocation patina strip, and XSS/auth attacks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../dist/server.js';
import { deriveSeal } from '../dist/masks.js';

const PORT = 4349;
const ORIGIN = `http://127.0.0.1:${PORT}`;

async function req(method, path, { headers = {}, body } = {}) {
  const r = await fetch(`${ORIGIN}${path}`, {
    method,
    headers: { Connection: 'close', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return { status: r.status, headers: Object.fromEntries(r.headers.entries()), text, json };
}

test('owner mask minting: auth/origin gates, live preview, immutable freeze, collision guard, restart persistence & revocation strip', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-masks-mint-'));
  let home = await startServer({
    port: PORT,
    dir,
    claudeApi: { apiKey: 'sk-ant-test-valid-key-1234567890abcdef', enabled: true, model: 'claude-haiku-5-5' },
  });
  try {
    const landing = await req('GET', '/');
    const cookie = String(landing.headers['set-cookie']).split(';')[0];
    const me = (method, path, body) => req(method, path, {
      headers: { Cookie: cookie, ...(method !== 'GET' ? { Origin: ORIGIN } : {}) },
      body,
    });

    // Connect two AIs so we have Antigravity + Claude (API) + a second MCP AI
    const ag = home.keys.mint('other', 'Antigravity');
    const ai2 = home.keys.mint('other', 'Helper');
    const agKeyId = ag.key.id;
    const ai2KeyId = ai2.key.id;
    const agBearer = ag.key.key;

    // 1. Security: AI bearer cannot reach /api/masks* and /ai/masks does not exist
    assert.equal((await req('GET', '/api/masks', { headers: { Authorization: `Bearer ${agBearer}` } })).status, 401);
    assert.equal((await req('POST', '/api/masks/mint', { headers: { Authorization: `Bearer ${agBearer}`, Origin: ORIGIN }, body: { aiKeyId: agKeyId, archetype: 'astrolabe', material: 'obsidian', rhythm: 'breath', writeMark: 'diamond', origin: 'co_designed' } })).status, 401);
    assert.equal((await req('POST', '/ai/masks', { headers: { Authorization: `Bearer ${agBearer}` }, body: {} })).status, 404);
    // Cross-origin browser request blocked (403)
    assert.equal((await req('POST', '/api/masks/mint', { headers: { Cookie: cookie, Origin: 'https://evil.example' }, body: { aiKeyId: agKeyId, archetype: 'astrolabe', material: 'obsidian', rhythm: 'breath', writeMark: 'diamond', origin: 'co_designed' } })).status, 403);

    // 2. Initial GET /api/masks shows Antigravity, Helper, and Claude (API) all unminted
    const initial = await me('GET', '/api/masks');
    assert.equal(initial.status, 200);
    assert.match(initial.json.ownerKeyId, /^owner-[a-f0-9]{32}$/);
    const names = initial.json.targets.map(t => t.name);
    assert.ok(names.includes('Antigravity'));
    assert.ok(names.includes('Helper'));
    assert.ok(names.includes('Claude (API)'));
    assert.ok(initial.json.targets.every(t => t.hasMask === false));

    // 3. Live preview works without persisting and renders a real free-floating SVG seal
    const prev = await me('POST', '/api/masks/preview', {
      aiKeyId: agKeyId, archetype: 'astrolabe', material: 'obsidian', rhythm: 'sweep', writeMark: 'diamond', origin: 'co_designed',
      reflectionNote: 'Built with <script>alert(1)</script> safety check',
    });
    assert.equal(prev.status, 200);
    assert.equal(prev.json.ok, true);
    assert.match(prev.json.view.svg, /^<svg\b/);
    assert.ok(!prev.json.view.svg.includes('<script'), 'SVG never contains raw script tags');
    assert.equal((await me('GET', '/api/masks')).json.targets.find(t => t.aiKeyId === agKeyId).hasMask, false, 'preview does not persist');

    // 4. Reject invalid/XSS/prototype-pollution inputs cleanly (400)
    assert.equal((await me('POST', '/api/masks/mint', { aiKeyId: agKeyId, archetype: 'constructor', material: 'obsidian', rhythm: 'breath', writeMark: 'diamond', origin: 'co_designed' })).status, 400);
    assert.equal((await me('POST', '/api/masks/mint', { aiKeyId: agKeyId, archetype: 'astrolabe', material: '__proto__', rhythm: 'breath', writeMark: 'diamond', origin: 'co_designed' })).status, 400);
    assert.equal((await me('POST', '/api/masks/mint', { aiKeyId: 'nonexistent-key', archetype: 'astrolabe', material: 'obsidian', rhythm: 'breath', writeMark: 'diamond', origin: 'co_designed' })).status, 404);

    // 5. Mint Antigravity's mask -> succeeds, freezes immutably, logs permission event
    const mintedAg = await me('POST', '/api/masks/mint', {
      aiKeyId: agKeyId, archetype: 'astrolabe', material: 'obsidian', rhythm: 'sweep', writeMark: 'diamond', origin: 'co_designed',
      reflectionNote: 'Co-forged on day 1',
    });
    assert.equal(mintedAg.status, 200);
    assert.equal(mintedAg.json.minted.mask.archetype, 'astrolabe');
    assert.equal(mintedAg.json.minted.mask.ownerKeyId, initial.json.ownerKeyId);
    assert.ok(mintedAg.json.masks.byName['Antigravity']?.miniSvg.startsWith('<svg'));

    // Re-minting same AI fails with 409 (immutable)
    assert.equal((await me('POST', '/api/masks/mint', {
      aiKeyId: agKeyId, archetype: 'jelly', material: 'glass', rhythm: 'breath', writeMark: 'orb', origin: 'co_designed',
    })).status, 409);

    // 6. Room silhouette collision: Claude (API) cannot take 'astrolabe' while Antigravity holds it
    const collide = await me('POST', '/api/masks/mint', {
      aiKeyId: 'claude-api-session', archetype: 'astrolabe', material: 'titanium', rhythm: 'breath', writeMark: 'bar', origin: 'co_designed',
    });
    assert.equal(collide.status, 409);
    assert.match(collide.json.error, /already claimed/i);

    // Mint Claude (API) with distinct silhouette 'jelly' -> shares exact same 8 owner glyphs, distinct 12 AI glyphs!
    const mintedClaude = await me('POST', '/api/masks/mint', {
      aiKeyId: 'claude-api-session', archetype: 'jelly', material: 'titanium', rhythm: 'breath', writeMark: 'bar', origin: 'co_designed',
    });
    assert.equal(mintedClaude.status, 200);
    const sealAg = deriveSeal(mintedAg.json.minted.mask.ownerKeyId, mintedAg.json.minted.mask.aiKeyId);
    const sealCl = deriveSeal(mintedClaude.json.minted.mask.ownerKeyId, mintedClaude.json.minted.mask.aiKeyId);
    assert.deepEqual(sealCl.owner, sealAg.owner, 'shared 8 owner glyphs across crew');
    assert.notDeepEqual(sealCl.ai, sealAg.ai, 'unique 12 AI glyphs per key');

    // 7. Persistence across full server restart
    await home.close();
    home = await startServer({
      port: PORT,
      dir,
      claudeApi: { apiKey: 'sk-ant-test-valid-key-1234567890abcdef', enabled: true, model: 'claude-haiku-5-5' },
    });
    const cookie2 = String((await req('GET', '/')).headers['set-cookie']).split(';')[0];
    const me2 = (method, path, body) => req(method, path, {
      headers: { Cookie: cookie2, ...(method !== 'GET' ? { Origin: ORIGIN } : {}) },
      body,
    });
    const afterRestart = await me2('GET', '/api/masks');
    assert.equal(afterRestart.status, 200);
    assert.equal(afterRestart.json.ownerKeyId, initial.json.ownerKeyId);
    const agAfter = afterRestart.json.targets.find(t => t.aiKeyId === agKeyId);
    const clAfter = afterRestart.json.targets.find(t => t.aiKeyId === 'claude-api-session');
    assert.equal(agAfter.hasMask, true);
    assert.equal(agAfter.mask.archetype, 'astrolabe');
    assert.equal(clAfter.hasMask, true);
    assert.equal(clAfter.mask.archetype, 'jelly');

    // 8. Revoking Helper's key strips its mask permanently (tombstone)
    assert.equal((await me2('POST', '/api/masks/mint', {
      aiKeyId: ai2KeyId, archetype: 'kintsugi', material: 'cedar', rhythm: 'still', writeMark: 'wax', origin: 'true_reflection',
    })).status, 200);
    assert.equal((await me2('POST', '/api/permissions/undo', { target: 'ai_revoke', keyId: ai2KeyId })).status, 200);
    const revokedRec = home.room.maskFor(ai2KeyId);
    assert.ok(revokedRec?.revokedAt > 0, 'revoking AI key tombstones its mask');
    // Re-minting a revoked key is rejected
    assert.equal(typeof home.room.mintMask({
      aiKeyId: ai2KeyId, aiName: 'Helper', archetype: 'origami', material: 'glass', rhythm: 'still', writeMark: 'tab', origin: 'co_designed',
    }), 'string');
  } finally {
    await home.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
