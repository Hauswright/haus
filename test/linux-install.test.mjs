import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = join(ROOT, 'tools', 'install-linux.sh');

test('install-linux.sh passes bash syntax check and prints a valid loopback-only systemd unit', () => {
  assert.ok(existsSync(SCRIPT));
  execFileSync('bash', ['-n', SCRIPT]);
  const unit = execFileSync('bash', [SCRIPT, '--print-service'], { encoding: 'utf8' });
  assert.match(unit, /\[Unit\]/);
  assert.match(unit, /127\.0\.0\.1 only/);
  assert.match(unit, /ExecStart=.*dist\/main\.js --no-open/);
  assert.match(unit, /Restart=on-failure/);
});

test('HANDOFF.md and docs/LINUX.md exist with required sections', () => {
  const handoff = readFileSync(join(ROOT, 'HANDOFF.md'), 'utf8');
  assert.match(handoff, /Testing Done:/);
  assert.match(handoff, /Testing Handed Over:/);
  const linuxDoc = readFileSync(join(ROOT, 'docs', 'LINUX.md'), 'utf8');
  assert.match(linuxDoc, /127\.0\.0\.1:4317/);
  assert.match(linuxDoc, /systemd --user/);
  assert.match(linuxDoc, /ChatGPT/);
});
