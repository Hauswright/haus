// Home: the room where you and your own AIs talk. Everything anyone wrote is placed with textContent, never as HTML.
import { cssVars } from '/theme.js';

const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'text') e.textContent = v; else if (k === 'on') for (const [ev, f] of Object.entries(v)) e.addEventListener(ev, f);
    else if (v !== undefined && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids) if (c) e.append(c);
  return e;
};

const RETRY_MIN_MS = 1500, RETRY_MAX_MS = 20000, NEAR_BOTTOM_PX = 160, COPIED_MS = 1600;
const thread = $('#thread');
const plans = new Map();      // plan id -> plan
const cards = new Map();      // plan id -> its card in the thread
const shown = new Set();      // message ids already in the thread
let currentLook = null, setupNow = null;
let paused = false, lastAi = null, lookKeys = [], retry = RETRY_MIN_MS, stream = null, timer = 0, first = true;

async function api(path, body) {
  const r = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `Haus answered ${r.status}`), { status: r.status, data: j });
  return j;
}

// ---- times ----
const clock = (at) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
function when(at) {
  const d = new Date(at), now = new Date();
  return d.toDateString() === now.toDateString() ? clock(at) : `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${clock(at)}`;
}

// ---- the thread ----
function welcome() {
  if (shown.size || $('#welcome')) return;
  thread.append(el('div', { class: 'empty', id: 'welcome' },
    el('h1', { text: 'Welcome to your Home.' }),
    el('p', { text: 'This room is where you and your own AIs talk and work. It lives on this computer only.' }),
    el('ol', {},
      el('li', {}, el('span', { text: 'First, bring your AI in: ' }), el('button', { type: 'button', class: 'solid', text: 'Connect your AI', on: { click: () => show('connect') } })),
      el('li', {}, el('span', { text: 'Then, in your AI\'s own app, say: ' }), el('q', { text: 'Set up my Haus Home for me.' }),
        el('span', { text: ' It suggests a look and how freely it may act, from what it knows about you. You see it here first. Or ' }),
        el('a', { href: '/setup', text: 'pick it yourself' }), el('span', { text: '.' })),
      el('li', { text: 'Write here whenever you like. Your AI reads the room when it checks Haus, and asks you to sign a plan before it changes anything.' })),
  ));
}

function fillPlan(card, m) {
  const p = plans.get(m.plan);
  card.replaceChildren(el('b', {}, el('span', { text: m.who }), el('span', { class: 'tag', text: 'AI' })));
  if (!p) { card.append(el('p', { text: m.text })); }
  else {
    card.append(el('p', { class: 'title', text: p.title }), el('ol', {}, ...p.steps.map(s => el('li', { text: s }))));
    const row = el('div', { class: 'row' });
    if (p.state === 'waiting') {
      const note = el('span', { class: 'state', role: 'status' });
      const decide = (sign) => async () => {
        for (const b of row.querySelectorAll('button')) b.disabled = true;
        try { setPlan(await api(`/api/plans/${p.id}`, { sign })); }
        catch (e) { note.textContent = e.message; for (const b of row.querySelectorAll('button')) b.disabled = false; if (e.status === 409) load(); }
      };
      row.append(el('button', { type: 'button', class: 'solid', text: 'Sign plan', on: { click: decide(true) } }),
        el('button', { type: 'button', class: 'ghost', text: 'Decline', on: { click: decide(false) } }), note);
    } else {
      row.append(el('span', { class: `state ${p.state}`, text: `${p.state === 'signed' ? 'You signed this plan' : 'You declined this plan'}${p.decidedAt ? `, ${when(p.decidedAt)}` : ''}.` }));
    }
    card.append(row);
  }
  card.append(el('time', { datetime: new Date(m.at).toISOString(), text: when(m.at) }));
}

function addMessage(m, mine = false) {
  if (!m || shown.has(m.id)) return;
  shown.add(m.id);
  $('#welcome')?.remove();
  const near = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - NEAR_BOTTOM_PX;
  const art = el('article', { class: `msg${m.ai ? '' : ' mine'}${m.plan ? ' plan' : ''}` });
  if (m.plan) { art._m = m; cards.set(m.plan, art); fillPlan(art, m); }
  else art.append(el('b', {}, el('span', { text: m.ai ? m.who : 'You' }), m.ai ? el('span', { class: 'tag', text: 'AI' }) : null), el('p', { text: m.text }), el('time', { datetime: new Date(m.at).toISOString(), text: when(m.at) }));
  thread.append(art);
  if (near || mine) window.scrollTo(0, document.documentElement.scrollHeight);
}

function setPlan(p) {
  if (!p || !p.id) return;
  plans.set(p.id, p);
  const card = cards.get(p.id);
  if (card) fillPlan(card, card._m);
  title();
}
function title() {
  let n = 0;
  for (const p of plans.values()) if (p.state === 'waiting') n++;
  document.title = n ? `(${n}) Haus` : 'Haus: Home';
}

