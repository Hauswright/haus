
// Inside the Haus window (shell/), a few lines differ: closing the window stops Haus, and updates come by installer.
if (window.__hausWindow) for (const n of document.querySelectorAll('.in-tab, .in-window')) n.hidden = n.classList.contains('in-tab');
// Home: the room where you and your own AIs talk. Everything anyone wrote is placed with textContent, never as HTML.
import { cssVars } from '/theme.js';
import { freezeMask, renderMaskView, deriveMaskDNA, formatTraceStamp, enforceRoomCollision, describeAiExpression, composeMaskFromWords, deriveSignatureName, buildAsyncOnboardingInvite } from '/masks.js';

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
const drafts = new Map();     // draft id -> the tasks (and plan) an AI drew out of a stretch of talk
const draftCards = new Map(); // draft id -> its card in the thread
let taints = [];              // AIs that have read tainted text: Haus's fact, shown on their cards
let control = 0, selfName = false, tips = [], autoLog = [], friction = [], frictionMax = 200, loaded = false, permsNow = null;
let personName = 'the person', replyTo = null;
const ONLINE_MS = 90000, HERE_REDRAW_MS = 30000, QUOTE_MAX = 140, REASON_MAX = 300, FORMERLY_MS = 30 * 86400000, FLASH_MS = 1600;
// How freely your AIs may act: the word for each level, and what it means in Haus as it is built today.
const CONTROL = ['ask me first', 'suggest', 'act and tell me', 'free in my space', 'full freedom'];
const LEVEL_MEANS = [
  'In Haus, your AIs ask before they act. They can still post, add tasks and keep notes here; every plan waits for your signature.',
  'In Haus, your AIs may bring ideas unasked. Every plan still waits for your signature.',
  'Tasks an AI drafts from your talk go on the board at once, and you are told. Plans still wait for your signature.',
  'The same, and your AIs are told they may arrange their own work freely. Plans still wait for your signature.',
  'Drafted tasks go on the board at once (undoable). Every AI plan in Haus still waits for your signature — Haus never signs a plan for you.',
];
const FULL = 4;
let currentLook = null, setupNow = null;
let paused = false, lastAi = null, lookKeys = [], retry = RETRY_MIN_MS, stream = null, timer = 0, first = true, quit = false, csrf = '';

const LOCAL_TOKEN_KEY = 'haus_local_token';
function readLocalToken() {
  try {
    const m = /^#s=([a-f0-9]{48,64})$/.exec(location.hash || '');
    if (m) {
      localStorage.setItem(LOCAL_TOKEN_KEY, m[1]);
      history.replaceState(null, '', location.pathname + location.search);
      return m[1];
    }
    return localStorage.getItem(LOCAL_TOKEN_KEY) || '';
  } catch { return ''; }
}
const localToken = readLocalToken();
function localHeaders(extra = {}) {
  return { ...(localToken ? { 'x-haus-session': localToken } : {}), ...extra };
}

async function api(path, body) {
  const headers = localHeaders(body === undefined ? {} : { 'content-type': 'application/json', ...(csrf ? { 'x-haus-csrf': csrf } : {}) });
  const r = await fetch(path, body === undefined ? { headers } : { method: 'POST', headers, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  // With a Home password, acts that give an AI more power ask for it again (outside review, 2026-12-17). Ask, then send
  // the same request once more with it; Cancel leaves everything as it was.
  if (r.status === 403 && j.code === 'password_required' && body !== undefined && typeof body === 'object' && !('password' in body)) {
    const pw = await askPassword(j.what);
    if (pw === null) throw Object.assign(new Error('Not done: it needs your Home password.'), { status: 403, data: j, cancelled: true });
    return api(path, { ...body, password: pw });
  }
  // Home password (#68): Home locked (Lock now, auto-lock): this tab goes to the lock page.
  if (r.status === 423 && j.code === 'home-locked') { window.hausLeaving = true; location.replace('/'); throw Object.assign(new Error('Home is locked.'), { status: 423, data: j }); }
  if (!r.ok) throw Object.assign(new Error(j.error || `Haus answered ${r.status}`), { status: r.status, data: j });
  return j;
}

// The Home password, asked again before an act that gives an AI more power. A modal dialog: the password goes only
// into the request that asked for it, never into the page's storage.
const STEP_UP_WHAT = { sign: 'sign this plan', level: 'raise how freely your AIs may act', resume: 'let your AIs back in', taint: 'clear this AI\'s outside-content mark',
  'recovery-key': 'make a new recovery key', 'ai-limit': 'raise this AI\'s limit', 'model-limit': 'raise this model\'s limit', 'legacy-key': 'allow the old shared key', 'setup-level': 'approve a setup that raises the level',
  'idle-limit': 'loosen the idle limit', 'self-name': 'let your AIs name themselves', 'claude-api': 'let Claude API spend more of your money', 'auto-lock': 'make Home lock itself later, or never',
  'mode-everyday': 'switch Haus to Everyday mode', extra: 'allow an add-on in Institution mode' };
window.hausAskPassword = (what) => askPassword(what);
function askPassword(what) {
  return new Promise((resolve) => {
    const input = el('input', { type: 'password', id: 'stepup-pw', autocomplete: 'current-password', maxlength: '256' });
    const ok = el('button', { type: 'submit', class: 'solid small', text: 'Confirm' });
    const no = el('button', { type: 'button', class: 'ghost small', text: 'Cancel' });
    const form = el('form', { method: 'dialog', class: 'lock-form' },
      el('h2', { text: 'Your Home password' }),
      el('p', { text: `To ${STEP_UP_WHAT[what] ?? 'do this'}, type your Home password. Haus asks every time, so a program that gets hold of your open Home can't do it for you.` }),
      el('label', { for: 'stepup-pw', text: 'Home password' }), input, el('p', {}, ok, el('span', { text: ' ' }), no));
    const dlg = el('dialog', { class: 'stepup', 'aria-label': 'Home password' }, form);
    let done = false;
    const finish = (v) => { if (done) return; done = true; try { dlg.close(); } catch { /* closed */ } dlg.remove(); resolve(v); };
    form.addEventListener('submit', (e) => { e.preventDefault(); finish(input.value); });
    no.addEventListener('click', () => finish(null));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); finish(null); });
    document.body.append(dlg);
    dlg.showModal();
    input.focus();
  });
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
  // First impression (owner, 2026-12-16: "so people's first impression isn't low tech"): the mark, one line on what
  // Haus is, then three tiles. Same facts as before, fewer words on show.
  const tile = (n, title, ...body) => el('li', { class: 'w-tile' }, el('span', { class: 'w-n', 'aria-hidden': 'true', text: n }), el('div', {}, el('h2', { text: title }), ...body));
  thread.append(el('div', { class: 'empty', id: 'welcome' },
    el('img', { class: 'w-mark', src: '/icon.svg', alt: '', width: '72', height: '72' }),
    el('h1', { text: 'Welcome to your Home.' }),
    el('p', { class: 'w-lede', text: 'One room on this computer where you and your own AIs talk, plan and work. A plan in Haus waits for your signature.' }),
    el('ol', { class: 'w-tiles' },
      tile('1', 'Bring your AI in', el('p', {}, el('button', { type: 'button', class: 'solid', text: 'Connect your AI', on: { click: () => show('connect') } }))),
      tile('2', 'Let it set up your Home', el('p', {}, el('span', { text: 'In your AI\'s own app, say ' }), el('q', { text: 'Set up my Haus Home for me.' }),
        el('span', { text: ' You see its suggestion here first. Or ' }), el('a', { href: '/setup', text: 'pick it yourself' }), el('span', { text: '.' }))),
      tile('3', 'Talk, then approve', el('p', { text: 'Write here whenever you like. Your AI reads the room when it checks Haus, and asks you to sign a plan before it changes anything.' }))),
  ));
}

