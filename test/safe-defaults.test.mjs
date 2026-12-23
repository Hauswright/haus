import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { startServer, LEGACY_OFF } from '../dist/server.js';
import { autoMintKeys } from './_mask-helper.mjs';

const PORT = 4395, B = `http://127.0.0.1:${PORT}`;
let dir = '', claudeCfg = '', home, cookie = '', oldToken = '';

async function req(method, path, body, headers = {}) {
  const r = await fetch(B + path, {
    method,
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: await r.json().catch(() => null), headers: r.headers };
}
const me = (method, path, body) => req(method, path, body, { cookie, 'x-haus-session': home.localToken, ...(method === 'POST' ? { origin: B } : {}) });

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'haus-safe-defaults-'));
  claudeCfg = join(dir, 'Claude', 'claude_desktop_config.json');
  home = autoMintKeys(await startServer({ plainAddressForTests: true, port: PORT, dir, claudeConfigs: [claudeCfg] }));
  const page = await fetch(`${B}/?t=${home.launchSecret}`, { redirect: 'manual' });
  cookie = page.headers.get('set-cookie').split(';')[0];
  oldToken = readFileSync(join(dir, 'ai-token'), 'utf8').trim();
});
after(async () => { await home.close(); rmSync(dir, { recursive: true, force: true }); });

test('fresh install: every permission starts OFF and legacy shared key is blocked', async () => {
  const p = (await me('GET', '/api/permissions')).json;
  assert.equal(p.firstRun.state, 'pending');
  assert.equal(p.current.control, 0);
  assert.equal(p.current.autoDrafts, false);
  assert.equal(p.current.autoSign, false);
  assert.equal(p.current.selfName, false);
  assert.equal(p.current.legacyKey, false);
  assert.equal(p.current.paused, false);
  assert.deepEqual(p.current.connectedAis, []);
  assert.deepEqual(p.current.fileScope, []);
  assert.equal(p.current.outsideAccess, false);
  assert.deepEqual(p.current.claudeDesktopWritten, []);
  assert.deepEqual(p.log, []);

  // Legacy shared token is refused on a fresh install
  const legacyReq = await req('GET', '/ai/room', undefined, { authorization: `Bearer ${oldToken}`, 'x-haus-ai': 'LegacyBot' });
  assert.equal(legacyReq.status, 401);
  assert.equal(legacyReq.json.error, LEGACY_OFF);
});

test('skipped first-launch setup keeps all permissions OFF and logs the skip', async () => {
  const r = await me('POST', '/api/first-run', { action: 'skip' });
  assert.equal(r.status, 200);
  assert.equal(r.json.firstRun.state, 'skipped');
  const c = r.json.permissions.current;
  assert.equal(c.control, 0);
  assert.equal(c.autoSign, false);
  assert.equal(c.selfName, false);
  assert.equal(c.legacyKey, false);
  assert.deepEqual(c.connectedAis, []);
  assert.deepEqual(c.fileScope, []);
  assert.equal(c.outsideAccess, false);
  assert.equal(r.json.permissions.log[0].perm, 'first_run');
  assert.equal(r.json.permissions.log[0].action, 'skip');
});

