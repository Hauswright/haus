// Plaintext grep & live E1 integration test (#52):
// Seeds a real Haus server with unique canary strings (message, task, note, AI bearer key, patina secret),
// then recursively scans every file in dataDir (excluding *.v02-backup, which is plain by design until deleted),
// haus.log, and /api/diagnostics -> ZERO hits.
// Note: on Linux/key-file mode, master.key sits beside the data, so this proves "no stray plaintext", not "protected against folder copy".
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../dist/server.js';
import { Room, patinaSecretFor } from '../dist/store.js';
import { AiKeys } from '../dist/keys.js';
import { SealedStoreError, isSealedFile } from '../dist/seal.js';
import { autoMintKeys } from './_mask-helper.mjs';

function walkFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walkFiles(p));
    else out.push({ name, path: p });
  }
  return out;
}

test('E1 plaintext grep: zero canary plaintext or keys anywhere in dataDir, haus.log, or /api/diagnostics', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-e1-grep-'));
  const port = 4489;
  const home = autoMintKeys(await startServer({ port, dir }));
  const base = `http://127.0.0.1:${port}`;
  try {
    // Launch browser session
    const lr = await fetch(`${base}/?t=${home.launchSecret}`, { redirect: 'manual' });
    const cookie = String(lr.headers.get('set-cookie')).split(';')[0];
    const localToken = /#s=([a-f0-9]{64})/.exec(await lr.text())?.[1];
    const hdr = { cookie, 'x-haus-session': localToken };
    const postHdr = { ...hdr, origin: base, 'content-type': 'application/json' };

    const msgCanary = 'CANARY_MSG_9f3c7e1a_NEVER_PLAIN';
    const taskCanary = 'CANARY_TASK_4b8d2e6f_NEVER_PLAIN';
    const noteCanary = 'CANARY_NOTE_7a1e5c9b_NEVER_PLAIN';

    // Mint an AI key (auto-minted mask) and seed message, task, note, and patina secret
    const mintedKey = home.keys.mint('claude-desktop', 'ClaudeCanary').key.key;
    const keySecret = mintedKey.split('.')[1];
    const aiHdr = { authorization: `Bearer ${mintedKey}`, 'content-type': 'application/json' };

    assert.equal((await fetch(`${base}/api/messages`, { method: 'POST', headers: postHdr, body: JSON.stringify({ text: msgCanary }) })).status, 200);
    assert.equal((await fetch(`${base}/ai/tasks`, { method: 'POST', headers: aiHdr, body: JSON.stringify({ title: taskCanary, owner: 'me' }) })).status, 200);
    assert.equal((await fetch(`${base}/ai/notes`, { method: 'POST', headers: aiHdr, body: JSON.stringify({ text: noteCanary }) })).status, 200);
    const patinaSecret = patinaSecretFor(dir);

    // Flush to disk and inspect diagnostics
    home.room.flush();
    const diagText = await (await fetch(`${base}/api/diagnostics`, { headers: hdr })).text();

    // Verify all sealed files carry HAUSENC1 header
    assert.ok(isSealedFile(join(dir, 'room.json')), 'room.json must be sealed');
    assert.ok(isSealedFile(join(dir, 'ai-keys.json')), 'ai-keys.json must be sealed');
    assert.ok(isSealedFile(join(dir, 'patina-secret')), 'patina-secret must be sealed');

    const canaries = [msgCanary, taskCanary, noteCanary, keySecret, patinaSecret];
    for (const c of canaries) {
      assert.ok(!diagText.includes(c), `/api/diagnostics must never contain ${c.slice(0, 12)}`);
    }

    // Recursively grep every file in dataDir (excluding *.v02-backup which is plain by design until user deletes it)
    for (const f of walkFiles(dir)) {
      if (f.name.endsWith('.v02-backup')) continue;
      const raw = readFileSync(f.path).toString('latin1');
      for (const c of canaries) {
        assert.ok(!raw.includes(c), `plaintext canary leaked in ${f.name}`);
      }
    }
  } finally {
    await home.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('E1 fail-closed in Room & AiKeys: tampered sealed file throws SealedStoreError and is never renamed or overwritten', () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-e1-failclosed-'));
  try {
    const r = new Room(dir);
    r.post('you', false, 'important data');
    r.flush();
    const k = new AiKeys(dir);
    k.mint('claude-desktop', 'Claude');

    // Flip 1 byte in room.json -> new Room(dir) must throw SealedStoreError and NOT rename to .unreadable-*
    const roomFile = join(dir, 'room.json');
    const tamperedRoom = Buffer.from(readFileSync(roomFile));
    tamperedRoom[tamperedRoom.length - 1] ^= 0xff;
    writeFileSync(roomFile, tamperedRoom);
    assert.throws(() => new Room(dir), SealedStoreError);
    assert.equal(readdirSync(dir).filter(f => f.startsWith('room.json.unreadable-')).length, 0, 'must never rename a tampered HAUSENC1 file');
    assert.ok(readFileSync(roomFile).equals(tamperedRoom), 'tampered room.json must stay untouched on disk');

    // Flip 1 byte in ai-keys.json -> new AiKeys(dir) must throw SealedStoreError and NOT rename to .unreadable-*
    const keysFile = join(dir, 'ai-keys.json');
    const tamperedKeys = Buffer.from(readFileSync(keysFile));
    tamperedKeys[tamperedKeys.length - 1] ^= 0xff;
    writeFileSync(keysFile, tamperedKeys);
    assert.throws(() => new AiKeys(dir), SealedStoreError);
    assert.equal(readdirSync(dir).filter(f => f.startsWith('ai-keys.json.unreadable-')).length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('E1 M2: a fault during v0.2 plain-file migration never renames room.json and keeps messages loaded', async () => {
  const { mkdirSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'haus-e1-m2-fault-'));
  try {
    const plainRoom = JSON.stringify({ v: 1, next: 2, messages: [{ id: 1, who: 'you', ai: false, text: 'must not lose this', at: 1000 }], plans: [] });
    writeFileSync(join(dir, 'room.json'), plainRoom, { mode: 0o600 });
    // Force copyFileSync to fail by putting a directory at room.json.v02-backup
    mkdirSync(join(dir, 'room.json.v02-backup'));

    const room = new Room(dir);
    assert.equal(room.messages().length, 1, 'valid plain room must still load when migration faults');
    assert.equal(room.messages()[0].text, 'must not lose this');
    assert.equal(readdirSync(dir).filter(f => f.startsWith('room.json.unreadable-')).length, 0, 'valid plain file must NEVER be renamed .unreadable-*');
    assert.ok(room.sealNotices().some(n => /Could not seal room\.json/i.test(n)), 'migration failure must be surfaced in sealNotices');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('E1 M3: after v0.2 upgrade + second start, .v02-backup is removed and zero-exclusion grep finds 0 hits', () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-e1-m3-upgrade-'));
  try {
    const canary = 'CANARY_V02_UPGRADE_7e4d1c9a';
    writeFileSync(join(dir, 'room.json'), JSON.stringify({ v: 1, next: 2, messages: [{ id: 1, who: 'you', ai: false, text: canary, at: 1000 }], plans: [] }), { mode: 0o600 });

    // Start 1: migrates plain room.json -> sealed + creates .v02-backup
    const r1 = new Room(dir);
    assert.equal(r1.messages()[0].text, canary);
    assert.ok(readdirSync(dir).includes('room.json.v02-backup'));

    // Start 2: opens sealed room.json cleanly -> auto-deletes .v02-backup
    const r2 = new Room(dir);
    assert.equal(r2.messages()[0].text, canary);
    assert.equal(readdirSync(dir).includes('room.json.v02-backup'), false, '.v02-backup must be removed on second start');

    // Recursive grep over the ENTIRE folder with ZERO exclusions -> 0 hits!
    for (const f of walkFiles(dir)) {
      const raw = readFileSync(f.path).toString('latin1');
      assert.ok(!raw.includes(canary), `zero-exclusion grep found canary in ${f.name}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('E1 L4: a HAUSENC1 file that decrypts to non-room JSON throws SealedStoreError and is never renamed', async () => {
  const { openInstallKey, writeSealedText } = await import('../dist/seal.js');
  const dir = mkdtempSync(join(tmpdir(), 'haus-e1-l4-'));
  try {
    const { imk } = openInstallKey(dir);
    writeSealedText(join(dir, 'room.json'), '{"not":"a haus room"}', imk, 'room');
    assert.throws(() => new Room(dir), (e) => e instanceof SealedStoreError && e.code === 'BAD_CONTENT');
    assert.equal(readdirSync(dir).filter(f => f.startsWith('room.json.unreadable-')).length, 0, 'HAUSENC1 file must NEVER be renamed .unreadable-*');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
