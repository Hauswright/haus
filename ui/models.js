// The model cards on the Connect tab (v0.2.10): the same card for every model, hosted or run on your own computer.
// Six answers in the same order, each with its source and the day it was read; whether THIS computer fits it; an
// optional limit on that model's freedom level (any model, never set for you); and one tap, "I've read this", before
// Haus shows how to connect it. The facts come from Haus itself (GET /api/models, src/models.ts): nothing is looked
// up from this page, and Haus downloads and installs nothing. Everything is placed with textContent, never as HTML.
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
async function api(path, body) {
  let tok = '';
  try { tok = localStorage.getItem('haus_local_token') || ''; } catch { /* ignore */ }
  const headers = { ...(tok ? { 'x-haus-session': tok } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) };
  const r = await fetch(path, body === undefined ? { headers } : { method: 'POST', headers, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  // With a Home password, lifting a model's limit asks for it again: the same dialog as the rest of Home (room.js).
  if (r.status === 403 && j.code === 'password_required' && body !== undefined && !('password' in body) && typeof window.hausAskPassword === 'function') {
    const pw = await window.hausAskPassword(j.what);
    if (pw === null) throw Object.assign(new Error('Not done: it needs your Home password.'), { status: 403, cancelled: true });
    return api(path, { ...body, password: pw });
  }
  if (!r.ok) throw Object.assign(new Error(j.error || `Something went wrong in Haus (error ${r.status}). Try again.`), { status: r.status });
  return j;
}
const COPIED_MS = 1600, DEFAULT_LIMIT = 0;
const FIT_WORDS = { yes: 'should work on this computer', tight: 'may work on this computer', no: 'probably won\'t work on this computer', unknown: 'not checked for this computer' };
const RUNS = { hosted: 'runs online, on the provider\'s servers', local: 'runs on this computer' };
const day = (at) => new Date(at).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
let view = null, acks = {};
const open = new Set();          // cards the person opened: they stay open when the list is drawn again

// The parts of the Connect tab that belong to a model show once its card was read.
function gates() {
  for (const part of document.querySelectorAll('[data-needs]')) part.hidden = !acks[part.dataset.needs];
}
function sources(ids) {
  if (!ids.length) return el('span', { class: 'src', text: 'Source: none. We have not found a source for this.' });
  return el('span', { class: 'src' }, el('span', { text: ids.length === 1 ? 'Source: ' : 'Sources: ' }), ...ids.flatMap((id, i) => {
    const s = view.sources[id];
    return [i ? el('span', { text: '; ' }) : null, el('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer', text: s.what }),
      el('span', { text: ` (checked ${s.read})` })];
  }));
}
function card(o) {
  const ack = acks[o.id], suggested = view.recommend.first === o.id || view.recommend.local === o.id;
  const box = el('details', { class: 'model', 'data-model': o.id, open: open.has(o.id) });
  box.addEventListener('toggle', () => { if (box.open) open.add(o.id); else open.delete(o.id); });
  box.append(el('summary', {}, el('span', { class: 'mname', text: o.name }), el('span', { class: 'hint', text: ` by ${o.maker} · ${o.id === 'other' ? 'may run online or on this computer' : RUNS[o.runs]}` }),
    el('span', { class: `tag fit-${o.fit.verdict}`, text: FIT_WORDS[o.fit.verdict] }), suggested ? el('span', { class: 'tag', text: 'suggested for you' }) : null,
    el('span', { class: 'tag read', text: ack ? `you read this on ${day(ack.at)}` : 'you haven\'t read this yet' })));
  const inside = el('div', { class: 'inside' });
  inside.append(el('p', { class: 'hint', text: `Cost: ${o.free}` }));
  inside.append(el('dl', {}, ...view.fields.flatMap(f => [el('dt', { text: view.labels[f] }),
    el('dd', { 'data-field': f }, el('span', { text: o.card[f].text }), f === 'hardware' ? el('span', { class: 'here', text: `On this computer: ${o.fit.why}` }) : null, sources(o.card[f].src))])));
  // The limit: there for every model alike, off unless you switch it on.
  const on = el('input', { type: 'checkbox', id: `limit-on-${o.id}` }), level = el('select', { id: `limit-${o.id}`, 'aria-label': `Highest freedom level for ${o.name}` },
    ...view.levels.map((w, n) => el('option', { value: String(n), text: `no higher than: ${w}` })));
  on.checked = ack?.limit !== undefined; level.value = String(ack?.limit ?? DEFAULT_LIMIT); level.disabled = !on.checked;
  const said = el('span', { class: 'said', role: 'status' });
  const save = async () => {
    try { acks = (await api(`/api/models/${o.id}`, { read: true, limit: on.checked ? Number(level.value) : null })).acks; said.className = 'said'; said.textContent = on.checked ? `Saved: ${o.name} can go no higher than "${view.levels[Number(level.value)]}".` : `Saved: ${o.name} has no separate limit. It follows the level you set for all your AIs.`; }
    catch (e) {
      said.className = 'said bad'; said.textContent = e.message;
      // Not saved: put the switch and level back to what Haus holds.
      const held = acks[o.id]?.limit; on.checked = held !== undefined; level.value = String(held ?? DEFAULT_LIMIT); level.disabled = !on.checked;
    }
  };
  on.addEventListener('change', () => { level.disabled = !on.checked; if (acks[o.id]) save(); });
  level.addEventListener('change', () => { if (acks[o.id]) save(); });
  inside.append(el('p', { class: 'check limit' }, el('label', {}, on, el('span', { text: ' Set a lower freedom limit for this AI ' })), level,
    el('span', { class: 'hint', text: ' Optional, and offered for every AI. With it on, this AI never goes above that level, even if you give your other AIs more freedom. You can change it here or next to the AI\'s name under Connected AIs.' })));
  const read = el('button', { type: 'button', class: 'solid', 'data-ack': o.id, text: 'I\'ve read this' });
  read.addEventListener('click', async () => {
    read.disabled = true;
    try { acks = (await api(`/api/models/${o.id}`, { read: true, limit: on.checked ? Number(level.value) : null })).acks; open.add(o.id); draw(); document.querySelector(`details[data-model="${o.id}"] .steps`)?.scrollIntoView({ block: 'nearest' }); }
    catch (e) { said.className = 'said bad'; said.textContent = e.message; read.disabled = false; }
  });
  inside.append(el('p', { class: 'ackrow' }, ack ? el('span', { class: 'hint', text: `You read this on ${day(ack.at)}.` }) : read, said));
  if (ack) inside.append(steps(o));
  box.append(inside);
  return box;
}
// How to connect it: shown only once its card was read. A model that connects as "another AI app" gets its own
// button here; the key it shows is made on that press, for that one connection.
function steps(o) {
  const part = el('div', { class: 'steps' }, el('h3', { class: 'sub', text: `Connecting ${o.name}` }), el('ol', {}, ...o.connect.steps.map(s => el('li', { text: s }))), el('p', { class: 'hint', text: o.connect.note }), o.connect.src.length ? el('p', {}, sources(o.connect.src)) : null);
  if (o.connect.kind === 'other' && o.connect.name) {
    const out = el('pre', { hidden: true, id: `model-json-${o.id}` }), said = el('span', { class: 'said bad', role: 'alert' });
    const copy = el('button', { type: 'button', class: 'ghost', hidden: true, text: 'Copy' });
    copy.addEventListener('click', async () => {
      let ok = false;
      try { await navigator.clipboard.writeText(out.textContent); ok = true; } catch { const r = document.createRange(); r.selectNodeContents(out); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
      copy.textContent = ok ? 'Copied' : 'Selected: press Ctrl+C'; setTimeout(() => { copy.textContent = 'Copy'; }, COPIED_MS);
    });
    const show = el('button', { type: 'button', class: 'ghost', 'data-show': o.id, text: `Show the settings for ${o.connect.name}` });
    show.addEventListener('click', async () => {
      said.textContent = '';
      try { const j = await api('/api/connect/show', { kind: 'other', name: o.connect.name, model: o.id }); out.textContent = JSON.stringify(j.desktop, null, 2); out.hidden = false; copy.hidden = false; }
      catch (e) { said.textContent = e.message; }
    });
    part.append(el('p', {}, show, el('span', { text: ' ' }), said), out, copy,
      el('p', { class: 'hint', text: 'These settings contain a private key for this connection. Paste them only into that app\'s settings.' }));
  }
  return part;
}
function draw() {
  if (!view) return;
  $('#pc-line').textContent = view.pcLine;
  const first = view.options.find(o => o.id === view.recommend.first);
  $('#model-pick').textContent = `Suggested for this computer: ${first?.name ?? view.recommend.first}. ${view.recommend.why}`;
  $('#model-pick-local').textContent = view.recommend.localWhy;
  const main = view.options.filter(o => o.group === 'frontier' || o.group === 'other'), more = view.options.filter(o => o.group !== 'frontier' && o.group !== 'other');
  $('#model-list').replaceChildren(...main.map(card));
  $('#model-list-advanced').replaceChildren(...more.map(card));
  gates();
  // The setup guide (room.js) reads which cards were read from here: ids only, nothing else.
  document.dispatchEvent(new CustomEvent('haus:cards', { detail: { read: Object.keys(acks) } }));
}
async function load() {
  try { const j = await api('/api/models'); view = j; acks = j.acks ?? {}; if (!open.size && !Object.keys(acks).length) open.add(j.recommend.first); $('#models-said').textContent = ''; draw(); }
  catch (e) { $('#models-said').textContent = `Haus couldn't load the list of AIs: ${e.message}`; }
}
load();
// Haus was started again, or the page came back: read the cards again (a card read in another window shows here too).
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
