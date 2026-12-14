import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = join(ROOT, 'tools', 'install-linux.sh');

test('install-linux.sh passes bash syntax check, escapes paths safely, writes nothing on --print-service, and rejects unknown flags', { skip: process.platform === 'win32' }, () => {
  assert.ok(existsSync(SCRIPT));
  execFileSync('bash', ['-n', SCRIPT]);

  const tmp = mkdtempSync(join(tmpdir(), 'haus-linux-test-'));
  try {
    const trickyData = join(tmp, 'my haus 100% $dir');
    const unit = execFileSync('bash', [SCRIPT, '--print-service'], {
      encoding: 'utf8',
      env: { ...process.env, HAUS_HOME: trickyData, XDG_CONFIG_HOME: join(tmp, 'cfg') },
    });
    assert.match(unit, /\[Unit\]/);
    assert.match(unit, /ExecStart=".*" ".*dist\/main\.js" --no-open/);
    assert.match(unit, /Environment="HAUS_HOME=.*my haus 100%% \$\$dir"/, 'spaces, %, and $ must be quoted and escaped for systemd');
    assert.match(unit, /UMask=0077/);
    assert.match(unit, /NoNewPrivileges=yes/);
    assert.match(unit, /PrivateTmp=yes/);
    assert.match(unit, /Restart=on-failure/);
    assert.deepEqual(readdirSync(tmp), [], '--print-service must not write any files');

    // Unknown flag must exit with non-zero status 2
    assert.throws(
      () => execFileSync('bash', [SCRIPT, '--bogus-flag'], { stdio: 'pipe' }),
      (err) => err && err.status === 2,
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('HANDOFF.md and docs/LINUX.md exist with Linux setup guidance', () => {
  const handoff = readFileSync(join(ROOT, 'HANDOFF.md'), 'utf8');
  assert.ok(handoff.length > 50);
  const linuxDoc = readFileSync(join(ROOT, 'docs', 'LINUX.md'), 'utf8');
  assert.match(linuxDoc, /127\.0\.0\.1:4317/);
  assert.match(linuxDoc, /systemd --user/);
  assert.match(linuxDoc, /enable-linger/);
});
