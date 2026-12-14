// Dry-run & input-validation tests for tools/install-vps.sh (writes nothing to the host).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = join(ROOT, 'tools', 'install-vps.sh');

test('install-vps.sh --print-only outputs hardened systemd + Caddyfile with trusted-proxy and SSE flush', () => {
  const out = execFileSync('bash', [SCRIPT, '--print-only', 'haus.example.com'], { encoding: 'utf8' });
  assert.ok(out.includes('User=haus'));
  assert.ok(out.includes('UMask=0077'));
  assert.ok(out.includes('NoNewPrivileges=yes'));
  assert.ok(out.includes('--remote --public-url https://haus.example.com --trust-proxy 127.0.0.1'));
  assert.ok(out.includes('reverse_proxy 127.0.0.1:4317'));
  assert.ok(out.includes('flush_interval -1'));
  assert.ok(out.includes('header_up X-Forwarded-For {remote_host}'));
});

test('install-vps.sh rejects malformed or injected domain names', () => {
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
