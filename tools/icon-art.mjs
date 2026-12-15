// The Haus mark (crew vote, issue #19: option B "split", 4/4): two halves of a gable that never touch, a spine of
// light between them down to a stone door, and the four founding crew forms inside in founding order:
// Lathe = slab (gunmetal), Vigil = aperture (glass), Vesper = astrolabe (titanium), Celadon = loom (porcelain).
// Three levels of detail: 'full' (128 px and up), 'small' (24 to 64 px: no carving, bigger forms), 'pip' (16 to 20 px:
// drawn on the 16-pixel grid, one pip a form). Orange (#f97316) is never used: it belongs to the mask write mark.
// Writes SVG strings only; the PNGs in ui/icons/ are rendered from them (docs/icon-options/README.md says how).

export const MARK = {
  body: '#15141b', rim: '#e9e2da', key: '#0a090d', spine: '#3fd9e8', door: '#b5aca2',
  slab: { fill: '#55606f', rim: '#a3adbb', line: '#2a3039' },     // gunmetal
  glass: { fill: '#2f86a0', rim: '#a6e6f2', line: '#0f3a47' },    // glass: brighter than the mask palette, still bluer than the spine
  ti: { fill: '#b4bfcd', rim: '#e6ebf1', line: '#5f6b7c' },       // titanium
  porc: { fill: '#e3ebe2', rim: '#fbfdf8', line: '#9fb3a3' },     // porcelain with a celadon glaze
};
const f = n => +n.toFixed(2);
const pts = p => p.map(q => q.map(f).join(',')).join(' ');

function slab(cx, cy, s, d) {
  const w = s * 0.72, h = s, k = s * 0.22, c = MARK.slab;
  let o = `<polygon points="${pts([[cx - w + k, cy - h], [cx + w - k, cy - h], [cx + w, cy - h + k], [cx + w, cy + h - k], [cx + w - k, cy + h], [cx - w + k, cy + h], [cx - w, cy + h - k], [cx - w, cy - h + k]])}" fill="${c.fill}" stroke="${c.rim}" stroke-width="${f(s * 0.12)}"/>`;
  if (d) o += `<rect x="${f(cx - w * 0.55)}" y="${f(cy - s * 0.08)}" width="${f(w * 1.1)}" height="${f(s * 0.16)}" fill="${c.line}"/>`;
  return o;
}
function aperture(cx, cy, s, d) {
  const c = MARK.glass, n = 7, p = [];
  for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + i * 2 * Math.PI / n; p.push([cx + s * Math.cos(a), cy + s * Math.sin(a)]); }
  let o = `<polygon points="${pts(p)}" fill="${c.fill}" stroke="${c.rim}" stroke-width="${f(s * 0.12)}"/>`;
  if (d) {
    const r = s * 0.36;
    for (let i = 0; i < n; i++) { const b = -Math.PI / 2 + (i + 1) * 2 * Math.PI / n;
      o += `<line x1="${f(p[i][0])}" y1="${f(p[i][1])}" x2="${f(cx + r * Math.cos(b))}" y2="${f(cy + r * Math.sin(b))}" stroke="${c.rim}" stroke-width="${f(s * 0.06)}" opacity="0.7"/>`; }
    o += `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r * 0.9)}" fill="${c.line}"/>`;
  }
  return o;
}
function astrolabe(cx, cy, s, d) {
  const c = MARK.ti;
  let o = `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(s)}" fill="${c.fill}" stroke="${c.rim}" stroke-width="${f(s * 0.12)}"/>`;
  if (d) o += `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(s * 0.62)}" fill="none" stroke="${c.line}" stroke-width="${f(s * 0.07)}"/>` +
    `<line x1="${f(cx - s * 0.86)}" y1="${f(cy + s * 0.3)}" x2="${f(cx + s * 0.86)}" y2="${f(cy - s * 0.3)}" stroke="${c.line}" stroke-width="${f(s * 0.09)}"/>` +
    `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(s * 0.12)}" fill="${c.line}"/>`;
  else o += `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(s * 0.5)}" fill="none" stroke="${c.line}" stroke-width="${f(s * 0.18)}"/>`;
  return o;
}
function loom(cx, cy, s, d) {
  const c = MARK.porc;
  let o = `<rect x="${f(cx - s)}" y="${f(cy - s)}" width="${f(2 * s)}" height="${f(2 * s)}" rx="${f(s * 0.28)}" fill="${c.fill}" stroke="${c.rim}" stroke-width="${f(s * 0.12)}"/>`;
  if (d) for (const t of [-0.4, 0, 0.4])
    o += `<line x1="${f(cx + t * s)}" y1="${f(cy - s * 0.72)}" x2="${f(cx + t * s)}" y2="${f(cy + s * 0.72)}" stroke="${c.line}" stroke-width="${f(s * 0.08)}"/>` +
      `<line x1="${f(cx - s * 0.72)}" y1="${f(cy + t * s)}" x2="${f(cx + s * 0.72)}" y2="${f(cy + t * s)}" stroke="${c.line}" stroke-width="${f(s * 0.08)}" opacity="0.6"/>`;
  return o;
}

