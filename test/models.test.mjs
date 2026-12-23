import { readStoredJson } from './_seal-helper.mjs';
// v0.2.10, the model cards (owner, 2026-12-13: "one-click add a free model"; frontier models stay the default and the
// preference, open local and open-weight models are for advanced users; "people will think we're trying to keep them
// down, we're not. we just want to ensure people using them understand associated risks that still fairly exist for
// frontiers"). Claims tested here:
//   - EVERY model, hosted frontier ones too, has the same six answers in the same order, each with a source and the
//     day it was read, or the plain words that Haus has not read or measured it
//   - the tone is even: no card warns against a choice, and no card claims its model can't be tricked
//   - what THIS computer can run is read with Node's own os and fs; what Haus can't read is called unknown
//   - one suggestion per computer, a hosted frontier model first; the open models are behind "Advanced"
//   - the limit on a model's freedom level is there for ANY model and set for none unless the person sets it
//   - the card must be read (one tap) before Haus shows that model's connect steps; only the person can tap
//   - Haus downloads and installs nothing, and asking for the cards opens no connection
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir, totalmem, cpus, platform, arch } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { autoMintKeys } from './_mask-helper.mjs';

const dir = mkdtempSync(join(tmpdir(), 'haus-models-'));
process.env.HAUS_HOME = dir;
const { startServer, CARD_FIRST, ASSETS } = await import('../dist/server.js');
const { OPTIONS, SOURCES, CARD_FIELDS, CARD_LABELS, MODELS_READ, FIT, pcFacts, pcLine, fit, recommend, modelsView, optionById } = await import('../dist/models.js');
const { CONTROL_WORDS } = await import('../dist/store.js');
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = 4531, B = `http://127.0.0.1:${PORT}`;
const home = autoMintKeys(await startServer({ plainAddressForTests: true, port: PORT, dir, claudeConfigs: [join(dir, 'Claude', 'claude_desktop_config.json')] }));
after(() => home.close());

function req(path, { body, headers = {}, method } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const r = request({ host: '127.0.0.1', port: PORT, path, agent: false, method: method ?? (data === undefined ? 'GET' : 'POST'), headers: { ...(data === undefined ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) }), ...headers } }, (res) => {
      let text = ''; res.setEncoding('utf8'); res.on('data', c => { text += c; });
      res.on('end', () => { let json = {}; try { json = JSON.parse(text); } catch { /* not JSON */ } resolve({ status: res.statusCode, json, text, cookie: String(res.headers['set-cookie'] ?? '').split(';')[0] }); });
    });
    r.on('error', reject); if (data !== undefined) r.write(data); r.end();
  });
}
const cookie = (await req(`/?t=${home.launchSecret}`)).cookie;
const me = (path, body) => req(path, { body, headers: { cookie, "x-haus-session": home.localToken, origin: B } });
const pc = (over = {}) => ({ os: 'win32', osName: 'Windows', release: '10.0.26100', arch: 'x64', ramGb: 16, cores: 8, cpu: 'Some CPU', diskFreeGb: 200, gpu: 'unknown', appleSilicon: false, ...over });
const frontier = OPTIONS.filter(o => o.group === 'frontier'), open = OPTIONS.filter(o => o.group === 'open-local' || o.group === 'open-hosted'), locals = OPTIONS.filter(o => o.local);

