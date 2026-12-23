// E1 Step 2 tests (#52): Windows DPAPI constant-script contract, no silent fallback,
// recovery key creation & restore, honest Home protection wording (item #7), and live win32 DPAPI round-trip.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import {
  DPAPI_WRAP_SCRIPT,
  DPAPI_UNWRAP_SCRIPT,
  dpapiWrapper,
  createDpapiWrapper,
  openInstallKey,
  createRecoveryKeyFile,
  recoverInstallKey,
  hasRecoveryKey,
  SealedStoreError,
  RECOVERY_KEY_FILE,
} from '../dist/seal.js';
import { Room } from '../dist/store.js';
import { AiKeys } from '../dist/keys.js';
import { startServer } from '../dist/server.js';

test('E1 Step 2 item #1 + M6: DPAPI PowerShell scripts are constant, use [Console]::In/Out + .NET ProtectedData, full System32 path, no Bypass, no env override', () => {
  for (const script of [DPAPI_WRAP_SCRIPT, DPAPI_UNWRAP_SCRIPT]) {
    assert.ok(script.includes('[Console]::In.ReadToEnd()'), 'must read key bytes from stdin only');
    assert.ok(script.includes('[Console]::Out.Write('), 'must write key bytes to stdout only');
    assert.ok(script.includes('[System.Security.Cryptography.ProtectedData]::'), 'must use .NET ProtectedData');
    assert.ok(script.includes('DataProtectionScope]::CurrentUser'), 'must use CurrentUser scope');
    assert.ok(!/ConvertTo-SecureString|ConvertFrom-SecureString/i.test(script), 'must not pass key material to PowerShell cmdlets');
  }
  const sealSrc = readFileSync(new URL('../src/seal.ts', import.meta.url), 'utf8');
  assert.ok(!sealSrc.includes('HAUS_POWERSHELL_EXE'), 'M6: shipped code must not allow env override of PowerShell binary');
  assert.ok(!sealSrc.includes("'-ExecutionPolicy'"), 'M6: must not pass -ExecutionPolicy Bypass');
  assert.ok(sealSrc.includes("winSystemExe('WindowsPowerShell\\\\v1.0\\\\powershell.exe')"), 'M6: must resolve full System32 PowerShell path via winSystemExe');
});