// ---- the approval card (owner's rule, 2026-12-13) ----
// Whenever something asks for your yes, or tells you Haus said yes for you, the card has the same five parts in the
// same order, each built as text:
//   1 who asks: the AI's name as its connection key gives it, or "unverified" for a connection on the old shared key
//   2 one line: what your yes does (or what Haus's yes did)
//   3 what is likely to follow, and Haus's verdict: the vault, and each line it did not read as work inside Haus
//   4 the exact proposed changes, behind "Details"
//   5 the AI's own reading, when it gave one
// Two voices, kept apart. Parts 1 to 3 are Haus's: worked out by Haus from the proposal, never written by an AI
// (class "haus-says"). What the AI wrote stands under "In X's own words", marked as not checked (class "ai-says").
// Where the AI said "nothing of the vault" and Haus's reading found otherwise, the card says so (class "mismatch").
const VAULT_WORDS = { security: 'security settings', permissions: 'permissions, keys or connections', money: 'money or spending', delete: 'deleting data', outside: 'something outside Haus\'s own data' };
const vaultWords = (cats) => cats.map(c => VAULT_WORDS[c] ?? c).join('; ');
const lineName = (at) => at === 0 ? 'The title' : `Step ${at}`;
function approval({ who, key, asks, conclusion, follows = [], vault = '', flags = [], details, label, aiWords = [], mismatch = '', taint = '' }) {
  return el('div', { class: 'approval' },
    el('p', { class: 'who' }, el('b', { text: who }), el('span', { class: 'tag', text: 'AI' }),
      key ? el('span', { class: 'tag verified', text: 'name from its connection key' }) : el('span', { class: 'tag unverified', text: 'unverified: Haus can\'t tell which AI this is' }),
      el('span', { text: ` ${asks}` })),
    el('div', { class: 'haus-says' },
      el('p', { class: 'voice', text: 'Haus worked this out (no AI wrote it)' }),
      el('p', { class: 'conclusion', text: conclusion }),
      vault ? el('p', { class: 'vault', text: vault }) : null,
      follows.length ? el('ul', { class: 'follows' }, ...follows.map(t => el('li', { text: t }))) : null,
      flags.length ? el('ul', { class: 'flags', 'aria-label': 'Lines Haus did not read as work inside Haus' }, ...flags.map(t => el('li', { text: t }))) : null,
      mismatch ? el('p', { class: 'mismatch', role: 'note', text: mismatch }) : null,
      taintNote(who, taint)),
    details ? el('details', { class: 'exact' }, el('summary', { text: label }), details) : null,
    aiWords.length ? el('div', { class: 'ai-says' }, el('p', { class: 'voice', text: `In ${who}'s own words (not checked by Haus)` }), ...aiWords.map(t => el('p', { class: 'said', text: t }))) : null);
}
// Taint (round 11): this AI was handed text from outside the room, or from an AI that was. Haus's fact, with a way to
// clear it once the person has looked.
function taintNote(who, snap) {
  const t = taints.find(x => x.ai === who);
  // Kept from when it was put up (Gemini's rule): clearing the AI later never takes the warning off this card.
  if (!t && snap) return el('p', { class: 'taint', role: 'note', text: `When ${who} put this up, it had read text that may carry instructions from outside the room (${snap}). It has been cleared since, but this was written before that.` });
  if (!t) return null;
  const said = el('span', { class: 'hint' });
  const b = el('button', { type: 'button', class: 'quiet', text: 'I have looked: clear it' });
  b.addEventListener('click', async () => { b.disabled = true; try { taints = (await api('/api/taint', { ai: who, clear: true })).taints ?? []; said.textContent = 'Cleared.'; } catch (e) { said.textContent = e.message; b.disabled = false; } });
  return el('p', { class: 'taint', role: 'note' }, el('span', { text: `${who} has read text that may carry instructions from outside the room (${t.why}). What it writes is marked and its drafted tasks wait for your tap until you sign one of its plans or clear this; it can still post, add tasks and write notes. ` }), b, said);
}
// Haus's verdict on a plan's words, for the card: the vault line, what follows, and each line it flagged with the reason.
function planVerdict(p, by) {
  const held = p.held ?? [], n = p.steps.length + 1;
  const flags = held.map(h => `${lineName(h.at)}: ${h.why.join('; ')}.`);
  const vault = p.vault?.length ? `Touches the vault: ${vaultWords(p.vault)}${p.found?.length && !p.flagged?.length ? ' (found by Haus in its words)' : p.flagged?.length && !p.found?.length ? ` (flagged by ${by} itself)` : ''}. Only your own tap signs this, whatever level you set.` : '';
  const follows = [];
  if (held.length) follows.push(`${held.length} of its ${n} lines ${held.length === 1 ? 'is' : 'are'} not work inside Haus as Haus reads ${held.length === 1 ? 'it' : 'them'}. Such work can change things outside Haus (files, programs, accounts), which Haus can't see or undo.`);
  else if (!p.vault?.length) follows.push('Every line reads as work inside Haus: the room, the board, notes, drafts. Haus found nothing of the vault in it.');
  // The AI said "nothing of the vault", or flagged less than Haus found: said plainly, since the two voices disagree.
  const more = (p.found ?? []).filter(c => !(p.flagged ?? []).includes(c));
  const mismatch = p.none && (p.vault?.length || held.length) ? `Mismatch: ${by} said this touches nothing of the vault. Haus's own reading says otherwise, and Haus goes by its own reading.`
    : p.flagged?.length && more.length ? `Mismatch: ${by} flagged ${vaultWords(p.flagged)}; Haus also found ${vaultWords(more)}.` : '';
  const said = [p.reading ?? '', p.flagged?.length ? `It says the plan touches: ${vaultWords(p.flagged)}.` : p.none ? 'It says the plan touches nothing of the vault.' : ''].filter(Boolean);
  return { vault, follows, flags, mismatch, said };
}
async function seen(ref, button, note) {
  button.disabled = true;
  try { const r = await api('/api/auto', { ref }); autoLog = r.auto ?? autoLog; drawAuto(); calm(); } catch (e) { note.textContent = e.message; button.disabled = false; }
}
function fillPlan(card, m) {
  const p = plans.get(m.plan);
  card.replaceChildren();
  if (!p) { card.append(el('b', {}, el('span', { text: m.who }), el('span', { class: 'tag', text: 'AI' })), el('p', { text: m.text })); }
  else {
    // Once signed, each step shows how far its AI got, and a bar sums it up. Step notes are the AI's text: textContent.
    const prog = p.state === 'signed' ? p.steps.map((_, i) => p.progress?.[i] ?? 'todo') : null;
    const exact = () => el('div', {}, el('p', { class: 'title', text: p.title }), el('ol', {}, ...p.steps.map((s, i) => el('li', prog ? { class: `step ${prog[i]}` } : {},
      el('span', { text: s }), prog && prog[i] !== 'todo' ? el('span', { class: 'tag', text: prog[i] }) : null,
      prog && p.stepNotes?.[i] ? el('span', { class: 'hint stepnote', text: ` ${p.stepNotes[i]}` }) : null))));
    const bar = () => { const done = prog.filter(s => s === 'done').length, blocked = prog.filter(s => s === 'blocked').length;
      return el('div', { class: 'progress' }, el('progress', { max: String(prog.length), value: String(done), 'aria-label': 'Steps done' }),
        el('span', { class: 'hint', text: `${done} of ${prog.length} steps done${blocked ? `, ${blocked} blocked` : ''}` })); };
    const v = planVerdict(p, p.by), steps = `${p.steps.length} step${p.steps.length === 1 ? '' : 's'}`;
    const forTask = p.task !== undefined ? [`It is for task ${p.task} on the board.`] : [];
    const row = el('div', { class: 'row' });
    if (p.state === 'signed' && p.auto) {
      // Legacy plan signed in an earlier Haus version before v0.3.0: shown honestly and still undoable in one press.
      card.append(approval({ who: p.by, key: p.key, taint: p.taint, asks: `put up a plan it calls "${p.title}" (signed in an earlier version of Haus).`,
        conclusion: `Signed in an earlier version of Haus (level ${p.auto.level}), ${when(p.auto.at)}: ${p.by} may work on its ${steps} unless you take it back.`,
        follows: [...v.follows, ...forTask, 'Current Haus never auto-signs plans. You can take this legacy signature back: the plan is then declined and the AI is told to stop.'],
        flags: v.flags, mismatch: v.mismatch, details: exact(), label: `Details: the plan as ${p.by} wrote it (${steps})`, aiWords: v.said }), bar());
      const note = el('span', { class: 'state', role: 'status' });
      const back = el('button', { type: 'button', class: 'ghost small', text: 'Take it back', on: { click: async () => {
        back.disabled = true;
        try { setPlan(await api(`/api/plans/${p.id}`, { sign: false, reason: '' })); } catch (e) { note.textContent = e.message; back.disabled = false; }
      } } });
      const ok = p.auto.seen ? el('span', { class: 'hint', text: `You looked at this, ${when(p.auto.seen)}.` }) : el('button', { type: 'button', class: 'ghost small', text: 'I\'ve seen this' });
      if (!p.auto.seen) ok.addEventListener('click', () => seen(p.id, ok, note));
      row.append(el('span', { class: 'state signed auto', text: `Signed in an earlier version, ${when(p.auto.at)}.` }), back, ok, note);
    } else if (p.state === 'waiting') {
      const EFFECT_META = {
        keys: { icon: '🔑', label: 'Touches keys or sign-in' },
        money: { icon: '💳', label: 'Can spend or move money' },
        delete: { icon: '🗑', label: 'Deletes things' },
        outside: { icon: '🌐', label: 'Sends or fetches outside Haus' },
        files: { icon: '📄', label: 'Changes files or runs commands' },
        in_haus: { icon: '🏠', label: 'Stays inside Haus (room/board only)' },
        unknown: { icon: '❓', label: "Haus can't tell what this does" },
      };
      const fxList = Array.isArray(p.effects) && p.effects.length ? p.effects : ['unknown'];
      const topEffect = EFFECT_META[fxList[0]] ?? EFFECT_META.unknown;
      const hasMismatch = Array.isArray(p.mismatches) && p.mismatches.length > 0;
      const hasUnknown = fxList.includes('unknown');
      const aiOneLiner = String(p.summary || p.title || '').replace(/\s+/g, ' ').trim().slice(0, 120);
      const badge = (code) => {
        const meta = EFFECT_META[code] ?? EFFECT_META.unknown;
        return el('span', { class: `tag ${code === 'in_haus' ? 'state-on' : 'risk-high'}`, text: `${meta.icon} ${meta.label}` });
      };

      // Layer 0 (collapsed): Haus reads this plan as [badges] + quoted AI 1-liner + standing boundary + mismatch/unknown callouts
      const layer0 = el('div', { class: 'layered-approval' },
        el('p', { class: 'haus-effect-line' }, el('strong', { text: 'Haus reads this plan as: ' }), ...fxList.map(badge)),
        el('p', { class: 'hint', text: "Haus reads the plan's words. It cannot see what an AI app does with its own tools." }),
        el('blockquote', { class: 'ai-quote' },
          el('span', { class: 'hint', text: 'AI says (not checked by Haus): ' }),
          el('span', { text: aiOneLiner })),
        hasMismatch ? el('p', { class: 'said bad', role: 'alert', text: `Heads up: the AI's summary doesn't mention that this ${p.mismatches.map(c => (EFFECT_META[c]?.label ?? c).toLowerCase()).join(', ')}. Go by how Haus reads the plan.` }) : null,
        hasUnknown ? el('p', { class: 'hint', text: "Haus can't tell what some steps do. Check the steps before signing." }) : null,
      );

      // Layer 1 (what and why)
      if (p.reading) {
        layer0.append(el('details', { class: 'layer-1' },
          el('summary', { text: 'Layer 1: What and why' }),
          el('blockquote', { class: 'ai-quote' },
            el('span', { class: 'hint', text: 'AI says (not checked by Haus): ' }),
            el('span', { text: String(p.reading) }))));
      }

      // Layer 2 (steps & per-step effects; opens automatically on mismatch per A4)
      const misSteps = new Set(Array.isArray(p.mismatchedSteps) ? p.mismatchedSteps : []);
      const layer2 = el('details', { class: 'layer-2', ...(hasMismatch ? { open: '' } : {}) },
        el('summary', { text: `Layer 2: Steps and effects (${steps})` }),
        el('ol', {}, ...p.steps.map((s, idx) => {
          const se = Array.isArray(p.stepEffects?.[idx]) ? p.stepEffects[idx] : ['unknown'];
          return el('li', {},
            el('span', { text: `"${s}" ` }),
            ...se.map(badge),
            misSteps.has(idx + 1) ? el('span', { class: 'tag risk-high', text: 'Not mentioned in summary' }) : null);
        })));
      layer0.append(layer2);

      // Layer 3 (exact plan bytes + SHA-256 planHash bound to signature)
      const exactRaw = JSON.stringify({ title: p.title, steps: p.steps, effects: fxList, planHash: p.planHash ?? '' }, null, 2);
      layer0.append(el('details', { class: 'layer-3' },
        el('summary', { text: 'Layer 3: Exact plan (what you sign)' }),
        el('p', { class: 'hint', text: 'This is the exact text you are signing.' }),
        el('pre', { text: exactRaw })));

      card.append(approval({ who: p.by, key: p.key, taint: p.taint, asks: `asks you to sign a plan it calls "${p.title}".`,
        conclusion: `If you sign: ${p.by} may start on its ${steps}. Haus runs none of them itself: the AI does the work with its own tools.`,
        vault: v.vault, follows: [...v.follows, ...forTask,
          'Your signature can\'t be taken back afterwards; you can tell the AI to stop in the room. Declining costs nothing.'],
        flags: v.flags, mismatch: v.mismatch, details: null, aiWords: v.said }), layer0);
      const note = el('span', { class: 'state', role: 'status' });
      // Declining stays one press; a reason is yours to give or not. Your AI is told either way.
      const why = el('input', { type: 'text', class: 'why', maxlength: String(REASON_MAX), autocomplete: 'off', placeholder: 'Why (optional, if you decline)', 'aria-label': 'Why you decline (optional)' });
      const decide = (sign) => async () => {
        for (const b of row.querySelectorAll('button')) b.disabled = true;
        try { setPlan(await api(`/api/plans/${p.id}`, sign ? { sign, ...(p.planHash ? { planHash: p.planHash } : {}) } : { sign, reason: why.value })); retire('sign'); }
        catch (e) { if (sign) disarm(); note.textContent = e.message; for (const b of row.querySelectorAll('button')) b.disabled = false; if (e.status === 409) load(); }
      };
      // Sign plan, then Confirm sign (restating top effect per A4): the first press only arms the button, and it goes back by itself.
      let armedAt = 0, back = 0;
      const sign = el('button', { type: 'button', class: 'solid', text: 'Sign plan' });
      const confirmLabel = `Confirm sign: ${topEffect.label.toLowerCase()}`;
      const disarm = () => { armedAt = 0; clearTimeout(back); sign.textContent = 'Sign plan'; sign.classList.remove('confirm'); note.textContent = ''; };
      sign.addEventListener('click', () => {
        if (!armedAt) {
          armedAt = Date.now(); sign.textContent = confirmLabel; sign.classList.add('confirm');
          note.textContent = `Press "${confirmLabel}" within ${CONFIRM_MS / 1000} seconds to sign.`;
          back = setTimeout(disarm, CONFIRM_MS); return;
        }
        if (Date.now() - armedAt < ARM_MS) return;
        clearTimeout(back); decide(true)();
      });
      row.append(sign, el('button', { type: 'button', class: 'ghost', text: 'Decline', on: { click: () => { clearTimeout(back); decide(false)(); } } }), why, note);
    } else {
      // Decided by you: no approval is asked any more. The plan stands open, with its progress once signed.
      card.append(el('b', {}, el('span', { text: p.by }), el('span', { class: 'tag', text: 'AI' }), p.key ? null : el('span', { class: 'tag unverified', text: 'unverified' })), exact());
      if (prog) card.append(bar());
      if (p.task !== undefined) card.append(el('p', { class: 'hint', text: `For task ${p.task} on the board.` }));
      row.append(el('span', { class: `state ${p.state}`, text: `${p.state === 'signed' ? 'You signed this plan' : p.auto ? 'You took this plan back' : 'You declined this plan'}${p.decidedAt ? `, ${when(p.decidedAt)}` : ''}.${p.reason ? ` Why: ${p.reason}` : ''}` }));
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
        try { setAsk(await api(`/api/asks/${a.id}`, { option })); retire('ask'); }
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

// ---- drafts an AI drew out of a stretch of talk: one approval card. Add all, tick some, or dismiss. Everything is text. ----
// "from #12, #14": each is a button that brings that message into view, so you see why the draft is there.
const sourceLinks = (ids) => el('span', { class: 'hint src' }, el('span', { text: 'from ' }), ...ids.flatMap((id, i) => [i ? el('span', { text: ', ' }) : null,
  el('button', { type: 'button', class: 'reply', text: `#${id}`, 'aria-label': `Show message ${id}`, on: { click: () => { const t = thread.querySelector(`[data-id="${id}"]`); if (t) { t.scrollIntoView({ block: 'center' }); t.classList.add('flash'); setTimeout(() => t.classList.remove('flash'), FLASH_MS); } } } })]));
function fillDrafts(card, m) {
  const d = drafts.get(m.drafts);
  card.replaceChildren();
  if (!d) { card.append(el('b', {}, el('span', { text: m.who }), el('span', { class: 'tag', text: 'AI' }), el('span', { class: 'tag', text: 'drafted from your talk' })), el('p', { text: m.text })); }
  else {
    const open = d.state === 'waiting', boxes = [];
    const item = (it, n, label) => {
      const pick = open && it.state === 'draft' ? el('input', { type: 'checkbox', checked: true, 'aria-label': `Add: ${it.title}` }) : null;
      if (pick) { pick.checked = true; boxes.push([n, pick]); }
      // On a task, `held` is what its words name that Haus can't read; on the plan, the lines it did not read as Haus work.
      const named = !it.held?.length ? '' : typeof it.held[0] === 'string' ? ` Haus does not add this by itself: it ${it.held.join('; ')}.` : ` ${it.held.length} of its lines ${it.held.length === 1 ? 'is' : 'are'} not work inside Haus as Haus reads it.`;
      return el('li', { class: `draft ${it.state}` }, el('label', {}, pick, el('span', { text: ` ${label ? `${label}: ` : ''}${it.title}` })),
        it.state === 'accepted' ? el('span', { class: 'tag', text: it.task ? `task ${it.task}` : it.plan ? 'now a plan' : 'added' }) : it.state === 'dismissed' ? el('span', { class: 'tag', text: 'not added' }) : null,
        it.owner ? el('span', { class: 'hint', text: ` for ${it.owner === 'you' ? 'you' : it.owner}` }) : null,
        it.vault?.length ? el('span', { class: 'vault', text: ` Touches the vault (${vaultWords(it.vault)})${it.state === 'draft' && (d.auto || control >= 2) ? ': it waits for your tap' : ''}.` }) : null,
        named ? el('span', { class: 'vault named', text: named }) : null,
        it.notes ? el('p', { class: 'tnotes', text: it.notes }) : null,
        it.steps ? el('ol', {}, ...it.steps.map(s => el('li', { text: s }))) : null,
        sourceLinks(it.source ?? []));
    };
    const all = [...d.items, ...(d.plan ? [d.plan] : [])], left = all.filter(it => it.state === 'draft');
    const count = (list) => { const t = list.filter(it => !it.steps).length, pl = list.some(it => it.steps); return [t ? `${t} task${t === 1 ? '' : 's'}` : '', pl ? 'a plan' : ''].filter(Boolean).join(' and ') || 'nothing'; };
    const list = el('ul', { class: 'drafts' }, ...d.items.map((it, i) => item(it, i + 1)), d.plan ? item(d.plan, 'plan', 'Plan') : null);
    const row = el('div', { class: 'row' }), note = el('span', { class: 'state', role: 'status' });
    const send = (body) => async () => {
      for (const b of card.querySelectorAll('.row button, .exact button.pick')) b.disabled = true;
      try { setDrafts(await api(`/api/drafts/${d.id}`, body)); retire('drafts'); }
      catch (e) { note.textContent = e.message; for (const b of card.querySelectorAll('.row button, .exact button.pick')) b.disabled = false; if (e.status === 409) load(); }
    };
    const vaulted = all.filter(it => it.vault?.length).length, named = all.filter(it => it.held?.length && !it.vault?.length).length;
    const toYou = d.items.filter(it => it.owner === 'you').length;
    const follows = [
      vaulted ? `${vaulted} of them touch${vaulted === 1 ? 'es' : ''} the vault: ${vaultWords([...new Set(all.flatMap(it => it.vault ?? []))])}. ${vaulted === 1 ? 'It waits' : 'They wait'} for your tap at every level.` : 'Haus found nothing of the vault in them.',
      named ? `${named} more name${named === 1 ? 's' : ''} something Haus can't read (a file, a command, a message by its number) or work outside Haus; Haus adds ${named === 1 ? 'it' : 'them'} only on your tap.` : '',
      toYou ? `${toYou} would be yours to do: only you can close ${toYou === 1 ? 'it' : 'them'}.` : '',
      d.plan ? (d.plan.state === 'accepted' ? 'The plan was put up as a plan of its own: see its card.' : 'A plan you add is put up as any plan: it always waits for your signature on its own card.') : '',
      'A task on the board is a note of work to do. It does not let an AI change anything outside Haus: that takes a plan you sign.'].filter(Boolean);
    const ticked = () => ({ accept: boxes.filter(([n, b]) => n !== 'plan' && b.checked).map(([n]) => n), plan: boxes.some(([n, b]) => n === 'plan' && b.checked) });
    const exact = el('div', {}, list, open && boxes.length > 1 ? el('button', { type: 'button', class: 'ghost pick', text: 'Add the ticked ones', on: { click: () => send(ticked())() } }) : null);
    card.append(approval({ who: d.by, key: d.key, taint: d.taint, asks: `drafted ${count(all)} from your talk (messages #${d.from} to #${d.to}).`,
      conclusion: d.auto && d.state !== 'undone' ? `Haus added ${count(all.filter(it => it.state === 'accepted'))} for you under "${CONTROL[d.auto.level] ?? d.auto.level}", ${when(d.auto.at)}${left.length ? `; ${count(left)} still wait${left.length === 1 ? 's' : ''} for your tap` : ''}.`
        : open ? `If you add them: ${count(left)} ${left.filter(it => !it.steps).length ? 'go on the board' : 'is put up'}${left.some(it => it.steps) && left.some(it => !it.steps) ? ', the plan as a plan of its own' : ''}.`
        : d.state === 'undone' ? 'You took these off the board again.' : `You decided: ${count(all.filter(it => it.state === 'accepted'))} added.`,
      follows, details: exact, label: `Details: the drafts as ${d.by} wrote them (${count(all)})${open && boxes.length > 1 ? '; tick the ones to add' : ''}`,
      aiWords: d.summary ? [d.summary] : [] }));
    if (d.auto && d.state !== 'undone') card.append(el('p', { class: 'state auto', text: `Added for you under "${CONTROL[d.auto.level] ?? d.auto.level}", ${when(d.auto.at)}.` }));
    if (open) {
      row.append(el('button', { type: 'button', class: 'solid', text: boxes.length === 1 ? 'Add it' : 'Add all', on: { click: send({ accept: 'all' }) } }),
        el('button', { type: 'button', class: 'ghost', text: 'Dismiss', on: { click: send({ accept: 'none' }) } }));
    } else if (d.state === 'undone') row.append(el('span', { class: 'state declined', text: `You took these off the board again${d.decidedAt ? `, ${when(d.decidedAt)}` : ''}.` }));
    else if (!d.auto) row.append(el('span', { class: 'state signed', text: `You decided${d.decidedAt ? `, ${when(d.decidedAt)}` : ''}.` }));
    if (d.auto && d.state !== 'undone' && d.items.some(it => it.task)) row.append(el('button', { type: 'button', class: 'ghost small', text: 'Take them off the board', on: { click: send({ undo: true }) } }));
    if (d.auto && d.state !== 'undone') {
      if (d.auto.seen) row.append(el('span', { class: 'hint', text: `You looked at this, ${when(d.auto.seen)}.` }));
      else { const ok = el('button', { type: 'button', class: 'ghost small', text: 'I\'ve seen this' }); ok.addEventListener('click', () => seen(d.id, ok, note)); row.append(ok); }
    }
    row.append(note);
    card.append(row);
  }
  card.append(el('time', { datetime: new Date(m.at).toISOString(), text: when(m.at) }));
}
function setDrafts(d) {
  if (!d || !d.id) return;
  drafts.set(d.id, d);
  const card = draftCards.get(d.id);
  if (card) fillDrafts(card, card._m);
  title(); calm();
}

// A line Haus wrote speaks of "the person" (it is written for your AIs); here it is said to you.
const forYou = (t) => t.replace(/^The person /, 'You ').replace(/\bthe person's (tap|signature)\b/g, 'your $1').replace(/ for the person\b/g, ' for you').replace(/\bThe person can\b/g, 'You can')
  .replace(/ for them\b/g, ' for you').replace(/\btheir (own )?(tap|signature)\b/g, 'your $1$2').replace(/\bHaus signs nothing for them\b/, 'Haus signs nothing for you');
function addMessage(m, mine = false) {
  if (!m || shown.has(m.id)) return;
  shown.add(m.id); byId.set(m.id, m); noteMessage(m);
  $('#welcome')?.remove();
  if (m.ai && m.who === 'Claude (API)') $('#claude-stream')?.remove();
  const near = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - NEAR_BOTTOM_PX;
  // A line Haus wrote because you decided something: small, in the middle, so you see what your AIs were told.
  if (m.sys) {
    thread.append(el('p', { class: 'sys', 'data-id': String(m.id) }, el('span', { text: forYou(m.text) }), el('time', { class: 'hint', datetime: new Date(m.at).toISOString(), text: ` ${when(m.at)}` })));
    if (near || mine) window.scrollTo(0, document.documentElement.scrollHeight);
    return;
  }
  const art = el('article', { class: `msg${m.ai ? '' : ' mine'}${m.plan ? ' plan' : ''}${m.ask ? ' ask' : ''}${m.drafts ? ' plan drafted' : ''}${m.to ? ' direct' : ''}`, 'data-id': String(m.id) });
  if (m.plan) { art._m = m; cards.set(m.plan, art); fillPlan(art, m); }
  else if (m.ask) { art._m = m; askCards.set(m.ask, art); fillAsk(art, m); }
  else if (m.drafts) { art._m = m; draftCards.set(m.drafts, art); fillDrafts(art, m); }
  else art.append(...[el('b', {}, m.ai && m.key ? miniMaskByKey(m.key, m.who) : null, el('span', { text: m.ai ? m.who : 'You' }), m.ai ? el('span', { class: 'tag', text: 'AI' }) : null, m.via === 'remote' ? el('span', { class: 'tag', title: 'Sent through Remote Mode over the network', text: 'sent over the network' }) : null, m.taint ? el('span', { class: 'tag taint', title: m.taint, text: 'from outside' }) : null, m.to ? el('span', { class: 'tag only', text: `only ${m.to} sees this` }) : null),
    quoteOf(m), ...foldLong(m, rich(m.text)), refChips(m),
    el('div', { class: 'foot' }, el('time', { datetime: new Date(m.at).toISOString(), text: when(m.at) }), el('button', { type: 'button', class: 'reply', text: 'Reply', 'aria-label': `Reply to message ${m.id}`, on: { click: () => setReply(m) } }))].filter(Boolean));
  thread.append(art);
  unfoldIfShort(art);
  if (near || mine) window.scrollTo(0, document.documentElement.scrollHeight);
}

// Calm Home (owner, 2026-12-16: "home should be peaceful"): a long AI message shows its first lines and a
// "Show more" button. Display only: the whole text stays in the page (screen readers read all of it), nothing is
// cut or changed, and the button toggles it back with aria-expanded. The person's own messages never fold.
const FOLD_CHARS = 700, FOLD_LINES = 10;
let foldSeq = 0;
function foldLong(m, nodes) {
  const text = String(m.text || '');
  if (!m.ai || (text.length <= FOLD_CHARS && text.split('\n').length <= FOLD_LINES)) return nodes;
  const id = `fold-${++foldSeq}`;
  const box = el('div', { class: 'fold folded', id }, ...nodes);
  const btn = el('button', { type: 'button', class: 'ghost small fold-btn', text: 'Show more', 'aria-expanded': 'false', 'aria-controls': id, 'aria-label': `Show all of the message from ${m.who || 'your AI'}`,
    on: { click: () => { const open = box.classList.toggle('folded') === false; btn.textContent = open ? 'Show less' : 'Show more'; btn.setAttribute('aria-label', `${open ? 'Fold' : 'Show all of'} the message from ${m.who || 'your AI'}`); btn.setAttribute('aria-expanded', String(open)); } } });
  return [box, btn];
}
// A long message in a few wide lines may fit anyway: then no fold and no button that does nothing.
function unfoldIfShort(art) {
  const box = art.querySelector('.fold.folded');
  // A hidden pane measures 0: keep the fold then.
  if (box && box.clientHeight > 0 && box.scrollHeight <= box.clientHeight + 2) { box.classList.remove('folded'); art.querySelector('.fold-btn')?.remove(); }
}

function setPlan(p) {
  if (!p || !p.id) return;
  plans.set(p.id, p);
  const card = cards.get(p.id);
  if (card) fillPlan(card, card._m);
  title();
  if (loaded && p.auto) drawAuto();             // the list under Help says whether it still stands
}
function title() {
  let n = 0;
  for (const p of plans.values()) if (p.state === 'waiting') n++;
  for (const a of asks.values()) if (a.state === 'waiting' && askCards.has(a.id)) n++;
  for (const d of drafts.values()) if (d.state === 'waiting' && draftCards.has(d.id)) n++;
  document.title = n ? `(${n}) Haus` : 'Haus: Home';
  tip();
}

// ---- who is here, and the AI pause ----
function setPresence(ai) {
  if (ai !== undefined) { lastAi = ai; calm(); }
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
  setPresence(); calm();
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
  if (j.csrf) csrf = j.csrf;
  $('#ver').textContent = j.version ?? '';
  for (const p of j.plans ?? []) plans.set(p.id, p);
  for (const a of j.asks ?? []) asks.set(a.id, a);
  for (const d of j.drafts ?? []) drafts.set(d.id, d);
  control = j.control ?? 0; selfName = j.selfName === true; taints = j.taints ?? []; tips = j.tips ?? []; autoLog = j.auto ?? []; friction = j.friction ?? []; frictionMax = j.frictionMax ?? frictionMax;
  permsNow = j.permissions ?? permsNow;
  masksNow = j.masks ?? masksNow;
  if (j.idlePolicy) idlePolicyNow = j.idlePolicy;
  if (j.idleUsage) idleUsageNow = j.idleUsage;
  personName = j.person || 'the person';
  drawAis(j.ais);                                 // first: the names a message may call
  thread.setAttribute('aria-busy', 'true');
  for (const m of j.messages ?? []) addMessage(m);
  for (const [id, card] of cards) if (plans.has(id)) fillPlan(card, card._m);
  for (const [id, card] of askCards) if (asks.has(id)) fillAsk(card, card._m);
  for (const [id, card] of draftCards) if (drafts.has(id)) fillDrafts(card, card._m);
  thread.removeAttribute('aria-busy');
  welcome(); title(); setPaused(j.paused); setPresence(j.ai); currentLook = j.look; setLook(j.look); setSetup(j.setup);
  tasks.clear(); for (const t of j.tasks ?? []) tasks.set(t.id, t);
  notes.clear(); for (const n of j.notes ?? []) notes.set(n.ai, n);
  handoffsList = j.handoffs ?? [];
  drawBoard(); drawNotes(); drawHandoffs();
  $('#quit').hidden = !j.canQuit;
  const tq = $('#top-quit'); if (tq) tq.hidden = !j.canQuit;
  drawHere();
  $('#data-dir').textContent = j.dataDir ?? '';
  const du = $('#data-dir-upd'); if (du) du.textContent = j.dataDir ?? '';
  drawLevels(); drawAuto(); drawFriction(); drawMode(j.mode); drawPermissions(); drawClaudeApi(j.claudeApi); drawMasks(); drawProtection(j.protection, j.sealNotices); { const n = $('#pw-remote-note'); if (n) n.hidden = !j.remote; } calm(); loaded = true; guide();
  // First look: with the setup guide on, the top of the page (the guide) is what the person sees first.
  if (first) { first = false; if (!$('#room').hidden) window.scrollTo(0, $('#guide').hidden ? document.documentElement.scrollHeight : 0); }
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

async function listen() {
  stream?.close();
  let sseUrl = '/api/events';
  if (localToken) {
    try {
      const tk = await api('/api/events/ticket', {});
      if (tk?.ticket) sseUrl = `/api/events?ticket=${encodeURIComponent(tk.ticket)}`;
    } catch { /* fall through; reconnect loop will retry */ }
  }
  const es = stream = new EventSource(sseUrl);
  const on = (name, f) => es.addEventListener(name, (e) => { try { f(JSON.parse(e.data)); } catch { /* a line this build doesn't know */ } });
  on('message', (m) => addMessage(m));
  on('plan', setPlan);
  on('pause', (d) => { setPaused(d.paused); refreshPermissions(); });
  on('presence', setPresence);
  on('look', (l) => { currentLook = l; setLook(l); });
  on('setup', setSetup);
  on('task', (t) => { tasks.set(t.id, t); drawBoard(); calm(); });
  on('gone', (g) => { for (const id of g.tasks ?? []) tasks.delete(id); drawBoard(); calm(); });
  on('notes', (n) => { if (n.text) notes.set(n.ai, n); else notes.delete(n.ai); drawNotes(); calm(); });
  on('handoff', (h) => {
    if (!h?.id) return;
    const idx = handoffsList.findIndex(x => x.id === h.id);
    if (idx >= 0) handoffsList[idx] = h; else handoffsList.unshift(h);
    drawHandoffs(); calm();
  });
  on('drafts', setDrafts);
  on('control', (c) => { control = c.control; drawLevels(); refreshPermissions(); calm(); for (const [id, card] of cards) if (plans.get(id)?.state === 'waiting') fillPlan(card, card._m); });
  on('auto', (a) => { autoLog.unshift(a); drawAuto(); calm(); });
  on('autoseen', (list) => { for (const x of list ?? []) for (const a of autoLog) if (a.ref === x.ref && a.kind === x.kind && !a.seen) a.seen = x.seen; drawAuto(); calm(); });
  on('friction', (f) => { if (!friction.some(x => x.id === f.id)) friction.unshift(f); friction = friction.slice(0, frictionMax); drawFriction(); });
  on('routing', () => { fetch('/api/routing', { headers: localHeaders() }).then(r => r.ok ? r.json() : null).then(j => { if (j) { routing = j; drawRouting(); } }).catch(() => {}); });
  on('taint', (t) => { taints = t ?? []; for (const c of cards.values()) if (c._m) fillPlan(c, c._m); for (const c of draftCards.values()) if (c._m) fillDrafts(c, c._m); });
  on('selfname', (s) => { selfName = s.allow === true; $('#self-name').checked = selfName; refreshPermissions(); });
  on('permissions', () => { refreshPermissions(); });
  on('masks', (m) => { masksNow = m; drawMasks(); drawHere(); guide(); });
  on('tips', (t) => { tips = t.tips ?? []; calm(); });
  on('ais', (a) => { drawAis(a); refreshPermissions(); refreshMasks(); });
  on('claudeApi', (c) => { drawClaudeApi(c); refreshMasks(); });
  on('mode', (m) => { drawMode(m); drawLevels(); guide(); });
  on('claudeStream', drawClaudeStream);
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
$('#to').addEventListener('change', () => { if ($('#to').value) retire('direct'); say.placeholder = $('#to').value ? `Message ${$('#to').value} only. Your other AIs are not given it.` : 'Message the room. Your AI reads it when it checks Haus.'; $('#composer').classList.toggle('direct', !!$('#to').value); });

// ---- calm by default: a part of the page is there when something is in it, and a screen reader hears it arrive ----
function announce(words) { const a = $('#appeared'); a.textContent = ''; setTimeout(() => { a.textContent = words; }, 60); }
function appear(node, on, words) {
  const was = !node.hidden;
  node.hidden = !on;
  if (on && !was && loaded && words) announce(words);
}
function calm() {
  const list = aisNow?.list ?? [], apiOn = !!(claudeApi?.configured && claudeApi?.enabled), hasTokens = (claudeApi?.tokens?.todayTotal ?? 0) > 0, totalAis = list.length + (apiOn ? 1 : 0), anyAi = totalAis > 0 || !!lastAi, all = [...tasks.values()], active = all.some(t => t.status !== 'done');
  appear($('#board-tab'), all.length > 0 || notes.size > 0 || handoffsList.length > 0 || list.length > 0, 'The Board tab is here now: the tasks you and your AIs share.');
  appear($('#bar'), anyAi || paused || active || control > 0 || hasTokens);
  $('#presence').hidden = !lastAi;
  $('#pause').hidden = !(anyAi || paused);
  appear($('#here'), totalAis > 0, 'Above the room: who is here.');
  appear($('#to'), totalAis > 1, 'Next to the message box you can now choose one AI to write to alone.');
  $('#connect-nudge').hidden = anyAi;
  drawTokens();
  appear($('#connected'), list.length > 0 || !!aisNow?.legacy?.last || !!aisNow?.legacy?.denied || aisNow?.legacy?.allowed === true);
  appear($('#levels'), list.length > 0 || control > 0);
  appear($('#handoffs-part'), handoffsList.length > 0);
  appear($('#notes-part'), notes.size > 0);
  const chip = $('#level-chip');
  chip.hidden = !(control > 0 && control < FULL); chip.textContent = `AIs: ${CONTROL[control] ?? control}`;
  appear($('#freedom'), control >= FULL, 'Full freedom is on: drafted tasks go on the board at once, and every AI plan still waits for your signature. The button Back to ask me first is at the top of the page.');
  const logged = $('#freedom-log');
  logged.hidden = !autoLog.length; logged.textContent = `Signed or added for you: ${autoLog.length}`;
  appear($('#auto-part'), autoLog.length > 0);
  tip(); guide();
}
// ---- tips: one at a time, each there until its feature was used once (or "Got it"), then never again ----
const TIP = {
  sign: [() => [...plans.values()].some(p => p.state === 'waiting' && cards.has(p.id)), 'A plan waits for you. Only you can sign it, and it takes two presses (Sign plan, then Confirm sign), so a slip signs nothing.'],
  ask: [() => [...asks.values()].some(a => a.state === 'waiting' && askCards.has(a.id)), 'Your AI asked you something. Tap an answer and it is told. "Set aside" answers nothing.'],
  drafts: [() => [...drafts.values()].some(d => d.state === 'waiting' && draftCards.has(d.id)), 'Your AI drafted tasks from what was said here. Add all, untick what you don\'t want, or dismiss. "from #" shows the message a draft comes from.'],
  board: [() => tasks.size > 0, 'Your AIs put their work on the Board (the tab above). A task you add there is yours: only you close it.'],
  direct: [() => (aisNow?.list ?? []).length > 1, 'With two AIs here you can write to one alone: choose who next to the message box.'],
};
let tipNow = '';
function tip() {
  // The tip on the page stays while it still fits: it is never swapped under the reader for another.
  const fits = (k) => !tips.includes(k) && TIP[k][0]();
  const next = tipNow && fits(tipNow) ? tipNow : Object.keys(TIP).find(fits) ?? '';
  if (next === tipNow) return;
  tipNow = next;
  $('#tip').hidden = !next; $('#tip-text').textContent = next ? TIP[next][1] : '';
}
async function retire(k) {
  if (tips.includes(k)) return;
  tips = [...tips, k]; tip();
  try { await api('/api/tips', { done: k }); } catch { /* it shows again next time */ }
}
$('#tip-ok').addEventListener('click', () => { if (tipNow) retire(tipNow); });

// ---- how freely your AIs may act: five levels. Raising asks confirmation; level 3+ asks double confirmation; lowering takes one tap. ----
let armLevel = null, armStep = 0;
async function setLevel(level, opts = {}) {
  const said = $('#level-said');
  try {
    const r = await api('/api/control', { level, ...opts });
    control = r.control;
    if (r.permissions) { permsNow = r.permissions; drawPermissions(); }
    said.className = 'said'; said.textContent = `Set: ${CONTROL[control]}.`;
  } catch (e) { said.className = 'said bad'; said.textContent = e.message; }
  armLevel = null; armStep = 0; drawLevels(); calm();
}
function drawLevels() {
  const box = $('#level-set'), had = document.activeElement?.name === 'level' ? document.activeElement.value : null;
  box.replaceChildren(el('legend', { class: 'sr', text: 'How freely your AIs may act' }), ...CONTROL.map((w, n) => {
    const pick = el('input', { type: 'radio', name: 'level', value: String(n), id: `level-${n}` });
    pick.checked = armLevel !== null ? n === armLevel : n === control;
    const capped = modeNow && n > modeNow.maxLevel;   // v0.3.3: off in Institution mode unless the owner allowed it
    if (capped) pick.disabled = true;
    pick.addEventListener('change', () => {
      if (n <= control) { setLevel(n, { source: 'connect' }); return; }
      armLevel = n; armStep = n >= 3 ? 1 : 2; drawLevels();
    });
    let confirmUi = null;
    if (armLevel === n && n > control) {
      if (n >= 3 && armStep === 1) {
        confirmUi = el('div', { class: 'confirm-box high' },
          el('span', { text: `High risk (level ${n} — "${w}"): step 1 of 2. ${LEVEL_MEANS[n]}` }),
          el('button', { type: 'button', class: 'solid small', id: 'level-step1', text: 'I understand — continue', on: { click: () => { armStep = 2; drawLevels(); } } }),
          el('button', { type: 'button', class: 'ghost small', text: 'Cancel', on: { click: () => { armLevel = null; armStep = 0; drawLevels(); } } }));
      } else {
        confirmUi = el('div', { class: `confirm-box${n >= 3 ? ' high' : ''}` },
          el('span', { text: n >= 3 ? `Step 2 of 2: confirm turning on "${w}" (level ${n}).` : `Confirm raising AI freedom to "${w}" (level ${n}).` }),
          el('button', { type: 'button', class: 'solid confirm small', id: 'level-confirm', text: `Confirm ${w}`, on: { click: () => setLevel(n, { confirm: true, ...(n >= 3 ? { doubleConfirm: true } : {}), source: 'connect' }) } }),
          el('button', { type: 'button', class: 'ghost small', text: 'Cancel', on: { click: () => { armLevel = null; armStep = 0; drawLevels(); } } }));
      }
    }
    return el('p', { class: `level${n === control ? ' now' : ''}` }, pick, el('label', { for: `level-${n}` }, el('strong', { text: w }), el('span', { class: 'hint', text: ` ${LEVEL_MEANS[n]}${capped ? ' Off in Institution mode (Security tab, "How Haus runs").' : ''}` })), confirmUi);
  }));
  if (had !== null) box.querySelector(`input[value="${armLevel !== null ? armLevel : had}"]`)?.focus();
}
$('#freedom-off').addEventListener('click', () => setLevel(0, { source: 'room' }));
$('#level-chip').addEventListener('click', () => { show('connect'); $('#levels').scrollIntoView({ block: 'center' }); });
$('#freedom-log').addEventListener('click', () => { show('help'); $('#auto-part').scrollIntoView({ block: 'center' }); });
// Everything Haus signed or added for you without your tap, newest first. Its words are Haus's own. A plan Haus
// signed that still stands can be taken back here too (also after you came down from full freedom: what was signed
// stays signed until you take it back). "I've seen these" tells Haus you looked: until then it keeps every entry.
function drawAuto() {
  const unseen = autoLog.filter(a => !a.seen).length, note = el('span', { class: 'state', role: 'status' });
  const line = (a) => {
    const p = a.kind === 'plan' ? plans.get(a.ref) : null, stands = p && p.state === 'signed' && p.auto;
    const back = stands ? el('button', { type: 'button', class: 'ghost small', text: 'Take it back', 'aria-label': `Take back plan ${a.ref}` }) : null;
    if (back) back.addEventListener('click', async () => { back.disabled = true; try { setPlan(await api(`/api/plans/${a.ref}`, { sign: false, reason: '' })); drawAuto(); } catch (e) { note.textContent = e.message; back.disabled = false; } });
    return el('p', { class: `hint auto-line${a.seen ? '' : ' unseen'}` }, el('span', { text: `${when(a.at)}: for ${a.by}, Haus ${a.what}, under ${CONTROL[a.level] ?? `level ${a.level}`}.` }),
      a.seen ? null : el('span', { class: 'tag', text: 'not seen yet' }), p && p.state === 'declined' ? el('span', { class: 'tag', text: 'taken back' }) : null, back);
  };
  const all = unseen ? el('button', { type: 'button', class: 'ghost small', id: 'auto-seen', text: `I've seen these (${unseen})` }) : null;
  if (all) all.addEventListener('click', async () => { all.disabled = true; try { const r = await api('/api/auto', { all: true }); autoLog = r.auto ?? autoLog; drawAuto(); calm(); } catch (e) { note.textContent = e.message; all.disabled = false; } });
  $('#auto-log').replaceChildren(...autoLog.slice(0, 50).map(line), ...(all ? [all] : []), note);
}
// ---- the friction log: what slowed or confused an AI in Haus itself. Its words are the AI's: textContent only. ----
const SEVERITY = ['', 'a small snag', 'cost real time', 'stopped the work'];
function drawFriction() {
  const n = friction.length;
  $('#friction-count').textContent = n ? `${n} noted (Haus keeps the newest ${frictionMax}), most severe first.` : 'Nothing noted yet.';
  $('#friction-save').hidden = !n;
  const line = (label, text) => text ? el('p', {}, el('span', { class: 'lab', text: `${label}: ` }), el('span', { text })) : null;
  $('#friction-list').replaceChildren(...[...friction].sort((a, b) => b.severity - a.severity || b.at - a.at).map(f => el('div', { class: 'fr', 'data-friction': String(f.id) },
    el('p', {}, el('b', {}, el('span', { text: f.by }), el('span', { class: 'tag', text: 'AI' })), el('span', { class: `tag sev-${f.severity}`, text: `severity ${f.severity}: ${SEVERITY[f.severity] ?? ''}` }),
      el('span', { class: 'hint', text: ` #${f.id}, ${when(f.at)}, Haus ${f.version}` })),
    line('What happened', f.what), line('What it tried', f.tried), line('What it wished', f.wished))));
}
// Emptying the list takes two presses, like every other thing here that can't be undone.
let clearing = { at: 0, back: 0 };
$('#friction-clear').addEventListener('click', async () => {
  const b = $('#friction-clear');
  if (!clearing.at) {
    clearing = { at: Date.now(), back: setTimeout(() => { clearing = { at: 0, back: 0 }; b.textContent = 'Empty the list'; b.classList.remove('confirm'); }, CONFIRM_MS) };
    b.textContent = 'Confirm: empty the list'; b.classList.add('confirm'); return;
  }
  if (Date.now() - clearing.at < ARM_MS) return;
  clearTimeout(clearing.back); clearing = { at: 0, back: 0 }; b.textContent = 'Empty the list'; b.classList.remove('confirm');
  try { friction = (await api('/api/friction', { clear: true })).friction; $('#friction-said').textContent = ''; drawFriction(); } catch (e) { $('#friction-said').textContent = e.message; }
});
// A small pattern drawn from a connection's key id (the part that is no secret): the same connection always shows
// the same one, so an AI that only took another's name looks different.
function face(id) {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 5 5'); svg.setAttribute('class', 'face'); svg.setAttribute('aria-hidden', 'true');
  let bits = 0;
  try { bits = parseInt(String(id).slice(0, 8), 16) || 0; } catch { /* no pattern */ }
  for (let y = 0; y < 5; y++) for (let x = 0; x < 3; x++) if ((bits >> (y * 3 + x)) & 1) for (const cx of x === 2 ? [2] : [x, 4 - x]) {
    const r = document.createElementNS(NS, 'rect');
    r.setAttribute('x', String(cx)); r.setAttribute('y', String(y)); r.setAttribute('width', '1'); r.setAttribute('height', '1');
    svg.append(r);
  }
  return svg;
}
// The name a connection went by until lately: shown next to its new one for 30 days.
const formerly = (k) => { const w = k.was?.[k.was.length - 1]; return w && Date.now() - w.at < FORMERLY_MS ? w : null; };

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
  const apiChip = claudeApi?.configured && claudeApi?.enabled
    ? el('span', { class: `chip ai${!paused ? ' on' : ''}`, 'data-ai': 'Claude (API)' },
        el('span', { class: 'dot', 'aria-hidden': 'true' }),
        miniMaskByKey(masksNow?.claudeApiKeyId, 'Claude (API)'),
        el('span', { class: 'nm', text: 'Claude (API)' }),
        el('span', { class: 'hint seen', text: paused ? ' paused' : claudeApi.inFlight ? ' replying…' : ' ready' }))
    : null;
  box.replaceChildren(me, ...list.map(k => {
    const on = !paused && (k.waiting || (k.usedAt && now - k.usedAt < ONLINE_MS)), st = k.status && k.status.until > now ? k.status : null;
    if (st && (!soonest || st.until < soonest)) soonest = st.until;
    const was = formerly(k);
    return el('span', { class: `chip ai${on ? ' on' : ''}`, 'data-ai': k.name },
      el('span', { class: 'dot', 'aria-hidden': 'true' }), miniMaskByKey(k.id, k.name) ?? face(k.id), el('span', { class: 'nm', text: k.name }),
      was ? el('span', { class: 'hint was', text: ` formerly ${was.name}` }) : null,
      el('span', { class: 'hint seen', text: on ? (k.waiting ? ' listening' : ' here') : k.usedAt ? ` last here ${when(k.usedAt)}` : k.readAt ? ` last read ${when(k.readAt)}` : ' not here yet' }),
      st ? el('span', { class: 'st', text: st.text }) : null, st ? el('span', { class: 'hint', text: ` until ${clock(st.until)}` }) : null);
  }), ...(apiChip ? [apiChip] : []));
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
const TABS = ['room', 'board', 'connect', 'masks', 'permissions', 'security', 'help'];
function show(name, push = true) {
  if (!TABS.includes(name)) name = 'room';
  for (const t of TABS) $(`#${t}`).hidden = t !== name;
  for (const b of document.querySelectorAll('.tab[data-tab]')) b.setAttribute('aria-pressed', String(b.dataset.tab === name));
  if (name === 'board' && loaded) retire('board');
  if (name === 'masks') { if (masksNow) drawMasks(); else refreshMasks(); }
  if (name === 'permissions') refreshPermissions();
  if (name === 'security' && typeof refreshLockedStore === 'function') void refreshLockedStore();
  if (push && location.hash.slice(1) !== name) history.replaceState(null, '', name === 'room' ? location.pathname : `#${name}`);
  if (name === 'room') window.scrollTo(0, document.documentElement.scrollHeight); else window.scrollTo(0, 0);
  guide();
}
for (const b of document.querySelectorAll('.tab[data-tab]')) b.addEventListener('click', () => show(b.dataset.tab));
// Long tabs get a row of jump links to their parts (owner, 2026-12-17: "easy to navigate"). Built from the headings
// already there; presentation only.
for (const pane of document.querySelectorAll('main[data-jump]')) {
  const heads = [...pane.querySelectorAll(':scope > section.way > h2')];
  if (heads.length < 3) continue;
  const nav = el('nav', { class: 'jump', 'aria-label': `Parts of ${pane.querySelector('h1')?.textContent || 'this tab'}` });
  for (const h of heads) {
    const sec = h.closest('section');
    nav.append(el('button', { type: 'button', class: 'jump-link', text: h.textContent.replace(/^\d+\.\s*/, '').replace(/\s*\(.*\)\s*$/, ''),
      on: { click: () => { sec.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); h.addEventListener('blur', () => h.removeAttribute('tabindex'), { once: true }); } } }));
  }
  pane.querySelector('h1')?.after(nav);
}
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

// ---- Claude Desktop: external file write outside Haus's data folder requires double confirmation ----
async function runAddDesktop() {
  const b = $('#add-desktop'), said = $('#desktop-said'), box = $('#desktop-confirm');
  b.disabled = true; box.hidden = true; box.replaceChildren(); said.className = 'said'; said.textContent = 'Adding…';
  try {
    const j = await api('/api/connect/claude-desktop', { model: b.closest('[data-needs]')?.dataset.needs, confirm: true, doubleConfirm: true, source: 'connect' });
    if (j.permissions) { permsNow = j.permissions; drawPermissions(); }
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
}
$('#add-desktop').addEventListener('click', () => {
  const box = $('#desktop-confirm'), targets = permsNow?.current?.claudeDesktopTargets ?? ['Claude Desktop settings file'];
  const check = el('input', { type: 'checkbox', id: 'desktop-step1' });
  const go = el('button', { type: 'button', class: 'solid confirm small', id: 'desktop-step2', disabled: true, text: 'Confirm write to Claude Desktop', on: { click: () => runAddDesktop() } });
  check.addEventListener('change', () => { go.disabled = !check.checked; });
  box.replaceChildren(el('div', { class: 'confirm-box high' },
    el('span', { text: `High risk (writes outside Haus's folder): this edits ${targets.join(' and ')} (a backup is saved first, and you can undo it in one tap under Permissions).` }),
    el('label', {}, check, el('span', { text: ' Step 1 of 2: I want Haus to write this external settings file' })),
    go,
    el('button', { type: 'button', class: 'ghost small', text: 'Cancel', on: { click: () => { box.hidden = true; box.replaceChildren(); } } })));
  box.hidden = false;
});

// ---- one key per connection: shown only when you ask, for the AI app you name ----
// What comes back holds that connection's key, so the page never has it before you press.
// Settings on the page are taken off it again when they may no longer be true: a name was refused, a connection revoked.
function hideWay(out) {
  out.textContent = ''; out.hidden = true;
  const c = document.querySelector(`[data-copy="${out.id}"]`); if (c) c.hidden = true;
}
async function showWay(kind, out, part, name, said, button, also = null) {
  button.disabled = true; said.textContent = '';
  try {
    // The model card this part of the page belongs to goes along: Haus refuses until that card was read.
    const model = button.closest('[data-needs]')?.dataset.needs;
    const j = await api('/api/connect/show', name === undefined ? { kind, model } : { kind, name, model });
    const put = (o, text) => { o.textContent = text; o.hidden = false; const c = document.querySelector(`[data-copy="${o.id}"]`); if (c) c.hidden = false; };
    put(out, part === 'code' ? j.code : part === 'agy' ? j.agy : JSON.stringify(j.desktop, null, 2));
    if (also) put(also, JSON.stringify(j.desktop, null, 2));           // Gemini: the command, and the same settings to paste by hand
    if (j.reused) said.textContent = `${j.ai.name} is already connected, so these are its settings, with its own key. An app set up with them speaks as ${j.ai.name}. To connect a second app, give it a name of its own (Another AI, below).`;
    button.disabled = false;
    return j;
  } catch (e) { hideWay(out); if (also) hideWay(also); said.textContent = e.message; button.disabled = false; return null; }
}
for (const b of document.querySelectorAll('button.show')) b.addEventListener('click', () => showWay(b.dataset.kind, document.getElementById(b.dataset.out), b.dataset.part, undefined, b.parentElement.querySelector('.said'), b, b.dataset.also ? document.getElementById(b.dataset.also) : null));
$('#other-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('#other-name'), name = input.value.trim(), said = $('#other-said');
  if (!name) { said.textContent = 'Give this AI a name first.'; return; }
  const j = await showWay('other', $('#other-json'), 'json', name, said, $('#other-show'));
  if (j && j.ai.name !== name) said.textContent = `A connected AI already has a name that reads like that (${j.ai.name}). These are its settings, with its own key: an app set up with them speaks as ${j.ai.name}. Pick another name to connect a second app.`;
});

// ---- direct Claude API (starts OFF by default; session-only or automated env/file/stdin key) ----
let claudeApi = null;
const API_SOURCE_LABEL = { env: 'from ANTHROPIC_API_KEY', file: 'from key file', stdin: 'from stdin', session: 'session key in memory', none: '' };
const fmtTok = (n) => {
  const v = Number(n) || 0;
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1000) return `${(v / 1000).toFixed(1)}k`;
  return String(v);
};
const fmtCents = (c) => `$${((Number(c) || 0) / 100).toFixed(2)}`;
function drawTokens() {
  const chip = $('#token-chip'), panel = $('#token-panel');
  if (!chip || !panel) return;
  const st = claudeApi, t = st?.tokens;
  const showMeter = !!(st && t && ((st.configured && st.enabled) || t.todayTotal > 0));
  chip.hidden = !showMeter;
  if (!showMeter) {
    panel.hidden = true;
    chip.setAttribute('aria-expanded', 'false');
    return;
  }
  const over = t.remainingCents <= 0;
  const warn = !over && (t.capPct >= 75 || (t.hoursToCapAtPace !== null && t.hoursToCapAtPace <= 1));
  chip.className = `tab board-line token-chip${over ? ' over' : warn ? ' warn' : ''}`;
  panel.className = `token-panel${over ? ' over' : warn ? ' warn' : ''}`;
  const paceBit = t.lastHourTotal > 0 ? ` (${fmtTok(t.lastHourTotal)}/hr)` : '';
  const trajBit = over ? ' cap reached' : t.hoursToCapAtPace !== null ? ` · ~${t.hoursToCapAtPace}h left` : '';
  chip.textContent = `Tokens: ${fmtTok(t.todayTotal)}${paceBit} · ${fmtCents(st.spentTodayCents)}/${fmtCents(st.dailyCapCents)}${trajBit}`;
  chip.title = `Today: ${t.todayInput.toLocaleString()} in · ${t.todayOutput.toLocaleString()} out (${t.callsToday} calls). Click for hourly trajectory & breakdown.`;
  const modelLabel = (id) => (st.models ?? []).find(x => x.id === id)?.label ?? id;
  const adjust = el('button', { type: 'button', class: 'ghost small', text: 'Adjust model or cap' });
  adjust.addEventListener('click', () => { show('connect'); $('#claude-api-way')?.scrollIntoView({ block: 'nearest' }); });
  const trajWords = over
    ? 'Daily cap reached — raise the cap, wait until the next UTC day, or restart Haus.'
    : t.lastHourCalls === 0
      ? 'Idle in the last hour.'
      : t.hoursToCapAtPace !== null
        ? `At this pace (${fmtCents(t.lastHourCents)}/hr): ~${t.hoursToCapAtPace} hrs until your ${fmtCents(st.dailyCapCents)} daily cap.`
        : 'Well within your daily cap at this pace.';
  const estBit = typeof t.todayEstCostCents === 'number' && t.todayTotal > 0
    ? ` · est. actual API cost ${t.todayEstCostCents < 1 ? `<$0.01 (${t.todayEstCostCents.toFixed(2)}¢)` : fmtCents(t.todayEstCostCents)}`
    : '';
  const kids = [
    el('div', { class: 'row' }, el('strong', { text: 'Claude API tokens and hourly trajectory' }), adjust),
    el('progress', { value: String(Math.min(st.spentTodayCents, st.dailyCapCents)), max: String(Math.max(1, st.dailyCapCents)) }),
    el('p', { text: `Daily cap reserved: ${fmtCents(st.spentTodayCents)} of ${fmtCents(st.dailyCapCents)} (${fmtCents(t.remainingCents)} left · ${t.capPct}%)${estBit}. Resets each day (UTC) and whenever Haus restarts.` }),
    el('p', { text: `Last hour: ${t.lastHourTotal.toLocaleString()} tok (${t.lastHourInput.toLocaleString()} in · ${t.lastHourOutput.toLocaleString()} out · ${fmtCents(t.lastHourCents)}/hr across ${t.lastHourCalls} ${t.lastHourCalls === 1 ? 'call' : 'calls'}). ${trajWords}` }),
    el('p', { text: `Today: ${t.todayTotal.toLocaleString()} tok (${t.todayInput.toLocaleString()} in · ${t.todayOutput.toLocaleString()} out) across ${t.callsToday} ${t.callsToday === 1 ? 'call' : 'calls'}.` }),
  ];
  if (t.last) {
    kids.push(el('p', { text: `Last reply (${modelLabel(t.last.model)}): ${t.last.inputTokens.toLocaleString()} in · ${t.last.outputTokens.toLocaleString()} out (${t.last.totalTokens.toLocaleString()} tok) · cap reserved ${fmtCents(t.last.chargedCents)}.` }));
  }
  if (t.recent?.length > 1) {
    kids.push(el('ul', {}, ...t.recent.map(c => el('li', { text: `${clock(c.at)} · ${modelLabel(c.model)} · ${c.inputTokens.toLocaleString()} in / ${c.outputTokens.toLocaleString()} out · ${fmtCents(c.chargedCents)}` }))));
  }
  kids.push(el('p', { class: 'hint', text: 'Tracks direct Claude API calls made by Haus. Haus reserves the worst-case cost in whole cents (fail-closed), so actual Haiku spend is often much lower than the amount reserved.' }));
  panel.replaceChildren(...kids);
}
$('#token-chip')?.addEventListener('click', () => {
  const panel = $('#token-panel'), chip = $('#token-chip');
  if (!panel || !chip) return;
  panel.hidden = !panel.hidden;
  chip.setAttribute('aria-expanded', String(!panel.hidden));
  if (!panel.hidden) drawTokens();
});
function syncToOptions() {
  const list = aisNow?.list ?? [], apiOn = !!(claudeApi?.configured && claudeApi?.enabled);
  const names = [...list.map(k => k.name), ...(apiOn ? ['Claude (API)'] : [])];
  const to = $('#to'), was = to.value;
  to.replaceChildren(el('option', { value: '', text: 'To everyone' }), ...names.map(n => el('option', { value: n, text: `Only ${n}` })));
  to.value = names.includes(was) ? was : '';
  if (to.value !== was) to.dispatchEvent(new Event('change'));
}
function drawClaudeStream(d) {
  if (!d) return;
  if (d.done) {
    $('#claude-stream')?.remove();
    if (d.error && !d.aborted) $('#say-note').textContent = d.error;
    if (d.messageId && !shown.has(d.messageId)) void load();
    return;
  }
  $('#welcome')?.remove();
  const near = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - NEAR_BOTTOM_PX;
  let art = $('#claude-stream');
  if (!art) {
    art = el('article', { class: 'msg streaming', id: 'claude-stream', 'aria-live': 'polite' },
      el('b', {}, el('span', { text: d.who || 'Claude (API)' }), el('span', { class: 'tag', text: 'AI' })),
      el('p', { text: 'Thinking…' }));
    thread.append(art);
  }
  const p = art.querySelector('p');
  if (p) p.textContent = d.text ? d.text : 'Thinking…';
  if (near) window.scrollTo(0, document.documentElement.scrollHeight);
}
function drawClaudeApi(st) {
  if (!st) return;
  claudeApi = st;
  if (!st.inFlight) $('#claude-stream')?.remove();
  const sel = $('#claude-api-model');
  if (sel && Array.isArray(st.models)) {
    const existing = [...sel.options].map(o => o.value).join(',');
    const next = st.models.map(m => m.id).join(',');
    if (existing !== next) {
      sel.replaceChildren(...st.models.map(m => el('option', { value: m.id, text: `${m.label} — ${m.summary}` })));
    }
    if (document.activeElement !== sel) sel.value = st.model;
  }
  const cap = $('#claude-api-cap');
  if (cap && document.activeElement !== cap) cap.value = (st.dailyCapCents / 100).toFixed(2);
  const maxOut = $('#claude-api-max-out');
  if (maxOut && document.activeElement !== maxOut && st.maxOutputTokens) {
    const val = String(st.maxOutputTokens);
    if (![...maxOut.options].some(o => o.value === val)) {
      maxOut.append(el('option', { value: val, text: `${val} (custom)` }));
    }
    maxOut.value = val;
  }
  const toggle = $('#claude-api-toggle');
  if (toggle) {
    toggle.hidden = !st.configured;
    toggle.textContent = st.enabled ? 'Turn off' : 'Turn Claude API on';
    toggle.className = st.enabled ? 'ghost' : 'solid';
    toggle.setAttribute('aria-pressed', st.enabled ? 'true' : 'false');
  }
  const clear = $('#claude-api-clear');
  if (clear) clear.hidden = !st.configured;
  const status = $('#claude-api-status');
  if (status) {
    const m = (st.models ?? []).find(x => x.id === st.model);
    const spent = (st.spentTodayCents / 100).toFixed(2);
    const lim = (st.dailyCapCents / 100).toFixed(2);
    const src = API_SOURCE_LABEL[st.source] || st.source;
    const tok = st.tokens ? ` · ${fmtTok(st.tokens.todayTotal)} tok today (${fmtTok(st.tokens.lastHourTotal)}/hr)` : '';
    status.textContent = st.configured && st.enabled
      ? `On (${src}) · ${m?.label ?? st.model}${tok} · $${spent} / $${lim} cap${st.inFlight ? ' · replying…' : ''}`
      : st.configured
        ? `Off (key ready ${src} — starts off by default for safety)${tok} · $${spent} / $${lim} cap.`
        : `Off (no key loaded). Today's spend: $${spent} / $${lim} cap.`;
  }
  syncToOptions(); drawHere(); calm();
}
$('#claude-api-key-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('#claude-api-key'), save = $('#claude-api-save'), said = $('#claude-api-said');
  const apiKey = input.value.trim();
  if (!apiKey) { said.className = 'said bad'; said.textContent = 'Paste an Anthropic API key first.'; return; }
  save.disabled = true; said.className = 'said'; said.textContent = 'Saving key in memory…';
  try {
    const st = await api('/api/claude/config', { apiKey });
    input.value = '';
    drawClaudeApi(st);
    said.textContent = 'Key active for this session only (never saved to disk). Just message the room as usual and Claude (API) will stream replies live.';
  } catch (err) {
    said.className = 'said bad'; said.textContent = err.message;
  }
  save.disabled = false;
});
$('#claude-api-toggle')?.addEventListener('click', async () => {
  const toggle = $('#claude-api-toggle'), said = $('#claude-api-said');
  if (!claudeApi?.configured) return;
  toggle.disabled = true; said.className = 'said';
  try {
    const st = await api('/api/claude/config', { enabled: !claudeApi.enabled });
    drawClaudeApi(st);
    said.textContent = st.enabled ? 'Claude API is now on for this session. Message the Room as usual for live-streaming replies.' : 'Claude API is now off. Your key stays staged in memory until you clear it or close Haus.';
  } catch (err) {
    said.className = 'said bad'; said.textContent = err.message;
  }
  toggle.disabled = false;
});
$('#claude-api-clear')?.addEventListener('click', async () => {
  const clear = $('#claude-api-clear'), said = $('#claude-api-said');
  clear.disabled = true; said.className = 'said';
  try {
    drawClaudeApi(await api('/api/claude/config', { clearKey: true }));
    $('#claude-api-key').value = '';
    said.textContent = 'API key cleared from memory and Claude API turned off.';
  } catch (err) {
    said.className = 'said bad'; said.textContent = err.message;
  }
  clear.disabled = false;
});
$('#claude-api-opts-save')?.addEventListener('click', async () => {
  const btn = $('#claude-api-opts-save'), said = $('#claude-api-said');
  const model = $('#claude-api-model').value;
  const dollars = Number($('#claude-api-cap').value);
  const maxOutputTokens = Number($('#claude-api-max-out')?.value || 2048);
  if (!Number.isFinite(dollars) || dollars < 0.10 || dollars > 100) {
    said.className = 'said bad'; said.textContent = 'Daily cap must be between $0.10 and $100.00.'; return;
  }
  btn.disabled = true; said.className = 'said';
  try {
    drawClaudeApi(await api('/api/claude/config', { model, dailyCapCents: Math.round(dollars * 100), maxOutputTokens }));
    said.textContent = 'Saved Claude API model, daily cap, and max output tokens.';
  } catch (err) {
    said.className = 'said bad'; said.textContent = err.message;
    // Not saved (a cancelled password, say): show what Haus holds, not what was typed.
    try { const st = (await api('/api/room')).claudeApi; if (st) $('#claude-api-cap').value = (st.dailyCapCents / 100).toFixed(2); } catch { /* next refresh */ }
  }
  btn.disabled = false;
});

// ---- the connections you made: who is who, and Revoke ----
const KIND = { 'claude-desktop': 'Claude Desktop', 'claude-code': 'Claude Code', gemini: 'Gemini', other: 'another AI app' };
// Revoke, then Confirm revoke: the same two presses as signing. Which line is armed is kept here, not on the
// button, because the list is drawn again whenever an AI checks in.
let aisNow = null, revoking = { id: '', at: 0, back: 0 }, renaming = { id: '', value: '' };
let idlePolicyNow = { timeoutMinutes: 15, maxCalls: 20 }, idleUsageNow = {};
$('#self-name').addEventListener('change', async () => {
  const box = $('#self-name'), cbox = $('#self-name-confirm');
  if (!box.checked) {
    cbox.hidden = true; cbox.replaceChildren();
    try { const r = await api('/api/selfname', { allow: false, source: 'connect' }); selfName = r.selfName; if (r.permissions) { permsNow = r.permissions; drawPermissions(); } $('#ais-said').textContent = ''; } catch (e) { $('#ais-said').textContent = e.message; }
    box.checked = selfName;
    return;
  }
  box.checked = false;
  cbox.replaceChildren(el('div', { class: 'confirm-box' },
    el('span', { text: 'Confirm: let each connected AI pick its own display name once (plain words only; you can rename it afterwards).' }),
    el('button', { type: 'button', class: 'solid small', id: 'self-name-go', text: 'Confirm', on: { click: async () => {
      cbox.hidden = true; cbox.replaceChildren();
      try { const r = await api('/api/selfname', { allow: true, confirm: true, source: 'connect' }); selfName = r.selfName; if (r.permissions) { permsNow = r.permissions; drawPermissions(); } $('#ais-said').textContent = ''; } catch (e) { $('#ais-said').textContent = e.message; }
      box.checked = selfName;
    } } }),
    el('button', { type: 'button', class: 'ghost small', text: 'Cancel', on: { click: () => { cbox.hidden = true; cbox.replaceChildren(); box.checked = selfName; } } })));
  cbox.hidden = false;
});
function drawAis(a) {
  if (!a) return;
  aisNow = a;
  const box = $('#ais'), list = a.list ?? [];
  // Who a message can be for: everyone, or one connected AI alone.
  syncToOptions();
  drawHere(); calm();
  const typing = document.activeElement?.id === 'rename-name';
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
        for (const id of ['desktop-json', 'code-cmd', 'gemini-cmd', 'gemini-json', 'other-json']) hideWay($(`#${id}`));   // one of them may show the key that is gone
      }
      catch (e) { $('#ais-said').textContent = e.message; drawAis(aisNow); }
    });
    const sig = k.signatureName ?? deriveSignatureName(k.id);
    // Rename: yours alone. The line stays open while the list is drawn again (an AI checking in redraws it).
    if (renaming.id === k.id) {
      const input = el('input', { type: 'text', id: 'rename-name', maxlength: '40', autocomplete: 'off', value: renaming.value, 'aria-label': `New name for ${k.name}` });
      input.value = renaming.value;
      input.addEventListener('input', () => { renaming.value = input.value; });
      const seedBtn = el('button', {
        type: 'button',
        class: 'ghost small',
        text: `Use key-born: ${sig.suggestedName}`,
        title: `Derived from this key's public fingerprint (${sig.badge})`,
        on: { click: () => { input.value = sig.suggestedName; renaming.value = sig.suggestedName; input.focus(); } },
      });
      const form = el('form', { class: 'add conn', 'data-id': k.id }, face(k.id), input,
        el('button', { type: 'submit', class: 'ghost small', text: 'Save name' }), seedBtn, el('button', { type: 'button', class: 'ghost small', text: 'Cancel', on: { click: () => { renaming = { id: '', value: '' }; drawAis(aisNow); } } }));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        try { const r = await api(`/api/keys/${k.id}`, { rename: input.value }); renaming = { id: '', value: '' }; $('#ais-said').textContent = ''; drawAis(r.ais); }
        catch (err) { $('#ais-said').textContent = err.message; }
      });
      return form;
    }
    // Its own limit: optional for any AI, and yours alone to set. "No limit of its own" follows the level for all.
    const limit = el('select', { class: 'limit', 'aria-label': `The most ${k.name} may do` }, el('option', { value: '', text: 'no limit of its own' }), ...CONTROL.slice(0, FULL).map((w, n) => el('option', { value: String(n), text: `at most: ${w}` })));
    limit.value = k.cap === undefined ? '' : String(k.cap);
    limit.addEventListener('change', async () => {
      try { drawAis((await api(`/api/keys/${k.id}`, { limit: limit.value === '' ? null : Number(limit.value) })).ais); $('#ais-said').textContent = ''; }
      catch (e) { $('#ais-said').textContent = e.message; drawAis(aisNow); }
    });
    const rename = el('button', { type: 'button', class: 'ghost small', text: 'Rename', 'aria-label': `Rename ${k.name}`, on: { click: () => { renaming = { id: k.id, value: k.name }; drawAis(aisNow); $('#rename-name')?.focus(); } } });
    // Every name it had, for good: who changed it and when.
    const names = (k.was ?? []).map(w => `${w.name} until ${when(w.at)} (${w.by === 'ai' ? 'it chose a new name itself' : 'you renamed it'})`).join('; ');
    const iu = idleUsageNow[k.id] ?? { calls: 0, minutes: 0, paused: false };
    const idleReset = (iu.calls > 0 || iu.paused) ? el('button', { type: 'button', class: 'ghost small', text: 'Reset idle', on: { click: async () => {
      try { const r = await api('/api/idle-policy', { resetAiKeyId: k.id }); idlePolicyNow = r.idlePolicy; idleUsageNow = r.idleUsage; drawAis(aisNow); }
      catch (e) { $('#ais-said').textContent = e.message; }
    } } }) : null;
    return el('p', { class: 'conn', 'data-id': k.id },
      face(k.id), el('span', { class: 'ai', text: k.name }), el('span', { class: 'tag', text: 'AI' }),
      el('span', { class: 'tag', title: `Key-derived tamper cue (key-born name suggestion: ${sig.suggestedName})`, text: sig.badge }),
      iu.paused ? el('span', { class: 'tag risk-high', text: 'idle_paused' }) : null,
      formerly(k) ? el('span', { class: 'tag was', text: `formerly ${formerly(k).name}` }) : null,
      el('span', { class: 'hint', text: ` ${KIND[k.kind] ?? 'AI app'}, connected ${when(k.at)}; ${k.usedAt ? `last here ${when(k.usedAt)}` : 'not here since Haus started'}${names ? `. Earlier names: ${names}` : ''}. Idle: ${iu.calls}/${idlePolicyNow.maxCalls} Haus requests, ${iu.minutes}/${idlePolicyNow.timeoutMinutes} min. ` }),
      limit, el('span', { text: ' ' }), rename, idleReset, b);
  }) : [el('p', { class: 'hint', text: 'No AI is connected with its own key yet.' })]));
  if (list.length) {
    const minIn = el('input', { type: 'number', min: '1', max: '1440', value: String(idlePolicyNow.timeoutMinutes), class: 'num-short', 'aria-label': 'Idle timeout minutes' });
    const callIn = el('input', { type: 'number', min: '1', max: '1000', value: String(idlePolicyNow.maxCalls), class: 'num-short', 'aria-label': 'Max idle Haus requests' });
    const saveIdle = el('button', { type: 'button', class: 'ghost small', text: 'Save idle limit', on: { click: async () => {
      try {
        const r = await api('/api/idle-policy', { timeoutMinutes: Number(minIn.value), maxCalls: Number(callIn.value) });
        idlePolicyNow = r.idlePolicy; idleUsageNow = r.idleUsage; $('#ais-said').textContent = 'Idle limit saved.'; drawAis(aisNow);
      } catch (e) { $('#ais-said').textContent = e.message; minIn.value = String(idlePolicyNow.timeoutMinutes); callIn.value = String(idlePolicyNow.maxCalls); }
    } } });
    box.append(el('p', { class: 'hint idle-policy-bar' },
      el('strong', { text: 'Idle limit (human-only): ' }),
      el('span', { text: 'After ' }), minIn, el('span', { text: ' min with no activity from you (in Home or signed-in Remote Mode), Haus counts every AI read and write (except progress on a plan you signed) up to ' }), callIn,
      el('span', { text: ' Haus requests, then returns idle_paused until you send or change something in Home (reading and scrolling do not count; talking to your AI in its own app does not count as activity in Home) or tap Reset. A long job you asked for in words pauses after the limit unless it is a signed plan (survives restarts). ' }), saveIdle));
  }
  if (typing) $('#rename-name')?.focus();
  $('#self-name').checked = selfName;
  const old = a.legacy ?? { allowed: false, last: null };
  const legacyConfirm = el('div', { hidden: true });
  const flip = old.allowed ? el('button', { type: 'button', class: 'ghost small', text: 'Turn the old key off' }) : el('span');
  flip.addEventListener('click', async () => {
    if (old.allowed) {
      flip.disabled = true;
      try { const r = await api('/api/legacy', { allow: false, source: 'connect' }); drawAis(r.ais); if (r.permissions) { permsNow = r.permissions; drawPermissions(); } $('#ais-said').textContent = ''; } catch (e) { $('#ais-said').textContent = e.message; flip.disabled = false; }
      return;
    }
    const ck = el('input', { type: 'checkbox' });
    const go = el('button', { type: 'button', class: 'solid confirm small', disabled: true, text: 'Confirm allow old key', on: { click: async () => {
      go.disabled = true;
      try { const r = await api('/api/legacy', { allow: true, confirm: true, doubleConfirm: true, source: 'connect' }); drawAis(r.ais); if (r.permissions) { permsNow = r.permissions; drawPermissions(); } $('#ais-said').textContent = ''; } catch (e) { $('#ais-said').textContent = e.message; go.disabled = false; }
    } } });
    ck.addEventListener('change', () => { go.disabled = !ck.checked; });
    legacyConfirm.replaceChildren(el('div', { class: 'confirm-box high' },
      el('span', { text: 'High risk: the old shared key lets any local process that reads ai-token connect as an unverified AI.' }),
      el('label', {}, ck, el('span', { text: ' Step 1 of 2: I understand this lowers identity isolation' })), go,
      el('button', { type: 'button', class: 'ghost small', text: 'Cancel', on: { click: () => { legacyConfirm.hidden = true; legacyConfirm.replaceChildren(); } } })));
    legacyConfirm.hidden = false;
  });
  $('#old-key').replaceChildren(el('p', { class: 'hint' },
    el('span', { text: old.allowed
      ? `The old shared key is ON. Haus can't tell apps on it apart, so it shows them as "(unverified)" and lets them read and post only.${old.last ? ` Last used by ${old.last.who}, ${when(old.last.at)}.` : ' Not used since Haus started.'} `
      : old.denied
        ? `An app calling itself "${old.denied.who}" tried the old shared key (${when(old.denied.at)}) and was refused. The old key lets nothing in any more: connect that app again above, for its own key and mask.`
        : 'Only the keyed connections listed here reach Haus. The old shared key from Haus before v0.2 lets nothing in: every AI needs its own key and a mask.' }), flip), legacyConfirm);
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
      `board: ${d.counts.tasks} tasks, ${d.counts.notebooks} AI notes, ${d.counts.friction ?? 0} friction entries`,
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
  calm();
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
        el('p', { class: 'who' }, el('span', { text: `${holder(t.owner)} · #${t.id} · ${when(t.updatedAt)}` }), t.taint ? el('span', { class: 'tag taint', title: t.taint, text: 'from outside' }) : null),
        t.notes ? el('p', { class: 'tnotes', text: t.notes }) : null,
        // Plans an AI put up for this task: each a button to its card in the room.
        t.planStates?.length ? el('p', { class: 'hint tplans' }, el('span', { text: 'Plans for it: ' }), ...t.planStates.flatMap((x, i) => [i ? el('span', { text: ', ' }) : null,
          el('button', { type: 'button', class: 'reply', text: `${x.id} (${x.state})`, 'aria-label': `Show plan ${x.id}`, on: { click: () => { const c = cards.get(x.id); if (c) { show('room'); c.scrollIntoView({ block: 'center' }); c.classList.add('flash'); setTimeout(() => c.classList.remove('flash'), FLASH_MS); } } } })])) : null,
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
  $('#notes-part').hidden = !notes.size;
  if (!notes.size) { box.replaceChildren(el('p', { class: 'hint', text: 'No AI has left notes yet.' })); return; }
  box.replaceChildren(...[...notes.values()].sort((a, b) => b.at - a.at).map(n => el('details', { class: 'way note', 'data-ai': n.ai, open: open.has(n.ai) },
    el('summary', {}, el('span', { class: 'ai', text: n.ai }), el('span', { class: 'tag', text: 'AI' }), n.taint ? el('span', { class: 'tag taint', title: n.taint, text: 'from outside' }) : null, el('span', { class: 'hint', text: ` ${n.text.length} characters, saved ${when(n.at)}` })),
    el('pre', { text: n.text }))));
}

