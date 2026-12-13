// Cosmetic sign packs (owner, 2026-12-13: "purely cosmetic... we wanna put our best foot forward").
// A pack is DATA ONLY: a few working signs built from a fixed vocabulary of shapes and motions. No images, no code,
// no CSS, no URLs: the room draws every sign itself, so a pack can't run anything, load anything, or read anything.
// Packs change looks only; they never touch a score, a permission, or what an AI may do. Browser-safe (no imports).
// Third-party packs must also carry a publisher signature checked on the server (packsign.ts) before they are offered.

export type Kind = 'ring' | 'arc' | 'dot' | 'bar' | 'spark' | 'glyph';
export type Motion = 'still' | 'spin' | 'spinBack' | 'pulse' | 'bob' | 'blink' | 'flip' | 'flicker' | 'drift' | 'shuffle' | 'bloom';
export type Paint = 'mark' | 'accent' | 'accent2' | 'ink' | 'muted';
export const KINDS: readonly Kind[] = ['ring', 'arc', 'dot', 'bar', 'spark', 'glyph'];
export const MOTIONS: readonly Motion[] = ['still', 'spin', 'spinBack', 'pulse', 'bob', 'blink', 'flip', 'flicker', 'drift', 'shuffle', 'bloom'];
export const PAINTS: readonly Paint[] = ['mark', 'accent', 'accent2', 'ink', 'muted'];
export const PACK_GLYPHS: readonly string[] = ['✦', '✧', '☾', '★', '♠', '♥', '♦', '♣', '✿', '❀', '◆', '·'];

export interface Layer {
  kind: Kind; count: number; radius: number; size: number; paint: Paint; motion: Motion; periodMs: number;
  phase: number; stagger: boolean; start: number; spread: number; opacity: number; dash: number; glyph: string;
}
export interface Sign { id: string; name: string; layers: Layer[] }
export interface Pack { id: string; name: string; by: string; version: number; blurb: string; signs: Sign[] }

// Limits keep every sign small, readable and cheap to draw.
export const LIMITS = {
  layers: 4, signs: 6, count: 8, radius: [0, 19], size: [0.4, 8], period: [400, 8000], spread: [0, 360],
  opacity: [0.15, 1], name: 24, blurb: 120, items: 16,
} as const;
const ID = /^[a-z][a-z0-9-]{1,23}$/;
const LAYER_KEYS = ['kind', 'count', 'radius', 'size', 'paint', 'motion', 'periodMs', 'phase', 'stagger', 'start', 'spread', 'opacity', 'dash', 'glyph'];

function num(v: unknown, [lo, hi]: readonly [number, number], what: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) throw new Error(`${what}: a number from ${lo} to ${hi}`);
  return v;
}
function text(v: unknown, max: number, what: string): string {
  if (typeof v !== 'string' || v.length < 1 || v.length > max || /[\u0000-\u001f\u007f<>\u2028\u2029]|\p{Cf}/u.test(v)) throw new Error(`${what}: plain text up to ${max}`);
  return v;
}
function only(o: unknown, keys: string[], what: string): Record<string, unknown> {
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error(`${what}: an object`);
  for (const k of Object.keys(o)) if (!keys.includes(k)) throw new Error(`${what}: unknown field ${k}`);
  return o as Record<string, unknown>;
}