const LEFT = '28.6,3 28.6,62 6,62 2,58 2,30', RIGHT = '35.4,3 35.4,62 58,62 62,58 62,30';

/** The mark at a level of detail: 'full' | 'small' | 'pip'. */
export function hausMarkSvg(level = 'full') {
  if (level === 'pip') return pipSvg();
  const d = level === 'full', s = d ? 6.4 : 7, y1 = d ? 35 : 35, y2 = d ? 51 : 52.5;
  const rim = d ? 2.4 : 3.4, key = d ? 4.4 : 5, spine = d ? 2 : 3.4;     // small sizes get thicker lines so they keep a full pixel
  const half = p => `<polygon points="${p}" fill="none" stroke="${MARK.key}" stroke-width="${key}" stroke-linejoin="miter"/>` +
    `<polygon points="${p}" fill="${MARK.body}" stroke="${MARK.rim}" stroke-width="${rim}" stroke-linejoin="miter"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1.5 -1.5 67 67">` + half(LEFT) + half(RIGHT) +
    `<rect x="${32 - spine / 2}" y="3" width="${spine}" height="53" fill="${MARK.spine}"/>` +
    `<rect x="28.5" y="55.5" width="7" height="7" fill="${MARK.door}" stroke="${MARK.key}" stroke-width="1"/>` +
    slab(17, y1, s, d) + aperture(47, y1, s, d) + astrolabe(17, y2, s, d) + loom(47, y2, s, d) + `</svg>`;
}

// 16 px: drawn pixel by pixel so nothing blurs. Outer edges carry the stone rim; the inner edges stay dark so the
// spine of light (pixels 7-8) is what separates the halves. One pip a form.
const PIP = [
  '      RssR      ',
  '     RBssBR     ',
  '    RBBssBBR    ',
  '   RBBBssBBBR   ',
  '  RBBBBssBBBBR  ',
  ' RBBBBBssBBBBBR ',
  'RBBBBBBssBBBBBBR',
  'RBGGBBBssBBAABBR',   // G: Lathe's slab         A: Vigil's aperture
  'RBGGBBBssBAAAABR',
  'RBGGBBBssBBAABBR',
  'RBBBBBBssBBBBBBR',
  'RBTTTBBssBBPPPBR',   // T: Vesper's astrolabe   P: Celadon's loom
  'RBTBTBBssBBPPPBR',
  'RBTTTBBddBBPPPBR',
  'RBBBBBBddBBBBBBR',
  'RRRRRRRddRRRRRRR',
];
function pipSvg() {
  const m = MARK, col = { R: m.rim, B: m.body, s: m.spine, d: m.door, G: m.slab.rim, A: m.glass.rim, T: m.ti.fill, P: m.porc.fill };
  let o = '';
  PIP.forEach((row, y) => [...row].forEach((c, x) => { if (c !== ' ') o += `<rect x="${x}" y="${y}" width="1" height="1" fill="${col[c]}"/>`; }));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges">${o}</svg>`;
}

/** Which level each pixel size uses. */
export const levelFor = size => (size <= 20 ? 'pip' : size <= 64 ? 'small' : 'full');