// ---- Quit Haus: how Haus stops from the page (in the app window, closing the window does the same) ----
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
let topQuitArmed = false, topQuitTimer = 0;
$('#top-quit')?.addEventListener('click', async () => {
  const b = $('#top-quit'); if (!b) return;
  if (!topQuitArmed) {
    topQuitArmed = true; b.textContent = 'Confirm quit?';
    clearTimeout(topQuitTimer);
    topQuitTimer = setTimeout(() => { topQuitArmed = false; b.textContent = 'Quit Haus'; }, 4000);
    return;
  }
  clearTimeout(topQuitTimer); topQuitArmed = false; b.disabled = true; b.textContent = 'Quitting…';
  try { await api('/api/quit', {}); hasQuit(); } catch { b.textContent = 'Quit Haus'; }
  b.disabled = false;
});

show(location.hash.slice(1), false);
load().then((ok) => { if (ok) listen(); else reconnect(); });

// ---- your AI's setup suggestion: preview, then approve or decline. Nothing applies before you approve. ----
// A suggestion that asks for full freedom says what that means, and takes two presses to approve.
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
  const decide = (approve, extra = {}) => async () => {
    for (const b of card.querySelectorAll('button')) b.disabled = true;
    try { const r = await api('/api/setup', approve ? { approve, id: p.id, ...extra } : { approve, id: p.id, reason: why.value }); if (!approve) setLook(currentLook); setSetup(r); refreshPermissions(); }
    catch (e) { note.textContent = e.message; for (const b of card.querySelectorAll('button')) b.disabled = false; }
  };
  let armedAt = 0, back = 0;
  const use = el('button', { type: 'button', class: 'solid', text: 'Use this setup' });
  use.addEventListener('click', () => {
    if (p.control < 3) { decide(true, p.control >= 1 ? { confirm: true } : {})(); return; }
    if (!armedAt) {
      armedAt = Date.now(); use.textContent = `Confirm level ${p.control} (${CONTROL[p.control]})`; use.classList.add('confirm');
      note.textContent = `High risk: this sets level ${p.control} ("${CONTROL[p.control]}"). Press Confirm within ${CONFIRM_MS / 1000} seconds.`;
      back = setTimeout(() => { armedAt = 0; use.textContent = 'Use this setup'; use.classList.remove('confirm'); note.textContent = ''; }, CONFIRM_MS); return;
    }
    if (Date.now() - armedAt < ARM_MS) return;
    clearTimeout(back); decide(true, { confirm: true, doubleConfirm: true })();
  });
  // The same five parts as every approval. What the look holds is the AI's choice of values; the words about what
  // approving does are Haus's. The AI's reason is its own, and stands apart.
  const freer = p.control > control ? `That is more freedom than now ("${CONTROL[control]}").` : p.control < control ? `That is less freedom than now ("${CONTROL[control]}").` : 'That is the level you have now.';
  const fields = Object.entries(p.look ?? {}).filter(([, v]) => ['string', 'number'].includes(typeof v));
  const card = el('section', { class: 'msg plan setup-card', id: 'setup-card', 'aria-label': 'Setup suggestion from your AI' },
    approval({ who: p.by, key: p.key, asks: 'suggests a setup for your Home.',
      conclusion: `If you use it: your Home takes the look "${p.look?.name ?? 'custom'}", and all your AIs may act at "${CONTROL[p.control] ?? p.control}" (level ${p.control}).`,
      vault: p.control >= FULL ? LEVEL_MEANS[FULL] : '',
      follows: [freer, ...(p.control < FULL ? [LEVEL_MEANS[p.control] ?? ''] : ['Drafted tasks go on the board at once (undoable). Every AI plan in Haus still waits for your signature at every level.']),
        'Both are yours to change again at any time: the look under "Change the look", the level on the Connect tab. Preview shows the look without applying it.'].filter(Boolean),
      details: el('ul', { class: 'look-fields' }, el('li', { text: `How freely it may act: ${CONTROL[p.control] ?? p.control} (level ${p.control})` }), ...fields.map(([k, v]) => el('li', { text: `${k}: ${v}` }))),
      label: `Details: the ${fields.length} look values and the level, as ${p.by} sent them`, aiWords: [p.why || 'It gave no reason.'] }),
    el('div', { class: 'row' }, prev, use,
      el('button', { type: 'button', class: 'ghost', text: 'No thanks', on: { click: decide(false) } }), why,
      el('a', { href: '/setup', class: 'tab link', text: 'Pick it myself' }), note));
  const w = $('#welcome');
  if (w) w.after(card); else thread.append(card);
  card.scrollIntoView({ block: 'nearest' });
}

