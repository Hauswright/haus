// v0.4.0 (owner, 2026-12-19, workshop #79 / #50: "provable record first"): the work record (worklog.ts, audit.ts).
// One append-only sealed file Haus never trims; each entry links to the one before; a checkpoint signed with this Home's
// own key follows the newest entry, so a removed, changed or cut-off entry shows. Entries say who acted and whether
// Haus saw it (witnessed) or an AI said so (reported).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';

const { Room, STORE } = await import('../dist/store.js');
const { WORK_RECORD_FILE, WORK_RECORD_HEAD_FILE, HOME_KEY_FILE, verifyExport } = await import('../dist/worklog.js');
const { startServer } = await import('../dist/server.js');

const fresh = () => mkdtempSync(join(tmpdir(), 'haus-record-'));
const level = (room, from, to) => room.logPermission({ perm: 'control', action: to > from ? 'grant' : 'revoke', from: `level ${from}`, to: `level ${to}`, risk: 'normal', confirmed: 'single', source: 'permissions' });
const inOrder = r => r.workRecord(100_000).entries.slice().reverse();

test('nothing falls off: more than 500 permission changes are all in the record, in order, while the room list stays capped', () => {
  const dir = fresh();
  try {
    const room = new Room(dir);
    const total = STORE.maxPermLog + 25;
    for (let i = 0; i < total; i++) level(room, i % 3, (i + 1) % 3);
    room.logPermission({ perm: 'mode', action: 'grant', from: 'institution', to: 'everyday', risk: 'high', confirmed: 'password', source: 'permissions' });
    assert.equal(room.permissionsLog(10_000).length, STORE.maxPermLog, 'the in-room list is still capped');
    const { entries, check } = room.workRecord(100_000);
    assert.ok(check.ok, check.line);
    assert.equal(entries.length, total + 1);
    const all = entries.slice().reverse();
    assert.deepEqual(all.map(e => e.seq), Array.from({ length: total + 1 }, (_, i) => i));
    assert.equal(all[0].detail.from, 'level 0', 'the very first change is still there');
    const last = all.at(-1);
    assert.equal(last.action, 'permission'); assert.equal(last.detail.perm, 'mode'); assert.equal(last.detail.to, 'everyday');
    assert.equal(last.actor, 'you'); assert.equal(last.how, 'witnessed');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the record survives a restart and keeps counting; an AI-caused entry names it, the person is "you"', () => {
  const dir = fresh();
  try {
    let room = new Room(dir); level(room, 0, 1); level(room, 1, 2); room.flush();
    room = new Room(dir);
    room.logPermission({ perm: 'control', action: 'grant', from: 'level 2', to: 'level 1', risk: 'normal', confirmed: 'single', source: 'room', by: 'ai:k123' });
    const all = inOrder(room);
    assert.ok(room.workRecord().check.ok, room.workRecord().check.line);
    assert.deepEqual(all.map(e => `${e.seq}:${e.actor}:${e.detail.to}`), ['0:you:level 1', '1:you:level 2', '2:ai:k123:level 1']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('sealed on disk; a removed line, a changed line, or a cut-off end shows when checked', () => {
  const dir = fresh();
  try {
    let room = new Room(dir);
    for (let i = 0; i < 5; i++) level(room, i, i + 1);
    const file = join(dir, WORK_RECORD_FILE);
    const text = readFileSync(file, 'utf8');
    assert.ok(!/level|control|permission|"you"/.test(text), 'no plain words on disk');
    assert.ok(!/level|seq|hash/.test(readFileSync(join(dir, WORK_RECORD_HEAD_FILE), 'utf8')), 'checkpoint sealed too');
    assert.ok(!/BEGIN|PRIVATE/.test(readFileSync(join(dir, HOME_KEY_FILE), 'utf8')), 'Home key sealed');
    const lines = text.trim().split('\n');
    assert.equal(lines.length, 5);
    const restart = () => (room = new Room(dir), room.workRecord().check);

    writeFileSync(file, [lines[0], lines[2], lines[3], lines[4]].join('\n') + '\n');   // one line removed
    let c = restart(); assert.equal(c.ok, false); assert.equal(c.brokenAt, 1);

    const b = Buffer.from(lines[1], 'base64'); b[b.length - 1] ^= 1;                    // one line changed
    writeFileSync(file, [lines[0], b.toString('base64'), ...lines.slice(2)].join('\n') + '\n');
    c = restart(); assert.equal(c.ok, false); assert.equal(c.unreadable, 1);

    writeFileSync(file, lines.slice(0, 3).join('\n') + '\n');                          // the last two cut off
    c = restart(); assert.equal(c.ok, false); assert.match(c.line, /ends at entry 2 but its last signed checkpoint is at entry 4/);
    level(room, 9, 0);                                                                     // and a new entry does not hide it
    c = restart(); assert.equal(c.ok, false, 'a new checkpoint is never signed over a record that already failed');

    writeFileSync(file, text);                                                             // the whole file put back
    c = restart(); assert.equal(c.ok, true, c.line);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the export checks on its own; a changed entry, a dropped end or another Home key fails', () => {
  const dir = fresh();
  try {
    const room = new Room(dir);
    for (let i = 0; i < 4; i++) level(room, i, i + 1);
    const all = room.workRecordAll();
    const exp = { kind: 'haus-work-record', v: 1, homeKey: all.homeKey, homeKeyId: all.homeKeyId, checkpoint: all.checkpoint, entries: JSON.parse(JSON.stringify(all.entries)) };
    const ok = verifyExport(exp);
    assert.ok(ok.ok, ok.problems.join('; ')); assert.equal(ok.entries, 4); assert.equal(ok.checkpointSeq, 3); assert.equal(ok.homeKeyId, all.homeKeyId);
    const edited = structuredClone(exp); edited.entries[2].actor = 'someone-else';
    assert.equal(verifyExport(edited).ok, false);
    const short = structuredClone(exp); short.entries.pop();
    assert.match(verifyExport(short).problems.join(' '), /checkpoint/);
    const other = structuredClone(exp); other.homeKey = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
    assert.equal(verifyExport(other).ok, false, 'a checkpoint signed by another Home key fails');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('through the app: a plan goes in as proposed (witnessed), signed by you, its steps as the AI reports them; only the person reads the record', async () => {
  const dir = fresh();
  const srv = await startServer({ port: 4412, dir });
  try {
    const base = 'http://127.0.0.1:4412';
    const launchRes = await fetch(`${base}/?t=${srv.launchSecret}`, { redirect: 'manual' });
    const cookie = String(launchRes.headers.get('set-cookie')).split(';')[0];
    const localToken = /#s=([a-f0-9]{64})/.exec(await launchRes.text())?.[1];
    const person = { cookie, 'x-haus-session': localToken, 'content-type': 'application/json', origin: base };
    const minted = srv.keys.mint('claude-desktop'); assert.ok(typeof minted !== 'string');
    const k = minted.key;
    const mm = srv.room.mintMask({ aiKeyId: k.id, aiName: k.name }); assert.ok(typeof mm !== 'string', String(mm));
    const ai = { authorization: `Bearer ${k.key}`, 'content-type': 'application/json' };

    const p = await (await fetch(`${base}/ai/plans`, { method: 'POST', headers: ai, body: JSON.stringify({ title: 'Tidy the board', steps: ['Group the open tasks'] }) })).json();
    assert.equal(p.state, 'waiting', JSON.stringify(p));
    assert.equal((await fetch(`${base}/api/plans/${p.id}`, { method: 'POST', headers: person, body: JSON.stringify({ sign: true, planHash: p.planHash }) })).status, 200);
    const st = await fetch(`${base}/ai/plans/${p.id}/steps`, { method: 'POST', headers: ai, body: JSON.stringify({ step: 1, state: 'done' }) });
    assert.equal(st.status, 200, await st.clone().text());

    assert.equal((await fetch(`${base}/api/record`, { headers: ai })).status === 200, false, 'an AI key does not open the record');
    const view = await (await fetch(`${base}/api/record`, { headers: person })).json();
    assert.ok(view.check.ok, view.check.line);
    const mine = view.entries.filter(e => e.detail?.plan === p.id).reverse();
    assert.deepEqual(mine.map(e => `${e.action}/${e.how}`), ['plan-proposed/witnessed', 'plan-signed/witnessed', 'plan-step/reported']);
    assert.equal(mine[0].actor, `ai:${k.id}`); assert.equal(mine[0].who, k.name);
    assert.equal(mine[1].actor, 'you'); assert.equal(mine[1].who, 'You');

    const ex = await fetch(`${base}/api/record/export`, { headers: person });
    assert.match(String(ex.headers.get('content-disposition')), /attachment; filename="haus-work-record-/);
    const r = verifyExport(await ex.json());
    assert.ok(r.ok, r.problems.join('; '));
  } finally { await srv.close(); rmSync(dir, { recursive: true, force: true }); }
});