test('per-permission confirmation for normal grants and double-confirmation for risky grants (level 3+, legacy, external files)', async () => {
  // Control level 1 & 2 require single confirm
  assert.equal((await me('POST', '/api/control', { level: 1 })).status, 400);
  assert.equal(home.room.control(), 0);
  assert.equal((await me('POST', '/api/control', { level: 1, confirm: true })).status, 200);
  assert.equal(home.room.control(), 1);

  assert.equal((await me('POST', '/api/control', { level: 2 })).status, 400);
  assert.equal((await me('POST', '/api/control', { level: 2, confirm: true })).status, 200);
  assert.equal(home.room.control(), 2);

  // Control level 3 & 4 require double confirmation (confirm + doubleConfirm)
  assert.equal((await me('POST', '/api/control', { level: 3 })).status, 400);
  assert.equal((await me('POST', '/api/control', { level: 3, confirm: true })).status, 400);
  assert.equal(home.room.control(), 2);
  const lvl3 = await me('POST', '/api/control', { level: 3, confirm: true, doubleConfirm: true });
  assert.equal(lvl3.status, 200);
  assert.equal(home.room.control(), 3);
  assert.equal(lvl3.json.permissions.log[0].risk, 'high');
  assert.equal(lvl3.json.permissions.log[0].confirmed, 'double');

  assert.equal((await me('POST', '/api/control', { level: 4, confirm: true })).status, 400);
  assert.equal((await me('POST', '/api/control', { level: 4, confirm: true, doubleConfirm: true })).status, 200);
  assert.equal(home.room.control(), 4);

  // Lowering level requires NO confirmation (one-tap safe)
  assert.equal((await me('POST', '/api/control', { level: 0 })).status, 200);
  assert.equal(home.room.control(), 0);

  // Self-naming requires single confirmation; turning OFF requires none
  assert.equal((await me('POST', '/api/selfname', { allow: true })).status, 400);
  assert.equal(home.room.selfName(), false);
  assert.equal((await me('POST', '/api/selfname', { allow: true, confirm: true })).status, 200);
  assert.equal(home.room.selfName(), true);
  assert.equal((await me('POST', '/api/selfname', { allow: false })).status, 200);
  assert.equal(home.room.selfName(), false);

  // Legacy shared key requires double confirmation; turning OFF requires none
  assert.equal((await me('POST', '/api/legacy', { allow: true })).status, 400);
  assert.equal((await me('POST', '/api/legacy', { allow: true, confirm: true })).status, 400);
  assert.equal(home.keys.legacyAllowed(), false);
  assert.equal((await me('POST', '/api/legacy', { allow: true, confirm: true, doubleConfirm: true })).status, 200);
  assert.equal(home.keys.legacyAllowed(), true);
  assert.equal((await me('POST', '/api/legacy', { allow: false })).status, 200);
  assert.equal(home.keys.legacyAllowed(), false);

  // External Claude Desktop config write requires model card ack + double confirmation
  await me('POST', '/api/models/claude', { read: true });
  mkdirSync(dirname(claudeCfg), { recursive: true });
  writeFileSync(claudeCfg, JSON.stringify({ theme: 'dark', mcpServers: { other: { command: 'x' } } }, null, 2));
  const noConf = await me('POST', '/api/connect/claude-desktop', { model: 'claude' });
  assert.equal(noConf.status, 400);
  assert.equal(noConf.json.needsDoubleConfirm, true);
  assert.equal((await me('POST', '/api/connect/claude-desktop', { model: 'claude', confirm: true })).status, 400);
  const written = await me('POST', '/api/connect/claude-desktop', { model: 'claude', confirm: true, doubleConfirm: true });
  assert.equal(written.status, 200);
  assert.ok(JSON.parse(readFileSync(claudeCfg, 'utf8')).mcpServers.haus, 'mcpServers.haus written after double confirm');
  assert.equal(written.json.permissions.current.claudeDesktopWritten.length, 1);
});