// ---- which model for which work (v0.2.11): the person's table, what Haus learned, and its suggestions. All text. ----
const ROUTE_KINDS = { question: 'A quick question', news: 'A news or status check', tidy: 'Tidying notes or the board', fix: 'Fixing a bug', build: 'Building a feature', review: 'Reviewing work', design: 'A design call', security: 'Security or data' };
const ROUTE_TIERS = { light: 'lightest', standard: 'everyday', deep: 'strongest' };
let routing = null;
function drawRouting() {
  const part = $('#routing-part'); if (!routing) return; part.hidden = false;
  const body = $('#routing-table tbody'); body.replaceChildren();
  const pick = (name, opts, value) => { const s = el('select', { 'aria-label': name }); for (const [v, t] of Object.entries(opts)) { const o = el('option', { value: v, text: t }); if (v === value) o.selected = true; s.append(o); } s.addEventListener('change', () => { $('#routing-save').disabled = false; }); return s; };
  for (const [k, words] of Object.entries(ROUTE_KINDS)) {
    const r = routing.table[k];
    body.append(el('tr', { 'data-kind': k }, el('th', { scope: 'row', text: words }), el('td', {}, pick(`${words}: model`, ROUTE_TIERS, r.tier)), el('td', {}, pick(`${words}: effort`, { low: 'low', medium: 'medium', high: 'high' }, r.effort))));
  }
  const done = routing.outcomes ?? [], ok = done.reduce((n, o) => n + o.ok, 0), moved = done.reduce((n, o) => n + o.moved, 0);
  $('#routing-sum').textContent = ok + moved ? `The table (${ok} finished well, ${moved} moved up; ${routing.learned} learned words)` : 'The table';
  const learned = $('#routing-learned'); learned.replaceChildren(...(routing.learnedWords ?? []).slice(0, 12).map(l => el('li', { text: `"${l.word}" reads as ${ROUTE_KINDS[l.kind]?.toLowerCase() ?? l.kind} (${l.n} times, never moved up)` })));
  const sug = $('#routing-suggest'); sug.replaceChildren();
  for (const s of routing.suggest ?? []) {
    const b = el('button', { type: 'button', class: 'ghost small', text: `Use the ${ROUTE_TIERS[s.to]} model` });
    b.addEventListener('click', () => saveRouting({ [s.kind]: { tier: s.to, effort: routing.table[s.kind].effort } }));
    sug.append(el('li', {}, el('span', { text: `${ROUTE_KINDS[s.kind]}: had to move up ${s.moves} times this week at the ${ROUTE_TIERS[s.from]} model. ` }), b));
  }
}
async function saveRouting(table) {
  const said = $('#routing-said');
  try { routing = await api('/api/routing', { table }); said.textContent = 'Saved.'; $('#routing-save').disabled = true; drawRouting(); } catch (e) { said.textContent = e.message; }
}
$('#routing-save').addEventListener('click', () => {
  const table = {}; for (const tr of document.querySelectorAll('#routing-table tbody tr')) { const [t, e] = tr.querySelectorAll('select'); table[tr.dataset.kind] = { tier: t.value, effort: e.value }; }
  void saveRouting(table);
});
fetch('/api/routing', { headers: localHeaders() }).then(r => r.ok ? r.json() : null).then(j => { if (j) { routing = j; drawRouting(); } }).catch(() => {});
for (const [id, fallback] of [['#export', 'haus-room.json'], ['#friction-md', 'haus-friction.md'], ['#friction-json', 'haus-friction.json']]) {
  const link = $(id);
  if (link) link.addEventListener('click', async (ev) => {
    if (!localToken) return;
    ev.preventDefault();
    try {
      const r = await fetch(link.getAttribute('href'), { headers: localHeaders() });
      if (!r.ok) return;
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = fallback; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { /* ignore */ }
  });
}

// ---- v0.2.12: safe-by-default first-launch setup & unified Permissions view ----
let permsRefreshTimer = 0;
function refreshPermissions() {
  clearTimeout(permsRefreshTimer);
  permsRefreshTimer = setTimeout(async () => {
    try { permsNow = await api('/api/permissions'); drawPermissions(); } catch { /* offline */ }
  }, 150);
}
// ---- v0.3.3 (owner, 2026-12-18): Institution or Everyday, chosen on the first-run split screen ----
// The split screen replaces the v0.2.12 first-launch permissions card: picking a mode also finishes the first run.
// Everyday, and allowing one extra in Institution mode, ask for the Home password when one is set (api() asks).
let modeNow = null;
const EXTRA_ROW = { 'claude-api': ['Off. Haus answers no Claude API request.', 'You can turn it on with your key'], 'remote-ai': ['Off. Web AIs can\'t sign in.', 'You can use it (needs Remote Mode, set up by whoever installed Haus)'],
  'high-freedom': ['Levels 0 to 2', 'Levels 0 to 4'], 'self-name': ['Off. Each AI keeps the name you gave it.', 'You can turn it on'] };
function drawMode(v = modeNow) {
  if (v) modeNow = v;
  const m = modeNow;
  if (!m) return;
  const box = $('#mode-choice');
  if (box) {
    box.hidden = m.chosen;
    if (protectionNow) $('#home-choice').hidden = protectionNow.homeChoiceMade !== false || !m.chosen;
    const rows = $('#mode-diff-extras');
    if (rows && !rows.children.length) rows.replaceChildren(...m.extras.map(x => el('tr', {},
      el('th', { scope: 'row', text: x.id === 'high-freedom' ? 'How freely AIs may act' : x.name }),
      el('td', { text: EXTRA_ROW[x.id]?.[0] ?? 'Off' }), el('td', { text: EXTRA_ROW[x.id]?.[1] ?? 'You can turn it on' }))));
  }
  const inst = m.mode === 'institution';
  const on = (id) => m.extras.find(x => x.id === id)?.on !== false;
  $('#claude-api-off').hidden = on('claude-api');
  for (const n of document.querySelectorAll('#claude-api-key-form input, #claude-api-key-form button, #claude-api-key-form select')) n.disabled = !on('claude-api');
  $('#self-name-off').hidden = on('self-name');
  $('#self-name').disabled = !on('self-name');
  $('#mode-now').replaceChildren(el('strong', { text: `${inst ? 'Institution' : 'Everyday'} mode${m.chosen ? '' : ' (not chosen yet)'}.` }), document.createTextNode(inst
    ? ' Add-ons are off unless you allowed one below. Haus turns their requests away, and AI freedom stops at level 2.'
    : ' The add-ons can be used. Each needs a step from you before it does anything (your Claude API key, Remote Mode, raising the level, or a tick).'));
  const sw = $('#mode-switch');
  sw.textContent = inst ? 'Switch to Everyday mode' : 'Switch to Institution mode';
  $('#mode-switch-note').textContent = inst ? (protectionNow?.password ? 'Asks for your Home password. Logged.' : 'Logged in the Permissions log.') : 'Turns every add-on off at once, including any you allowed one by one before. Logged.';
  $('#mode-extras-part').hidden = !inst;
  $('#mode-extras-say').textContent = 'Allow one add-on while staying in Institution mode (only the add-ons this version has are listed):';
  $('#mode-extras').replaceChildren(...m.extras.map(x => {
    const ck = el('input', { type: 'checkbox', id: `extra-${x.id}` });
    ck.checked = x.allowed;
    ck.addEventListener('change', () => setExtra(x.id, ck.checked, ck));
    return el('li', {}, el('label', {}, ck, el('strong', { text: ` ${x.name}` })), el('span', { class: 'hint', text: ` ${x.what}` }));
  }));
}
async function pickMode(mode, said) {
  said.className = 'said'; said.textContent = '';
  try {
    const r = await api('/api/mode', { mode, confirm: true });
    drawMode(r.mode); if (typeof r.control === 'number') { control = r.control; drawLevels(); } if (r.permissions) { permsNow = r.permissions; drawPermissions(); }
    const done = `Haus runs in ${mode === 'institution' ? 'Institution' : 'Everyday'} mode now.`;
    said.textContent = done; announce(done);   // the split screen hides itself: the screen reader still hears it
    guide();
    if (said.closest('[hidden]')) { const next = $('#home-choice:not([hidden]) p') ?? $('#say'); if (next) { if (!next.matches('textarea')) next.setAttribute('tabindex', '-1'); next.focus({ preventScroll: true }); } }
  } catch (e) { said.className = 'said bad'; said.textContent = e.message; }
}
async function setExtra(id, on, ck) {
  const said = $('#mode-part-said');
  said.className = 'said'; said.textContent = '';
  try { const r = await api('/api/extras', { id, on, confirm: true }); drawMode(r.mode); if (r.permissions) { permsNow = r.permissions; drawPermissions(); } }
  catch (e) { ck.checked = !on; said.className = 'said bad'; said.textContent = e.message; }
}
$('#mode-pick-institution')?.addEventListener('click', () => pickMode('institution', $('#mode-said')));
$('#mode-pick-everyday')?.addEventListener('click', () => pickMode('everyday', $('#mode-said')));
$('#mode-switch')?.addEventListener('click', () => pickMode(modeNow?.mode === 'institution' ? 'everyday' : 'institution', $('#mode-part-said')));
async function undoPerm(target, keyId) {
  const said = $('#perm-said');
  said.className = 'said'; said.textContent = '';
  try {
    const r = await api('/api/permissions/undo', keyId ? { target, keyId } : { target });
    if (r.permissions) permsNow = r.permissions;
    if (r.control !== undefined) control = r.control;
    if (r.selfName !== undefined) selfName = r.selfName;
    if (r.paused !== undefined) setPaused(r.paused);
    if (r.ais) drawAis(r.ais);
    drawLevels(); drawPermissions(); calm();
    said.textContent = 'Undone.';
  } catch (e) { said.className = 'said bad'; said.textContent = e.message; }
}
const PERM_LABELS = { mode: 'How Haus runs (Institution or Everyday)', extra: 'Add-on allowed in Institution mode', first_run: 'First-launch setup', control: 'AI freedom level', self_name: 'AI self-naming', legacy_key: 'Old shared key',
  ai_connect: 'AI connection', ai_revoke: 'AI revocation', ai_limit: 'Per-AI limit', claude_desktop_config: 'Claude Desktop settings file',
  ai_pause: 'AI access pause', setup_proposal: 'AI setup proposal', file_scope: 'External file scope', outside_access: 'Outside access',
  mask_mint: 'Mask minted', mask_revoke: 'Mask revoked' };
function drawPermissions() {
  const sum = $('#perm-summary'), logBox = $('#perm-log');
  if (!sum || !logBox || !permsNow) return;
  const c = permsNow.current;
  const row = (name, stateText, isOn, desc, actionBtn = null, highRisk = false) => el('div', { class: 'perm-row' },
    el('div', { class: 'perm-meta' },
      el('span', { class: 'perm-name', text: name }),
      el('span', { class: `tag ${isOn ? (highRisk ? 'risk-high' : 'state-on') : 'state-off'}`, text: stateText }),
      el('p', { class: 'hint', text: desc })),
    actionBtn);
  const rows = [
    row('AI freedom level', `level ${c.control}: ${c.controlWord}`, c.control > 0,
      `Auto-accept drafted tasks: ${c.autoDrafts ? 'ON' : 'OFF'}. Plan auto-signing: OFF (every plan waits for your signature).`,
      c.control > 0 ? el('button', { type: 'button', class: 'ghost small', text: 'Undo (back to level 0)', on: { click: () => undoPerm('control') } }) : null,
      c.control >= 3),
    row('AI access (kill switch)', c.paused ? 'PAUSED' : 'OPEN', !c.paused,
      c.paused ? 'All AI requests are blocked until you resume.' : 'Connected AIs may talk in this Home.',
      !c.paused ? el('button', { type: 'button', class: 'ghost small', text: 'Pause AI access', on: { click: () => undoPerm('ai_pause') } }) : null),
    row('AI self-naming', c.selfName ? 'ON' : 'OFF', c.selfName,
      'Whether each connected AI may pick its own display name once.',
      c.selfName ? el('button', { type: 'button', class: 'ghost small', text: 'Undo (turn off)', on: { click: () => undoPerm('self_name') } }) : null),
    row('Old shared key (unverified)', c.legacyKey ? 'ON (high risk)' : 'OFF', c.legacyKey,
      'Legacy unverified shared token (ai-token). Off by default.',
      c.legacyKey ? el('button', { type: 'button', class: 'ghost small', text: 'Undo (turn off)', on: { click: () => undoPerm('legacy_key') } }) : null,
      true),
    row('External config file (Claude Desktop)', c.claudeDesktopWritten.length ? 'WRITTEN' : 'OFF', c.claudeDesktopWritten.length > 0,
      c.claudeDesktopWritten.length ? `Written: ${c.claudeDesktopWritten.map(w => w.file).join(', ')}` : `Not written. Target if enabled: ${c.claudeDesktopTargets.join(', ')}`,
      c.claudeDesktopWritten.length ? el('button', { type: 'button', class: 'ghost small', text: 'Undo external write', on: { click: () => undoPerm('claude_desktop_config') } }) : null,
      true),
    row('Files outside Haus\'s data folder', 'OFF', false, 'AIs have no file read/write scope outside Haus\'s own data folder.'),
    row('Outside / network access', 'OFF', false, 'Local computer only (127.0.0.1). Vault guardrails always require your tap.'),
  ];
  for (const k of c.connectedAis ?? []) {
    rows.push(row(`Connected AI: ${k.name}`, k.cap !== undefined ? `capped at level ${k.cap}` : 'connected', true,
      `${KIND[k.kind] ?? k.kind}, connected ${when(k.at)}.`,
      el('button', { type: 'button', class: 'ghost small', text: `Revoke ${k.name}`, on: { click: () => undoPerm('ai_revoke', k.id) } })));
  }
  sum.replaceChildren(...rows);
  const logs = permsNow.log ?? [];
  const anyOn = c.control > 0 || c.selfName || c.legacyKey || c.claudeDesktopWritten.length > 0;
  if (!logs.length) { logBox.replaceChildren(el('p', { class: 'hint', text: anyOn ? 'No permission changes logged yet since logging began.' : 'No permission changes logged yet. Everything is at its safe OFF default.' })); return; }
  logBox.replaceChildren(...logs.map(e => el('div', { class: 'perm-log-item' },
    el('strong', { text: PERM_LABELS[e.perm] ?? e.perm }),
    el('span', { class: 'tag', text: e.action }),
    e.risk === 'high' ? el('span', { class: 'tag risk-high', text: 'high risk' }) : null,
    e.confirmed !== 'none' ? el('span', { class: 'tag', text: `${e.confirmed} confirm` }) : null,
    el('span', { class: 'hint', text: ` ${when(e.at)} · ${e.from} → ${e.to}${e.detail ? ` (${e.detail})` : ''} · via ${e.source}` }))));
}
$('#perm-reset-all')?.addEventListener('click', () => undoPerm('all_safe'));

// ---- v0.2.15: Masks tab & Owner Mask Minting studio (browser-sandboxed SVG Blob <img>, key-bound only) ----
let masksNow = null;
let mintTargetId = null;
let masksRefreshTimer = 0;
const maskBlobUrls = new Map();
function maskImg(markup, alt, px, cacheKey = '') {
  if (typeof markup !== 'string' || !markup.trim().startsWith('<svg')) return null;
  let url = cacheKey ? maskBlobUrls.get(cacheKey) : '';
  if (!url) {
    url = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml;charset=utf-8' }));
    if (cacheKey) maskBlobUrls.set(cacheKey, url);
  }
  const img = el('img', { src: url, alt: alt || 'AI key mask', width: String(px), height: String(px), class: 'mask-img' });
  if (!cacheKey) {
    const cleanup = () => URL.revokeObjectURL(url);
    img.addEventListener('load', cleanup, { once: true });
    img.addEventListener('error', cleanup, { once: true });
  }
  return img;
}
function miniMaskByKey(aiKeyId, aiName) {
  if (!aiKeyId) return null;
  const m = masksNow?.byKey?.[aiKeyId];
  if (!m?.miniSvg) return null;
  const img = maskImg(m.miniSvg, `${aiName || 'AI'} key mask (${m.archetype}, ${m.label})`, 24, `mini:${m.aiKeyId}:${m.verdict}:${m.traceStamp}`);
  if (!img) return null;
  return el('span', { class: 'mini-mask', title: `${aiName || 'AI'} · ${m.label} (${m.archetype} · ${m.traceStamp})` }, img);
}
function refreshMasks() {
  clearTimeout(masksRefreshTimer);
  masksRefreshTimer = setTimeout(() => {
    api('/api/masks').then(m => { masksNow = m; drawMasks(); drawHere(); }).catch(() => {});
  }, 80);
}
const ORIGIN_LABELS = { co_designed: 'Co-designed together', true_reflection: 'True reflection (AI picked)', crew_deliberation: 'Crew deliberation' };
const prettyWord = (s) => String(s ?? '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

function drawMasks() {
  const roster = $('#masks-roster'), ownerLine = $('#masks-owner-line'), forge = $('#masks-forge');
  if (!roster || !ownerLine) return;
  if (!masksNow) { roster.replaceChildren(el('p', { class: 'hint', text: 'Loading masks…' })); return; }
  const targets = masksNow.targets ?? [];
  const hasUnminted = targets.some(t => !t.hasMask);
  ownerLine.textContent = `${masksNow.ownerKeyId} · makes the 8 Home glyphs shared by all your AIs.${hasUnminted ? ' Onboard together (Mint mask now) or apart (Copy async invite and paste into your AI\'s chat).' : ''}`;
  if (!targets.length) {
    roster.replaceChildren(el('div', { class: 'mask-card' },
      el('p', { class: 'mask-name', text: 'No AIs connected yet' }),
      el('p', { class: 'hint', text: 'Connect an AI on the Connect your AI tab (or turn on Claude API) to mint its key-bound mask here.' }),
      el('button', { type: 'button', class: 'solid', text: 'Open Connect your AI', on: { click: () => show('connect') } })));
    if (forge) forge.hidden = true;
    return;
  }
  roster.replaceChildren(...targets.map(t => {
    const sig = t.signatureName ?? deriveSignatureName(t.aiKeyId);
    const writeHint = t.canWrite ? 'can act (orange write mark)' : 'read-only (outline write mark)';
    if (!t.hasMask) {
      const inviteBtn = el('button', {
        type: 'button',
        class: 'ghost small',
        text: 'Copy async invite',
        title: 'Copy a one-sentence invite so this AI can pick its name and Day-1 vibe on its own time',
        on: {
          click: async () => {
            const msg = buildAsyncOnboardingInvite(t.name, sig);
            try {
              await navigator.clipboard.writeText(msg);
              inviteBtn.textContent = 'Invite copied!';
              setTimeout(() => { inviteBtn.textContent = 'Copy async invite'; }, 2200);
            } catch {
              inviteBtn.textContent = 'Copy failed';
            }
          },
        },
      });
      return el('article', { class: 'mask-card', 'data-ai-key': t.aiKeyId },
        el('div', { class: 'mask-card-head' },
          el('div', { class: 'mask-stage unminted', text: sig.crest }),
          el('div', { class: 'mask-meta' },
            el('span', { class: 'mask-name', text: t.name }),
            el('div', { class: 'mask-tags' },
              el('span', { class: `tag ${t.connected ? 'state-on' : 'state-off'}`, text: t.connected ? (t.kind === 'claude-api' ? 'key added' : 'connected') : 'off', title: t.kind === 'claude-api' && t.connected ? 'Haus checks the key with Anthropic on your first message to Claude.' : undefined }),
              el('span', { class: 'tag', title: `Key-derived callsign (key-born name suggestion: ${sig.suggestedName})`, text: sig.badge }),
              el('span', { class: 'tag', text: KIND[t.kind] ?? t.kind })),
            el('span', { class: 'hint', text: `No frozen mask yet · key-born suggestion: ${sig.suggestedName} · ${writeHint}.` }))),
        el('div', { class: 'mask-actions' },
          el('button', { type: 'button', class: 'solid small', text: `Mint together (${t.name})`, on: { click: () => openMintForge(t) } }),
          inviteBtn));
    }
    const stage = el('div', { class: 'mask-stage' });
    const xpStamp = t.experience?.stamp ?? 'xp:fresh:n0';
    const expr = t.expression ?? { patinaStyle: 'veins', signalChannel: 'none', choreography: 'auto', markerStyle: 'rings' };
    const exprInfo = t.expressionInfo ?? describeAiExpression(expr);
    const exprKey = `${expr.patinaStyle}:${expr.signalChannel}:${expr.choreography}:${expr.markerStyle}:${expr.customHueDeg ?? ''}:${expr.symmetry ?? ''}:${expr.drift ?? ''}:${expr.density ?? ''}`;
    let showOrigin = false;
    const drawStage = () => {
      const svgSrc = showOrigin && t.originView?.svg ? t.originView.svg : t.view?.svg;
      const modeTag = showOrigin ? 'origin' : 'living';
      const img = maskImg(svgSrc, `${t.name} key mask (${modeTag}): ${prettyWord(t.mask.archetype)}, ${prettyWord(t.mask.material)}, ${t.view?.label ?? 'Known'}`, 76, `card:${t.aiKeyId}:${modeTag}:${t.view?.verdict}:${t.traceStamp}:${xpStamp}:${exprKey}`);
      stage.replaceChildren(...(img ? [img] : []));
    };
    drawStage();
    const xpCount = t.experience?.totalCountBig ?? String(t.experience?.verifiedCount ?? 0);
    const gravLabel = t.gravitas?.label ?? prettyWord(t.patina?.tier ?? 'fresh');
    const perspBtn = t.originView?.svg
      ? el('button', {
          type: 'button',
          class: 'ghost small',
          text: 'Perspective: Living',
          title: 'Shift perspective to reveal the frozen Day-1 core behind accumulated patina and signals',
          on: {
            click: () => {
              showOrigin = !showOrigin;
              perspBtn.textContent = showOrigin ? 'Perspective: Origin Core' : 'Perspective: Living';
              perspBtn.setAttribute('aria-pressed', String(showOrigin));
              drawStage();
            },
          },
        })
      : null;
    return el('article', { class: 'mask-card', 'data-ai-key': t.aiKeyId },
      el('div', { class: 'mask-card-head' },
        stage,
        el('div', { class: 'mask-meta' },
          el('span', { class: 'mask-name', text: t.name }),
          el('div', { class: 'mask-tags' },
            el('span', { class: `tag ${t.revoked ? 'risk-high' : 'state-on'}`, text: t.view?.label ?? (t.revoked ? 'Revoked' : 'Known') }),
            el('span', { class: 'tag', title: `Key-derived callsign (cannot be spoofed by display name)`, text: sig.badge }),
            el('span', { class: 'tag', text: prettyWord(t.mask.archetype) }),
            el('span', { class: 'tag', text: prettyWord(t.mask.material) }),
            t.experience?.tampered
              ? el('span', { class: 'tag risk-high', text: 'Patina unverified (stripped)' })
              : el('span', { class: 'tag', text: `Gravitas: ${gravLabel}` })),
          el('span', { class: 'mask-trace', text: `${t.traceStamp} · ${xpStamp} · ${xpCount} verified · Yr ${t.growth?.continuousYearsBig ?? '0'}` }))),
      perspBtn ? el('div', { class: 'mask-actions' }, perspBtn) : null,
      exprInfo.moodCaption
        ? el('p', { class: 'mask-caption' },
            el('span', { class: 'mask-caption-lab', text: 'AI\'s own caption: ' }),
            el('span', { text: exprInfo.moodCaption }))
        : null,
      el('details', { class: 'mask-expr' },
        el('summary', { text: `AI expression · ${exprInfo.summary}` }),
        el('p', { class: 'hint', text: exprInfo.patinaLabel }),
        el('p', { class: 'hint', text: exprInfo.signalLabel }),
        exprInfo.customLabel ? el('p', { class: 'hint', text: `Open aura: ${exprInfo.customLabel}.` }) : null,
        el('p', { class: 'hint', text: `Motion: ${exprInfo.choreoLabel} · Continuity: ${exprInfo.markerLabel}. Security anchors (silhouette, 8+12 key glyphs, orange write mark, red alerts) stay locked by Haus.` })),
      t.mask.reflectionNote ? el('p', { class: 'hint', text: `“${t.mask.reflectionNote}”` }) : null);
  }));
  if (mintTargetId) {
    const active = targets.find(x => x.aiKeyId === mintTargetId && !x.hasMask);
    if (!active && forge) { mintTargetId = null; forge.hidden = true; }
  }
}

function openMintForge(target) {
  const forge = $('#masks-forge'), body = $('#masks-forge-body'), title = $('#masks-forge-title');
  if (!forge || !body || !masksNow?.catalog) return;
  mintTargetId = target.aiKeyId;
  const sig = target.signatureName ?? deriveSignatureName(target.aiKeyId);
  title.textContent = `Mint and freeze a mask for ${target.name} (${sig.badge})`;
  const cat = masksNow.catalog;
  const occupiedNow = () => new Set(masksNow?.occupiedArchetypes ?? []);
  const makeSel = (id, label, items, initial, fmt = prettyWord) => {
    const sel = el('select', { id });
    for (const v of items) {
      const taken = id === 'mint-archetype' && occupiedNow().has(v);
      sel.append(el('option', { value: v, text: taken ? `${fmt(v)} (in use)` : fmt(v) }));
    }
    sel.value = initial;
    return { wrap: el('label', {}, el('span', { text: label }), sel), sel };
  };

  let salt = 0;
  let currentDrift = 0;
  let currentDensity = 0.6;
  let currentChoreo = 'auto';
  let currentMarker = 'rings';

  const vibeIn = el('input', {
    id: 'mint-vibe',
    type: 'text',
    maxlength: '200',
    placeholder: 'e.g. "A calm deep-sea navigator that maps tangled systems gently"',
  });
  const shuffleBtn = el('button', { type: 'button', class: 'ghost small', id: 'mint-shuffle', text: 'Try another form' });
  const composedHint = el('span', { class: 'hint', 'aria-live': 'polite' });

  const initialComposed = composeMaskFromWords('', {
    ownerKeyId: masksNow.ownerKeyId,
    aiKeyId: target.aiKeyId,
    occupiedArchetypes: [...occupiedNow()],
    salt: 0,
  });
  currentDrift = initialComposed.expression.drift ?? 0;
  currentDensity = initialComposed.expression.density ?? 0.6;
  currentChoreo = initialComposed.expression.choreography;
  currentMarker = initialComposed.expression.markerStyle;

  const arch = makeSel('mint-archetype', 'Silhouette (unique per AI)', cat.archetypes, initialComposed.archetype);
  const mat = makeSel('mint-material', 'Material', cat.materials, initialComposed.material);
  const rhy = makeSel('mint-rhythm', 'Light rhythm', cat.rhythms, initialComposed.rhythm);
  const mark = makeSel('mint-write-mark', 'Write mark (orange when writing)', cat.writeMarks, initialComposed.writeMark);
  const orig = makeSel('mint-origin', 'Origin', cat.origins, initialComposed.origin, v => ORIGIN_LABELS[v] ?? prettyWord(v));
  const patPreview = makeSel('mint-patina-preview', 'Starting patina style (AI evolves)', cat.patinaStyles ?? ['veins', 'rings', 'constellation', 'prism_facets', 'filaments'], initialComposed.expression.patinaStyle);
  const sigPreview = makeSel('mint-signal-preview', 'Starting signal channel (AI evolves)', cat.signalChannels ?? ['none', 'context_arc', 'confidence_halo', 'pace_ticks', 'handoff_beacon'], initialComposed.expression.signalChannel);

  const hueIn = el('input', { id: 'mint-hue', type: 'range', min: '175', max: '285', step: '1', value: String(initialComposed.expression.customHueDeg ?? 210) });
  const hueVal = el('span', { class: 'mask-range-val', text: `${hueIn.value}°` });
  const hueWrap = el('label', {}, el('span', { text: 'Cool aura hue (175°–285°)' }), el('div', { class: 'mask-range-row' }, hueIn, hueVal));

  const symIn = el('input', { id: 'mint-symmetry', type: 'range', min: '3', max: '12', step: '1', value: String(initialComposed.expression.symmetry ?? 6) });
  const symVal = el('span', { class: 'mask-range-val', text: `${symIn.value}-fold` });
  const symWrap = el('label', {}, el('span', { text: 'Harmonic aura symmetry (3–12)' }), el('div', { class: 'mask-range-row' }, symIn, symVal));

  const captionIn = el('input', { id: 'mint-caption', type: 'text', maxlength: '80', placeholder: 'Optional short caption in the AI\'s own words (up to 80 characters)' });

  const stage = el('div', { class: 'mask-preview-stage' });
  const traceEl = el('span', { class: 'mask-trace', 'aria-live': 'polite', text: 'Preparing preview…' });
  const exprLegendEl = el('p', { class: 'hint' });
  const colEl = el('p', { class: 'said bad', 'aria-live': 'polite' });
  const statusEl = el('p', { class: 'said', role: 'status' });
  const confirmBox = el('div', { class: 'confirm-box', id: 'mint-confirm-box', hidden: true });
  const mintBtn = el('button', { type: 'button', class: 'solid', id: 'mint-submit', text: `Mint and freeze for ${target.name}` });
  const cancelBtn = el('button', { type: 'button', class: 'ghost', text: 'Cancel', on: { click: () => { mintTargetId = null; forge.hidden = true; } } });

  const currentExpr = () => {
    const cap = captionIn.value.trim();
    return {
      patinaStyle: patPreview.sel.value,
      signalChannel: sigPreview.sel.value,
      choreography: currentChoreo,
      markerStyle: currentMarker,
      customHueDeg: Number(hueIn.value),
      symmetry: Number(symIn.value),
      drift: currentDrift,
      density: currentDensity,
      ...(cap ? { moodCaption: cap } : {}),
    };
  };

  const draftBody = () => ({
    aiKeyId: target.aiKeyId,
    archetype: arch.sel.value,
    material: mat.sel.value,
    rhythm: rhy.sel.value,
    writeMark: mark.sel.value,
    origin: orig.sel.value,
    reflectionNote: vibeIn.value.trim(),
    expression: currentExpr(),
  });
  const hideConfirm = () => { confirmBox.hidden = true; confirmBox.replaceChildren(); };
  // Sample cool-spectrum patina DNA for previewing how an AI's chosen patina style looks as it matures.
  const previewXp = {
    tampered: false,
    revoked: false,
    verifiedCount: 5,
    experienceStamp: 'xp:preview:n5',
    hueDeg: 198,
    veinColor: 'hsl(198, 62%, 68%)',
    ringPhaseDeg: 28,
    chimeOvertoneRatio: 1.18,
    veins: [
      { angleDeg: 22, rStart: 56, rEnd: 69, bendRad: 0.08 },
      { angleDeg: 112, rStart: 57, rEnd: 70, bendRad: -0.06 },
      { angleDeg: 205, rStart: 56, rEnd: 68, bendRad: 0.07 },
      { angleDeg: 296, rStart: 58, rEnd: 71, bendRad: -0.05 },
    ],
  };

  const applyComposed = () => {
    const c = composeMaskFromWords(vibeIn.value, {
      ownerKeyId: masksNow.ownerKeyId,
      aiKeyId: target.aiKeyId,
      occupiedArchetypes: [...occupiedNow()],
      salt,
    });
    arch.sel.value = c.archetype;
    mat.sel.value = c.material;
    rhy.sel.value = c.rhythm;
    mark.sel.value = c.writeMark;
    orig.sel.value = c.origin;
    patPreview.sel.value = c.expression.patinaStyle;
    sigPreview.sel.value = c.expression.signalChannel;
    hueIn.value = String(c.expression.customHueDeg ?? 210);
    symIn.value = String(c.expression.symmetry ?? 6);
    currentDrift = c.expression.drift ?? 0;
    currentDensity = c.expression.density ?? 0.6;
    currentChoreo = c.expression.choreography;
    currentMarker = c.expression.markerStyle;
    updatePreview();
  };

  const updatePreview = () => {
    hideConfirm();
    hueVal.textContent = `${hueIn.value}°`;
    symVal.textContent = `${symIn.value}-fold`;
    const occ = occupiedNow();
    for (const opt of arch.sel.options) {
      const base = prettyWord(opt.value);
      opt.textContent = occ.has(opt.value) ? `${base} (in use)` : base;
    }
    const body = draftBody();
    const draft = freezeMask({
      ownerKeyId: masksNow.ownerKeyId,
      aiKeyId: body.aiKeyId,
      archetype: body.archetype,
      material: body.material,
      rhythm: body.rhythm,
      writeMark: body.writeMark,
      origin: body.origin,
      ...(body.reflectionNote ? { reflectionNote: body.reflectionNote } : {}),
    });
    if (typeof draft === 'string') {
      colEl.textContent = draft;
      mintBtn.disabled = true;
      return;
    }
    const activeMasks = (masksNow.targets ?? [])
      .filter(t => t.hasMask && !t.revoked && t.aiKeyId !== target.aiKeyId && t.mask)
      .map(t => t.mask);
    const collision = enforceRoomCollision({ aiKeyId: target.aiKeyId, archetype: draft.archetype }, activeMasks);
    const previewExpr = body.expression;
    const view = renderMaskView(draft, {
      authenticatedOwnerKeyId: masksNow.ownerKeyId,
      authenticatedAiKeyId: target.aiKeyId,
      verdict: 'new_to_you',
      canWrite: !!target.canWrite,
      emotive: 'ready',
      patina: { level: 0.45, tier: 'seasoned' },
      experiencePatina: previewXp,
      expression: previewExpr,
      signalLevel: 0.72,
      size: 140,
    });
    const dna = deriveMaskDNA(draft);
    const exprInfo = describeAiExpression(previewExpr);
    const alt = `${target.name} mask preview: ${prettyWord(draft.archetype)}, ${prettyWord(draft.material)}, ${prettyWord(draft.writeMark)} write mark`;
    const img = maskImg(view.svg, alt, 140);
    stage.replaceChildren(...(img ? [img] : []));
    composedHint.textContent = `${prettyWord(draft.archetype)} · ${prettyWord(draft.material)} · ${prettyWord(draft.rhythm)} · ${previewExpr.symmetry}-fold aura`;
    traceEl.textContent = `${formatTraceStamp(dna, 0)} · 8 owner + 12 key glyphs`;
    exprLegendEl.textContent = `${exprInfo.customLabel ? `${exprInfo.customLabel}. ` : ''}${exprInfo.patinaLabel}.`;
    if (!collision.ok) {
      colEl.textContent = collision.suggestedArchetype ? `${collision.reason} (try ${prettyWord(collision.suggestedArchetype)})` : collision.reason;
      mintBtn.disabled = true;
    } else {
      colEl.textContent = '';
      mintBtn.disabled = false;
    }
  };
  vibeIn.addEventListener('input', () => { salt = 0; applyComposed(); });
  shuffleBtn.addEventListener('click', () => { salt += 1; applyComposed(); });
  for (const s of [arch.sel, mat.sel, rhy.sel, mark.sel, orig.sel, patPreview.sel, sigPreview.sel]) s.addEventListener('change', updatePreview);
  hueIn.addEventListener('input', updatePreview);
  symIn.addEventListener('input', updatePreview);
  captionIn.addEventListener('input', updatePreview);

  const commitMint = async () => {
    mintBtn.disabled = true; hideConfirm(); statusEl.className = 'said'; statusEl.textContent = 'Freezing mask…';
    try {
      const r = await api('/api/masks/mint', draftBody());
      masksNow = r.masks;
      mintTargetId = null;
      forge.hidden = true;
      drawMasks(); drawHere(); refreshPermissions();
    } catch (e) {
      statusEl.className = 'said bad'; statusEl.textContent = e.message;
      mintBtn.disabled = false;
    }
  };
  // Two-step confirmation for permanent, irreversible mask freezing (Opus MEDIUM #5).
  mintBtn.addEventListener('click', () => {
    const d = draftBody();
    const summary = `${prettyWord(d.archetype)} · ${prettyWord(d.material)} · ${prettyWord(d.rhythm)} · ${prettyWord(d.writeMark)} mark · ${d.expression.symmetry}-fold aura`;
    confirmBox.replaceChildren(
      el('p', { text: `Freeze this mask permanently for ${target.name}? (${summary}). Once frozen, the Day-1 silhouette cannot be edited without revoking the key, while ${target.name} stays free to evolve its aura, cool hue, patina style, and signals anytime.` }),
      el('div', { class: 'row' },
        el('button', { type: 'button', class: 'solid small', id: 'mint-confirm-yes', text: 'Confirm — freeze mask', on: { click: commitMint } }),
        el('button', { type: 'button', class: 'ghost small', text: 'Back', on: { click: hideConfirm } })));
    confirmBox.hidden = false;
  });

  body.replaceChildren(
    el('div', { class: 'mask-forge-layout' },
      el('div', { class: 'mask-preview-box' },
        stage,
        traceEl,
        exprLegendEl,
        el('p', { class: 'hint', text: 'Only the Day-1 silhouette, 8+12 key glyphs, orange write mark, and red alerts are locked. Everything else is open for your AI to shape and evolve.' })),
      el('div', {},
        el('div', { class: 'mask-vibe-box' },
          el('label', {},
            el('span', { text: `Describe who ${target.name} is in one sentence (or leave blank to derive from its key)` }),
            vibeIn),
          el('div', { class: 'mask-vibe-row' }, shuffleBtn, composedHint)),
        el('details', { class: 'mask-finetune' },
          el('summary', { text: 'Fine-tune details (optional)' }),
          el('div', { class: 'mask-controls' },
            arch.wrap, mat.wrap, rhy.wrap, mark.wrap, orig.wrap, patPreview.wrap, sigPreview.wrap, hueWrap, symWrap,
            el('label', { class: 'full' }, el('span', { text: 'AI\'s own caption (optional, up to 80 characters)' }), captionIn))),
        colEl,
        confirmBox,
        el('div', { class: 'mask-actions' }, mintBtn, cancelBtn, statusEl))));
  forge.hidden = false;
  forge.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  updatePreview();
}

// ---- Shared AI Handoff Cards (co-designed live with Claude) ----
let handoffsList = [];
function drawHandoffs() {
  const box = $('#handoffs');
  if (!box) return;
  if (!handoffsList.length) { box.replaceChildren(); return; }
  box.replaceChildren(...handoffsList.map(h => {
    let verifyBtn = null;
    if (h.ai && !h.verifiedAt) {
      verifyBtn = el('button', { type: 'button', class: 'ghost small', text: 'Verify handoff' });
      verifyBtn.addEventListener('click', async () => {
        verifyBtn.disabled = true;
        $('#handoff-note').textContent = '';
        try {
          const r = await api(`/api/handoffs/${h.id}/verify`, {});
          if (r.handoff) {
            const idx = handoffsList.findIndex(x => x.id === h.id);
            if (idx >= 0) handoffsList[idx] = r.handoff;
          }
          if (r.masks) { masksNow = r.masks; drawMasks(); drawHere(); }
          drawHandoffs();
        } catch (e) {
          $('#handoff-note').textContent = e.message;
          verifyBtn.disabled = false;
        }
      });
    }
    return el('article', { class: 'handoff-card', 'data-handoff': h.id },
      el('div', { class: 'handoff-head' },
        el('p', { class: 'handoff-title' }, h.ai && h.key ? miniMaskByKey(h.key, h.by) : null, el('span', { text: h.task })),
        el('div', { class: 'mask-tags' },
          el('span', { class: `tag ${h.state === 'blocked' ? 'risk-high' : 'state-on'}`, text: prettyWord(h.state) }),
          el('span', { class: 'tag', text: `${h.ai ? 'AI says' : 'Check'}: ${prettyWord(h.verification)}` }),
          h.verifiedAt ? el('span', { class: 'tag state-on', text: 'Owner verified' }) : null)),
      h.proof ? el('p', { class: 'hint', text: h.proof }) : null,
      h.files?.length ? el('div', { class: 'handoff-files' }, ...h.files.map(f => el('span', { class: 'tag', text: f }))) : null,
      h.openQuestions?.length ? el('ul', { class: 'handoff-qs' }, ...h.openQuestions.map(q => el('li', { text: q }))) : null,
      el('div', { class: 'handoff-foot' },
        el('span', { text: `${h.ai ? h.by : 'You'}${h.to ? ` → ${h.to}` : ''} · ${when(h.at)}` }),
        verifyBtn));
  }));
}

// ---- Data protection status (#52 item 7) & DPAPI recovery key offer (#52 item 2 & M7) ----
// Honest wording only: never show a padlock or the bare word "encrypted" in key-file mode.
let protectionNow = null;
let keyOnScreen = false;   // a recovery key is on screen right now, in the offer or in Help (see keyShown below)
let offerKeyOnScreen = false, helpKeyOnScreen = false;
function drawProtection(p, notices) {
  protectionNow = p ?? protectionNow;
  queueMicrotask(() => drawKeyUnsaved());
  const statusEl = $('#protection-status');
  if (statusEl && p?.statusLine) {
    statusEl.textContent = `Data protection: ${p.statusLine}${p.hasRecoveryKey ? ' (recovery key created)' : ''}.`;
  }
  const helpBtn = $('#help-recovery-create');
  if (helpBtn && p) {
    helpBtn.textContent = p.hasRecoveryKey ? 'Replace recovery key' : 'Create recovery key';
  }
  const noticesEl = $('#seal-notices');
  if (noticesEl && Array.isArray(notices)) {
    const list = notices.filter(Boolean);
    noticesEl.hidden = list.length === 0;
    if (list.length) {
      noticesEl.replaceChildren(...list.map(n => el('p', { text: n })));
    }
  }
  drawPassword(p);
  const replaced = $('#recovery-replaced');
  if (replaced && p) {
    replaced.hidden = !p.recoveryReplacedAt;
    const at = $('#recovery-replaced-at'); if (at && p.recoveryReplacedAt) at.textContent = when(p.recoveryReplacedAt);
  }
  const choice = $('#home-choice');
  // One thing at a time on a new Home (v0.3.3): the protection choice comes after the mode is picked.
  if (choice && p) choice.hidden = p.homeChoiceMade !== false || (!!modeNow && !modeNow.chosen);
  const offer = $('#recovery-offer');
  if (offer && p) {
    // Keep the offer open while its new key is on screen: the create answer already says hasRecoveryKey, and hiding
    // the offer then hid the shown-once key with it (owner's Win10 run, 12-16: he never saw his key).
    const showOffer = offerKeyOnScreen || (p.mode === 'dpapi' && !p.hasRecoveryKey && !p.recoveryDismissed);
    offer.hidden = !showOffer;
  }
}

// v0.3.2 (owner, 12-17): a Home password, or a plain "I understand" about having none, before any AI connects.
$('#home-choice-check')?.addEventListener('change', (e) => { $('#home-choice-none').disabled = !e.target.checked; });
$('#home-choice-none')?.addEventListener('click', async () => {
  const b = $('#home-choice-none'), said = $('#home-choice-said');
  b.disabled = true; said.textContent = '';
  try { drawProtection((await api('/api/home-choice', { noPassword: true, understood: true })).protection); }
  catch (err) { said.textContent = err.message; b.disabled = !$('#home-choice-check').checked; }
});
$('#home-choice-password')?.addEventListener('click', () => { show('security'); $('#home-password')?.scrollIntoView({ block: 'start' }); });
// A recovery key is shown once. Owner's Win10 run (12-16): a mouse Back button left the page while it was on screen and
// the key was never seen. So: while one is on screen the page asks before leaving, the mouse/keyboard Back and Forward
// do nothing in Home, and if the page is left anyway, Home says so next time and points at making a new one.
// Only a flag goes in localStorage, never the key.
const KEY_UNSAVED = 'haus-recovery-unsaved';
function keyShown(where, on) {
  if (where === 'offer') offerKeyOnScreen = on; else helpKeyOnScreen = on;
  keyOnScreen = offerKeyOnScreen || helpKeyOnScreen;
  on = keyOnScreen;
  try { if (on) localStorage.setItem(KEY_UNSAVED, '1'); else localStorage.removeItem(KEY_UNSAVED); } catch { /* private mode */ }
}
addEventListener('beforeunload', (e) => { if (keyOnScreen && !window.hausLeaving) { e.preventDefault(); e.returnValue = ''; } });
for (const ev of ['mouseup', 'auxclick']) addEventListener(ev, (e) => { if (e.button === 3 || e.button === 4) e.preventDefault(); });
addEventListener('keydown', (e) => { if ((e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) || e.key === 'BrowserBack' || e.key === 'BrowserForward') e.preventDefault(); });
function drawKeyUnsaved() {
  // v0.3.4: the room says whether the key on disk was typed back (older keys were not), so this no longer depends on
  // the browser's flag. A key shown but never typed back changed nothing on disk.
  const n = $('#recovery-unsaved'); if (n) n.hidden = !(protectionNow?.hasRecoveryKey && protectionNow.recoveryConfirmed === false && !keyOnScreen);
}
$('#recovery-unsaved-go')?.addEventListener('click', () => { show('security'); $('#help-recovery-create')?.scrollIntoView({ block: 'center' }); $('#help-recovery-create')?.focus(); });
// v0.3.4: a new key is written only once its last group is typed back (/api/recovery-key/confirm).
async function confirmKey(where) {
  const said = $(`#${where}-said`), last = $(`#${where}-last`);
  if (said) said.textContent = '';
  try {
    const r = await api('/api/recovery-key/confirm', { lastGroup: last?.value ?? '' });
    keyShown(where === 'help-recovery' ? 'help' : 'offer', false);
    const k = $(`#${where}-key`); if (k) k.textContent = '';
    if (last) last.value = '';
    if (where === 'help-recovery') { const out = $('#help-recovery-out'); if (out) out.hidden = true; }
    drawProtection(r.protection);
    announce('Recovery key saved. Haus will not show it again.');
    return true;
  } catch (e) {
    if (e.data?.code === 'RECOVERY_DROPPED' || e.data?.code === 'NO_PENDING_KEY') {
      // the shown key is gone (too many wrong groups, or Haus restarted): take it off the screen; nothing changed on disk
      if (where === 'help-recovery') endHelpKey(); else endOfferKey();
      if (e.data.protection) drawProtection(e.data.protection);
    }
    const s2 = $(`#${where}-said`); if (s2) s2.textContent = e.message;
    if (!e.data?.code?.startsWith?.('RECOVERY_DROPPED') && e.data?.code !== 'NO_PENDING_KEY') { last?.focus(); last?.select(); }
    return false;
  }
}
// The first-run offer: take a shown key off the screen and put the choices back (review round 1).
function endOfferKey() {
  keyShown('offer', false);
  const k = $('#recovery-offer-key'); if (k) k.textContent = '';
  const last = $('#recovery-offer-last'); if (last) last.value = '';
  const res = $('#recovery-offer-result'); if (res) res.hidden = true;
  const skipWrap = $('#recovery-offer-skip-wrap'); if (skipWrap) skipWrap.hidden = false;
  const btn = $('#recovery-offer-create'); if (btn) { btn.hidden = false; btn.focus(); }
  drawKeyUnsaved();
}
$('#recovery-offer-cancel')?.addEventListener('click', async () => {
  const said = $('#recovery-offer-said'); if (said) said.textContent = '';
  try { const r = await api('/api/recovery-key/cancel', {}); endOfferKey(); drawProtection(r.protection); } catch (e) { if (said) said.textContent = e.message; }
});
function endHelpKey() { const s = $('#help-recovery-said'); if (s) s.textContent = ''; keyShown('help', false); const k = $('#help-recovery-key'); if (k) k.textContent = ''; const out = $('#help-recovery-out'); if (out) out.hidden = true; drawKeyUnsaved(); $('#help-recovery-create')?.focus(); }
$('#help-recovery-check')?.addEventListener('submit', async (e) => { e.preventDefault(); if (await confirmKey('help-recovery')) $('#help-recovery-create')?.focus(); });
$('#help-recovery-cancel')?.addEventListener('click', async () => { try { await api('/api/recovery-key/cancel', {}); } catch { /* the key on disk is unchanged either way */ } endHelpKey(); });

$('#recovery-replaced-ok')?.addEventListener('click', async () => {
  try { const r = await api('/api/recovery-key/replaced-seen', {}); drawProtection(r.protection); } catch { /* stays up; try again */ }
});
$('#recovery-skip-check')?.addEventListener('change', (e) => {
  const btn = $('#recovery-offer-skip');
  if (btn) btn.disabled = !e.target.checked;
});

$('#recovery-offer-create')?.addEventListener('click', async () => {
  const said = $('#recovery-offer-said'); if (said) said.textContent = '';
  try {
    const r = await api('/api/recovery-key/create', {});
    const k = $('#recovery-offer-key'); if (k) k.textContent = r.recoveryKey;
    keyShown('offer', true);
    const res = $('#recovery-offer-result'); if (res) res.hidden = false;
    const skipWrap = $('#recovery-offer-skip-wrap'); if (skipWrap) skipWrap.hidden = true;
    const btn = $('#recovery-offer-create'); if (btn) btn.hidden = true;
    $('#recovery-offer-last')?.focus();
    if (r.protection) drawProtection(r.protection);
  } catch (e) { if (said) said.textContent = e.message; }
});

$('#recovery-offer-copy')?.addEventListener('click', async () => {
  const k = $('#recovery-offer-key')?.textContent || '';
  if (k) { try { await navigator.clipboard.writeText(k); } catch { /* ignore */ } }
});

$('#recovery-offer-check')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!(await confirmKey('recovery-offer'))) return;
  const offer = $('#recovery-offer'); if (offer) offer.hidden = true;
  $('#say')?.focus();
});