// ---- who is here, and the AI pause ----
function setPresence(ai) {
  if (ai !== undefined) lastAi = ai;
  const p = $('#presence');
  p.classList.toggle('on', !!lastAi && !paused);
  p.textContent = lastAi ? `${lastAi.who} last checked in at ${clock(lastAi.at)}.` : 'No AI has checked in since Haus started.';
}
function setPaused(on) {
  paused = !!on;
  $('#paused').hidden = !paused;
  const b = $('#pause');
  b.textContent = paused ? 'Resume AI access' : 'Pause AI access';
  b.setAttribute('aria-pressed', String(paused));
  setPresence();
}
$('#pause').addEventListener('click', async () => {
  const b = $('#pause'); b.disabled = true;
  try { setPaused((await api('/api/pause', { paused: !paused })).paused); } catch (e) { $('#say-note').textContent = e.message; }
  b.disabled = false;
});

// ---- the look chosen on the setup page ----
function setLook(look) {
  const root = document.documentElement.style;
  for (const k of lookKeys) root.removeProperty(k);
  lookKeys = [];
  if (!look) return;
  try { for (const [k, v] of Object.entries(cssVars(look))) { root.setProperty(k, v); lookKeys.push(k); } } catch { /* a look this build can't draw: keep the plain one */ }
}

// ---- loading, and staying in step ----
function fill(j) {
  $('#ver').textContent = j.version ?? '';
  for (const p of j.plans ?? []) plans.set(p.id, p);
  thread.setAttribute('aria-busy', 'true');
  for (const m of j.messages ?? []) addMessage(m);
  for (const [id, card] of cards) if (plans.has(id)) fillPlan(card, card._m);
  thread.removeAttribute('aria-busy');
  welcome(); title(); setPaused(j.paused); setPresence(j.ai); currentLook = j.look; setLook(j.look); setSetup(j.setup);
  if (j.connect) {
    const cfg = JSON.stringify(j.connect.desktop, null, 2);
    $('#desktop-json').textContent = cfg; $('#gemini-json').textContent = cfg; $('#code-cmd').textContent = j.connect.code;
  }
  $('#data-dir').textContent = j.dataDir ?? '';
  if (first) { first = false; if (!$('#room').hidden) window.scrollTo(0, document.documentElement.scrollHeight); }
}

async function load() {
  try {
    fill(await api('/api/room'));
    $('#offline').hidden = true; retry = RETRY_MIN_MS;
    sessionStorage.removeItem('haus-reloaded');
    return true;
  } catch (e) {
    // Haus was restarted: this page's pass is old. Opening the page again gets a new one (once, never in a loop).
    if (e.status === 401 && !sessionStorage.getItem('haus-reloaded')) { sessionStorage.setItem('haus-reloaded', '1'); location.reload(); return false; }
    $('#offline').textContent = e.status === 401 ? 'This page lost its pass to Home. Open Home again from the Haus window.'
      : 'Haus isn\'t answering. If you closed the Haus window, start Haus again; this page reconnects by itself.';
    $('#offline').hidden = false;
    return false;
  }
}

function listen() {
  stream?.close();
  const es = stream = new EventSource('/api/events');
  const on = (name, f) => es.addEventListener(name, (e) => { try { f(JSON.parse(e.data)); } catch { /* a line this build doesn't know */ } });
  on('message', (m) => addMessage(m));
  on('plan', setPlan);
  on('pause', (d) => setPaused(d.paused));
  on('presence', setPresence);
  on('look', (l) => { currentLook = l; setLook(l); });
  on('setup', setSetup);
  es.onerror = () => { es.close(); reconnect(); };
}
// The line dropped (Haus closed, or the computer slept): read the room again, then listen again. Slower each try.
function reconnect() {
  clearTimeout(timer);
  timer = setTimeout(async () => { if (await load()) listen(); else { retry = Math.min(RETRY_MAX_MS, retry * 1.6); reconnect(); } }, retry);
}

// ---- writing ----
const say = $('#say');
$('#composer').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = say.value.trim();
  if (!text) return;
  const send = $('#send'); send.disabled = true; $('#say-note').textContent = '';
  try { addMessage(await api('/api/messages', { text }), true); say.value = ''; }
  catch (err) { $('#say-note').textContent = err.status ? err.message : 'Haus isn\'t answering, so this wasn\'t sent. Your words are still in the box.'; }
  send.disabled = false; say.focus();
});
say.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#composer').requestSubmit(); }
});

// ---- sections ----
const TABS = ['room', 'connect', 'help'];
function show(name, push = true) {
  if (!TABS.includes(name)) name = 'room';
  for (const t of TABS) $(`#${t}`).hidden = t !== name;
  for (const b of document.querySelectorAll('.tab[data-tab]')) b.setAttribute('aria-pressed', String(b.dataset.tab === name));
  if (push && location.hash.slice(1) !== name) history.replaceState(null, '', name === 'room' ? location.pathname : `#${name}`);
  if (name === 'room') window.scrollTo(0, document.documentElement.scrollHeight); else window.scrollTo(0, 0);
}
for (const b of document.querySelectorAll('.tab[data-tab]')) b.addEventListener('click', () => show(b.dataset.tab));
window.addEventListener('hashchange', () => show(location.hash.slice(1), false));