test('E1 Step 2: no silent fallback to master.key when DPAPI fails (e.g. PowerShell blocked)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-dpapi-nosilent-'));
  try {
    const blockedWrapper = createDpapiWrapper(join(dir, 'nonexistent-powershell-exe'));
    assert.throws(
      () => openInstallKey(dir, blockedWrapper),
      (e) => e instanceof SealedStoreError && e.code === 'DPAPI_FAILED' && /--allow-keyfile-fallback/.test(e.message) && /Nothing was changed on disk/.test(e.message),
    );
    assert.equal(existsSync(join(dir, 'master.key')), false, 'must NEVER silently create plain master.key on DPAPI failure');
    assert.equal(existsSync(join(dir, 'master.key.dpapi')), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('E1 Step 2 item #2 + #7 + M7: recovery key API, replace confirmation gate, WRONG_RECOVERY_KEY message, restore flow, and honest Home wording', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-recovery-api-'));
  const srv = await startServer({ plainAddressForTests: true, port: 4397, dir });
  try {
    const base = 'http://127.0.0.1:4397';
    const launchRes = await fetch(`${base}/?t=${srv.launchSecret}`, { redirect: 'manual' });
    const cookie = String(launchRes.headers.get('set-cookie')).split(';')[0];
    const localToken = /#s=([a-f0-9]{64})/.exec(await launchRes.text())?.[1];
    assert.ok(cookie && localToken);
    const hdr = { cookie, 'x-haus-session': localToken };
    const postHdr = { ...hdr, 'content-type': 'application/json', origin: base };

    // Item #7: GET /api/room exposes honest protection posture
    const room1 = await (await fetch(`${base}/api/room`, { headers: hdr })).json();
    assert.ok(room1.protection, 'GET /api/room must include protection');
    if (room1.protection.mode === 'keyfile') {
      assert.equal(room1.protection.statusLine, 'Key file beside the data: a copied folder can be opened');
      assert.ok(!/encrypted|🔒|🔐/i.test(room1.protection.statusLine), 'keyfile statusLine must never say encrypted or show a padlock');
    } else {
      assert.equal(room1.protection.statusLine, 'Protected by your Windows account');
    }

    // Item #7 + M7 static check on ui/room.js drawProtection
    const uiJs = readFileSync(new URL('../ui/room.js', import.meta.url), 'utf8');
    const drawIdx = uiJs.indexOf('function drawProtection(');
    assert.ok(drawIdx > 0, 'ui/room.js must define drawProtection');
    const drawSnippet = uiJs.slice(drawIdx, drawIdx + 1200);
    assert.ok(!/🔒|🔐/.test(drawSnippet), 'drawProtection must not render a padlock icon');
    assert.ok(!/\bencrypted\b/i.test(drawSnippet), 'drawProtection must not use the bare word encrypted');
    assert.ok(drawSnippet.includes('recovery key created'), 'M7: status line must say recovery key created (not saved)');

    // Item #2: skipping recovery key without explicit understood: true is refused (400)
    const badSkip = await fetch(`${base}/api/recovery-key/skip`, { method: 'POST', headers: postHdr, body: JSON.stringify({}) });
    assert.equal(badSkip.status, 400);

    // Skipping with understood: true persists recoveryDismissed
    const okSkip = await fetch(`${base}/api/recovery-key/skip`, { method: 'POST', headers: postHdr, body: JSON.stringify({ understood: true }) });
    assert.equal(okSkip.status, 200);
    assert.equal((await okSkip.json()).protection.recoveryDismissed, true);

    // Creating first recovery key succeeds
    const created1 = await (await fetch(`${base}/api/recovery-key/create`, { method: 'POST', headers: postHdr, body: '{}' })).json();
    assert.equal(created1.ok, true);
    assert.match(created1.recoveryKey, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);
    // v0.3.4: shown only; nothing is written until its last group is typed back
    assert.equal(hasRecoveryKey(dir), false);
    assert.equal(created1.protection.recoveryPending, true);
    const typeBack = (k, g = k.split('-').at(-1)) => fetch(`${base}/api/recovery-key/confirm`, { method: 'POST', headers: postHdr, body: JSON.stringify({ lastGroup: g }) });
    const wrongGroup = await typeBack(created1.recoveryKey, created1.recoveryKey.split('-')[0] === created1.recoveryKey.split('-').at(-1) ? 'ZZZZ' : created1.recoveryKey.split('-')[0]);
    assert.equal(wrongGroup.status, 400); assert.equal(hasRecoveryKey(dir), false, 'a wrong group writes nothing');
    const ok1 = await (await typeBack(created1.recoveryKey, ` ${created1.recoveryKey.split('-').at(-1).toLowerCase()} `)).json();
    assert.equal(ok1.ok, true, 'case and spaces are ignored');
    assert.equal(hasRecoveryKey(dir), true);
    assert.equal(ok1.protection.hasRecoveryKey, true);
    assert.equal(ok1.protection.recoveryConfirmed, true);
    assert.equal(ok1.protection.recoveryDismissed, false);
    assert.equal((await typeBack(created1.recoveryKey)).status, 409, 'nothing waits once confirmed');

    // M7: replacing an existing recovery key WITHOUT confirmReplace: true is refused (409)
    const unconfirmedReplace = await fetch(`${base}/api/recovery-key/create`, { method: 'POST', headers: postHdr, body: '{}' });
    assert.equal(unconfirmedReplace.status, 409, 'M7: replacing recovery key without confirmReplace must return 409');

    // M7: replacing WITH confirmReplace: true succeeds and invalidates the first key
    const created2 = await (await fetch(`${base}/api/recovery-key/create`, { method: 'POST', headers: postHdr, body: JSON.stringify({ confirmReplace: true }) })).json();
    assert.equal(created2.ok, true);
    assert.notEqual(created2.recoveryKey, created1.recoveryKey);
    const fileBefore = readFileSync(join(dir, 'master.key.recovery'));
    assert.ok(readFileSync(join(dir, 'master.key.recovery')).equals(fileBefore), 'until typed back, the old key stays');
    assert.equal((await typeBack(created2.recoveryKey)).status, 200);
    assert.ok(!readFileSync(join(dir, 'master.key.recovery')).equals(fileBefore), 'typed back: the new key replaces it');

    // Post a secret message, close server, delete the install key file, then test old key vs newest key
    srv.room.post('you', false, 'RECOVER_ME_CANARY_9876');
    await srv.close();

    const keyFile = join(dir, room1.protection.mode === 'dpapi' ? 'master.key.dpapi' : 'master.key');
    unlinkSync(keyFile);
    assert.throws(() => new Room(dir), (e) => e instanceof SealedStoreError && e.code === 'MISSING_KEY');

    // M7: old/wrong recovery key gets distinct WRONG_RECOVERY_KEY message mentioning replacement
    assert.throws(
      () => recoverInstallKey(dir, created1.recoveryKey),
      (e) => e instanceof SealedStoreError && e.code === 'WRONG_RECOVERY_KEY' && /does not match master\.key\.recovery/i.test(e.message) && /newest one/i.test(e.message),
    );

    // Newest recovery key restores access to room.json
    const recovered = recoverInstallKey(dir, created2.recoveryKey);
    recovered.imk.fill(0);
    assert.equal(existsSync(keyFile), true);
    const reopened = new Room(dir);
    assert.ok(reopened.messages().some(m => m.text === 'RECOVER_ME_CANARY_9876'));

    // Recovery keys must never appear in haus.log
    const logPath = join(dir, 'haus.log');
    if (existsSync(logPath)) {
      const logTxt = readFileSync(logPath, 'utf8');
      assert.ok(!logTxt.includes(created1.recoveryKey) && !logTxt.includes(created2.recoveryKey), 'recovery keys must never be logged');
    }
  } finally {
    try { await srv.close(); } catch { /* already closed */ }
    rmSync(dir, { recursive: true, force: true });
  }
});

test('E1 Step 2 (Windows live): DPAPI wraps/unwraps IMK, hides raw bytes, seals Room+AiKeys, and fails closed on tamper', { skip: process.platform !== 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-dpapi-live-'));
  try {
    const imk = randomBytes(32);
    const wrapped = dpapiWrapper.wrap(imk);
    assert.ok(wrapped.length > 32, 'DPAPI blob must be larger than raw 32-byte key');
    assert.ok(!wrapped.includes(imk), 'DPAPI blob must not contain raw IMK bytes');
    assert.ok(!wrapped.toString('latin1').includes(imk.toString('base64')), 'DPAPI blob must not contain base64 IMK');
    const unwrapped = dpapiWrapper.unwrap(wrapped);
    assert.ok(unwrapped.equals(imk), 'DPAPI unwrap must recover exact IMK');

    // Full Room + AiKeys round-trip under default Windows DPAPI wrapper
    const room = new Room(dir);
    assert.equal(room.protection().mode, 'dpapi');
    assert.equal(room.protection().statusLine, 'Protected by your Windows account');
    room.post('you', false, 'WINDOWS_DPAPI_CANARY_5512');
    const keys = new AiKeys(dir);
    keys.mint('claude-desktop');
    assert.equal(existsSync(join(dir, 'master.key.dpapi')), true);
    assert.equal(existsSync(join(dir, 'master.key')), false);

    // Reopen cleanly
    const room2 = new Room(dir);
    assert.equal(room2.messages()[0].text, 'WINDOWS_DPAPI_CANARY_5512');

    // Create recovery key & verify file exists
    const rk = createRecoveryKeyFile(dir, openInstallKey(dir, dpapiWrapper).imk);
    assert.equal(existsSync(join(dir, RECOVERY_KEY_FILE)), true);
    assert.match(rk, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);

    // Tamper master.key.dpapi -> must throw DPAPI_FAILED and never create master.key
    const dpapiPath = join(dir, 'master.key.dpapi');
    const bad = Buffer.from(readFileSync(dpapiPath));
    bad[bad.length - 1] ^= 0xff;
    writeFileSync(dpapiPath, bad);
    assert.throws(() => new Room(dir), (e) => e instanceof SealedStoreError && e.code === 'DPAPI_FAILED');
    assert.equal(existsSync(join(dir, 'master.key')), false, 'must never fall back to master.key on tamper');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
