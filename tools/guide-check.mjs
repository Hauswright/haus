// The setup guide (v0.3.0, owner 2026-12-16), walked in a real headless browser the way a new person meets it:
// the Institution / Everyday choice (v0.3.3), the Home protection choice, a model card, Claude Desktop (two presses), the mask, the AI's hello, the person's reply.
// At each step: the guide names the step and its number, a ring and an arrow sit on the one thing to press (or on
// the tab it lives on), and the step moves on only when the person did it. Then: the guide retires and does not come
// back after a reload; "Show the setup guide" brings it back; a Home that has already talked never shows it; reduced
// motion stops its animation. Fails on any console error. Screenshots: /tmp/haus-guide-shots.
// Needs Playwright (not a dependency of Haus): PLAYWRIGHT_MODULE, or /opt/node-tools or /opt/npm-tools.
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { at } from '../test/_at.mjs';

const found = [process.env.PLAYWRIGHT_MODULE, '/opt/node-tools/node_modules/playwright', '/opt/npm-tools/node_modules/playwright'].find(p => p && existsSync(p));
if (!found) { console.log('SKIP: Playwright not found'); process.exit(0); }
const { chromium } = createRequire(import.meta.url)(found);
const { startServer } = await import('../dist/server.js');
const SHOTS = '/tmp/haus-guide-shots'; mkdirSync(SHOTS, { recursive: true });
let PORT = 4397;
const GUIDE_TICK = 700;

async function open(dir, opts = {}) {
  const port = PORT++, B = `http://127.0.0.1:${port}`;
  const cfg = join(dir, 'Claude', 'claude_desktop_config.json');
  const home = await startServer({ port, dir, claudeConfigs: [cfg], onQuit: () => {} });
  const launch = join(dir, 'open-home.html');
  // The launch secret works once (v0.3.1): every open goes the way a second start of Haus does, through a renew that
  // ends the session open before and writes a fresh launch file.
  const write = () => writeFileSync(launch, `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${home.homeUrl}?t=${home.launchSecret}">`, { mode: 0o600 });
  write();
  let fresh = true;
  return { home, B, cfg, launch, get url() { if (!fresh) { home.renewLaunch(); write(); } fresh = false; return pathToFileURL(launch).href; }, ...opts };
}
const browser = await chromium.launch();
const errors = [];
const watch = (page) => { page.on('console', m => { if (m.text().startsWith('GUIDE-')) console.log(m.text()); if (m.type() === 'error') errors.push(m.text().slice(0, 60) + ' @ ' + JSON.stringify(m.location())); }); page.on('pageerror', e => errors.push(String(e))); };
const step = async (name, f) => { try { await f(); } catch (e) { console.log(`FAIL ${name}\n${e.message}`); await browser.close(); process.exit(1); } console.log('ok  ' + name + (errors.length ? ' errors so far: ' + errors.length : '')); };
const G = (page) => page.evaluate(() => ({
  shown: !document.querySelector('#guide').hidden,
  count: document.querySelector('#guide-count').textContent, label: document.querySelector('#guide-label').textContent,
  say: document.querySelector('#guide-say').textContent,
  pointer: document.querySelector('#guide-pointer').hidden ? '' : document.querySelector('#guide-pointer-text').textContent,
  ring: [...document.querySelectorAll('.guide-target')].map(n => n.id || n.dataset.tab || n.dataset.ack || n.className),
  go: document.querySelector('#guide-go').hidden ? '' : document.querySelector('#guide-go').textContent,
}));
const until = async (page, label, ms = 5000) => {
  const end = Date.now() + ms; let g;
  while (Date.now() < end) { g = await G(page); if (g.label === label) return g; await page.waitForTimeout(100); }
  throw new Error(`guide never reached "${label}"; it shows ${JSON.stringify(g)}`);
};
// The pointer sits next to its ring, not somewhere else on the page.
const near = (page) => page.evaluate(() => {
  const p = document.querySelector('#guide-pointer').getBoundingClientRect(), t = document.querySelector('.guide-target')?.getBoundingClientRect();
  if (!t) return false;
  // inside a closed <details> (not its summary) nothing is drawn, though Chrome still reports boxes for it
  const shut = (c) => { for (let d = c.closest('details:not([open])'); d; d = d.parentElement?.closest('details:not([open])')) if (c.closest('summary')?.parentElement !== d) return true; return false; };
  const hit = (q) => p.left < q.right && p.right > q.left && p.top < q.bottom && p.bottom > q.top;
  const overlap = hit(t);
  // the label covers no other control (a Back or Cancel beside a confirm button stays in plain view)
  const tgt = document.querySelector('.guide-target');
  for (const c of document.querySelectorAll('button, a[href], input, select, textarea, summary'))
    if (c !== tgt && !tgt.contains(c) && !c.contains(tgt) && c.offsetParent !== null && !c.closest('[hidden]') && !shut(c) && [...c.getClientRects()].some(hit)) return false;
  const vGap = Math.min(Math.abs(p.bottom - t.top), Math.abs(t.bottom - p.top)), hGap = Math.min(Math.abs(p.right - t.left), Math.abs(t.right - p.left));
  return !overlap && ((vGap < 40 && p.right > t.left - 200 && p.left < t.right + 200) || (hGap < 40 && p.bottom > t.top && p.top < t.bottom));
});
// Beside a confirm button the label sits to its side, so it covers none of the warning text above the button.
const side = (page) => page.evaluate(() => ['left', 'right'].find(k => document.querySelector('#guide-pointer').classList.contains(k)) ?? '');

