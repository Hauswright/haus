// Real-browser verification for Issue #29 + Issue #43 using headless Chrome (zero npm deps; raw CDP over WebSocket).
// Proves:
// 1. Opening file://.../open-home.html in real Chrome redirects through /?t=<launchSecret> (with real Sec-Fetch-Site: cross-site),
//    lands on Home (<title>Haus: Home</title>), stores localToken in port-scoped localStorage, clears #s= from URL, and loads /api/room (200).
// 2. Navigating the same Chrome session to another server under Home's own name on port 4889 leaks the haus cookie (browser behavior),
//    and replaying that stolen cookie alone against Haus /api/room returns 401 (Issue #43 closed!).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startServer } from '../dist/server.js';
import { at } from '../test/_at.mjs';

const CHROME = [process.env.CHROME_BIN, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && existsSync(p));
if (!CHROME) {
  console.error('SKIPPED: no Chrome/Chromium binary found (set CHROME_BIN). Exiting non-zero so a skipped run cannot read as a pass.');
  process.exit(1);
}
const HAUS_PORT = 4541;
const OTHER_PORT = 4889;
const CDP_PORT = 9333;

async function waitForJson(url, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const r = await fetch(url);
      if (r.ok) return await r.json();
    } catch { /* retry */ }
    await new Promise(r => setTimeout(r, 120));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CdpClient {
  #ws; #id = 0; #pending = new Map();
  constructor(wsUrl) {
    this.#ws = new WebSocket(wsUrl);
    this.ready = new Promise((res, rej) => {
      this.#ws.addEventListener('open', res, { once: true });
      this.#ws.addEventListener('error', rej, { once: true });
    });
    this.#ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.#pending.has(msg.id)) {
        const { res, rej } = this.#pending.get(msg.id);
        this.#pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message)); else res(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.#id;
    return new Promise((res, rej) => {
      this.#pending.set(id, { res, rej });
      this.#ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() { try { this.#ws.close(); } catch { /* ignore */ } }
}

const dir = mkdtempSync(join(tmpdir(), 'haus-browser-check-'));
const chromeDir = mkdtempSync(join(tmpdir(), 'haus-chrome-prof-'));
const srv = await startServer({ port: HAUS_PORT, dir });
let stolenCookie = '';
const otherSrv = createServer((req, res) => {
  if (req.url === '/steal') {
    stolenCookie = String(req.headers.cookie ?? '');
    res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><script>fetch("/steal")</script>');
});
await new Promise(r => otherSrv.listen(OTHER_PORT, '127.0.0.1', r));

const launchFile = join(dir, 'open-home.html');
const dest = `${srv.homeUrl}?t=${encodeURIComponent(srv.launchSecret)}`;
writeFileSync(launchFile, `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${dest}"><a href="${dest}">Open</a>`, { mode: 0o600 });

const chrome = spawn(CHROME, [
  '--headless=new', '--no-sandbox', '--disable-gpu',
  `--user-data-dir=${chromeDir}`,
  `--remote-debugging-port=${CDP_PORT}`,
  'about:blank',
], { stdio: 'ignore' });

try {
  const targets = await waitForJson(`http://127.0.0.1:${CDP_PORT}/json/list`);
  const page = targets.find(t => t.type === 'page');
  assert.ok(page?.webSocketDebuggerUrl, 'Chrome CDP page target available');
  const cdp = new CdpClient(page.webSocketDebuggerUrl);
  await cdp.ready;

  // 1. Open file://.../open-home.html in real Chrome
  await cdp.send('Page.navigate', { url: pathToFileURL(launchFile).href });
  const deadline = Date.now() + 8000;
  let state = null;
  while (Date.now() < deadline) {
    const r = await cdp.send('Runtime.evaluate', {
      expression: 'JSON.stringify({ href: location.href, hash: location.hash, title: document.title, tok: localStorage.getItem("haus_local_token") || "" })',
      returnByValue: true,
    });
    state = JSON.parse(r.result.value);
    if (state.title === 'Haus: Home' && state.tok) break;
    await new Promise(r => setTimeout(r, 150));
  }
  assert.equal(state.title, 'Haus: Home', `expected Home page, got: ${JSON.stringify(state)}`);
  assert.equal(state.hash, '', 'URL hash #s= must be stripped after storing in localStorage');
  assert.equal(state.tok, srv.localToken, 'localStorage must hold port-scoped localToken');

  // Verify live /api/room fetch works from inside Home in real Chrome
  const apiStatus = await cdp.send('Runtime.evaluate', {
    expression: 'fetch("/api/room", { headers: { "x-haus-session": localStorage.getItem("haus_local_token") } }).then(r => r.status)',
    awaitPromise: true,
    returnByValue: true,
  });
  assert.equal(apiStatus.result.value, 200, 'Home page /api/room fetch must return 200');

  // 2. Navigate real Chrome to another local server, under Home's own name on another port
  await cdp.send('Page.navigate', { url: `http://${new URL(srv.homeUrl).hostname}:${OTHER_PORT}/` });
  const d2 = Date.now() + 5000;
  while (Date.now() < d2 && !stolenCookie) await new Promise(r => setTimeout(r, 100));
  assert.match(stolenCookie, /haus=/, 'browser sent haus cookie to the other port (proving #43 setup)');

  // 3. Replay stolen cookie alone against Haus /api/room -> MUST be 401!
  const replay = await at(`${srv.homeUrl}api/room`, { headers: { cookie: stolenCookie } });
  assert.equal(replay.status, 401, 'Issue #43: stolen cookie alone MUST get 401 on /api/room');

  cdp.close();
  console.log('PASS: real-browser check for #29 (file:// open-home.html -> Home) and #43 (other-port cookie replay -> 401)');
} finally {
  const closed = new Promise(r => chrome.once('close', r));
  chrome.kill('SIGKILL');
  await Promise.race([closed, new Promise(r => setTimeout(r, 1500))]);
  otherSrv.close();
  await srv.close();
  rmSync(dir, { recursive: true, force: true });
  try { rmSync(chromeDir, { recursive: true, force: true }); } catch { /* ignore */ }
}
