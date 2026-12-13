import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuditLog, verifyChain, checkpoint, checkCheckpoint } from '../dist/audit.js';
import { Deployer, approvalPayload, isProtectedPath, buildHash, FileNonceStore, MemoryNonceStore } from '../dist/deployer.js';

test('the audit chain catches any edit, and a checkpoint catches a rewrite', () => {
  const log = new AuditLog();
  log.append('ana', 'theme', { to: 'dark' }, 1); log.append('ana-ai', 'layout', {}, 2); log.append('root', 'invite', {}, 3);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const cp = checkpoint(log.head(), privateKey);
  const e = log.entries();
  assert.ok(verifyChain(e).ok); assert.ok(checkCheckpoint(e, cp, publicKey));
  assert.deepEqual(verifyChain(e.map((x, i) => i === 1 ? { ...x, actor: 'someone-else' } : x)), { ok: false, brokenAt: 1 });
  const fake = new AuditLog(); fake.append('ana', 'theme', { to: 'dark' }, 1); fake.append('x', 'y', {}, 2); fake.append('root', 'invite', {}, 3);
  assert.ok(verifyChain(fake.entries()).ok);
  assert.equal(checkCheckpoint(fake.entries(), cp, publicKey), false);
});

test('nobody can change the log through what append or entries hand back', () => {
  const log = new AuditLog();
  const detail = { to: 'dark', nested: { a: 1 } };
  const r = log.append('ana', 'theme', detail, 1);
  r.detail.to = 'hacked'; detail.nested.a = 999; log.entries()[0].detail.to = 'hacked';
  assert.equal(log.entries()[0].detail.to, 'dark'); assert.equal(log.entries()[0].detail.nested.a, 1);
  assert.ok(verifyChain(log.entries()).ok);
});

test('the log refuses values that would hash ambiguously', () => {
  const log = new AuditLog();
  for (const bad of [{ d: new Date(0) }, { m: new Map() }, { n: NaN }, { f: () => 1 }, { u: undefined }])
    assert.throws(() => log.append('ana', 'x', bad), JSON.stringify(Object.keys(bad)));
});

const files = o => new Map(Object.entries(o).map(([k, v]) => [k, Buffer.from(v)]));
const running = files({ 'src/policy.ts': 'p1', 'src/ui/theme.ts': 't1' });

function setup(nonces = new MemoryNonceStore()) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const d = new Deployer(new Map([['root', publicKey]]), 'install-A', nonces);
  const now = 10_000;
  const mk = (next, over = {}, key = privateKey) => {
    const a = { installId: 'install-A', buildHash: buildHash(next), nonce: 'nonce-0123456789ab', expiresAt: now + 60_000, admin: 'root', touchesProtected: false, ...over };
    return { ...a, sig: sign(null, approvalPayload(a), key).toString('base64') };
  };
  return { d, mk, now, privateKey };
}

test('the deployer ships only the exact build an admin signed, for this install, once, in time', () => {
  const { d, mk, now } = setup();
  const uiOnly = files({ 'src/policy.ts': 'p1', 'src/ui/theme.ts': 't2' });
  const evil = generateKeyPairSync('ed25519');
  assert.equal(d.check(running, files({ 'src/policy.ts': 'p1', 'src/ui/theme.ts': 't2 + backdoor' }), mk(uiOnly), now).ok, false);
  assert.equal(d.check(running, uiOnly, mk(uiOnly, {}, evil.privateKey), now).ok, false);
  assert.equal(d.check(running, uiOnly, mk(uiOnly, { admin: 'ana-ai' }), now).ok, false);
  assert.equal(d.check(running, uiOnly, mk(uiOnly, { installId: 'install-B' }), now).ok, false, 'other install');
  assert.equal(d.check(running, uiOnly, mk(uiOnly, { expiresAt: now + 3_600_000 }), now).ok, false, 'too long-lived');
  assert.equal(d.check(running, uiOnly, { ...mk(uiOnly), touchesProtected: true }, now).ok, false, 'flag changed after signing');
  assert.equal(d.check(running, uiOnly, mk(uiOnly), now).ok, true);
  assert.equal(d.check(running, uiOnly, mk(uiOnly), now).ok, false, 'replay');
});

test('the deployer works out protected changes itself', () => {
  const { d, mk, now } = setup();
  const sneaky = files({ 'src/policy.ts': 'p2', 'src/ui/theme.ts': 't1' });
  assert.equal(d.check(running, sneaky, mk(sneaky), now).ok, false, 'protected change not disclosed');
  const added = files({ 'src/policy.ts': 'p1', 'src/ui/theme.ts': 't1', 'src/new-helper.ts': 'x' });
  assert.equal(d.check(running, added, mk(added, { nonce: 'nonce-x123456789abc' }), now).ok, false, 'new file outside UI folders is protected');
  assert.equal(d.check(running, sneaky, mk(sneaky, { touchesProtected: true, nonce: 'nonce-y123456789abc' }), now).ok, true);
});

