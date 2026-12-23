// Stage 1a Launch-Blocker Revert-to-Fail Tests: Mandatory Mask Gate + Credential Binding.
import { everydayDir } from './_mask-helper.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { startServer } from '../dist/server.js';
import { Room } from '../dist/store.js';

let nextPort = 4860;

function rawReq(port, { method = 'GET', path = '/', host, headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port, method, path, headers: { host: host ?? `127.0.0.1:${port}`, ...headers } }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

test('mask-gate: unminted AI gets 403 on all /ai/* routes, minted AI A cannot cover unminted AI B key (cross-credential), and revoked mask re-blocks with 403', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-mask-gate-'));
  const port = nextPort++;
  const room = new Room(join(dir, 'room.json'));
  const srv = await startServer({ plainAddressForTests: true, port, dir, room, token: 'legacy-tok-test', quiet: true });
  srv.room.ackNoPassword(); srv.room.setMode('everyday');   // v0.3.2: the person's Home protection choice, made; v0.3.3: these tests use extras (Everyday mode)
  const base = `http://127.0.0.1:${port}`;

  try {
    const r0 = await rawReq(port, { path: `/?t=${srv.launchSecret}` });
    const cookie = (r0.headers['set-cookie']?.[0] || '').split(';')[0];
    const uiHdr = { 'content-type': 'application/json', origin: base, cookie, 'x-haus-session': srv.localToken };

    const mA = srv.keys.mint('other', 'AlphaAI');
    const mB = srv.keys.mint('other', 'BetaAI');
    assert.equal(typeof mA, 'object');
    assert.equal(typeof mB, 'object');
    const kA = mA.key;
    const kB = mB.key;

    // 1. Unminted AI A is blocked (403 mask_required) across /ai/*
    for (const [method, path, body] of [
      ['GET', '/ai/messages', null],
      ['GET', '/ai/ping', null],
      ['POST', '/ai/messages', { text: 'should be blocked' }],
      ['POST', '/ai/tasks', { title: 'blocked task' }],
      ['POST', '/ai/handoffs', { task: 'x', state: 'open', files: [] }],
    ]) {
      const res = await rawReq(port, {
        method,
        path,
        headers: { authorization: `Bearer ${kA.key}`, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      assert.equal(res.status, 403, `unminted ${method} ${path} must return 403`);
      assert.equal(JSON.parse(res.text).code, 'mask_required');
    }

    // 2. Mint Day-1 mask for AI A only
    const mintRes = await rawReq(port, {
      method: 'POST',
      path: '/api/masks/mint',
      headers: uiHdr,
      body: JSON.stringify({
        aiKeyId: kA.id,
        archetype: 'astrolabe',
        material: 'titanium',
        rhythm: 'sweep',
        writeMark: 'diamond',
        allowUnsure: true,
        origin: 'true_reflection',
        reflectionNote: 'Alpha minted for gate verification.',
      }),
    });
    assert.equal(mintRes.status, 200, 'minting AI A mask must succeed');

    // 3. Minted AI A presenting its own key now succeeds on /ai/*
    const aOk = await rawReq(port, { path: '/ai/ping', headers: { authorization: `Bearer ${kA.key}` } });
    assert.equal(aOk.status, 200, 'minted AI A must be allowed');

    // 4. Cross-credential attack (Lathe requirement): unminted AI B presenting its own key
    //    (even while spoofing AI A's name in x-haus-ai or passing AI A's aiKeyId in body) MUST get 403!
    const bSpoofGet = await rawReq(port, {
      path: '/ai/ping',
      headers: { authorization: `Bearer ${kB.key}`, 'x-haus-ai': 'AlphaAI' },
    });
    assert.equal(bSpoofGet.status, 403, 'minted AI A mask must NEVER cover unminted AI B key (GET)');

    const bSpoofPost = await rawReq(port, {
      method: 'POST',
      path: '/ai/messages',
      headers: { authorization: `Bearer ${kB.key}`, 'x-haus-ai': 'AlphaAI', 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'impersonation attempt', aiKeyId: kA.id, who: 'AlphaAI' }),
    });
    assert.equal(bSpoofPost.status, 403, 'minted AI A mask must NEVER cover unminted AI B key (POST)');

    // 5. Legacy shared token (even if legacy mode is enabled) has no mask and MUST get 403
    const legacyToken = readFileSync(join(dir, 'ai-token'), 'utf8').trim();
    srv.keys.setLegacy(true);
    const leg = await rawReq(port, {
      path: '/ai/messages',
      headers: { authorization: `Bearer ${legacyToken}`, 'x-haus-ai': 'AlphaAI' },
    });
    assert.equal(leg.status, 403, 'legacy shared token without individual mask must return 403');

    // 6. Revoking AI A's mask immediately re-blocks AI A with 403
    const rev = srv.room.revokeMask(kA.id, 'test revocation');
    assert.equal(typeof rev, 'object');
    const aRevoked = await rawReq(port, { path: '/ai/ping', headers: { authorization: `Bearer ${kA.key}` } });
    assert.equal(aRevoked.status, 403, 'revoked mask must immediately block AI A with 403');
  } finally {
    await srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('mask-gate /mcp: remote OAuth /mcp returns 403 mask_required for unminted AI B even when AI A is minted', async () => {
  const { s256 } = await import('../dist/remote.js');
  const dir = mkdtempSync(join(tmpdir(), 'haus-mask-gate-mcp-'));
  const port = nextPort++;
  const publicHost = 'haus.example.test';
  const publicUrl = `https://${publicHost}`;
  const adminSecret = 'test-admin-secret-1234567890abcdef123456';
  const srv = await startServer({ plainAddressForTests: true,
    port,
    dir,
    quiet: true,
    remote: { publicUrl, adminSecret, dataDir: dir },
  });
  srv.room.ackNoPassword(); srv.room.setMode('everyday');   // v0.3.2: the person's Home protection choice, made; v0.3.3: these tests use extras (Everyday mode)

  try {
    const r0 = await rawReq(port, {
      method: 'POST',
      path: '/remote/login',
      host: publicHost,
      headers: { origin: publicUrl, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: adminSecret, next: '/' }).toString(),
    });
    const cookie = (r0.headers['set-cookie']?.[0] || '').split(';')[0];
    const roomRes = await rawReq(port, { path: '/api/room', host: publicHost, headers: { cookie } });
    const csrf = JSON.parse(roomRes.text).csrf;

    // Register separate OAuth clients and mint real OAuth tokens for RemoteA and RemoteB
    const cb = 'https://claude.ai/api/mcp/auth_callback';
    const oauthConnect = async (aiName, verifier) => {
      const dcr = JSON.parse((await rawReq(port, {
        method: 'POST', path: '/oauth/register', host: publicHost,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ client_name: aiName, redirect_uris: [cb] }),
      })).text);
      const freshCsrf = JSON.parse((await rawReq(port, { path: '/api/room', host: publicHost, headers: { cookie } })).text).csrf;
      const authRes = await rawReq(port, {
        method: 'POST', path: '/oauth/authorize', host: publicHost,
        headers: { cookie, origin: publicUrl, 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          response_type: 'code', client_id: dcr.client_id, redirect_uri: cb,
          code_challenge: s256(verifier), code_challenge_method: 'S256',
          csrf: freshCsrf, ai_name: aiName, decision: 'approve',
        }).toString(),
      });
      const loc = new URL(authRes.headers.location);
      const tokRes = JSON.parse((await rawReq(port, {
        method: 'POST', path: '/oauth/token', host: publicHost,
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code', client_id: dcr.client_id,
          redirect_uri: cb, code: loc.searchParams.get('code'), code_verifier: verifier,
        }).toString(),
      })).text);
      const masksData = JSON.parse((await rawReq(port, { path: '/api/masks', host: publicHost, headers: { cookie } })).text);
      const target = masksData.targets.find(t => t.name === aiName);
      assert.ok(target, `expected mask target for ${aiName}`);
      return { accessToken: tokRes.access_token, keyId: target.aiKeyId };
    };

    const a = await oauthConnect('RemoteA', 'verifier-remote-a-1234567890abcdef1234567890');
    const b = await oauthConnect('RemoteB', 'verifier-remote-b-1234567890abcdef1234567890');

    // Mint mask for RemoteA ONLY
    const mintA = await rawReq(port, {
      method: 'POST',
      path: '/api/masks/mint',
      host: publicHost,
      headers: { origin: publicUrl, cookie, 'x-haus-csrf': csrf, 'content-type': 'application/json' },
      body: JSON.stringify({
        aiKeyId: a.keyId, archetype: 'loom', material: 'porcelain', rhythm: 'still', writeMark: 'tab', allowUnsure: true, origin: 'true_reflection', reflectionNote: 'RemoteA minted.',
      }),
    });
    assert.equal(mintA.status, 200);

    // Unminted RemoteB calling /mcp with its own OAuth token gets 403 mask_required (non-retryable JSON-RPC error)
    const mcpB = await rawReq(port, {
      method: 'POST',
      path: '/mcp',
      host: publicHost,
      headers: { authorization: `Bearer ${b.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(mcpB.status, 403, 'unminted RemoteB on /mcp must get 403');
    const mcpBJson = JSON.parse(mcpB.text);
    assert.equal(mcpBJson.code, 'mask_required');
    assert.equal(mcpBJson.retryable, false);
    assert.equal(mcpBJson.error?.code, -32001);
    assert.equal(mcpBJson.error?.data?.retryable, false);

    // Minted RemoteA calling /mcp with its own OAuth token succeeds (200)
    const mcpA = await rawReq(port, {
      method: 'POST',
      path: '/mcp',
      host: publicHost,
      headers: { authorization: `Bearer ${a.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    });
    assert.equal(mcpA.status, 200, 'minted RemoteA on /mcp must succeed');

    // Tampered mask recipeHash on disk (room.json) immediately triggers 403 fail-closed after reload
    await srv.close();
    const { readStoredText, writeStoredJson } = await import('./_seal-helper.mjs');
    const tamperedJson = JSON.parse(readStoredText(dir, 'room.json', 'room'));
    // v0.3.5: the mark is drawn from the key; any edit to the stored recipe must still fail closed
    const tm = tamperedJson.masks[a.keyId].mask;
    tm.material = tm.material === 'titanium' ? 'porcelain' : 'titanium';
    writeStoredJson(dir, 'room.json', tamperedJson);
    const srv2 = await startServer({ plainAddressForTests: true, port: nextPort++, dir, quiet: true, remote: { publicUrl, adminSecret, dataDir: dir } });
    srv2.room.ackNoPassword(); srv2.room.setMode('everyday');   // v0.3.2: the person's Home protection choice, made; v0.3.3: these tests use extras (Everyday mode)
    try {
      const persistedKey = srv2.keys.byId(a.keyId)?.key;
      assert.ok(persistedKey, 'RemoteA key should persist across reload');
      const aiTampered = await rawReq(srv2.port, {
        path: '/ai/ping',
        headers: { authorization: `Bearer ${persistedKey}` },
      });
      assert.equal(aiTampered.status, 403, 'tampered frozen mask on disk must fail closed with 403');
      assert.equal(JSON.parse(aiTampered.text).code, 'mask_required');
      assert.equal(JSON.parse(aiTampered.text).retryable, false);
    } finally {
      await srv2.close();
    }
  } finally {
    await srv.close().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
});

test('mask-gate Door 3 (Claude API lane): POST /api/claude/ask returns 403 mask_required until Claude (API) mask is minted, then passes gate and re-blocks on revocation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-mask-gate-claude-'));
  const port = nextPort++;
  let upstreamCalls = 0;
  const mockSend = async () => {
    upstreamCalls++;
    return {
      status: 200,
      body: {
        content: [{ type: 'text', text: 'Masked reply OK.' }],
        usage: { input_tokens: 10, output_tokens: 5 },
      },
    };
  };
  await everydayDir(dir);   // v0.3.3: Claude API is an extra
  const srv = await startServer({ plainAddressForTests: true,
    port,
    dir,
    quiet: true,
    claudeApi: { apiKey: 'sk-ant-api03-test-key-for-mask-gate-1234567890', enabled: true, send: mockSend },
  });
  srv.room.ackNoPassword(); srv.room.setMode('everyday');   // v0.3.2: the person's Home protection choice, made; v0.3.3: these tests use extras (Everyday mode)
  const base = `http://127.0.0.1:${port}`;
  try {
    const r0 = await rawReq(port, { path: `/?t=${srv.launchSecret}` });
    const cookie = (r0.headers['set-cookie']?.[0] || '').split(';')[0];
    const uiHdr = { 'content-type': 'application/json', origin: base, cookie, 'x-haus-session': srv.localToken };

    // 1. Unminted Claude (API) MUST return 403 mask_required without calling upstream Anthropic API
    const blocked = await rawReq(port, {
      method: 'POST', path: '/api/claude/ask', headers: uiHdr,
      body: JSON.stringify({ prompt: 'hello unminted claude' }),
    });
    assert.equal(blocked.status, 403, 'unminted Claude (API) must return 403');
    assert.equal(JSON.parse(blocked.text).code, 'mask_required');
    assert.equal(JSON.parse(blocked.text).retryable, false);
    assert.equal(upstreamCalls, 0, 'unminted Claude (API) must NOT call Anthropic upstream');

    // 2. Mint Day-1 mask for Claude (API)'s exact keyFingerprint
    const masksRes = JSON.parse((await rawReq(port, { path: '/api/masks', headers: { cookie, 'x-haus-session': srv.localToken } })).text);
    const claudeTarget = masksRes.targets.find(t => t.aiKeyId.startsWith('claude-'));
    assert.ok(claudeTarget, 'Claude (API) target must appear in /api/masks');

    const mintRes = await rawReq(port, {
      method: 'POST', path: '/api/masks/mint', headers: uiHdr,
      body: JSON.stringify({
        aiKeyId: claudeTarget.aiKeyId, archetype: 'loom', material: 'porcelain', rhythm: 'still', writeMark: 'tab',
        allowUnsure: true, origin: 'true_reflection', reflectionNote: 'Claude API minted for Door 3 test.',
      }),
    });
    assert.equal(mintRes.status, 200);

    // 3. Minted Claude (API) now passes the mask gate and reaches mockFetch
    const allowed = await rawReq(port, {
      method: 'POST', path: '/api/claude/ask', headers: uiHdr,
      body: JSON.stringify({ prompt: 'hello minted claude' }),
    });
    assert.equal(allowed.status, 200, `minted Claude (API) should succeed, got: ${allowed.text}`);
    assert.equal(upstreamCalls, 1);

    // 4. Revoking Claude (API)'s mask immediately re-blocks with 403 and 0 extra upstream calls
    srv.room.revokeMask(claudeTarget.aiKeyId, 'revoked in test');
    const revoked = await rawReq(port, {
      method: 'POST', path: '/api/claude/ask', headers: uiHdr,
      body: JSON.stringify({ prompt: 'hello revoked claude' }),
    });
    assert.equal(revoked.status, 403, 'revoked Claude (API) mask must return 403');
    assert.equal(upstreamCalls, 1, 'revoked Claude (API) must not call upstream');
  } finally {
    await srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