// The one gate. Anything not exactly in the vocabulary is refused whole (no partial packs).
export function checkPack(raw: unknown): Pack {
  const p = only(raw, ['id', 'name', 'by', 'version', 'blurb', 'signs'], 'pack');
  if (typeof p.id !== 'string' || !ID.test(p.id)) throw new Error('pack id');
  if (typeof p.by !== 'string' || !ID.test(p.by)) throw new Error('pack publisher');
  if (!Number.isSafeInteger(p.version) || (p.version as number) < 1) throw new Error('pack version');
  if (!Array.isArray(p.signs) || p.signs.length < 1 || p.signs.length > LIMITS.signs) throw new Error(`1 to ${LIMITS.signs} signs`);
  const seen = new Set<string>();
  const signs = p.signs.map((s, i): Sign => {
    const o = only(s, ['id', 'name', 'layers'], `sign ${i}`);
    if (typeof o.id !== 'string' || !ID.test(o.id) || seen.has(o.id)) throw new Error(`sign ${i} id`);
    seen.add(o.id);
    if (!Array.isArray(o.layers) || o.layers.length < 1 || o.layers.length > LIMITS.layers) throw new Error(`sign ${i}: 1 to ${LIMITS.layers} layers`);
    const layers = o.layers.map((l, j) => checkLayer(l, `sign ${i} layer ${j}`));
    if (layers.reduce((n, l) => n + l.count, 0) > LIMITS.items) throw new Error(`sign ${i}: at most ${LIMITS.items} pieces`);
    return { id: o.id, name: text(o.name, LIMITS.name, `sign ${i} name`), layers };
  });
  return { id: p.id, name: text(p.name, LIMITS.name, 'pack name'), by: p.by, version: p.version as number, blurb: text(p.blurb, LIMITS.blurb, 'blurb'), signs };
}
function checkLayer(raw: unknown, what: string): Layer {
  const l = only(raw, LAYER_KEYS, what);
  if (!KINDS.includes(l.kind as Kind)) throw new Error(`${what}: kind`);
  if (!MOTIONS.includes(l.motion as Motion)) throw new Error(`${what}: motion`);
  if (!PAINTS.includes(l.paint as Paint)) throw new Error(`${what}: paint`);
  if (!Number.isInteger(l.count) || (l.count as number) < 1 || (l.count as number) > LIMITS.count) throw new Error(`${what}: count 1 to ${LIMITS.count}`);
  const glyph = l.kind === 'glyph' ? l.glyph : (l.glyph ?? '');
  if (l.kind === 'glyph' && !PACK_GLYPHS.includes(glyph as string)) throw new Error(`${what}: glyph from the list`);
  if (l.kind !== 'glyph' && glyph !== '') throw new Error(`${what}: glyph only on glyph layers`);
  if (typeof l.stagger !== 'boolean') throw new Error(`${what}: stagger`);
  return {
    kind: l.kind as Kind, count: l.count as number, radius: num(l.radius, LIMITS.radius, `${what} radius`), size: num(l.size, LIMITS.size, `${what} size`),
    paint: l.paint as Paint, motion: l.motion as Motion, periodMs: num(l.periodMs, LIMITS.period, `${what} period`), phase: num(l.phase, [0, 1], `${what} phase`),
    stagger: l.stagger, start: num(l.start, [-360, 360], `${what} start`), spread: num(l.spread, LIMITS.spread, `${what} spread`),
    opacity: num(l.opacity, LIMITS.opacity, `${what} opacity`), dash: num(l.dash, [0, 1], `${what} dash`), glyph: glyph as string,
  };
}

// Where each piece sits, in a 40x40 box centred on the AI's mark (pure, so it is tested without a page).
export interface Piece { kind: Kind; x: number; y: number; angle: number; size: number; paint: Paint; motion: Motion; periodMs: number; delayMs: number; opacity: number; dash: number; glyph: string; radius: number }
export function layout(sign: Sign): Piece[] {
  const out: Piece[] = [];
  for (const l of sign.layers) {
    const full = l.spread >= 360, steps = full ? l.count : Math.max(1, l.count - 1);
    for (let i = 0; i < l.count; i++) {
      const a = l.start + (l.count === 1 ? 0 : (l.spread * i) / steps);
      const rad = (a - 90) * Math.PI / 180;
      const x = Math.round(Math.cos(rad) * l.radius * 100) / 100, y = Math.round(Math.sin(rad) * l.radius * 100) / 100;
      const delay = -Math.round(l.periodMs * ((l.phase + (l.stagger ? i / l.count : 0)) % 1));
      out.push({ kind: l.kind, x, y, angle: a, size: l.size, paint: l.paint, motion: l.motion, periodMs: l.periodMs, delayMs: delay, opacity: l.opacity, dash: l.dash, glyph: l.glyph, radius: l.radius });
    }
  }
  return out;
}

