// Issue #59 (G1 + G2):
// - G1: UI, start-here, SECURITY.md, THREAT_MODEL.md plainly state that connected AI apps keep their own powers
//   and Haus cannot click/type/run anything on the computer; level 0 & 1 text says "in Haus".
// - G2: messages posted through Remote Mode carry via: 'remote' and reach AIs marked "sent over the network",
//   while local messages do not; docs/VPS.md and docs/THREAT_MODEL.md state the Remote Mode admin secret scope.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../dist/server.js';

const ROOT = process.cwd();

test('#59 G1 + L16/L17: UI, start-here, SECURITY.md, and THREAT_MODEL.md plainly state connected AI apps keep their own powers and owner UI shows remote badge', () => {
  for (const rel of ['ui/room.html', 'tools/start-here.txt', 'SECURITY.md', 'docs/THREAT_MODEL.md']) {
    const text = readFileSync(join(ROOT, rel), 'utf8');
    assert.match(text, /Haus gives an AI no way to click, type, run a command or open a file/i, `${rel} must use L16 accurate AI-powers wording`);
    assert.match(text, /own permission\s+settings/i, `${rel} must point to each AI app's own permission settings`);
  }
  const roomJs = readFileSync(join(ROOT, 'ui/room.js'), 'utf8');
  assert.match(roomJs, /Haus tells your AIs to ask before they act\./);
  assert.match(roomJs, /In Haus, your AIs may bring ideas unasked\./);
  assert.match(roomJs, /m\.via === 'remote'/, 'L17: owner UI must render remote network badge');
  for (const rel of ['docs/VPS.md', 'docs/THREAT_MODEL.md']) {
    const text = readFileSync(join(ROOT, rel), 'utf8');
    assert.match(text, /sent over the network/i, `${rel} must mention the remote network message mark`);
    assert.match(text, /tool-capable AI apps as you/i, `${rel} must state Remote Mode admin secret scope`);
  }
});

test('#59 G2 + M9: Remote Mode messages carry via: remote and [sent over the network] to AIs, count as signed-in presence; local messages do not carry via', async () => {
  const localDir = mkdtempSync(join(tmpdir(), 'haus-59-local-'));
  const remoteDir = mkdtempSync(join(tmpdir(), 'haus-59-remote-'));
  let localSrv, remoteSrv;
  try {
    localSrv = await startServer({ plainAddressForTests: true, port: 4392, dir: localDir });
    remoteSrv = await startServer({ plainAddressForTests: true,
      port: 4391,
      dir: remoteDir,
      remote: { publicUrl: 'https://haus.example.test', adminSecret: 'admin-passphrase-for-issue59-test' },
    });
    // 1. Local message has NO via: 'remote'
    const lLaunch = await fetch(`http://127.0.0.1:4392/?t=${localSrv.launchSecret}`, { redirect: 'manual' });
    const lCookie = String(lLaunch.headers.get('set-cookie')).split(';')[0];
    const lTok = /#s=([a-f0-9]{64})/.exec(await lLaunch.text())?.[1];
    const lRes = await fetch('http://127.0.0.1:4392/api/messages', {
      method: 'POST',
      headers: { cookie: lCookie, 'x-haus-session': lTok, origin: 'http://127.0.0.1:4392', 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'typed locally at keyboard' }),
    });
    assert.equal(lRes.status, 200);
    const lMsg = await lRes.json();
    assert.equal(lMsg.via, undefined);

    // 2. Remote Mode message carries via: 'remote' AND counts as signed-in presence (M9)
    const rLogin = await fetch('http://127.0.0.1:4391/remote/login', {
      method: 'POST',
      headers: { origin: 'http://127.0.0.1:4391', 'content-type': 'application/x-www-form-urlencoded' },
      body: 'secret=admin-passphrase-for-issue59-test',
      redirect: 'manual',
    });
    assert.equal(rLogin.status, 302);
    const rCookie = String(rLogin.headers.get('set-cookie')).split(';')[0];
    const rRoom = await (await fetch('http://127.0.0.1:4391/api/room', { headers: { cookie: rCookie } })).json();
    const rPost = await fetch('http://127.0.0.1:4391/api/messages', {
      method: 'POST',
      headers: { cookie: rCookie, 'x-haus-csrf': rRoom.csrf, origin: 'http://127.0.0.1:4391', 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'sent from phone over remote gate' }),
    });
    assert.equal(rPost.status, 200);
    const rMsg = await rPost.json();
    assert.equal(rMsg.via, 'remote');
    assert.ok(remoteSrv.room.lastPersonAt() > 0, 'M9: signed-in Remote Mode action counts as presence');

    // Verify remote /mcp haus_read_room marks the message [sent over the network]
    const minted = remoteSrv.keys.mint('claude-desktop');
    assert.ok(typeof minted !== 'string');
    const mm = remoteSrv.room.mintMask({ aiKeyId: minted.key.id, aiName: minted.key.name, archetype: 'aperture', material: 'glass', rhythm: 'sweep', writeMark: 'diamond', origin: 'true_reflection' });
    assert.ok(typeof mm !== 'string');
    const mcpRead = remoteSrv.remote.handleMcp(
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'haus_read_room', arguments: {} } },
      minted.key,
      remoteSrv.room,
    );
    assert.equal(mcpRead.status, 200);
    assert.match(JSON.stringify(mcpRead.body), /\[sent over the network\]/);
  } finally {
    await localSrv?.close();
    await remoteSrv?.close();
    rmSync(localDir, { recursive: true, force: true });
    rmSync(remoteDir, { recursive: true, force: true });
  }
});
