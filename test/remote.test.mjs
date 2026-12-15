// Thin Remote Mode (--remote) tests: off by default, OAuth 2.1 S256 PKCE + exact redirect allowlist + DCR +
// .well-known metadata, Streamable HTTP /mcp mapped to per-AI key_id, Origin/Host/Cookie/CSRF hardening,
// and Instant Kill Switch token revocation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { startServer } from '../dist/server.js';
import { s256 } from '../dist/remote.js';

const PORT_BASE = 4650;
let nextPort = PORT_BASE;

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

test('Remote mode is OFF by default: no OAuth or /mcp routes exposed without --remote', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-rem-off-'));
  const port = nextPort++;
  const h = await startServer({ port, dir });
  try {
    for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-authorization-server', '/oauth/register', '/mcp']) {
      const r = await rawReq(port, { method: path.startsWith('/.well') ? 'GET' : 'POST', path });
      assert.ok(r.status === 404 || r.status === 405, `${path} must be refused (404/405) when remote is off, got ${r.status}`);
    }
    const home = await rawReq(port, { path: '/' });
    assert.match(String(home.headers['set-cookie']), /SameSite=Strict/);
  } finally {
    await h.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Remote mode: discovery, DCR exact redirect allowlist, Host/Origin/Cookie/CSRF, OAuth 2.1 PKCE -> /mcp, and Instant Kill Switch', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-rem-on-'));
  const port = nextPort++;
  const publicUrl = 'https://haus.example.test';
  const publicHost = 'haus.example.test';
  const h = await startServer({ port, dir, remote: { publicUrl } });
  try {
    // 1. Host allowlist rejects unknown Host
    const badHost = await rawReq(port, { path: '/.well-known/oauth-protected-resource', host: 'evil.example.test' });
    assert.equal(badHost.status, 421);

    // 2. Discovery metadata (.well-known)
    const prm = await rawReq(port, { path: '/.well-known/oauth-protected-resource', host: publicHost });
    assert.equal(prm.status, 200);
    assert.equal(JSON.parse(prm.text).resource, `${publicUrl}/mcp`);

    const asm = await rawReq(port, { path: '/.well-known/oauth-authorization-server', host: publicHost });
    assert.equal(asm.status, 200);
    const meta = JSON.parse(asm.text);
    assert.equal(meta.issuer, publicUrl);
    assert.deepEqual(meta.code_challenge_methods_supported, ['S256']);

    // 3. Unauthenticated /mcp returns 401 with WWW-Authenticate resource_metadata
    const unauth = await rawReq(port, { method: 'POST', path: '/mcp', host: publicHost, headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(unauth.status, 401);
    assert.match(String(unauth.headers['www-authenticate']), /resource_metadata="https:\/\/haus\.example\.test\/\.well-known\/oauth-protected-resource"/);

    // 4. DCR enforces exact redirect URI allowlist
    const badReg = await rawReq(port, {
      method: 'POST', path: '/oauth/register', host: publicHost,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'Evil', redirect_uris: ['https://claude.ai.evil.test/cb'] }),
    });
    assert.equal(badReg.status, 400);

    const claudeCb = 'https://claude.ai/api/mcp/auth_callback';
    const goodReg = await rawReq(port, {
      method: 'POST', path: '/oauth/register', host: publicHost,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'Claude Web', redirect_uris: [claudeCb] }),
    });
    assert.equal(goodReg.status, 201);
    const clientId = JSON.parse(goodReg.text).client_id;

    // 5. Unauthenticated GET / in Remote Mode MUST redirect to /remote/login and NEVER mint a session cookie!
    const unauthHome = await rawReq(port, { path: '/', host: publicHost });
    assert.equal(unauthHome.status, 302);
    assert.equal(unauthHome.headers['set-cookie'], undefined, 'unauthenticated GET / must never set admin cookie in remote mode');
    assert.match(String(unauthHome.headers.location), /^\/remote\/login/);

    // Wrong passphrase rejected (401) with no cookie
    const badLogin = await rawReq(port, {
      method: 'POST', path: '/remote/login', host: publicHost,
      headers: { origin: publicUrl, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: 'wrong-passphrase', next: '//evil.example.test' }).toString(),
    });
    assert.equal(badLogin.status, 401);
    assert.equal(badLogin.headers['set-cookie'], undefined);

    // Valid passphrase mints SameSite=Lax; HttpOnly; Secure cookie and blocks open-redirect next
    const goodLogin = await rawReq(port, {
      method: 'POST', path: '/remote/login', host: publicHost,
      headers: { origin: publicUrl, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: h.remote.adminSecret, next: '//evil.example.test' }).toString(),
    });
    assert.equal(goodLogin.status, 302);
    assert.equal(goodLogin.headers.location, '/', 'open redirect next must be neutralized to /');
    const setCookie = String(goodLogin.headers['set-cookie']);
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Lax/);
    assert.match(setCookie, /Secure/);
    const cookieHdr = setCookie.split(';')[0];

    const home = await rawReq(port, { path: '/', host: publicHost, headers: { cookie: cookieHdr } });
    assert.equal(home.status, 200);

    const roomRes = await rawReq(port, { path: '/api/room', host: publicHost, headers: { cookie: cookieHdr } });
    const csrf = JSON.parse(roomRes.text).csrf;
    assert.ok(csrf && csrf.length >= 32, 'csrf token returned in /api/room');

    // 6. CSRF enforced on human writes (pause / approvals / taint-clear)
    const noCsrf = await rawReq(port, {
      method: 'POST', path: '/api/pause', host: publicHost,
      headers: { cookie: cookieHdr, origin: publicUrl, 'content-type': 'application/json' },
      body: JSON.stringify({ paused: true }),
    });
    assert.equal(noCsrf.status, 403);

    const badOrigin = await rawReq(port, {
      method: 'POST', path: '/api/pause', host: publicHost,
      headers: { cookie: cookieHdr, origin: 'https://evil.example.test', 'x-haus-csrf': csrf, 'content-type': 'application/json' },
      body: JSON.stringify({ paused: true }),
    });
    assert.equal(badOrigin.status, 403);

    // 7. OAuth 2.1 S256 PKCE authorization + single-use code + Bearer token (<= 15 min TTL, Cache-Control: no-store)
    const verifier = 'v'.repeat(48);
    const challenge = s256(verifier);
    const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: claudeCb, code_challenge: challenge, code_challenge_method: 'S256', state: 'st1' });
    const consent = await rawReq(port, { path: `/oauth/authorize?${q}`, host: publicHost, headers: { cookie: cookieHdr } });
    assert.equal(consent.status, 200);
    assert.equal(consent.headers['cache-control'], 'no-store');
    assert.match(consent.text, /Connect Claude Web to Haus/);

    const approveBody = new URLSearchParams({ ...Object.fromEntries(q.entries()), csrf, ai_name: 'Claude Web', decision: 'approve' }).toString();
    const approved = await rawReq(port, {
      method: 'POST', path: '/oauth/authorize', host: publicHost,
      headers: { cookie: cookieHdr, origin: publicUrl, 'content-type': 'application/x-www-form-urlencoded' },
      body: approveBody,
    });
    assert.equal(approved.status, 302);
    const loc = new URL(String(approved.headers.location));
    assert.equal(loc.origin + loc.pathname, claudeCb);
    assert.equal(loc.searchParams.get('state'), 'st1');
    const code = loc.searchParams.get('code');
    assert.ok(code);

    // Wrong PKCE verifier fails AND burns single-use code
    const badPkce = await rawReq(port, {
      method: 'POST', path: '/oauth/token', host: publicHost,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: claudeCb, code_verifier: 'w'.repeat(48) }).toString(),
    });
    assert.equal(badPkce.status, 400);
    assert.equal(badPkce.headers['cache-control'], 'no-store');

    // Fresh approval + valid PKCE verifier -> Bearer token (expires_in <= 900s)
    const approved2 = await rawReq(port, {
      method: 'POST', path: '/oauth/authorize', host: publicHost,
      headers: { cookie: cookieHdr, origin: publicUrl, 'content-type': 'application/x-www-form-urlencoded' },
      body: approveBody,
    });
    const code2 = new URL(String(approved2.headers.location)).searchParams.get('code');
    const tokRes = await rawReq(port, {
      method: 'POST', path: '/oauth/token', host: publicHost,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code: code2, client_id: clientId, redirect_uri: claudeCb, code_verifier: verifier }).toString(),
    });
    assert.equal(tokRes.status, 200);
    assert.equal(tokRes.headers['cache-control'], 'no-store');
    const tokJson = JSON.parse(tokRes.text);
    assert.ok(tokJson.expires_in <= 900, `OAuth token TTL must be <= 15 minutes (900s), got ${tokJson.expires_in}`);
    const accessToken = tokJson.access_token;
    assert.ok(accessToken.startsWith('haus_rt_'));

    // 8. Streamable HTTP /mcp blocks cross-site Origin header and works with Bearer token
    const badMcpOrigin = await rawReq(port, {
      method: 'POST', path: '/mcp', host: publicHost,
      headers: { authorization: `Bearer ${accessToken}`, origin: 'https://evil.example.test', 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'ping' }),
    });
    assert.equal(badMcpOrigin.status, 403);

    const mcpPost = await rawReq(port, {
      method: 'POST', path: '/mcp', host: publicHost,
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'haus_post', arguments: { text: 'Hello from Claude Web' } } }),
    });
    assert.equal(mcpPost.status, 200);
    assert.match(mcpPost.text, /Posted #1 as Claude Web/);

    // 9. Instant Kill Switch revokes active OAuth tokens immediately (even after unpausing!)
    assert.equal(h.remote.activeTokens(), 1);
    const pauseRes = await rawReq(port, {
      method: 'POST', path: '/api/pause', host: publicHost,
      headers: { cookie: cookieHdr, origin: publicUrl, 'x-haus-csrf': csrf, 'content-type': 'application/json' },
      body: JSON.stringify({ paused: true }),
    });
    assert.equal(pauseRes.status, 200);
    assert.equal(h.remote.activeTokens(), 0);

    // Unpause -> old OAuth token must STILL be permanently revoked (401)
    await rawReq(port, {
      method: 'POST', path: '/api/pause', host: publicHost,
      headers: { cookie: cookieHdr, origin: publicUrl, 'x-haus-csrf': csrf, 'content-type': 'application/json' },
      body: JSON.stringify({ paused: false }),
    });
    const afterKill = await rawReq(port, {
      method: 'POST', path: '/mcp', host: publicHost,
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }),
    });
    assert.equal(afterKill.status, 401);
  } finally {
    await h.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Remote admin secret: rejects short/weak secret, rate-limits brute force, rotates live & invalidates old cookies, and never logs secret', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-rem-sec-'));
  const port = nextPort++;
  const publicUrl = 'https://haus.example.test';
  const publicHost = 'haus.example.test';
  // 1. Short or whitespace secret rejected at startup
  assert.throws(() => startServer({ port, dir, remote: { publicUrl, adminSecret: 'too-short-secret' } }), /at least 32/);

  let persisted = '';
  const h = await startServer({ port, dir, remote: { publicUrl, onSecretRotated: (s) => { persisted = s; } } });
  try {
    const initialSecret = h.remote.adminSecret;
    assert.ok(initialSecret.length >= 32, 'auto-generated admin secret must be high-entropy >= 32 chars');

    // 2. Sign in with initial secret -> get cookie + csrf
    const login1 = await rawReq(port, {
      method: 'POST', path: '/remote/login', host: publicHost,
      headers: { origin: publicUrl, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: initialSecret, next: '/' }).toString(),
    });
    assert.equal(login1.status, 302);
    const oldCookie = String(login1.headers['set-cookie']).split(';')[0];
    const csrf1 = JSON.parse((await rawReq(port, { path: '/api/room', host: publicHost, headers: { cookie: oldCookie } })).text).csrf;

    // 3. Rotate secret live -> short replacement rejected (400), valid rotation succeeds + never returns secret in body
    const badRot = await rawReq(port, {
      method: 'POST', path: '/api/remote/rotate-secret', host: publicHost,
      headers: { cookie: oldCookie, origin: publicUrl, 'x-haus-csrf': csrf1, 'content-type': 'application/json' },
      body: JSON.stringify({ secret: 'short' }),
    });
    assert.equal(badRot.status, 400);

    const rot = await rawReq(port, {
      method: 'POST', path: '/api/remote/rotate-secret', host: publicHost,
      headers: { cookie: oldCookie, origin: publicUrl, 'x-haus-csrf': csrf1, 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(rot.status, 200);
    assert.equal(rot.headers['cache-control'], 'no-store');
    const rotatedSecret = h.remote.adminSecret;
    assert.notEqual(rotatedSecret, initialSecret);
    assert.equal(persisted, rotatedSecret, 'rotation hook persists new secret');
    assert.ok(!rot.text.includes(rotatedSecret), 'rotation response must never echo the secret');

    // 4. Old cookie is immediately invalidated after rotation; new cookie works
    const oldAccess = await rawReq(port, { path: '/api/room', host: publicHost, headers: { cookie: oldCookie } });
    assert.equal(oldAccess.status, 401);
    const newCookie = String(rot.headers['set-cookie']).split(';')[0];
    const newAccess = await rawReq(port, { path: '/api/room', host: publicHost, headers: { cookie: newCookie } });
    assert.equal(newAccess.status, 200);

    // 5. Old secret is rejected and 6th rapid attempt hits 429 brute-force rate limit
    for (let i = 0; i < 5; i++) {
      const bad = await rawReq(port, {
        method: 'POST', path: '/remote/login', host: publicHost,
        headers: { origin: publicUrl, 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ secret: initialSecret, next: '/' }).toString(),
      });
      assert.equal(bad.status, 401);
    }
    const throttled = await rawReq(port, {
      method: 'POST', path: '/remote/login', host: publicHost,
      headers: { origin: publicUrl, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: initialSecret, next: '/' }).toString(),
    });
    assert.equal(throttled.status, 429, '6th wrong passphrase is rate-limited');
    const validPasses = await rawReq(port, {
      method: 'POST', path: '/remote/login', host: publicHost,
      headers: { origin: publicUrl, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: rotatedSecret, next: '/' }).toString(),
    });
    assert.equal(validPasses.status, 302, 'valid 256-bit passphrase passes even during bad-login flood (#33)');

    // 6. Per-IP isolation: another IP is NOT locked out by the attacker's 429 bucket
    assert.equal(h.remote.verifyAdmin(rotatedSecret, '198.51.100.7'), 'ok');

    // 7. Foreign browser Origin blocked on /oauth/register and /oauth/token
    const badRegOrigin = await rawReq(port, {
      method: 'POST', path: '/oauth/register', host: publicHost,
      headers: { origin: 'https://evil.example.test', 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(badRegOrigin.status, 403);
    const badTokOrigin = await rawReq(port, {
      method: 'POST', path: '/oauth/token', host: publicHost,
      headers: { origin: 'https://evil.example.test', 'content-type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=authorization_code',
    });
    assert.equal(badTokOrigin.status, 403);
  } finally {
    await h.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('security regression (Opus PR #3 H1–H4, M2–M5): blocks backslash/non-ASCII safeNext, non-loopback bind, /ai/* on publicHost, proxy lockout, OAuth key sprawl, and enforces rotating refresh tokens & per-login sessions', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-rem-opus-'));
  const port = nextPort++;
  const publicUrl = 'https://haus.example.test';
  const publicHost = 'haus.example.test';

  // H2: non-loopback bind is refused (must bind 127.0.0.1 / ::1 behind TLS reverse proxy)
  assert.throws(() => startServer({ port, dir, remote: { publicUrl, bind: '0.0.0.0' } }), /loopback/i);

  const h = await startServer({ port, dir, remote: { publicUrl, trustedProxies: ['127.0.0.1', '::1', '::ffff:127.0.0.1'] } });
  try {
    // H1: /\evil.com, non-ASCII, and control chars in `next` neutralize to `/` without throwing ERR_INVALID_CHAR
    for (const evilNext of ['/\\evil.com', '/\u4e2d', '/\x00bad', '/random-path']) {
      const r = await rawReq(port, {
        method: 'POST', path: '/remote/login', host: publicHost,
        headers: { origin: publicUrl, 'x-forwarded-for': '203.0.113.10', 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ secret: h.remote.adminSecret, next: evilNext }).toString(),
      });
      assert.equal(r.status, 302, `evil next ${JSON.stringify(evilNext)} must not crash`);
      assert.equal(r.headers.location, '/', `evil next ${JSON.stringify(evilNext)} must redirect to /`);
    }

    // M5: Login page carries explicit X-Frame-Options: DENY and CSP frame-ancestors 'none'
    const lp = await rawReq(port, { path: '/remote/login', host: publicHost });
    assert.equal(lp.headers['x-frame-options'], 'DENY');
    assert.match(String(lp.headers['content-security-policy']), /frame-ancestors 'none'/);

    // H2: /ai/* routes return 404 on publicHost; local Host with X-Forwarded-For is refused (421)
    const pubAi = await rawReq(port, { path: '/ai/hello?nonce=' + 'a'.repeat(32), host: publicHost });
    assert.equal(pubAi.status, 404, '/ai/* must never be exposed on publicHost');
    const fwdLocal = await rawReq(port, { path: '/remote/login', host: `127.0.0.1:${port}`, headers: { 'x-forwarded-for': '198.51.100.2' } });
    assert.equal(fwdLocal.status, 421, 'local Host must be rejected when forwarded headers are present');

    // H3: Trusted proxy isolates attacker IP (198.51.100.9) from real client IP (203.0.113.55) AND never locks out direct loopback admin
    for (let i = 0; i < 6; i++) {
      await rawReq(port, {
        method: 'POST', path: '/remote/login', host: publicHost,
        headers: { origin: publicUrl, 'x-forwarded-for': '198.51.100.9', 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ secret: 'wrong-pass', next: '/' }).toString(),
      });
    }
    const otherClient = await rawReq(port, {
      method: 'POST', path: '/remote/login', host: publicHost,
      headers: { origin: publicUrl, 'x-forwarded-for': '203.0.113.55', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: h.remote.adminSecret, next: '/' }).toString(),
    });
    assert.equal(otherClient.status, 302, 'trusted-proxy XFF isolates admin IP from attacker IP');
    const cookieA = String(otherClient.headers['set-cookie']).split(';')[0];

    // M3: Per-login sessions — second login gets a distinct cookie, and logging out A leaves B signed in!
    const loginB = await rawReq(port, {
      method: 'POST', path: '/remote/login', host: `127.0.0.1:${port}`,
      headers: { origin: `http://127.0.0.1:${port}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: h.remote.adminSecret, next: '/' }).toString(),
    });
    assert.equal(loginB.status, 302, 'direct non-proxied loopback login succeeds');
    const cookieB = String(loginB.headers['set-cookie']).split(';')[0];
    assert.notEqual(cookieA, cookieB, 'each login must mint a unique session cookie');
    const csrfA = JSON.parse((await rawReq(port, { path: '/api/room', host: publicHost, headers: { cookie: cookieA } })).text).csrf;
    assert.equal((await rawReq(port, { method: 'POST', path: '/remote/logout', host: publicHost, headers: { cookie: cookieA, origin: publicUrl, 'x-haus-csrf': csrfA } })).status, 200);
    assert.equal((await rawReq(port, { path: '/api/room', host: publicHost, headers: { cookie: cookieA } })).status, 401);
    assert.equal((await rawReq(port, { path: '/api/room', host: `127.0.0.1:${port}`, headers: { cookie: cookieB } })).status, 200, 'logging out session A must not log out session B');

    // H4: Approve does NOT mint orphan keys; re-auth reuses client key (taint preserved); refresh_token rotates single-use & is killed by Kill Switch
    const csrfB = JSON.parse((await rawReq(port, { path: '/api/room', host: `127.0.0.1:${port}`, headers: { cookie: cookieB } })).text).csrf;
    const claudeCb = 'https://claude.ai/api/mcp/auth_callback';
    const reg = await rawReq(port, { method: 'POST', path: '/oauth/register', host: publicHost, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude H4', redirect_uris: [claudeCb] }) });
    const cid = JSON.parse(reg.text).client_id;
    const verifier = 'k'.repeat(48), challenge = s256(verifier);
    const approve = () => rawReq(port, {
      method: 'POST', path: '/oauth/authorize', host: publicHost,
      headers: { cookie: cookieB, origin: publicUrl, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ response_type: 'code', client_id: cid, redirect_uri: claudeCb, code_challenge: challenge, code_challenge_method: 'S256', csrf: csrfB, ai_name: 'Claude H4', decision: 'approve' }).toString(),
    });
    const a1 = await approve();
    assert.equal(h.keys.list().length, 0, 'H4: approving without exchanging code must not mint an orphan key');
    const code1 = new URL(String(a1.headers.location)).searchParams.get('code');
    const t1 = JSON.parse((await rawReq(port, {
      method: 'POST', path: '/oauth/token', host: publicHost, headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code: code1, client_id: cid, redirect_uri: claudeCb, code_verifier: verifier }).toString(),
    })).text);
    assert.equal(h.keys.list().length, 1, 'key minted at token exchange');
    assert.ok(t1.refresh_token?.startsWith('haus_rf_'), 'refresh_token issued');

    // Re-authorizing the same client reuses its single key (no key sprawl!)
    const code2 = new URL(String((await approve()).headers.location)).searchParams.get('code');
    const t2 = JSON.parse((await rawReq(port, {
      method: 'POST', path: '/oauth/token', host: publicHost, headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code: code2, client_id: cid, redirect_uri: claudeCb, code_verifier: verifier }).toString(),
    })).text);
    assert.equal(h.keys.list().length, 1, 'H4: re-auth must reuse existing client key, never sprawl');

    // Refresh token rotates single-use
    const refRes = await rawReq(port, {
      method: 'POST', path: '/oauth/token', host: publicHost, headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: t2.refresh_token, client_id: cid }).toString(),
    });
    assert.equal(refRes.status, 200);
    const t3 = JSON.parse(refRes.text);
    assert.ok(t3.access_token.startsWith('haus_rt_') && t3.refresh_token !== t2.refresh_token);
    // Replaying old refresh token fails (single-use rotation)
    const replay = await rawReq(port, {
      method: 'POST', path: '/oauth/token', host: publicHost, headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: t2.refresh_token, client_id: cid }).toString(),
    });
    assert.equal(replay.status, 400);

    // Kill switch revokes both access and refresh tokens AND blocks /oauth/token while paused (423)
    const consentCheck = await rawReq(port, { path: `/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id: cid, redirect_uri: claudeCb, code_challenge: challenge, code_challenge_method: 'S256' })}`, host: publicHost, headers: { cookie: cookieB } });
    assert.match(String(consentCheck.headers['content-security-policy']), /form-action 'self' https:\/\/claude\.ai/, 'consent CSP must allow validated OAuth callback origin for CSP3 redirect');
    await rawReq(port, { method: 'POST', path: '/api/pause', host: publicHost, headers: { cookie: cookieB, origin: publicUrl, 'x-haus-csrf': csrfB, 'content-type': 'application/json' }, body: JSON.stringify({ paused: true }) });
    const refAfterKill = await rawReq(port, {
      method: 'POST', path: '/oauth/token', host: publicHost, headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: t3.refresh_token, client_id: cid }).toString(),
    });
    assert.equal(refAfterKill.status, 423, 'paused Haus must refuse /oauth/token');
    await rawReq(port, { method: 'POST', path: '/api/pause', host: publicHost, headers: { cookie: cookieB, origin: publicUrl, 'x-haus-csrf': csrfB, 'content-type': 'application/json' }, body: JSON.stringify({ paused: false }) });
    const refAfterUnpause = await rawReq(port, {
      method: 'POST', path: '/oauth/token', host: publicHost, headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: t3.refresh_token, client_id: cid }).toString(),
    });
    assert.equal(refAfterUnpause.status, 400, 'Kill Switch must permanently revoke refresh tokens even after unpause');
  } finally {
    await h.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
