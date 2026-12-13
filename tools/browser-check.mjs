// Opens Home in a real (headless) browser and walks the first-run path: welcome, writing, an AI message, a plan
// signed (two presses; one press or a double-click signs nothing), the AI pause, the board and the AIs' notes, the
// Connect tab (one key per connection, shown only on a press; the connected AIs and Revoke) and the Help tab, the look carried over from the setup page, Quit Haus, and a restart.
// v0.2.10: who is here (your name, an AI's status that clears itself), the reason with a decline, the progress bar on a
// signed plan, a question answered with a tap, a reply with its quoted line, a message for one AI, and mentions,
// file chips and code blocks, all placed as text.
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
// The AI here is a connection the person made earlier (Claude Desktop): it carries that connection's own key.
const token = home.keys.mint('claude-desktop').key.key;
const ai = (path, body) => fetch(B + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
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
  await step('declining a second plan takes one press; the reason you type goes to the AI with it', async () => {
    const id = (await (await ai('/ai/plans', { title: 'Second', steps: ['One'] })).json()).id;
    await page.waitForSelector('.msg.plan button.ghost');
    await page.fill('.msg.plan input.why', 'Not today <b>please</b>');
    await page.click('.msg.plan button.ghost');
    await page.waitForSelector('.msg.plan .state.declined');
    const p = await (await ai(`/ai/plans/${id}`)).json();
    assert.deepEqual([p.state, p.reason], ['declined', 'Not today <b>please</b>']);
    assert.match(await page.textContent('.msg.plan .state.declined'), /^You declined this plan, .*\. Why: Not today <b>please<\/b>$/);
    // what the AIs were told stands in the room as a small line, in your words
    await page.waitForFunction(() => document.querySelectorAll('.sys').length === 2);
    assert.deepEqual((await page.locator('.sys span').allTextContents()).map(t => t.replace(/[a-f0-9]{12}/, 'ID')), ['You signed plan ID by Claude. Its steps can be marked now (haus_plan_step).', 'You declined plan ID by Claude. Why: Not today <b>please</b>']);
    assert.equal(await page.locator('.sys b, .msg.plan .state b').count(), 0);
    const told = (await (await ai('/ai/wait?timeout=1000&since=0&from=mentions')).json()).messages.filter(m => m.sys);
    assert.deepEqual(told.map(m => m.text.slice(0, 19)), ['The person signed p', 'The person declined']);
  });
  await step('a signed plan shows how far its AI got: a bar, and each step\'s state; nothing can be marked before you sign', async () => {
    const waiting = (await (await ai('/ai/plans', { title: 'Third', steps: ['a'] })).json()).id;
    assert.equal((await ai(`/ai/plans/${waiting}/steps`, { step: 1, state: 'done' })).status, 409, 'not signed: no step moves');
    assert.equal(await page.locator('.msg.plan progress').count(), 1, 'only the signed plan has a bar');
    assert.deepEqual([await page.getAttribute('.msg.plan progress', 'value'), await page.getAttribute('.msg.plan progress', 'max')], ['0', '2']);
    assert.equal((await ai(`/ai/plans/${planId}/steps`, { step: 1, state: 'done' })).status, 200);
    await page.waitForFunction(() => document.querySelector('.msg.plan progress')?.value === 1);
    await ai(`/ai/plans/${planId}/steps`, { step: 2, state: 'blocked', note: 'needs <i>you</i>' });
    await page.waitForSelector('.msg.plan li.step.blocked');
    assert.deepEqual(await page.locator('.msg.plan li.step').allTextContents(), ['Read themdone', 'Sort themblocked needs <i>you</i>']);
    assert.equal(await page.textContent('.msg.plan .progress .hint'), '1 of 2 steps done, 1 blocked');
    assert.equal(await page.locator('.msg.plan i').count(), 0);
    await page.screenshot({ path: `${SHOTS}/2c-progress.png`, fullPage: true });
    await page.locator('.msg.plan button.ghost', { hasText: 'Decline' }).click();      // the third plan: declined with no reason
    await page.waitForFunction(() => document.querySelectorAll('.msg.plan .state.declined').length === 2);
    assert.equal(await page.title(), 'Haus: Home');
  });
  await step('who is here: you name yourself; an AI\'s status shows on its chip, as text, and clears itself', async () => {
    assert.equal(await page.textContent('#me-chip'), 'You (set the name your AIs see)');
    assert.deepEqual(await page.locator('#here .chip.ai .nm').allTextContents(), ['Claude']);
    assert.equal(await page.locator('#here .chip.ai.on').count(), 1, 'Claude was just here');
    await page.click('#me-chip'); await page.fill('#me-name', 'Avery'); await page.press('#me-name', 'Enter');
    await page.waitForFunction(() => document.querySelector('#me-chip').textContent === 'You: Avery');
    assert.equal(await page.isHidden('#me-form'), true);
    assert.equal((await (await ai('/ai/room')).json()).here.person.name, 'Avery', 'your AIs are given the name');
    assert.equal((await ai('/ai/status', { text: '<b>running</b> the tests', minutes: 0.04 })).status, 200);
    await page.waitForSelector('#here .chip.ai .st');
    assert.equal(await page.textContent('#here .chip.ai .st'), '<b>running</b> the tests'); assert.equal(await page.locator('#here b').count(), 0);
    assert.match(await page.textContent('#here .chip.ai'), /^Claude here<b>running<\/b> the tests until \d/);
    await page.screenshot({ path: `${SHOTS}/2d-here.png` });
    await page.waitForFunction(() => !document.querySelector('#here .chip.ai .st'), null, { timeout: 6000 });
    assert.equal((await (await ai('/ai/room')).json()).here.ais[0].status, undefined, 'gone for the AIs too');
  });
  await step('a question from an AI: its options are buttons; one tap answers, once; the AI is told', async () => {
    const q = await (await ai('/ai/asks', { question: '<i>Which</i> colour for the header?', options: ['Blue', '<b>Green</b>', 'Keep it'], recommended: 2 })).json();
    await page.waitForSelector('.msg.ask button.opt');
    assert.equal(await page.title(), '(1) Haus');
    assert.equal(await page.textContent('.msg.ask .title'), '<i>Which</i> colour for the header?');
    assert.deepEqual(await page.locator('.msg.ask button').allTextContents(), ['Blue', '<b>Green</b>Claude would pick this', 'Keep it', 'Set aside']);
    assert.deepEqual(await page.locator('.msg.ask button.solid').allTextContents(), ['<b>Green</b>Claude would pick this'], 'the AI\'s own pick is the marked one');
    assert.equal(await page.locator('.msg.ask i, .msg.ask button b').count(), 0);
    await page.screenshot({ path: `${SHOTS}/2e-ask.png`, fullPage: true });
    for (const [path, body] of [[`/ai/asks/${q.id}`, { option: 2 }], [`/ai/asks/${q.id}/answer`, { option: 2 }], ['/ai/asks', { answer: q.id, option: 2 }]]) await ai(path, body);
    assert.equal(await page.locator('.msg.ask button.opt').count(), 3, 'no AI route answered it');
    await page.click('.msg.ask button.opt[data-option="1"]');
    await page.waitForSelector('.msg.ask .state.answered');
    assert.equal(await page.textContent('.msg.ask .state.answered'), 'You chose: Blue');
    assert.equal(await page.locator('.msg.ask button').count(), 0); assert.equal(await page.title(), 'Haus: Home');
    const line = (await (await ai('/ai/wait?timeout=1000&from=mentions')).json()).messages.at(-1);
    assert.deepEqual([line.sys, line.text, line.about.text], ['ask', `The person answered question ${q.id} from Claude: option 1.`, '<i>Which</i> colour for the header?\nAnswer: Blue']);
    assert.equal(await page.locator('.sys span').last().textContent(), `You answered question ${q.id} from Claude: option 1.`);
  });
  await step('a reply shows the line it answers; a message for one AI is marked and no other AI is given it', async () => {
    await page.locator('.msg:not(.mine):not(.plan):not(.ask) button.reply').first().click();
    assert.match(await page.textContent('#replying-to'), /^Replying to Claude: <img src=x onerror=alert\(1\)> <b>hi<\/b>$/);
    await page.fill('#say', 'I saw it'); await page.press('#say', 'Enter');
    await page.waitForSelector('.msg.mine .quote');
    assert.equal(await page.textContent('.msg.mine .quote'), 'Claude: <img src=x onerror=alert(1)> <b>hi</b>');
    assert.equal(await page.isHidden('#replying'), true); assert.equal(await page.locator('.quote img, .quote b').count(), 0);
    const mine = home.room.messages().at(-1);
    assert.deepEqual([mine.text, mine.re], ['I saw it', 2]);
    await ai('/ai/messages', { text: 'Good.', reply_to: mine.id });
    await page.waitForFunction(() => document.querySelectorAll('.quote').length === 2);
    assert.equal(await page.locator('.quote').last().textContent(), 'You: I saw it');
    // one AI alone
    assert.deepEqual(await page.locator('#to option').allTextContents(), ['To everyone', 'Only Claude']);
    await page.selectOption('#to', 'Claude');
    assert.match(await page.getAttribute('#say', 'placeholder'), /^Message Claude only\./);
    await page.fill('#say', 'between us: the budget is 40'); await page.press('#say', 'Enter');
    await page.waitForSelector('.msg.direct');
    assert.equal(await page.textContent('.msg.direct .tag.only'), 'only Claude sees this');
    const dm = home.room.messages().at(-1);
    assert.deepEqual([dm.text, dm.to], ['between us: the budget is 40', 'Claude']);
    assert.ok((await (await ai('/ai/room?since=0')).json()).messages.some(m => m.id === dm.id && m.direct));
    const oldKey = readFileSync(join(dir, 'ai-token'), 'utf8').trim();
    const other = await (await fetch(B + '/ai/room?since=0', { headers: { authorization: `Bearer ${oldKey}`, 'x-haus-ai': 'Claude' } })).json();
    assert.ok(other.messages.length > 5 && !JSON.stringify(other).includes('budget'), 'another connection is not given it, whatever it calls itself');
    await page.selectOption('#to', '');
    await page.screenshot({ path: `${SHOTS}/2f-reply-direct.png`, fullPage: true });
  });
  await step('mentions are highlighted, file refs are chips, code is a fixed-width block: all of it text', async () => {
    await ai('/ai/messages', { text: '@Avery look at this, <u>please</u>:\n```js\nconst a = "<b>x</b>";\n```\nthen run `npm test`', refs: [{ path: 'src/<a>.ts', lines: '3-9' }, { path: 'README.md' }] });
    await page.waitForSelector('.msg pre.code');
    const art = page.locator('.msg:has(pre.code)');
    assert.deepEqual(await art.locator('mark.mention').allTextContents(), ['@Avery']);
    assert.equal(await art.locator('pre.code').textContent(), 'const a = "<b>x</b>";');
    assert.deepEqual(await art.locator('p code').allTextContents(), ['npm test']);
    assert.deepEqual(await art.locator('.ref').allTextContents(), ['src/<a>.ts:3-9', 'README.md']);
    assert.equal(await art.locator('u, p b, pre b, a, img, script').count(), 0);
    await page.fill('#say', 'thanks claude, well done'); await page.press('#say', 'Enter');
    await page.waitForFunction(() => document.querySelectorAll('.msg.mine mark.mention').length === 1);
    assert.equal(await page.locator('.msg.mine mark.mention').textContent(), 'claude');
    // a message with no quote and no refs holds its name, its words, its time and Reply: nothing else (a build of this page once wrote "null" there)
    assert.match(await page.locator('.msg.mine').first().textContent(), /^Youline one\nline two\d\d:\d\d( [AP]M)?Reply$/);
    assert.ok(!/null|undefined/.test(await page.textContent('#thread')), 'no missing part is written out');
    await page.screenshot({ path: `${SHOTS}/2g-rich.png`, fullPage: true });
    await ai('/ai/room');                                     // Claude has read it all, as before these steps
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
  await step('your task: an AI can only say it looks done; "Not yet" clears that, "Confirm done" closes it', async () => {
    assert.equal((await ai('/ai/tasks/3', { status: 'done' })).status, 403, 'the AI can\'t close "Buy paper"');
    assert.equal((await ai('/ai/tasks/3', { suggestDone: true, notes: '<i>bought</i>' })).status, 200);
    await page.waitForSelector('.col.open .task[data-id="3"] .suggest');
    assert.equal(await page.textContent('.col.open .task[data-id="3"] .suggest'), 'Claude (AI) thinks this is done. Only you close it.');
    assert.equal(await page.textContent('.col.open .task[data-id="3"] .tnotes'), 'Claude (AI): <i>bought</i>'); assert.equal(await page.locator('#board .task i').count(), 0);
    assert.deepEqual(await page.locator('.col.open .task[data-id="3"] button').allTextContents(), ['Confirm done', 'Not yet']);
    await page.screenshot({ path: `${SHOTS}/3a-suggest-done.png`, fullPage: true });
    await page.click('.col.open .task[data-id="3"] button.ghost');      // Not yet
    await page.waitForFunction(() => !document.querySelector('.task[data-id="3"] .suggest'));
    assert.deepEqual(await page.locator('.col.open .task[data-id="3"] button').allTextContents(), ['Done']);
    await ai('/ai/tasks/3', { suggestDone: true });
    await page.waitForSelector('.col.open .task[data-id="3"] .suggest');
    await page.click('.col.open .task[data-id="3"] button.solid');      // Confirm done
    await page.waitForSelector('.col.done .task[data-id="3"]');
    const t = (await (await ai('/ai/tasks?done=1')).json()).tasks.find(x => x.id === 3);
    assert.deepEqual([t.status, t.updatedBy, t.suggest], ['done', 'you', undefined]);
    await page.click('.col.done .task[data-id="3"] button');            // Reopen, so the counts below stay as they were
    await page.waitForSelector('.col.open .task[data-id="3"]');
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
  await step('Connect tab: no key is on the page until you press; each way shows its own connection\'s key; the Claude Desktop button writes the settings', async () => {
    await page.click('.tab[data-tab=connect]');
    const secret = token.split('.')[1];
    assert.ok(!(await page.content()).includes(secret), 'the page holds no key before a press');
    for (const id of ['desktop-json', 'code-cmd', 'gemini-json', 'other-json']) { assert.equal(await page.isHidden(`#${id}`), true, id); assert.equal(await page.textContent(`#${id}`), ''); }
    assert.deepEqual(await page.locator('#ais .conn .ai').allTextContents(), ['Claude']);
    assert.match(await page.textContent('#ais .conn'), /^ClaudeAI Claude Desktop, connected .*; last here .* Revoke$/);
    await page.click('#add-desktop');
    await page.waitForFunction(() => /quit Claude Desktop/.test(document.querySelector('#desktop-said').textContent));
    const written = JSON.parse(readFileSync(join(dir, 'Claude', 'claude_desktop_config.json'), 'utf8')).mcpServers.haus;
    assert.equal(written.env.HAUS_AI_KEY, token, 'the button wrote the key of the Claude Desktop connection'); assert.deepEqual(written.args.slice(-1), ['--mcp']);
    await page.click('#connect details summary');
    await page.click('button.show[data-kind="claude-desktop"]');
    await page.waitForSelector('#desktop-json:not([hidden])');
    assert.deepEqual(JSON.parse(await page.textContent('#desktop-json')).mcpServers.haus, written, 'by hand: the same settings');
    assert.equal(await page.isVisible('[data-copy="desktop-json"]'), true);
    await page.click('button.show[data-kind="claude-code"]');
    await page.waitForSelector('#code-cmd:not([hidden])');
    const cmd = await page.textContent('#code-cmd');
    assert.match(cmd, /^claude mcp add --env HAUS_AI_KEY=[a-f0-9]{16}\.[a-f0-9]{64} .*--transport stdio haus -- .*--mcp$/); assert.ok(!cmd.includes(secret), 'Claude Code has its own key');
    await page.click('button.show[data-kind="gemini"]');
    await page.waitForSelector('#gemini-json:not([hidden])');
    const gem = JSON.parse(await page.textContent('#gemini-json')).mcpServers.haus.env.HAUS_AI_KEY;
    assert.match(gem, /^[a-f0-9]{16}\.[a-f0-9]{64}$/); assert.notEqual(gem, token); assert.ok(!cmd.includes(gem));
    await page.waitForFunction(() => document.querySelectorAll('#ais .conn').length === 3);
    assert.deepEqual(await page.locator('#ais .conn .ai').allTextContents(), ['Claude', 'Claude Code', 'Gemini']);
    // another AI app, named by you: its name is text; a name that reads like a connected one gets that one's settings
    const evil = '<img src=x onerror=alert(1)>';
    await page.fill('#other-name', evil); await page.press('#other-name', 'Enter');
    await page.waitForSelector('#other-json:not([hidden])');
    await page.waitForFunction(() => document.querySelectorAll('#ais .conn').length === 4);
    assert.equal(await page.locator('#ais .conn .ai').nth(3).textContent(), evil); assert.equal(await page.locator('#ais img').count(), 0);
    await page.fill('#other-name', 'GEMINI'); await page.press('#other-name', 'Enter');
    await page.waitForFunction(() => /already has a name that reads like that \(Gemini\)/.test(document.querySelector('#other-said').textContent));
    assert.equal(JSON.parse(await page.textContent('#other-json')).mcpServers.haus.env.HAUS_AI_KEY, gem);
    const quiet = errors.length;
    await page.fill('#other-name', 'you'); await page.press('#other-name', 'Enter');
    await page.waitForFunction(() => /reads as you, as Haus/.test(document.querySelector('#other-said').textContent));
    assert.deepEqual(errors.splice(quiet).map(e => /status of 400/.test(e)), [true], 'the one refusal (400) the browser notes for that name, and nothing else');
    assert.equal(await page.isHidden('#other-json'), true, 'a refused name leaves no other AI\'s settings on show');
    assert.equal(await page.locator('#ais .conn').count(), 4);
    await page.screenshot({ path: `${SHOTS}/4-connect.png`, fullPage: true });
  });
  await step('Connected AIs: Revoke takes two presses, and that AI is refused at once; the old shared key can be turned off', async () => {
    const gem = JSON.parse(await page.textContent('#gemini-json')).mcpServers.haus.env.HAUS_AI_KEY;
    const asGemini = () => fetch(B + '/ai/ping', { headers: { authorization: `Bearer ${gem}` } });
    assert.equal((await asGemini()).status, 200);
    const revoke = page.locator('#ais .conn').nth(2).locator('button');
    await revoke.dblclick();                                  // a slip of the hand
    assert.equal(await revoke.textContent(), 'Confirm revoke');
    await page.waitForTimeout(300);
    assert.equal((await asGemini()).status, 200, 'a double-click revokes nothing');
    await page.waitForTimeout(400);
    await revoke.click();
    await page.waitForFunction(() => document.querySelectorAll('#ais .conn').length === 3);
    assert.equal((await asGemini()).status, 401, 'Gemini\'s key is dead');
    assert.ok(!(await page.content()).includes(gem.split('.')[1]), 'and its settings are off the page');
    assert.equal((await ai('/ai/ping')).status, 200, 'Claude\'s is not');
    assert.ok(!(await page.locator('#ais .conn .ai').allTextContents()).includes('Gemini'));
    const oldKey = readFileSync(join(dir, 'ai-token'), 'utf8').trim(), asOld = () => fetch(B + '/ai/ping', { headers: { authorization: `Bearer ${oldKey}`, 'x-haus-ai': 'Claude' } });
    assert.deepEqual([(await asOld()).status, (await (await asOld()).json()).you], [200, 'Claude (unverified)']);
    await page.waitForFunction(() => /Last used by Claude \(unverified\)/.test(document.querySelector('#old-key').textContent) || true);
    assert.match(await page.textContent('#old-key'), /share one old key/);
    await page.click('#old-key button');
    await page.waitForFunction(() => /The old shared key is off/.test(document.querySelector('#old-key').textContent));
    assert.equal((await asOld()).status, 401);
    await page.screenshot({ path: `${SHOTS}/4b-connected-ais.png`, fullPage: true });
    await page.click('#old-key button');
    await page.waitForFunction(() => /share one old key/.test(document.querySelector('#old-key').textContent));
    assert.equal((await asOld()).status, 200);
    await ai('/ai/ping');                                     // Claude is the last one seen again, as before this step
  });
  await step('Help tab: diagnostics hold no message text', async () => {
    await page.click('.tab[data-tab=help]');
    await page.click('#diag-show');
    await page.waitForSelector('#diag:not([hidden])');
    const d = await page.textContent('#diag');
    const c = home.room.counts();
    assert.ok(c.messages > 20 && c.plans === 3);
    assert.match(d, /Haus v\d+\.\d+\.\d+/); assert.ok(d.includes(`room: ${c.messages} messages, 3 plans (0 waiting)`), d); assert.match(d, /board: 3 tasks, 1 AI notes/);
    assert.ok(!/line one|Tidy the notes|onerror|Buy paper|Stopped at the title|budget|Not today|colour|running/.test(d));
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
      const shown = again.room.messages().filter(m => !m.sys).length;
      assert.ok(shown >= 10); assert.equal(await page.locator('.msg').count(), shown);
      assert.equal(await page.locator('.sys').count(), again.room.messages().filter(m => m.sys).length, 'and the lines Haus wrote');
      assert.equal(await page.textContent('#me-chip'), 'You: Avery', 'your name is kept');
      assert.equal(await page.isHidden('#offline'), true);
      await page.fill('#say', 'after the restart'); await page.press('#say', 'Enter');
      await page.waitForFunction((n) => document.querySelectorAll('.msg').length === n, shown + 1);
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
