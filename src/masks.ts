// Haus Masks: each AI's fixed mark, drawn from its key, plus the keyed record of its signed work.
// Browser-safe (zero Node imports), pure and deterministic like theme.ts.
//
// Security invariants (enforced by construction):
//   1. Identity comes from the cryptographic key, never the mask. The mask is a visual cue only.
//   2. Since v0.3.5 (workshop #86, AIs are tools, not characters) the mark is drawn from the two keys alone and Haus
//      draws all of it: shape, glyphs, write mark and verdict. Neither the AI nor the person styles it, and it never grows.
//   3. Orange (#f97316) belongs ONLY to the single Write Mark (filled = its drafts can go on the board without asking, outline = its drafts wait for the person, dark = paused/revoked).
//   4. Every mask carries a SHA-256 seal: 8 owner-key glyphs (shared across one owner's AIs) + 12 AI-key glyphs,
//      drawn from a 64-glyph 3x3 grid alphabet where any two glyphs differ by >= 5 strokes (stronger than the >= 4 spec).
//   5. The record of signed work (plans signed, tasks approved, handoffs checked) is an HMAC chain keyed by a Home-only
//      secret; Haus shows only its counts, and a broken chain shows no count.

export const ARCHETYPES = [
  'kintsugi', 'astrolabe', 'jelly', 'origami', 'treering', 'aperture', 'sundial', 'loom', 'cymatic', 'polyhedron',
  'slab', 'dotveil', 'singleglyph',
] as const;
export type Archetype = typeof ARCHETYPES[number];

export const MATERIALS = ['obsidian', 'cedar', 'glass', 'gunmetal', 'porcelain', 'titanium'] as const;
export type Material = typeof MATERIALS[number];

export const RHYTHMS = ['breath', 'sweep', 'liquid', 'twinkle', 'still'] as const;
export type Rhythm = typeof RHYTHMS[number];

export const WRITE_MARKS = ['orb', 'wax', 'diamond', 'tab', 'bar'] as const;
export type WriteMark = typeof WRITE_MARKS[number];

export const ORIGINS = ['co_designed', 'true_reflection', 'crew_deliberation'] as const;
export type MaskOrigin = typeof ORIGINS[number];

export const VERDICTS = ['known', 'new_to_you', 'key_changed', 'revoked'] as const;
export type Verdict = typeof VERDICTS[number];

export const WRITE_ORANGE = '#f97316' as const;
export const VERDICT_RED = '#ef4444' as const;
/** The one cool colour of an AI's 12 key glyphs (never orange, never red). */
const MARK_AI_COLOR = '#22d3ee';

const MATERIAL_PALETTE: Record<Material, { fill: string; fill2: string; stroke: string }> = {
  obsidian: { fill: '#141925', fill2: '#1c2434', stroke: '#475569' },
  cedar: { fill: '#1d1713', fill2: '#2a2019', stroke: '#6b5544' },
  glass: { fill: '#11202e', fill2: '#183145', stroke: '#38637d' },
  gunmetal: { fill: '#191c22', fill2: '#262b34', stroke: '#64748b' },
  porcelain: { fill: '#121318', fill2: '#1b1d26', stroke: '#525263' },
  titanium: { fill: '#1b212a', fill2: '#28313e', stroke: '#718299' },
};

// 3x3 dot grid (vertices 0..8) with 16 strokes: 12 orthogonal + 4 center-to-corner diagonals.
export const GRID_EDGES: readonly [number, number][] = [
  [0, 1], [1, 2], [3, 4], [4, 5], [6, 7], [7, 8],
  [0, 3], [1, 4], [2, 5], [3, 6], [4, 7], [5, 8],
  [0, 4], [2, 4], [6, 4], [8, 4],
];

// 64 connected 3x3 glyphs (4..7 strokes each), exhaustively verified to have pairwise Hamming distance >= 5 strokes.
export const GLYPH_BITS: readonly number[] = [
  79, 572, 627, 902, 969, 1171, 1197, 1310, 1748, 2218, 2412, 3363, 3189, 3928, 5209, 5344,
  5637, 6409, 6594, 6796, 7728, 9254, 9541, 9608, 10544, 16566, 18024, 18585, 19210, 19468, 33208, 34949,
  35604, 4826, 11075, 16699, 16860, 19184, 33251, 36166, 12423, 13136, 15370, 22146, 24769, 25106, 27012, 36907,
  36980, 39488, 41164, 42520, 44192, 49733, 49800, 50224, 21827, 37553, 38030, 40336, 41218, 41828, 43534, 28700,
];

export function strokeCount(bits: number): number { let c = 0, x = bits >>> 0; while (x) { c += x & 1; x >>>= 1; } return c; }
export function glyphDistance(a: number, b: number): number { return strokeCount(GLYPH_BITS[a & 63] ^ GLYPH_BITS[b & 63]); }

/** Converts glyph index 0..63 into a compact SVG path in a 2x2 unit box. */
export function glyphPath(index: number): string {
  const bits = GLYPH_BITS[index & 63];
  const parts: string[] = [];
  for (let i = 0; i < 16; i++) {
    if (!(bits & (1 << i))) continue;
    const [u, v] = GRID_EDGES[i];
    parts.push(`M${u % 3},${Math.floor(u / 3)}L${v % 3},${Math.floor(v / 3)}`);
  }
  return parts.join('');
}

// Compact zero-dependency SHA-256 (FIPS 180-4) so cryptographic seal derivation works identically in Node and browser.
const K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

const UTF8 = new TextEncoder();

export function sha256Raw(bytes: Uint8Array): Uint8Array {
  const len = bytes.length, bitLen = len * 8;
  const padded = new Uint8Array(((len + 9 + 63) & ~63));
  padded.set(bytes);
  padded[len] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 8, Math.floor(bitLen / 0x100000000), false);
  dv.setUint32(padded.length - 4, bitLen >>> 0, false);
  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  [h0, h1, h2, h3, h4, h5, h6, h7].forEach((v, i) => ov.setUint32(i * 4, v, false));
  return out;
}

export function sha256Bytes(input: string): Uint8Array {
  return sha256Raw(UTF8.encode(input));
}

/** Browser-safe pure-JS RFC 2104 HMAC-SHA256 (matches Node crypto.createHmac('sha256', ...) byte-for-byte). */
export function hmacSha256Raw(keyInput: Uint8Array | string, msgInput: Uint8Array | string): Uint8Array {
  const rawKey = typeof keyInput === 'string' ? UTF8.encode(keyInput) : keyInput;
  const msg = typeof msgInput === 'string' ? UTF8.encode(msgInput) : msgInput;
  const k = new Uint8Array(64);
  k.set(rawKey.length > 64 ? sha256Raw(rawKey) : rawKey);
  const ipad = new Uint8Array(64 + msg.length);
  const opad = new Uint8Array(64 + 32);
  for (let i = 0; i < 64; i++) { ipad[i] = k[i] ^ 0x36; opad[i] = k[i] ^ 0x5c; }
  ipad.set(msg, 64);
  opad.set(sha256Raw(ipad), 64);
  return sha256Raw(opad);
}

