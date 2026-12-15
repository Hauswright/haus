// Revert-to-fail proof for Issue #33 (Remote Mode lockout & DCR eviction):
// - B4/B5: 70 bad logins from 70 IPs (with --trust-proxy) -> owner with right secret gets 302
// - B6/B7: NO --trust-proxy, attacker 6 bad logins -> 6th bad gets 429, owner with right secret gets 302
// - B17: owner registers client, then 40 stranger registrations from 10 IPs -> owner's /oauth/authorize shows consent page (200)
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

test('Issue #33 (B4/B5 + B17): right passphrase passes during 70-IP bad-login flood & recent DCR client survives 40 stranger registrations', async () => {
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
    // B5: owner with right secret from a fresh IP MUST get 302 (never 429)
    const b5 = await rawReq(port, {
      method: 'POST', path: '/remote/login', host: publicHost,
      headers: { origin: publicUrl, 'x-forwarded-for': '198.51.100.42', 'content-type': 'application/x-www-form-urlencoded' },
      body: `secret=${encodeURIComponent(secret)}&next=%2F`,
    });
    assert.equal(b5.status, 302, 'B5: owner with valid 256-bit passphrase must pass even during bad-login flood');
    const cookie = String(b5.headers['set-cookie']).split(';')[0];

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
  } finally {
    await h.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Issue #33 (B6/B7): without --trust-proxy, owner with right passphrase still gets 302 after attacker bad-login flood', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-issue33-b-'));
  const port = 4534;
  const publicHost = 'haus.example.test';
  const publicUrl = `https://${publicHost}`;
  const h = await startServer({ port, dir, remote: { publicUrl } });
  const secret = h.remote.adminSecret;
  try {
    // B6: attacker sends 6 bad logins (all land in same shared bucket)
    const badStatuses = [];
    for (let i = 0; i < 6; i++) {
      const r = await rawReq(port, {
        method: 'POST', path: '/remote/login', host: publicHost,
        headers: { origin: publicUrl, 'content-type': 'application/x-www-form-urlencoded' },
        body: `secret=bad-${i}&next=%2F`,
      });
      badStatuses.push(r.status);
    }
    assert.equal(badStatuses[5], 429, 'B6: 6th bad login still rate-limited');

    // B7: owner with right secret MUST still get 302
    const b7 = await rawReq(port, {
      method: 'POST', path: '/remote/login', host: publicHost,
      headers: { origin: publicUrl, 'content-type': 'application/x-www-form-urlencoded' },
      body: `secret=${encodeURIComponent(secret)}&next=%2F`,
    });
    assert.equal(b7.status, 302, 'B7: owner with valid passphrase must not be locked out without --trust-proxy');
  } finally {
    await h.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