test('AI setup proposals with level 3+ require double confirmation', async () => {
  const aiKey = home.keys.list()[0].id;
  // Mint a key for Gemini to propose a setup
  await me('POST', '/api/models/gemini', { read: true });
  const shown = await me('POST', '/api/connect/show', { kind: 'gemini', model: 'gemini' });
  const gemKey = shown.json.desktop.mcpServers.haus.env.HAUS_AI_KEY;
  assert.ok(aiKey && gemKey);

  const prop = await req('POST', '/ai/setup', { look: { name: 'Warm' }, control: 3, why: 'Faster work' }, { authorization: `Bearer ${gemKey}` });
  assert.equal(prop.status, 200);
  assert.equal((await me('POST', '/api/setup', { approve: true, id: prop.json.id })).status, 400);
  assert.equal((await me('POST', '/api/setup', { approve: true, id: prop.json.id, confirm: true })).status, 400);
  assert.equal(home.room.control(), 0);
  const ok = await me('POST', '/api/setup', { approve: true, id: prop.json.id, confirm: true, doubleConfirm: true });
  assert.equal(ok.status, 200);
  assert.equal(home.room.control(), 3);

  // AI cannot reach /api/permissions, /api/first-run, or /api/permissions/undo
  for (const [m, p] of [['GET', '/api/permissions'], ['POST', '/api/first-run'], ['POST', '/api/permissions/undo']]) {
    const r = await req(m, p, m === 'POST' ? { action: 'skip', target: 'control' } : undefined, { authorization: `Bearer ${gemKey}`, origin: B });
    assert.equal(r.status, 401, `AI blocked from ${m} ${p}`);
  }
});

test('one-tap undo and revocation revert control, self-name, legacy, external config, AI keys, and all_safe', async () => {
  // Enable several permissions first
  await me('POST', '/api/selfname', { allow: true, confirm: true });
  await me('POST', '/api/legacy', { allow: true, confirm: true, doubleConfirm: true });
  assert.equal(home.room.control(), 3);
  assert.equal(home.room.selfName(), true);
  assert.equal(home.keys.legacyAllowed(), true);

  // One-tap undo external Claude Desktop config write restores backup
  const undoCfg = await me('POST', '/api/permissions/undo', { target: 'claude_desktop_config' });
  assert.equal(undoCfg.status, 200);
  const restored = JSON.parse(readFileSync(claudeCfg, 'utf8'));
  assert.equal(restored.mcpServers.haus, undefined, 'backup restored without mcpServers.haus');
  assert.equal(restored.theme, 'dark');
  assert.deepEqual(undoCfg.json.permissions.current.claudeDesktopWritten, []);

  // One-tap all_safe resets control, self_name, and legacy_key in one call
  const reset = await me('POST', '/api/permissions/undo', { target: 'all_safe' });
  assert.equal(reset.status, 200);
  assert.equal(home.room.control(), 0);
  assert.equal(home.room.selfName(), false);
  assert.equal(home.keys.legacyAllowed(), false);

  // One-tap revoke AI key cuts access immediately
  const gem = home.keys.list().find(k => k.kind === 'gemini');
  assert.ok(gem);
  const rev = await me('POST', '/api/permissions/undo', { target: 'ai_revoke', keyId: gem.id });
  assert.equal(rev.status, 200);
  assert.equal(home.keys.byId(gem.id), undefined);

  // Permission log captured grants and undos
  const finalLog = (await me('GET', '/api/permissions')).json.log;
  assert.ok(finalLog.some(e => e.perm === 'first_run' && e.action === 'skip'));
  assert.ok(finalLog.some(e => e.perm === 'claude_desktop_config' && e.action === 'grant' && e.confirmed === 'double'));
  assert.ok(finalLog.some(e => e.perm === 'claude_desktop_config' && e.action === 'undo'));
  assert.ok(finalLog.some(e => e.perm === 'ai_revoke' && e.action === 'undo'));
});

test('persistence: skipped first-run, permission log, and legacy=false survive restart', async () => {
  await home.close();
  const B2 = `http://127.0.0.1:${PORT + 1}`;
  home = autoMintKeys(await startServer({ plainAddressForTests: true, port: PORT + 1, dir, claudeConfigs: [claudeCfg] }));
  const page = await fetch(`${B2}/?t=${home.launchSecret}`, { redirect: 'manual' });
  cookie = page.headers.get('set-cookie').split(';')[0];
  const p = await (await fetch(B2 + '/api/permissions', { headers: { cookie, 'x-haus-session': home.localToken } })).json();
  assert.equal(p.firstRun.state, 'skipped');
  assert.equal(p.current.legacyKey, false);
  assert.equal(p.current.control, 0);
  assert.ok(p.log.length > 0);
});