// Draws a sign as SVG, built element by element (no markup strings, so nothing in a pack can become markup).
// Motion lives in the page's CSS (.pk-<motion>), driven by --pk-period and --pk-delay set through the CSSOM.
const SVG = 'http://www.w3.org/2000/svg';
export function drawSign(doc: Document, sign: Sign, colors: Record<Paint, string>): SVGSVGElement {
  const svg = doc.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '-20 -20 40 40'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('class', 'pk');
  const groups = new Map<string, SVGGElement>();
  for (const p of layout(sign)) {
    const c = colors[p.paint];
    // ring and arc spin as one piece around the centre; the rest move in place where they sit
    const whole = p.kind === 'ring' || p.kind === 'arc';
    const at = doc.createElementNS(SVG, 'g');
    if (!whole) at.setAttribute('transform', `translate(${p.x} ${p.y}) rotate(${Math.round(p.angle)})`);
    const mover = doc.createElementNS(SVG, 'g');
    mover.setAttribute('class', `pk-m pk-${p.motion}`);
    mover.style.setProperty('--pk-period', `${p.periodMs}ms`); mover.style.setProperty('--pk-delay', `${p.delayMs}ms`);
    mover.setAttribute('opacity', String(p.opacity));
    let shape: SVGElement;
    switch (p.kind) {
      case 'ring': case 'arc': {
        shape = doc.createElementNS(SVG, 'circle'); shape.setAttribute('r', String(p.radius)); shape.setAttribute('fill', 'none');
        shape.setAttribute('stroke', c); shape.setAttribute('stroke-width', String(p.size)); shape.setAttribute('stroke-linecap', 'round');
        const circ = 2 * Math.PI * p.radius;
        if (p.kind === 'arc') shape.setAttribute('stroke-dasharray', `${(circ * Math.max(0.05, p.dash)).toFixed(2)} ${circ.toFixed(2)}`);
        else if (p.dash > 0) { const seg = circ / Math.max(3, Math.round(24 * p.dash)); shape.setAttribute('stroke-dasharray', `${(seg * 0.55).toFixed(2)} ${(seg * 0.45).toFixed(2)}`); }
        break;
      }
      case 'dot': shape = doc.createElementNS(SVG, 'ellipse'); shape.setAttribute('rx', String(p.size)); shape.setAttribute('ry', String(p.dash > 0 ? p.size * (1 + p.dash * 1.5) : p.size)); shape.setAttribute('fill', c); break;
      case 'bar': shape = doc.createElementNS(SVG, 'rect'); shape.setAttribute('x', String(-p.size / 2)); shape.setAttribute('y', String(-p.size * (0.7 + p.dash))); shape.setAttribute('width', String(p.size)); shape.setAttribute('height', String(p.size * (1.4 + 2 * p.dash))); shape.setAttribute('rx', String(p.size * 0.18)); shape.setAttribute('fill', c); break;
      case 'spark': {
        shape = doc.createElementNS(SVG, 'path'); const s = p.size, t = s * 0.28;
        shape.setAttribute('d', `M0 ${-s * 1.5}Q${t} ${-t} ${s} 0Q${t} ${t} 0 ${s}Q${-t} ${t} ${-s} 0Q${-t} ${-t} 0 ${-s * 1.5}Z`); shape.setAttribute('fill', c); break;
      }
      default: {
        shape = doc.createElementNS(SVG, 'text'); shape.textContent = p.glyph; shape.setAttribute('font-size', String(p.size * 2));
        shape.setAttribute('text-anchor', 'middle'); shape.setAttribute('dominant-baseline', 'central'); shape.setAttribute('fill', c);
        shape.setAttribute('transform', `rotate(${-Math.round(p.angle)})`);
      }
    }
    mover.append(shape); at.append(mover);
    const key = whole ? 'whole' : 'parts';
    if (!groups.has(key)) { const g = doc.createElementNS(SVG, 'g'); groups.set(key, g); svg.append(g); }
    groups.get(key)!.append(at);
  }
  return svg;
}

