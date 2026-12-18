// Home onboarding prototype. All text from the user is placed with textContent, never as HTML.
import { STARTERS, FEATURED, QUESTIONS, FONTS, FONT_LABELS, MarkKeeper, SHAPES, GLYPHS, keyFace, LookKeeper, cssVars, fromWords, paletteFrom, validate } from '/theme.js';

const BLANK = { name: 'Blank', bg: '#dfe5ea', surface: '#f6f8f9', ink: '#17212b', muted: '#55626e', accent: '#3a6ea5', accent2: '#2d8a74',
  radius: 6, density: 1, border: 1, font: 'grotesk', scale: 1, motion: 1, indicator: 'hover', glow: 0 };
const keeper = new LookKeeper(BLANK);
// Each sample AI's mark in the preview: its initial and the working sign from your look (v0.3.5: AIs are tools, not
// characters, so an AI never picks its own sign, mood or play here).
const marks = new MarkKeeper();
const OWNER_KEY = '5e0c2a9d71f4b38e06ad9c4127fb58e3'; // your own key in this sample (in the app: your device key)
const AIS = [
  { id: 'claude', name: 'Claude', initial: 'C', key: '7f3a91c2e04bd5a8613c9d27e5b04a18f6c3d' },
  { id: 'gemini', name: 'Gemini', initial: 'G', key: 'c41e0b77a9d2f3651e8a03bd94c7f2e6158a' },
  { id: 'local', name: 'Local model', initial: 'L', key: '2b8d6f10ce5a7e93d0b47a1e6c9f25d83b0e' },
];
for (const a of AIS) marks.add(a.id, a.initial, { indicator: 'hover', shape: 'circle', glyph: a.initial, color: '#000000' });
// The face drawn from an AI's key (sample keys in the prototype): same key, same face; an impostor looks different.
function face(a, label = true) {
  const f = keyFace(a.key);
  const g = el('span', { class: 'keyface', role: 'img', 'aria-label': `${a.name}'s key pattern` });
  g.style.setProperty('--kf-ink', f.ink); g.style.setProperty('--kf-ink2', f.ink2); g.style.setProperty('--kf-bg', f.bg);
  for (const v of f.cells) g.append(el('i', v ? { class: v === 1 ? 'on' : 'on2' } : {}));
  // its owner's face, small, tucked into the corner: the AI and the person who vouched for it, always shown together
  const o = keyFace(OWNER_KEY), badge = el('span', { class: 'ownerface', role: 'img', 'aria-label': 'vouched for by you' });
  badge.style.setProperty('--kf-ink', o.ink); badge.style.setProperty('--kf-ink2', o.ink2); badge.style.setProperty('--kf-bg', o.bg);
  for (const v of o.cells) badge.append(el('i', v ? { class: v === 1 ? 'on' : 'on2' } : {}));
  const pair = el('span', { class: 'facepair' }, g, badge);
  return label ? el('span', { class: 'signed' }, pair, el('span', { text: `Signed by ${a.name}, vouched for by you` })) : pair;
}
const markColor = (a, l) => ({ claude: l.accent, gemini: l.accent2, local: l.muted })[a?.id] ?? l.muted;
function paintMarks() {
  const l = keeper.look;
  for (const a of AIS) {
    const m = marks.get(a.id);
    const ind = m.chosenBy === 'default' ? l.indicator : m.indicator;
    const color = m.chosenBy === 'default' || m.color === '#000000' ? markColor(a, l) : m.color;
    for (const row of document.querySelectorAll(`[data-who="${a.id}"]`)) {
      row.dataset.shape = m.shape;
      row.querySelector('.mark').style.setProperty('--mc', color);
      row.dataset.ind = ind;
      row.querySelector('.face').textContent = m.glyph;
    }
  }
}
let aiLevel = 1;
const $ = (s, el = document) => el.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'text') e.textContent = v; else if (k === 'on') for (const [ev, f] of Object.entries(v)) e.addEventListener(ev, f);
    else if (v !== undefined && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids) if (c) e.append(c);
  return e;
};