$('#recovery-offer-skip')?.addEventListener('click', async () => {
  const said = $('#recovery-offer-said'); if (said) said.textContent = '';
  const chk = $('#recovery-skip-check');
  if (!chk?.checked) return;
  try {
    const r = await api('/api/recovery-key/skip', { understood: true });
    drawProtection(r.protection);
  } catch (e) { if (said) said.textContent = e.message; }
});

async function runHelpRecoveryCreate(confirmReplace) {
  const said = $('#help-recovery-said'); if (said) said.textContent = '';
  try {
    const r = await api('/api/recovery-key/create', confirmReplace ? { confirmReplace: true } : {});
    const box = $('#help-recovery-confirm'); if (box) box.hidden = true;
    const k = $('#help-recovery-key'); if (k) k.textContent = r.recoveryKey;
    keyShown('help', true);
    const out = $('#help-recovery-out'); if (out) out.hidden = false;
    $('#help-recovery-last')?.focus();
    drawProtection(r.protection);
  } catch (e) { if (said) said.textContent = e.message; }
}

$('#help-recovery-create')?.addEventListener('click', () => {
  if (protectionNow?.hasRecoveryKey) {
    const box = $('#help-recovery-confirm');
    if (box) box.hidden = false;
    return;
  }
  void runHelpRecoveryCreate(false);
});

