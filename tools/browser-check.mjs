// Opens Home in a real (headless) browser and walks the first-run path: welcome, writing, an AI message, a plan
// signed (two presses; one press or a double-click signs nothing), the AI pause, the board and the AIs' notes, the
// Connect and Help tabs, the look carried over from the setup page, Quit Haus, and a restart.
// Fails on any console error or blocked (CSP) load. Screenshots: /tmp/haus-shots. Needs Playwright (not a
// dependency of Haus): set PLAYWRIGHT_MODULE, or have it under /opt/node-tools or /opt/npm-tools.
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const dir = mkdtempSync(join(tmpdir(), 'haus-browser-'));
process.env.HAUS_HOME = dir;
const PORT = 4393, B = `http://127.0.0.1:${PORT}`, SHOTS = '/tmp/haus-shots';
const found = [process.env.PLAYWRIGHT_MODULE, '/opt/node-tools/node_modules/playwright', '/opt/npm-tools/node_modules/playwright'].find(p => p && existsSync(p));
if (!found) { console.log('SKIP: Playwright not found'); process.exit(0); }
const { chromium } = createRequire(import.meta.url)(found);
const { startServer } = await import('../dist/server.js');
let quits = 0;
const home = await startServer({ port: PORT, dir, claudeConfigs: [join(dir, 'Claude', 'claude_desktop_config.json')], onQuit: () => { quits++; void home.close(); } });
const token = readFileSync(join(dir, 'ai-token'), 'utf8').trim();
const ai = (path, body) => fetch(B + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'x-haus-ai': 'Claude', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
mkdirSync(SHOTS, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
const errors = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', e => errors.push(String(e)));
const step = async (name, f) => { await f(); console.log('ok  ' + name); };
try {
  await step('welcome on first run, version shown', async () => {
    await page.goto(B + '/');
    await page.waitForSelector('#welcome');
    assert.equal(await page.textContent('#ver'), (await import('../dist/version.js')).VERSION);
    assert.match(await page.textContent('#welcome'), /Connect your AI/);
    await page.screenshot({ path: `${SHOTS}/1-welcome.png` });
  });
  await step('Enter sends, Shift+Enter makes a new line', async () => {
    await page.fill('#say', 'line one');
    await page.press('#say', 'Shift+Enter');
    await page.type('#say', 'line two');
    await page.press('#say', 'Enter');
    await page.waitForSelector('.msg.mine');
    assert.equal(await page.textContent('.msg.mine p'), 'line one\nline two');
    assert.equal(await page.inputValue('#say'), '');
    assert.equal(await page.locator('#welcome').count(), 0);
  });
  await step('an AI message arrives live, as text only', async () => {
    await ai('/ai/messages', { text: '<img src=x onerror=alert(1)> <b>hi</b>' });
    await page.waitForSelector('.msg:not(.mine)');
    assert.equal(await page.textContent('.msg:not(.mine) p'), '<img src=x onerror=alert(1)> <b>hi</b>');
    assert.equal(await page.locator('.msg img, .msg p b').count(), 0);
    assert.match(await page.textContent('#presence'), /Claude last checked in/);
  });
  let planId = '';
  await step('a plan waits: card, steps, (1) in the title; signing settles it', async () => {
    planId = (await (await ai('/ai/plans', { title: 'Tidy the notes', steps: ['Read them', 'Sort them'] })).json()).id;
    await page.waitForSelector('.msg.plan button.solid');
    assert.equal(await page.title(), '(1) Haus');
    assert.deepEqual(await page.locator('.msg.plan ol li').allTextContents(), ['Read them', 'Sort them']);
    await page.screenshot({ path: `${SHOTS}/2-plan.png` });
    const sign = page.locator('.msg.plan button.solid'), state = async () => (await (await ai(`/ai/plans/${planId}`)).json()).state;
    assert.equal(await sign.textContent(), 'Sign plan');
    await sign.dblclick();                                    // a slip of the hand: two presses at once
    assert.equal(await sign.textContent(), 'Confirm sign'); assert.match(await page.textContent('.msg.plan .state'), /within 5 seconds/);
    await page.waitForTimeout(300);
    assert.equal(await state(), 'waiting', 'a double-click signs nothing');
    await page.screenshot({ path: `${SHOTS}/2b-confirm-sign.png` });
    await page.waitForFunction(() => document.querySelector('.msg.plan button.solid')?.textContent === 'Sign plan', null, { timeout: 7000 });
    assert.equal(await state(), 'waiting', 'one press, then nothing: the button went back and nothing was signed');
    assert.equal(await page.title(), '(1) Haus');
    await sign.click(); await page.waitForTimeout(700); assert.equal(await state(), 'waiting', 'armed, not signed');
    await sign.click();                                       // the second, separate press
    await page.waitForSelector('.msg.plan .state.signed');
    assert.equal(await page.title(), 'Haus: Home');
    assert.equal((await (await ai(`/ai/plans/${planId}`)).json()).state, 'signed');
    assert.equal(await page.locator('.msg.plan button').count(), 0);
  });
  await step('declining a second plan takes one press', async () => {
    const id = (await (await ai('/ai/plans', { title: 'Second', steps: ['One'] })).json()).id;
    await page.waitForSelector('.msg.plan button.ghost');
    await page.click('.msg.plan button.ghost');
    await page.waitForSelector('.msg.plan .state.declined');
    assert.equal((await (await ai(`/ai/plans/${id}`)).json()).state, 'declined');
  });
  await step('the board: an AI\'s tasks arrive live as text only; you add one and close one', async () => {
    const evil = '<img src=x onerror=alert(1)><b>bold</b>';
    await ai('/ai/tasks', { title: `Sort the notes ${evil}`, notes: evil, status: 'doing' });
    await ai('/ai/tasks', { title: 'Needs your call', owner: 'person', status: 'blocked', notes: 'Which title?' });
    await page.waitForFunction(() => document.querySelector('#board-tab').textContent === 'Board (2)');
    assert.equal(await page.textContent('#board-line'), 'Board: 1 doing, 1 blocked');
    await page.click('#board-line');
    await page.waitForSelector('#board:not([hidden]) .task');
    assert.equal(await page.textContent('.col.doing .task .title'), `Sort the notes ${evil}`);
    assert.equal(await page.textContent('.col.doing .task .tnotes'), evil);
    assert.match(await page.textContent('.col.doing .task .who'), /^Claude · #1 · /);
    assert.match(await page.textContent('.col.blocked .task .who'), /^You · #2 · /);
    assert.equal(await page.locator('#board img, #board .task b').count(), 0, 'no markup was made from an AI\'s text');
    await page.fill('#task-title', 'Buy paper'); await page.press('#task-title', 'Enter');
    await page.waitForSelector('.col.open .task');
    assert.equal(await page.textContent('.col.open .task .title'), 'Buy paper'); assert.equal(await page.inputValue('#task-title'), '');
    await page.click('.col.blocked .task button');           // Done
    await page.waitForSelector('.col.done .task');
    const tasks = (await (await ai('/ai/tasks')).json()).tasks;
    assert.deepEqual(tasks.map(t => [t.id, t.status, t.updatedBy]), [[1, 'doing', 'Claude'], [2, 'done', 'you'], [3, 'open', 'you']]);
    assert.equal(await page.textContent('#board-tab'), 'Board (2)');
    await page.click('.col.done .task button');              // Reopen
    await page.waitForFunction(() => !document.querySelector('.col.done .task'));
  });
  await step('AI handoff notes: shown to you as text, live; nothing on the page writes them', async () => {
    assert.match(await page.textContent('#notes'), /No AI has left notes yet/);
    await ai('/ai/notes', { text: 'Stopped at the title.\n<script>alert(1)</script>' });
    await page.waitForSelector('#notes details');
    assert.match(await page.textContent('#notes summary'), /^ClaudeAI 47 characters, saved /);
    await page.click('#notes summary');
    assert.equal(await page.textContent('#notes pre'), 'Stopped at the title.\n<script>alert(1)</script>');
    assert.equal(await page.locator('#notes script, #notes textarea, #notes input, #notes button').count(), 0);
    await ai('/ai/notes', { text: 'More.', append: true });
    await page.waitForFunction(() => document.querySelector('#notes pre')?.textContent.endsWith('More.'));
    assert.equal(await page.locator('#notes details[open]').count(), 1, 'the notes you had open stay open when they change');
    await page.screenshot({ path: `${SHOTS}/3b-board.png`, fullPage: true });
    await page.click('.tab[data-tab=room]');
  });
  await step('the AI pause: banner, 423 for the AI, resume', async () => {
    await page.click('#pause');
    await page.waitForSelector('#paused:not([hidden])');
    assert.equal((await ai('/ai/room')).status, 423);
    await page.screenshot({ path: `${SHOTS}/3-paused.png` });
    await page.click('#pause');
    await page.waitForSelector('#paused', { state: 'hidden' });
    assert.equal((await ai('/ai/room')).status, 200);
  });
  await step('Connect tab: the three ways are filled in; the Claude Desktop button writes the settings', async () => {
    await page.click('.tab[data-tab=connect]');
    const j = JSON.parse(await page.textContent('#desktop-json'));
    assert.deepEqual(j.mcpServers.haus.args.slice(-1), ['--mcp']);
    assert.match(await page.textContent('#code-cmd'), /^claude mcp add .*haus -- .*--mcp$/);
    assert.equal(await page.textContent('#gemini-json'), await page.textContent('#desktop-json'));
    await page.click('#add-desktop');
    await page.waitForFunction(() => /quit Claude Desktop/.test(document.querySelector('#desktop-said').textContent));
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'Claude', 'claude_desktop_config.json'), 'utf8')).mcpServers.haus, j.mcpServers.haus);
    await page.screenshot({ path: `${SHOTS}/4-connect.png`, fullPage: true });
  });
  await step('Help tab: diagnostics hold no message text', async () => {
    await page.click('.tab[data-tab=help]');
    await page.click('#diag-show');
    await page.waitForSelector('#diag:not([hidden])');
    const d = await page.textContent('#diag');
    assert.match(d, /Haus v\d+\.\d+\.\d+/); assert.match(d, /room: 4 messages, 2 plans \(0 waiting\)/); assert.match(d, /board: 3 tasks, 1 AI notes/);
    assert.ok(!/line one|Tidy the notes|onerror|Buy paper|Stopped at the title/.test(d));
    await page.screenshot({ path: `${SHOTS}/5-help.png`, fullPage: true });
  });
  await step('the look chosen on the setup page is carried into the room', async () => {
    await page.goto(B + '/setup');
    await page.waitForSelector('.card');
    await page.locator('.card').first().click();
    await page.waitForResponse(r => r.url().endsWith('/api/look') && r.ok());
    await page.screenshot({ path: `${SHOTS}/6-setup.png` });
    await page.click('a.back');
    await page.waitForSelector('.msg');
    const bg = await page.evaluate(() => document.documentElement.style.getPropertyValue('--bg'));
    assert.match(bg, /^#[0-9a-f]{6}$/i);
    await page.screenshot({ path: `${SHOTS}/7-room-with-look.png` });
  });
  assert.deepEqual(errors, [], 'no console errors or blocked loads before Haus is quit');
  await step('Quit Haus: one button under Help and data; the page says Haus has quit', async () => {
    await page.click('.tab[data-tab=help]');
    assert.equal(await page.isVisible('#quit'), true);
    await page.click('#quit');
    await page.waitForFunction(() => /Haus has quit/.test(document.querySelector('#quit-said').textContent));
    await page.waitForSelector('#offline:not([hidden])');
    assert.match(await page.textContent('#offline'), /Haus has quit\. Start Haus again/);
    assert.equal(quits, 1);
    await assert.rejects(fetch(B + '/'), 'nothing answers on the address any more');
    await page.screenshot({ path: `${SHOTS}/8-quit.png`, fullPage: true });
    await page.click('.tab[data-tab=room]');
  });
  await step('Haus started again: the open page gets a new pass by itself', async () => {
    const again = await startServer({ port: PORT, dir });
    try {
      await page.waitForResponse(r => r.url().endsWith('/api/events') && r.ok(), { timeout: 30000 });   // the page came back by itself
      await page.waitForSelector('.msg');
      assert.equal(await page.locator('.msg').count(), 4);
      assert.equal(await page.isHidden('#offline'), true);
      await page.fill('#say', 'after the restart'); await page.press('#say', 'Enter');
      await page.waitForFunction(() => document.querySelectorAll('.msg').length === 5);
    } finally { await again.close(); }
  });
  // The restart step is allowed its refused connections and the one 401 that tells the page its pass is old.
  assert.deepEqual(errors.filter(e => !/ERR_CONNECTION_REFUSED|ERR_INCOMPLETE_CHUNKED|status of 401/.test(e)), [], 'no console errors');
  console.log(`PASS (screenshots in ${SHOTS})`);
} catch (e) {
  console.error('FAIL', e.message, '\nconsole errors:', errors);
  console.error(await page.evaluate(() => ({ url: location.href, offline: document.querySelector('#offline')?.hidden, text: document.querySelector('#offline')?.textContent, msgs: document.querySelectorAll('.msg').length, flag: sessionStorage.getItem('haus-reloaded') })).catch(() => 'page gone'));
  await page.screenshot({ path: `${SHOTS}/fail.png` }).catch(() => { });
  process.exitCode = 1;
} finally {
  await browser.close();
  await home.close().catch(() => { });
}