export function hmacSha256Hex(keyInput: Uint8Array | string, msgInput: Uint8Array | string): string {
  return bytesToHex(hmacSha256Raw(keyInput, msgInput));
}

/** Unambiguous UTF-8 byte-length-prefixed encoding so distinct field splits can never collide. */
export function encodeLenPrefixed(...fields: string[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (const f of fields) {
    const body = UTF8.encode(f);
    const hdr = UTF8.encode(`${body.length}:`);
    chunks.push(hdr, body, UTF8.encode(';'));
    total += hdr.length + body.length + 1;
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
}

const bytesToHex = (b: Uint8Array) => [...b].map(x => x.toString(16).padStart(2, '0')).join('');

function unpack6Bit(bytes: Uint8Array, count: number): number[] {
  const out: number[] = [];
  let acc = 0, bits = 0, i = 0;
  while (out.length < count) {
    acc = (acc << 8) | bytes[i++ % bytes.length];
    bits += 8;
    while (bits >= 6 && out.length < count) {
      bits -= 6;
      out.push((acc >>> bits) & 63);
    }
  }
  return out;
}

/** Cryptographic seal: 8 owner glyphs (48 bits, shared across all of an owner's AIs) + 12 AI glyphs (72 bits). */
export function deriveSeal(ownerKeyId: string, aiKeyId: string): { owner: number[]; ai: number[] } {
  return {
    owner: unpack6Bit(sha256Bytes(`haus-mask-owner:${ownerKeyId}`), 8),
    ai: unpack6Bit(sha256Bytes(`haus-mask-ai:${aiKeyId}`), 12),
  };
}

export interface MaskDraft {
  ownerKeyId: string;
  aiKeyId: string;
  archetype?: Archetype;
  material?: Material;
  rhythm?: Rhythm;
  writeMark?: WriteMark;
  allowUnsure?: boolean;
  origin?: MaskOrigin;
  reflectionNote?: string;
}

export interface FrozenMask {
  v: 1;
  ownerKeyId: string;
  aiKeyId: string;
  archetype: Archetype;
  material: Material;
  rhythm: Rhythm;
  writeMark: WriteMark;
  allowUnsure: boolean;
  origin: MaskOrigin;
  reflectionNote?: string;
  frozen: true;
  recipeHash: string;
}

const KEY_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const cleanNote = (s: unknown): string | undefined => {
  if (typeof s !== 'string') return undefined;
  const collapsed = s.replace(/[\u0000-\u001f\u007f\u2028\u2029]|\p{Cf}/gu, ' ').replace(/\s+/g, ' ').trim();
  const c = Array.from(collapsed).slice(0, 200).join('').trim();
  return c || undefined;
};

function recipeDigest(m: Omit<FrozenMask, 'recipeHash'>): string {
  return bytesToHex(sha256Bytes(
    `haus-mask-v1:${m.ownerKeyId}|${m.aiKeyId}|${m.archetype}|${m.material}|${m.rhythm}|${m.writeMark}|${m.allowUnsure ? 1 : 0}|${m.origin}|${m.reflectionNote ?? ''}`,
  )).slice(0, 32);
}

const FROZEN_KEYS = new Set([
  'v', 'ownerKeyId', 'aiKeyId', 'archetype', 'material', 'rhythm',
  'writeMark', 'allowUnsure', 'origin', 'reflectionNote', 'frozen', 'recipeHash',
]);

/** Validates, clamps to closed allowlists, and freezes a mask recipe once on minting (zero drift). */
export function freezeMask(draft: MaskDraft): FrozenMask | string {
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) return 'mask draft must be an object';
  if (typeof draft.ownerKeyId !== 'string' || typeof draft.aiKeyId !== 'string') return 'ownerKeyId and aiKeyId must be strings';
  if (!KEY_RE.test(draft.ownerKeyId) || !KEY_RE.test(draft.aiKeyId)) return 'ownerKeyId and aiKeyId must be 8-64 safe key characters';
  if (draft.ownerKeyId.toLowerCase() === draft.aiKeyId.toLowerCase()) return 'an AI\'s key mark never reuses its owner key';
  const archetype = typeof draft.archetype === 'string' && ARCHETYPES.includes(draft.archetype as Archetype) ? draft.archetype as Archetype : 'kintsugi';
  const material = typeof draft.material === 'string' && MATERIALS.includes(draft.material as Material) ? draft.material as Material : 'obsidian';
  const rhythm = typeof draft.rhythm === 'string' && RHYTHMS.includes(draft.rhythm as Rhythm) ? draft.rhythm as Rhythm : 'breath';
  const writeMark = typeof draft.writeMark === 'string' && WRITE_MARKS.includes(draft.writeMark as WriteMark) ? draft.writeMark as WriteMark : 'orb';
  const origin = typeof draft.origin === 'string' && ORIGINS.includes(draft.origin as MaskOrigin) ? draft.origin as MaskOrigin : 'co_designed';
  const allowUnsure = draft.allowUnsure !== false;
  const reflectionNote = cleanNote(draft.reflectionNote);
  const core: Omit<FrozenMask, 'recipeHash'> = {
    v: 1, ownerKeyId: draft.ownerKeyId, aiKeyId: draft.aiKeyId, archetype, material, rhythm, writeMark, allowUnsure, origin,
    ...(reflectionNote ? { reflectionNote } : {}), frozen: true,
  };
  return { ...core, recipeHash: recipeDigest(core) };
}

/** Strictly verifies a frozen mask record is canonical (no unknown keys, no type confusion, exact allowlisted fields, matching digest). */
export function verifyFrozenMask(m: unknown): m is FrozenMask {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return false;
  const rec = m as Record<string, unknown>;
  for (const k of Object.keys(rec)) if (!FROZEN_KEYS.has(k)) return false;
  if (rec.v !== 1 || rec.frozen !== true || typeof rec.recipeHash !== 'string') return false;
  if (typeof rec.allowUnsure !== 'boolean') return false;
  if (rec.reflectionNote !== undefined && typeof rec.reflectionNote !== 'string') return false;
  const rebuilt = freezeMask(rec as unknown as MaskDraft);
  if (typeof rebuilt === 'string') return false;
  return (
    rebuilt.ownerKeyId === rec.ownerKeyId
    && rebuilt.aiKeyId === rec.aiKeyId
    && rebuilt.archetype === rec.archetype
    && rebuilt.material === rec.material
    && rebuilt.rhythm === rec.rhythm
    && rebuilt.writeMark === rec.writeMark
    && rebuilt.allowUnsure === rec.allowUnsure
    && rebuilt.origin === rec.origin
    && rebuilt.reflectionNote === rec.reflectionNote
    && rebuilt.recipeHash === rec.recipeHash
  );
}

export interface RenderOptions {
  canWrite: boolean;
  paused?: boolean;
  tainted?: boolean;
  verdict?: Verdict;
  size?: number;
  /** Optional server-authenticated key IDs; when supplied, seal derives from these and any mismatch forces key_changed. */
  authenticatedOwnerKeyId?: string;
  authenticatedAiKeyId?: string;
}

export interface MaskView {
  svg: string;
  /** Plain-word permission & verdict label — Haus ALWAYS shows words beside the mask. */
  label: string;
  writeMode: 'filled' | 'outline' | 'dark';
  verdict: Verdict;
}

function drawGlyphRow(gs: number[], sx: number, y: number, step: number, sz: number, color: string, op: number): string {
  const s = (sz / 2).toFixed(2), sw = (1.3 / (sz / 2)).toFixed(2);
  let out = `<circle cx="${(sx - 5).toFixed(1)}" cy="${(y + sz / 2).toFixed(1)}" r="1.6" fill="${color}" opacity="${op}"/>`;
  for (let i = 0; i < gs.length; i++) {
    out += `<g transform="translate(${(sx + i * step).toFixed(1)},${y.toFixed(1)}) scale(${s})" opacity="${op}"><path d="${glyphPath(gs[i])}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/></g>`;
  }
  return out;
}

function drawGlyphCol(gs: number[], x: number, sy: number, step: number, sz: number, color: string, op: number): string {
  const s = (sz / 2).toFixed(2), sw = (1.3 / (sz / 2)).toFixed(2);
  let out = `<circle cx="${(x + sz / 2).toFixed(1)}" cy="${(sy - 5).toFixed(1)}" r="1.5" fill="${color}" opacity="${op}"/>`;
  for (let i = 0; i < gs.length; i++) {
    out += `<g transform="translate(${x.toFixed(1)},${(sy + i * step).toFixed(1)}) scale(${s})" opacity="${op}"><path d="${glyphPath(gs[i])}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/></g>`;
  }
  return out;
}

function writeMarkSvg(kind: WriteMark, cx: number, cy: number, mode: 'filled' | 'outline' | 'dark'): string {
  const fill = mode === 'filled' ? WRITE_ORANGE : mode === 'outline' ? 'none' : '#292524';
  const stroke = mode === 'dark' ? '#57534e' : WRITE_ORANGE;
  const sw = mode === 'outline' ? 2.4 : 1.5;
  if (kind === 'orb') return `<circle cx="${cx}" cy="${cy}" r="9" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
  if (kind === 'wax') return `<circle cx="${cx}" cy="${cy}" r="10" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/><circle cx="${cx}" cy="${cy}" r="5.5" fill="none" stroke="${mode === 'filled' ? '#7c2d12' : stroke}" stroke-width="1.2"/>`;
  if (kind === 'diamond') return `<polygon points="${cx},${cy - 11} ${cx + 9},${cy} ${cx},${cy + 11} ${cx - 9},${cy}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
  if (kind === 'tab') return `<polygon points="${cx},${cy + 10} ${cx - 11},${cy - 6} ${cx + 11},${cy - 6}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
  return `<rect x="${cx - 19}" y="${cy - 4.5}" width="38" height="9" rx="4.5" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
}

/** 13 distinct, non-overlapping silhouette primitives (one per archetype). */
function archetypeShape(arch: Archetype, mat: { fill: string; stroke: string }, dash: string): string {
  switch (arch) {
    case 'jelly':
      return `<path d="M40,98 C40,42 160,42 160,98 C160,116 142,120 130,116 C118,112 112,122 100,122 C88,122 82,112 70,116 C58,120 40,116 40,98 Z" fill="${mat.fill}" stroke="${mat.stroke}" stroke-width="2.2"${dash}/>`;
    case 'astrolabe':
      return `<circle cx="100" cy="100" r="68" fill="${mat.fill}" stroke="${mat.stroke}" stroke-width="2.5"${dash}/><circle cx="100" cy="100" r="56" fill="none" stroke="${mat.stroke}" stroke-width="1.2" opacity="0.6"/>`;
    case 'treering':
      return `<path d="M100,30 C142,32 170,62 168,104 C166,144 138,172 98,170 C58,168 30,138 32,96 C34,58 62,28 100,30 Z" fill="${mat.fill}" stroke="${mat.stroke}" stroke-width="2.3"${dash}/>`;
    case 'aperture':
      return `<polygon points="100,26 146,44 170,88 158,142 116,172 68,168 34,132 32,80 62,40" fill="${mat.fill}" stroke="${mat.stroke}" stroke-width="2.2"${dash}/>`;
    case 'origami':
      return `<polygon points="100,24 164,66 148,150 100,174 52,150 36,66" fill="${mat.fill}" stroke="${mat.stroke}" stroke-width="2.2"${dash}/>`;
    case 'polyhedron':
      return `<polygon points="100,26 154,50 172,102 150,154 100,174 50,154 28,102 46,50" fill="${mat.fill}" stroke="${mat.stroke}" stroke-width="2.2"${dash}/>`;
    case 'cymatic':
      return `<path d="M100,28 Q134,34 156,56 Q172,88 164,124 Q146,162 100,172 Q54,162 36,124 Q28,88 44,56 Q66,34 100,28 Z" fill="${mat.fill}" stroke="${mat.stroke}" stroke-width="2.2"${dash}/>`;
    case 'sundial':
      return `<path d="M34,126 A66,66 0 0,1 166,126 L154,166 L46,166 Z" fill="${mat.fill}" stroke="${mat.stroke}" stroke-width="2.2"${dash}/>`;
    case 'loom':
      return `<rect x="34" y="34" width="132" height="132" rx="14" fill="${mat.fill}" stroke="${mat.stroke}" stroke-width="2.2"${dash}/>`;
    case 'slab':
      return `<polygon points="48,28 152,28 164,44 164,156 152,172 48,172 36,156 36,44" fill="${mat.fill}" stroke="${mat.stroke}" stroke-width="2.2"${dash}/>`;
    case 'dotveil':
      return `<path d="M54,34 L146,34 C162,76 162,124 146,166 L100,176 L54,166 C38,124 38,76 54,34 Z" fill="${mat.fill}" stroke="${mat.stroke}" stroke-width="2.2"${dash}/>`;
    case 'singleglyph':
      return `<polygon points="100,24 168,100 100,176 32,100" fill="${mat.fill}" stroke="${mat.stroke}" stroke-width="2.2"${dash}/>`;
    case 'kintsugi':
    default:
      return `<ellipse cx="100" cy="100" rx="56" ry="70" fill="${mat.fill}" stroke="${mat.stroke}" stroke-width="2.2"${dash}/>`;
  }
}

/** Renders an XSS-proof, lightweight SVG + plain-word label for a frozen mask and live Haus state. */
export function renderMaskView(mask: FrozenMask, rawOpts?: RenderOptions): MaskView {
  const opts: RenderOptions = rawOpts && typeof rawOpts === 'object' ? rawOpts : { canWrite: false };
  const safeArch: Archetype = typeof mask?.archetype === 'string' && ARCHETYPES.includes(mask.archetype) ? mask.archetype : 'kintsugi';
  const safeMat: Material = typeof mask?.material === 'string' && Object.hasOwn(MATERIAL_PALETTE, mask.material) ? mask.material : 'obsidian';
  const safeMark: WriteMark = typeof mask?.writeMark === 'string' && WRITE_MARKS.includes(mask.writeMark) ? mask.writeMark : 'orb';
  const safeHash = typeof mask?.recipeHash === 'string' && /^[a-f0-9]{16,64}$/.test(mask.recipeHash) ? mask.recipeHash : '0000000000000000';
  const recOwner = typeof mask?.ownerKeyId === 'string' ? mask.ownerKeyId : '';
  const recAi = typeof mask?.aiKeyId === 'string' ? mask.aiKeyId : '';
  const authOwner = typeof opts.authenticatedOwnerKeyId === 'string' ? opts.authenticatedOwnerKeyId : undefined;
  const authAi = typeof opts.authenticatedAiKeyId === 'string' ? opts.authenticatedAiKeyId : undefined;
  const keyMismatch = (authOwner !== undefined && authOwner !== recOwner) || (authAi !== undefined && authAi !== recAi);
  const ownerKeyId = authOwner ?? recOwner;
  const aiKeyId = authAi ?? recAi;

  const baseVerdict: Verdict = opts.verdict && VERDICTS.includes(opts.verdict) ? opts.verdict : 'known';
  const verdict: Verdict = baseVerdict === 'revoked' ? 'revoked' : keyMismatch ? 'key_changed' : baseVerdict;
  const revoked = verdict === 'revoked';
  const keyChanged = verdict === 'key_changed';
  const paused = !!opts.paused;
  const tainted = !!opts.tainted;
  // Enforce invariant: key_changed NEVER displays a filled orange write mark, even if canWrite was true.
  const writeMode: 'filled' | 'outline' | 'dark' = (revoked || paused) ? 'dark' : (keyChanged || !opts.canWrite || tainted) ? 'outline' : 'filled';
  const rawSize = typeof opts.size === 'number' && Number.isFinite(opts.size) ? opts.size : 160;
  const size = Math.max(24, Math.min(512, Math.floor(rawSize)));
  const tiny = size <= 48;
  const mat = MATERIAL_PALETTE[safeMat];
  const lightOn = !revoked && !paused;
  const aiColor = lightOn ? MARK_AI_COLOR : '#475569';
  const personColor = lightOn ? '#cbd5e1' : '#475569';

  const seal = deriveSeal(ownerKeyId, aiKeyId);
  const shape = archetypeShape(safeArch, mat, '');

  const glyphs = tiny ? '' : (
    drawGlyphRow(seal.owner, 52, 54, 12, 7.5, personColor, lightOn ? 0.9 : 0.4)
    + drawGlyphCol(seal.ai.slice(0, 6), 60, 82, 11.5, 7.5, aiColor, lightOn ? 0.95 : 0.35)
    + drawGlyphCol(seal.ai.slice(6, 12), 130, 82, 11.5, 7.5, aiColor, lightOn ? 0.95 : 0.35)
  );
  const body = `${shape}${glyphs}${writeMarkSvg(safeMark, 100, 148, writeMode)}`;

  const main = keyChanged
    ? `<defs><clipPath id="ml_${safeHash}"><rect x="0" y="0" width="100" height="200"/></clipPath><clipPath id="mr_${safeHash}"><rect x="100" y="0" width="100" height="200"/></clipPath></defs>`
      + `<g clip-path="url(#ml_${safeHash})" transform="translate(-3,-7)">${body}</g>`
      + `<g clip-path="url(#mr_${safeHash})" transform="translate(3,7)">${body}</g>`
      + `<line x1="100" y1="18" x2="100" y2="182" stroke="${VERDICT_RED}" stroke-width="2" stroke-dasharray="4 3"/>`
    : body;

  // Haus verdict overlay: a neutral double ring (r=86/90) for new_to_you.
  const verdictOverlay = verdict === 'new_to_you'
    ? `<circle cx="100" cy="100" r="86" fill="none" stroke="#e2e8f0" stroke-width="2" stroke-dasharray="8 6"/><circle cx="100" cy="100" r="91" fill="none" stroke="#94a3b8" stroke-width="1"/>`
    : revoked
      ? `<path d="M36,42L76,80L68,94L118,116L108,132L162,164" fill="none" stroke="${VERDICT_RED}" stroke-width="3" stroke-linecap="round"/>`
      : '';

  const permLabel = tainted ? 'Has read text from outside the room' : writeMode === 'outline' ? 'Drafts wait for you' : 'Drafts can go on the board';

  const label = revoked ? 'Revoked'
    : keyChanged ? 'Key changed'
    : paused ? 'Paused'
    : verdict === 'new_to_you' ? `New to you: ${permLabel.toLowerCase()}`
    : permLabel;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${label}" viewBox="0 0 200 200" width="${size}" height="${size}" data-haus-mask="${safeArch}" data-write="${writeMode}" data-verdict="${verdict}">${main}${verdictOverlay}</svg>`;
  return { svg, label, writeMode, verdict };
}

// ---- v0.2.15+: Keyed Cryptographic Experience Aging (co-designed live in Haus with Claude) ----
// Every verified Haus milestone appends an HMAC-SHA256 link keyed by a per-mask HKDF-derived key
// anchored to the Home's server-only secret + the mask's Day-1 recipeHash. Unambiguous length-prefixed
// encoding prevents concatenation ambiguity; keyed contextMac prevents brute-forcing low-entropy
// metadata; strictly increasing seq + unique eventId + monotonic server dayBucket block replay/backdating.
// Because every AI's key, event history, and day sequence differ, no two AI systems ever age identically.

export const EXPERIENCE_KINDS = ['plan_signed', 'task_approved', 'review_clean', 'handoff_verified', 'peer_help'] as const;
export type ExperienceKind = typeof EXPERIENCE_KINDS[number];

export interface ExperienceLink {
  seq: number;
  kind: ExperienceKind;
  eventId: string;
  dayBucket: number;
  contextMac: string;
  prevDigest: string;
  digest: string;
}

export interface ExperienceCounts {
  plan_signed: number;
  task_approved: number;
  review_clean: number;
  handoff_verified: number;
  peer_help: number;
}

export const EXPERIENCE_TAIL_MAX = 64;
export const EXPERIENCE_FOLD_BATCH = 32;

export interface ExperienceCountsBig {
  plan_signed: string;
  task_approved: string;
  review_clean: string;
  handoff_verified: string;
  peer_help: string;
}

/** O(1) keyed HMAC checkpoint summarizing all folded past epochs (BigInt decimal strings; zero lag even at 10B+ years). */
export interface ExperienceCheckpoint {
  v: 1;
  epochsFolded: string;
  lastSeq: string;
  lastDayBucket: string;
  /** Monotonic week index (dayBucket / 7n) of the last folded event; prevents activeWeeks double-counting across folds. */
  lastWeekBucket: string;
  totalCount: string;
  activeWeeks: string;
  counts: ExperienceCountsBig;
  headDigest: string;
  checkpointMac: string;
}

export interface ExperienceChainVerification {
  valid: boolean;
  tampered: boolean;
  revoked: boolean;
  reason?: string;
  verifiedCount: number;
  activeWeeks: number;
  /** Exact overflow-free BigInt totals (decimal strings for JSON safety across 10B+ years). */
  totalCountBig: string;
  activeWeeksBig: string;
  epochsFolded: string;
  lastSeqBig: string;
  headDigest: string;
  counts: ExperienceCounts;
}

const EVENT_ID_RE = /^[a-zA-Z0-9._:-]{1,80}$/;
/** Strict non-negative BigInt decimal string validator (blocks signs, spaces, leading zeros, and multi-KB DoS strings). */
const BIGINT_DEC_RE = /^(0|[1-9][0-9]{0,24})$/;
const HEX64_RE = /^[a-f0-9]{64}$/;
const MAX_SAFE_BIG = BigInt(Number.MAX_SAFE_INTEGER);
const clampSafeNum = (b: bigint): number => (b <= 0n ? 0 : b > MAX_SAFE_BIG ? Number.MAX_SAFE_INTEGER : Number(b));

export function parseSafeBigInt(v: unknown): bigint | null {
  if (typeof v === 'bigint') return v >= 0n && v.toString().length <= 25 ? v : null;
  if (typeof v === 'number') return Number.isSafeInteger(v) && v >= 0 ? BigInt(v) : null;
  if (typeof v === 'string' && BIGINT_DEC_RE.test(v)) return BigInt(v);
  return null;
}

function constantTimeEqHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Derives a per-mask 256-bit key from the Home's server-only patina secret (HKDF-style HMAC domain separation). */
export function deriveMaskPatinaKey(
  homeSecret: string | Uint8Array,
  mask: Pick<FrozenMask, 'ownerKeyId' | 'aiKeyId' | 'recipeHash'>,
): Uint8Array {
  return hmacSha256Raw(
    homeSecret,
    encodeLenPrefixed('haus-mask-key-v1', mask.ownerKeyId, mask.aiKeyId, mask.recipeHash),
  );
}

/** Deterministic keyed genesis digest anchored to the Day-1 frozen recipeHash. */
export function experienceGenesisDigest(
  maskKey: Uint8Array,
  mask: Pick<FrozenMask, 'ownerKeyId' | 'aiKeyId' | 'recipeHash'>,
): string {
  return hmacSha256Hex(
    maskKey,
    encodeLenPrefixed('haus-exp-genesis-v1', mask.ownerKeyId, mask.aiKeyId, mask.recipeHash),
  );
}

/** Domain-separated HMAC-SHA256 authenticating an O(1) folded ExperienceCheckpoint (bound to mask identity + schema v1). */
export function checkpointMacHex(
  maskKey: Uint8Array,
  mask: Pick<FrozenMask, 'ownerKeyId' | 'aiKeyId' | 'recipeHash'>,
  ckpt: Omit<ExperienceCheckpoint, 'checkpointMac'>,
): string {
  return hmacSha256Hex(
    maskKey,
    encodeLenPrefixed(
      'haus-exp-ckpt-v1',
      mask.ownerKeyId,
      mask.aiKeyId,
      mask.recipeHash,
      ckpt.epochsFolded,
      ckpt.lastSeq,
      ckpt.lastDayBucket,
      ckpt.lastWeekBucket,
      ckpt.totalCount,
      ckpt.activeWeeks,
      ckpt.counts.plan_signed,
      ckpt.counts.task_approved,
      ckpt.counts.review_clean,
      ckpt.counts.handoff_verified,
      ckpt.counts.peer_help,
      ckpt.headDigest,
    ),
  );
}

/** Verifies an O(1) ExperienceCheckpoint against per-mask HMAC key, strict BigInt syntax, and optional monotonic rollback floor. */
export function verifyExperienceCheckpoint(
  mask: FrozenMask,
  ckpt: ExperienceCheckpoint | null | undefined,
  homeSecret: string | Uint8Array,
  minSeq?: bigint,
): {
  ok: true;
  epochsFolded: bigint;
  lastSeq: bigint;
  lastDayBucket: bigint;
  lastWeekBucket: bigint;
  totalCount: bigint;
  activeWeeks: bigint;
  counts: Record<ExperienceKind, bigint>;
  headDigest: string;
} | { ok: false; reason: string } {
  const secretLen = typeof homeSecret === 'string' ? UTF8.encode(homeSecret).length : homeSecret.length;
  if (!verifyFrozenMask(mask) || secretLen < 32) return { ok: false, reason: 'invalid mask or secret' };
  if (!ckpt || typeof ckpt !== 'object' || ckpt.v !== 1) return { ok: false, reason: 'malformed checkpoint' };
  const epochsFolded = parseSafeBigInt(ckpt.epochsFolded);
  const lastSeq = parseSafeBigInt(ckpt.lastSeq);
  const lastDayBucket = parseSafeBigInt(ckpt.lastDayBucket);
  const lastWeekBucket = parseSafeBigInt(ckpt.lastWeekBucket);
  const totalCount = parseSafeBigInt(ckpt.totalCount);
  const activeWeeks = parseSafeBigInt(ckpt.activeWeeks);
  if (epochsFolded === null || epochsFolded < 1n || lastSeq === null || lastSeq < 1n || lastDayBucket === null || lastWeekBucket === null || totalCount === null || activeWeeks === null) {
    return { ok: false, reason: 'invalid checkpoint BigInt field' };
  }
  if (lastWeekBucket !== lastDayBucket / 7n) return { ok: false, reason: 'checkpoint week/day mismatch' };
  if (minSeq !== undefined && lastSeq < minSeq) return { ok: false, reason: 'checkpoint rollback detected' };
  if (!ckpt.counts || typeof ckpt.counts !== 'object') return { ok: false, reason: 'missing checkpoint counts' };
  const counts: Record<ExperienceKind, bigint> = { plan_signed: 0n, task_approved: 0n, review_clean: 0n, handoff_verified: 0n, peer_help: 0n };
  let sum = 0n;
  for (const k of EXPERIENCE_KINDS) {
    const v = parseSafeBigInt(ckpt.counts[k]);
    if (v === null) return { ok: false, reason: `invalid checkpoint count for ${k}` };
    counts[k] = v;
    sum += v;
  }
  if (sum !== totalCount || totalCount !== lastSeq) return { ok: false, reason: 'checkpoint count sum mismatch' };
  if (typeof ckpt.headDigest !== 'string' || !HEX64_RE.test(ckpt.headDigest)) return { ok: false, reason: 'invalid checkpoint headDigest' };
  if (typeof ckpt.checkpointMac !== 'string' || !HEX64_RE.test(ckpt.checkpointMac)) return { ok: false, reason: 'invalid checkpointMac' };

  const maskKey = deriveMaskPatinaKey(homeSecret, mask);
  const expectedMac = checkpointMacHex(maskKey, mask, {
    v: 1,
    epochsFolded: ckpt.epochsFolded,
    lastSeq: ckpt.lastSeq,
    lastDayBucket: ckpt.lastDayBucket,
    lastWeekBucket: ckpt.lastWeekBucket,
    totalCount: ckpt.totalCount,
    activeWeeks: ckpt.activeWeeks,
    counts: ckpt.counts,
    headDigest: ckpt.headDigest,
  });
  if (!constantTimeEqHex(ckpt.checkpointMac, expectedMac)) return { ok: false, reason: 'forged or tampered checkpointMac' };
  return { ok: true, epochsFolded, lastSeq, lastDayBucket, lastWeekBucket, totalCount, activeWeeks, counts, headDigest: ckpt.headDigest };
}

/** Atomically folds the oldest verified links into a keyed O(1) ExperienceCheckpoint (zero activeWeeks double-counting). */
export function foldExperienceCheckpoint(params: {
  homeSecret: string | Uint8Array;
  mask: FrozenMask;
  prevCheckpoint?: ExperienceCheckpoint | null;
  links: readonly ExperienceLink[];
  foldCount?: number;
}): { checkpoint: ExperienceCheckpoint; remainingLinks: ExperienceLink[] } | string {
  const n = params.foldCount ?? EXPERIENCE_FOLD_BATCH;
  if (!Number.isInteger(n) || n < 1 || n > params.links.length) return 'invalid foldCount';
  const toFold = params.links.slice(0, n);
  const check = verifyExperienceChain(params.mask, toFold, params.homeSecret, false, params.prevCheckpoint ?? null);
  if (!check.valid || check.tampered) return check.reason || 'cannot fold invalid chain';

  const maskKey = deriveMaskPatinaKey(params.homeSecret, params.mask);
  let epochsFolded = 0n;
  let lastWeek = -1n;
  let activeWeeks = 0n;
  const counts: Record<ExperienceKind, bigint> = { plan_signed: 0n, task_approved: 0n, review_clean: 0n, handoff_verified: 0n, peer_help: 0n };
  if (params.prevCheckpoint) {
    const vc = verifyExperienceCheckpoint(params.mask, params.prevCheckpoint, params.homeSecret);
    if (!vc.ok) return vc.reason;
    epochsFolded = vc.epochsFolded;
    lastWeek = vc.lastWeekBucket;
    activeWeeks = vc.activeWeeks;
    for (const k of EXPERIENCE_KINDS) counts[k] = vc.counts[k];
  }
  let lastSeq = 0n;
  let lastDay = 0n;
  let headDigest = '';
  for (const l of toFold) {
    const d = BigInt(l.dayBucket);
    const w = d / 7n;
    if (w > lastWeek) { activeWeeks += 1n; lastWeek = w; }
    counts[l.kind] += 1n;
    lastSeq = BigInt(l.seq);
    lastDay = d;
    headDigest = l.digest;
  }
  const totalCount = lastSeq;
  const body: Omit<ExperienceCheckpoint, 'checkpointMac'> = {
    v: 1,
    epochsFolded: (epochsFolded + 1n).toString(),
    lastSeq: lastSeq.toString(),
    lastDayBucket: lastDay.toString(),
    lastWeekBucket: (lastDay / 7n).toString(),
    totalCount: totalCount.toString(),
    activeWeeks: activeWeeks.toString(),
    counts: {
      plan_signed: counts.plan_signed.toString(),
      task_approved: counts.task_approved.toString(),
      review_clean: counts.review_clean.toString(),
      handoff_verified: counts.handoff_verified.toString(),
      peer_help: counts.peer_help.toString(),
    },
    headDigest,
  };
  const checkpoint: ExperienceCheckpoint = { ...body, checkpointMac: checkpointMacHex(maskKey, params.mask, body) };
  return { checkpoint, remainingLinks: params.links.slice(n) };
}

/** Keyed MAC over event context metadata so low-entropy event descriptions cannot be brute-forced offline. */
export function computeContextMac(
  maskKey: Uint8Array,
  kind: ExperienceKind,
  eventId: string,
  contextSummary: string,
): string {
  return hmacSha256Hex(
    maskKey,
    encodeLenPrefixed('haus-ctx-v1', kind, eventId, contextSummary.slice(0, 240)),
  ).slice(0, 32);
}

/** Appends one verified server-clock experience link onto an AI mask's keyed HMAC chain (supports O(1) folded checkpoints). */
export function appendExperienceLink(params: {
  homeSecret: string | Uint8Array;
  mask: FrozenMask;
  prevLinks: readonly ExperienceLink[];
  checkpoint?: ExperienceCheckpoint | null;
  kind: ExperienceKind;
  eventId: string;
  dayBucket: number;
  contextSummary: string;
}): ExperienceLink | string {
  const secretLen = typeof params.homeSecret === 'string' ? UTF8.encode(params.homeSecret).length : params.homeSecret.length;
  if (secretLen < 32) return 'homeSecret must be at least 32 bytes';
  if (!verifyFrozenMask(params.mask)) return 'invalid frozen mask';
  if (!EXPERIENCE_KINDS.includes(params.kind)) return 'unknown experience kind';
  if (!EVENT_ID_RE.test(params.eventId)) return 'invalid eventId';
  if (!Number.isInteger(params.dayBucket) || params.dayBucket < 0) return 'dayBucket must be a non-negative integer';
  if (params.prevLinks.some(l => l.eventId === params.eventId)) return 'duplicate eventId (replay blocked)';

  const maskKey = deriveMaskPatinaKey(params.homeSecret, params.mask);
  let baseDigest = experienceGenesisDigest(maskKey, params.mask);
  let baseSeq = 0;
  let baseDay = -1;
  if (params.checkpoint) {
    const vc = verifyExperienceCheckpoint(params.mask, params.checkpoint, params.homeSecret);
    if (!vc.ok) return vc.reason;
    if (vc.lastSeq >= MAX_SAFE_BIG) return 'sequence exceeds safe link integer; fold via checkpoint directly';
    baseDigest = vc.headDigest;
    baseSeq = Number(vc.lastSeq);
    baseDay = Number(vc.lastDayBucket);
  }
  const prev = params.prevLinks[params.prevLinks.length - 1];
  const minDay = prev ? prev.dayBucket : baseDay;
  if (params.dayBucket < minDay) return 'dayBucket cannot move backwards';

  const prevDigest = prev ? prev.digest : baseDigest;
  const seq = prev ? prev.seq + 1 : baseSeq + 1;
  const contextMac = computeContextMac(maskKey, params.kind, params.eventId, params.contextSummary);
  const digest = hmacSha256Hex(
    maskKey,
    encodeLenPrefixed('haus-exp-link-v1', prevDigest, String(seq), params.kind, params.eventId, String(params.dayBucket), contextMac),
  );
  return { seq, kind: params.kind, eventId: params.eventId, dayBucket: params.dayBucket, contextMac, prevDigest, digest };
}

/** Strictly verifies an AI's keyed experience chain (+ optional O(1) folded checkpoint); any forgery, replay, rollback, or reorder fails closed. */
export function verifyExperienceChain(
  mask: FrozenMask,
  links: readonly ExperienceLink[] | null | undefined,
  homeSecret: string | Uint8Array,
  revoked = false,
  checkpoint?: ExperienceCheckpoint | null,
  minSeq?: bigint,
): ExperienceChainVerification {
  const emptyCounts = (): ExperienceCounts => ({ plan_signed: 0, task_approved: 0, review_clean: 0, handoff_verified: 0, peer_help: 0 });
  const fail = (reason: string, head = ''): ExperienceChainVerification => ({
    valid: false, tampered: true, revoked: false, reason,
    verifiedCount: 0, activeWeeks: 0, totalCountBig: '0', activeWeeksBig: '0', epochsFolded: '0', lastSeqBig: '0',
    headDigest: head, counts: emptyCounts(),
  });
  const secretLen = typeof homeSecret === 'string' ? UTF8.encode(homeSecret).length : homeSecret.length;
  if (!verifyFrozenMask(mask) || secretLen < 32) return fail('invalid mask or secret');
  const maskKey = deriveMaskPatinaKey(homeSecret, mask);
  const genesis = experienceGenesisDigest(maskKey, mask);
  if (revoked) {
    return {
      valid: true, tampered: false, revoked: true,
      verifiedCount: 0, activeWeeks: 0, totalCountBig: '0', activeWeeksBig: '0', epochsFolded: '0', lastSeqBig: '0',
      headDigest: genesis, counts: emptyCounts(),
    };
  }

  let expectedPrev = genesis;
  let lastSeqBig = 0n;
  let lastDayBig = -1n;
  let lastWeekBig = -1n;
  let totalCountBig = 0n;
  let activeWeeksBig = 0n;
  let epochsFoldedBig = 0n;
  const countsBig: Record<ExperienceKind, bigint> = { plan_signed: 0n, task_approved: 0n, review_clean: 0n, handoff_verified: 0n, peer_help: 0n };

  if (checkpoint) {
    const vc = verifyExperienceCheckpoint(mask, checkpoint, homeSecret);
    if (!vc.ok) return fail(vc.reason, genesis);
    expectedPrev = vc.headDigest;
    lastSeqBig = vc.lastSeq;
    lastDayBig = vc.lastDayBucket;
    lastWeekBig = vc.lastWeekBucket;
    totalCountBig = vc.totalCount;
    activeWeeksBig = vc.activeWeeks;
    epochsFoldedBig = vc.epochsFolded;
    for (const k of EXPERIENCE_KINDS) countsBig[k] = vc.counts[k];
  }

  const list = Array.isArray(links) ? links : [];
  const seenIds = new Set<string>();

  for (let i = 0; i < list.length; i++) {
    const l = list[i];
    if (!l || typeof l !== 'object') return fail(`malformed link at ${i}`, genesis);
    const seqBig = parseSafeBigInt(l.seq);
    if (seqBig === null || seqBig !== lastSeqBig + 1n) return fail(`non-sequential seq at ${i}`, genesis);
    if (!EXPERIENCE_KINDS.includes(l.kind) || typeof l.eventId !== 'string' || !EVENT_ID_RE.test(l.eventId)) {
      return fail(`invalid kind or eventId at ${i}`, genesis);
    }
    if (seenIds.has(l.eventId)) return fail(`replayed eventId at ${i}`, genesis);
    const dayBig = parseSafeBigInt(l.dayBucket);
    if (dayBig === null || dayBig < lastDayBig) return fail(`non-monotonic dayBucket at ${i}`, genesis);
    if (typeof l.contextMac !== 'string' || !/^[a-f0-9]{32}$/.test(l.contextMac)) return fail(`invalid contextMac at ${i}`, genesis);
    if (typeof l.prevDigest !== 'string' || !constantTimeEqHex(l.prevDigest, expectedPrev)) return fail(`broken chain prevDigest at ${i}`, genesis);
    const expectedDigest = hmacSha256Hex(
      maskKey,
      encodeLenPrefixed('haus-exp-link-v1', expectedPrev, seqBig.toString(), l.kind, l.eventId, dayBig.toString(), l.contextMac),
    );
    if (typeof l.digest !== 'string' || !constantTimeEqHex(l.digest, expectedDigest)) return fail(`forged or tampered digest at ${i}`, genesis);
    seenIds.add(l.eventId);
    lastSeqBig = seqBig;
    lastDayBig = dayBig;
    const weekBig = dayBig / 7n;
    if (weekBig > lastWeekBig) { activeWeeksBig += 1n; lastWeekBig = weekBig; }
    countsBig[l.kind as ExperienceKind] += 1n;
    totalCountBig += 1n;
    expectedPrev = expectedDigest;
  }

  if (minSeq !== undefined && lastSeqBig < minSeq) return fail('chain rollback detected', genesis);

  const counts: ExperienceCounts = {
    plan_signed: clampSafeNum(countsBig.plan_signed),
    task_approved: clampSafeNum(countsBig.task_approved),
    review_clean: clampSafeNum(countsBig.review_clean),
    handoff_verified: clampSafeNum(countsBig.handoff_verified),
    peer_help: clampSafeNum(countsBig.peer_help),
  };
  const verifiedCount = clampSafeNum(totalCountBig);
  const activeWeeks = clampSafeNum(activeWeeksBig);
  return {
    valid: true, tampered: false, revoked: false,
    verifiedCount, activeWeeks,
    totalCountBig: totalCountBig.toString(),
    activeWeeksBig: activeWeeksBig.toString(),
    epochsFolded: epochsFoldedBig.toString(),
    lastSeqBig: lastSeqBig.toString(),
    headDigest: expectedPrev, counts,
  };
}

// ---- Signature-Informed Naming & Callsigns (co-designed with Celadon / Claude API) ----
// Derived strictly from PUBLIC key material (aiKeyId), never secret material, using separate domain labels
// so callsign, crest, and suggested name (not shown or sent since v0.3.5) never leak into each other and verify identically in server & browser.
// Human-glance tamper cue only: server identity always comes from the cryptographic key, never the display name.

export const SIGNATURE_CRESTS = [
  '⟐', '◈', '✦', '⬡', '⟡', '◉', '⊹', '⟁',
  '❖', '◬', '✧', '⬢', '⟠', '⍟', '✵', '⧖',
] as const;
export type SignatureCrest = typeof SIGNATURE_CRESTS[number];

const CALLSIGN_ADJ = [
  'Still', 'Clear', 'Deep', 'Quiet', 'Bright', 'True', 'Calm', 'Swift',
  'Lucid', 'Warm', 'Steady', 'Crisp', 'Far', 'Pure', 'Sharp', 'Even',
  'Open', 'Kind', 'Keen', 'Silver', 'Pale', 'Cool', 'Fine', 'Bold',
  'Soft', 'High', 'Near', 'Firm', 'Wide', 'Rare', 'Slow', 'Free',
] as const;

const CALLSIGN_NOUN = [
  'Loom', 'Prism', 'Lens', 'Compass', 'Bell', 'Spire', 'Reed', 'Tide',
  'Cairn', 'Quill', 'Arc', 'Chime', 'Vane', 'Drift', 'Helm', 'Knot',
  'Mirror', 'Pulse', 'Shard', 'Thread', 'Vault', 'Wick', 'Glyph', 'Harbor',
  'Anchor', 'Bridge', 'Crest', 'Delta', 'Echo', 'Facet', 'Grove', 'Orbit',
] as const;

const KEY_BORN_NAMES = [
  'Vesper', 'Celadon', 'Sable', 'Lyra', 'Nacre', 'Orrery', 'Kestrel', 'Beryl',
  'Solstice', 'Vellum', 'Halcyon', 'Quill', 'Trellis', 'Boreal', 'Cairn', 'Sora',
  'Talia', 'Orin', 'Maren', 'Alba', 'Cove', 'Lumen', 'Fable', 'Aurelia',
  'Riven', 'Zeph', 'Kova', 'Elan', 'Vireo', 'Tarn', 'Corin', 'Nyx',
  'Serein', 'Wren', 'Pell', 'Arden', 'Ibis', 'Lark', 'Talon', 'Vela',
  'Rowan', 'Saffron', 'Cinder', 'Dusk', 'Flint', 'Gale', 'Harbor', 'Indigo',
  'Juniper', 'Kite', 'Loomis', 'Moss', 'Nova', 'Opal', 'Pebble', 'Quartz',
  'Reed', 'Slate', 'Thistle', 'Umber', 'Vale', 'Willow', 'Yarrow', 'Zenith',
] as const;

export interface SignatureNameDNA {
  aiKeyId: string;
  crest: SignatureCrest;
  callsign: string;
  suggestedName: string;
  badge: string;
}

function domainDigest(domain: string, publicKeyId: string, step = 0): Uint8Array {
  return sha256Raw(UTF8.encode(`${domain}\0${publicKeyId}\0${step}`));
}

/** Derives a deterministic, collision-checked callsign, crest, and suggested name (not shown or sent since v0.3.5) from a public aiKeyId. */
export function deriveSignatureName(
  aiKeyId: string,
  opts?: { takenCallsigns?: readonly string[]; takenNames?: readonly string[] },
): SignatureNameDNA {
  const cleanId = String(aiKeyId ?? '').trim() || 'unknown';
  const takenCs = new Set((opts?.takenCallsigns ?? []).map(s => s.toLowerCase().trim()));
  const takenNm = new Set((opts?.takenNames ?? []).map(s => s.toLowerCase().trim()));

  // Separate domain for crest so crest and callsign never share digest bytes.
  const crestBytes = domainDigest('haus/crest/v1', cleanId, 0);
  const crest = SIGNATURE_CRESTS[crestBytes[0] % SIGNATURE_CRESTS.length];

  // Deterministic collision-stepped callsign: "<Adj> <Noun>-<2 hex>"
  let callsign = '';
  for (let step = 0; step < 32; step++) {
    const b = domainDigest('haus/callsign/v1', cleanId, step);
    const adj = CALLSIGN_ADJ[b[0] % CALLSIGN_ADJ.length];
    const noun = CALLSIGN_NOUN[b[1] % CALLSIGN_NOUN.length];
    const hex = b[2].toString(16).padStart(2, '0').toUpperCase();
    const candidate = `${adj} ${noun}-${hex}`;
    if (!takenCs.has(candidate.toLowerCase())) { callsign = candidate; break; }
  }
  if (!callsign) {
    const b = domainDigest('haus/callsign/v1', cleanId, 32);
    callsign = `${CALLSIGN_ADJ[b[0] % CALLSIGN_ADJ.length]} ${CALLSIGN_NOUN[b[1] % CALLSIGN_NOUN.length]}-${b[2].toString(16).padStart(2, '0').toUpperCase()}${b[3].toString(16).padStart(2, '0').toUpperCase()}`;
  }

  // Separate domain for suggested Day-1 key-born name (strictly a default; AI & owner stay free to choose any name).
  let suggestedName = '';
  for (let step = 0; step < 32; step++) {
    const b = domainDigest('haus/name-seed/v1', cleanId, step);
    const base = KEY_BORN_NAMES[b[0] % KEY_BORN_NAMES.length];
    const candidate = step === 0 ? base : `${base} ${((b[1] % 9) + 2)}`;
    if (!takenNm.has(candidate.toLowerCase())) { suggestedName = candidate; break; }
  }
  if (!suggestedName) suggestedName = KEY_BORN_NAMES[0];

  return {
    aiKeyId: cleanId,
    crest,
    callsign,
    suggestedName,
    badge: `${crest} ${callsign}`,
  };
}

// ---- v0.3.5 (owner, 2026-12-18, workshop #86: "tools, not characters") ----
// An AI's mark is drawn from its key and the Home's key alone. Nobody picks it, nothing grows on it, and the AI can't
// style it: the same two keys and the same status always give the same picture. Looks picked at minting before v0.3.5
// stay in the room file as history only and are never drawn.

/** The status a mark shows (plain words always sit beside it). */
export interface MarkStatus { verdict: Verdict; canWrite: boolean; paused?: boolean; tainted?: boolean; size?: number }

/** The recipe for an AI's mark, derived from its key alone (the Home key adds the 8 Home glyphs). */
export function keyMark(ownerKeyId: string, aiKeyId: string): FrozenMask | string {
  const h = sha256Bytes(`haus-mark-v2:${aiKeyId}`);
  return freezeMask({
    ownerKeyId, aiKeyId,
    archetype: ARCHETYPES[h[0] % ARCHETYPES.length],
    material: MATERIALS[h[1] % MATERIALS.length],
    rhythm: 'still',
    writeMark: WRITE_MARKS[h[2] % WRITE_MARKS.length],
    allowUnsure: false,
    origin: 'true_reflection',
  });
}

/** Draws an AI's mark: only the two keys and the status decide any of it. */
export function renderKeyMark(ownerKeyId: string, aiKeyId: string, status: MarkStatus): MaskView {
  const mark = keyMark(ownerKeyId, aiKeyId);
  const safe = typeof mark === 'string' ? keyMark('home-key-unknown', 'ai-key-unknown') as FrozenMask : mark;
  const view = renderMaskView(safe, {
    authenticatedOwnerKeyId: ownerKeyId, authenticatedAiKeyId: aiKeyId,
    verdict: status.verdict, canWrite: status.canWrite, paused: status.paused, tainted: status.tainted, size: status.size,
  });
  return view;
}
