// v0.3.6 (owner, 2026-12-19): the Permissions log in room.json keeps the last 500 entries. Every entry is also appended,
// sealed, to permissions-history.log, which Haus never rewrites or trims, with who made it, the install it belongs to,
// its number and the hash of the line before it. These tests hold that promise.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { Room, STORE, PERMISSIONS_HISTORY_FILE } = await import('../dist/store.js');

const fresh = () => mkdtempSync(join(tmpdir(), 'haus-permhist-'));
const level = (room, from, to) => room.logPermission({ perm: 'control', action: to > from ? 'grant' : 'revoke', from: `level ${from}`, to: `level ${to}`, risk: 'normal', confirmed: 'single', source: 'permissions' });

test('nothing falls off: more than 500 changes are all in the permanent history, in order, while the room list stays capped', () => {
  const dir = fresh();
  try {
    const room = new Room(dir);
    const total = STORE.maxPermLog + 25;
    for (let i = 0; i < total; i++) level(room, i % 3, (i + 1) % 3);
    room.logPermission({ perm: 'mode', action: 'grant', from: 'institution', to: 'everyday', risk: 'high', confirmed: 'password', source: 'permissions' });
    assert.equal(room.permissionsLog(10_000).length, STORE.maxPermLog, 'the in-room list is still capped');
    const h = room.permissionsHistory();
    assert.equal(h.entries.length, total + 1);
    assert.ok(h.intact, h.problems.join('; '));
    assert.deepEqual(h.entries.map(e => e.n), Array.from({ length: total + 1 }, (_, i) => i + 1));
    assert.equal(h.entries[0].from, 'level 0', 'the very first change is still there');
    const last = h.entries.at(-1);
    assert.equal(last.perm, 'mode'); assert.equal(last.to, 'everyday');
    assert.equal(last.by, 'you (Home)', 'who made it');
    assert.match(last.install, /^[a-f0-9]{16}$/, 'which install (one room per install)');
    assert.ok(Number.isFinite(last.at), 'when');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the history survives a restart and keeps counting from where it was', () => {
  const dir = fresh();
  try {
    let room = new Room(dir); level(room, 0, 1); level(room, 1, 2); room.flush();
    room = new Room(dir); level(room, 2, 0);
    const h = room.permissionsHistory();
    assert.ok(h.intact, h.problems.join('; '));
    assert.deepEqual(h.entries.map(e => `${e.n}:${e.to}`), ['1:level 1', '2:level 2', '3:level 0']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('an entry an AI caused names it; the person is "you"', () => {
  const dir = fresh();
  try {
    const room = new Room(dir);
    room.logPermission({ perm: 'control', action: 'grant', from: 'level 0', to: 'level 1', risk: 'normal', confirmed: 'single', source: 'room', by: 'AI key k123 (Rook)' });
    level(room, 1, 0);
    assert.deepEqual(room.permissionsHistory().entries.map(e => e.by), ['AI key k123 (Rook)', 'you (Home)']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the file is sealed (no plain text on disk) and a removed or edited line shows when checked', () => {
  const dir = fresh();
  try {
    const room = new Room(dir);
    for (let i = 0; i < 4; i++) level(room, i, i + 1);
    const file = join(dir, PERMISSIONS_HISTORY_FILE);
    const text = readFileSync(file, 'utf8');
    assert.ok(!/level|control|you \(Home\)/.test(text), 'no plain words on disk');
    const lines = text.trim().split('\n');
    assert.equal(lines.length, 4);
    writeFileSync(file, [lines[0], lines[2], lines[3]].join('\n') + '\n');   // one line removed
    let h = room.permissionsHistory();
    assert.equal(h.intact, false); assert.match(h.problems.join(' '), /follows line 1/);
    const b = Buffer.from(lines[1], 'base64'); b[b.length - 1] ^= 1;          // one line changed
    writeFileSync(file, [lines[0], b.toString('base64'), lines[2], lines[3]].join('\n') + '\n');
    h = room.permissionsHistory();
    assert.equal(h.intact, false); assert.equal(h.unreadable, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