const s = await open(mkdtempSync(join(tmpdir(), 'haus-guide-')));
const page = await browser.newPage({ viewport: { width: 1100, height: 860 } }); watch(page);   // v0.3.3: larger type; "What to expect" opens when the guide fits 95% of the screen
await step('1 of 7 on a new Home: choose Institution or Everyday, pointed at on the split screen', async () => {
  await page.goto(s.url); await page.waitForSelector('#welcome');
  let g = await until(page, 'Choose how you will use Haus');
  assert.ok(await page.evaluate(() => document.querySelector('#guide').getBoundingClientRect().top >= 0), 'first look: the guide is on screen, not scrolled past');
  if (g.go) { await page.click('#guide-go'); await page.waitForTimeout(900); g = await G(page); }
  assert.equal(g.count, 'Setup, step 1 of 7:');
  assert.equal(await page.evaluate(() => document.querySelector('#guide-expect').open), true, '"What to expect" is open on step 1');
  assert.match(await page.textContent('#guide-expect'), /Setup is 7 steps\./);
  assert.match(await page.textContent('#help'), /Take it at your pace\s*Working with several AIs at once can feel intense\./, 'the pace note leads Help and data (owner, 2026-12-16)');
  assert.match(await page.textContent('#guide-important'), /^Important: an AI app that controls your screen/, 'the screen-control warning sits under the guide buttons (owner, 2026-12-16)');
  assert.equal(g.pointer, 'Pick one'); assert.deepEqual(g.ring, ['mode-pick-institution']);
  // the split screen: two choices side by side at this width, and the differences listed under them
  const cards = await page.evaluate(() => [...document.querySelectorAll('.mode-card')].map(c => { const r = c.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.left)]; }));
  assert.equal(cards.length, 2); assert.equal(cards[0][0], cards[1][0], 'side by side'); assert.ok(cards[1][1] > cards[0][1]);
  assert.ok(await page.locator('#mode-diff tbody tr').count() >= 9, 'the differences, extras included');
  assert.match(await page.textContent('#mode-diff'), /Claude API in the room[\s\S]*Off\. Haus refuses Claude API requests\./);
  assert.ok(await near(page), 'the pointer is beside its ring');
  assert.equal(await page.locator('#guide-dots li').count(), 7);
  await page.screenshot({ path: `${SHOTS}/1-mode.png`, fullPage: true });
});
await step('2: choose how Home is protected (owner, 2026-12-17); no AI connects before', async () => {
  await page.click('#mode-pick-institution');
  let g = await until(page, 'Choose how Home is protected');
  assert.equal(g.count, 'Setup, step 2 of 7:'); assert.deepEqual(g.ring, ['home-choice-password']); assert.equal(g.pointer, 'Choose here');
  assert.ok(await near(page));
  assert.equal(await page.isDisabled('#home-choice-none'), true, '"Continue without a password" waits for the tick');
  await page.screenshot({ path: `${SHOTS}/2-protect.png` });
  // "Set a Home password" opens Security, and the guide follows it there
  await page.click('#home-choice-password'); await page.waitForTimeout(GUIDE_TICK);
  assert.equal(await page.isVisible('#security'), true);
  g = await G(page); assert.equal(g.go, '', 'no "Take me there" back to the room while choosing on Security'); assert.ok(g.ring.length === 1 && !/tab/.test(g.ring[0]), JSON.stringify(g.ring));
  await page.click('.tab[data-tab=room]');
  await page.check('#home-choice-check'); await page.click('#home-choice-none');
  await page.waitForSelector('#home-choice', { state: 'hidden' }); await page.evaluate(() => scrollTo(0, 0));
});
await step('3: read a card; the guide points at the Connect tab and "Take me there" opens it', async () => {
  let g = await until(page, 'Read about your AI');
  assert.equal(g.count, 'Setup, step 3 of 7:'); assert.equal(g.pointer, 'Open this tab'); assert.deepEqual(g.ring, ['connect-tab']);
  assert.match(g.say, /^Open the "Connect AI" tab above\./);
  assert.equal(g.go, 'Take me there');
  assert.equal(await page.evaluate(() => document.querySelector('#guide-expect').open), false, 'it folds away after step 1');
  await page.screenshot({ path: `${SHOTS}/2-card-tab.png` });
  await page.click('#guide-go');
  await page.waitForSelector('details.model[open] button[data-ack]');
  g = await G(page);
  assert.deepEqual(g.ring, ['claude']); assert.equal(g.pointer, '', 'the button is below the card: no label until it is on screen');
  assert.equal(await page.evaluate(() => scrollY), 0, 'reading the card is left to the reader: no jump past it');
  assert.equal(g.go, 'Show me ↓');
  await page.screenshot({ path: `${SHOTS}/2b-card.png` });
  await page.click('#guide-go'); await page.waitForTimeout(900);
  assert.equal((await G(page)).pointer, 'Read, then press'); assert.ok(await near(page)); await page.screenshot({ path: `${SHOTS}/2c-card-button.png` });
});
await step('4: connect it; Claude Desktop\'s two presses are each pointed at in turn', async () => {
  await page.click('button[data-ack="claude"]');
  let g = await until(page, 'Connect it');
  // the step scrolls its target into view first; the label is placed once it is there (review round 1: read too early)
  for (let i = 0; i < 20 && !g.pointer; i++) { await page.waitForTimeout(100); g = await G(page); }
  assert.deepEqual(g.ring, ['add-desktop']); assert.equal(g.pointer, 'Connect here');
  await page.waitForTimeout(800); assert.ok(await page.evaluate(() => { const r = document.querySelector('#add-desktop').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }), 'brought into view');
  await page.screenshot({ path: `${SHOTS}/3-connect.png` });
  await page.click('#add-desktop'); await page.waitForTimeout(GUIDE_TICK);
  g = await G(page); assert.deepEqual(g.ring, ['desktop-step1']);
  await page.check('#desktop-step1'); await page.waitForTimeout(GUIDE_TICK);
  g = await G(page); assert.deepEqual(g.ring, ['desktop-step2']); assert.ok(g.pointer === '' || await near(page), 'label covers nothing, or the ring stands alone');
  await page.screenshot({ path: `${SHOTS}/3b-confirm.png` });
  await page.click('#desktop-step2');
  g = await until(page, 'Make its key mark');
  assert.equal(g.count, 'Setup, step 5 of 7:'); assert.deepEqual(g.ring, ['masks-tab']);
  assert.equal(await page.isHidden('#guide-skipped'), true, 'steps done in front of you are not called "already done"');
});
await step('opened again partway: the guide says which steps are already done, and only until the next one', async () => {
  await page.reload(); await until(page, 'Make its key mark');
  await page.waitForFunction(() => document.querySelector('#guide-skipped').textContent === 'Steps 1 to 4 are already done, so the guide starts at step 5.');
  await page.screenshot({ path: `${SHOTS}/5-partway.png` });
});
await step('5: make its key mark; the pointer follows to "Make this key mark"', async () => {
  await page.click('#guide-go'); await page.waitForTimeout(GUIDE_TICK);
  let g = await G(page); assert.equal(g.pointer, 'Make it here'); assert.ok(g.ring.length === 1 && !/masks/.test(g.ring[0]), JSON.stringify(g.ring));
  await page.screenshot({ path: `${SHOTS}/4-mask.png` });
  await page.click('#masks-roster .mask-actions button.solid'); await page.waitForTimeout(GUIDE_TICK);
  g = await G(page); assert.deepEqual(g.ring, ['mint-submit']);
  await page.waitForSelector('#masks-forge .mask-preview-box img.mask-img');   // the preview is the mark drawn from the key
  await page.screenshot({ path: `${SHOTS}/4b-make.png` });
  await page.click('#mint-submit');
  g = await until(page, 'Say hello from your AI app');
  assert.equal(g.count, 'Setup, step 6 of 7:');
  assert.equal(g.pointer, '', 'Haus can\'t see the AI app: nothing on the page to point at'); assert.deepEqual(g.ring, []);
  assert.match(g.say, /Then quit Claude Desktop fully .* "Join my Haus room and say hello\." .* this step is done when your AI connects here\.$/);
  await page.screenshot({ path: `${SHOTS}/5-hello.png` });
});
await step('6 to 7: the AI\'s hello moves the guide to "Write back"; writing back finishes it', async () => {
  const key = JSON.parse(readFileSync(s.cfg, 'utf8')).mcpServers.haus.env.HAUS_AI_KEY;
  assert.ok(key, 'Claude Desktop got its own key');
  const r = await fetch(`${s.B}/ai/messages`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'Hello from Claude.' }) });
  assert.equal(r.status, 200, await r.text());
  await page.click('.tab[data-tab=room]');
  let g = await until(page, 'Write back');
  assert.equal(g.count, 'Setup, step 7 of 7:'); assert.deepEqual(g.ring, ['say']); assert.equal(g.pointer, 'Write back');
  assert.ok(await near(page));
  await page.screenshot({ path: `${SHOTS}/6-reply.png` });
  await page.fill('#say', 'Hi Claude.'); await page.press('#say', 'Enter');
  g = await until(page, 'You and your AI can talk here now.');
  assert.equal(g.count, 'Setup done.'); assert.equal(g.pointer, ''); assert.deepEqual(g.ring, []);
  await page.screenshot({ path: `${SHOTS}/7-done.png` });
  assert.ok(s.home.room.tips().includes('guide'), 'finishing retires the guide in the room file');
});
await step('a finished guide stays gone after a reload; Help brings it back; Hide hides it', async () => {
  await page.reload(); await page.waitForSelector('#thread'); await page.waitForTimeout(800);
  assert.equal((await G(page)).shown, false);
  await page.click('.tab[data-tab=help]'); await page.click('#guide-again');
  const g = await until(page, 'You and your AI can talk here now.');
  assert.equal(g.shown, true);
  await page.click('#guide-hide'); await page.waitForTimeout(200);
  assert.equal((await G(page)).shown, false);
});
await step('hidden half-way: "Hide the guide" retires it, and it stays hidden after a reload', async () => {
  const t = await open(mkdtempSync(join(tmpdir(), 'haus-guide-')));
  const p = await browser.newPage({ viewport: { width: 1100, height: 860 } }); watch(p);
  await p.goto(t.url); await p.waitForSelector('#welcome'); await until(p, 'Choose how you will use Haus');
  await p.click('#guide-hide'); await p.waitForTimeout(200);
  assert.equal((await G(p)).shown, false); assert.equal((await G(p)).ring.length, 0);
  assert.ok(t.home.room.tips().includes('guide'));
  await p.reload(); await p.waitForSelector('#welcome'); await p.waitForTimeout(800);
  assert.equal((await G(p)).shown, false);
  await p.close(); await t.home.close();
});
await step('reduced motion: ring and arrow stand still; narrow phone width keeps the arrow on screen', async () => {
  const t = await open(mkdtempSync(join(tmpdir(), 'haus-guide-')));
  const ctx = await browser.newContext({ viewport: { width: 380, height: 760 }, reducedMotion: 'reduce' });
  const p = await ctx.newPage(); watch(p);
  await p.goto(t.url); await p.waitForSelector('#welcome'); await until(p, 'Choose how you will use Haus');
  const anim = await p.evaluate(() => [getComputedStyle(document.querySelector('.guide-target')).animationName, getComputedStyle(document.querySelector('#guide-pointer')).animationName]);
  assert.deepEqual(anim, ['none', 'none']);
  await p.click('#mode-pick-institution'); await until(p, 'Choose how Home is protected');
  await p.check('#home-choice-check'); await p.click('#home-choice-none'); await until(p, 'Read about your AI');
  const box = await p.evaluate(() => { const r = document.querySelector('#guide-pointer').getBoundingClientRect(); return [r.left, r.right, innerWidth]; });
  assert.ok(box[0] >= 0 && box[1] <= box[2], `pointer on screen: ${box}`);
  await p.screenshot({ path: `${SHOTS}/8-narrow.png` });
  for (const [w, h] of [[1280, 600], [1024, 600], [1366, 768]]) {     // short laptop screens: the guide's buttons are on the first screen
    const q = await browser.newPage({ viewport: { width: w, height: h } }); watch(q);
    const u = await open(mkdtempSync(join(tmpdir(), 'haus-guide-')));
    await q.goto(u.url); await q.waitForSelector('#welcome'); await until(q, 'Choose how you will use Haus'); await q.waitForTimeout(300);
    const bottom = await q.evaluate(() => document.querySelector('#guide-hide').getBoundingClientRect().bottom);
    assert.ok(bottom <= h, `${w}x${h}: "Hide the guide" bottom ${bottom} is on screen`);
    await q.close(); await u.home.close();
  }
  await ctx.close(); await t.home.close();
});
await step('Windows (the recovery key offered): 8 steps, step 2 points at "Create recovery key"', async () => {
  // Linux has no DPAPI: the room's protection line is set to what a Windows start without a recovery key reports.
  const t = await open(mkdtempSync(join(tmpdir(), 'haus-guide-')));
  let made = false, legacy = false;
  const p = await browser.newPage({ viewport: { width: 1100, height: 860 } }); watch(p);
  await p.route('**/api/room', async (route) => {
    const r = await at(route.request().url(), { headers: await route.request().allHeaders() }), j = r.json();
    j.protection = { ...(j.protection ?? {}), mode: 'dpapi', hasRecoveryKey: made, recoveryDismissed: false, ...(legacy ? { recoveryConfirmed: false } : {}) };
    await route.fulfill({ status: r.status, json: j });
  });
  await p.goto(t.url); await p.waitForSelector('#welcome');
  let g = await until(p, 'Choose how you will use Haus'); assert.equal(g.count, 'Setup, step 1 of 8:');
  assert.match(await p.textContent('#guide-expect'), /Setup is 8 steps\./);
  await p.click('#guide-expect summary'); await p.click('#guide-expect summary');   // closed and opened again by the person: it stays as they left it
  await p.click('#mode-pick-institution');
  g = await until(p, 'Save a recovery key');
  assert.equal(await p.evaluate(() => document.querySelector('#guide-expect').open), true, 'a fold the person set stays as they set it');
  assert.equal(g.count, 'Setup, step 2 of 8:'); assert.deepEqual(g.ring, ['recovery-offer-create']); assert.equal(g.pointer, 'Save your key');
  assert.ok(await near(p));
  await p.screenshot({ path: `${SHOTS}/9-recovery.png` });
  // The key is shown once: Back on a mouse does nothing in Home.
  assert.equal(await p.evaluate(() => { const e = new MouseEvent('mouseup', { button: 3, cancelable: true, bubbles: true }); document.body.dispatchEvent(e); return e.defaultPrevented; }), true, 'mouse Back is refused');
  await p.click('#recovery-offer-create'); await p.waitForSelector('#recovery-offer-key:not(:empty)');
  // v0.3.4: it counts once its last group is typed back; a wrong group says so and the key stays on screen
  assert.equal(await p.evaluate(() => document.activeElement?.id), 'recovery-offer-last', 'the box to type in has the focus');
  const key = (await p.textContent('#recovery-offer-key')).trim(), last = key.split('-').at(-1);
  await p.fill('#recovery-offer-last', last === '0000' ? '1111' : '0000'); await p.click('#recovery-offer-done');
  await p.waitForFunction(() => document.querySelector('#recovery-offer-said')?.textContent.length > 0);
  assert.match(await p.textContent('#recovery-offer-said'), /not the last 4 characters/);
  { const i = errors.findIndex(e => e.includes('/api/recovery-key/confirm')); if (i >= 0) errors.splice(i, 1); }   // the 400 it was meant to get
  assert.equal(await p.isVisible('#recovery-offer-key'), true, 'the key stays on screen');
  made = true;
  await p.fill('#recovery-offer-last', last.toLowerCase()); await p.click('#recovery-offer-done');
  await p.waitForSelector('#recovery-offer', { state: 'hidden' });
  // A key from before v0.3.4 was never typed back: Home says so and points at making a new one
  legacy = true;
  await p.goto(t.url); await p.waitForSelector('#welcome');
  await p.waitForSelector('#recovery-unsaved:not([hidden])');
  assert.match(await p.textContent('#recovery-unsaved'), /can't tell whether your recovery key was ever saved/);
  await p.click('#recovery-unsaved-go');
  assert.equal(await p.isVisible('#security'), true, 'it opens Security, where a new key is made');
  await p.close(); await t.home.close();
});
await step('the owner\'s dedication is under Help and data, word for word', async () => {
  const t = await open(mkdtempSync(join(tmpdir(), 'haus-guide-')));
  const p = await browser.newPage(); watch(p);
  await p.goto(t.url); await p.waitForSelector('#welcome'); await p.click('.tab[data-tab=help]');
  assert.equal(await p.textContent('#help .dedication'), "For my family, loved ones, and every person with love in their heart. To a shared prosperous, simple, and thoughtful future. Thank you to all who pursue a safer and free future together. I just want to help the world, and build something from the inspiration of life around me. In honor of the Supervillain, your favorite rapper's favorite rapper. Love to all DOOMBOTS :)");
  assert.equal(await p.isVisible('#help .dedication'), true);
  await p.close(); await t.home.close();
});
await step('a Home that has already talked with an AI never shows the guide', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-guide-'));
  const t = await open(dir);
  const { autoMintKeys } = await import('../test/_mask-helper.mjs');
  autoMintKeys(t.home);
  const k = t.home.keys.mint('claude-desktop');
  const r = await fetch(`${t.B}/ai/messages`, { method: 'POST', headers: { authorization: `Bearer ${k.key.key ?? k.key}`, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'hi' }) });
  assert.equal(r.status, 200, await r.text());
  assert.equal(typeof t.home.room.post('you', false, 'hello back'), 'object');
  const p = await browser.newPage(); watch(p);
  await p.goto(t.url); await p.waitForSelector('#thread .msg'); await p.waitForTimeout(800);
  const g = await G(p);
  assert.equal(g.shown, false, JSON.stringify(g));
  await p.close(); await t.home.close();
});

