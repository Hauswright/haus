// Revert-to-fail proof for Issue #33 (Remote Mode lockout, N1 per-IP brute-force stop, & N2/N3 owner DCR slots):
// - B4/B5: 70 bad logins from 70 IPs -> owner from fresh IP gets 302 (skips global ceiling)
// - N1: same rate-limited IP gets 429 even with the right secret (stops 3,000/s fast guessing)
// - B17 + N2/N3: after 32 stranger registrations fill the stranger pool, owner's existing client survives AND
//   owner-opened registration window lets a new AI register (201) and see the consent page (200)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { request } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../dist/server.js';

const REDIRECT_URI = 'https://claude.ai/api/mcp/auth_callback';

function rawReq(port, { method = 'GET', path = '/', host, headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({
      hostname: '127.0.0.1',
      port,
      method,
      path,
      headers: { ...(host ? { host } : {}), ...headers },
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { text += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

test('Issue #33 (B4/B5 + N1 + B17 + N2/N3): fresh-IP owner passes global flood, same-IP brute-force stopped at 5/min, and owner DCR window bypasses 32-stranger flood', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-issue33-a-'));
  const port = 4533;
  const publicHost = 'haus.example.test';
  const publicUrl = `https://${publicHost}`;
  const h = await startServer({ port, dir, remote: { publicUrl, trustedProxies: ['127.0.0.1'] } });
  const secret = h.remote.adminSecret;
  try {
    // B4: 70 bad logins from 70 distinct IPs
    for (let i = 1; i <= 70; i++) {
      await rawReq(port, {
        method: 'POST', path: '/remote/login', host: publicHost,
        headers: { origin: publicUrl, 'x-forwarded-for': `203.0.113.${i}`, 'content-type': 'application/x-www-form-urlencoded' },
        body: `secret=wrong-password-${i}&next=%2F`,
      });
    }
    // B5: owner with right secret from a fresh IP MUST get 302 (skips global ceiling)
    const b5 = await rawReq(port, {
      method: 'POST', path: '/remote/login', host: publicHost,
      headers: { origin: publicUrl, 'x-forwarded-for': '198.51.100.42', 'content-type': 'application/x-www-form-urlencoded' },
      body: `secret=${encodeURIComponent(secret)}&next=%2F`,
    });
    assert.equal(b5.status, 302, 'B5: owner with valid passphrase from fresh IP passes during global flood');
    const cookie = String(b5.headers['set-cookie']).split(';')[0];
    const roomJson = JSON.parse((await rawReq(port, { path: '/api/room', host: publicHost, headers: { cookie, 'x-forwarded-for': '198.51.100.42' } })).text);
    const csrf = roomJson.csrf;

    // N1: an already rate-limited IP gets 429 even when submitting the right secret (no 3,000/s fast guessing)
    for (let k = 0; k < 5; k++) {
      const bad = await rawReq(port, {
        method: 'POST', path: '/remote/login', host: publicHost,
        headers: { origin: publicUrl, 'x-forwarded-for': '198.51.100.99', 'content-type': 'application/x-www-form-urlencoded' },
        body: `secret=guess-${k}&next=%2F`,
      });
      assert.ok(bad.status === 401 || bad.status === 429);
    }
    const n1 = await rawReq(port, {
      method: 'POST', path: '/remote/login', host: publicHost,
      headers: { origin: publicUrl, 'x-forwarded-for': '198.51.100.99', 'content-type': 'application/x-www-form-urlencoded' },
      body: `secret=${encodeURIComponent(secret)}&next=%2F`,
    });
    assert.equal(n1.status, 429, 'N1: per-IP limit must block even the right secret once that IP is rate-limited');

    // B17: owner registers a client, then 40 stranger registrations arrive from 10 distinct IPs
    const regOwner = await rawReq(port, {
      method: 'POST', path: '/oauth/register', host: publicHost,
      headers: { 'x-forwarded-for': '198.51.100.42', 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'Owner Claude', redirect_uris: [REDIRECT_URI] }),
    });
    assert.equal(regOwner.status, 201);
    const ownerClientId = JSON.parse(regOwner.text).client_id;

    for (let ip = 1; ip <= 10; ip++) {
      for (let k = 0; k < 4; k++) {
        await rawReq(port, {
          method: 'POST', path: '/oauth/register', host: publicHost,
          headers: { 'x-forwarded-for': `192.0.2.${ip}`, 'content-type': 'application/json' },
          body: JSON.stringify({ client_name: `Stranger-${ip}-${k}`, redirect_uris: [REDIRECT_URI] }),
        });
      }
    }

    const verifier = 'v'.repeat(48);
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const authPath = `/oauth/authorize?response_type=code&client_id=${encodeURIComponent(ownerClientId)}&redirect_uri=${encodeURIComponent(REDIRECT_URI)}&code_challenge=${challenge}&code_challenge_method=S256&state=ok`;
    const b17 = await rawReq(port, {
      path: authPath, host: publicHost,
      headers: { cookie, 'x-forwarded-for': '198.51.100.42' },
    });
    assert.equal(b17.status, 200, 'B17: owner client must not be evicted within 5-minute grace window');
    assert.match(b17.text, /Owner Claude/);

    // N2/N3: even when all stranger slots are full, owner opens 5-minute registration window -> new AI registers 201 + consent 200
    const openWin = await rawReq(port, {
      method: 'POST', path: '/api/remote/open-registration', host: publicHost,
      headers: { cookie, origin: publicUrl, 'x-haus-csrf': csrf, 'x-forwarded-for': '198.51.100.42', 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(openWin.status, 200);
    const regNew = await rawReq(port, {
      method: 'POST', path: '/oauth/register', host: publicHost,
      headers: { 'x-forwarded-for': '198.51.100.77', 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'Owner New AI', redirect_uris: [REDIRECT_URI] }),
    });
    assert.equal(regNew.status, 201, 'N2/N3: owner registration window must allow new AI registration even during stranger flood');
    const newId = JSON.parse(regNew.text).client_id;
    const consentNew = await rawReq(port, {
      path: `/oauth/authorize?response_type=code&client_id=${encodeURIComponent(newId)}&redirect_uri=${encodeURIComponent(REDIRECT_URI)}&code_challenge=${challenge}&code_challenge_method=S256&state=ok2`,
      host: publicHost,
      headers: { cookie, 'x-forwarded-for': '198.51.100.42' },
    });
    assert.equal(consentNew.status, 200);
    assert.match(consentNew.text, /Owner New AI/);
  } finally {
    await h.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
