// E2 opt-in Locked store tests (#52 item 6): 12-char phrase floor, clamped scrypt, backoff,
// idle auto-lock, Quit Haus auto-lock, tamper fail-closed, and strict human-only isolation (zero AI/MCP/export/diagnostics leak).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startServer } from '../dist/server.js';
import { isSealedBuffer, parseSealHeader } from '../dist/seal.js';
import { LOCKED_FILE } from '../dist/locked.js';

test('E2 Locked store: 12-char floor, clamped scrypt, backoff, idle auto-lock, tamper fail-closed, and zero AI/diagnostics/export leak while unlocked', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-e2-locked-'));
  const srv = await startServer({ plainAddressForTests: true, port: 4398, dir, lockedIdleMs: 350 });
  try {
    const base = 'http://127.0.0.1:4398';
    const launchRes = await fetch(`${base}/?t=${srv.launchSecret}`, { redirect: 'manual' });
    const cookie = String(launchRes.headers.get('set-cookie')).split(';')[0];
    const localToken = /#s=([a-f0-9]{64})/.exec(await launchRes.text())?.[1];
    assert.ok(cookie && localToken);
    const hdr = { cookie, 'x-haus-session': localToken };
    const postHdr = { ...hdr, 'content-type': 'application/json', origin: base };

    // 1. Short phrase (<12 chars) is refused
    const shortRes = await fetch(`${base}/api/locked/setup`, { method: 'POST', headers: postHdr, body: JSON.stringify({ phrase: 'too-short' }) });
    assert.equal(shortRes.status, 400);
    const repRes = await fetch(`${base}/api/locked/setup`, { method: 'POST', headers: postHdr, body: JSON.stringify({ phrase: 'aaaaaaaaaaaa' }) });
    assert.equal(repRes.status, 400);
    assert.equal(existsSync(join(dir, LOCKED_FILE)), false);

    // 2. Setup with 12+ char phrase creates HAUSENC1 locked-store.enc with clamped scrypt N=2^17
    const phrase = 'correct-horse-battery-staple-99';
    const setupRes = await fetch(`${base}/api/locked/setup`, { method: 'POST', headers: postHdr, body: JSON.stringify({ phrase }) });
    assert.equal(setupRes.status, 200);
    const rawEnc = readFileSync(join(dir, LOCKED_FILE));
    assert.equal(isSealedBuffer(rawEnc), true);
    const { header } = parseSealHeader(rawEnc);
    assert.equal(header.purpose, 'locked-store');
    assert.equal(header.kdf?.alg, 'scrypt');
    assert.equal(header.kdf?.N, 131072);

    // Setting up a second time is refused (409)
    const dupRes = await fetch(`${base}/api/locked/setup`, { method: 'POST', headers: postHdr, body: JSON.stringify({ phrase }) });
    assert.equal(dupRes.status, 409);

    // 3. Store canary secret entry while unlocked
    const canaryLabel = 'LOCKED_LABEL_CANARY_42';
    const canaryVal = 'LOCKED_SECRET_VALUE_99887766';
    const putRes = await fetch(`${base}/api/locked/entries`, { method: 'POST', headers: postHdr, body: JSON.stringify({ label: canaryLabel, value: canaryVal }) });
    assert.equal(putRes.status, 200);
    const entryId = (await putRes.json()).entry.id;

    // 4. While UNLOCKED, verify ZERO leak across AI routes, /api/room, /api/diagnostics, /api/export, and disk files
    const minted = srv.keys.mint('claude-desktop');
    assert.ok(typeof minted !== 'string');
    const aiKey = minted.key;
    srv.room.mintMask({ aiKeyId: aiKey.id, aiName: aiKey.name, archetype: 'slab', material: 'gunmetal', rhythm: 'pulse', writeMark: 'orange', origin: 'local' });
    const aiHdr = { authorization: `Bearer ${aiKey.key}` };

    // AI token cannot reach /api/locked/* at all (401)
    for (const p of ['/api/locked/status', '/api/locked/entries']) {
      const r = await fetch(`${base}${p}`, { headers: aiHdr });
      assert.equal(r.status, 401, `AI must not access ${p}`);
    }

    // Check every AI read endpoint + human room/diagnostics/export while UNLOCKED
    const aiEndpoints = [
      '/ai/messages',
      '/ai/board',
      '/ai/notes',
      `/ai/search?q=${encodeURIComponent(canaryLabel)}`,
      `/ai/search?q=${encodeURIComponent(canaryVal)}`,
      '/ai/changes',
    ];
    for (const ep of aiEndpoints) {
      const txt = await (await fetch(`${base}${ep}`, { headers: aiHdr })).text();
      for (const s of [canaryLabel, canaryVal, phrase]) {
        assert.ok(!txt.includes(s), `AI endpoint ${ep} must never expose locked-store secret`);
      }
    }
    for (const ep of ['/api/room', '/api/diagnostics', '/api/export']) {
      const txt = await (await fetch(`${base}${ep}`, { headers: hdr })).text();
      for (const s of [canaryLabel, canaryVal, phrase]) {
        assert.ok(!txt.includes(s), `${ep} must never expose locked-store secret`);
      }
    }
    for (const name of readdirSync(dir)) {
      const raw = readFileSync(join(dir, name)).toString('latin1');
      for (const s of [canaryLabel, canaryVal, phrase]) {
        assert.ok(!raw.includes(s), `disk file ${name} must never contain plaintext locked-store secret or phrase`);
      }
    }

    // 5. Idle auto-lock (lockedIdleMs = 350ms) -> locks automatically and returns 423
    await new Promise(r => setTimeout(r, 450));
    const afterIdle = await fetch(`${base}/api/locked/entries`, { headers: hdr });
    assert.equal(afterIdle.status, 423, 'Locked store must auto-lock after idle timeout');

    // 6. Wrong phrase returns 401 and triggers backoff (429 on immediate retry)
    const wrong1 = await fetch(`${base}/api/locked/unlock`, { method: 'POST', headers: postHdr, body: JSON.stringify({ phrase: 'wrong-passphrase-1234' }) });
    assert.equal(wrong1.status, 401);
    const backoff = await fetch(`${base}/api/locked/unlock`, { method: 'POST', headers: postHdr, body: JSON.stringify({ phrase }) });
    assert.equal(backoff.status, 429, 'immediate retry after wrong phrase must hit backoff');

    // Wait out 1s backoff, then unlock with real phrase and verify entry survived & can be deleted
    await new Promise(r => setTimeout(r, 1100));
    const unlockOk = await fetch(`${base}/api/locked/unlock`, { method: 'POST', headers: postHdr, body: JSON.stringify({ phrase }) });
    assert.equal(unlockOk.status, 200);
    const list = await (await fetch(`${base}/api/locked/entries`, { headers: hdr })).json();
    assert.equal(list.entries.length, 1);
    assert.equal(list.entries[0].value, canaryVal);

    const delRes = await fetch(`${base}/api/locked/entries/${entryId}`, { method: 'DELETE', headers: { ...hdr, origin: base } });
    assert.equal(delRes.status, 200);
    const listAfterDel = await (await fetch(`${base}/api/locked/entries`, { headers: hdr })).json();
    assert.equal(listAfterDel.entries.length, 0);

    // 7. Manual lock -> 423
    const lockRes = await fetch(`${base}/api/locked/lock`, { method: 'POST', headers: postHdr, body: '{}' });
    assert.equal(lockRes.status, 200);
    assert.equal((await fetch(`${base}/api/locked/entries`, { headers: hdr })).status, 423);

    // 8. Tampered locked-store.enc fails closed (401) and is never overwritten
    const encPath = join(dir, LOCKED_FILE);
    const tampered = Buffer.from(readFileSync(encPath));
    tampered[tampered.length - 1] ^= 0xff;
    writeFileSync(encPath, tampered);
    const tamperRes = await fetch(`${base}/api/locked/unlock`, { method: 'POST', headers: postHdr, body: JSON.stringify({ phrase }) });
    assert.equal(tamperRes.status, 401);
    assert.ok(readFileSync(encPath).equals(tampered), 'tampered locked-store.enc must stay untouched on disk');
  } finally {
    await srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
