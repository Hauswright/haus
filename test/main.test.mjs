// Haus as a program (main.ts), run the way a double-click runs it: one Haus at a time, a second start only shows the
// first (after it proved it is Haus), a stranger on the address is named, and Quit Haus ends the program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const PORT = 4431, B = `http://127.0.0.1:${PORT}`;
function haus(dir, port = PORT) {
  const child = spawn(process.execPath, [MAIN, '--no-open'], { env: { ...process.env, HAUS_HOME: dir, HAUS_PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
  const exit = new Promise(resolve => child.on('exit', code => resolve(code)));
  const said = async (re) => { for (let i = 0; i < 100 && !re.test(out); i++) await new Promise(r => setTimeout(r, 50)); assert.match(out, re); };
  return { child, exit, said, out: () => out };
}

test('one Haus at a time: a second start shows the first and ends; Quit Haus in the page ends the program', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-main-'));
  const first = haus(dir);
  try {
    await first.said(/Your Home is open at http:\/\/127\.0\.0\.1:4431\//);
    const second = haus(dir);
    assert.equal(await second.exit, 0); assert.match(second.out(), /Haus is already open/);
    assert.equal((await fetch(B + '/', { redirect: 'manual' })).status, 401, 'bare GET / gets 401 (no session leak)');
    const launchHtml = readFileSync(join(dir, 'open-home.html'), 'utf8');
    const launchMatch = /\?t=([a-f0-9]{64})/.exec(launchHtml);
    assert.ok(launchMatch, 'open-home.html carries the 256-bit per-start launch secret');
    const launchRes = await fetch(`${B}/?t=${launchMatch[1]}`, { redirect: 'manual' });
    assert.equal(launchRes.status, 200);
    const localTokMatch = /#s=([a-f0-9]{64})/.exec(await launchRes.text());
    assert.ok(localTokMatch, 'launch response carries port-scoped localToken');
    const cookie = String(launchRes.headers.get('set-cookie')).split(';')[0];
    assert.equal((await fetch(B + '/', { headers: { cookie } })).status, 200, 'the first is still there');
    const quit = await fetch(B + '/api/quit', { method: 'POST', headers: { cookie, 'x-haus-session': localTokMatch[1], origin: B, 'content-type': 'application/json' }, body: '{}' });
    assert.equal(quit.status, 200);
    assert.equal(await Promise.race([first.exit, new Promise(r => setTimeout(() => r('still running'), 5000))]), 0, 'the program ended by itself');
    await assert.rejects(fetch(B + '/'));
    assert.match(readFileSync(join(dir, 'haus.log'), 'utf8'), /home-open[\s\S]*second-start[\s\S]*quit-by-person/);
  } finally { first.child.kill(); }
});

test('another program on Haus\'s address: Haus says so in last-error.txt and does not pretend to be open', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-main-')), port = PORT + 1;
  const asked = [];
  const stranger = createServer((req, res) => { asked.push([req.url, req.headers.authorization]); res.writeHead(200, { 'content-type': 'application/json' }).end('{"proof":"00"}'); });
  await new Promise(r => stranger.listen(port, '127.0.0.1', r));
  try {
    const h = haus(dir, port);
    assert.equal(await h.exit, 1);
    assert.match(h.out(), /Another program is using Haus's address/); assert.ok(!/already open/.test(h.out()));
    assert.match(readFileSync(join(dir, 'last-error.txt'), 'utf8'), /Haus v\d+\.\d+\.\d+ could not start[\s\S]*Another program is using Haus's address \(http:\/\/127\.0\.0\.1:4432\/\), and it is not Haus/);
    assert.ok(asked.length === 1 && asked[0][0].startsWith('/ai/hello?nonce=') && asked[0][1] === undefined, 'it was asked for proof only; no secret went out');
    assert.ok(existsSync(join(dir, 'ai-token')));
  } finally { await new Promise(r => { stranger.closeAllConnections(); stranger.close(r); }); }
});