// ---- copying ----
async function copy(text, button) {
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch { /* no clipboard here: the text is selected instead */ }
  const was = button.dataset.label ?? (button.dataset.label = button.textContent);
  button.textContent = ok ? 'Copied' : 'Selected: press Ctrl+C';
  setTimeout(() => { button.textContent = was; }, COPIED_MS);
  return ok;
}
for (const b of document.querySelectorAll('[data-copy]')) b.addEventListener('click', async () => {
  const src = document.getElementById(b.dataset.copy);
  if (!(await copy(src.textContent, b))) { const r = document.createRange(); r.selectNodeContents(src); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
});

// ---- Claude Desktop, in one press ----
$('#add-desktop').addEventListener('click', async () => {
  const b = $('#add-desktop'), said = $('#desktop-said');
  b.disabled = true; said.className = 'said'; said.textContent = 'Adding...';
  try {
    const j = await api('/api/connect/claude-desktop', {});
    const r = j.results ?? [];
    const first = r[0] ?? {};
    const what = r.every(x => x.unchanged) ? 'Haus was already there; nothing changed.'
      : first.created ? 'Added. Claude Desktop had no settings file yet, so Haus made one.'
      : 'Added. Your old settings were copied aside first.';
    said.textContent = `${what} Now quit Claude Desktop fully and open it again. (${r.map(x => x.file).join(' and ')})`;
  } catch (e) {
    said.className = 'said bad';
    said.textContent = `${e.message}${e.data?.file ? ` (${e.data.file})` : ''}`;
  }
  b.disabled = false;
});

// ---- diagnostics: version, system, counts and events. Never what anyone wrote. ----
$('#diag-show').addEventListener('click', async () => {
  const out = $('#diag');
  try {
    const d = await api('/api/diagnostics');
    out.textContent = [
      `Haus ${d.version} (${d.run})`,
      `system: ${d.system}, node ${d.node}`,
      `browser: ${navigator.userAgent}`,
      `data folder: ${d.dataDir}`,
      `port: ${d.port}, windows open: ${d.browsersOpen}`,
      `AI access: ${d.paused ? 'paused' : 'on'}`,
      `last AI: ${d.ai ? `${d.ai.who}, ${d.ai.secondsAgo} s ago` : 'none since Haus started'}`,
      `room: ${d.counts.messages} messages, ${d.counts.plans} plans (${d.counts.waiting} waiting)`,
      'recent events:', ...(d.log.length ? d.log : ['(none)']),
    ].join('\n');
  } catch (e) { out.textContent = `Diagnostics couldn't be read: ${e.message}`; }
  out.hidden = false; $('#diag-copy').hidden = false;
});

show(location.hash.slice(1), false);
load().then((ok) => { if (ok) listen(); else reconnect(); });

// ---- your AI's setup suggestion: preview, then approve or decline. Nothing applies before you approve. ----
const CONTROL = ['ask me first', 'suggest', 'act and tell me', 'free in my space'];
function setSetup(p) {
  setupNow = p;
  $('#setup-card')?.remove();
  if (!p || p.state !== 'waiting') { setLook(currentLook); return; }
  let previewing = false;
  const note = el('span', { class: 'state', role: 'status' });
  const prev = el('button', { type: 'button', class: 'ghost', text: 'Preview', 'aria-pressed': 'false', on: { click: () => {
    previewing = !previewing; prev.setAttribute('aria-pressed', String(previewing)); prev.textContent = previewing ? 'Back to now' : 'Preview';
    setLook(previewing ? p.look : currentLook);
  } } });
  const decide = (approve) => async () => {
    for (const b of card.querySelectorAll('button')) b.disabled = true;
    try { const r = await api('/api/setup', { approve, id: p.id }); if (!approve) setLook(currentLook); setSetup(r); }
    catch (e) { note.textContent = e.message; for (const b of card.querySelectorAll('button')) b.disabled = false; }
  };
  const card = el('section', { class: 'msg plan setup-card', id: 'setup-card', 'aria-label': 'Setup suggestion from your AI' },
    el('b', { text: `${p.by} suggests a setup for you` }),
    el('p', { text: p.why || 'No reason given.' }),
    el('ul', {}, el('li', { text: `Look: ${p.look.name ?? 'custom'}` }), el('li', { text: `How freely it may act: ${CONTROL[p.control] ?? p.control}` })),
    el('div', { class: 'row' }, prev,
      el('button', { type: 'button', class: 'solid', text: 'Use this setup', on: { click: decide(true) } }),
      el('button', { type: 'button', class: 'ghost', text: 'No thanks', on: { click: decide(false) } }),
      el('a', { href: '/setup', class: 'tab link', text: 'Pick it myself' }), note));
  const w = $('#welcome');
  if (w) w.after(card); else thread.append(card);
  card.scrollIntoView({ block: 'nearest' });
}
