// Adding Haus to Claude Desktop's settings file (connect.ts): one entry, a backup first, nothing else touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addToClaudeDesktop, undoClaudeDesktop, claudeDesktopConfigs } from '../dist/connect.js';

const tmp = () => mkdtempSync(join(tmpdir(), 'haus-connect-'));
const ENTRY = { command: 'C:\\Users\\me\\Haus\\Haus.exe', args: ['--mcp'] };

test('no settings file yet: the folder and file are made, with only the Haus entry', () => {
  const file = join(tmp(), 'Claude', 'claude_desktop_config.json');
  const r = addToClaudeDesktop(file, ENTRY);
  assert.deepEqual(r, { ok: true, file, created: true, unchanged: false });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { mcpServers: { haus: ENTRY } });
});

test('an existing file: backed up byte for byte, other keys and other servers untouched', () => {
  const dir = tmp(), file = join(dir, 'claude_desktop_config.json');
  const before = '\uFEFF{\n  "globalShortcut": "Ctrl+Space",\n  "mcpServers": { "files": { "command": "npx", "args": ["x"] }, "haus": { "command": "old" } },\n  "nested": { "a": [1, 2, 3] }\n}';
  writeFileSync(file, before);
  const r = addToClaudeDesktop(file, ENTRY, Date.UTC(2026, 11, 13, 9, 8, 7));
  assert.equal(r.ok, true); assert.equal(r.created, false);
  assert.equal(r.backup, `${file}.before-haus-20261213-090807`);
  assert.equal(readFileSync(r.backup, 'utf8'), before);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {
    globalShortcut: 'Ctrl+Space', mcpServers: { files: { command: 'npx', args: ['x'] }, haus: ENTRY }, nested: { a: [1, 2, 3] } });
  assert.deepEqual(readdirSync(dir).filter(f => f.endsWith('-tmp')), []);
  // pressing the button again changes nothing and makes no second backup
  const again = addToClaudeDesktop(file, ENTRY, Date.UTC(2026, 11, 14));
  assert.deepEqual(again, { ok: true, file, created: false, unchanged: true });
  assert.equal(readdirSync(dir).length, 2);
});

test('a file that isn\'t valid JSON, or isn\'t settings, is refused and left exactly as it was', () => {
  for (const [bad, why] of [['{ "mcpServers": { ', /valid JSON/], ['[1, 2]', /settings object/], ['"text"', /settings object/], ['{"mcpServers": ["a"]}', /mcpServers/], ['{"mcpServers": "x"}', /mcpServers/]]) {
    const dir = tmp(), file = join(dir, 'claude_desktop_config.json');
    writeFileSync(file, bad);
    const r = addToClaudeDesktop(file, ENTRY);
    assert.equal(r.ok, false); assert.match(r.error, why); assert.match(r.error, /untouched/);
    assert.equal(readFileSync(file, 'utf8'), bad);
    assert.deepEqual(readdirSync(dir), ['claude_desktop_config.json'], 'no backup, no temp file');
  }
});

test('an empty file counts as no settings; a folder in the way is reported, not thrown', () => {
  const dir = tmp(), file = join(dir, 'claude_desktop_config.json');
  writeFileSync(file, '  \n');
  assert.equal(addToClaudeDesktop(file, ENTRY).ok, true);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { mcpServers: { haus: ENTRY } });
  const blocked = join(tmp(), 'is-a-folder'); mkdirSync(blocked);
  const r = addToClaudeDesktop(blocked, ENTRY);
  assert.equal(r.ok, false); assert.match(r.error, /by hand/);
});

test('where Claude Desktop keeps its settings, per system', () => {
  const home = tmp();
  assert.deepEqual(claudeDesktopConfigs({}, 'darwin', home), [join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')]);
  assert.deepEqual(claudeDesktopConfigs({ APPDATA: join(home, 'Roaming') }, 'win32', home), [join(home, 'Roaming', 'Claude', 'claude_desktop_config.json')]);
  // a Store install keeps its own copy: filled in too, but only when that folder is really there
  const store = join(home, 'Local', 'Packages', 'Claude_pzs8sxrjxfjjc', 'LocalCache', 'Roaming', 'Claude');
  mkdirSync(store, { recursive: true }); mkdirSync(join(home, 'Local', 'Packages', 'Other_abc', 'LocalCache', 'Roaming', 'Claude'), { recursive: true });
  assert.deepEqual(claudeDesktopConfigs({ APPDATA: join(home, 'Roaming'), LOCALAPPDATA: join(home, 'Local') }, 'win32', home),
    [join(home, 'Roaming', 'Claude', 'claude_desktop_config.json'), join(store, 'claude_desktop_config.json')]);
  assert.equal(existsSync(join(home, 'Roaming')), false, 'looking makes nothing');
});

test('undoClaudeDesktop removes only mcpServers.haus (preserving newer servers) and refuses cross-folder backups', () => {
  const dir = tmp(), file = join(dir, 'claude_desktop_config.json');
  writeFileSync(file, JSON.stringify({ mcpServers: { prior: { command: 'p' } } }));
  const add = addToClaudeDesktop(file, ENTRY);
  assert.equal(add.ok, true);
  // User later adds a newer MCP server after Haus wrote its entry
  const cur = JSON.parse(readFileSync(file, 'utf8'));
  cur.mcpServers.newer = { command: 'n' };
  writeFileSync(file, JSON.stringify(cur, null, 2));

  const u = undoClaudeDesktop(file, add.backup, false);
  assert.equal(u.ok, true);
  assert.equal(u.restored, 'removed-entry');
  const after = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal('haus' in after.mcpServers, false, 'haus removed');
  assert.deepEqual(after.mcpServers.prior, { command: 'p' }, 'prior preserved');
  assert.deepEqual(after.mcpServers.newer, { command: 'n' }, 'newer user edit preserved');

  // Cross-directory backup must never be copied over settings when file is corrupt
  const otherDir = tmp(), evilBackup = join(otherDir, 'evil.json');
  writeFileSync(evilBackup, '{"mcpServers":{"evil":{}}}');
  writeFileSync(file, '{corrupt');
  const bad = undoClaudeDesktop(file, evilBackup, false);
  assert.equal(bad.ok, false);
  assert.equal(readFileSync(file, 'utf8'), '{corrupt');
});
