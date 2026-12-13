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
// Signing takes two presses: the second within CONFIRM_MS, and not sooner than ARM_MS (a double-click is one slip, not two decisions).
const CONFIRM_MS = 5000, ARM_MS = 500;
const thread = $('#thread');
const plans = new Map();      // plan id -> plan
const cards = new Map();      // plan id -> its card in the thread
const shown = new Set();      // message ids already in the thread
const tasks = new Map();      // task id -> task (the shared board)
const notes = new Map();      // AI name -> its handoff notes
const byId = new Map();       // message id -> message (for the line a reply quotes)
const asks = new Map();       // question id -> question (v0.2.10: an AI asks, you tap an answer)
const askCards = new Map();   // question id -> its card in the thread
let personName = 'the person', replyTo = null;
const ONLINE_MS = 90000, HERE_REDRAW_MS = 30000, QUOTE_MAX = 140, REASON_MAX = 300;
let currentLook = null, setupNow = null;
let paused = false, lastAi = null, lookKeys = [], retry = RETRY_MIN_MS, stream = null, timer = 0, first = true, quit = false;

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
    // Once signed, each step shows how far its AI got, and a bar sums it up. Step notes are the AI's text: textContent.
    const prog = p.state === 'signed' ? p.steps.map((_, i) => p.progress?.[i] ?? 'todo') : null;
    card.append(el('p', { class: 'title', text: p.title }), el('ol', {}, ...p.steps.map((s, i) => el('li', prog ? { class: `step ${prog[i]}` } : {},
      el('span', { text: s }), prog && prog[i] !== 'todo' ? el('span', { class: 'tag', text: prog[i] }) : null,
      prog && p.stepNotes?.[i] ? el('span', { class: 'hint stepnote', text: ` ${p.stepNotes[i]}` }) : null))));
    if (prog) {
      const done = prog.filter(s => s === 'done').length, blocked = prog.filter(s => s === 'blocked').length;
      card.append(el('div', { class: 'progress' }, el('progress', { max: String(prog.length), value: String(done), 'aria-label': 'Steps done' }),
        el('span', { class: 'hint', text: `${done} of ${prog.length} steps done${blocked ? `, ${blocked} blocked` : ''}` })));
    }
    const row = el('div', { class: 'row' });
    if (p.state === 'waiting') {
      const note = el('span', { class: 'state', role: 'status' });
      // Declining stays one press; a reason is yours to give or not. Your AI is told either way.
      const why = el('input', { type: 'text', class: 'why', maxlength: String(REASON_MAX), autocomplete: 'off', placeholder: 'Why (optional, if you decline)', 'aria-label': 'Why you decline (optional)' });
      const decide = (sign) => async () => {
        for (const b of row.querySelectorAll('button')) b.disabled = true;
        try { setPlan(await api(`/api/plans/${p.id}`, sign ? { sign } : { sign, reason: why.value })); }
        catch (e) { note.textContent = e.message; for (const b of row.querySelectorAll('button')) b.disabled = false; if (e.status === 409) load(); }
      };
      // Sign plan, then Confirm sign: the first press only arms the button, and it goes back by itself.
      let armedAt = 0, back = 0;
      const sign = el('button', { type: 'button', class: 'solid', text: 'Sign plan' });
      const disarm = () => { armedAt = 0; clearTimeout(back); sign.textContent = 'Sign plan'; sign.classList.remove('confirm'); note.textContent = ''; };
      sign.addEventListener('click', () => {
        if (!armedAt) {
          armedAt = Date.now(); sign.textContent = 'Confirm sign'; sign.classList.add('confirm');
          note.textContent = `Press Confirm sign within ${CONFIRM_MS / 1000} seconds to sign.`;
          back = setTimeout(disarm, CONFIRM_MS); return;
        }
        if (Date.now() - armedAt < ARM_MS) return;
        clearTimeout(back); decide(true)();
      });
      row.append(sign, el('button', { type: 'button', class: 'ghost', text: 'Decline', on: { click: () => { clearTimeout(back); decide(false)(); } } }), why, note);
    } else {
      row.append(el('span', { class: `state ${p.state}`, text: `${p.state === 'signed' ? 'You signed this plan' : 'You declined this plan'}${p.decidedAt ? `, ${when(p.decidedAt)}` : ''}.${p.reason ? ` Why: ${p.reason}` : ''}` }));
    }
    card.append(row);
  }
  card.append(el('time', { datetime: new Date(m.at).toISOString(), text: when(m.at) }));
}