// ---- the first packs people see: one per featured look (Grimoire, Duel table, Night garden) ----
const L = (o: Partial<Layer> & Pick<Layer, 'kind' | 'motion'>): Layer => ({
  count: 1, radius: 17, size: 2, paint: 'mark', periodMs: 2400, phase: 0, stagger: false, start: 0, spread: 360, opacity: 1, dash: 0, glyph: '', ...o,
});
export const HAUS_PACKS: readonly Pack[] = [
  { id: 'grimoire', name: 'Grimoire', by: 'haus', version: 1, blurb: 'Candlelight, a turning sigil and pages that leaf over while it thinks.', signs: [
    { id: 'candle', name: 'Candle', layers: [
      L({ kind: 'dot', radius: 17, size: 4.2, paint: 'accent2', motion: 'pulse', periodMs: 1900, opacity: 0.3 }),
      L({ kind: 'spark', radius: 17, size: 2.8, paint: 'accent', motion: 'flicker', periodMs: 1300 }),
      L({ kind: 'dot', radius: 19, size: 0.6, paint: 'accent2', motion: 'drift', periodMs: 2600, count: 2, start: -14, spread: 28, stagger: true, opacity: 0.7 }),
    ] },
    { id: 'sigil', name: 'Sigil circle', layers: [
      L({ kind: 'ring', radius: 18, size: 0.8, paint: 'accent', motion: 'spin', periodMs: 7000, dash: 0.6, opacity: 0.8 }),
      L({ kind: 'glyph', radius: 18, size: 2.4, paint: 'accent2', motion: 'pulse', periodMs: 2100, count: 3, stagger: true, glyph: '✧' }),
    ] },
    { id: 'pages', name: 'Turning page', layers: [
      L({ kind: 'bar', radius: 17, size: 2.2, paint: 'ink', motion: 'flip', periodMs: 1500, count: 3, start: -24, spread: 48, stagger: true, dash: 0.35, opacity: 0.85 }),
      L({ kind: 'arc', radius: 19, size: 0.7, paint: 'accent', motion: 'still', dash: 0.22, opacity: 0.55, start: 0 }),
    ] },
  ] },
  { id: 'duel-table', name: 'Duel table', by: 'haus', version: 1, blurb: 'Cards shuffling, a coin in the air and a spotlight on the table.', signs: [
    { id: 'shuffle', name: 'Card shuffle', layers: [
      L({ kind: 'bar', radius: 17, size: 3.4, paint: 'accent', motion: 'shuffle', periodMs: 1100, count: 3, start: -16, spread: 32, stagger: true, dash: 0.4 }),
      L({ kind: 'glyph', radius: 17, size: 2.2, paint: 'ink', motion: 'blink', periodMs: 2400, count: 2, start: 90, spread: 180, stagger: true, glyph: '♠', opacity: 0.85 }),
      L({ kind: 'glyph', radius: 17, size: 2.2, paint: 'accent2', motion: 'blink', periodMs: 2400, count: 2, start: 180, spread: 180, phase: 0.25, stagger: true, glyph: '♥', opacity: 0.9 }),
    ] },
    { id: 'coin', name: 'Coin flip', layers: [
      L({ kind: 'dot', radius: 17.5, size: 3.4, paint: 'accent2', motion: 'flip', periodMs: 900 }),
      L({ kind: 'dot', radius: 17.5, size: 1.9, paint: 'ink', motion: 'flip', periodMs: 900, opacity: 0.35 }),
      L({ kind: 'arc', radius: 19, size: 0.6, paint: 'accent', motion: 'bob', periodMs: 1800, dash: 0.12, start: -20, opacity: 0.6 }),
    ] },
    { id: 'spotlight', name: 'Spotlight', layers: [
      L({ kind: 'arc', radius: 17, size: 3.2, paint: 'accent', motion: 'spin', periodMs: 3400, dash: 0.16, opacity: 0.45 }),
      L({ kind: 'arc', radius: 17, size: 1, paint: 'accent2', motion: 'spin', periodMs: 3400, dash: 0.1 }),
      L({ kind: 'ring', radius: 19, size: 0.5, paint: 'muted', motion: 'still', opacity: 0.4 }),
    ] },
  ] },
  { id: 'night-garden', name: 'Night garden', by: 'haus', version: 1, blurb: 'Fireflies, a slow bloom and a moon that keeps time.', signs: [
    { id: 'fireflies', name: 'Fireflies', layers: [
      L({ kind: 'dot', radius: 17, size: 1.4, paint: 'accent2', motion: 'drift', periodMs: 3400, count: 5, stagger: true, start: 20, opacity: 0.95 }),
      L({ kind: 'dot', radius: 17, size: 3, paint: 'accent2', motion: 'blink', periodMs: 3400, count: 5, stagger: true, start: 20, opacity: 0.25 }),
    ] },
    { id: 'bloom', name: 'Bloom', layers: [
      L({ kind: 'dot', radius: 16.5, size: 2.2, paint: 'accent', motion: 'bloom', periodMs: 2800, count: 6, dash: 0.8, opacity: 0.85 }),
      L({ kind: 'dot', radius: 19, size: 0.7, paint: 'accent2', motion: 'blink', periodMs: 2800, count: 6, start: 30, stagger: true }),
    ] },
    { id: 'moon', name: 'Moon phase', layers: [
      L({ kind: 'glyph', radius: 16, size: 5, paint: 'accent2', motion: 'bob', periodMs: 3200, start: 40, glyph: '☾' }),
      L({ kind: 'glyph', radius: 18, size: 2, paint: 'ink', motion: 'blink', periodMs: 2600, count: 3, start: 190, spread: 110, stagger: true, glyph: '✦', opacity: 0.85 }),
    ] },
  ] },
];

// A sign is referred to as "pack:<pack>/<sign>". Only signs from packs this room has (first-party, or third-party
// that passed the server's signature check) resolve.
export function signRef(pack: string, sign: string) { return `pack:${pack}/${sign}`; }
export function findSign(ref: unknown, packs: readonly Pack[] = HAUS_PACKS): Sign | undefined {
  if (typeof ref !== 'string') return undefined;
  const m = /^pack:([a-z][a-z0-9-]{1,23})\/([a-z][a-z0-9-]{1,23})$/.exec(ref); if (!m) return undefined;
  return packs.find(p => p.id === m[1])?.signs.find(s => s.id === m[2]);
}
export function allRefs(packs: readonly Pack[] = HAUS_PACKS): string[] { return packs.flatMap(p => p.signs.map(s => signRef(p.id, s.id))); }
