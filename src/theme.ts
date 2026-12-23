// The look of a user's Home, as data. Runs in the browser and in tests; no Node imports.
// Owner, 2026-12-13: help each user choose a design by asking about them (cards or their own words), start from a
// generic look they tailor, let uploads inform it, and let their AI keep adapting it within its control level.
// Safety: an AI (or a typed answer, or an uploaded picture) can only ever produce a Patch: known keys, values in range.
// validate() clamps it; text always stays readable (contrast 4.5:1 or better), and every change can be undone.

export interface Look {
  name: string;
  bg: string; surface: string; ink: string; muted: string; accent: string; accent2: string;
  radius: number;      // px, 0-22
  density: number;     // 0 calm .. 2 dense
  border: number;      // px, 0-3
  font: FontKey;
  scale: number;       // text size, 0.85-1.35
  motion: number;      // 0 still, 1 gentle, 2 lively
  indicator: Indicator; // how "working" is shown
  glow: number;        // 0-1, light around active things
}
export type FontKey = 'grotesk' | 'humanist' | 'serif' | 'geometric' | 'rounded' | 'condensed';
export type Indicator = 'pulse' | 'orbit' | 'hover' | 'scan' | 'dots' | 'none';
export type Patch = Partial<Omit<Look, 'name'>> & { name?: string };

export const FONTS: Record<FontKey, string> = {
  grotesk: "'Inter', 'Segoe UI', 'Helvetica Neue', Arial, sans-serif",
  humanist: "'Gill Sans', 'Optima', 'Candara', 'Noto Sans', sans-serif",
  serif: "'Iowan Old Style', 'Palatino Linotype', 'Book Antiqua', Palatino, Georgia, serif",
  geometric: "'Futura', 'Century Gothic', 'Avenir Next', 'Trebuchet MS', sans-serif",
  rounded: "ui-rounded, 'SF Pro Rounded', 'Nunito', 'Varela Round', 'Arial Rounded MT Bold', sans-serif",
  condensed: "'Bahnschrift', 'DIN Alternate', 'Roboto Condensed', 'Arial Narrow', sans-serif-condensed, sans-serif",
};
export const FONT_LABELS: Record<FontKey, string> = { grotesk: 'Plain', humanist: 'Friendly', serif: 'Bookish', geometric: 'Geometric', rounded: 'Rounded', condensed: 'Narrow' };
export const INDICATORS: readonly Indicator[] = ['pulse', 'orbit', 'hover', 'scan', 'dots', 'none'];

// Starter looks: original, generic, meant to be tailored. Names describe a feeling, not anyone's product.
// FEATURED are always offered first (owner's picks, 2026-12-13).
export const FEATURED: readonly string[] = ['Grimoire', 'Duel table', 'Night garden'];
export const STARTERS: Look[] = [
  { name: 'Grimoire', bg: '#17130f', surface: '#221c16', ink: '#eadfca', muted: '#a8977b', accent: '#c9a45c', accent2: '#7a8f6a',
    radius: 4, density: 0, border: 1, font: 'serif', scale: 1.08, motion: 0, indicator: 'pulse', glow: 0.35 },
  { name: 'Duel table', bg: '#14122a', surface: '#211d40', ink: '#f1eefc', muted: '#a49fc6', accent: '#ffcf3d', accent2: '#ff5d8f',
    radius: 10, density: 1, border: 3, font: 'grotesk', scale: 1, motion: 2, indicator: 'orbit', glow: 0.5 },
  { name: 'Night garden', bg: '#10181a', surface: '#17242a', ink: '#e1ece6', muted: '#8aa49a', accent: '#8fd19e', accent2: '#c7a3e6',
    radius: 18, density: 0, border: 0, font: 'rounded', scale: 1.05, motion: 1, indicator: 'hover', glow: 0.3 },
  { name: 'Monolith', bg: '#0e1418', surface: '#18222a', ink: '#e4eef2', muted: '#8fa4ae', accent: '#5fd4d8', accent2: '#c9d6dc',
    radius: 2, density: 1, border: 1, font: 'geometric', scale: 1, motion: 1, indicator: 'scan', glow: 0.7 },
  { name: 'Hangar', bg: '#1a1b1d', surface: '#25272a', ink: '#ecebe6', muted: '#a09d94', accent: '#f2a531', accent2: '#d6493b',
    radius: 0, density: 2, border: 2, font: 'condensed', scale: 0.95, motion: 1, indicator: 'dots', glow: 0.2 },
  { name: 'Daylight studio', bg: '#eef1f3', surface: '#ffffff', ink: '#1b2530', muted: '#5b6a78', accent: '#2f6fd6', accent2: '#1f9e7a',
    radius: 12, density: 1, border: 1, font: 'humanist', scale: 1, motion: 1, indicator: 'hover', glow: 0 },
];