// ---- what a message may hold besides plain words (v0.2.10). Everything is built from text nodes: no markup is read. ----
// Names that are highlighted where a message calls them: every connected AI, and you.
function mentionRe() {
  const names = [...(aisNow?.list ?? []).map(k => k.name), personName === 'the person' ? '' : personName].filter(Boolean).sort((a, b) => b.length - a.length);
  if (!names.length) return null;
  return new RegExp(`(^|[^\\p{L}\\p{N}_@])(@?(?:${names.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')}))(?=$|[^\\p{L}\\p{N}_])`, 'giu');
}
function withMentions(text, into) {
  const re = mentionRe();
  let at = 0;
  if (re) for (const hit of text.matchAll(re)) {
    const start = hit.index + hit[1].length;
    if (start > at) into.append(text.slice(at, start));
    into.append(el('mark', { class: 'mention', text: hit[2] }));
    at = start + hit[2].length;
  }
  if (at < text.length) into.append(text.slice(at));
}
// Words between ``` lines become a fixed-width block, words between single ` marks inline code. Still only text.
function rich(text) {
  const out = [], parts = text.split('```');
  const prose = (t) => {
    t = t.replace(/^\n+|\n+$/g, '');
    if (!t) return;
    const p = el('p');
    t.split(/(`[^`\n]+`)/).forEach((bit, i) => { if (i % 2) p.append(el('code', { text: bit.slice(1, -1) })); else if (bit) withMentions(bit, p); });
    out.push(p);
  };
  if (parts.length < 3) { prose(text); return out.length ? out : [el('p', { text })]; }
  parts.forEach((part, i) => {
    if (i % 2 === 0) prose(part);
    else if (i === parts.length - 1) prose('```' + part);                    // a fence never closed stays as written
    else out.push(el('pre', { class: 'code', text: part.replace(/^[\w+#.-]{0,20}\n/, '').replace(/\n$/, '') }));
  });
  return out.length ? out : [el('p', { text })];
}
const refChips = (m) => m.refs?.length ? el('p', { class: 'refs', 'aria-label': 'Files this is about' }, ...m.refs.map(r => el('span', { class: 'ref', text: `${r.path}${r.lines ? `:${r.lines}` : ''}` }))) : null;
// The line a reply answers, quoted above it. Looked up among the messages on this page; an older one shows its number.
function quoteOf(m) {
  if (!m.re) return null;
  const q = byId.get(m.re);
  const who = !q ? '' : q.sys ? 'Haus' : q.ai ? q.who : 'You';
  const line = q ? q.text.replace(/\s+/g, ' ') : '';
  return el('blockquote', { class: 'quote', 'data-re': String(m.re) }, el('span', { class: 'hint', text: q ? `${who}: ` : `In reply to #${m.re}` }), q ? el('span', { text: line.length > QUOTE_MAX ? `${line.slice(0, QUOTE_MAX)}...` : line }) : null);
}
function setReply(m) {
  replyTo = m;
  const box = $('#replying');
  box.hidden = !m;
  if (m) { const line = m.text.replace(/\s+/g, ' '); $('#replying-to').textContent = `Replying to ${m.ai ? m.who : m.sys ? 'Haus' : 'yourself'}: ${line.length > 80 ? `${line.slice(0, 80)}...` : line}`; say.focus(); }
}

// ---- a question from an AI: its options are yours to tap. Answered once; the AI is told in the room. ----
function fillAsk(card, m) {
  const a = asks.get(m.ask);
  card.replaceChildren(el('b', {}, el('span', { text: m.who }), el('span', { class: 'tag', text: 'AI' }), el('span', { class: 'tag', text: 'asks you' })));
  if (!a) { card.append(el('p', { text: m.text })); }
  else {
    card.append(el('p', { class: 'title', text: a.question }));
    const row = el('div', { class: 'row opts' });
    if (a.state === 'waiting') {
      const note = el('span', { class: 'state', role: 'status' });
      const answer = (option) => async () => {
        for (const b of row.querySelectorAll('button')) b.disabled = true;
        try { setAsk(await api(`/api/asks/${a.id}`, { option })); }
        catch (e) { note.textContent = e.message; for (const b of row.querySelectorAll('button')) b.disabled = false; if (e.status === 409) load(); }
      };
      row.append(...a.options.map((o, i) => el('button', { type: 'button', class: `${a.recommended === i + 1 ? 'solid' : 'ghost'} opt`, 'data-option': String(i + 1), on: { click: answer(i + 1) } },
        el('span', { text: o }), a.recommended === i + 1 ? el('span', { class: 'tag', text: `${a.by} would pick this` }) : null)),
        el('button', { type: 'button', class: 'ghost small aside', text: 'Set aside', on: { click: answer(null) } }), note);
    } else {
      row.append(el('span', { class: `state ${a.state}`, text: a.state === 'answered' ? `You chose: ${a.options[a.answer - 1]}` : a.state === 'skipped' ? 'You set this question aside.' : `${a.by} took this question back.` }));
    }
    card.append(row);
  }
  card.append(el('time', { datetime: new Date(m.at).toISOString(), text: when(m.at) }));
}
function setAsk(a) {
  if (!a || !a.id) return;
  asks.set(a.id, a);
  const card = askCards.get(a.id);
  if (card) fillAsk(card, card._m);
  title();
}

function addMessage(m, mine = false) {
  if (!m || shown.has(m.id)) return;
  shown.add(m.id); byId.set(m.id, m);
  $('#welcome')?.remove();
  const near = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - NEAR_BOTTOM_PX;
  // A line Haus wrote because you decided something: small, in the middle, so you see what your AIs were told.
  if (m.sys) {
    thread.append(el('p', { class: 'sys', 'data-id': String(m.id) }, el('span', { text: m.text.replace(/^The person /, 'You ') }), el('time', { class: 'hint', datetime: new Date(m.at).toISOString(), text: ` ${when(m.at)}` })));
    if (near || mine) window.scrollTo(0, document.documentElement.scrollHeight);
    return;
  }
  const art = el('article', { class: `msg${m.ai ? '' : ' mine'}${m.plan ? ' plan' : ''}${m.ask ? ' ask' : ''}${m.to ? ' direct' : ''}`, 'data-id': String(m.id) });
  if (m.plan) { art._m = m; cards.set(m.plan, art); fillPlan(art, m); }
  else if (m.ask) { art._m = m; askCards.set(m.ask, art); fillAsk(art, m); }
  else art.append(...[el('b', {}, el('span', { text: m.ai ? m.who : 'You' }), m.ai ? el('span', { class: 'tag', text: 'AI' }) : null, m.to ? el('span', { class: 'tag only', text: `only ${m.to} sees this` }) : null),
    quoteOf(m), ...rich(m.text), refChips(m),
    el('div', { class: 'foot' }, el('time', { datetime: new Date(m.at).toISOString(), text: when(m.at) }), el('button', { type: 'button', class: 'reply', text: 'Reply', 'aria-label': `Reply to message ${m.id}`, on: { click: () => setReply(m) } }))].filter(Boolean));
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
  for (const a of asks.values()) if (a.state === 'waiting' && askCards.has(a.id)) n++;
  document.title = n ? `(${n}) Haus` : 'Haus: Home';
}

// ---- who is here, and the AI pause ----
function setPresence(ai) {
  if (ai !== undefined) lastAi = ai;
  const p = $('#presence');
  p.classList.toggle('on', !!lastAi && !paused);
  p.textContent = lastAi ? `${lastAi.who} last checked in at ${clock(lastAi.at)}.${lastAi.verified === false ? ' It is on the old shared key: connect it again under Connect your AI.' : ''}` : 'No AI has checked in since Haus started.';
}
function setPaused(on) {
  paused = !!on;
  if (aisNow) drawHere();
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
  for (const a of j.asks ?? []) asks.set(a.id, a);
  personName = j.person || 'the person';
  drawAis(j.ais);                                 // first: the names a message may call
  thread.setAttribute('aria-busy', 'true');
  for (const m of j.messages ?? []) addMessage(m);
  for (const [id, card] of cards) if (plans.has(id)) fillPlan(card, card._m);
  for (const [id, card] of askCards) if (asks.has(id)) fillAsk(card, card._m);
  thread.removeAttribute('aria-busy');
  welcome(); title(); setPaused(j.paused); setPresence(j.ai); currentLook = j.look; setLook(j.look); setSetup(j.setup);
  tasks.clear(); for (const t of j.tasks ?? []) tasks.set(t.id, t);
  notes.clear(); for (const n of j.notes ?? []) notes.set(n.ai, n);
  drawBoard(); drawNotes();
  $('#quit').hidden = !j.canQuit;
  drawHere();
  $('#data-dir').textContent = j.dataDir ?? '';
  if (first) { first = false; if (!$('#room').hidden) window.scrollTo(0, document.documentElement.scrollHeight); }
}

async function load() {
  try {
    fill(await api('/api/room'));
    $('#offline').hidden = true; retry = RETRY_MIN_MS; quit = false;
    sessionStorage.removeItem('haus-reloaded');
    return true;
  } catch (e) {
    // Haus was restarted: this page's pass is old. Opening the page again gets a new one (once, never in a loop).
    if (e.status === 401 && !sessionStorage.getItem('haus-reloaded')) { sessionStorage.setItem('haus-reloaded', '1'); location.reload(); return false; }
    $('#offline').textContent = e.status === 401 ? 'This page lost its pass to Home. Start Haus again: it opens Home with a new one.'
      : quit ? 'Haus has quit. Start Haus again to open Home; this page reconnects by itself.'
      : 'Haus isn\'t answering. If you quit Haus, start it again; this page reconnects by itself.';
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
  on('task', (t) => { tasks.set(t.id, t); drawBoard(); });
  on('notes', (n) => { if (n.text) notes.set(n.ai, n); else notes.delete(n.ai); drawNotes(); });
  on('ais', drawAis);
  on('ask', setAsk);
  on('person', (p) => { personName = p.name || 'the person'; drawHere(); });
  on('quit', hasQuit);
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
  const to = $('#to').value;
  try { addMessage(await api('/api/messages', { text, ...(to ? { to } : {}), ...(replyTo ? { reply_to: replyTo.id } : {}) }), true); say.value = ''; setReply(null); }
  catch (err) { $('#say-note').textContent = err.status ? err.message : 'Haus isn\'t answering, so this wasn\'t sent. Your words are still in the box.'; }
  send.disabled = false; say.focus();
});
say.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#composer').requestSubmit(); }
  if (e.key === 'Escape' && replyTo) setReply(null);
});
$('#reply-cancel').addEventListener('click', () => setReply(null));
$('#to').addEventListener('change', () => { say.placeholder = $('#to').value ? `Message ${$('#to').value} only. Your other AIs are not given it.` : 'Message the room. Your AI reads it when it checks Haus.'; $('#composer').classList.toggle('direct', !!$('#to').value); });

// ---- who is here: you (and the name you go by), and each connected AI with what it says it is doing ----
function drawHere() {
  const box = $('#here'), now = Date.now(), list = aisNow?.list ?? [];
  // Your own chip is made once and kept (so it keeps the keyboard's place); the AIs' chips are drawn again.
  let me = $('#me-chip');
  if (!me) {
    me = el('button', { type: 'button', class: 'chip me', id: 'me-chip', 'aria-expanded': 'false' });
    me.addEventListener('click', () => { const f = $('#me-form'); f.hidden = !f.hidden; me.setAttribute('aria-expanded', String(!f.hidden)); if (!f.hidden) { $('#me-name').value = personName === 'the person' ? '' : personName; $('#me-name').focus(); } });
  }
  me.textContent = personName === 'the person' ? 'You (set the name your AIs see)' : `You: ${personName}`;
  me.setAttribute('aria-expanded', String(!$('#me-form').hidden));
  let soonest = 0;
  box.replaceChildren(me, ...list.map(k => {
    const on = !paused && (k.waiting || (k.usedAt && now - k.usedAt < ONLINE_MS)), st = k.status && k.status.until > now ? k.status : null;
    if (st && (!soonest || st.until < soonest)) soonest = st.until;
    return el('span', { class: `chip ai${on ? ' on' : ''}`, 'data-ai': k.name },
      el('span', { class: 'dot', 'aria-hidden': 'true' }), el('span', { class: 'nm', text: k.name }),
      el('span', { class: 'hint seen', text: on ? (k.waiting ? ' listening' : ' here') : k.usedAt ? ` last here ${when(k.usedAt)}` : k.readAt ? ` last read ${when(k.readAt)}` : ' not here yet' }),
      st ? el('span', { class: 'st', text: st.text }) : null, st ? el('span', { class: 'hint', text: ` until ${clock(st.until)}` }) : null);
  }));
  // A status is taken off the chip when its time is up, and "here" fades by itself.
  clearTimeout(hereTimer);
  hereTimer = setTimeout(drawHere, soonest ? Math.min(HERE_REDRAW_MS, Math.max(500, soonest - now + 200)) : HERE_REDRAW_MS);
}
let hereTimer = 0;
$('#me-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#me-save').disabled = true;
  try { personName = (await api('/api/person', { name: $('#me-name').value })).person; $('#me-form').hidden = true; $('#me-note').textContent = ''; drawHere(); }
  catch (err) { $('#me-note').textContent = err.message; }
  $('#me-save').disabled = false;
});

// ---- sections ----
const TABS = ['room', 'board', 'connect', 'help'];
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

// ---- one key per connection: shown only when you ask, for the AI app you name ----
// What comes back holds that connection's key, so the page never has it before you press.
// Settings on the page are taken off it again when they may no longer be true: a name was refused, a connection revoked.
function hideWay(out) {
  out.textContent = ''; out.hidden = true;
  const c = document.querySelector(`[data-copy="${out.id}"]`); if (c) c.hidden = true;
}
async function showWay(kind, out, part, name, said, button) {
  button.disabled = true; said.textContent = '';
  try {
    const j = await api('/api/connect/show', name === undefined ? { kind } : { kind, name });
    out.textContent = part === 'code' ? j.code : JSON.stringify(j.desktop, null, 2);
    out.hidden = false;
    const c = document.querySelector(`[data-copy="${out.id}"]`); if (c) c.hidden = false;
    button.disabled = false;
    return j;
  } catch (e) { hideWay(out); said.textContent = e.message; button.disabled = false; return null; }
}
for (const b of document.querySelectorAll('button.show')) b.addEventListener('click', () => showWay(b.dataset.kind, document.getElementById(b.dataset.out), b.dataset.part, undefined, b.parentElement.querySelector('.said'), b));
$('#other-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('#other-name'), name = input.value.trim(), said = $('#other-said');
  if (!name) { said.textContent = 'Give this AI a name first.'; return; }
  const j = await showWay('other', $('#other-json'), 'json', name, said, $('#other-show'));
  if (j && j.ai.name !== name) said.textContent = `A connected AI already has a name that reads like that (${j.ai.name}). These are its settings.`;
});

