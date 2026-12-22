// Dry-run & hardening tests for tools/install-vps.sh (writes nothing to the host).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = join(ROOT, 'tools', 'install-vps.sh');

test('install-vps.sh --print-only outputs hardened systemd sandbox + Caddyfile (HSTS, 128KB cap, no /api/* compression, header scrubbing)', () => {
  const out = execFileSync('bash', [SCRIPT, '--print-only', 'haus.example.com'], { encoding: 'utf8' });
  assert.ok(out.includes('User=haus'));
  assert.ok(out.includes('EnvironmentFile=-/etc/haus/haus.env'));
  assert.ok(out.includes('UMask=0077'));
  assert.ok(out.includes('NoNewPrivileges=yes'));
  assert.ok(out.includes('CapabilityBoundingSet='));
  assert.ok(out.includes('ProtectProc=invisible'));
  assert.ok(out.includes('MemoryMax=512M'));
  assert.ok(out.includes('--remote --public-url https://haus.example.com --trust-proxy 127.0.0.1'));
  assert.ok(out.includes('Strict-Transport-Security'));
  assert.ok(out.includes('max_size 128KB'));
  assert.ok(out.includes('not path /api/* /oauth/* /remote/* /mcp'));
  assert.ok(out.includes('reverse_proxy 127.0.0.1:4317'));
  assert.ok(out.includes('flush_interval -1'));
  assert.ok(out.includes('header_up X-Forwarded-For {remote_host}'));
  assert.ok(out.includes('header_up -X-Forwarded-Host'));

  const src = readFileSync(SCRIPT, 'utf8');
  assert.ok(!/\|\s*bash\b/.test(src), 'install-vps.sh must never pipe curl into bash');
  assert.ok(!src.includes('chown -R "$HAUS_USER:$HAUS_USER" "$APP_DIR"'), 'install-vps.sh must keep APP_DIR root-owned (no service-to-root privesc)');
  assert.ok(src.includes('chown -R root:root "$APP_DIR"'));
  assert.ok(src.includes('chmod 0700 "$APP_DIR/.git"'));
});

test('install-vps.sh rejects malformed or injected domain names', { skip: process.platform === 'win32' ? 'Ubuntu bash installer tested on Linux' : false }, () => {
  for (const bad of [
    '',
    'https://haus.example.com',
    'haus.example.com;rm -rf /',
    'haus.example.com\nExecStart=/bin/sh',
    'UPPER.example.com',
    'localhost',
  ]) {
    assert.throws(
      () => execFileSync('bash', [SCRIPT, '--print-only', bad], { stdio: 'pipe', encoding: 'utf8' }),
      `must reject invalid domain: ${JSON.stringify(bad)}`,
    );
  }
});

test('install-vps.sh installs a pinned release tag, never whatever master is, and refuses option-like refs', { skip: process.platform === 'win32' ? 'Ubuntu bash installer test' : false }, () => {
  const src = readFileSync(SCRIPT, 'utf8');
  const now = readFileSync(new URL('../VERSION', import.meta.url), 'utf8').trim();
  assert.ok(src.includes(`REPO_REF="\${HAUS_REF:-${now}}"`), 'default ref is this version\'s release tag');
  assert.ok(src.includes(`(default: ${now})`), 'and the help says the same');
  assert.ok(!/checkout master|pull --ff-only origin master/.test(src), 'no install from moving master');
  const r = spawnSync('bash', [SCRIPT, '--print-only', 'haus.example.com'], { env: { ...process.env, HAUS_REF: '--upload-pack=touch /tmp/x' }, encoding: 'utf8' });
  assert.equal(r.status, 2, 'option-like ref refused');
});
