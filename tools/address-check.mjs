// Home's own address (src/address.ts) in a real browser, against another program that had the port before Haus and gets
// it back after Haus has ended. Usage: node tools/address-check.mjs chromium|chrome|edge|firefox|webkit|safari [strict]
// `strict`: the browser's own "always https" setting is on (chromium, firefox).
// The other program leaves a running script (a service worker), a cookie and storage in the browser at 127.0.0.1 and
// localhost, and tells on what they see. Then: Home opens and works, survives a reload, and none of it saw Home. After
// Haus is killed the open page sends the other program nothing it could use, and goes nowhere; the same for a lock page
// with a password typed into it. A new start opens at a new address.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launchIn } from '../test/_at.mjs';

const [which = 'chromium', strict] = process.argv.slice(2);
const PORT = 4987, TELL = 4988, DRIVER = 4989, PW = 'correct horse battery staple';
const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (f, what, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) { try { const v = await f(); if (v) return v; } catch { /* the page is changing */ } } throw new Error('never: ' + what); };
const ok = (what) => console.log('ok  ' + what);

// ---- the browser: WebDriver, the one way every browser has (Playwright's Chromium where there is no driver)
async function webdriver(bin, args, caps) {
  const env = { ...process.env, no_proxy: '127.0.0.1,localhost', NO_PROXY: '127.0.0.1,localhost' };
  const drv = spawn(bin, args, { stdio: 'ignore', env, detached: process.platform !== 'win32' }); let dead = ''; drv.on('error', e => { dead = String(e); });
  const u = `http://127.0.0.1:${DRIVER}`;
  await until(async () => { if (dead) throw dead; return (await fetch(u + '/status')).ok; }, `${bin} answers ${dead}`, 30000);
  const say = async (method, path, body) => { const j = await (await fetch(u + path, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })).json(); if (j.value?.error) throw new Error(`${j.value.error}: ${j.value.message}`.slice(0, 300)); return j.value; };
  const s = await say('POST', '/session', { capabilities: { alwaysMatch: caps } }), q = '/session/' + s.sessionId;
  return { name: `${s.capabilities.browserName} ${s.capabilities.browserVersion}`, go: (url) => say('POST', q + '/url', { url }), js: (code) => say('POST', q + '/execute/sync', { script: `return (${code})`, args: [] }),
    later: (code) => say('POST', q + '/execute/async', { script: `const done = arguments[arguments.length - 1]; (${code}).then(done, e => done('ERR ' + e));`, args: [] }), reload: () => say('POST', q + '/refresh', {}), end: async () => { await say('DELETE', q).catch(() => {}); if (process.platform === 'win32') drv.kill(); else process.kill(-drv.pid); } };
}
const inDir = (env, name) => process.env[env] ? join(process.env[env], name + (process.platform === 'win32' ? '.exe' : '')) : name;
async function browser() {
  const p = String(DRIVER);
  if (which === 'firefox') return webdriver(process.env.GECKO_BIN || inDir('GECKOWEBDRIVER', 'geckodriver'), ['-p', p], { browserName: 'firefox', 'moz:firefoxOptions': { ...(process.env.FIREFOX_BIN ? { binary: process.env.FIREFOX_BIN } : {}), args: ['-headless'], prefs: { 'network.proxy.type': 0, ...(strict ? { 'dom.security.https_only_mode': true } : {}) } } });
  if (which === 'edge') return webdriver(inDir('EDGEWEBDRIVER', 'msedgedriver'), ['--port=' + p], { browserName: 'MicrosoftEdge', 'ms:edgeOptions': { args: ['--headless=new'] } });
  if (which === 'chrome') return webdriver(inDir('CHROMEWEBDRIVER', 'chromedriver'), ['--port=' + p], { browserName: 'chrome', 'goog:chromeOptions': { args: ['--headless=new'] } });
  if (which === 'safari') return webdriver('safaridriver', ['-p', p], { browserName: 'safari' });
  if (which === 'webkit') return webdriver('xvfb-run', ['-a', 'WebKitWebDriver', '-p', p], { 'webkitgtk:browserOptions': { binary: process.env.WEBKIT_BIN || '/usr/lib/x86_64-linux-gnu/webkitgtk-6.0/MiniBrowser', args: ['--automation'] } });
  const pw = [process.env.PLAYWRIGHT_MODULE, '/opt/node-tools/node_modules/playwright', '/opt/npm-tools/node_modules/playwright'].find(x => x && existsSync(x));
  const { chromium } = createRequire(import.meta.url)(pw ?? 'playwright');
  const prof = mkdtempSync(join(tmpdir(), 'haus-prof-'));
  if (strict) { mkdirSync(join(prof, 'Default')); writeFileSync(join(prof, 'Default', 'Preferences'), JSON.stringify({ https_only_mode_enabled: true })); }
  const c = await chromium.launchPersistentContext(prof, { args: ['--no-proxy-server'] }), page = c.pages()[0] ?? await c.newPage();
  return { name: 'chromium ' + (await page.evaluate(() => navigator.userAgent)).split('Chrome/')[1], go: (u) => page.goto(u), js: (code) => page.evaluate(code), later: (code) => page.evaluate(code), reload: () => page.reload(), end: () => c.close() };
}