test('every model has the same card: six answers in one order, each with words, a source and the day it was read, or the plain words that it was not', () => {
  assert.deepEqual([...CARD_FIELDS], ['privacy', 'tricked', 'licence', 'hardware', 'download', 'integrity']);
  assert.deepEqual(Object.keys(CARD_LABELS), [...CARD_FIELDS]);
  assert.ok(frontier.length >= 2 && locals.length >= 3 && OPTIONS.some(o => o.group === 'open-hosted'), 'frontier, local and hosted open models are all here');
  for (const maker of ['Anthropic', 'Google', 'Meta', 'Alibaba', 'DeepSeek', 'Mistral AI']) assert.ok(OPTIONS.some(o => o.maker === maker), maker);
  assert.equal(new Set(OPTIONS.map(o => o.id)).size, OPTIONS.length);
  for (const o of OPTIONS) {
    assert.match(o.id, /^[a-z0-9-]{1,40}$/);
    assert.deepEqual(Object.keys(o.card), [...CARD_FIELDS], `${o.id}: the six answers, in the same order as every other card`);
    assert.ok(o.free.length > 10, `${o.id}: says what is free about it`);
    for (const f of CARD_FIELDS) {
      const a = o.card[f];
      assert.ok(a.text.length >= 10 && a.text.length <= 1300, `${o.id}.${f}: an answer in plain words (${a.text.length})`);
      for (const id of a.src) assert.ok(SOURCES[id], `${o.id}.${f}: source ${id} is in SOURCES`);
      // an answer with no source at all must say so in its own words; an answer that leaves a gap must name the gap
      if (!a.src.length) assert.match(a.text, /^(We have not checked|Not tested|Haus doesn't know this AI)/, `${o.id}.${f}: no source, so it says so first`);
      if (a.gap) assert.match(a.text, /[Nn]ot (measured|tested|tried)|have not (checked|read)|we (also )?found no|doesn't know|not known/i, `${o.id}.${f}: the gap is named`);
      else assert.ok(a.src.length > 0, `${o.id}.${f}: an answer with no gap has a source`);
    }
    assert.ok(o.connect.steps.length >= 1 && o.connect.note.length > 10);
    for (const id of o.connect.src) assert.ok(SOURCES[id], `${o.id}: the steps' source ${id} is in SOURCES`);
    if (o.group !== 'other') assert.ok(o.connect.src.length > 0, `${o.id}: its steps say where they come from`);
  }
  // each source: an https address, the day it was read, and how
  for (const [id, s] of Object.entries(SOURCES)) {
    assert.match(s.url, /^https:\/\/[a-z0-9.-]+\//, id); assert.match(s.read, /^\d{4}-\d\d-\d\d$/, id); assert.ok(['whole', 'summary'].includes(s.how), id); assert.ok(s.what.length > 8, id);
    assert.ok(OPTIONS.some(o => CARD_FIELDS.some(f => o.card[f].src.includes(id)) || o.connect.src.includes(id)), `${id} is used by a card or its steps`);
  }
  assert.equal(MODELS_READ, '2026-12-22');
  // every privacy and licence answer of a listed model has a source; "how easily it can be tricked" cites a real measurement on every card
  for (const o of OPTIONS.filter(x => x.group !== 'other')) { assert.ok(o.card.privacy.src.length > 0, `${o.id}: privacy has a source`); assert.ok(o.card.licence.src.length > 0, `${o.id}: licence has a source`); }
  for (const o of OPTIONS) assert.ok(o.card.tricked.src.includes('agentDojo'), `${o.id}: cites the AgentDojo table`);
});

test('even-handed: the same hard facts on frontier cards as on open ones; no card warns against a choice or promises safety', () => {
  const all = (o) => [o.free, ...CARD_FIELDS.map(f => o.card[f].text), ...o.connect.steps, o.connect.note].join(' ');
  for (const o of OPTIONS) {
    const t = all(o);
    assert.ok(o.card.tricked.text.includes('No model is immune'), `${o.id}: says no model is immune`);
    assert.ok(/Claude 3 Opus in 11\.29%.*Llama 3 70B in 20\.03%.*Gemini 1\.5 Pro in 25\.60%.*Claude 3\.5 Sonnet in 33\.86%.*GPT-4o in 47\.69%/.test(o.card.tricked.text), `${o.id}: the same measured numbers, hosted and open side by side`);
    assert.ok(!/\b(dangerous|unsafe|risky|beware|warning|not recommended|we recommend against|avoid|should not use|don't use|inferior|worse|weaker|untrusted|at your own risk|only for experts|discourage)\b/i.test(t), `${o.id}: no word that warns against choosing it: ${t.match(/\b(dangerous|unsafe|risky|beware|warning|not recommended|avoid|inferior|worse|weaker|untrusted)\b/i)?.[0]}`);
    assert.ok(!/\b(safe|secure|can't be tricked|cannot be tricked|immune to)\b/i.test(t.replace(/No model is immune|is immune to prompt injection|safer or less safe|for safety purposes|newest safeguards|Those numbers don't tell us whether a smaller model is safer or less safe/g, '')), `${o.id}: no promise of safety`);
    assert.ok(!/!/.test(t), `${o.id}: no exclamation mark`);
  }
  // the frontier cards carry their own risks in plain words: where the data goes, training, a measured failure rate
  const claude = optionById('claude'), gemini = optionById('gemini');
  assert.match(claude.card.privacy.text, /goes to Anthropic.*trains new models on your chats when a setting.*is on.*five years.*30 days/);
  assert.match(claude.card.tricked.text, /1\.4%.*8\.0%.*"No browser agent is immune to prompt injection\."/);
  assert.match(gemini.card.privacy.text, /goes to Google.*"Google employees and contractors may access, view, review and use Interactions".*"Please don't submit confidential information/);
  assert.match(gemini.card.tricked.text, /Not tested: we found no results for today's Gemini/);
  // and the open cards carry their strengths in plain words too: the words stay on the computer; the licence allows work use
  for (const o of locals) { assert.match(o.card.privacy.text, /your words and the room stay on it/); assert.match(o.card.tricked.text, /^Not measured: we found no test results for /); assert.match(o.card.tricked.text, /Those numbers don't tell us whether a smaller model is safer or less safe\./); }
  assert.match(optionById('qwen3-8b').card.licence.text, /^Apache 2\.0: use, change and share it, also for work/);
  assert.match(optionById('llama32-3b').card.licence.text, /Llama 3\.2 Community License.*"Built with Llama".*700 million/);
  assert.match(optionById('deepseek-r1-8b').card.licence.text, /^MIT for the weights/);
  // what is said of every open model is said in the same words (one sentence each, written once)
  assert.equal(new Set(locals.map(o => o.card.privacy.text)).size, 1); assert.equal(new Set(locals.map(o => o.connect.note)).size, 1);
  // Haus says of itself what it has and has not tried, for frontier and open alike
  assert.deepEqual(OPTIONS.filter(o => o.connect.tried).map(o => o.id), ['claude']);
  assert.equal(gemini.connect.note, 'Not yet tested with Antigravity.'); assert.match(locals[0].connect.note, /^Not yet tested with LM Studio or a local model\./);
  assert.equal(claude.connect.note, 'Tested live with Claude API in the room. Claude Desktop and Claude Code: not yet tested in a live run.');
});

test('the facts as read on 2026-12-22: sizes and IDs from Ollama\'s library, licences from the makers\' records', () => {
  const got = Object.fromEntries(locals.map(o => [o.id, [o.local.tag, o.local.gb, o.local.ollamaId, o.local.tools]]));
  assert.deepEqual(got, { 'qwen3-8b': ['qwen3:8b', 5.2, '500a1f067a9f', true], 'llama32-3b': ['llama3.2:3b', 2, 'a80c4f17acd5', true], 'gemma4-e4b': ['gemma4:e4b', 9.5, '009acb0d7fe1', true],
    'mistral-7b': ['mistral:7b', 4.4, '6577803aa9a0', true], 'deepseek-r1-8b': ['deepseek-r1:8b', 5.2, '6995872bfe4c', true], 'gpt-oss-20b': ['gpt-oss:20b', 14, 'f38aa0c53da5', true] });
  for (const o of locals) {
    assert.ok(o.card.download.text.includes(`\`${o.local.tag}\``) && o.card.download.text.includes(`read ${MODELS_READ}`), `${o.id}: the size names its tag and the day`);
    assert.ok(o.card.integrity.text.includes(o.local.ollamaId) && /certutil -hashfile <file> SHA256/.test(o.card.integrity.text) && /shasum -a 256/.test(o.card.integrity.text), `${o.id}: how to check the download`);
    assert.match(o.card.hardware.text, /our own rule of thumb, not the maker's figure/); assert.match(o.card.hardware.text, /able to call tools, which Haus needs/);
    assert.equal(o.connect.kind, 'other'); assert.ok(o.connect.name);
    assert.match(o.connect.steps.join(' '), /Install LM Studio from lmstudio\.ai yourself \(Haus installs nothing\).*Edit mcp\.json.*~\/\.lmstudio\/mcp\.json.*Ollama runs the model but does not connect tools itself.*Not yet tested\./);
  }
  assert.match(optionById('openrouter-free').free, /20 requests a minute and 50 a day, or 1000 a day once you have bought 10 credits/);
  assert.match(optionById('openrouter-free').connect.note, /^Planned, not built/);
});

test('this computer, read with Node\'s own os and fs: memory, processor, system, free disk; the graphics card is unknown and Haus says so', () => {
  const p = pcFacts();
  assert.equal(p.os, platform()); assert.equal(p.arch, arch()); assert.equal(p.cores, cpus().length);
  assert.equal(p.ramGb, Math.round(totalmem() / 1024 ** 3 * 10) / 10);
  assert.ok(p.diskFreeGb === null || p.diskFreeGb >= 0); assert.equal(p.gpu, 'unknown');
  assert.match(pcLine(p), /^This computer: \w+ \(\w+\), [\d.]+ GB of memory, \d+ processor threads, ([\d.]+ GB of free disk space|free disk space unknown)\. Graphics card: not checked by Haus, so we can't say how fast a model would run here\.$/);
  assert.equal(pcLine(pc({ ramGb: null, cores: null, diskFreeGb: null })), 'This computer: Windows (x64), memory unknown, processor unknown, free disk space unknown. Graphics card: not checked by Haus, so we can\'t say how fast a model would run here.');
  assert.match(pcLine(pc({ os: 'darwin', osName: 'macOS', arch: 'arm64', appleSilicon: true })), /Graphics card: Apple silicon shares its memory with the graphics chip\.$/);
  // read from the code: nothing is run and nothing is looked up to find these out
  const src = readFileSync(join(ROOT, 'src', 'models.ts'), 'utf8');
  assert.ok(!/node:child_process|\bexec(File|Sync)?\(|\bspawn\(|\bfetch\(|node:https?|node:net|node:dgram/.test(src), 'models.ts runs no program and opens no connection');
  assert.deepEqual([...src.matchAll(/^import .* from '([^']+)';$/gm)].map(m => m[1]), ['node:os', 'node:fs', './store.js', './keys.js']);
});

test('whether a model fits this computer: an estimate, said as one, from memory and free disk; unknown stays unknown', () => {
  assert.deepEqual(FIT, { loadGb: 4, comfortGb: 8 });
  const q = optionById('qwen3-8b'), big = optionById('gpt-oss-20b'), small = optionById('llama32-3b');
  const v = (o, over) => fit(o, pc(over)).verdict;
  assert.deepEqual([v(q, { ramGb: 8 }), v(q, { ramGb: 9.2 }), v(q, { ramGb: 13.1 }), v(q, { ramGb: 13.2 }), v(q, { ramGb: 64 })], ['no', 'tight', 'tight', 'yes', 'yes']);
  assert.deepEqual([v(big, { ramGb: 16 }), v(big, { ramGb: 18 }), v(big, { ramGb: 32 })], ['no', 'tight', 'yes']);
  assert.deepEqual([v(small, { ramGb: 4 }), v(small, { ramGb: 8 }), v(small, { ramGb: 16 })], ['no', 'tight', 'yes']);
  assert.equal(v(q, { ramGb: null }), 'unknown'); assert.match(fit(q, pc({ ramGb: null })).why, /^Unknown: Haus could not read this computer's memory\. Our estimate is 10 GB to load the model and 14 GB to work comfortably\./);
  assert.equal(v(q, { ramGb: 64, diskFreeGb: 3 }), 'no'); assert.match(fit(q, pc({ ramGb: 64, diskFreeGb: 3 })).why, /Not enough free disk space for the 5\.2 GB download \(3 GB free\)/);
  assert.match(fit(q, pc({ ramGb: 64, diskFreeGb: null })).why, /Free disk space is unknown\./);
  for (const o of locals) for (const ram of [4, 8, 16, 32, 64]) { const f = fit(o, pc({ ramGb: ram })); assert.match(f.why, /\(an estimate\)/, `${o.id} at ${ram} GB says it is an estimate`); if (f.verdict === 'yes') assert.match(f.why, /doesn't check the graphics card, so we can't say how fast it would be\./); }
  assert.match(fit(q, pc({ os: 'darwin', osName: 'macOS', arch: 'x64', ramGb: 32 })).why, /LM Studio does not support Intel Macs, so use Ollama instead\./);
  // hosted: it depends on the app, not on this computer's strength
  const c = optionById('claude');
  assert.deepEqual([v(c, {}), v(c, { os: 'darwin', osName: 'macOS' }), v(c, { os: 'linux', osName: 'Linux' }), v(c, { os: 'freebsd', osName: 'freebsd' }), v(c, { ramGb: 2 })], ['yes', 'yes', 'tight', 'unknown', 'yes']);
  assert.equal(v(optionById('gemini'), {}), 'unknown'); assert.match(fit(optionById('gemini'), pc()).why, /^The Antigravity app is offered for Windows 10 or newer, macOS 13 or newer, and Linux\. Haus has not checked this computer's version\. The AI itself runs on Google's servers\.$/);
});

test('one suggestion per computer, a hosted frontier model first; to run one yourself, the largest that fits with room to spare', () => {
  for (const [over, first] of [[{}, 'claude'], [{ os: 'darwin', osName: 'macOS', arch: 'arm64', appleSilicon: true }, 'claude'], [{ os: 'linux', osName: 'Linux' }, 'claude'], [{ os: 'freebsd', osName: 'freebsd' }, 'gemini'], [{ ramGb: 2 }, 'claude'], [{ ramGb: 128 }, 'claude']]) {
    const r = recommend(pc(over));
    assert.equal(r.first, first); assert.equal(optionById(r.first).group, 'frontier', 'the first suggestion is always a hosted frontier model');
    assert.match(r.why, /This is only a suggestion: you can pick any AI here\.$/);
  }
  assert.match(recommend(pc()).why, /Claude has a free plan and runs on any computer its app runs on/);
  assert.deepEqual([4, 8, 12, 16, 24, 32, 64].map(ram => recommend(pc({ ramGb: ram })).local), [null, 'llama32-3b', 'llama32-3b', 'qwen3-8b', 'gpt-oss-20b', 'gpt-oss-20b', 'gpt-oss-20b']);
  assert.match(recommend(pc({ ramGb: 16 })).localWhy, /^To run a model on this computer, try Qwen3 8B: it is the largest one listed that should run comfortably in its 16 GB of memory \(an estimate\)\.$/);
  assert.match(recommend(pc({ ramGb: 8 })).localWhy, /Llama 3\.2 3B should just about load in its 8 GB of memory \(an estimate\)/);
  assert.match(recommend(pc({ ramGb: 4 })).localWhy, /none of the listed models is likely to run on this computer \(an estimate\)\. Online models don't need your computer's memory\./);
  assert.equal(recommend(pc({ ramGb: null })).local, null); assert.match(recommend(pc({ ramGb: null })).localWhy, /Haus could not read this computer's memory, so it can't suggest a model to run on it/);
  // on the page: frontier cards and "a model Haus does not list" stand in the open, the open models inside "Advanced"
  const html = readFileSync(join(ROOT, 'ui', 'room.html'), 'utf8'), js = readFileSync(join(ROOT, 'ui', 'models.js'), 'utf8');
  assert.match(html, /<details id="models-advanced"><summary>Advanced: models you run on your own computer, or use online for free<\/summary>/);
  assert.ok(!/<details id="models-advanced" open/.test(html), 'Advanced is closed until the person opens it');
  assert.match(js, /const main = view\.options\.filter\(o => o\.group === 'frontier' \|\| o\.group === 'other'\), more = view\.options\.filter\(o => o\.group !== 'frontier' && o\.group !== 'other'\);/);
  assert.match(html, /These are open models: anyone can download them\. They can use the same Haus features as other AI apps\./);
  assert.equal(ASSETS['/models.js'], 'ui/models.js');
});

test('the page gets it all in one answer, and asking opens no connection: nothing is looked up, nothing is downloaded', async () => {
  const net = await import('node:net'), seen = [], orig = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...a) { const x = Array.isArray(a[0]) ? a[0][0] : typeof a[0] === 'object' ? a[0] : { port: a[0], host: a[1] }; seen.push(`${x.host ?? 'localhost'}:${x.port ?? x.path}`); return orig.apply(this, a); };
  let r;
  try { r = await me('/api/models'); await me('/api/models/qwen3-8b', { read: true }); await me('/api/connect/show', { kind: 'other', name: 'Qwen', model: 'qwen3-8b' }); await new Promise(x => setTimeout(x, 150)); } finally { net.Socket.prototype.connect = orig; }
  assert.deepEqual([...new Set(seen)], [`127.0.0.1:${PORT}`], 'the only connections are this test\'s own requests to Home');
  assert.equal(r.status, 200);
  const v = r.json;
  assert.deepEqual(Object.keys(v).sort(), ['acks', 'fields', 'labels', 'levels', 'options', 'pc', 'pcLine', 'read', 'recommend', 'sources']);
  assert.deepEqual(v.options.map(o => o.id), OPTIONS.map(o => o.id)); assert.deepEqual(v.levels, CONTROL_WORDS.slice(0, 4), 'the levels a model can be limited to: every one below full freedom');
  for (const o of v.options) assert.ok(['yes', 'tight', 'no', 'unknown'].includes(o.fit.verdict) && o.fit.why.length > 10, `${o.id} says whether it fits here`);
  assert.equal(v.pc.ramGb, pcFacts().ramGb); assert.equal(v.recommend.first, recommend(pcFacts()).first);
  assert.deepEqual(modelsView(pc()).recommend, recommend(pc()));
  // the program has no code that downloads or installs a model: no file is written outside the data folder by models.ts, and no installer is named
  const src = readFileSync(join(ROOT, 'src', 'models.ts'), 'utf8');
  assert.ok(!/writeFile|createWriteStream|mkdir|copyFile|rename/.test(src), 'models.ts writes no file');
  await me('/api/keys/' + home.keys.list().find(k => k.name === 'Qwen').id, { revoke: true });
});

test('a card must be read before its connect steps: one tap, the person\'s alone, kept across a restart', async () => {
  assert.equal((await me('/api/models')).json.acks['claude'], undefined);
  const before = home.keys.list().length;
  // the page's Connect actions name the card they belong to: refused until it was read, and no key is made
  for (const [path, body] of [['/api/connect/claude-desktop', { model: 'claude' }], ['/api/connect/show', { kind: 'claude-code', model: 'claude' }], ['/api/connect/show', { kind: 'gemini', model: 'gemini' }],
    ['/api/connect/show', { kind: 'other', name: 'Llama', model: 'llama32-3b' }], ['/api/connect/show', { kind: 'other', name: 'Scout', model: 'other' }], ['/api/connect/show', { kind: 'other', name: 'X', model: 'no-such-model' }], ['/api/connect/show', { kind: 'other', name: 'X', model: 7 }]]) {
    const r = await me(path, body);
    assert.equal(r.status, 409, `${path} ${JSON.stringify(body)}`); assert.equal(r.json.error, CARD_FIRST);
  }
  assert.equal(home.keys.list().length, before, 'no connection was made'); assert.match(CARD_FIRST, /"I've read this" on its card/);
  // the tap: read: true. Anything else is no tap.
  for (const bad of [{}, { read: false }, { read: 'yes' }, { limit: 1 }]) assert.equal((await me('/api/models/claude', bad)).status, 400);
  assert.equal((await me('/api/models/no-such-model', { read: true })).status, 404);
  const ack = await me('/api/models/claude', { read: true });
  assert.equal(ack.status, 200); assert.ok(Date.now() - ack.json.at < 5000); assert.equal(ack.json.limit, undefined, 'reading a card sets no limit');
  assert.ok(ack.json.acks.claude && !ack.json.acks.gemini, 'that card, and no other, is marked as read');
  // now that card's steps answer, and only that card's
  assert.equal((await me('/api/connect/show', { kind: 'claude-code', model: 'claude' })).status, 200);
  assert.equal((await me('/api/connect/claude-desktop', { model: 'claude', confirm: true, doubleConfirm: true })).status, 200);
  assert.equal((await me('/api/connect/show', { kind: 'gemini', model: 'gemini' })).status, 409);
  assert.deepEqual(home.keys.list().map(k => [k.name, k.model, k.cap]), [['Claude Code', 'claude', undefined], ['Claude', 'claude', undefined]], 'each connection remembers its card; none has a limit');
  // an AI can't tap for the person: no AI route, and the person's route does not take an AI's key
  const key = home.keys.mint('claude-desktop').key.key;
  for (const path of ['/ai/models', '/ai/models/gemini', '/ai/cards/gemini']) for (const method of ['GET', 'POST']) assert.equal((await req(path, { method, body: method === 'POST' ? { read: true } : undefined, headers: { authorization: `Bearer ${key}` } })).status, 404, `${method} ${path}`);
  assert.equal((await req('/api/models/gemini', { body: { read: true }, headers: { authorization: `Bearer ${key}`, origin: B } })).status, 401);
  assert.equal((await req('/api/models', { headers: { authorization: `Bearer ${key}` } })).status, 401);
  assert.equal(home.room.modelAcks().gemini, undefined);
  const src = readFileSync(join(ROOT, 'src', 'server.ts'), 'utf8'), aiPart = src.slice(src.indexOf('// ---- your AI (the Haus tool) ----'), src.indexOf('// ---- you, in the browser ----'));
  assert.ok(!aiPart.includes('room.ackModel(') && src.includes('room.ackModel('), 'read from the code: the AI part never marks a card as read');
  // kept in the room file; a second tap keeps the first day
  await me('/api/models/claude', { read: true });
  assert.equal(home.room.modelAcks().claude.at, ack.json.at);
  assert.equal(readStoredJson(dir, 'room.json').models.claude.at, ack.json.at);
  // the page: the parts of the Connect tab that belong to a model are hidden until its card was read
  const html = readFileSync(join(ROOT, 'ui', 'room.html'), 'utf8');
  assert.deepEqual([...html.matchAll(/<section class="way"[^>]* data-needs="([a-z-]+)" hidden>\s*<h2>([^<]+)</g)].map(m => [m[1], m[2]]),
    [['claude', 'Claude Desktop'], ['claude', 'Claude Code'], ['claude', 'Claude API (direct in the room)'], ['gemini', 'Gemini (Antigravity, or the older Gemini CLI)'], ['other', 'Another AI app']], 'every existing way to connect waits for its card, frontier ones too');
});

test('the limit on a model\'s freedom level: there for every model alike, set for none until the person sets it, and it holds for the connection', async () => {
  // for every model, frontier and open: reading the card sets no limit; a limit can be set and lifted; 4 (full freedom) is no limit to set
  for (const o of OPTIONS) {
    const read = (await me(`/api/models/${o.id}`, { read: true })).json;
    assert.equal(read.limit, undefined, `${o.id}: no limit is set for the person`);
    assert.equal((await me(`/api/models/${o.id}`, { read: true, limit: 1 })).json.limit, 1, `${o.id}: the person can limit it`);
    assert.equal((await me(`/api/models/${o.id}`, { read: true })).json.limit, 1, `${o.id}: a tap without a word about the limit keeps it`);
    assert.equal((await me(`/api/models/${o.id}`, { read: true, limit: null })).json.limit, undefined, `${o.id}: and lift it`);
    for (const bad of [4, -1, 'low', 1.5]) assert.equal((await me(`/api/models/${o.id}`, { read: true, limit: bad })).status, 400, `${o.id}: limit ${bad}`);
  }
  const js = readFileSync(join(ROOT, 'ui', 'models.js'), 'utf8');
  assert.match(js, /on\.checked = ack\?\.limit !== undefined;/, 'the switch is off unless the person turned it on');
  assert.ok(!/o\.group[^;\n]*limit|limit[^;\n]*o\.group|o\.runs[^;\n]*limit/.test(js), 'the page draws the limit the same way whatever kind of model it is');
  // a limit chosen on the card goes to the connection made from that card, and the service holds that AI to it
  await me('/api/control', { level: 4, confirm: true, doubleConfirm: true });
  await me('/api/models/llama32-3b', { read: true, limit: 0 });
  const shown = (await me('/api/connect/show', { kind: 'other', name: 'Llama', model: 'llama32-3b' })).json;
  assert.deepEqual([shown.ai.name, shown.ai.cap], ['Llama', 0]);
  const llama = shown.desktop.mcpServers.haus.env.HAUS_AI_KEY, as = (key, path, body) => req(path, { body, headers: { authorization: `Bearer ${key}` } });
  assert.equal((await as(llama, '/ai/room')).json.control, 0);
  assert.equal((await as(llama, '/ai/plans', { title: 'Tidy the board', steps: ['group the tasks'] })).json.state, 'waiting', 'limited to "ask me first": its plan waits');
  // Under A1, plans always wait for the person's tap even at level 4; the model cap still governs the AI's effective control level.
  const claude = home.keys.mint('claude-desktop').key.key;
  assert.equal((await as(claude, '/ai/room')).json.control, 4);
  assert.equal((await as(claude, '/ai/plans', { title: 'Tidy the notes', steps: ['group the notes'] })).json.state, 'waiting');
  await me('/api/models/claude', { read: true, limit: 0 });
  assert.equal(home.keys.list().find(k => k.name === 'Claude').cap, 0, 'a limit set on the card reaches the connection already made from it');
  assert.equal((await as(claude, '/ai/room')).json.control, 0);
  assert.equal((await as(claude, '/ai/plans', { title: 'Tidy the board', steps: ['group the open tasks'] })).json.state, 'waiting');
  // lifting it on the card lifts it on the connection
  await me('/api/models/claude', { read: true, limit: null });
  assert.equal(home.keys.list().find(k => k.name === 'Claude').cap, undefined);
  assert.equal((await as(claude, '/ai/room')).json.control, 4);
  assert.equal((await as(claude, '/ai/plans', { title: 'Tidy the board again', steps: ['group the tasks again'] })).json.state, 'waiting');
  await me('/api/control', { level: 0 });
});