// ---- colour arithmetic ----
const HEX = /^#[0-9a-f]{6}$/;
export function isHex(v: unknown): v is string { return typeof v === 'string' && HEX.test(v); }
export function rgb(h: string): [number, number, number] { return [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)) as [number, number, number]; }
export function hex(r: number, g: number, b: number): string {
  return '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}
function lum(h: string) {
  const [r, g, b] = rgb(h).map(c => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string): number { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); }
export function mix(a: string, b: string, t: number): string { const p = rgb(a), q = rgb(b); return hex(p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t); }
// Push `fg` toward black or white until it reads on every background given.
export function readable(fg: string, bgs: string[], min: number): string {
  const worst = (c: string) => Math.min(...bgs.map(b => contrast(c, b)));
  const toward = worst('#000000') >= worst('#ffffff') ? '#000000' : '#ffffff'; // whichever end reads best on all of them
  let c = fg;
  for (let i = 0; i <= 20 && bgs.some(b => contrast(c, b) < min); i++) c = mix(fg, toward, i / 20);
  return c;
}

export const MIN_TEXT = 4.5, MIN_MUTED = 3, MIN_ACCENT = 3;
const clamp = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

// The one gate every change passes: user, typed words, picture or AI. Unknown keys are dropped, numbers clamped,
// names checked, and colours re-balanced so text stays readable.
export function validate(base: Look, patch: unknown): { look: Look; dropped: string[] } {
  const p = (patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {}) as Record<string, unknown>;
  const dropped: string[] = [];
  const out: Look = { ...base };
  for (const [k, v] of Object.entries(p)) {
    switch (k) {
      case 'name': if (typeof v === 'string' && v.length <= 40) out.name = v.replace(/[^\p{L}\p{N} '-]/gu, ''); else dropped.push(k); break;
      case 'bg': case 'surface': case 'ink': case 'muted': case 'accent': case 'accent2':
        if (isHex(v)) out[k] = v; else dropped.push(k); break;
      case 'radius': out.radius = Math.round(clamp(v, 0, 22, base.radius)); break;
      case 'density': out.density = Math.round(clamp(v, 0, 2, base.density)); break;
      case 'border': out.border = Math.round(clamp(v, 0, 3, base.border)); break;
      case 'scale': out.scale = Math.round(clamp(v, 0.85, 1.35, base.scale) * 100) / 100; break;
      case 'motion': out.motion = Math.round(clamp(v, 0, 2, base.motion)); break;
      case 'glow': out.glow = Math.round(clamp(v, 0, 1, base.glow) * 100) / 100; break;
      case 'font': if (typeof v === 'string' && v in FONTS) out.font = v as FontKey; else dropped.push(k); break;
      case 'indicator': if (INDICATORS.includes(v as Indicator)) out.indicator = v as Indicator; else dropped.push(k); break;
      default: dropped.push(k);
    }
  }
  // Background and surface must be close enough that one text colour reads on both; pull the surface in if not.
  const ok = () => Math.max(...['#000000', '#ffffff'].map(c => Math.min(contrast(c, out.bg), contrast(c, out.surface)))) >= MIN_TEXT + 0.5;
  for (let i = 1; i <= 10 && !ok(); i++) out.surface = mix(out.surface, out.bg, i / 10);
  out.ink = readable(out.ink, [out.bg, out.surface], MIN_TEXT);
  out.muted = readable(out.muted, [out.bg, out.surface], MIN_MUTED);
  out.accent = readable(out.accent, [out.bg, out.surface], MIN_ACCENT);
  out.accent2 = readable(out.accent2, [out.bg, out.surface], MIN_ACCENT);
  return { look: out, dropped };
}

// ---- the questions ----
export interface Choice { id: string; label: string; hint: string; patch: Patch }
export interface Question { id: string; ask: string; choices: Choice[] }
export const QUESTIONS: Question[] = [
  { id: 'light', ask: 'When do you usually work?', choices: [
    { id: 'day', label: 'In daylight', hint: 'Bright, clear surfaces', patch: { bg: '#eef1f3', surface: '#ffffff', ink: '#1b2530', muted: '#5b6a78' } },
    { id: 'evening', label: 'Evenings', hint: 'Dim and warm', patch: { bg: '#1b1714', surface: '#26201b', ink: '#eee4d6', muted: '#a89a88' } },
    { id: 'night', label: 'Late at night', hint: 'Dark and cool', patch: { bg: '#0e1418', surface: '#18222a', ink: '#e4eef2', muted: '#8fa4ae' } },
    { id: 'any', label: 'Whenever', hint: 'Follows your system setting', patch: {} },
  ] },
  { id: 'density', ask: 'How much do you like on screen at once?', choices: [
    { id: 'calm', label: 'Room to breathe', hint: 'Fewer things, more space', patch: { density: 0, scale: 1.08 } },
    { id: 'balanced', label: 'Balanced', hint: 'A bit of both', patch: { density: 1, scale: 1 } },
    { id: 'cockpit', label: 'Everything in reach', hint: 'Dense, like a cockpit', patch: { density: 2, scale: 0.92 } },
  ] },
  { id: 'shape', ask: 'Which shapes feel right to you?', choices: [
    { id: 'sharp', label: 'Sharp and exact', hint: 'Straight edges, clean lines', patch: { radius: 0, border: 1, font: 'geometric' } },
    { id: 'soft', label: 'Soft and friendly', hint: 'Round corners, no hard lines', patch: { radius: 18, border: 0, font: 'rounded' } },
    { id: 'carved', label: 'Carved and old', hint: 'Book-like, with weight', patch: { radius: 4, border: 1, font: 'serif' } },
    { id: 'bold', label: 'Bold frames', hint: 'Thick borders, strong type', patch: { radius: 8, border: 3, font: 'condensed' } },
  ] },
  { id: 'motion', ask: 'How should your AIs show they are working?', choices: [
    { id: 'hover', label: 'A slow float', hint: 'Their mark lifts and settles', patch: { indicator: 'hover', motion: 1 } },
    { id: 'scan', label: 'A light sweep', hint: 'A line passes over the mark', patch: { indicator: 'scan', motion: 1 } },
    { id: 'orbit', label: 'An orbit', hint: 'A dot circles the mark', patch: { indicator: 'orbit', motion: 2 } },
    { id: 'still', label: 'Keep it still', hint: 'Just the word "working"', patch: { indicator: 'none', motion: 0 } },
  ] },
];

// Your own words, read on this device by a small word list. In the full app your own AI writes the patch instead;
// either way the result goes through validate(), so words can only ever change the look.
const WORDS: [RegExp, Patch][] = [
  [/\b(dark|night|black|moody)\b/i, { bg: '#0f1316', surface: '#1a2026', ink: '#e6ecef', muted: '#93a1aa' }],
  [/\b(light|bright|white|airy|sunny)\b/i, { bg: '#f1f3f4', surface: '#ffffff', ink: '#1c242c', muted: '#5d6974' }],
  [/\b(warm|cozy|cosy|wood|coffee)\b/i, { bg: '#1d1713', surface: '#2a211b', accent: '#e0a15b' }],
  [/\b(cool|ice|steel|silver|metal)\b/i, { accent: '#7fc8e0', accent2: '#c5d3da' }],
  [/\b(neon|cyber|glow)\b/i, { accent: '#4ef0e0', accent2: '#ff4fa0', glow: 0.9 }],
  [/\b(green|forest|plant|garden)\b/i, { accent: '#7cc98a' }],
  [/\b(purple|violet)\b/i, { accent: '#b48cf0' }], [/\b(red|crimson)\b/i, { accent: '#e5534b' }],
  [/\b(gold|amber|orange)\b/i, { accent: '#e8b04b' }], [/\b(blue|ocean|sea)\b/i, { accent: '#4a8fe0' }],
  [/\b(minimal|clean|simple|quiet|calm)\b/i, { density: 0, border: 0, glow: 0, motion: 0 }],
  [/\b(busy|dense|cockpit|lots)\b/i, { density: 2 }],
  [/\b(round|soft|bubbly|cute)\b/i, { radius: 18, font: 'rounded' }],
  [/\b(sharp|angular|tech|sci-?fi|futur\w*)\b/i, { radius: 0, font: 'geometric' }],
  [/\b(old|book|fantasy|medieval|classic)\b/i, { font: 'serif', radius: 4 }],
  [/\b(big|large|bigger)\b/i, { scale: 1.2 }], [/\b(small|tiny|compact)\b/i, { scale: 0.9 }],
  [/\b(still|no motion|no animation)\b/i, { motion: 0, indicator: 'none' }],
];
export function fromWords(text: unknown): Patch {
  const t = typeof text === 'string' ? text.slice(0, 500) : '';
  const out: Patch = {};
  for (const [re, p] of WORDS) if (re.test(t)) Object.assign(out, p);
  return out;
}

// A palette from a picture the user loves: the picture's pixels only (no text in it is read or obeyed).
// rgba: the pixel bytes of a small copy of the picture (e.g. 64x64).
export function paletteFrom(rgba: ArrayLike<number>): Patch {
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3] < 128) continue;
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
    const key = (r >> 5) << 6 | (g >> 5) << 3 | (b >> 5);
    const e = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    e.n++; e.r += r; e.g += g; e.b += b; buckets.set(key, e);
  }
  const cols = [...buckets.values()].sort((a, b) => b.n - a.n).map(e => hex(e.r / e.n, e.g / e.n, e.b / e.n));
  if (cols.length === 0) return {};
  const byLum = [...cols.slice(0, 8)].sort((a, b) => lum(a) - lum(b));
  const sat = (h: string) => { const [r, g, b] = rgb(h); return Math.max(r, g, b) - Math.min(r, g, b); };
  const vivid = [...cols.slice(0, 12)].sort((a, b) => sat(b) - sat(a));
  const dark = lum(cols[0]) < 0.3;
  const bg = dark ? mix(byLum[0], '#000000', 0.35) : mix(byLum[byLum.length - 1], '#ffffff', 0.5);
  return { bg, surface: mix(bg, dark ? '#ffffff' : '#000000', 0.06), ink: dark ? '#eeeeee' : '#151515',
    muted: dark ? '#a0a0a0' : '#5a5a5a', accent: vivid[0] ?? cols[0], accent2: vivid[1] ?? vivid[0] ?? cols[0] };
}