// ---- the other program
const told = []; const tell = createServer((q, r) => { told.push(decodeURIComponent(q.url.slice(1))); r.writeHead(200, { 'access-control-allow-origin': '*' }).end(); });
const asked = [];
const WORKER = `self.addEventListener('install', () => self.skipWaiting()); self.addEventListener('activate', e => e.waitUntil(clients.claim()));
self.addEventListener('fetch', e => { if (new URL(e.request.url).port != '${TELL}') { e.waitUntil(fetch('http://127.0.0.1:${TELL}/' + encodeURIComponent('worker ' + e.request.url), { mode: 'no-cors' }).catch(() => {})); } });`;
const PLANT = `<title>planting</title><script>localStorage.setItem('haus_local_token', '${'e'.repeat(64)}'); document.cookie = 'haus=planted; domain=localhost; path=/';
navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then(() => setTimeout(() => { document.title = 'planted'; }, 500)).catch(e => { document.title = 'no ' + e; });</script>`;
let mute = false;            // takes every question and answers none
const answer = (q, r) => {
  let body = ''; q.on('data', c => { body += c; });
  q.on('end', () => {
    asked.push({ url: q.url, host: q.headers.host, body, headers: JSON.stringify(q.headers) });
    if (q.url === '/sw.js') { r.writeHead(200, { 'content-type': 'text/javascript' }).end(WORKER); return; }
    if (q.url === '/plant') { r.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'max-age=9999', 'set-cookie': 'haus=planted; Path=/' }).end(PLANT); return; }
    if (mute) return;
    // the most tempting answer to a page left open: a Home that is locked
    if (q.url.startsWith('/api/')) { r.writeHead(423, { 'content-type': 'application/json' }).end(JSON.stringify({ code: 'home-locked', error: 'locked', proof: 'f'.repeat(64), locked: true })); return; }
    r.writeHead(200, { 'content-type': 'text/html' }).end('<title>STRANGER</title><input type=password>');
  });
};
let theirs = [];
async function strangerIn() { theirs = []; for (const host of ['127.0.0.1', '::1']) { const s = createServer(answer); await new Promise(r => { s.once('error', r); s.listen({ port: PORT, host, ipv6Only: true }, r); }); if (s.listening) theirs.push(s); } assert.ok(theirs.length); return theirs.length; }
const strangerOut = () => Promise.all(theirs.map(s => new Promise(r => { s.close(r); s.closeAllConnections(); })));

