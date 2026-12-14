import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = join(ROOT, 'tools', 'install-linux.sh');

test('install-linux.sh passes bash syntax check, uses valid per-directive systemd escaping, writes nothing on --print-service, and rejects bad args/relative paths', { skip: process.platform === 'win32' }, () => {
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
    // WorkingDirectory MUST be unquoted (systemd rejects quoted WorkingDirectory paths)
    assert.match(unit, /^WorkingDirectory=\/[^\n"]+$/m);
    assert.match(unit, /^ExecStart=".*" ".*dist\/main\.js" --no-open$/m);
    // Environment escapes % -> %% and quotes spaces, but MUST NOT double $ -> $$ (systemd does not expand $ in Environment=)
    assert.match(unit, /Environment="HAUS_HOME=.*my haus 100%% \$dir"/);
    assert.doesNotMatch(unit, /\$\$dir/, 'Environment= must never double $ into $$');
    assert.match(unit, /UMask=0077/);
    assert.match(unit, /NoNewPrivileges=yes/);
    assert.match(unit, /Restart=on-failure/);
    assert.deepEqual(readdirSync(tmp), [], '--print-service must not write any files');

    // Relative HAUS_HOME must be rejected cleanly
    assert.throws(
      () => execFileSync('bash', [SCRIPT, '--print-service'], { stdio: 'pipe', env: { ...process.env, HAUS_HOME: 'relative/haus' } }),
      (err) => err && err.status === 1,
    );

    // Unknown flag must exit with status 2
    assert.throws(
      () => execFileSync('bash', [SCRIPT, '--bogus-flag'], { stdio: 'pipe' }),
      (err) => err && err.status === 2,
    );

    // Validate generated unit with systemd-analyze when available in this environment
    let hasAnalyze = false;
    try { execFileSync('which', ['systemd-analyze'], { stdio: 'ignore' }); hasAnalyze = true; } catch { /* absent */ }
    if (hasAnalyze) {
      const unitPath = join(tmp, 'haus.service');
      writeFileSync(unitPath, unit, 'utf8');
      try {
        execFileSync('systemd-analyze', ['verify', unitPath], { encoding: 'utf8', stdio: 'pipe' });
      } catch (err) {
        const msg = String(err.stderr || err.stdout || '');
        assert.doesNotMatch(msg, /bad-setting|WorkingDirectory|Invalid|not absolute/i, `systemd-analyze rejected unit: ${msg}`);
      }
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('docs/LINUX.md documents loopback address, systemd --user, and enable-linger', () => {
  const linuxDoc = readFileSync(join(ROOT, 'docs', 'LINUX.md'), 'utf8');
  assert.match(linuxDoc, /127\.0\.0\.1:4317/);
  assert.match(linuxDoc, /systemd --user/);
  assert.match(linuxDoc, /enable-linger/);
});