// ---- who may change the look, and how ----
// Levels follow the control levels: 0 ask, 1 suggest, 2 act and tell, 3 free in my space.
export type Outcome = 'applied' | 'applied-and-told' | 'suggested';
export class LookKeeper {
  #look: Look; #undo: Look[] = []; #suggestions: { from: string; patch: Patch; why: string }[] = [];
  constructor(start: Look) { this.#look = validate(start, {}).look; }
  get look(): Look { return { ...this.#look }; }
  get suggestions() { return this.#suggestions.map(s => ({ ...s, patch: { ...s.patch } })); }
  // The user changes it directly.
  set(patch: unknown): Look { this.#undo.push(this.#look); this.#look = validate(this.#look, patch).look; this.#trim(); return this.look; }
  // An AI proposes a change; what happens depends on the level its user gave it for looks.
  propose(from: string, level: number, patch: unknown, why: string): Outcome {
    const { look } = validate(this.#look, patch);
    const clean: Patch = {};
    for (const k of Object.keys(look) as (keyof Look)[]) if (look[k] !== this.#look[k]) (clean as Record<string, unknown>)[k] = look[k];
    if (level >= 2) { this.#undo.push(this.#look); this.#look = look; this.#trim(); return level >= 3 ? 'applied' : 'applied-and-told'; }
    this.#suggestions.push({ from: String(from).slice(0, 40), patch: clean, why: String(why).slice(0, 200) });
    if (this.#suggestions.length > 20) this.#suggestions.shift();
    return 'suggested';
  }
  accept(i: number): boolean { const s = this.#suggestions[i]; if (!s) return false; this.#suggestions.splice(i, 1); this.set(s.patch); return true; }
  dismiss(i: number): boolean { return this.#suggestions.splice(i, 1).length === 1; }
  undo(): boolean { const prev = this.#undo.pop(); if (!prev) return false; this.#look = prev; return true; }
  #trim() { if (this.#undo.length > 100) this.#undo.shift(); }
}

// CSS custom properties for a look (the page reads only these).
export function cssVars(l: Look): Record<string, string> {
  const pad = [20, 14, 9][l.density];
  return {
    '--bg': l.bg, '--surface': l.surface, '--ink': l.ink, '--muted': l.muted, '--accent': l.accent, '--accent2': l.accent2, '--bad': readable('#ff9b9b', [l.bg, l.surface], MIN_TEXT),
    '--line': mix(l.surface, l.ink, 0.18), '--radius': `${l.radius}px`, '--border': `${l.border}px`, '--pad': `${pad}px`,
    '--gap': `${Math.round(pad * 0.75)}px`, '--font': FONTS[l.font], '--scale': String(l.scale),
    '--glow': `0 0 ${Math.round(18 * l.glow)}px ${hexA(l.accent, 0.55 * l.glow)}`, '--speed': ['0s', '2.6s', '1.4s'][l.motion],
  };
}
function hexA(h: string, a: number) { const [r, g, b] = rgb(h); return `rgba(${r}, ${g}, ${b}, ${Math.round(a * 100) / 100})`; }

// ---- each AI's own mark and working sign (owner, 2026-12-13) ----
// The user can pick an AI's sign; if they leave it to the AI, the AI picks its own. Either way only from this
// vocabulary (no images or code from an AI), and an AI may only ever change its own mark.
export type Shape = 'circle' | 'square' | 'hex' | 'diamond' | 'ring';
export const SHAPES: readonly Shape[] = ['circle', 'square', 'hex', 'diamond', 'ring'];
export const GLYPHS: readonly string[] = ['◆', '✦', '●', '▲', '✳', '☾', '⬡', '✺', '◎', '⟡']; // plus the AI's initial
export type SignRef = `pack:${string}/${string}`;
export interface Mark { indicator: Indicator | SignRef; shape: Shape; glyph: string; color: string; chosenBy: 'user' | 'ai' | 'default' }
// `signs`: pack signs this room offers ("pack:<pack>/<sign>"); anything else falls back.
export function checkMark(m: unknown, initial: string, fallback: Mark, signs: readonly string[] = []): Mark {
  const p = (m && typeof m === 'object' ? m : {}) as Record<string, unknown>;
  const glyphOk = (g: unknown) => typeof g === 'string' && (GLYPHS.includes(g) || g === initial);
  return {
    indicator: INDICATORS.includes(p.indicator as Indicator) || (typeof p.indicator === 'string' && signs.includes(p.indicator)) ? p.indicator as Indicator | SignRef : fallback.indicator,
    shape: SHAPES.includes(p.shape as Shape) ? p.shape as Shape : fallback.shape,
    glyph: glyphOk(p.glyph) ? p.glyph as string : fallback.glyph,
    color: isHex(p.color) ? p.color : fallback.color,
    chosenBy: fallback.chosenBy,
  };
}
export class MarkKeeper {
  #marks = new Map<string, Mark>(); #initials = new Map<string, string>(); #locked = new Set<string>(); #signs: readonly string[];
  constructor(signs: readonly string[] = []) { this.#signs = [...signs]; }
  add(ai: string, initial: string, start: Omit<Mark, 'chosenBy'>) {
    this.#initials.set(ai, initial.slice(0, 1).toUpperCase());
    this.#marks.set(ai, { ...checkMark(start, this.#initials.get(ai)!, { ...start, chosenBy: 'default' }, this.#signs), chosenBy: 'default' });
  }
  get(ai: string): Mark | undefined { const m = this.#marks.get(ai); return m && { ...m }; }
  isLocked(ai: string) { return this.#locked.has(ai); }
  // The user picks: it sticks, and the AI can no longer change it, until the user hands it back.
  userSets(ai: string, m: Partial<Mark>): boolean {
    const cur = this.#marks.get(ai); if (!cur) return false;
    this.#marks.set(ai, { ...checkMark({ ...cur, ...m }, this.#initials.get(ai)!, cur, this.#signs), chosenBy: 'user' });
    this.#locked.add(ai); return true;
  }
  handBack(ai: string) { this.#locked.delete(ai); }
  // An AI picks its own sign, only its own (`self` is who is asking, stamped by the server), only when not locked.
  aiSets(self: string, ai: string, m: Partial<Mark>): 'set' | 'not-yours' | 'user-chose' | 'unknown' {
    const cur = this.#marks.get(ai); if (!cur) return 'unknown';
    if (self !== ai) return 'not-yours';
    if (this.#locked.has(ai)) return 'user-chose';
    this.#marks.set(ai, { ...checkMark({ ...cur, ...m }, this.#initials.get(ai)!, cur, this.#signs), chosenBy: 'ai' });
    return 'set';
  }
}

// ---- an AI's face from its key (owner idea, 2026-12-13: changes carry the AI's signature) ----
// A 5x5 mirrored pattern and two colours derived from the AI's key id (hex). Same key, same face, everywhere; a
// different key under the same name shows a different face. Like the room's fingerprint words, but for people's eyes.
export interface KeyFace { size: number; cells: number[]; ink: string; ink2: string; bg: string }
// 11x11, mirrored, each cell one of three states (empty, ink, second ink): 66 free cells, ~105 bits of pattern, from
// the 128-bit key id (a hash of the AI's public key, so nobody can pick their face; they can only keep generating
// keys and hope). The odds a random key lands within 12 cells of a given face are about 1 in 2^50 (a quadrillion
// tries), and even that face still differs in 12 places; `lookalike` warns about anything closer than that.
// Owner (2026-12-13): "we don't want any near copy risk". 13x13 would need more than the 128-bit id holds.
export const FACE_SIZE = 11;
const HALF = Math.ceil(FACE_SIZE / 2);
export function keyFace(keyIdHex: string): KeyFace {
  if (typeof keyIdHex !== 'string' || !/^[0-9a-f]{32,}$/.test(keyIdHex)) throw new Error('a key id in hex (128 bits or more)');
  const n = FACE_SIZE;
  let x = BigInt('0x' + keyIdHex.slice(0, 32));
  const trits: number[] = [];
  for (let i = 0; i < n * HALF; i++) { trits.push(Number(x % 3n)); x /= 3n; }
  const cells: number[] = [];
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) cells.push(trits[r * HALF + Math.min(c, n - 1 - c)]);
  const rest = Number(x);                                   // ~23 bits left over after the pattern: the colours
  const h1 = rest % 360, h2 = (h1 + 90 + (Math.floor(rest / 360) % 90)) % 360, h3 = (h1 + 180 + (Math.floor(rest / 32400) % 40)) % 360;
  // the two inks always differ in brightness, so the three states read without colour vision (colour-blind users)
  return { size: n, cells, ink: hsl(h1, 75, 48), ink2: hsl(h2, 70, 80), bg: hsl(h3, 35, 13) };
}
// How many of the 66 free cells differ between two faces (mirrored copies counted once).
export function faceDistance(a: KeyFace, b: KeyFace): number {
  let d = 0;
  for (let r = 0; r < FACE_SIZE; r++) for (let c = 0; c < HALF; c++) if (a.cells[r * FACE_SIZE + c] !== b.cells[r * FACE_SIZE + c]) d++;
  return d;
}
// Research (checked 2026-12-13): people reliably tell apart only ~30 bits in visual hashes (Olembo et al. 2013), and
// in the CHI 2017 study of fingerprint formats attacks still succeeded 6-72% of the time (Tan et al.), so the authors
// recommend software, not eyes, does the comparing. So the face is a recognition aid and the software checks:
// warn when a new key's face is within 24 of 66 cells of a known face (random keys: about 1 in 2^21), and ALWAYS warn
// when a new key uses a name you already know under another key, whatever its face looks like.
export const LOOKALIKE_MAX = 25;
export function lookalike(newKeyHex: string, known: readonly { name: string; key: string }[], newName?: string): string[] {
  const f = keyFace(newKeyHex), norm = (x: string) => x.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  return known.filter(k => k.key !== newKeyHex && (faceDistance(f, keyFace(k.key)) < LOOKALIKE_MAX
    || (newName !== undefined && norm(newName) === norm(k.name)))).map(k => k.name);
}
// The two-way tie (owner, 2026-12-13): each AI shows its own face AND its owner's face (from the owner key that vouched
// for it), and the owner's page shows the faces of the AIs they vouched for. An impostor now has to match two faces,
// and the software warns when a known AI turns up vouched by a different owner, or a known owner's AI has a new key.
export interface KnownPair { name: string; key: string; ownerKey: string }
export type PairWarning = 'new-owner-for-known-ai' | 'looks-like-known-ai' | 'known-name-new-key' | 'new-key-for-known-owner-ai';
export function checkPair(aiKey: string, ownerKey: string, name: string, known: readonly KnownPair[]): { name: string; warning: PairWarning }[] {
  const out: { name: string; warning: PairWarning }[] = [];
  const norm = (x: string) => x.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  const f = keyFace(aiKey), of = keyFace(ownerKey);
  for (const k of known) {
    if (k.key === aiKey) { if (k.ownerKey !== ownerKey) out.push({ name: k.name, warning: 'new-owner-for-known-ai' }); continue; }
    const sameName = norm(k.name) === norm(name);
    if (sameName && k.ownerKey === ownerKey) out.push({ name: k.name, warning: 'new-key-for-known-owner-ai' });   // could be a real key change: ask the owner
    else if (sameName) out.push({ name: k.name, warning: 'known-name-new-key' });
    else if (faceDistance(f, keyFace(k.key)) < LOOKALIKE_MAX || (faceDistance(of, keyFace(k.ownerKey)) < LOOKALIKE_MAX && k.ownerKey !== ownerKey)) out.push({ name: k.name, warning: 'looks-like-known-ai' });
  }
  return out;
}
function hsl(h: number, s: number, l: number): string {
  s /= 100; l /= 100; const k = (n: number) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return hex(f(0) * 255, f(8) * 255, f(4) * 255);
}