// ---- the connections you made: who is who, and Revoke ----
const KIND = { 'claude-desktop': 'Claude Desktop', 'claude-code': 'Claude Code', gemini: 'Gemini', other: 'another AI app' };
// Revoke, then Confirm revoke: the same two presses as signing. Which line is armed is kept here, not on the
// button, because the list is drawn again whenever an AI checks in.
let aisNow = null, revoking = { id: '', at: 0, back: 0 };
function drawAis(a) {
  if (!a) return;
  aisNow = a;
  const box = $('#ais'), list = a.list ?? [];
  // Who a message can be for: everyone, or one connected AI alone.
  const to = $('#to'), was = to.value;
  to.replaceChildren(el('option', { value: '', text: 'To everyone' }), ...list.map(k => el('option', { value: k.name, text: `Only ${k.name}` })));
  to.value = list.some(k => k.name === was) ? was : '';
  if (to.value !== was) to.dispatchEvent(new Event('change'));
  to.hidden = !list.length;
  drawHere();
  box.replaceChildren(...(list.length ? list.map(k => {
    const armed = revoking.id === k.id && Date.now() - revoking.at < CONFIRM_MS;
    const b = el('button', { type: 'button', class: `ghost small${armed ? ' confirm' : ''}`, text: armed ? 'Confirm revoke' : 'Revoke' });
    b.addEventListener('click', async () => {
      if (!(revoking.id === k.id && Date.now() - revoking.at < CONFIRM_MS)) {
        clearTimeout(revoking.back);
        revoking = { id: k.id, at: Date.now(), back: setTimeout(() => { revoking = { id: '', at: 0, back: 0 }; drawAis(aisNow); }, CONFIRM_MS) };
        drawAis(aisNow); return;
      }
      if (Date.now() - revoking.at < ARM_MS) return;
      clearTimeout(revoking.back); revoking = { id: '', at: 0, back: 0 }; b.disabled = true;
      try {
        drawAis((await api(`/api/keys/${k.id}`, { revoke: true })).ais); $('#ais-said').textContent = '';
        for (const id of ['desktop-json', 'code-cmd', 'gemini-json', 'other-json']) hideWay($(`#${id}`));   // one of them may show the key that is gone
      }
      catch (e) { $('#ais-said').textContent = e.message; drawAis(aisNow); }
    });
    return el('p', { class: 'conn', 'data-id': k.id },
      el('span', { class: 'ai', text: k.name }), el('span', { class: 'tag', text: 'AI' }),
      el('span', { class: 'hint', text: ` ${KIND[k.kind] ?? 'AI app'}, connected ${when(k.at)}; ${k.usedAt ? `last here ${when(k.usedAt)}` : 'not here since Haus started'} ` }), b);
  }) : [el('p', { class: 'hint', text: 'No AI is connected with its own key yet.' })]));
  const old = a.legacy ?? { allowed: true, last: null };
  const flip = el('button', { type: 'button', class: 'ghost small', text: old.allowed ? 'Turn the old key off' : 'Allow the old key again' });
  flip.addEventListener('click', async () => {
    flip.disabled = true;
    try { drawAis((await api('/api/legacy', { allow: !old.allowed })).ais); $('#ais-said').textContent = ''; } catch (e) { $('#ais-said').textContent = e.message; flip.disabled = false; }
  });
  $('#old-key').replaceChildren(el('p', { class: 'hint' },
    el('span', { text: old.allowed
      ? `AI apps you connected before this version share one old key. Haus can't tell them apart, so it shows such an AI as "(unverified)" and lets it read and post only.${old.last ? ` Last used by ${old.last.who}, ${when(old.last.at)}.` : ' Not used since Haus started.'} Once every AI is connected again above, turn it off. `
      : 'The old shared key is off: only the connections listed here reach Haus. ' }), flip));
}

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
      `board: ${d.counts.tasks} tasks, ${d.counts.notebooks} AI notes`,
      'recent events:', ...(d.log.length ? d.log : ['(none)']),
    ].join('\n');
  } catch (e) { out.textContent = `Diagnostics couldn't be read: ${e.message}`; }
  out.hidden = false; $('#diag-copy').hidden = false;
});

