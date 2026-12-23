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
  const home = autoMintKeys(await startServer({ plainAddressForTests: true, port, dir }));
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
    assert.ok(room.sealNotices().some(n => /could not encrypt room\.json/i.test(n)), 'migration failure must be surfaced in sealNotices');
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

test('E1 N2 + N3: v0.2 patina-secret migrates at startup, sealNotices names .v02-backups on start 1, and start 2 clears all 3 backups', async () => {
  const { isSealedFile } = await import('../dist/seal.js');
  const dir = mkdtempSync(join(tmpdir(), 'haus-e1-n2-n3-'));
  try {
    const roomCanary = 'CANARY_N2_ROOM_99ab12';
    const keySecret = '0123456789abcdef.' + 'a'.repeat(64);
    const patinaCanary = 'b'.repeat(64);
    writeFileSync(join(dir, 'room.json'), JSON.stringify({ v: 1, next: 2, messages: [{ id: 1, who: 'you', ai: false, text: roomCanary, at: 1000 }], plans: [] }), { mode: 0o600 });
    writeFileSync(join(dir, 'ai-keys.json'), JSON.stringify({ v: 1, legacy: false, keys: [{ id: '0123456789abcdef', name: 'Claude', kind: 'claude-desktop', key: keySecret, at: 1000 }], retired: [] }), { mode: 0o600 });
    writeFileSync(join(dir, 'patina-secret'), patinaCanary, { mode: 0o600 });

    // Start 1: Room + AiKeys migrate ALL 3 files (including patina-secret without calling patina APIs)
    const r1 = new Room(dir);
    const k1 = new AiKeys(dir);
    assert.equal(r1.messages()[0].text, roomCanary);
    assert.equal(k1.list().length, 1);
    assert.equal(isSealedFile(join(dir, 'room.json')), true, 'room.json must be sealed on start 1');
    assert.equal(isSealedFile(join(dir, 'ai-keys.json')), true, 'ai-keys.json must be sealed on start 1');
    assert.equal(isSealedFile(join(dir, 'patina-secret')), true, 'patina-secret must be sealed on start 1 (N2)');

    // N3: sealNotices must list all 3 plain .v02-backup copies between start 1 and start 2
    const notices1 = r1.sealNotices();
    assert.ok(
      notices1.some(n => n.includes('room.json.v02-backup') && n.includes('ai-keys.json.v02-backup') && n.includes('patina-secret.v02-backup')),
      `expected .v02-backup notice on start 1, got: ${JSON.stringify(notices1)}`,
    );

    // Start 2: all 3 .v02-backup copies auto-deleted, notice clears, and zero-exclusion grep finds 0 hits
    const r2 = new Room(dir);
    const k2 = new AiKeys(dir);
    assert.equal(r2.messages()[0].text, roomCanary);
    assert.equal(k2.list().length, 1);
    assert.equal(readdirSync(dir).filter(f => f.endsWith('.v02-backup')).length, 0, 'all 3 .v02-backups must be removed on start 2');
    assert.equal(r2.sealNotices().some(n => n.includes('.v02-backup')), false, '.v02-backup notice must clear after start 2');

    for (const f of walkFiles(dir)) {
      const raw = readFileSync(f.path).toString('latin1');
      for (const secret of [roomCanary, keySecret, patinaCanary]) {
        assert.ok(!raw.includes(secret), `zero-exclusion grep found secret in ${f.name}`);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('E1 M5 (T1-T4 & T7): plain files are adopted and sealed with a standing notice (never locked out or silent)', async () => {
  const { isSealedFile, openInstallKey } = await import('../dist/seal.js');
  const { mkdirSync } = await import('node:fs');

  // T1: v0.2 folder hits migration fault on start 1, person quits, fault gone -> start 2 opens and seals!
  const t1 = mkdtempSync(join(tmpdir(), 'haus-e1-m5-t1-'));
  try {
    const plainRoom = JSON.stringify({ v: 1, next: 2, messages: [{ id: 1, who: 'you', ai: false, text: 'T1_MSG', at: 1000 }], plans: [] });
    writeFileSync(join(t1, 'room.json'), plainRoom, { mode: 0o600 });
    mkdirSync(join(t1, 'room.json.v02-backup'));
    const r1 = new Room(t1);
    assert.equal(r1.messages()[0].text, 'T1_MSG');
    rmSync(join(t1, 'room.json.v02-backup'), { recursive: true, force: true });
    const r2 = new Room(t1);
    assert.equal(r2.messages()[0].text, 'T1_MSG');
    assert.equal(isSealedFile(join(t1, 'room.json')), true, 'T1: start 2 must seal room.json');
    assert.ok(r2.sealNotices().some(n => /room\.json was not encrypted, so Haus encrypted it/i.test(n)));
  } finally { rmSync(t1, { recursive: true, force: true }); }

  // T2: key file exists from cut-off start 1, plain room.json still on disk -> start 2 opens and seals!
  const t2 = mkdtempSync(join(tmpdir(), 'haus-e1-m5-t2-'));
  try {
    openInstallKey(t2);
    writeFileSync(join(t2, 'room.json'), JSON.stringify({ v: 1, next: 2, messages: [{ id: 1, who: 'you', ai: false, text: 'T2_MSG', at: 1000 }], plans: [] }), { mode: 0o600 });
    const r = new Room(t2);
    assert.equal(r.messages()[0].text, 'T2_MSG');
    assert.equal(isSealedFile(join(t2, 'room.json')), true);
  } finally { rmSync(t2, { recursive: true, force: true }); }

  // T3 & T4: sealed room exists, plain ai-keys.json copied/written beside it -> opens, seals, and surfaces loud notice!
  const t4 = mkdtempSync(join(tmpdir(), 'haus-e1-m5-t4-'));
  try {
    const r = new Room(t4);
    r.post('you', false, 'sealed room');
    const kVal = 'fedcba9876543210.' + 'f'.repeat(64);
    writeFileSync(join(t4, 'ai-keys.json'), JSON.stringify({ v: 1, legacy: false, keys: [{ id: 'fedcba9876543210', name: 'Helper', kind: 'other', key: kVal, at: 1000 }], retired: [] }), { mode: 0o600 });
    const k = new AiKeys(t4);
    assert.equal(k.list().length, 1);
    assert.equal(isSealedFile(join(t4, 'ai-keys.json')), true, 'T4: plain ai-keys.json must be sealed');
    assert.ok(
      k.sealNotices().some(n => /ai-keys\.json was not encrypted, so Haus encrypted it/i.test(n)),
      `T4/T7: must surface standing plain-adoption notice, got: ${JSON.stringify(k.sealNotices())}`,
    );
  } finally { rmSync(t4, { recursive: true, force: true }); }
});