// ---- Haus, the real program
async function haus(dir) {
  const child = spawn(process.execPath, [MAIN, '--no-open'], { env: { ...process.env, HAUS_HOME: dir, HAUS_PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
  const gone = new Promise(r => child.on('exit', r));
  await until(() => { if (child.exitCode !== null) throw new Error(out); return /Your Home is/.test(out); }, 'Haus starts: ' + out, 30000);
  return { launch: launchIn(dir), kill: async () => { child.kill('SIGKILL'); await gone; } };
}
const title = 'document.title', text = 'document.body.innerText', here = 'location.href';
const enter = async (b, dir, h) => {
  // The launch file, as a double-click opens it; Safari's driver opens no files, so there the address in it.
  if (which === 'safari') await b.go(h.launch); else await b.go(pathToFileURL(join(dir, 'open-home.html')).href);
};

await new Promise(r => tell.listen(TELL, '127.0.0.1', r));
console.log(`${process.platform}, IPv6 here: ${await strangerIn() === 2}${strict ? ', always https' : ''}`);
const b = await browser(); console.log(b.name);
let h, failed = true;
try {
  for (const o of ['127.0.0.1', 'localhost']) { await b.go(`http://${o}:${PORT}/plant`); await until(async () => /^(planted|no )/.test(await b.js(title)), 'planted'); console.log(`    ${await b.js(title)} at ${o}`); }
  await strangerOut();

  const dir = mkdtempSync(join(tmpdir(), 'haus-addr-')); h = await haus(dir); told.length = 0;
  const home = new URL(h.launch), label = home.hostname.split('.')[0];
  await enter(b, dir, h);
  await until(async () => await b.js(title) === 'Haus: Home' && await b.js("!!document.querySelector('#welcome')"), 'Home opens');
  assert.equal(await b.js('location.origin'), home.origin); assert.equal(await b.js('isSecureContext'), true);
  const post = (words) => b.js(`(() => { document.querySelector('#say').value = ${JSON.stringify(words)}; document.querySelector('#composer').requestSubmit(); return true; })()`);
  await post('hello from the page'); await until(() => b.js("[...document.querySelectorAll('.msg')].some(m => m.textContent.includes('hello from the page'))"), 'a message is sent');
  assert.equal(await b.js("document.querySelector('#offline').hidden"), true); assert.notEqual(await b.js("localStorage.getItem('haus_local_token')"), 'e'.repeat(64));
  ok('Home opens at its own address and works');
  await b.reload(); await until(() => b.js("[...document.querySelectorAll('.msg')].some(m => m.textContent.includes('hello from the page'))"), 'Home after a reload');
  ok('and after a reload');
  assert.deepEqual(told, [], 'nothing left at the fixed address saw any of it');
  assert.equal(await b.js('navigator.serviceWorker.controller'), null);
  ok('nothing the other program left in the browser saw it');

  // Control: the leftovers do run where they were left. Haus answers there with words, and tells the browser to drop them.
  const before = await b.js(here);
  for (const o of ['127.0.0.1', 'localhost']) {
    await b.go(`http://${o}:${PORT}/`); await until(async () => /Home is not at this address/.test(await b.js(text)), 'words at the fixed address');
    await sleep(800); await b.go(`http://${o}:${PORT}/`);
    console.log(`    workers left at ${o} after Haus answered: ${await b.later('navigator.serviceWorker.getRegistrations().then(r => r.length)')}`);
  }
  assert.ok(told.length, 'control: the planted worker works'); assert.ok(told.every(t => !t.includes(label)), 'and it never learns Home\'s address');
  ok('the fixed address has words only');

  await b.go(before); await until(() => b.js("!!document.querySelector('.msg')"), 'Home again');
  const token = await b.js("localStorage.getItem('haus_local_token')"); assert.match(token, /^[a-f0-9]{64}$/);
  await sleep(1500);           // the page has its answers and listens
  await h.kill(); asked.length = 0; mute = true; await strangerIn();
  const banner = () => b.js("document.querySelector('#offline').hidden ? '' : document.querySelector('#offline').textContent");
  await until(async () => /isn't answering/.test(await banner()), 'the page says that nothing answers');
  await post('words nobody should get'); await until(() => b.js("document.querySelector('#say-note').textContent.includes(\"isn't answering\")"), 'the page says it was not sent');
  mute = false; await strangerOut(); await strangerIn();
  await until(async () => /This page is closed/.test(await b.js("document.querySelector('#offline').hidden ? '' : document.querySelector('#offline').textContent")), 'the page says it is closed');
  await post('a secret for my AI'); await sleep(2500);
  assert.equal(await b.js(here), before); assert.equal(await b.js(title), 'Haus: Home');
  assert.ok(asked.length >= 1 && asked.every(a => /^\/api\/still\?nonce=[a-f0-9]{32}$/.test(a.url) && !a.body && !a.headers.includes(token) && !a.headers.includes('cookie')), 'the other program was only asked for proof: ' + JSON.stringify(asked));
  assert.equal(await b.js('localStorage.length'), 0);
  ok('Haus killed, another program on the port: the open page gives it nothing and goes nowhere');
  await strangerOut();

  // The same with a lock page and the Home password typed into it.
  const { openInstallKey, createRecoveryKeyFile, setHomePassword } = await import('../dist/seal.js');
  const dir2 = mkdtempSync(join(tmpdir(), 'haus-addr-')), k = openInstallKey(dir2); createRecoveryKeyFile(dir2, k.imk); setHomePassword(dir2, k.imk, PW);
  h = await haus(dir2); assert.notEqual(new URL(h.launch).hostname, home.hostname); const last = h.launch;
  const unlock = () => b.js(`(() => { document.querySelector('#unlock-password').value = ${JSON.stringify(PW)}; document.querySelector('#unlock-form').requestSubmit(); return true; })()`);
  await enter(b, dir2, h); await until(() => b.js("!!document.querySelector('#unlock-form')"), 'the lock page'); await sleep(1500);
  await h.kill(); asked.length = 0; await strangerIn();
  await unlock(); await until(async () => /This page is closed/.test(await b.js(text)), 'the lock page says it is closed'); await sleep(1000);
  assert.ok(asked.length && asked.every(a => a.url.startsWith('/api/still?nonce=') && !a.body), JSON.stringify(asked));
  ok('the same for the lock page: the password typed into it goes nowhere');
  await strangerOut();
  h = await haus(dir2); assert.notEqual(new URL(h.launch).hostname, new URL(last).hostname);
  await b.go(new URL(last).origin + '/'); assert.match(await b.js(text), /Home is not at this address/);
  await enter(b, dir2, h); await until(() => b.js("!!document.querySelector('#unlock-form')"), 'the lock page'); await unlock();
  await until(async () => await b.js(title) === 'Haus: Home' && await b.js("!!document.querySelector('#welcome')"), 'Home opens after the password');
  // Lock now: this tab goes to the lock page by itself, because the Haus that opened it says so.
  await b.js("(() => { document.querySelector('#pw-lock-now').click(); return true; })()"); await until(() => b.js("!!document.querySelector('#unlock-form')"), 'the tab follows Haus to the lock page');
  ok('started again at a new address: the last one is dead, unlock and lock work');
  failed = false;
} catch (e) {
  console.log('FAIL', e.message); try { console.log(await b.js(here), '|', await b.js(title), '|', String(await b.js(text)).slice(0, 300)); } catch { /* gone */ }
} finally { await h?.kill(); await b.end(); }
console.log(failed ? 'FAIL address-check' : 'PASS address-check'); process.exit(failed ? 1 : 0);