$('#help-recovery-confirm-yes')?.addEventListener('click', () => { void runHelpRecoveryCreate(true); });
$('#help-recovery-confirm-no')?.addEventListener('click', () => {
  const box = $('#help-recovery-confirm'); if (box) box.hidden = true;
});

$('#help-recovery-copy')?.addEventListener('click', async () => {
  const k = $('#help-recovery-key')?.textContent || '';
  if (k) { try { await navigator.clipboard.writeText(k); } catch { /* ignore */ } }
});

// ---- E2 Opt-in Human-only Locked store (#52) ----
let lockedStatusNow = null;
async function refreshLockedStore() {
  const statusEl = $('#locked-status');
  if (!statusEl) return;
  try {
    const s = await api('/api/locked/status');
    lockedStatusNow = s;
    const authBtn = $('#locked-auth-btn');
    const lockBtn = $('#locked-lock-btn');
    const phraseEl = $('#locked-phrase');
    const bodyEl = $('#locked-body');
    if (!s.exists) {
      statusEl.textContent = 'Not set up yet. Choose a passphrase (12+ characters) to create locked-store.enc.';
      if (authBtn) { authBtn.textContent = 'Set up'; authBtn.hidden = false; }
      if (phraseEl) phraseEl.hidden = false;
      if (lockBtn) lockBtn.hidden = true;
      if (bodyEl) bodyEl.hidden = true;
    } else if (!s.unlocked) {
      statusEl.textContent = `Locked (${s.idleMinutes}-minute idle auto-lock).`;
      if (authBtn) { authBtn.textContent = 'Unlock'; authBtn.hidden = false; }
      if (phraseEl) phraseEl.hidden = false;
      if (lockBtn) lockBtn.hidden = true;
      if (bodyEl) bodyEl.hidden = true;
    } else {
      statusEl.textContent = `Unlocked (${s.entryCount ?? 0} entr${s.entryCount === 1 ? 'y' : 'ies'}; auto-locks after ${s.idleMinutes} min idle or on Quit Haus).`;
      if (authBtn) authBtn.hidden = true;
      if (phraseEl) { phraseEl.value = ''; phraseEl.hidden = true; }
      if (lockBtn) lockBtn.hidden = false;
      if (bodyEl) bodyEl.hidden = false;
      const res = await api('/api/locked/entries');
      const listEl = $('#locked-list');
      if (listEl) {
        listEl.replaceChildren(...(res.entries ?? []).map(e => {
          const del = el('button', { type: 'button', class: 'ghost small', text: 'Delete' });
          del.addEventListener('click', async () => {
            await fetch(`/api/locked/entries/${e.id}`, { method: 'DELETE', headers: localToken ? { 'x-haus-session': localToken } : {} });
            void refreshLockedStore();
          });
          return el('p', {}, el('strong', { text: `${e.label}: ` }), el('code', { text: e.value }), ' ', del);
        }));
      }
    }
  } catch { /* ignore until authenticated */ }
}