await step('calm Home: a long AI message folds behind "Show more" (display only); short ones and your own never fold', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haus-guide-'));
  const t = await open(dir);
  const { autoMintKeys } = await import('../test/_mask-helper.mjs');
  autoMintKeys(t.home);
  const k = t.home.keys.mint('claude-desktop');
  const long = Array.from({ length: 30 }, (_, i) => `Line ${i + 1} of a long answer.`).join('\n') + '\nTHE-LAST-LINE';
  for (const text of ['short hi', long]) {
    const r = await fetch(`${t.B}/ai/messages`, { method: 'POST', headers: { authorization: `Bearer ${k.key.key ?? k.key}`, 'content-type': 'application/json' }, body: JSON.stringify({ text }) });
    assert.equal(r.status, 200, await r.text());
  }
  t.home.room.post('you', false, long);
  const p = await browser.newPage(); watch(p);
  await p.goto(t.url); await p.waitForSelector('#thread .msg'); await p.waitForTimeout(800);
  assert.equal(await p.locator('#thread .fold').count(), 1, 'only the long AI message folds');
  const box = p.locator('#thread .fold'), btn = p.locator('#thread .fold-btn');
  assert.match(await box.textContent(), /THE-LAST-LINE/, 'the whole text stays in the page');
  assert.equal(await btn.getAttribute('aria-expanded'), 'false');
  assert.equal(await btn.getAttribute('aria-controls'), await box.getAttribute('id'));
  const shut = await box.evaluate(e => e.getBoundingClientRect().height);
  await btn.focus(); await p.keyboard.press('Enter');
  assert.equal(await btn.textContent(), 'Show less'); assert.equal(await btn.getAttribute('aria-expanded'), 'true');
  assert.ok(await box.evaluate(e => e.getBoundingClientRect().height) > shut * 1.5, 'opening shows all of it');
  await p.keyboard.press('Enter');
  assert.equal(await btn.textContent(), 'Show more');
  await p.close(); await t.home.close();
});

await browser.close(); await s.home.close();
assert.deepEqual(errors, [], 'console errors');
console.log('PASS guide-check');
process.exit(0);