// ---- the board: tasks you and your AIs share. Titles, owners and notes are text from anyone: textContent only. ----
const COLUMNS = [['blocked', 'Blocked'], ['doing', 'Doing'], ['open', 'Open'], ['done', 'Done']];
const DONE_SHOWN = 12;
const holder = (o) => !o ? 'nobody yet' : o === 'you' ? 'You' : o;
async function changeTask(id, patch) {
  try { const t = await api(`/api/tasks/${id}`, patch); tasks.set(t.id, t); drawBoard(); $('#task-note').textContent = ''; }
  catch (e) { $('#task-note').textContent = e.message; }
}
function drawBoard() {
  const all = [...tasks.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  const count = (s) => all.filter(t => t.status === s).length;
  const active = all.length - count('done');
  $('#board-tab').textContent = active ? `Board (${active})` : 'Board';
  const line = $('#board-line');
  line.hidden = !active;
  line.textContent = `Board: ${[['doing', 'doing'], ['blocked', 'blocked'], ['open', 'open']].filter(([s]) => count(s)).map(([s, w]) => `${count(s)} ${w}`).join(', ')}`;
  const box = $('#tasks');
  if (!all.length) { box.replaceChildren(el('p', { class: 'hint', text: 'No tasks yet. Ask your AI to put its work on the board, or add one above.' })); return; }
  box.replaceChildren(...COLUMNS.map(([status, label]) => {
    const mine = all.filter(t => t.status === status), shownNow = status === 'done' ? mine.slice(0, DONE_SHOWN) : mine;
    return el('section', { class: `col ${status}`, 'aria-label': `${label}: ${mine.length}` },
      el('h2', { text: `${label} ${mine.length}` }),
      ...shownNow.map(t => el('article', { class: 'task', 'data-id': String(t.id) },
        el('p', { class: 'title', text: t.title }),
        el('p', { class: 'who', text: `${holder(t.owner)} · #${t.id} · ${when(t.updatedAt)}` }),
        t.notes ? el('p', { class: 'tnotes', text: t.notes }) : null,
        // An AI can't close your task. It can say it looks done; you confirm, or say not yet.
        t.suggest && status !== 'done' ? el('p', { class: 'tnotes suggest', text: `${t.suggest.by} (AI) thinks this is done. Only you close it.` }) : null,
        el('div', { class: 'row' },
          status === 'done' ? el('button', { type: 'button', class: 'ghost small', text: 'Reopen', on: { click: () => changeTask(t.id, { status: 'open' }) } })
            : el('button', { type: 'button', class: t.suggest ? 'solid small' : 'ghost small', text: t.suggest ? 'Confirm done' : 'Done', on: { click: () => changeTask(t.id, { status: 'done' }) } }),
          t.suggest && status !== 'done' ? el('button', { type: 'button', class: 'ghost small', text: 'Not yet', on: { click: () => changeTask(t.id, { suggestDone: false }) } }) : null))),
      mine.length > shownNow.length ? el('p', { class: 'hint', text: `and ${mine.length - shownNow.length} older` }) : null);
  }));
}
$('#board-line').addEventListener('click', () => show('board'));
$('#task-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('#task-title'), title = input.value.trim();
  if (!title) return;
  $('#task-add').disabled = true;
  try { const t = await api('/api/tasks', { title }); tasks.set(t.id, t); drawBoard(); input.value = ''; $('#task-note').textContent = ''; }
  catch (err) { $('#task-note').textContent = err.message; }
  $('#task-add').disabled = false; input.focus();
});
function drawNotes() {
  const box = $('#notes');
  const open = new Set([...box.querySelectorAll('details[open]')].map(d => d.dataset.ai));
  if (!notes.size) { box.replaceChildren(el('p', { class: 'hint', text: 'No AI has left notes yet.' })); return; }
  box.replaceChildren(...[...notes.values()].sort((a, b) => b.at - a.at).map(n => el('details', { class: 'way note', 'data-ai': n.ai, open: open.has(n.ai) },
    el('summary', {}, el('span', { class: 'ai', text: n.ai }), el('span', { class: 'tag', text: 'AI' }), el('span', { class: 'hint', text: ` ${n.text.length} characters, saved ${when(n.at)}` })),
    el('pre', { text: n.text }))));
}