$('#locked-auth-form')?.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const said = $('#locked-said'); if (said) said.textContent = '';
  const phraseEl = $('#locked-phrase');
  const phrase = phraseEl?.value || '';
  try {
    const path = lockedStatusNow?.exists ? '/api/locked/unlock' : '/api/locked/setup';
    await api(path, { phrase });
    if (phraseEl) phraseEl.value = '';
    await refreshLockedStore();
  } catch (e) { if (said) said.textContent = e.message; }
});

$('#locked-lock-btn')?.addEventListener('click', async () => {
  const said = $('#locked-said'); if (said) said.textContent = '';
  try { await api('/api/locked/lock', {}); await refreshLockedStore(); } catch (e) { if (said) said.textContent = e.message; }
});

$('#locked-add-form')?.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const said = $('#locked-said'); if (said) said.textContent = '';
  const labelEl = $('#locked-label'), valEl = $('#locked-val');
  try {
    await api('/api/locked/entries', { label: labelEl?.value || '', value: valEl?.value || '' });
    if (labelEl) labelEl.value = '';
    if (valEl) valEl.value = '';
    await refreshLockedStore();
  } catch (e) { if (said) said.textContent = e.message; }
});


// ---- the setup guide (owner, 2026-12-16): one next step at a time, pointed at, until the first AI is here ----
// Calm-page rule (v0.2.10 "A"): one thing asks for attention at a time. The guide reads only what the page already
// knows (the mode choice, the recovery offer, which cards were read, connections, masks, messages); it sends
// nothing anywhere. Hiding it, or finishing it, retires it like a tip ('guide' in the room file): it does not return
// on its own. "Show the setup guide" (Help) brings it back on this page.
const GUIDE_TALL = 0.95, GUIDE_TICK_MS = 600, GUIDE_GAP_PX = 12, GUIDE_EDGE_PX = 8;
let expectTouched = false, expectTooTall = false, expectMeasured = false, cardsRead = null, aiFirstAt = 0, personLastAt = 0, guideForced = false, guideKey = '', guideTimer = 0, guideTarget = null, guideFinished = false, guideChecked = false;
document.addEventListener('haus:cards', (e) => { cardsRead = Array.isArray(e.detail?.read) ? e.detail.read : []; guide(); });
const shownNow = (n) => !!n && n.offsetParent !== null && !n.closest('[hidden]') && !n.disabled;
const firstShown = (sels) => { for (const s of sels) for (const n of document.querySelectorAll(s)) if (shownNow(n)) return n; return null; };
const tabNow = () => TABS.find(t => !$(`#${t}`).hidden) ?? 'room';
const keyList = () => aisNow?.list ?? [];
const apiOn = () => !!(claudeApi?.configured && claudeApi?.enabled);
const connected = () => keyList().length > 0 || apiOn();
const aiSeenAt = () => Math.min(aiFirstAt || Infinity, lastAi?.at || Infinity);
const minted = () => (masksNow?.targets ?? []).find(t => t.hasMask && !t.revoked && t.kind !== 'claude-api') ?? keyList()[0];
const apiOnly = () => apiOn() && keyList().length === 0;
const talked = () => aiSeenAt() !== Infinity && (personLastAt >= aiSeenAt() || (apiOnly() && aiFirstAt > 0));
const AGAIN = {
  'claude-desktop': 'If you used "Do it by hand instead", paste the settings it showed into Claude Desktop\'s config first. Then quit Claude Desktop fully (also from its icon in the tray by the clock) and open it again.',
  'claude-code': 'If you haven\'t yet, run the command Claude Code\'s Show button gave you (Connect your AI tab) once in a terminal. Then start a new Claude Code session.',
  gemini: 'If you haven\'t yet, run the command Gemini\'s Show button gave you (Connect your AI tab) once in a terminal, or paste its settings into the file named there. Then start Gemini again.',
};
// Each step: is it part of this setup, is it done, which tab it lives on, what to point at there, and what to say.
const GUIDE = [
  { id: 'mode', label: 'Choose how you will use Haus', tab: 'room',
    on: () => true, done: () => !modeNow || modeNow.chosen,
    target: () => firstShown(['#mode-pick-institution']),
    say: () => 'Institution (locked down, for a workplace) or Everyday (for you at home). The list under the two choices shows every difference. You can change it later on the Security tab.', point: 'Pick one', place: ['above', 'right', 'below'] },
  { id: 'recovery', label: 'Save a recovery key', tab: 'room',
    on: () => protectionNow?.mode === 'dpapi', done: () => $('#recovery-offer').hidden,
    target: () => firstShown(['#recovery-offer-last', '#recovery-offer-create']),
    say: () => 'Create a recovery key and keep it somewhere safe, or tick the box and skip it for now.', point: 'Save your key', place: ['right', 'left', 'below'] },
  { id: 'protect', label: 'Choose how Home is protected', tab: () => (tabNow() === 'security' ? 'security' : 'room'),
    on: () => true, done: () => protectionNow?.homeChoiceMade !== false,
    target: () => tabNow() === 'security' ? firstShown(['#pw-set-new', '#help-recovery-create']) : firstShown(['#home-choice-password']),
    say: () => 'Set a Home password (Security tab; first you make a recovery key and type its last group back), or tick "I understand" and continue without one. Without a password, programs running as you on this computer can act as you in Home.', point: 'Choose here', place: ['right', 'left', 'below'] },
  { id: 'card', label: 'Read an AI\'s card', tab: 'connect',
    on: () => true, done: () => connected() || (cardsRead?.length ?? 0) > 0,
    target: () => firstShown(['details.model[open] button[data-ack]', '#model-list details.model > summary']),
    say: () => 'Each AI has a card: where your words go, how easily it can be tricked, its licence and more. Read the one for the AI you use, then press "I\'ve read this".', point: 'Read, then press', place: ['right', 'left', 'above'] },
  { id: 'connect', label: 'Connect it', tab: 'connect', scroll: true,
    on: () => true, done: connected,
    target: () => firstShown(['#desktop-step1:not(:checked)', '#desktop-step2', '#add-desktop', '#models .steps button[data-show]', '#gemini-way button.show', '#other-name']),
    say: () => `Pick the way that matches your AI app and follow its steps on this tab. Claude Desktop: "Add Haus to Claude Desktop", then confirm. Claude Code or Gemini: press its Show button and run what it shows once in a terminal (Gemini's steps also say which settings file can take it instead). ${modeNow?.extras?.find(x => x.id === 'claude-api')?.on ? 'Claude API: paste your key under "Claude API (direct in the room)" and press "Use key for this session". ' : ''}What a Show button shows holds this AI's own key: put it nowhere else.`, point: 'Connect here', place: ['right', 'left', 'below'] },
  { id: 'mask', label: 'Mint its mask', tab: 'masks', scroll: true,
    on: () => true, done: () => (masksNow?.targets ?? []).some(t => t.hasMask && !t.revoked),
    target: () => firstShown(['#mint-confirm-yes', '#mint-submit', '#masks-roster .mask-actions button.solid']),
    say: () => 'Every AI needs its own minted mask before it can speak in Haus. Press "Mint together", choose its look, then mint and freeze it.', point: 'Mint here', place: ['right', 'left', 'below'] },
  { id: 'hello', label: 'Say hello from your AI app', tab: null,
    on: () => !apiOnly(), done: () => aiSeenAt() !== Infinity,
    target: () => null,
    say: () => `${AGAIN[minted()?.kind] ?? 'If you haven\'t yet, add the settings its Show button gave you (Connect your AI tab) to that app\'s MCP settings. Then start that app again.'} In a chat there, say: "Join my Haus room and say hello." If it asks whether it may use the Haus tool, allow it. Haus can't see your AI app: this step is done when your AI checks in here.` },
  { id: 'api-hello', label: 'Write to Claude (API)', tab: 'room', scroll: true,
    on: apiOnly, done: () => aiFirstAt > 0,
    target: () => firstShown(['#say']),
    say: () => 'Write a message in the room: Claude (API) answers here. Each answer uses your API credits, up to the daily cap (you can change it on the Connect your AI tab).', point: 'Write here', place: ['above'] },
  { id: 'reply', label: 'Write back', tab: 'room', scroll: true,
    on: () => !apiOnly(), done: talked,
    target: () => firstShown(['#say']),
    say: () => 'Your AI is here. Write back in the message box: it reads the room when it checks Haus.', point: 'Write back', place: ['above'] },
];
function noteMessage(m) {
  if (!m || m.sys || !m.at) return;
  if (m.ai) { if (!aiFirstAt || m.at < aiFirstAt) aiFirstAt = m.at; } else if (m.at > personLastAt) personLastAt = m.at;
}
function guideSteps() { return GUIDE.filter(s => s.on()); }
function guide() {
  if (!loaded) return;
  const box = $('#guide'), steps = guideSteps();
  // A Home that has already talked with an AI has nothing to set up: the guide never appears there by itself.
  if (!guideChecked) { guideChecked = true; if ((talked() || (aiFirstAt > 0 && personLastAt > 0) || steps.every(s => s.done())) && !tips.includes('guide')) void retire('guide'); }
  const now = steps.findIndex(s => !s.done());
  if (now < 0 && !guideFinished && !box.hidden && !tips.includes('guide')) { guideFinished = true; void retire('guide'); }
  const off = (tips.includes('guide') && !guideForced && !guideFinished) || (now < 0 && !guideFinished && !guideForced);
  if (off) { box.hidden = true; pointAt(null); clearInterval(guideTimer); guideTimer = 0; guideKey = ''; return; }
  if (!guideTimer) guideTimer = setInterval(guide, GUIDE_TICK_MS);
  box.hidden = false;
  const dots = steps.map((s, i) => i < now || now < 0 ? 'done' : i === now ? 'now' : '').join(',');
  if ($('#guide-dots').dataset.was !== dots) { $('#guide-dots').dataset.was = dots; $('#guide-dots').replaceChildren(...dots.split(',').map(c => el('li', { class: c }))); }
  if (now < 0) {
    $('#guide-count').textContent = 'Setup done.';
    $('#guide-label').textContent = 'You and your AI can talk here now.';
    $('#guide-say').textContent = 'The guide will not come back by itself. "Show the setup guide" under Help shows it again.';
    $('#guide-go').hidden = true; $('#guide-hide').textContent = 'Close';
    pointAt(null);
    if (guideKey !== 'done') { guideKey = 'done'; announce('Setup done. You and your AI can talk here now.'); }
    return;
  }
  // "What to expect" is open while the first step is on, then folds away (unless the person opened or closed it).
  $('#guide-expect-n').textContent = `${steps.length} steps`;
  if (!expectTouched) {
    // Open on step 1, unless the open fold makes the guide taller than GUIDE_TALL of the screen (then it starts folded).
    const ex = $('#guide-expect'), want = now === 0 && !expectTooTall;
    if (ex.open !== want) ex.open = want;
  }
  // The screen-control warning (owner, 2026-12-16) stands under the guide's buttons on step 1, with "What to expect";
  // it stays in the plan-signing card and Start here for good. Later steps keep the guide short so the pointer fits.
  $('#guide-important').hidden = now !== 0;
  const s0 = steps[now], s = { ...s0, tab: typeof s0.tab === 'function' ? s0.tab() : s0.tab }, tab = tabNow(), elsewhere = s.tab && s.tab !== tab;
  const target = elsewhere ? $(`.tab[data-tab="${s.tab}"]`) : s.target();
  $('#guide-count').textContent = `Setup, step ${now + 1} of ${steps.length}:`;
  $('#guide-label').textContent = s.label;
  $('#guide-say').textContent = elsewhere ? `Open the "${$(`.tab[data-tab="${s.tab}"]`)?.textContent.replace(/\s*\(start here\)\s*/, '').replace(/•/, '').trim()}" tab above. ${s.say()}` : s.say();
  $('#guide-hide').textContent = 'Hide the guide';
  // Measured once, with this step's texts in place: if the open fold would push the guide's own buttons below the
  // first screen (page top), it starts folded instead.
  if (!expectTouched && !expectMeasured && $('#guide-expect').open) {
    expectMeasured = true;
    if ($('#guide .guide-row').getBoundingClientRect().bottom + scrollY > innerHeight * GUIDE_TALL) { expectTooTall = true; $('#guide-expect').open = false; }
  }
  const key = `${s.id}:${elsewhere ? 'tab' : tab}`;
  if (key !== guideKey) {
    const fresh = !guideKey.startsWith(`${s.id}:`);
    guideKey = key;
    if (fresh) announce(`Setup, step ${now + 1} of ${steps.length}: ${s.label}.`);
    // Following the guide brings the next thing into view; reading a card is left to the reader (no jump past it).
    if (s.scroll && !elsewhere && target && !inView(target)) target.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  pointAt(target, elsewhere ? 'Open this tab' : s.point, elsewhere ? ['above', 'below'] : s.place);
  const go = $('#guide-go');
  if (elsewhere) { go.hidden = false; go.textContent = 'Take me there'; go.dataset.to = s.tab; }
  else if (target && !inView(target)) { go.hidden = false; go.textContent = target.getBoundingClientRect().top > 0 ? 'Show me ↓' : 'Show me ↑'; go.dataset.to = ''; }
  else { go.hidden = true; go.dataset.to = ''; }
}
function inView(n) { const r = n.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; }
// The pointer: a label with an arrow, placed by the thing to press, and a ring around that thing. Nothing else moves.
function pointAt(target, words = '', places = ['above', 'below']) {
  const p = $('#guide-pointer');
  if (guideTarget && guideTarget !== target) guideTarget.classList.remove('guide-target');
  guideTarget = target;
  if (!target || !shownNow(target)) { p.hidden = true; return; }
  target.classList.add('guide-target');
  $('#guide-pointer-text').textContent = words;
  p.hidden = false;
  // A target in a bar that stays put on screen (the message box) gets a label that stays put with it.
  let fixed = false;
  for (let n = target; n && n !== document.body; n = n.parentElement) { const pos = getComputedStyle(n).position; if (pos === 'sticky' || pos === 'fixed') { fixed = true; break; } }
  p.classList.toggle('fixed', fixed);
  const r = target.getBoundingClientRect(), w = p.offsetWidth, h = p.offsetHeight, g = GUIDE_GAP_PX, e = GUIDE_EDGE_PX;
  // Where the label goes: the first side in the step's list where it fits on screen and covers no text and no other
  // control (a Back or Cancel next to a confirm button stays in plain view). No such side: the ring alone shows it.
  const midY = r.top + r.height / 2 - h / 2, midX = Math.max(e, Math.min(innerWidth - w - e, r.left + r.width / 2 - w / 2));
  const at = {
    left: { left: r.left - g - w, top: midY, fits: r.left - g - w >= e },
    right: { left: r.right + g, top: midY, fits: r.right + g + w <= innerWidth - e },
    above: { left: midX, top: r.top - h - g, fits: r.top - h - g >= e },
    below: { left: midX, top: r.bottom + g, fits: r.bottom + g + h <= innerHeight - e },
  };
  const inViewNow = r.bottom > 0 && r.top < innerHeight;
  // Off screen: no label (it could land on something while the page scrolls); the next look places it.
  const side = inViewNow ? places.find(k => at[k].fits && !covers(at[k].left, at[k].top, w, h, target)) : null;
  if (!side) { p.hidden = true; return; }
  for (const k of Object.keys(at)) p.classList.toggle(k, k === side);
  const dx = fixed ? 0 : scrollX, dy = fixed ? 0 : scrollY;
  p.style.left = `${Math.round(at[side].left + dx)}px`; p.style.top = `${Math.round(at[side].top + dy)}px`;
  p.style.setProperty('--arrow-x', `${Math.round(Math.max(14, Math.min(w - 14, r.left + r.width / 2 - at[side].left)))}px`);
}
// Would a label at this box (viewport pixels) cover any words or any control other than the target? Sampled on a grid.
const ACTIVE = 'button, a[href], input, select, textarea, summary, label';
function covers(left, top, w, h, target) {
  const box = { l: left - 2, t: top - 2, r: left + w + 2, b: top + h + 2 };
  const hit = (q) => q.left < box.r && q.right > box.l && q.top < box.b && q.bottom > box.t;
  for (let i = 0; i <= 4; i++) for (let j = 0; j <= 2; j++) {
    const n = document.elementFromPoint(box.l + (box.r - box.l) * i / 4, box.t + (box.b - box.t) * j / 2);
    if (!n || n === target || target.contains(n) || n.closest('#guide-pointer')) continue;
    const act = n.closest(ACTIVE);
    if (act && act !== target && !act.contains(target)) return true;
    if (n.matches('img, svg, canvas, pre, code') || n.closest('svg')) return true;
    for (const t of n.childNodes) {
      if (t.nodeType !== 3 || !t.textContent.trim()) continue;
      const rg = document.createRange(); rg.selectNodeContents(t);
      for (const q of rg.getClientRects()) if (hit(q)) return true;
    }
  }
  return false;
}
$('#guide-expect > summary').addEventListener('click', () => { expectTouched = true; });   // a click, Enter or Space on it
$('#guide-go').addEventListener('click', () => {
  const to = $('#guide-go').dataset.to;
  if (to) { show(to); guide(); const h = $(`#${to} h1`) ?? $('#mode-choice:not([hidden]) h2') ?? $('#recovery-offer:not([hidden]) p') ?? $('#say'); if (h && !h.matches('textarea, input, button')) h.setAttribute('tabindex', '-1'); h?.focus({ preventScroll: true }); return; }
  const t = guideTarget; if (!t) return;
  t.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  // Next to a confirmation, focus lands on the warning box, never on the confirm button: the warning is read first.
  const box = t.closest('.confirm-box');
  const f = box ?? (t.matches('button, a, input, select, textarea, summary') ? t : t.querySelector('button') ?? t);
  if (box) box.setAttribute('tabindex', '-1');
  f.focus?.({ preventScroll: true });
});
$('#guide-hide').addEventListener('click', () => {
  guideForced = false;
  if (!tips.includes('guide')) void retire('guide');
  guideFinished = false; guide();
  $('.tab[aria-pressed="true"]')?.focus({ preventScroll: true });
  announce('The setup guide is hidden. "Show the setup guide" under Help brings it back.');
});
$('#guide-again').addEventListener('click', () => { guideForced = true; guideFinished = false; guideKey = ''; show('room'); guide(); window.scrollTo(0, 0); });
addEventListener('resize', () => { if (guideTarget) guide(); });
let guideFrame = 0;
addEventListener('scroll', () => { if (!guideTarget || guideFrame) return; guideFrame = requestAnimationFrame(() => { guideFrame = 0; guide(); }); }, { passive: true });

// ---- Home password (#68): set, change, turn off, Lock now, auto-lock ----
function drawPassword(p) {
  if (!p) return;
  for (const w of document.querySelectorAll('#home-password .win-only')) w.hidden = p.mode !== 'dpapi';
  const on = p.password === true;
  const set = $('#pw-set'), onBox = $('#pw-on'), need = $('#pw-need-recovery');
  const keyOk = !!p.hasRecoveryKey && p.recoveryConfirmed !== false;   // v0.3.4: a key typed back
  if (set) set.hidden = on || !keyOk;
  if (need) need.hidden = on || keyOk;
  if (onBox) onBox.hidden = !on;
  const why = $('#pw-why'); if (why) why.hidden = on;
  const asks = $('#pw-asks'); if (asks) asks.hidden = !on;
  const auto = $('#pw-auto');
  if (auto && document.activeElement !== auto) auto.value = String(p.autoLockMin ?? 30);
  const statusEl = $('#protection-status');
  if (statusEl && p.statusLine) statusEl.textContent = `Data protection: ${p.statusLine}${p.hasRecoveryKey ? ' (recovery key created)' : ''}.`;
}
function pwSay(text, bad) { const s = $('#pw-said'); if (!s) return; s.textContent = text; s.classList.toggle('bad', !!bad); }
function clearPw(...ids) { for (const id of ids) { const i = $(id); if (i) i.value = ''; } }
$('#pw-set')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const a = $('#pw-set-new').value, b = $('#pw-set-again').value;
  if (a !== b) { pwSay('The two passwords are not the same.', true); return; }
  pwSay('Setting the password…');
  try { const r = await api('/api/home-password/set', { password: a }); clearPw('#pw-set-new', '#pw-set-again'); drawProtection(r.protection); pwSay('Password set. Haus asks for it the next time it starts, and when Home locks.'); }
  catch (err) { pwSay(err.message, true); }
});
$('#pw-change')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const a = $('#pw-change-new').value, b = $('#pw-change-again').value;
  if (a !== b) { pwSay('The two new passwords are not the same.', true); return; }
  pwSay('Changing the password…');
  try { const r = await api('/api/home-password/change', { current: $('#pw-current').value, password: a }); clearPw('#pw-current', '#pw-change-new', '#pw-change-again'); drawProtection(r.protection); pwSay('Password changed.'); }
  catch (err) { pwSay(err.message, true); }
});
$('#pw-off-go')?.addEventListener('click', async () => {
  pwSay('Turning the password off…');
  try { const r = await api('/api/home-password/off', { current: $('#pw-current').value }); clearPw('#pw-current', '#pw-change-new', '#pw-change-again'); drawProtection(r.protection); pwSay('Password off. Haus opens without a lock screen again.'); }
  catch (err) { pwSay(err.message, true); }
});
$('#pw-auto')?.addEventListener('change', async (e) => {
  try { const r = await api('/api/home-password/auto-lock', { minutes: Number(e.target.value) }); drawProtection(r.protection); pwSay(Number(e.target.value) ? `Home locks by itself after ${e.target.value} minutes with nothing sent or changed by you in Home.` : 'Home locks only when you press Lock now or Haus starts.'); }
  catch (err) { pwSay(err.message, true); try { drawProtection((await api('/api/room')).protection); } catch { /* next refresh */ } }
});
$('#pw-lock-now')?.addEventListener('click', async () => {
  try { await api('/api/lock', {}); window.hausLeaving = true; setTimeout(() => location.replace('/'), 300); }
  catch (err) { pwSay(err.message, true); }
});