function paint() {
  const l = keeper.look;
  for (const [k, v] of Object.entries(cssVars(l))) document.documentElement.style.setProperty(k, v);
  paintMarks();
  $('#undo').disabled = false;
  syncTailor(l);
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.content = l.bg;
  if (carry) { clearTimeout(carryTimer); carryTimer = setTimeout(saveLook, CARRY_MS); }
}

// The look is carried into your room: each change is saved to this computer's Home (when the local service is there).
const CARRY_MS = 400;
let carry = false, carryTimer = 0, csrf = '', roomControl = 0;
const ROOM_LEVELS = ['Ask me first', 'Suggest', 'Act and tell me', 'Free in my space', 'Full freedom'];
const setSaveState = (text) => { const s = $('#save-state'); if (s) s.textContent = text; };
function _readLocalTok() {
  try {
    const m = /^#s=([a-f0-9]{48,64})$/.exec(location.hash || '');
    if (m) { localStorage.setItem('haus_local_token', m[1]); history.replaceState(null, '', location.pathname + location.search); return m[1]; }
    return localStorage.getItem('haus_local_token') || '';
  } catch { return ''; }
}
const _localTok = _readLocalTok();

async function saveLook() {
  if (!carry) return;
  setSaveState('· saving…');
  try {
    const r = await fetch('/api/look', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(_localTok ? { 'x-haus-session': _localTok } : {}), ...(csrf ? { 'x-haus-csrf': csrf } : {}) },
      body: JSON.stringify({ look: keeper.look }),
    });
    setSaveState(r.ok ? '· saved to Home' : '· save failed');
  } catch {
    setSaveState('· offline');
  }
}

function drawBalance() {
  const box = $('#balance-card');
  if (!box) return;
  const lvlName = ROOM_LEVELS[roomControl] ?? `Level ${roomControl}`;
  box.replaceChildren(
    el('div', { class: 'balance-head' },
      el('strong', { text: 'You vs Your AI — ground-up customization' }),
      el('span', { class: 'balance-pill', text: carry ? `Freedom: Level ${roomControl} (${lvlName})` : 'Preview mode' })),
    el('div', { class: 'balance-cols' },
      el('div', {},
        el('b', { text: 'You control' }),
        el('p', { text: 'Room look & palette, AI freedom level (0–4), vault approvals, and making each AI\'s mask.' })),
      el('div', {},
        el('b', { text: 'Your AIs can' }),
        el('p', { text: 'Suggest room looks and leave shared handoffs. Their masks are drawn from their keys; only the status marks on them change.' }))),
    el('div', { class: 'balance-links' },
      el('a', { class: 'ghostbtn', href: '/#masks', text: 'Open Masks' }),
      el('a', { class: 'ghostbtn', href: '/#permissions', text: 'Tune AI freedom & permissions' })));
}

function change(patch) { keeper.set(patch); paint(); }

