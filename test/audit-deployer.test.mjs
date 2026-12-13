import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { AuditLog, verifyChain, checkpoint, checkCheckpoint } from '../dist/audit.js';
import { Deployer, approvalPayload, touchesProtected } from '../dist/deployer.js';
import { sha256 } from '../dist/ids.js';

test('the audit chain catches any edit, and a checkpoint catches a rewrite', () => {
  const log = new AuditLog();
  log.append('ana', 'theme', { to: 'dark' }, 1); log.append('ana-ai', 'layout', {}, 2); log.append('root', 'invite', {}, 3);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const cp = checkpoint(log.head(), privateKey);
  const e = log.entries();
  assert.ok(verifyChain(e).ok); assert.ok(checkCheckpoint(e, cp, publicKey));
  const edited = e.map((x, i) => i === 1 ? { ...x, actor: 'someone-else' } : x);
  assert.deepEqual(verifyChain(edited), { ok: false, brokenAt: 1 });
  // A full rewrite with fresh hashes passes the chain check but not the admin's checkpoint.
  const fake = new AuditLog(); fake.append('ana', 'theme', { to: 'dark' }, 1); fake.append('x', 'y', {}, 2); fake.append('root', 'invite', {}, 3);
  assert.ok(verifyChain(fake.entries()).ok);
  assert.equal(checkCheckpoint(fake.entries(), cp, publicKey), false);
  // Entries handed out are copies: changing them changes nothing in the log.
  log.entries()[0].detail.to = 'hacked';
  assert.equal(log.entries()[0].detail.to, 'dark');
});

test('the deployer ships only the exact build an admin signed, once, in time', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const evil = generateKeyPairSync('ed25519');
  const d = new Deployer(new Map([['root', publicKey]]));
  const build = Buffer.from('room build v1');
  const now = 10_000;
  const mk = (over = {}, key = privateKey) => {
    const a = { buildHash: sha256(build), nonce: 'n1', expiresAt: now + 60_000, admin: 'root', touchesProtected: false, ...over };
    return { ...a, sig: sign(null, approvalPayload(a), key).toString('base64') };
  };
  assert.equal(d.check(Buffer.from('room build v1 + backdoor'), mk(), false, now).ok, false);
  assert.equal(d.check(build, mk({}, evil.privateKey), false, now).ok, false);
  assert.equal(d.check(build, mk({ admin: 'ana-ai' }), false, now).ok, false);
  assert.equal(d.check(build, mk({ expiresAt: now + 3_600_000 }), false, now).ok, false, 'too long-lived');
  assert.equal(d.check(build, mk(), true, now).ok, false, 'protected change not disclosed to the admin');
  const tampered = { ...mk(), touchesProtected: true };
  assert.equal(d.check(build, tampered, true, now).ok, false, 'flag changed after signing');
  assert.equal(d.check(build, mk(), false, now).ok, true);
  assert.equal(d.check(build, mk(), false, now).ok, false, 'replay');
  assert.equal(d.check(build, mk({ nonce: 'n2' }), false, now + 120_000).ok, false, 'expired');
});

test('protected paths are decided by the deployer', () => {
  assert.equal(touchesProtected(['src/client/theme.ts']), false);
  assert.equal(touchesProtected(['src/policy.ts']), true);
  assert.equal(touchesProtected(['./package.json']), true);
  assert.equal(touchesProtected(['src/x/../policy.ts']), true);
});