test('used approvals survive a restart and a second deployer process', () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-'));
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const mkD = () => new Deployer(new Map([['root', publicKey]]), 'install-A', new FileNonceStore(dir));
  const d1 = mkD(), d2 = mkD(); // two processes started before either deploys
  const next = files({ 'src/policy.ts': 'p1', 'src/ui/theme.ts': 't9' });
  const now = 10_000;
  const a = { installId: 'install-A', buildHash: buildHash(next), nonce: 'nonce-0123456789ab', expiresAt: now + 60_000, admin: 'root', touchesProtected: false };
  const ap = { ...a, sig: sign(null, approvalPayload(a), privateKey).toString('base64') };
  assert.equal(d1.check(running, next, ap, now).ok, true);
  const r2 = d2.check(running, next, ap, now);
  assert.equal(r2.ok, false); assert.equal(r2.reason, 'approval already used');
  const r3 = mkD().check(running, next, ap, now); // after a restart
  assert.equal(r3.reason, 'approval already used');
  // A truly separate process, sharing only the nonce folder, also refuses it.
  const dist = fileURLToPath(new URL('../dist/deployer.js', import.meta.url));
  const script = join(dir, 'other.mjs');
  writeFileSync(script, `import { FileNonceStore } from ${JSON.stringify(dist)}; console.log(new FileNonceStore(${JSON.stringify(dir)}).claim(${JSON.stringify(ap.nonce)}));`);
  assert.equal(execFileSync(process.execPath, [script]).toString().trim(), 'false');
});

test('a build with two paths for the same file is refused', () => {
  const { d, mk, now } = setup();
  for (const other of ['SRC/UI/THEME.ts', 'src/ui/theme.ts.', 'src/ui/theme.ts ']) {
    const dup = files({ 'src/policy.ts': 'p1', 'src/ui/theme.ts': 't1', [other]: 'evil' });
    assert.equal(d.check(running, dup, mk(dup, { touchesProtected: true }), now).reason, 'build has two paths for the same file', other);
  }
  const nfc = files({ 'src/policy.ts': 'p1', 'src/ui/caf\u00e9.ts': 'a', 'src/ui/cafe\u0301.ts': 'b' });
  assert.equal(d.check(running, nfc, mk(nfc, { touchesProtected: true }), now).reason, 'build has two paths for the same file');
  assert.equal(isProtectedPath('src/ui/x::$DATA'), true);
});

test('protected paths: every variant of a security file is caught; only UI folders are free', () => {
  for (const p of ['src/policy.ts', 'src//policy.ts', 'src\\policy.ts', 'SRC/policy.ts', 'src/./policy.ts', './src/policy.ts', '/abs/x', '../x', 'src/ui/../policy.ts', 'src/ids.ts', 'src/messages.ts', 'src/safe.ts', '.npmrc', 'package.json'])
    assert.equal(isProtectedPath(p), true, p);
  for (const p of ['src/ui/theme.ts', 'src/client/panel.ts', 'assets/logo.png']) assert.equal(isProtectedPath(p), false, p);
});

test('users control their own data: details can be deleted, the signed stub and the chain still check', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const log = new AuditLog();
  log.append('ana-ai', 'look', { patch: { scale: 1.1 } }, 1, 'ana');
  log.append('bo-ai', 'post', { text: 'hi' }, 2, 'bo');
  const cp = checkpoint(log.head(), privateKey);
  assert.throws(() => log.remove(0, { id: 'bo', kind: 'human', role: 'member' }, 3), /about/);
  assert.throws(() => log.remove(0, { id: 'ana-ai', kind: 'ai' }, 3));
  assert.ok(log.remove(0, { id: 'ana', kind: 'human', role: 'member' }, 3));
  const e = log.entries();
  assert.equal(e[0].detail, undefined); assert.equal(e[0].salt, undefined); assert.equal(e[0].actor, 'ana-ai'); assert.deepEqual(e[0].removed, { by: 'ana', at: 3 });
  assert.equal(e[2].action, 'removed-details');
  assert.ok(verifyChain(e).ok); assert.ok(checkCheckpoint(e, cp, publicKey), 'old checkpoints still hold');
  const quiet = e.map(x => ({ ...x })); quiet[1] = { ...quiet[1], detail: undefined, salt: undefined, removed: { by: 'host', at: 9 } };
  assert.equal(verifyChain(quiet).ok, false, 'details stripped without a logged removal');
  const noFlag = e.map(x => ({ ...x })); noFlag[1] = { ...noFlag[1], detail: undefined };
  assert.equal(verifyChain(noFlag).ok, false);
  const blame = e.map(x => ({ ...x })); blame[0] = { ...blame[0], actor: 'bo-ai' };
  assert.equal(verifyChain(blame).ok, false, 'the stub still names who acted');
  assert.equal(log.remove(0, { id: 'root', kind: 'human', role: 'admin' }, 4), false, 'already removed');
});