test('security regression (Opus PR #1 H1/H2/M1/M2/M5): legacy denied surfaced, unparseable config untouched on undo, config undo revokes key & rejects empty writes, honest limit log', async () => {
  const B2 = `http://127.0.0.1:${PORT + 1}`;
  // H1: blocked legacy attempt is surfaced in /api/room -> ais.legacy.denied so upgrading users always get the re-enable UI
  const blocked = await fetch(B2 + '/ai/room', { headers: { authorization: `Bearer ${oldToken}`, 'x-haus-ai': 'UpgradeBot' } });
  assert.equal(blocked.status, 401);
  const roomNow = await (await fetch(B2 + '/api/room', { headers: { cookie, 'x-haus-session': home.localToken } })).json();
  assert.ok(roomNow.ais.legacy.denied, 'ais.legacy.denied must record blocked legacy attempts');
  assert.match(roomNow.ais.legacy.denied.who, /UpgradeBot/);

  // M2: undo claude_desktop_config returns 409 when Haus has no recorded writes (never touches hand-edited config)
  const me2 = (method, path, body) => fetch(B2 + path, {
    method,
    headers: { cookie, 'x-haus-session': home.localToken, ...(method === 'POST' ? { origin: B2, 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }).then(async r => ({ status: r.status, json: await r.json().catch(() => null) }));
  const emptyUndo = await me2('POST', '/api/permissions/undo', { target: 'claude_desktop_config' });
  assert.equal(emptyUndo.status, 409, 'undo with zero recorded writes must refuse with 409');

  // Re-write Claude Desktop config, then corrupt JSON -> H2: undo MUST refuse and leave user file untouched
  const rw = await me2('POST', '/api/connect/claude-desktop', { model: 'claude', confirm: true, doubleConfirm: true });
  assert.equal(rw.status, 200);
  const cdKey = home.keys.list().find(k => k.kind === 'claude-desktop');
  assert.ok(cdKey, 'claude-desktop key minted');

  // M5: changing per-AI limit logs confirmed: 'none' (no confirmation dialog)
  const lim = await me2('POST', `/api/keys/${cdKey.id}`, { limit: 1 });
  assert.equal(lim.status, 200);
  assert.equal(lim.json.permissions.log[0].perm, 'ai_limit');
  assert.equal(lim.json.permissions.log[0].confirmed, 'none');

  // H2: corrupt user edit in claude_desktop_config.json is NEVER overwritten by undo
  const midEdit = '{ "theme": "dark", "userMidEdit": ';
  writeFileSync(claudeCfg, midEdit, 'utf8');
  const badUndo = await me2('POST', '/api/permissions/undo', { target: 'claude_desktop_config' });
  assert.equal(badUndo.status, 409);
  assert.equal(readFileSync(claudeCfg, 'utf8'), midEdit, 'unparseable user file must remain completely untouched');

  // Restore valid JSON -> M1: undo removes mcpServers.haus AND immediately revokes the claude-desktop key
  writeFileSync(claudeCfg, JSON.stringify({ theme: 'dark', mcpServers: { haus: { command: 'x' }, other: { command: 'y' } } }), 'utf8');
  const goodUndo = await me2('POST', '/api/permissions/undo', { target: 'claude_desktop_config' });
  assert.equal(goodUndo.status, 200);
  assert.equal(home.keys.byId(cdKey.id), undefined, 'M1: undo claude_desktop_config must revoke claude-desktop key');
  const afterCfg = JSON.parse(readFileSync(claudeCfg, 'utf8'));
  assert.equal(afterCfg.mcpServers.haus, undefined);
  assert.ok(afterCfg.mcpServers.other, 'other MCP servers preserved');
});