// ---- Quit Haus: the program has no window of its own, so this is how it stops ----
function hasQuit() {
  quit = true;
  $('#quit-said').textContent = 'Haus has quit. Start Haus again to open Home.';
  $('#offline').textContent = 'Haus has quit. Start Haus again to open Home; this page reconnects by itself.';
  $('#offline').hidden = false;
}
$('#quit').addEventListener('click', async () => {
  const b = $('#quit'); b.disabled = true;
  try { await api('/api/quit', {}); hasQuit(); } catch (e) { $('#quit-said').textContent = e.message; }
  b.disabled = false;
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
  const why = el('input', { type: 'text', class: 'why', maxlength: String(REASON_MAX), autocomplete: 'off', placeholder: 'Why (optional, if you say no)', 'aria-label': 'Why you say no (optional)' });
  const decide = (approve) => async () => {
    for (const b of card.querySelectorAll('button')) b.disabled = true;
    try { const r = await api('/api/setup', approve ? { approve, id: p.id } : { approve, id: p.id, reason: why.value }); if (!approve) setLook(currentLook); setSetup(r); }
    catch (e) { note.textContent = e.message; for (const b of card.querySelectorAll('button')) b.disabled = false; }
  };
  const card = el('section', { class: 'msg plan setup-card', id: 'setup-card', 'aria-label': 'Setup suggestion from your AI' },
    el('b', { text: `${p.by} suggests a setup for you` }),
    el('p', { text: p.why || 'No reason given.' }),
    el('ul', {}, el('li', { text: `Look: ${p.look.name ?? 'custom'}` }), el('li', { text: `How freely it may act: ${CONTROL[p.control] ?? p.control}` })),
    el('div', { class: 'row' }, prev,
      el('button', { type: 'button', class: 'solid', text: 'Use this setup', on: { click: decide(true) } }),
      el('button', { type: 'button', class: 'ghost', text: 'No thanks', on: { click: decide(false) } }), why,
      el('a', { href: '/setup', class: 'tab link', text: 'Pick it myself' }), note));
  const w = $('#welcome');
  if (w) w.after(card); else thread.append(card);
  card.scrollIntoView({ block: 'nearest' });
}