// ---- steps ----
const steps = $('#steps');
function step(title, note, ...body) {
  const li = el('li', { class: 'step' }, el('h2', { text: title }), note ? el('p', { class: 'note', text: note }) : null, ...body);
  steps.append(li);
  return li;
}
function cardGroup(choices, onPick, label) {
  const wrap = el('div', { class: 'cards', role: 'group', 'aria-label': label });
  for (const c of choices) {
    const b = el('button', { type: 'button', class: 'card', 'aria-pressed': 'false', on: { click: () => {
      for (const x of wrap.children) x.setAttribute('aria-pressed', String(x === b));
      onPick(c);
    } } }, el('b', { text: c.label }), el('span', { text: c.hint }));
    wrap.append(b);
  }
  return wrap;
}
// Your own words, when used, become the decision: the box is marked chosen, the cards are unmarked, and the words
// you typed are shown as the answer. Tapping a card afterwards moves the decision back to that card.
function ownWords(li, placeholder, cards) {
  const id = 'w' + Math.random().toString(36).slice(2, 8);
  const input = el('input', { id, type: 'text', maxlength: '300', placeholder, autocomplete: 'off' });
  const heard = el('p', { class: 'heard', 'aria-live': 'polite' });
  const go = () => {
    const patch = fromWords(input.value);
    const keys = Object.keys(patch);
    if (keys.length === 0) { heard.textContent = 'Nothing I could turn into a look yet. Try words like dark, warm, minimal, round or neon.'; return; }
    change(patch);
    if (cards) for (const x of cards.children) x.setAttribute('aria-pressed', 'false');
    box.classList.add('chosen');
    chosen.replaceChildren(el('b', { text: 'Your answer' }), el('q', { text: input.value.trim().slice(0, 300) }));
    heard.textContent = 'Changed: ' + keys.join(', ') + '. Your own AI will read longer answers once it is connected.';
    li.classList.add('done');
  };
  input.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  const chosen = el('div', { class: 'chosen-words', 'aria-live': 'polite' });
  const box = el('div', { class: 'own-box' }, el('div', { class: 'own' }, el('label', { for: id, class: 'sr', text: 'Or say it in your own words' }), input,
    el('button', { type: 'button', class: 'ghost', text: 'Use my words', on: { click: go } })), chosen);
  if (cards) cards.addEventListener('click', e => { if (e.target.closest('.card')) { box.classList.remove('chosen'); chosen.replaceChildren(); } });
  li.append(box, heard);
}

for (const q of QUESTIONS) {
  const li = step(q.ask, null);
  const cards = cardGroup(q.choices, c => {
    let patch = c.patch;
    if (q.id === 'light' && c.id === 'any') patch = matchMedia('(prefers-color-scheme: dark)').matches ? QUESTIONS[0].choices[2].patch : QUESTIONS[0].choices[0].patch;
    change(patch); li.classList.add('done');
  }, q.ask);
  li.append(cards);
  ownWords(li, 'Or say it your way, e.g. "dark and calm, a bit of gold"', cards);
}

