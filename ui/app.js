// Home onboarding prototype. All text from the user is placed with textContent, never as HTML.
import { STARTERS, QUESTIONS, FONTS, FONT_LABELS, LookKeeper, cssVars, fromWords, paletteFrom, validate } from '/theme.js';

const BLANK = { name: 'Blank', bg: '#dfe5ea', surface: '#f6f8f9', ink: '#17212b', muted: '#55626e', accent: '#3a6ea5', accent2: '#2d8a74',
  radius: 6, density: 1, border: 1, font: 'grotesk', scale: 1, motion: 1, indicator: 'hover', glow: 0 };
const keeper = new LookKeeper(BLANK);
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
  $('#room').dataset.ind = l.indicator;
  $('#undo').disabled = false;
  syncTailor(l);
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.content = l.bg;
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
  for (const s of STARTERS) {
    const sw = el('div', { class: 'swatch', 'aria-hidden': 'true' }, el('i'), el('i'), el('i'));
    const [a, b, c] = sw.children; a.style.background = s.bg; b.style.background = s.accent; c.style.background = s.accent2;
    const card = el('button', { type: 'button', class: 'card look', 'aria-pressed': 'false', on: { click: () => {
      for (const x of wrap.children) x.setAttribute('aria-pressed', String(x === card));
      const { name, ...rest } = s; change({ ...rest, name }); li.classList.add('done');
    } } }, sw, el('div', { class: 'meta' }, el('b', { text: s.name }), el('span', { text: `${FONT_LABELS[s.font]} type, ${['calm', 'balanced', 'dense'][s.density]}` })));
    card.style.background = s.surface; card.style.color = s.ink; card.style.fontFamily = FONTS[s.font];
    for (const [k, v] of [['--muted', s.muted], ['--accent', s.accent], ['--line', s.surface === s.bg ? s.muted : s.bg]]) card.style.setProperty(k, v);
    wrap.append(card);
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
  li.append(wrap, el('div', { class: 'upload' }, el('label', { for: 'pic', class: 'ghost-label' },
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
  const ind = el('select'); for (const [v, t] of [['hover', 'Slow float'], ['scan', 'Light sweep'], ['orbit', 'Orbit'], ['pulse', 'Pulse'], ['dots', 'Dots'], ['none', 'Still']]) ind.append(el('option', { value: v, text: t }));
  add('indicator', 'Working sign', ind);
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
    else { paint(); out.textContent = r === 'applied-and-told' ? `Claude changed your look: ${idea.why}` : 'Claude adjusted your look.'; }
  };
  li.append(grp, el('div', { class: 'upload' }, el('button', { type: 'button', class: 'ghost', text: 'Try a suggestion from Claude', on: { click: tryIt } })), out);
}

{
  const li = step('Open your starting thread', null);
  li.append(el('button', { type: 'button', class: 'solid finish', text: 'Open my starting thread', on: { click: () => {
    li.classList.add('done');
    const l = keeper.look;
    const p = el('p', { class: 'done-msg', text: `Saved as your look${l.name && l.name !== 'Blank' ? ` (from ${l.name})` : ''}. Change it any time from the settings, or ask any of your AIs.` });
    li.append(p);
  } } }));
}

function renderSuggestions() {
  const ul = $('#suggestions'); ul.replaceChildren();
  keeper.suggestions.forEach((s, i) => {
    const what = Object.keys(s.patch).join(', ') || 'nothing (already like this)';
    ul.append(el('li', {}, el('b', { text: `${s.from} suggests: ` }), el('span', { text: s.why }),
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
