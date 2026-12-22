// Revert-to-fail proof for Issue #29 + Issue #43:
// - Bare GET / returns 401 with no Set-Cookie (A3-A6 return 401).
// - Valid GET /?t=<launchSecret> succeeds EVEN with Sec-Fetch-Site: cross-site (file:// open-home.html in real browsers!)
//   and redirects 302 to /#s=<localToken> with HttpOnly SameSite=Strict cookie.
// - Issue #43: cookie ALONE (as stolen by another 127.0.0.1 port) gets 401 on /api/room, /api/events, /api/pause, /api/plans/:id.
// - Cookie + X-Haus-Session: <localToken> succeeds (200), and POST /api/events/ticket issues a single-use SSE ticket.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../dist/server.js';
import { windowsOpenWays } from '../dist/connect.js';
import { mintTestMask } from './_mask-helper.mjs';

test('Issue #29 + #43: bare GET / fails, file:// cross-site ?t= succeeds -> /#s=<localToken>, and cookie-only fails 401 on /api/*', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-issue29-43-'));
  const port = 4529;
  const base = `http://127.0.0.1:${port}`;
  const srv = await startServer({ port, dir });
  try {
    const minted = srv.keys.mint('claude-code', 'Claude').key;
    mintTestMask(srv, minted.id);
    const aiKey = minted.key;

    // A1: AI proposes a vault plan ("Wire the savings...")
    const a1 = await fetch(`${base}/ai/plans`, {
      method: 'POST',
      headers: { authorization: `Bearer ${aiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Wire the savings', steps: ['Send wire transfer to external account'] }),
    });
    assert.equal(a1.status, 200);
    const plan = await a1.json();
    assert.equal(plan.state, 'waiting');

    // A2: AI key on the person's sign route -> 401
    const a2 = await fetch(`${base}/api/plans/${plan.id}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${aiKey}`, origin: base, 'content-type': 'application/json' },
      body: JSON.stringify({ sign: true }),
    });
    assert.equal(a2.status, 401);

    // A3: Bare GET / gets 401 (plain message, no inline style) and NO Set-Cookie header
    const bare = await fetch(`${base}/`, { redirect: 'manual' });
    assert.equal(bare.status, 401);
    assert.equal(bare.headers.get('set-cookie'), null);
    const bareBody = await bare.text();
    assert.match(bareBody, /Start Haus again to open your Home\./);
    assert.ok(!/style=/i.test(bareBody));

    // Wrong ?t= -> 401, no cookie
    const badToken = await fetch(`${base}/?t=0000000000000000000000000000000000000000000000000000000000000000`, { redirect: 'manual' });
    assert.equal(badToken.status, 401);
    assert.equal(badToken.headers.get('set-cookie'), null);

    // Real-browser file:// -> http://127.0.0.1 redirect sends Sec-Fetch-Site: cross-site — MUST succeed with valid ?t=
    const launch = await fetch(`${base}/?t=${srv.launchSecret}`, {
      redirect: 'manual',
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    assert.equal(launch.status, 200, 'valid ?t= must succeed even with Sec-Fetch-Site: cross-site (file:// open-home.html)');
    assert.match(await launch.text(), new RegExp(`url=/\\?h=[0-9a-f]{16}#s=${srv.localToken}`));
    const setCookie = launch.headers.get('set-cookie') ?? '';
    assert.match(setCookie, /^haus=[a-f0-9]+; HttpOnly; SameSite=Strict; Path=\/$/);
    const cookie = setCookie.split(';')[0];

    // Issue #43: Stolen cookie ALONE (from another 127.0.0.1 port) MUST get 401 on every /api/* route
    assert.equal((await fetch(`${base}/api/room`, { headers: { cookie } })).status, 401, '#43: cookie alone cannot read /api/room');
    assert.equal((await fetch(`${base}/api/events`, { headers: { cookie } })).status, 401, '#43: cookie alone cannot open /api/events');
    assert.equal((await fetch(`${base}/api/plans/${plan.id}`, {
      method: 'POST',
      headers: { cookie, origin: base, 'content-type': 'application/json' },
      body: JSON.stringify({ sign: true }),
    })).status, 401, '#43: cookie alone cannot sign plans');
    assert.equal((await fetch(`${base}/api/control`, {
      method: 'POST',
      headers: { cookie, origin: base, 'content-type': 'application/json' },
      body: JSON.stringify({ level: 4, confirm: true, doubleConfirm: true }),
    })).status, 401, '#43: cookie alone cannot raise control level');
    assert.equal(srv.room.plan(plan.id)?.state, 'waiting');
    assert.equal(srv.room.control(), 0);

    // Authenticated GET / returns 200 HTML
    const homePage = await fetch(`${base}/`, { headers: { cookie } });
    assert.equal(homePage.status, 200);
    assert.match(await homePage.text(), /<title>Haus: Home<\/title>/);

    // Cookie + X-Haus-Session succeeds on /api/room and /api/pause
    const sessionHdrs = { cookie, 'x-haus-session': srv.localToken };
    assert.equal((await fetch(`${base}/api/room`, { headers: sessionHdrs })).status, 200);
    const pause = await fetch(`${base}/api/pause`, {
      method: 'POST',
      headers: { ...sessionHdrs, origin: base, 'content-type': 'application/json' },
      body: JSON.stringify({ paused: true }),
    });
    assert.equal(pause.status, 200);
    assert.equal((await fetch(`${base}/ai/room`, { headers: { authorization: `Bearer ${aiKey}` } })).status, 423);

    // Single-use SSE ticket works once and fails on reuse
    const tkRes = await fetch(`${base}/api/events/ticket`, {
      method: 'POST',
      headers: { ...sessionHdrs, origin: base, 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(tkRes.status, 200);
    const { ticket } = await tkRes.json();
    assert.ok(ticket && ticket.length >= 32);
    const ac = new AbortController();
    const sse1 = await fetch(`${base}/api/events?ticket=${ticket}`, { headers: { cookie }, signal: ac.signal });
    assert.equal(sse1.status, 200);
    ac.abort();
    const sse2 = await fetch(`${base}/api/events?ticket=${ticket}`, { headers: { cookie } });
    assert.equal(sse2.status, 401, 'SSE ticket must be single-use');

    // A6: Cookie alone cannot lift the pause
    const a6 = await fetch(`${base}/api/pause`, {
      method: 'POST',
      headers: { cookie, origin: base, 'content-type': 'application/json' },
      body: JSON.stringify({ paused: false }),
    });
    assert.equal(a6.status, 401);
    assert.equal((await fetch(`${base}/ai/room`, { headers: { authorization: `Bearer ${aiKey}` } })).status, 423);

    // Windows launcher allows opening 0600 open-home.html
    assert.ok(windowsOpenWays('C:\\Users\\Hauswright\\AppData\\Roaming\\Haus\\open-home.html').length >= 2);
  } finally {
    await srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