// starter looks, each card painted in its own colours
{
  const li = step('Start from a look', 'Each one is a starting point. Pick one and tailor it below, or use a picture you love.');
  const wrap = el('div', { class: 'cards', role: 'group', 'aria-label': 'Starter looks' });
  const more = el('div', { class: 'cards', role: 'group', 'aria-label': 'More looks' });
  for (const s of STARTERS) {
    const into = FEATURED.includes(s.name) ? wrap : more;
    const sw = el('div', { class: 'swatch', 'aria-hidden': 'true' }, el('i'), el('i'), el('i'));
    const [a, b, c] = sw.children; a.style.background = s.bg; b.style.background = s.accent; c.style.background = s.accent2;
    const card = el('button', { type: 'button', class: 'card look', 'aria-pressed': 'false', on: { click: () => {
      for (const x of [...wrap.children, ...more.children]) x.setAttribute('aria-pressed', String(x === card));
      const { name, ...rest } = s; change({ ...rest, name }); li.classList.add('done');
    } } }, sw, el('div', { class: 'meta' }, el('b', { text: s.name }), el('span', { text: `${FONT_LABELS[s.font]} type, ${['calm', 'balanced', 'dense'][s.density]}` })));
    card.style.background = s.surface; card.style.color = s.ink; card.style.fontFamily = FONTS[s.font];
    for (const [k, v] of [['--muted', s.muted], ['--accent', s.accent], ['--line', s.surface === s.bg ? s.muted : s.bg]]) card.style.setProperty(k, v);
    into.append(card);
  }
  const status = el('p', { class: 'heard', 'aria-live': 'polite' });
  const pic = el('input', { id: 'pic', type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', class: 'sr' });
  pic.addEventListener('change', async () => {
    const f = pic.files?.[0]; pic.value = '';
    if (!f) return;
    if (!/^image\/(png|jpeg|webp|gif)$/.test(f.type) || f.size > 20e6) { status.textContent = 'Use a PNG, JPEG, WebP or GIF under 20 MB.'; return; }
    try {
      const bmp = await createImageBitmap(f, { resizeWidth: 64, resizeHeight: 64 });
      const cv = new OffscreenCanvas(64, 64); const cx = cv.getContext('2d'); cx.drawImage(bmp, 0, 0);
      change(paletteFrom(cx.getImageData(0, 0, 64, 64).data)); li.classList.add('done');
      status.textContent = `Colours taken from ${f.name}. The picture stays on this computer; only its colours were used.`;
    } catch { status.textContent = 'That picture could not be read. Try another file.'; }
  });
  li.append(wrap, el('p', { class: 'more-label', text: 'More looks' }), more, el('div', { class: 'upload' }, el('label', { for: 'pic', class: 'ghost-label' },
    el('span', { class: 'ghostbtn', text: 'Use a picture you love' })), pic), status);
  $('.ghost-label', li).classList.add('ghost-wrap');
}

// tailor
const ctl = {};
{
  const li = step('Tailor it', 'Small changes, right away. Text colours adjust themselves so everything stays readable.');
  const grid = el('div', { class: 'tailor' });
  const add = (key, label, input) => { input.id = 't-' + key; ctl[key] = input; grid.append(el('label', { for: input.id, text: label }), input); };
  add('accent', 'Main colour', el('input', { type: 'color' }));
  add('accent2', 'Second colour', el('input', { type: 'color' }));
  add('scale', 'Text size', el('input', { type: 'range', min: '0.85', max: '1.35', step: '0.05' }));
  add('radius', 'Roundness', el('input', { type: 'range', min: '0', max: '22', step: '1' }));
  add('density', 'How much fits', el('input', { type: 'range', min: '0', max: '2', step: '1' }));
  add('glow', 'Glow', el('input', { type: 'range', min: '0', max: '1', step: '0.1' }));
  const font = el('select'); for (const k of Object.keys(FONTS)) font.append(el('option', { value: k, text: FONT_LABELS[k] }));
  add('font', 'Type', font);
  for (const [k, input] of Object.entries(ctl)) input.addEventListener('input', () => {
    const v = input.type === 'range' ? Number(input.value) : input.value; change({ [k]: v }); li.classList.add('done');
  });
  li.append(grid);
}
function syncTailor(l) { for (const [k, input] of Object.entries(ctl)) if (document.activeElement !== input) input.value = String(l[k]); }

// work files
{
  const li = step('Bring files to work on', 'Optional. They stay on this computer in your uploads. An AI that reads them can still read everything, but for the rest of that task it can only suggest changes for you to tap.');
  const list = el('ul', { class: 'files', 'aria-live': 'polite' });
  const inp = el('input', { id: 'work', type: 'file', multiple: true, class: 'sr' });
  inp.addEventListener('change', () => {
    for (const f of inp.files ?? []) {
      const name = f.name.replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(0, 80);
      list.append(el('li', {}, el('span', { text: 'uploads/' + name }), el('small', { text: `${Math.max(1, Math.round(f.size / 1024))} KB, untrusted until you say so` })));
    }
    inp.value = ''; li.classList.add('done');
  });
  li.append(el('div', { class: 'upload' }, el('label', { for: 'work', class: 'ghost-wrap' }, el('span', { class: 'ghostbtn', text: 'Add files' })), inp), list);
}

// AI and your look
{
  const li = step('How much may your AIs change your look?', 'This only covers how Home looks, never what it can do.');
  const levels = [
    { id: 0, label: 'Ask me first', hint: 'They ask before changing anything', patch: {} },
    { id: 1, label: 'Suggest', hint: 'Ideas wait for your tap', patch: {} },
    { id: 2, label: 'Change and tell me', hint: 'They change it and say what changed', patch: {} },
    { id: 3, label: 'Free in my space', hint: 'They adjust as they learn you', patch: {} },
  ];
  const grp = cardGroup(levels, c => { aiLevel = c.id; li.classList.add('done'); }, 'Control level for looks');
  grp.children[1].setAttribute('aria-pressed', 'true');
  const out = el('p', { class: 'heard', 'aria-live': 'polite' });
  const ideas = [
    { patch: { scale: 1.1, density: 0 }, why: 'You zoomed in three times today; bigger text and more space?' },
    { patch: { glow: 0.1, motion: 0 }, why: 'You work late; calmer, with less glow and no motion?' },
    { patch: { accent: '#ff00ff', ink: '#ff00ff', bogus: 'x' }, why: 'A wild one: checked and made readable before it is shown.' },
  ];
  let n = 0;
  const tryIt = () => {
    const idea = ideas[n++ % ideas.length];
    const r = keeper.propose('Claude', aiLevel, idea.patch, idea.why);
    if (r === 'suggested') { out.textContent = 'Claude left a suggestion next to the preview.'; renderSuggestions(); }
    else { paint(); out.replaceChildren(el('span', { text: r === 'applied-and-told' ? `Claude changed your look: ${idea.why} ` : 'Claude adjusted your look. ' }), face(AIS[0])); }
  };
  li.append(grp, el('div', { class: 'upload' }, el('button', { type: 'button', class: 'ghost', text: 'Try a suggestion from Claude', on: { click: tryIt } })), out);
}

{
  const li = step('Return to your Room', 'Your look saves automatically as you tweak it. Head back to the Room or jump straight to Masks and Permissions.');
  li.append(el('div', { class: 'upload' },
    el('button', { type: 'button', class: 'solid finish', text: 'Save & open my Room', on: { click: async () => {
      li.classList.add('done');
      if (carry) {
        clearTimeout(carryTimer);
        await saveLook();
        location.href = '/';
        return;
      }
      const l = keeper.look;
      const p = el('p', { class: 'done-msg', text: `Saved as your look${l.name && l.name !== 'Blank' ? ` (from ${l.name})` : ''}. Change it any time from Change the look, or ask any of your AIs.` });
      li.append(p);
    } } }),
    el('a', { class: 'ghostbtn', href: '/#masks', text: 'Open Masks' }),
    el('a', { class: 'ghostbtn', href: '/#permissions', text: 'Open Permissions' })));
}

function renderSuggestions() {
  const ul = $('#suggestions'); ul.replaceChildren();
  keeper.suggestions.forEach((s, i) => {
    const what = Object.keys(s.patch).join(', ') || 'nothing (already like this)';
    ul.append(el('li', {}, el('b', { text: `${s.from} suggests: ` }), el('span', { text: s.why }), face(AIS[0]),
      el('div', { class: 'told', text: 'Would change ' + what }),
      el('div', { class: 'row' },
        el('button', { type: 'button', class: 'solid', text: 'Apply', on: { click: () => { keeper.accept(i); paint(); renderSuggestions(); } } }),
        el('button', { type: 'button', class: 'ghost', text: 'Not now', on: { click: () => { keeper.dismiss(i); renderSuggestions(); } } }))));
  });
}

$('#undo').addEventListener('click', () => { if (keeper.undo()) paint(); });
paint();
$('#undo').disabled = true;
void validate;

// Start from the look your room already has (the preview page, opened as a file, has no Home to ask).
drawBalance();
fetch('/api/room', { headers: _localTok ? { 'x-haus-session': _localTok } : {} }).then(r => (r.ok ? r.json() : null)).then(j => {
  if (!j) return;
  if (typeof j.csrf === 'string') csrf = j.csrf;
  if (typeof j.control === 'number') roomControl = j.control;
  if (j.look) { keeper.set(j.look); paint(); }
  carry = true;
  setSaveState('· connected to Home');
  drawBalance();
}).catch(() => { });
