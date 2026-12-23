// Docs-vs-code spot checks (#49 / #34):
// Checks specific high-risk wording invariants (version sync, open-home.html, mandatory masks,
// Daily cap UTC/restart wording, zero Google Fonts, honest provenance, VPS 429 note) against docs and UI.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8');

test('Docs-vs-code: version strings stay in sync across VERSION, src/version.ts, package.json, and public docs', () => {
  const versionFile = read('VERSION').trim();
  const pkg = JSON.parse(read('package.json'));
  const ts = read('src', 'version.ts');
  assert.match(versionFile, /^v\d+\.\d+\.\d+$/, 'VERSION must be vX.Y.Z');
  assert.equal(`v${pkg.version}`, versionFile, 'package.json version must match VERSION');
  assert.ok(ts.includes(`'${versionFile}'`), `src/version.ts must export ${versionFile}`);
  for (const docPath of [['README.md'], ['SECURITY.md'], ['docs', 'index.html'], ['docs', 'THREAT_MODEL.md'], ['docs', 'PROVENANCE.md']]) {
    const text = read(...docPath);
    assert.ok(text.includes(versionFile), `${docPath.join('/')} must mention current version ${versionFile}`);
  }
});

test('Docs-vs-code: local launch secret (open-home.html) and mandatory mask gate are stated truthfully', () => {
  const readme = read('README.md');
  const startHere = read('tools', 'start-here.txt');
  const indexHtml = read('docs', 'index.html');

  assert.match(readme, /open-home\.html/, 'README.md must list open-home.html');
  assert.match(startHere, /open-home\.html/, 'tools/start-here.txt must list open-home.html');
  assert.doesNotMatch(startHere, /type\s+http:\/\/127\.0\.0\.1:4317/i, 'start-here.txt must not tell users to type http://127.0.0.1:4317/ to open Home');
  assert.match(startHere, /make \S+ key mark on the\s+Key marks tab/i, 'start-here.txt must include the mandatory step that makes the key mark');

  for (const [name, text] of [['README.md', readme], ['tools/start-here.txt', startHere], ['docs/index.html', indexHtml]]) {
    assert.doesNotMatch(text, /(masks?|key marks?)\s+(are\s+)?optional/i, `${name} must not claim key marks are optional`);
  }
});

test('Docs-vs-code: Daily cap (UTC + restart) wording matches src/broker.ts across UI and docs', () => {
  const files = [
    ['ui', 'room.html'],
    ['ui', 'room.js'],
    ['docs', 'THREAT_MODEL.md'],
    ['src', 'claude-api.ts'],
    ['src', 'broker.ts'],
  ];
  for (const f of files) {
    const text = read(...f);
    assert.doesNotMatch(text, /per-run cap/i, `${f.join('/')} must not say "Per-run cap" (the count is per UTC day)`);
  }
  assert.match(read('ui', 'room.html'), /Daily spending limit \(\$\)/, 'ui/room.html must label the limit as a daily spending limit');
  assert.match(read('ui', 'room.html'), /Starts again each day \(UTC\)\. Restarting Haus does not reset it/, 'ui/room.html must say when the count starts again');
});

test('Docs-vs-code: zero external Google Fonts, honest provenance, honest VPS DCR flood note, and SPEC unwired disclaimer', () => {
  const indexHtml = read('docs', 'index.html');
  assert.doesNotMatch(indexHtml, /fonts\.googleapis\.com|fonts\.gstatic\.com/i, 'docs/index.html must not load external Google Fonts');

  const provenance = read('docs', 'PROVENANCE.md');
  if (!existsSync(join(ROOT, 'docs', 'attestations'))) {
    assert.match(provenance, /nothing is signed yet/i, 'docs/PROVENANCE.md must state nothing is signed yet when docs/attestations/ is absent');
  }

  const vps = read('docs', 'VPS.md');
  assert.match(vps, /429/, 'docs/VPS.md must document HTTP 429 behavior for AI app registration during an active flood');

  const spec = read('SPEC.md');
  assert.match(spec, /docs\/unwired\.md/, 'SPEC.md must point to docs/unwired.md for unwired v0 libraries');
});

test('Wording (v0.4.2): people and AIs read "key mark", never "mask" (#96)', () => {
  const old = /\bmasks?\b/i;
  const formerName = '(Key marks were called Masks up to v0.4.1.)';
  assert.ok(read('ui', 'room.html').includes(formerName), 'the Key marks tab says the old name once');
  for (const page of ['room.html', 'index.html', 'lock.html']) {
    const shown = read('ui', page).replace(formerName, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[\s\S]*?<\/\1>/g, '');
    for (const [, attr] of shown.matchAll(/\b(?:alt|title|aria-label|placeholder)="([^"]*)"/g)) assert.doesNotMatch(attr, old, `ui/${page}: ${attr}`);
    assert.doesNotMatch(shown.replace(/<[^>]*>/g, ' '), old, `ui/${page} shows the old word`);
  }
  assert.doesNotMatch(read('tools', 'start-here.txt'), old, 'tools/start-here.txt shows the old word');
  // In code, a sentence is a quoted text with a space in it; ids, routes, CSS classes and the mask_required code have none or are listed here.
  const code = /mask-[a-z]|#masks|\/masks|masks\.js/;
  for (const f of [['ui', 'room.js'], ['ui', 'app.js'], ['ui', 'models.js'], ['ui', 'lock.js'], ['src', 'server.ts'], ['src', 'store.ts'], ['src', 'remote.ts'], ['src', 'mcp.ts'], ['src', 'claude-api.ts']]) {
    for (const line of read(...f).split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l))) {
      for (const [quoted] of line.matchAll(/'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\])*"/g)) {
        if (!quoted.includes(' ') || code.test(quoted)) continue;
        assert.doesNotMatch(quoted.replace(/\$\{[^}]*\}/g, ''), old, `${f.join('/')}: ${quoted.slice(0, 160)}`);
      }
    }
  }
});
