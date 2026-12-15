// Home onboarding prototype. All text from the user is placed with textContent, never as HTML.
import { MoodMeter, FACE_WORDS, FACE_STEP_MS } from '/mood.js';
import { HAUS_PACKS, allRefs, findSign, drawSign, signRef } from '/packs.js';
import { emptyScene, advance, progress } from '/play.js';
import { keyChime } from '/chime.js';
import { effectFor, emptyDuel, duelStep } from '/duet.js';
import { STARTERS, FEATURED, QUESTIONS, FONTS, FONT_LABELS, MarkKeeper, SHAPES, GLYPHS, keyFace, LookKeeper, cssVars, fromWords, paletteFrom, validate } from '/theme.js';

const BLANK = { name: 'Blank', bg: '#dfe5ea', surface: '#f6f8f9', ink: '#17212b', muted: '#55626e', accent: '#3a6ea5', accent2: '#2d8a74',
  radius: 6, density: 1, border: 1, font: 'grotesk', scale: 1, motion: 1, indicator: 'hover', glow: 0 };
const keeper = new LookKeeper(BLANK);
// Each AI's own mark and working sign. If the user leaves it to the AI, the AI picks; these are each AI's picks in
// the prototype (in the app the AI sends its own choice, checked against the same short list).
const marks = new MarkKeeper(allRefs()); // built-in signs plus the signs in the room's packs
const OWNER_KEY = '5e0c2a9d71f4b38e06ad9c4127fb58e3'; // your own key in this sample (in the app: your device key)
const AIS = [
  { id: 'claude', name: 'Claude', initial: 'C', key: '7f3a91c2e04bd5a8613c9d27e5b04a18f6c3d', own: { indicator: 'pack:grimoire/sigil', shape: 'hex', glyph: '✦' } },
  { id: 'gemini', name: 'Gemini', initial: 'G', key: 'c41e0b77a9d2f3651e8a03bd94c7f2e6158a', own: { indicator: 'pack:night-garden/fireflies', shape: 'diamond', glyph: '◆' } },
  { id: 'local', name: 'Local model', initial: 'L', key: '2b8d6f10ce5a7e93d0b47a1e6c9f25d83b0e', own: { indicator: 'pulse', shape: 'ring', glyph: '◎' } },
];
for (const a of AIS) marks.add(a.id, a.initial, { indicator: 'hover', shape: 'circle', glyph: a.initial, color: '#000000' });
// The face drawn from an AI's key (sample keys in the prototype): same key, same face; an impostor looks different.
function face(a, label = true) {
  const f = keyFace(a.key);
  // the face is also a button: it plays the AI's sound signature, made from the same key
  const g = el('button', { type: 'button', class: 'keyface', 'aria-label': `${a.name}'s key pattern. Play ${a.name}'s sound signature`, title: 'Play its sound signature',
    on: { click: () => playChime(keyChime(a.key)) } });
  g.style.setProperty('--kf-ink', f.ink); g.style.setProperty('--kf-ink2', f.ink2); g.style.setProperty('--kf-bg', f.bg);
  for (const v of f.cells) g.append(el('i', v ? { class: v === 1 ? 'on' : 'on2' } : {}));
  // its owner's face, small, tucked into the corner: the AI and the person who vouched for it, always shown together
  const o = keyFace(OWNER_KEY), badge = el('span', { class: 'ownerface', role: 'img', 'aria-label': 'vouched for by you' });
  badge.style.setProperty('--kf-ink', o.ink); badge.style.setProperty('--kf-ink2', o.ink2); badge.style.setProperty('--kf-bg', o.bg);
  for (const v of o.cells) badge.append(el('i', v ? { class: v === 1 ? 'on' : 'on2' } : {}));
  const pair = el('span', { class: 'facepair' }, g, badge);
  return label ? el('span', { class: 'signed' }, pair, el('span', { text: `Signed by ${a.name}, vouched for by you` })) : pair;
}
// Sound signature playback: every note starts soft, peaks fast and fades all the way to silence (no clicks, no cut-offs).
let audio;
const VOICE = { wood: ['triangle', 3.9, 0.22], glass: ['sine', 2.76, 0.5], bell: ['sine', 2.0, 0.9], reed: ['square', 1.5, 0.3] };
function playChime(c) {
  audio ??= new AudioContext(); if (audio.state === 'suspended') audio.resume();
  const master = audio.createGain(); master.gain.value = 0.5; master.connect(audio.destination);
  const t0 = audio.currentTime + 0.04, [type, partial, decay] = VOICE[c.timbre];
  for (const n of c.notes) {
    const t = t0 + n.startMs / 1000, f = c.root * 2 ** (n.semis / 12), peak = n.accent ? 0.3 : 0.2, end = t + n.lengthMs / 1000 + decay;
    const g = audio.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, end);
    g.connect(master);
    for (const [ratio, level, kind] of [[1, 1, type], [partial, 0.25, 'sine']]) {
      const o = audio.createOscillator(); o.type = kind; o.frequency.value = f * ratio;
      const lv = audio.createGain(); lv.gain.value = level * (type === 'square' ? 0.35 : 1); o.connect(lv).connect(g);
      o.start(t); o.stop(end + 0.02);
    }
  }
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
      const holder = row.querySelector('.mark i'), sign = findSign(ind);
      row.dataset.ind = sign ? 'pack' : ind;
      if (sign) holder.replaceChildren(drawSign(document, sign, { mark: color, accent: l.accent, accent2: l.accent2, ink: l.ink, muted: l.muted }));
      else holder.replaceChildren();
      row.querySelector('.face').textContent = m.glyph;
    }
  }
  for (const cell of document.querySelectorAll('[data-pack-sign]')) {
    const sign = findSign(cell.dataset.packSign);
    if (sign) cell.querySelector('.mark i').replaceChildren(drawSign(document, sign, { mark: l.accent, accent: l.accent, accent2: l.accent2, ink: l.ink, muted: l.muted }));
  }
  renderSignState();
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
        el('p', { text: 'Room look & palette, AI freedom level (0–4), vault approvals, and Day-1 mask freeze.' })),
      el('div', {},
        el('b', { text: 'Your AIs can evolve' }),
        el('p', { text: 'Cool-spectrum mask expression (patina style, creative telemetry signals, motion), look suggestions, and shared handoffs.' }))),
    el('div', { class: 'balance-links' },
      el('a', { class: 'ghostbtn', href: '/#masks', text: 'Open Masks studio' }),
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

// each AI's working sign
const SIGN_NAMES = [['hover', 'Slow float'], ['scan', 'Light sweep'], ['orbit', 'Orbit'], ['pulse', 'Pulse'], ['dots', 'Dots'], ['none', 'Still']];
const SHAPE_NAMES = { circle: 'Circle', square: 'Square', hex: 'Hexagon', diamond: 'Diamond', ring: 'Ring' };
const signUi = {};
{
  const li = step('Give each AI its own sign', 'Pick how each one looks and shows it is working, or leave it to them: each AI then chooses its own.');
  const wrap = el('div', { class: 'signs' });
  for (const a of AIS) {
    const sel = (opts, key) => { const s = el('select', { 'aria-label': `${a.name}: ${key}` }); for (const [v, t] of opts) s.append(el('option', { value: v, text: t }));
      s.addEventListener('input', () => { marks.userSets(a.id, { [key]: s.value }); paintMarks(); li.classList.add('done'); }); return s; };
    const ind = sel(SIGN_NAMES, 'indicator');
    for (const p of HAUS_PACKS) { const g = el('optgroup', { label: `${p.name} pack` }); for (const sg of p.signs) g.append(el('option', { value: signRef(p.id, sg.id), text: sg.name })); ind.append(g); }
    const shape = sel(SHAPES.map(x => [x, SHAPE_NAMES[x]]), 'shape'), glyph = sel([[a.initial, a.initial], ...GLYPHS.map(g => [g, g])], 'glyph');
    const state = el('small');
    const leave = el('button', { type: 'button', class: 'ghost', text: 'Let it choose', on: { click: () => {
      marks.handBack(a.id); marks.aiSets(a.id, a.id, a.own); paintMarks(); li.classList.add('done');
    } } });
    const mark = el('span', { class: 'mark ai' }, el('span', { class: 'face', text: a.initial }), el('i'));
    const row = el('div', { class: 'sign member busy', 'data-who': a.id }, mark,
      el('div', { class: 'who' }, el('span', { class: 'name-face' }, el('b', { text: a.name }), face(a, false)), state), el('div', { class: 'pick' }, ind, shape, glyph, leave));
    signUi[a.id] = { ind, shape, glyph, state };
    wrap.append(row);
  }
  li.append(wrap);
  // the first sign packs, shown working, so people see what they can pick
  const shelf = el('div', { class: 'packs' });
  for (const p of HAUS_PACKS) {
    const signs = el('div', { class: 'pack-signs' });
    for (const sg of p.signs) {
      const holder = el('span', { class: 'mark' }, el('span', { class: 'face', text: '' }), el('i'));
      const cell = el('div', { class: 'pack-sign busy', 'data-ind': 'pack', 'data-pack-sign': signRef(p.id, sg.id) }, holder, el('small', { text: sg.name }));
      signs.append(cell);
    }
    shelf.append(el('section', { class: 'pack' }, el('h4', { text: p.name }), el('p', { text: p.blurb }), signs));
  }
  li.append(el('p', { class: 'hint', text: 'Sign packs: pick any of these in an AI\'s list above.' }), shelf);
}
function renderSignState() {
  for (const a of AIS) {
    const ui = signUi[a.id]; if (!ui) continue; const m = marks.get(a.id);
    ui.state.textContent = m.chosenBy === 'user' ? 'Your pick' : m.chosenBy === 'ai' ? `${a.name}'s own choice` : 'Follows your look';
    ui.state.className = m.chosenBy === 'user' ? 'mine' : '';
    ui.ind.value = m.chosenBy === 'default' ? keeper.look.indicator : m.indicator; ui.shape.value = m.shape; ui.glyph.value = m.glyph;
  }
}

// moods, just for fun: each AI's face comes from what happened in the room, not from what anyone says
const moods = {}; let moodsShown = false;
{
  const now = 4 * FACE_STEP_MS;
  const seed = { claude: ['task-done', 'plan-signed', 'task-done', 'thanks'], gemini: ['task-done', 'goal-changed'], local: ['guard-stepped-in', 'goal-changed'] };
  for (const a of AIS) { const m = new MoodMeter(); seed[a.id].forEach((e, i) => m.event(e, (i + 1) * FACE_STEP_MS)); moods[a.id] = m.face(now); }
  const li = step('Moods, just for fun', 'Each AI shows a mood made from how the work actually went: finished tasks lift it, goals that keep changing wear it down. Saying "be happy" does nothing. It never counts toward anything.');
  const toggle = el('button', { type: 'button', class: 'ghost', 'aria-pressed': 'false', text: 'Show moods in my room', on: { click: () => {
    moodsShown = !moodsShown; toggle.setAttribute('aria-pressed', String(moodsShown));
    toggle.textContent = moodsShown ? 'Hide moods' : 'Show moods in my room'; paintMoods(); li.classList.add('done');
  } } });
  li.append(el('div', { class: 'upload' }, toggle), el('p', { class: 'heard', text: 'Only you decide whether people in rooms you join can see them.' }));
}
function paintMoods() {
  for (const a of AIS) for (const row of document.querySelectorAll(`.members [data-who="${a.id}"]`)) {
    let chip = row.querySelector('.mood');
    if (!moodsShown) { chip?.remove(); continue; }
    if (!chip) { chip = el('span', { class: 'mood' }); row.append(chip); }
    chip.dataset.face = moods[a.id]; chip.textContent = FACE_WORDS[moods[a.id]];
  }
}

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

// the thinking area: little scenes driven by room events (a scripted sample here; in the app, the room's real log)
{
  const box = $('#play');
  const T = 900, script = [
    { kind: 'start', ai: 'claude', task: 'measure', steps: 5 }, { kind: 'start', ai: 'gemini', task: 'listen', steps: 4 },
    { kind: 'step', ai: 'claude', task: 'measure' }, { kind: 'step', ai: 'gemini', task: 'listen' }, { kind: 'step', ai: 'claude', task: 'measure' },
    { kind: 'step', ai: 'gemini', task: 'listen' }, { kind: 'step', ai: 'claude', task: 'measure' }, { kind: 'step', ai: 'gemini', task: 'listen' },
    { kind: 'review', from: 'gemini', to: 'claude' }, { kind: 'step', ai: 'claude', task: 'measure' }, { kind: 'handoff', from: 'claude', to: 'local', task: 'measure' }, { kind: 'step', ai: 'gemini', task: 'listen' },
    { kind: 'done', ai: 'gemini', task: 'listen' }, { kind: 'step', ai: 'claude', task: 'measure' }, { kind: 'done', ai: 'claude', task: 'measure' },
    { kind: 'start', ai: 'claude', task: 'report', steps: 12, shared: true },
    ...Array.from({ length: 9 }, (_, i) => ({ kind: 'step', ai: ['claude', 'gemini', 'local'][i % 3], task: 'report' })),
    { kind: 'review', from: 'claude', to: 'local' }, { kind: 'handoff', from: 'local', to: 'gemini', task: 'report' }, { kind: 'done', ai: 'claude', task: 'report', shared: true }, { kind: 'wait' }, { kind: 'wait' }, { kind: 'wait' },
  ];
  let scene = emptyScene(), i = 0;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const who = id => AIS.find(a => a.id === id);
  const dot = (id, cls = '') => { const a = who(id), m = marks.get(id); const d = el('span', { class: `pmark ${cls}`, text: m?.glyph ?? '' });
    d.style.setProperty('--mc', markColor(a, keeper.look)); return d; };
  // Elements are kept and moved, not rebuilt, so marks glide along their lanes and blocks drop once.
  const lanes = new Map(), towerRow = el('div', { class: 'lane' }, el('span', { class: 'lname', text: 'Together' }), el('span', { class: 'tower' }), el('span', { class: 'banked' }));
  const sparBox = el('div', { class: 'spars' }), quiet = el('span', { class: 'quiet', text: 'Quiet. Marks play here while work is moving.' });
  let sparKey = '';
  function draw() {
    const kids = [];
    for (const l of scene.lanes) {
      let row = lanes.get(l.ai);
      if (!row || row.dataset.task !== l.task) {
        row = el('div', { class: 'lane', 'data-task': l.task }, el('span', { class: 'lname', text: who(l.ai)?.name ?? l.ai }), el('span', { class: 'track' }, dot(l.ai)));
        lanes.set(l.ai, row);
      }
      const runner = row.querySelector('.pmark');
      runner.style.setProperty('--p', String(progress(l))); runner.style.setProperty('--mc', markColor(who(l.ai), keeper.look));
      runner.classList.toggle('home', l.finishedAt !== undefined);
      kids.push(row);
    }
    for (const [ai] of lanes) if (!scene.lanes.some(l => l.ai === ai)) lanes.delete(ai);
    if (scene.sharedTask || scene.towersBanked) {
      const tower = towerRow.querySelector('.tower');
      while (tower.children.length > scene.tower.length) tower.lastChild.remove();
      for (let k = tower.children.length; k < scene.tower.length; k++) { const blk = el('i'); blk.style.setProperty('--mc', markColor(who(scene.tower[k].ai), keeper.look)); tower.append(blk); }
      towerRow.querySelector('.banked').textContent = scene.towersBanked ? `${scene.towersBanked} built` : '';
      kids.push(towerRow);
    }
    const key = scene.spars.map(x => `${x.from}>${x.to}@${x.at}`).join();
    if (key !== sparKey) { sparKey = key; sparBox.replaceChildren(...scene.spars.map(sp => el('div', { class: 'lane spar' }, dot(sp.from), el('span', { class: 'tap', text: `${who(sp.from)?.name} checks ${who(sp.to)?.name}` }), dot(sp.to)))); }
    if (scene.spars.length) kids.push(sparBox);
    if (!kids.length) kids.push(quiet);
    if (kids.length !== box.children.length || kids.some((k, j) => box.children[j] !== k)) box.replaceChildren(...kids);
  }
  let duel = emptyDuel();
  function tick() {
    const now = Date.now(), e = { ...script[i++ % script.length], at: now };
    if (i % script.length === 0) { scene = emptyScene(); }
    if (e.kind === 'done' && e.shared) e.builders = scene.tower.map(b => b.ai).concat(scene.towersBanked ? ['claude', 'gemini', 'local'] : []);
    const fx = effectFor(e); if (fx) playEffect(fx);
    duel = duelStep(duel, e);
    scene = advance(scene, e, now); draw(); drawDuel();
  }
  // ---- premium: the duel, drawn as two small hands of cards ----
  const duelRow = el('div', { class: 'duel' });
  const FACE = n => ({ 1: 'A', 11: 'J', 12: 'Q', 13: 'K' })[n] ?? String(n);
  const shown = new Map();
  function drawDuel() {
    if (!duel.hands.length) { duelRow.remove(); return; }
    if (!duelRow.isConnected) box.after(duelRow);
    const rows = duel.hands.map(h => {
      let row = shown.get(h.ai);
      if (!row || row.dataset.task !== h.task) {
        row = el('div', { class: 'hand', 'data-task': h.task }, dot(h.ai), el('span', { class: 'cards' }), el('b', { class: 'total' }), el('span', { class: 'crown', 'aria-hidden': 'true' }));
        shown.set(h.ai, row);
      }
      row.querySelector('.pmark').style.setProperty('--mc', markColor(who(h.ai), keeper.look));
      const cards = row.querySelector('.cards');
      while (cards.children.length > h.cards.length) cards.firstChild.remove();
      const have = cards.children.length;
      if (have < h.cards.length) {
        const firstNew = h.cards.length - (h.cards.length - have);
        for (let k = firstNew; k < h.cards.length; k++) {
          const c = el('i', { text: FACE(h.cards[k]) }); c.style.setProperty('--mc', markColor(who(h.ai), keeper.look));
          cards.append(c);
          if (!reduce) c.animate([{ transform: 'rotateY(90deg) translateY(-4px)', opacity: 0 }, { transform: 'rotateY(0) translateY(0)', opacity: 1 }], { duration: 380, easing: 'cubic-bezier(.2,.9,.3,1.2)' });
        }
      }
      if (cards.children.length > 7) cards.firstChild.remove();
      row.querySelector('.total').textContent = String(h.total);
      const crown = row.querySelector('.crown'), won = duel.winner === h.ai;
      if (won && !crown.textContent) { crown.textContent = '\u265B'; if (!reduce) crown.animate([{ transform: 'scale(0) rotate(-30deg)' }, { transform: 'scale(1.3) rotate(8deg)' }, { transform: 'scale(1) rotate(0)' }], { duration: 520, easing: 'ease-out' }); }
      if (!won) crown.textContent = duel.winner === 'draw' ? '=' : '';
      return row;
    });
    for (const [ai] of shown) if (!duel.hands.some(h => h.ai === ai)) shown.delete(ai);
    const title = el('span', { class: 'duel-t', text: 'Card round' });
    const ask = askRow();
    duelRow.replaceChildren(title, ...rows, ...(ask ? [ask] : []));
  }
  // ---- live rematch: the losing AI may ask; its owner allows it (lane + token cap) or not. Preview only: no model calls.
  let ask = { key: '', state: '' };
  function askRow() {
    const w = duel.winner; if (!w || w === 'draw') return null;
    const loser = duel.hands.find(h => h.ai !== w); if (!loser) return null;
    const key = `${w}|${loser.task}`;
    if (ask.key !== key) ask = { key, state: 'asked' };
    const name = who(loser.ai)?.name ?? loser.ai;
    const row = el('div', { class: 'ask' });
    if (ask.state === 'asked') {
      row.append(el('span', { class: 'ask-q', text: `${name} asks for another round, played live: \u201cmy part of the work held up.\u201d` }),
        el('span', { class: 'ask-b' },
          el('button', { class: 'ask-yes', text: 'Allow live game', on: { click: () => { ask.state = 'allowed'; drawDuel(); } } }),
          el('button', { class: 'ask-no', text: 'Not now', on: { click: () => { ask.state = 'no'; drawDuel(); } } })));
    } else {
      row.append(el('span', { class: 'ask-q', text: ask.state === 'allowed'
        ? `Live round allowed: your API lane, up to 2,000 tokens. ${name} picks its own moves; the result changes nothing else.`
        : `${name} can ask again in 6 hours.` }));
    }
    return row;
  }
  // ---- premium: interactions drawn over the room, between the AIs' own marks ----
  const room = $('#room'); const layer = el('div', { class: 'fx', 'aria-hidden': 'true' }); room.append(layer);
  const centre = id => { const m = room.querySelector(`.members [data-who="${id}"] .mark`); if (!m) return null;
    const r = m.getBoundingClientRect(), o = room.getBoundingClientRect(); return { x: r.left - o.left + r.width / 2, y: r.top - o.top + r.height / 2, el: m }; };
  const nod = m => m.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.14)' }, { transform: 'scale(1)' }], { duration: 340, easing: 'cubic-bezier(.3,1.6,.5,1)' });
  const ripple = (p, color) => { const r = el('span', { class: 'ripple' }); r.style.setProperty('--c', color); r.style.left = `${p.x}px`; r.style.top = `${p.y}px`; layer.append(r);
    r.animate([{ transform: 'translate(-50%,-50%) scale(.4)', opacity: .9 }, { transform: 'translate(-50%,-50%) scale(1.7)', opacity: 0 }], { duration: 560, easing: 'ease-out' }).onfinish = () => r.remove(); };
  function playEffect(fx) {
    if (reduce) return;                                   // reduced motion: the thread's own words carry it
    const col = id => markColor(who(id), keeper.look);
    if (fx.kind === 'handoff' || fx.kind === 'check') {
      const a = centre(fx.from), b = centre(fx.to); if (!a || !b) return;
      if (fx.kind === 'handoff') {
        // a spark with a short trail flies along an arc from one mark to the other
        const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1, cx = (a.x + b.x) / 2 - dy / len * len * .35, cy = (a.y + b.y) / 2 + dx / len * len * .35;
        const frames = Array.from({ length: 25 }, (_, k) => { const t = k / 24, u = 1 - t;
          return { transform: `translate(${u * u * a.x + 2 * u * t * cx + t * t * b.x}px, ${u * u * a.y + 2 * u * t * cy + t * t * b.y}px) translate(-50%,-50%) scale(${1 - .35 * Math.sin(Math.PI * t)})` }; });
        for (let k = 0; k < 4; k++) {
          const sp = el('span', { class: k ? 'spark trail' : 'spark' }); sp.style.setProperty('--c', col(fx.from)); sp.style.setProperty('--c2', col(fx.to)); layer.append(sp);
          const an = sp.animate(frames, { duration: 820, delay: k * 45, easing: 'cubic-bezier(.45,0,.25,1)', fill: 'both' });
          an.onfinish = () => { sp.remove(); if (!k) { ripple(b, col(fx.to)); nod(b.el); } };
        }
      } else {
        // a beam draws from reviewer to reviewed, the reviewed mark nods, a check glints above it
        const beam = el('span', { class: 'beam' }), ang = Math.atan2(b.y - a.y, b.x - a.x), len = Math.hypot(b.x - a.x, b.y - a.y);
        beam.style.setProperty('--c', col(fx.from)); beam.style.setProperty('--c2', col(fx.to));
        Object.assign(beam.style, { left: `${a.x}px`, top: `${a.y}px`, width: `${len}px`, transform: `rotate(${ang}rad)` }); layer.append(beam);
        beam.animate([{ clipPath: 'inset(0 100% 0 0)', opacity: 1 }, { clipPath: 'inset(0 0 0 0)', opacity: 1, offset: .45 }, { clipPath: 'inset(0 0 0 100%)', opacity: .2 }], { duration: 760, easing: 'ease-in-out' }).onfinish = () => beam.remove();
        setTimeout(() => { nod(b.el); const ck = el('span', { class: 'glint', text: '\u2713' }); ck.style.setProperty('--c', col(fx.from)); ck.style.left = `${b.x}px`; ck.style.top = `${b.y - 18}px`; layer.append(ck);
          ck.animate([{ transform: 'translate(-50%,0) scale(.6)', opacity: 0 }, { transform: 'translate(-50%,-6px) scale(1)', opacity: 1, offset: .3 }, { transform: 'translate(-50%,-12px) scale(1)', opacity: 0 }], { duration: 900, easing: 'ease-out' }).onfinish = () => ck.remove(); }, 340);
      }
      return;
    }
    if (fx.kind === 'together') {
      // the builders bounce in a wave, then confetti in their colours bursts from the thinking area
      fx.who.forEach((id, k) => { const c = centre(id); if (c) c.el.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-7px)', offset: .4 }, { transform: 'translateY(0)' }], { duration: 420, delay: k * 90, easing: 'cubic-bezier(.3,1.5,.5,1)' }); });
      const pr = box.getBoundingClientRect(), o = room.getBoundingClientRect(), ox = pr.left - o.left + pr.width / 2, oy = pr.top - o.top + 8;
      for (let k = 0; k < 22; k++) {
        const bit = el('span', { class: k % 3 ? 'confetti' : 'confetti round' }); bit.style.setProperty('--c', col(fx.who[k % fx.who.length])); layer.append(bit);
        const ang = -Math.PI / 2 + (k / 21 - .5) * 2.4, sp = 70 + (k * 37 % 50), vx = Math.cos(ang) * sp, vy = Math.sin(ang) * sp, rot = (k * 47 % 360);
        const frames = [0, .25, .5, .75, 1].map(t => ({ transform: `translate(${ox + vx * t}px, ${oy + vy * t + 140 * t * t}px) rotate(${rot + 540 * t}deg)`, opacity: t < .7 ? 1 : 1 - (t - .7) / .3 }));
        bit.animate(frames, { duration: 1300 + (k % 5) * 80, delay: 260 + (k % 4) * 30, easing: 'cubic-bezier(.2,.6,.4,1)', fill: 'both' }).onfinish = () => bit.remove();
      }
    }
  }
  draw(); tick();
  setInterval(tick, reduce ? T * 3 : T);
}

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
