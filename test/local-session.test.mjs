// Revert-to-fail proof for Issue #29: bare GET / never hands out the local session cookie.
// Reproduces Lathe's A1-A6 attack sequence from check-session-and-remote.mjs:
//   A1 AI proposes a vault plan ("Wire the savings...") -> 200 state=waiting
//   A2 AI key on the person's sign route                -> 401
//   A3 bare GET / returns 401 + no cookie; sign attempt -> 401 (plan stays waiting)
//   A4 raise freedom level to 4 without launchSecret    -> 401 (control stays 0)
//   A5 person uses GET /?t=<launchSecret> -> 302 + cookie; pauses AIs -> AI read gets 423
//   A6 bare GET / cannot lift the pause                 -> 401 (AI read still 423)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../dist/server.js';
import { windowsOpenWays } from '../dist/connect.js';

test('Issue #29: bare GET / never sets a local session cookie (A1-A6 proof) while /?t=<launchSecret> succeeds', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-issue29-'));
  const port = 4529;
  const base = `http://127.0.0.1:${port}`;
  const srv = await startServer({ port, dir });
  try {
    const aiKey = srv.keys.mint('claude-code', 'Claude').key.key;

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

    // A3: Bare GET / gets 401 and NO Set-Cookie header; cannot sign the plan
    const bare = await fetch(`${base}/`, { redirect: 'manual' });
    assert.equal(bare.status, 401, 'bare GET / must return 401');
    assert.equal(bare.headers.get('set-cookie'), null, 'bare GET / must NEVER set a cookie');
    const badToken = await fetch(`${base}/?t=0000000000000000000000000000000000000000000000000000000000000000`, { redirect: 'manual' });
    assert.equal(badToken.status, 401);
    assert.equal(badToken.headers.get('set-cookie'), null);
    const crossSite = await fetch(`${base}/?t=${srv.launchSecret}`, {
      redirect: 'manual',
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    assert.equal(crossSite.status, 401, 'cross-site /?t=<secret> must be rejected');
    assert.equal(crossSite.headers.get('set-cookie'), null);

    const a3 = await fetch(`${base}/api/plans/${plan.id}`, {
      method: 'POST',
      headers: { origin: base, 'content-type': 'application/json' },
      body: JSON.stringify({ sign: true }),
    });
    assert.equal(a3.status, 401);
    assert.equal(srv.room.plan(plan.id)?.state, 'waiting');

    // A4: Attempting to raise freedom level to 4 without launchSecret -> 401
    const a4 = await fetch(`${base}/api/control`, {
      method: 'POST',
      headers: { origin: base, 'content-type': 'application/json' },
      body: JSON.stringify({ level: 4, confirm: true, doubleConfirm: true }),
    });
    assert.equal(a4.status, 401);
    assert.equal(srv.room.control(), 0);

    // A5: Legitimate launcher GET /?t=<launchSecret> -> 302 / with HttpOnly SameSite=Strict cookie
    const launch = await fetch(`${base}/?t=${srv.launchSecret}`, { redirect: 'manual' });
    assert.equal(launch.status, 302);
    assert.equal(launch.headers.get('location'), '/');
    const setCookie = launch.headers.get('set-cookie') ?? '';
    assert.match(setCookie, /^haus=[a-f0-9]+; HttpOnly; SameSite=Strict; Path=\/$/);
    const cookie = setCookie.split(';')[0];

    // Authenticated GET / now returns 200 HTML
    const homePage = await fetch(`${base}/`, { headers: { cookie } });
    assert.equal(homePage.status, 200);
    assert.match(await homePage.text(), /<title>Haus: Home<\/title>/);

    // Person pauses AIs -> AI read gets 423
    const pause = await fetch(`${base}/api/pause`, {
      method: 'POST',
      headers: { cookie, origin: base, 'content-type': 'application/json' },
      body: JSON.stringify({ paused: true }),
    });
    assert.equal(pause.status, 200);
    assert.equal((await fetch(`${base}/ai/room`, { headers: { authorization: `Bearer ${aiKey}` } })).status, 423);

    // A6: Another local process doing bare GET / gets no cookie and cannot lift the pause
    const bare2 = await fetch(`${base}/`, { redirect: 'manual' });
    assert.equal(bare2.status, 401);
    assert.equal(bare2.headers.get('set-cookie'), null);
    const a6 = await fetch(`${base}/api/pause`, {
      method: 'POST',
      headers: { origin: base, 'content-type': 'application/json' },
      body: JSON.stringify({ paused: false }),
    });
    assert.equal(a6.status, 401);
    assert.equal((await fetch(`${base}/ai/room`, { headers: { authorization: `Bearer ${aiKey}` } })).status, 423);

    // Windows launcher allows opening 0600 open-home.html without passing secret on OS command line
    const ways = windowsOpenWays('C:\\Users\\Hauswright\\AppData\\Roaming\\Haus\\open-home.html');
    assert.ok(ways.length >= 2, 'windowsOpenWays must allow open-home.html');
  } finally {
    await srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
