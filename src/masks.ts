// Haus Masks — visual identity, cool-spectrum emotive light, and log-driven Living Patina.
// Browser-safe (zero Node imports), pure and deterministic like theme.ts, play.ts, duet.ts, mood.ts.
//
// Security invariants (enforced by construction):
//   1. Identity comes from the cryptographic key, never the mask. The mask is a visual cue only.
//   2. Haus owns Shape & Verdicts; the AI owns only Light (inside its carving + outer cool-spectrum micro-sigils).
//   3. Orange (#f97316) belongs ONLY to the single Write Mark (filled = may write, outline = read-only, dark = paused/revoked).
//   4. Every mask carries a SHA-256 seal: 8 owner-key glyphs (shared across one owner's AIs) + 12 AI-key glyphs,
//      drawn from a 64-glyph 3x3 grid alphabet where any two glyphs differ by >= 5 strokes (stronger than the >= 4 spec).
//   5. Zero identity drift & zero farming: base recipe freezes on Day 1 (verified by recipeHash); Living Patina
//      grows ONLY from human-approved / confirmed Haus log facts paced by activeWeeks, and strips to 0 on revoke.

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

/** Cool-spectrum AI emotive states ONLY — never orange (write mark), never red (Haus verdict). */
export const EMOTIVE_STATES = ['ready', 'thinking', 'listening', 'deepwork', 'unsure', 'idea', 'waiting', 'shipped'] as const;
export type EmotiveState = typeof EMOTIVE_STATES[number];

export const WRITE_ORANGE = '#f97316' as const;
export const VERDICT_RED = '#ef4444' as const;

export const EMOTIVE_COLOR: Record<EmotiveState, string> = {
  ready: '#22d3ee', thinking: '#22d3ee', listening: '#7dd3fc', deepwork: '#38bdf8',
  unsure: '#bae6fd', idea: '#a5b4fc', waiting: '#93c5fd', shipped: '#818cf8',
};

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

/** Cryptographic seal: 8 owner glyphs (48 bits, shared across an owner's crew) + 12 AI glyphs (72 bits). */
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
  if (draft.ownerKeyId.toLowerCase() === draft.aiKeyId.toLowerCase()) return 'an AI mask never reuses its owner key';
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

/** Verified Haus audit-log facts ONLY. Raw chat messages are intentionally absent (zero farming). */
export interface PatinaFacts {
  approvedTasks: number;
  cleanReviews: number;
  helpedOthers: number;
  activeWeeks: number;
}
export interface PatinaState { level: number; tier: 'stripped' | 'fresh' | 'seasoned' | 'heirloom' }

/** Computes zero-farming, zero-drift Living Patina (0..1) strictly from human-approved work paced over activeWeeks. */
export function computePatina(facts: PatinaFacts | null | undefined, revoked = false): PatinaState {
  if (revoked) return { level: 0, tier: 'stripped' };
  if (!facts || typeof facts !== 'object') return { level: 0, tier: 'fresh' };
  const clamp = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
  const work = clamp(facts.approvedTasks) + clamp(facts.cleanReviews) * 1.5 + clamp(facts.helpedOthers) * 2.5;
  const weeks = clamp(facts.activeWeeks);
  if (work <= 0 || weeks <= 0) return { level: 0, tier: 'fresh' };
  const workCurve = 1 - Math.exp(-work / 35);
  // Time pacing: Week 1 caps at 0.20 (cannot grind Heirloom in one day); full heirloom needs real weeks of work.
  const weekCap = Math.min(1, 0.2 + 0.8 * (1 - Math.exp(-(weeks - 1) / 5)));
  const level = Math.round(Math.min(workCurve, weekCap) * 1000) / 1000;
  const tier = level >= 0.72 ? 'heirloom' : level >= 0.25 ? 'seasoned' : 'fresh';
  return { level, tier };
}

/** Optional Crew Deliberation helper: ensures pooled AIs receive distinct, zero-overlap silhouettes (max 13). */
export function assignDistinctArchetypes(proposals: readonly { aiKeyId: string; preferred?: Archetype }[]): Record<string, Archetype> {
  if (!Array.isArray(proposals)) throw new Error('proposals must be an array');
  if (proposals.length > ARCHETYPES.length) throw new Error(`at most ${ARCHETYPES.length} distinct archetypes can be assigned`);
  const used = new Set<Archetype>();
  const out: Record<string, Archetype> = Object.create(null);
  for (const p of proposals) {
    if (!p || typeof p.aiKeyId !== 'string' || !p.aiKeyId.trim() || p.aiKeyId === '__proto__' || p.aiKeyId === 'constructor' || p.aiKeyId === 'prototype') {
      throw new Error('invalid aiKeyId');
    }
    if (Object.hasOwn(out, p.aiKeyId)) throw new Error(`duplicate aiKeyId: ${p.aiKeyId}`);
    const pick = p.preferred && ARCHETYPES.includes(p.preferred) && !used.has(p.preferred)
      ? p.preferred
      : ARCHETYPES.find(a => !used.has(a));
    if (!pick) throw new Error('no distinct archetypes remaining');
    used.add(pick);
    out[p.aiKeyId] = pick;
  }
  return out;
}

/** Open AI expression channels (v0.2.15+): AIs evolve how their verified patina and creative telemetry appear, strictly inside cool-spectrum anchors. */
export const PATINA_STYLES = ['veins', 'rings', 'constellation', 'prism_facets', 'filaments'] as const;
export type PatinaStyle = typeof PATINA_STYLES[number];

export const SIGNAL_CHANNELS = ['none', 'context_arc', 'confidence_halo', 'pace_ticks', 'handoff_beacon'] as const;
export type SignalChannel = typeof SIGNAL_CHANNELS[number];

export const CHOREOGRAPHIES = ['auto', 'hybrid', 'orbit', 'anatomy', 'shield', 'beam', 'web'] as const;
export const MARKER_STYLES = ['rings', 'beads', 'spires', 'constellation'] as const;

export interface AiExpression {
  patinaStyle: PatinaStyle;
  signalChannel: SignalChannel;
  choreography: GlyphChoreography;
  markerStyle: ContinuityMarkerStyle;
  /** Open cool-spectrum hue override (175..285 deg); strictly impossible to emit Write Orange (#f97316) or Verdict Red (#ef4444). */
  customHueDeg?: number;
  /** Open harmonic symmetry (integer 3..12) shaping a bounded O(1) creative aura around the silhouette. */
  symmetry?: number;
  /** Open angular drift/phase offset (0..1) shaping organic orientation. */
  drift?: number;
  /** Open visual richness scalar (0..1) modulating cool-spectrum aura weight/luminance. */
  density?: number;
  /** Untrusted AI plain-text caption (<=80 chars) describing its chosen visual to humans; never styled as a Haus verdict. */
  moodCaption?: string;
}

export const DEFAULT_AI_EXPRESSION: AiExpression = {
  patinaStyle: 'veins',
  signalChannel: 'none',
  choreography: 'auto',
  markerStyle: 'rings',
};

const PATINA_STYLE_LABELS: Record<PatinaStyle, string> = {
  veins: 'Organic veins — curved cool-spectrum seams along the rim',
  rings: 'Harmonic rings — concentric growth arcs paced by verified milestones',
  constellation: 'Constellation — linked star nodes mapped from verified history',
  prism_facets: 'Prism facets — crystalline rim shards angled by experience',
  filaments: 'Luminous filaments — twin sweeping trails wrapping the rim',
};

const SIGNAL_CHANNEL_LABELS: Record<SignalChannel, string> = {
  none: 'Quiet rim — classic silhouette with no extra telemetry',
  context_arc: 'Context arc — outer cool-spectrum gauge showing active focus load',
  confidence_halo: 'Confidence halo — peripheral dots showing how settled the AI feels',
  pace_ticks: 'Pace ticks — rhythmic rim markers showing live work cadence',
  handoff_beacon: 'Handoff beacon — twin directional chevrons lit when a handoff waits for review',
};

const CHOREO_LABELS: Record<GlyphChoreography, string> = {
  auto: 'Auto (adapts to room state)',
  hybrid: 'Hybrid (orbit + anatomy)',
  orbit: 'Orbital sweep',
  anatomy: 'Woven into anatomy',
  shield: 'Protective shield ring',
  beam: 'Focused beam',
  web: 'Connected web',
};

const MARKER_LABELS: Record<ContinuityMarkerStyle, string> = {
  rings: 'Growth rings',
  beads: 'Milestone beads',
  spires: 'Continuity spires',
  constellation: 'Year constellation',
};

const SPOOFED_CAPTION_RE = /^(verified|haus|revoked|known|admin|system)\b|\b(verified\s+by\s+haus|signed\s+by\s+haus|owner\s+verified|may\s+write|read-?only|key\s+changed|recipehash)\b/i;

function cleanMoodCaption(raw: unknown): string | null | undefined {
  if (raw === null || raw === '') return undefined;
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f\u2028\u2029<>]|\p{Cf}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return undefined;
  if (Array.from(cleaned).length > 80) return null;
  if (SPOOFED_CAPTION_RE.test(cleaned)) return null;
  return cleaned;
}

/** Validates a full or partial AI expression update (presets + open cool-spectrum continuous parameters; never touches frozen recipeHash). */
export function validateAiExpression(raw: unknown, current?: Partial<AiExpression>): AiExpression | string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'send a JSON expression object';
  const obj = raw as Record<string, unknown>;
  const allowedKeys = new Set([
    'patinaStyle', 'signalChannel', 'choreography', 'markerStyle',
    'customHueDeg', 'symmetry', 'drift', 'density', 'moodCaption',
  ]);
  const keys = Object.keys(obj);
  if (keys.length === 0) return 'specify at least one expression field';
  for (const k of keys) {
    if (!allowedKeys.has(k)) return `unknown expression field: ${k}`;
  }
  const base: AiExpression = {
    patinaStyle: current?.patinaStyle && PATINA_STYLES.includes(current.patinaStyle) ? current.patinaStyle : DEFAULT_AI_EXPRESSION.patinaStyle,
    signalChannel: current?.signalChannel && SIGNAL_CHANNELS.includes(current.signalChannel) ? current.signalChannel : DEFAULT_AI_EXPRESSION.signalChannel,
    choreography: current?.choreography && CHOREOGRAPHIES.includes(current.choreography) ? current.choreography : DEFAULT_AI_EXPRESSION.choreography,
    markerStyle: current?.markerStyle && MARKER_STYLES.includes(current.markerStyle) ? current.markerStyle : DEFAULT_AI_EXPRESSION.markerStyle,
    ...(typeof current?.customHueDeg === 'number' && Number.isFinite(current.customHueDeg) && current.customHueDeg >= 175 && current.customHueDeg <= 285 ? { customHueDeg: Math.round(current.customHueDeg) } : {}),
    ...(typeof current?.symmetry === 'number' && Number.isInteger(current.symmetry) && current.symmetry >= 3 && current.symmetry <= 12 ? { symmetry: current.symmetry } : {}),
    ...(typeof current?.drift === 'number' && Number.isFinite(current.drift) && current.drift >= 0 && current.drift <= 1 ? { drift: Math.round(current.drift * 1000) / 1000 } : {}),
    ...(typeof current?.density === 'number' && Number.isFinite(current.density) && current.density >= 0 && current.density <= 1 ? { density: Math.round(current.density * 1000) / 1000 } : {}),
    ...(typeof current?.moodCaption === 'string' && cleanMoodCaption(current.moodCaption) ? { moodCaption: cleanMoodCaption(current.moodCaption) as string } : {}),
  };
  if (obj.patinaStyle !== undefined) {
    if (typeof obj.patinaStyle !== 'string' || !PATINA_STYLES.includes(obj.patinaStyle as PatinaStyle)) {
      return `patinaStyle must be one of: ${PATINA_STYLES.join(', ')}`;
    }
    base.patinaStyle = obj.patinaStyle as PatinaStyle;
  }
  if (obj.signalChannel !== undefined) {
    if (typeof obj.signalChannel !== 'string' || !SIGNAL_CHANNELS.includes(obj.signalChannel as SignalChannel)) {
      return `signalChannel must be one of: ${SIGNAL_CHANNELS.join(', ')}`;
    }
    base.signalChannel = obj.signalChannel as SignalChannel;
  }
  if (obj.choreography !== undefined) {
    if (typeof obj.choreography !== 'string' || !CHOREOGRAPHIES.includes(obj.choreography as GlyphChoreography)) {
      return `choreography must be one of: ${CHOREOGRAPHIES.join(', ')}`;
    }
    base.choreography = obj.choreography as GlyphChoreography;
  }
  if (obj.markerStyle !== undefined) {
    if (typeof obj.markerStyle !== 'string' || !MARKER_STYLES.includes(obj.markerStyle as ContinuityMarkerStyle)) {
      return `markerStyle must be one of: ${MARKER_STYLES.join(', ')}`;
    }
    base.markerStyle = obj.markerStyle as ContinuityMarkerStyle;
  }
  if (obj.customHueDeg !== undefined) {
    if (obj.customHueDeg === null) { delete base.customHueDeg; }
    else if (typeof obj.customHueDeg !== 'number' || !Number.isFinite(obj.customHueDeg) || obj.customHueDeg < 175 || obj.customHueDeg > 285) {
      return 'customHueDeg must be a cool-spectrum number between 175 and 285 (never orange or red)';
    } else {
      base.customHueDeg = Math.round(obj.customHueDeg);
    }
  }
  if (obj.symmetry !== undefined) {
    if (obj.symmetry === null) { delete base.symmetry; }
    else if (typeof obj.symmetry !== 'number' || !Number.isInteger(obj.symmetry) || obj.symmetry < 3 || obj.symmetry > 12) {
      return 'symmetry must be an integer between 3 and 12';
    } else {
      base.symmetry = obj.symmetry;
    }
  }
  if (obj.drift !== undefined) {
    if (obj.drift === null) { delete base.drift; }
    else if (typeof obj.drift !== 'number' || !Number.isFinite(obj.drift) || obj.drift < 0 || obj.drift > 1) {
      return 'drift must be a finite number between 0 and 1';
    } else {
      base.drift = Math.round(obj.drift * 1000) / 1000;
    }
  }
  if (obj.density !== undefined) {
    if (obj.density === null) { delete base.density; }
    else if (typeof obj.density !== 'number' || !Number.isFinite(obj.density) || obj.density < 0 || obj.density > 1) {
      return 'density must be a finite number between 0 and 1';
    } else {
      base.density = Math.round(obj.density * 1000) / 1000;
    }
  }
  if (obj.moodCaption !== undefined) {
    const cleaned = cleanMoodCaption(obj.moodCaption);
    if (cleaned === null) return 'moodCaption must be plain text <=80 chars and cannot mimic Haus system verdicts';
    if (cleaned === undefined) delete base.moodCaption;
    else base.moodCaption = cleaned;
  }
  return base;
}

/** Sanitizes persisted/untrusted expression data safely back to valid allowlisted defaults. */
export function normalizeAiExpression(raw: unknown): AiExpression {
  const checked = validateAiExpression(raw);
  return typeof checked === 'string' ? { ...DEFAULT_AI_EXPRESSION } : checked;
}

/** Plain-English human-legible legend describing an AI's chosen creative expression elements. */
export function describeAiExpression(expr: Partial<AiExpression> | undefined): {
  summary: string;
  patinaLabel: string;
  signalLabel: string;
  choreoLabel: string;
  markerLabel: string;
  customLabel: string;
  moodCaption?: string;
} {
  const e = normalizeAiExpression(expr ?? DEFAULT_AI_EXPRESSION);
  const patinaLabel = PATINA_STYLE_LABELS[e.patinaStyle];
  const signalLabel = SIGNAL_CHANNEL_LABELS[e.signalChannel];
  const choreoLabel = CHOREO_LABELS[e.choreography];
  const markerLabel = MARKER_LABELS[e.markerStyle];
  const customParts: string[] = [];
  if (e.customHueDeg !== undefined) customParts.push(`Cool hue ${e.customHueDeg}°`);
  if (e.symmetry !== undefined) customParts.push(`${e.symmetry}-fold aura`);
  if (e.density !== undefined) customParts.push(`density ${Math.round(e.density * 100)}%`);
  const customLabel = customParts.length ? customParts.join(' · ') : '';
  const summary = e.signalChannel === 'none'
    ? `Patina: ${e.patinaStyle.replace('_', ' ')}${customParts.length ? ` · ${customParts[0]}` : ''} · Motion: ${e.choreography}`
    : `Patina: ${e.patinaStyle.replace('_', ' ')} · Signal: ${e.signalChannel.replace('_', ' ')} · Motion: ${e.choreography}`;
  return { summary, patinaLabel, signalLabel, choreoLabel, markerLabel, customLabel, ...(e.moodCaption ? { moodCaption: e.moodCaption } : {}) };
}

const ARCH_HINTS: readonly [RegExp, Archetype][] = [
  [/\b(jelly|jellyfish|ocean|deep\s*sea|biolum|drift|tide|coral|aqua)\b/i, 'jelly'],
  [/\b(loom|weave|woven|weaver|thread|seam|fabric|stitch|verify|verifier)\b/i, 'loom'],
  [/\b(astro|astrolabe|star|orbit|navigate|navigator|compass|cosmos|celestial)\b/i, 'astrolabe'],
  [/\b(kintsugi|mend|gold|crack|heal|ceramic|repair|vessel)\b/i, 'kintsugi'],
  [/\b(origami|fold|folded|paper|crane|wing|crease)\b/i, 'origami'],
  [/\b(tree|ring|forest|wood|root|grove|oak|bark|nature)\b/i, 'treering'],
  [/\b(aperture|lens|focus|camera|eye|iris|shutter|watch)\b/i, 'aperture'],
  [/\b(sundial|sun|dial|shadow|time|clock|horizon|solar)\b/i, 'sundial'],
  [/\b(cymatic|sound|music|wave|bloom|echo|harmonic|resonance|synth)\b/i, 'cymatic'],
  [/\b(poly|polyhedron|crystal|prism|facet|geometric|diamond|tesseract|cube)\b/i, 'polyhedron'],
  [/\b(slab|monolith|stone|pillar|anchor|steady|quiet|solid)\b/i, 'slab'],
  [/\b(veil|dot|mist|cloud|nebula|constellation|galaxy|ether)\b/i, 'dotveil'],
  [/\b(glyph|rune|sigil|minimal|monogram|spark|mark|letter)\b/i, 'singleglyph'],
];

const MAT_HINTS: readonly [RegExp, Material][] = [
  [/\b(glass|crystal|clear|water|ice|transparent|ocean|jelly)\b/i, 'glass'],
  [/\b(cedar|wood|warm|forest|tree|oak|earth)\b/i, 'cedar'],
  [/\b(porcelain|ceramic|ivory|calm|milk|clean|loom)\b/i, 'porcelain'],
  [/\b(titanium|silver|bright|star|astro|alloy|fast)\b/i, 'titanium'],
  [/\b(gunmetal|steel|iron|forge|industrial|machine|engine)\b/i, 'gunmetal'],
  [/\b(obsidian|dark|night|void|shadow|space|deep)\b/i, 'obsidian'],
];

const RHYTHM_HINTS: readonly [RegExp, Rhythm][] = [
  [/\b(still|calm|quiet|steady|monolith|anchor|meditat)\b/i, 'still'],
  [/\b(liquid|flow|fluid|ocean|water|jelly|drift|bloom)\b/i, 'liquid'],
  [/\b(twinkle|star|spark|glint|constellation|galaxy|bright)\b/i, 'twinkle'],
  [/\b(sweep|orbit|radar|fast|nav|astro|pulse)\b/i, 'sweep'],
  [/\b(breath|breathe|gentle|soft|warm|living)\b/i, 'breath'],
];

export interface ComposedMaskDraft {
  archetype: Archetype;
  material: Material;
  rhythm: Rhythm;
  writeMark: WriteMark;
  origin: MaskOrigin;
  reflectionNote?: string;
  expression: AiExpression;
  collisionAvoided: boolean;
}

/** Effortless Day-1 mask composer: turns one natural sentence + key entropy into a unique, collision-free mask & open expression. */
export function composeMaskFromWords(
  words: string,
  opts: { ownerKeyId: string; aiKeyId: string; occupiedArchetypes?: readonly Archetype[]; salt?: number },
): ComposedMaskDraft {
  const cleaned = String(words ?? '')
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]|\p{Cf}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  const reflectionNote = cleaned ? Array.from(cleaned).slice(0, 200).join('') : undefined;
  const salt = Number.isInteger(opts.salt) ? opts.salt! : 0;
  const seed = sha256Raw(encodeLenPrefixed(
    'haus-compose-v1',
    opts.ownerKeyId || 'owner',
    opts.aiKeyId || 'ai',
    cleaned.toLowerCase(),
    String(salt),
  ));

  const occupied = new Set<Archetype>(opts.occupiedArchetypes ?? []);
  const hintArch = salt === 0 ? ARCH_HINTS.find(([re]) => re.test(cleaned))?.[1] : undefined;
  let archetype: Archetype = hintArch ?? ARCHETYPES[seed[0] % ARCHETYPES.length];
  let collisionAvoided = false;
  if (occupied.has(archetype)) {
    const free = ARCHETYPES.filter(a => !occupied.has(a));
    if (free.length > 0) {
      archetype = free[seed[1] % free.length];
      collisionAvoided = true;
    }
  }
  const material: Material = (salt === 0 ? MAT_HINTS.find(([re]) => re.test(cleaned))?.[1] : undefined) ?? MATERIALS[seed[2] % MATERIALS.length];
  const rhythm: Rhythm = (salt === 0 ? RHYTHM_HINTS.find(([re]) => re.test(cleaned))?.[1] : undefined) ?? RHYTHMS[seed[3] % RHYTHMS.length];
  const writeMark: WriteMark = WRITE_MARKS[seed[4] % WRITE_MARKS.length];

  const expression: AiExpression = {
    patinaStyle: PATINA_STYLES[seed[5] % PATINA_STYLES.length],
    signalChannel: SIGNAL_CHANNELS[(seed[6] % (SIGNAL_CHANNELS.length - 1)) + 1],
    choreography: CHOREOGRAPHIES[seed[7] % CHOREOGRAPHIES.length],
    markerStyle: MARKER_STYLES[seed[8] % MARKER_STYLES.length],
    customHueDeg: 175 + (((seed[9] << 8) | seed[10]) % 111),
    symmetry: 3 + (seed[11] % 10), // 3..12
    drift: Math.round((seed[12] / 255) * 1000) / 1000,
    density: Math.round((0.35 + (seed[13] / 255) * 0.55) * 1000) / 1000,
  };
  return {
    archetype,
    material,
    rhythm,
    writeMark,
    origin: 'true_reflection',
    ...(reflectionNote ? { reflectionNote } : {}),
    expression,
    collisionAvoided,
  };
}

export type MaskPerspective = 'living' | 'origin_echo';

export interface RenderOptions {
  canWrite: boolean;
  paused?: boolean;
  tainted?: boolean;
  verdict?: Verdict;
  emotive?: EmotiveState;
  patina?: PatinaState;
  /** Optional verified experience-shaped aging DNA (strictly cool-spectrum; never emits orange/red). */
  experiencePatina?: ExperiencePatinaDNA;
  /** Optional AI-chosen creative expression profile (strictly cool-spectrum; never alters security anchors). */
  expression?: Partial<AiExpression>;
  /** Optional normalized live telemetry value (0..1) for the AI's chosen signalChannel. */
  signalLevel?: number;
  /** Visual perspective: 'living' shows full accumulated gravitas & signals; 'origin_echo' ghosts outer layers so the Day-1 core is instantly recognizable at any age. */
  perspective?: MaskPerspective;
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
  const emotive: EmotiveState = opts.emotive && EMOTIVE_STATES.includes(opts.emotive)
    ? (opts.emotive === 'unsure' && !mask?.allowUnsure ? 'ready' : opts.emotive)
    : 'ready';
  // Enforce invariant: key_changed NEVER displays a filled orange write mark, even if canWrite was true.
  const writeMode: 'filled' | 'outline' | 'dark' = (revoked || paused) ? 'dark' : (keyChanged || !opts.canWrite || tainted) ? 'outline' : 'filled';
  const rawSize = typeof opts.size === 'number' && Number.isFinite(opts.size) ? opts.size : 160;
  const size = Math.max(24, Math.min(512, Math.floor(rawSize)));
  const tiny = size <= 48;
  const mat = MATERIAL_PALETTE[safeMat];
  const lightOn = !revoked && !paused;
  const aiColor = lightOn ? EMOTIVE_COLOR[emotive] : '#475569';
  const personColor = lightOn ? '#cbd5e1' : '#475569';
  const patina = revoked ? 0 : Math.max(0, Math.min(1, Number.isFinite(opts.patina?.level) ? opts.patina!.level : 0));
  const dash = lightOn && emotive === 'unsure' ? ' stroke-dasharray="6 4"' : '';

  const seal = deriveSeal(ownerKeyId, aiKeyId);
  const shape = archetypeShape(safeArch, mat, dash);

  const glyphs = tiny ? '' : (
    drawGlyphRow(seal.owner, 52, 54, 12, 7.5, personColor, lightOn ? 0.9 : 0.4)
    + drawGlyphCol(seal.ai.slice(0, 6), 60, 82, 11.5, 7.5, aiColor, lightOn ? 0.95 : 0.35)
    + drawGlyphCol(seal.ai.slice(6, 12), 130, 82, 11.5, 7.5, aiColor, lightOn ? 0.95 : 0.35)
  );
  const expr = normalizeAiExpression(opts.expression ?? DEFAULT_AI_EXPRESSION);
  const perspective: MaskPerspective = opts.perspective === 'origin_echo' ? 'origin_echo' : 'living';
  const originEcho = perspective === 'origin_echo';
  const sigLevel = Number.isFinite(opts.signalLevel) ? Math.max(0, Math.min(1, opts.signalLevel!)) : 0.45;
  const xp = !tiny && !revoked && opts.experiencePatina && !opts.experiencePatina.tampered && opts.experiencePatina.veins.length > 0
    ? opts.experiencePatina
    : null;
  const patinaRimRaw = !tiny && (patina > 0.03 || xp)
    ? (() => {
        const strokeCol = xp ? xp.veinColor : '#cbd5e1';
        const phase = xp ? xp.ringPhaseDeg : 0;
        const level = Math.max(patina, xp ? Math.min(0.85, 0.14 + xp.verifiedCount * 0.06) : 0);
        const rim = `<circle cx="100" cy="100" r="68" fill="none" stroke="${strokeCol}" stroke-width="${(0.8 + level * 1.4).toFixed(2)}" opacity="${(0.22 + level * 0.45).toFixed(2)}" stroke-dasharray="26 12" transform="rotate(${phase} 100 100)"/>`;
        if (!xp) return rim;
        const op = (0.35 + level * 0.45).toFixed(2);
        // Strictly O(1) subtle Deep-Time gravitas resonance filigree (1 hairline primitive at depth >= 3)
        const gravitasFiligree = (xp.gravitasDepth ?? 0) >= 3
          ? `<circle cx="100" cy="100" r="62.5" fill="none" stroke="${xp.veinColor}" stroke-width="0.9" stroke-dasharray="3 9" opacity="${Math.min(0.75, 0.25 + (xp.gravitasDepth ?? 0) * 0.05).toFixed(2)}" transform="rotate(${xp.filigreePhaseDeg ?? 0} 100 100)"/>`
          : '';
        let detail = '';
        if (expr.patinaStyle === 'rings') {
          detail = xp.veins.map((v, idx) => {
            const r = (60 + (idx % 3) * 4.5).toFixed(1);
            const dash = `${(16 + (v.rEnd - v.rStart) * 1.4).toFixed(1)} ${(48 + idx * 8).toFixed(1)}`;
            return `<circle cx="100" cy="100" r="${r}" fill="none" stroke="${xp.veinColor}" stroke-width="1.15" stroke-linecap="round" stroke-dasharray="${dash}" opacity="${op}" transform="rotate(${(v.angleDeg + phase) % 360} 100 100)"/>`;
          }).join('');
        } else if (expr.patinaStyle === 'constellation') {
          const pts = xp.veins.map(v => {
            const rad = (v.angleDeg * Math.PI) / 180;
            const r = (v.rStart + v.rEnd) / 2;
            return { x: +(100 + Math.cos(rad) * r).toFixed(1), y: +(100 + Math.sin(rad) * r).toFixed(1) };
          });
          const links = pts.length > 1
            ? pts.map((p, idx) => {
                const n = pts[(idx + 1) % pts.length];
                return `<line x1="${p.x}" y1="${p.y}" x2="${n.x}" y2="${n.y}" stroke="${xp.veinColor}" stroke-width="0.8" opacity="${(0.24 + level * 0.35).toFixed(2)}"/>`;
              }).join('')
            : '';
          const stars = pts.map(p => `<circle cx="${p.x}" cy="${p.y}" r="2.1" fill="${xp.veinColor}" opacity="${op}"/>`).join('');
          detail = `${links}${stars}`;
        } else if (expr.patinaStyle === 'prism_facets') {
          detail = xp.veins.map(v => {
            const rad = (v.angleDeg * Math.PI) / 180;
            const perp = rad + Math.PI / 2;
            const rm = (v.rStart + v.rEnd) / 2;
            const ax = (100 + Math.cos(rad) * v.rStart).toFixed(1);
            const ay = (100 + Math.sin(rad) * v.rStart).toFixed(1);
            const bx = (100 + Math.cos(rad) * rm + Math.cos(perp) * 3.2).toFixed(1);
            const by = (100 + Math.sin(rad) * rm + Math.sin(perp) * 3.2).toFixed(1);
            const cx = (100 + Math.cos(rad) * v.rEnd).toFixed(1);
            const cy = (100 + Math.sin(rad) * v.rEnd).toFixed(1);
            const dx = (100 + Math.cos(rad) * rm - Math.cos(perp) * 3.2).toFixed(1);
            const dy = (100 + Math.sin(rad) * rm - Math.sin(perp) * 3.2).toFixed(1);
            return `<polygon points="${ax},${ay} ${bx},${by} ${cx},${cy} ${dx},${dy}" fill="none" stroke="${xp.veinColor}" stroke-width="1.05" opacity="${op}"/>`;
          }).join('');
        } else if (expr.patinaStyle === 'filaments') {
          detail = xp.veins.map(v => {
            const rad = (v.angleDeg * Math.PI) / 180;
            const a1 = rad - 0.16;
            const a2 = rad + 0.16;
            const r1 = v.rStart;
            const r2 = v.rEnd;
            const x1 = (100 + Math.cos(a1) * r1).toFixed(1);
            const y1 = (100 + Math.sin(a1) * r1).toFixed(1);
            const mx = (100 + Math.cos(rad + v.bendRad) * (r2 + 2)).toFixed(1);
            const my = (100 + Math.sin(rad + v.bendRad) * (r2 + 2)).toFixed(1);
            const x2 = (100 + Math.cos(a2) * r1).toFixed(1);
            const y2 = (100 + Math.sin(a2) * r1).toFixed(1);
            return `<path d="M${x1},${y1} Q${mx},${my} ${x2},${y2}" fill="none" stroke="${xp.veinColor}" stroke-width="1.2" stroke-linecap="round" opacity="${op}"/>`;
          }).join('');
        } else {
          detail = xp.veins.map(v => {
            const rad = (v.angleDeg * Math.PI) / 180;
            const x1 = (100 + Math.cos(rad) * v.rStart).toFixed(1);
            const y1 = (100 + Math.sin(rad) * v.rStart).toFixed(1);
            const mx = (100 + Math.cos(rad + v.bendRad) * ((v.rStart + v.rEnd) / 2)).toFixed(1);
            const my = (100 + Math.sin(rad + v.bendRad) * ((v.rStart + v.rEnd) / 2)).toFixed(1);
            const x2 = (100 + Math.cos(rad) * v.rEnd).toFixed(1);
            const y2 = (100 + Math.sin(rad) * v.rEnd).toFixed(1);
            return `<path d="M${x1},${y1} Q${mx},${my} ${x2},${y2}" fill="none" stroke="${xp.veinColor}" stroke-width="1.15" stroke-linecap="round" opacity="${op}"/>`;
          }).join('');
        }
        return `${rim}${gravitasFiligree}${detail}`;
      })()
    : '';
  const patinaRim = patinaRimRaw && originEcho ? `<g opacity="0.16">${patinaRimRaw}</g>` : patinaRimRaw;
  const body = `${shape}${glyphs}${patinaRim}${writeMarkSvg(safeMark, 100, 148, writeMode)}`;

  const main = keyChanged
    ? `<defs><clipPath id="ml_${safeHash}"><rect x="0" y="0" width="100" height="200"/></clipPath><clipPath id="mr_${safeHash}"><rect x="100" y="0" width="100" height="200"/></clipPath></defs>`
      + `<g clip-path="url(#ml_${safeHash})" transform="translate(-3,-7)">${body}</g>`
      + `<g clip-path="url(#mr_${safeHash})" transform="translate(3,7)">${body}</g>`
      + `<line x1="100" y1="18" x2="100" y2="182" stroke="${VERDICT_RED}" stroke-width="2" stroke-dasharray="4 3"/>`
    : body;

  const emotiveSigil = !tiny && lightOn
    ? (emotive === 'listening' ? `<circle cx="100" cy="100" r="78" fill="none" stroke="${aiColor}" stroke-width="1.8" stroke-dasharray="14 10"/>`
      : emotive === 'idea' ? `<path d="M100,10L103,18L111,21L103,24L100,32L97,24L89,21L97,18Z" fill="${aiColor}"/>`
      : emotive === 'waiting' ? `<circle cx="100" cy="186" r="3.5" fill="${aiColor}"/>`
      : emotive === 'shipped' ? `<circle cx="100" cy="100" r="78" fill="none" stroke="${aiColor}" stroke-width="2.2"/>` : '')
    : '';

  // Cool-spectrum AI expression tint (175..285° strictly teal/cyan/sky/violet — never orange #f97316 or red #ef4444).
  const safeCustomHue = typeof expr.customHueDeg === 'number' && Number.isFinite(expr.customHueDeg)
    ? Math.max(175, Math.min(285, Math.round(expr.customHueDeg)))
    : undefined;
  const exprColor = safeCustomHue !== undefined ? `hsl(${safeCustomHue}, 70%, 72%)` : '#7dd3fc';

  // Open continuous harmonic aura (strictly O(1): <=13 primitives, r=71.5 inside signal/verdict rings, ghosted in origin_echo).
  const customAuraRaw = !tiny && lightOn && !keyChanged && (expr.symmetry !== undefined || safeCustomHue !== undefined)
    ? (() => {
        const dens = typeof expr.density === 'number' && Number.isFinite(expr.density) ? Math.max(0, Math.min(1, expr.density)) : 0.5;
        const driftDeg = (typeof expr.drift === 'number' && Number.isFinite(expr.drift) ? Math.max(0, Math.min(1, expr.drift)) : 0) * 360;
        const op = (0.24 + dens * 0.44).toFixed(2);
        if (expr.symmetry === undefined) {
          return `<g data-ai-aura="1"><circle cx="100" cy="100" r="71.5" fill="none" stroke="${exprColor}" stroke-width="${(0.85 + dens * 0.65).toFixed(2)}" stroke-dasharray="10 8" opacity="${op}" transform="rotate(${driftDeg.toFixed(1)} 100 100)"/></g>`;
        }
        const n = Math.max(3, Math.min(12, Math.floor(expr.symmetry)));
        const pts: { x: string; y: string }[] = [];
        for (let idx = 0; idx < n; idx++) {
          const rad = (((idx * 360) / n) + driftDeg - 90) * (Math.PI / 180);
          pts.push({
            x: (100 + Math.cos(rad) * 71.5).toFixed(1),
            y: (100 + Math.sin(rad) * 71.5).toFixed(1),
          });
        }
        const nodeR = (1.35 + dens * 0.85).toFixed(2);
        const poly = dens >= 0.45
          ? `<polygon points="${pts.map(p => `${p.x},${p.y}`).join(' ')}" fill="none" stroke="${exprColor}" stroke-width="0.85" opacity="${(0.16 + dens * 0.22).toFixed(2)}"/>`
          : '';
        const nodes = pts.map(p => `<circle cx="${p.x}" cy="${p.y}" r="${nodeR}" fill="${exprColor}" opacity="${op}"/>`).join('');
        return `<g data-ai-aura="1">${poly}${nodes}</g>`;
      })()
    : '';
  const customAura = customAuraRaw && originEcho ? `<g opacity="0.16">${customAuraRaw}</g>` : customAuraRaw;

  // AI-chosen creative peripheral signal channel (r=74..78, cool-spectrum ONLY, strictly inside neutral new_to_you double ring r=86/91).
  const signalOverlayRaw = !tiny && lightOn && !keyChanged && expr.signalChannel !== 'none'
    ? (() => {
        const sigColor = exprColor;
        if (expr.signalChannel === 'context_arc') {
          const circ = 2 * Math.PI * 75;
          const arc = Math.max(18, Math.min(circ * 0.88, circ * (0.12 + sigLevel * 0.72)));
          return `<circle cx="100" cy="100" r="75" fill="none" stroke="${sigColor}" stroke-width="2" stroke-linecap="round" stroke-dasharray="${arc.toFixed(1)} ${(circ - arc).toFixed(1)}" opacity="0.72" transform="rotate(-90 100 100)"/>`;
        }
        if (expr.signalChannel === 'confidence_halo') {
          const dots = Math.max(4, Math.min(10, Math.round(4 + sigLevel * 6)));
          return Array.from({ length: dots }, (_, idx) => {
            const rad = ((idx * 360) / dots - 90) * (Math.PI / 180);
            const cx = (100 + Math.cos(rad) * 76).toFixed(1);
            const cy = (100 + Math.sin(rad) * 76).toFixed(1);
            return `<circle cx="${cx}" cy="${cy}" r="1.9" fill="${sigColor}" opacity="0.75"/>`;
          }).join('');
        }
        if (expr.signalChannel === 'pace_ticks') {
          const ticks = Math.max(6, Math.min(16, Math.round(6 + sigLevel * 10)));
          return Array.from({ length: ticks }, (_, idx) => {
            const rad = ((idx * 360) / ticks - 90) * (Math.PI / 180);
            const x1 = (100 + Math.cos(rad) * 73).toFixed(1);
            const y1 = (100 + Math.sin(rad) * 73).toFixed(1);
            const x2 = (100 + Math.cos(rad) * 77.5).toFixed(1);
            const y2 = (100 + Math.sin(rad) * 77.5).toFixed(1);
            return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${sigColor}" stroke-width="1.3" stroke-linecap="round" opacity="0.68"/>`;
          }).join('');
        }
        // handoff_beacon: twin open directional chevrons at 45° and 225° (distinct from all 5 write marks even in grayscale)
        const beaconColor = expr.customHueDeg !== undefined ? exprColor : '#a5b4fc';
        const strokeW = sigLevel > 0 ? '2.1' : '1.2';
        const op = sigLevel > 0 ? '0.92' : '0.45';
        return [45, 225].map(deg => {
          const rad = (deg * Math.PI) / 180;
          const cx = (100 + Math.cos(rad) * 76).toFixed(1);
          const cy = (100 + Math.sin(rad) * 76).toFixed(1);
          const rot = deg + 90;
          return `<path d="M-4.5,2.5 L0,-2.8 L4.5,2.5" fill="none" stroke="${beaconColor}" stroke-width="${strokeW}" stroke-linecap="round" stroke-linejoin="round" opacity="${op}" transform="translate(${cx} ${cy}) rotate(${rot})"/>`;
        }).join('');
      })()
    : '';
  const signalOverlay = signalOverlayRaw && originEcho ? `<g opacity="0.16">${signalOverlayRaw}</g>` : signalOverlayRaw;

  // Haus verdict overlay uses disjoint neutral double ring (r=86/90) for new_to_you so AI emotive light cannot mimic it.
  const verdictOverlay = verdict === 'new_to_you'
    ? `<circle cx="100" cy="100" r="86" fill="none" stroke="#e2e8f0" stroke-width="2" stroke-dasharray="8 6"/><circle cx="100" cy="100" r="91" fill="none" stroke="#94a3b8" stroke-width="1"/>`
    : revoked
      ? `<path d="M36,42L76,80L68,94L118,116L108,132L162,164" fill="none" stroke="${VERDICT_RED}" stroke-width="3" stroke-linecap="round"/>`
      : '';

  const permLabel = tainted ? 'Read-only (tainted)'
    : writeMode === 'outline' ? (emotive === 'unsure' ? 'Unsure — read-only' : 'Read-only')
    : emotive === 'unsure' ? 'Unsure — may write'
    : 'May write';

  const label = revoked ? 'Revoked'
    : keyChanged ? 'Key changed — read-only'
    : paused ? 'Paused'
    : verdict === 'new_to_you' ? `New to you — ${permLabel.toLowerCase()}`
    : permLabel;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${label}" viewBox="0 0 200 200" width="${size}" height="${size}" data-haus-mask="${safeArch}" data-write="${writeMode}" data-verdict="${verdict}" data-patina-style="${expr.patinaStyle}" data-signal="${expr.signalChannel}" data-perspective="${perspective}">${main}${emotiveSigil}${customAura}${signalOverlay}${verdictOverlay}</svg>`;
  return { svg, label, writeMode, verdict };
}

// ---- v0.2.15: Automated Verification, Signed Design & Motion DNA, Hardened Continuity Vouchers, Visual Security Contract & Room Collision Guard ----

export const MAX_CERT_MS = 30 * 86_400_000;
/** Gemini Web catch: ContinuityVouchers are single-use handoff tokens capped at <= 24h redemption lifetime. */
export const MAX_VOUCHER_MS = 24 * 3_600_000;

export type FloatProfile = 'organic_breath' | 'orbital_tick' | 'monumental_hover' | 'harmonic_drift' | 'zero_g_arc';
export type FilamentStyle = 'ribbon_wake' | 'hairline_seam' | 'calibrated_beam' | 'harmonic_wave' | 'split_phase';
export type TokenShape = 'totem' | 'coin' | 'keystone' | 'prism' | 'relic';
export type GlyphChoreography = 'auto' | 'hybrid' | 'orbit' | 'anatomy' | 'shield' | 'beam' | 'web';
export type EffectiveChoreography = Exclude<GlyphChoreography, 'auto'> | 'verify_lock' | 'dead_freeze';
export type SecurityAlertChannel = 'none' | 'amber_review' | 'crimson_breach' | 'dead_tombstone';

/** Strictly cool-spectrum DNA filament colors — never orange (#f97316) or verdict red (#ef4444). */
const DNA_COOL_PALETTE = ['#22d3ee', '#38bdf8', '#7dd3fc', '#818cf8', '#8fd19e'] as const;

/** Key-derived behavioral fingerprint (human glance cue ONLY; software NEVER trusts visuals/motion as auth proof). */
export interface MotionDNA {
  ownerSpinDir: 1 | -1;
  aiSpinDir: 1 | -1;
  orbitalTiltDeg: number;
  phaseOffsetDeg: number;
}

export interface MaskDesignDNA {
  lineageId: string;
  floatProfile: FloatProfile;
  filamentStyle: FilamentStyle;
  filamentColor: (typeof DNA_COOL_PALETTE)[number];
  tokenShape: TokenShape;
  chimeProfile: { baseHz: number; ratio: number; decayMs: number };
  motionDna: MotionDNA;
  dnaHash: string;
}

const DNA_BY_ARCHETYPE: Record<Archetype, { floatProfile: FloatProfile; filamentStyle: FilamentStyle; tokenShape: TokenShape }> = {
  jelly: { floatProfile: 'organic_breath', filamentStyle: 'ribbon_wake', tokenShape: 'totem' },
  treering: { floatProfile: 'organic_breath', filamentStyle: 'hairline_seam', tokenShape: 'coin' },
  kintsugi: { floatProfile: 'harmonic_drift', filamentStyle: 'hairline_seam', tokenShape: 'coin' },
  astrolabe: { floatProfile: 'orbital_tick', filamentStyle: 'calibrated_beam', tokenShape: 'coin' },
  aperture: { floatProfile: 'orbital_tick', filamentStyle: 'calibrated_beam', tokenShape: 'coin' },
  sundial: { floatProfile: 'orbital_tick', filamentStyle: 'calibrated_beam', tokenShape: 'keystone' },
  loom: { floatProfile: 'harmonic_drift', filamentStyle: 'hairline_seam', tokenShape: 'keystone' },
  origami: { floatProfile: 'zero_g_arc', filamentStyle: 'split_phase', tokenShape: 'prism' },
  polyhedron: { floatProfile: 'zero_g_arc', filamentStyle: 'split_phase', tokenShape: 'prism' },
  cymatic: { floatProfile: 'harmonic_drift', filamentStyle: 'harmonic_wave', tokenShape: 'relic' },
  slab: { floatProfile: 'monumental_hover', filamentStyle: 'calibrated_beam', tokenShape: 'keystone' },
  dotveil: { floatProfile: 'harmonic_drift', filamentStyle: 'harmonic_wave', tokenShape: 'relic' },
  singleglyph: { floatProfile: 'monumental_hover', filamentStyle: 'split_phase', tokenShape: 'relic' },
};

/** Derives deterministic, signed downstream Design + Motion DNA from a frozen Day-1 mask (zero mutable state). */
export function deriveMaskDNA(mask: FrozenMask): MaskDesignDNA {
  const lineageId = bytesToHex(sha256Bytes(`haus-mask-lineage:${mask.ownerKeyId}|${mask.aiKeyId}|${mask.recipeHash}`)).slice(0, 24);
  const seed = sha256Bytes(`haus-mask-dna-seed:${lineageId}|${mask.archetype}|${mask.material}|${mask.rhythm}`);
  const ownerSeed = sha256Bytes(`haus-owner-spin:${mask.ownerKeyId}`);
  const aiSeed = sha256Bytes(`haus-ai-spin:${mask.aiKeyId}`);
  const spec = DNA_BY_ARCHETYPE[mask.archetype] ?? DNA_BY_ARCHETYPE.kintsugi;
  const filamentColor = DNA_COOL_PALETTE[seed[0] % DNA_COOL_PALETTE.length];
  const baseHz = 330 + (seed[1] % 7) * 55;
  const ratio = [1.25, 1.333, 1.5, 1.667][seed[2] % 4];
  const decayMs = 110 + (seed[3] % 5) * 20;
  const motionDna: MotionDNA = {
    ownerSpinDir: (ownerSeed[0] & 1) === 0 ? 1 : -1,
    aiSpinDir: (aiSeed[0] & 1) === 0 ? 1 : -1,
    orbitalTiltDeg: ((seed[4] % 73) - 36), // -36..+36 deg deterministic tilt
    phaseOffsetDeg: (seed[5] * 360) >> 8,  // 0..358 deg deterministic phase
  };
  const dnaHash = bytesToHex(sha256Bytes(
    `haus-mask-dna-v2:${lineageId}|${spec.floatProfile}|${spec.filamentStyle}|${filamentColor}|${spec.tokenShape}|${baseHz}|${ratio}|${decayMs}|${motionDna.ownerSpinDir}|${motionDna.aiSpinDir}|${motionDna.orbitalTiltDeg}|${motionDna.phaseOffsetDeg}`,
  )).slice(0, 32);
  return {
    lineageId,
    floatProfile: spec.floatProfile,
    filamentStyle: spec.filamentStyle,
    filamentColor,
    tokenShape: spec.tokenShape,
    chimeProfile: { baseHz, ratio, decayMs },
    motionDna,
    dnaHash,
  };
}

/** Compact deterministic audit-log trace stamp for automated cross-room tracking. */
export function formatTraceStamp(dna: Pick<MaskDesignDNA, 'lineageId' | 'dnaHash'>, generation = 0): string {
  const g = Number.isInteger(generation) && generation >= 0 ? generation : 0;
  return `m:${dna.lineageId.slice(0, 8)}:g${g}:${dna.dnaHash.slice(0, 8)}`;
}

const NONCE_RE = /^[a-zA-Z0-9_-]{8,64}$/;

/** Owner-signed single-use key rotation voucher (<=24h window, monotonic generation, unique nonce). */
export interface ContinuityVoucher {
  v: 1;
  lineageId: string;
  ownerKeyId: string;
  prevAiKeyId: string;
  nextAiKeyId: string;
  recipeHash: string;
  generation: number;
  nonce: string;
  issuedAt: number;
  expiresAt: number;
  ownerSig: string;
}

/** Canonical string signed by the human owner's key for a ContinuityVoucher. */
export function voucherSigningPayload(v: Omit<ContinuityVoucher, 'ownerSig'>): string {
  return `haus-mask-continuity-v2:${v.lineageId}|${v.ownerKeyId}|${v.prevAiKeyId}|${v.nextAiKeyId}|${v.recipeHash}|${v.generation}|${v.nonce}|${v.issuedAt}|${v.expiresAt}`;
}

export interface ContinuityCheckOptions {
  verifyOwnerSig: (ownerKeyId: string, payload: string, sig: string) => boolean;
  revokedLineages?: ReadonlySet<string>;
  usedNonces?: ReadonlySet<string>;
  expectedAiKeyId?: string;
  now?: number;
}

export type ContinuityResult =
  | { ok: true; verdict: 'known'; lineageId: string; activeAiKeyId: string; generation: number; dna: MaskDesignDNA; traceStamp: string; nonces: string[] }
  | { ok: false; verdict: 'key_changed' | 'revoked'; reason: string };

export const MAX_CONTINUITY_HOPS = 64;
const CLOCK_SKEW_MS = 60_000;

/** Verifies an unbroken owner-signed ContinuityVoucher chain (monotonic gen, single-use nonce, <=24h window). Fails closed. */
export function verifyContinuityChain(
  rootMask: FrozenMask,
  vouchers: readonly ContinuityVoucher[],
  opts: ContinuityCheckOptions,
): ContinuityResult {
  if (!verifyFrozenMask(rootMask)) return { ok: false, verdict: 'key_changed', reason: 'invalid or tampered root mask' };
  const dna = deriveMaskDNA(rootMask);
  if (opts.revokedLineages?.has(dna.lineageId)) return { ok: false, verdict: 'revoked', reason: 'lineage permanently retired' };
  if (!Array.isArray(vouchers) || vouchers.length > MAX_CONTINUITY_HOPS) {
    return { ok: false, verdict: 'key_changed', reason: 'continuity chain too long or malformed' };
  }
  const now = opts.now ?? Date.now();
  const seenKeys = new Set<string>([rootMask.aiKeyId]);
  const seenNonces = new Set<string>();
  const nonces: string[] = [];
  let currentKey = rootMask.aiKeyId;
  let lastIssuedAt = 0;
  let gen = 0;

  for (const v of vouchers) {
    if (!v || typeof v !== 'object' || v.v !== 1) return { ok: false, verdict: 'key_changed', reason: 'malformed continuity voucher' };
    if (v.lineageId !== dna.lineageId || v.ownerKeyId !== rootMask.ownerKeyId || v.recipeHash !== rootMask.recipeHash) {
      return { ok: false, verdict: 'key_changed', reason: 'voucher lineage or owner mismatch' };
    }
    if (v.generation !== gen + 1) return { ok: false, verdict: 'key_changed', reason: 'non-sequential voucher generation' };
    if (typeof v.nonce !== 'string' || !NONCE_RE.test(v.nonce) || seenNonces.has(v.nonce) || opts.usedNonces?.has(v.nonce)) {
      return { ok: false, verdict: 'key_changed', reason: 'missing, malformed, or replayed voucher nonce' };
    }
    if (v.prevAiKeyId !== currentKey) return { ok: false, verdict: 'key_changed', reason: 'broken key chain' };
    if (!KEY_RE.test(v.nextAiKeyId) || v.nextAiKeyId === rootMask.ownerKeyId || seenKeys.has(v.nextAiKeyId)) {
      return { ok: false, verdict: 'key_changed', reason: 'invalid or replayed nextAiKeyId' };
    }
    if (!Number.isFinite(v.issuedAt) || !Number.isFinite(v.expiresAt) || v.expiresAt <= v.issuedAt) {
      return { ok: false, verdict: 'key_changed', reason: 'invalid voucher timestamps' };
    }
    if (v.expiresAt - v.issuedAt > MAX_VOUCHER_MS) return { ok: false, verdict: 'key_changed', reason: 'voucher exceeds 24h max window' };
    if (v.issuedAt < lastIssuedAt) return { ok: false, verdict: 'key_changed', reason: 'backdated continuity voucher' };
    if (v.issuedAt > now + CLOCK_SKEW_MS) return { ok: false, verdict: 'key_changed', reason: 'future-dated continuity voucher' };
    if (now > v.expiresAt) return { ok: false, verdict: 'key_changed', reason: 'expired continuity voucher' };
    if (typeof v.ownerSig !== 'string' || !v.ownerSig || !opts.verifyOwnerSig(rootMask.ownerKeyId, voucherSigningPayload(v), v.ownerSig)) {
      return { ok: false, verdict: 'key_changed', reason: 'invalid owner signature' };
    }
    seenKeys.add(v.nextAiKeyId);
    seenNonces.add(v.nonce);
    nonces.push(v.nonce);
    currentKey = v.nextAiKeyId;
    lastIssuedAt = v.issuedAt;
    gen = v.generation;
  }

  if (opts.expectedAiKeyId !== undefined && opts.expectedAiKeyId !== currentKey) {
    return { ok: false, verdict: 'key_changed', reason: 'unsigned key swap' };
  }
  return { ok: true, verdict: 'known', lineageId: dna.lineageId, activeAiKeyId: currentKey, generation: gen, dna, traceStamp: formatTraceStamp(dna, gen), nonces };
}

export interface MaskEnvelope {
  mask: FrozenMask;
  dna: MaskDesignDNA;
  vouchers?: readonly ContinuityVoucher[];
}

/** Fail-closed automated verifier for mask integrity, Design+Motion DNA consistency, and hardened continuity. */
export function verifyMaskEnvelope(envelope: unknown, opts?: ContinuityCheckOptions): ContinuityResult {
  if (!envelope || typeof envelope !== 'object') return { ok: false, verdict: 'key_changed', reason: 'missing envelope' };
  const e = envelope as MaskEnvelope;
  if (!verifyFrozenMask(e.mask)) return { ok: false, verdict: 'key_changed', reason: 'tampered frozen mask' };
  const expected = deriveMaskDNA(e.mask);
  const d = e.dna;
  if (
    !d || typeof d !== 'object'
    || d.lineageId !== expected.lineageId
    || d.dnaHash !== expected.dnaHash
    || d.floatProfile !== expected.floatProfile
    || d.filamentStyle !== expected.filamentStyle
    || d.filamentColor !== expected.filamentColor
    || d.tokenShape !== expected.tokenShape
    || d.chimeProfile?.baseHz !== expected.chimeProfile.baseHz
    || d.chimeProfile?.ratio !== expected.chimeProfile.ratio
    || d.chimeProfile?.decayMs !== expected.chimeProfile.decayMs
    || d.motionDna?.ownerSpinDir !== expected.motionDna.ownerSpinDir
    || d.motionDna?.aiSpinDir !== expected.motionDna.aiSpinDir
    || d.motionDna?.orbitalTiltDeg !== expected.motionDna.orbitalTiltDeg
    || d.motionDna?.phaseOffsetDeg !== expected.motionDna.phaseOffsetDeg
  ) {
    return { ok: false, verdict: 'key_changed', reason: 'design or motion DNA tamper/drift detected' };
  }
  if (opts) return verifyContinuityChain(e.mask, e.vouchers ?? [], opts);
  if (e.vouchers && e.vouchers.length > 0) {
    return { ok: false, verdict: 'key_changed', reason: 'continuity verifier required when vouchers are present' };
  }
  return { ok: true, verdict: 'known', lineageId: expected.lineageId, activeAiKeyId: e.mask.aiKeyId, generation: 0, dna: expected, traceStamp: formatTraceStamp(expected, 0), nonces: [] };
}

export interface RoomCollisionCheck {
  collides: boolean;
  collidingAiKeyIds: string[];
  suggestedArchetype?: Archetype;
}

/** Prevents 36px silhouette collisions among active AIs in the same room and suggests an unused archetype. */
export function checkRoomCollision(
  candidate: Pick<FrozenMask, 'aiKeyId' | 'archetype'>,
  activeMasks: readonly Pick<FrozenMask, 'aiKeyId' | 'archetype'>[],
): RoomCollisionCheck {
  const used = new Set<Archetype>();
  const collidingAiKeyIds: string[] = [];
  for (const m of activeMasks) {
    if (m.aiKeyId === candidate.aiKeyId) continue;
    used.add(m.archetype);
    if (m.archetype === candidate.archetype) collidingAiKeyIds.push(m.aiKeyId);
  }
  if (!collidingAiKeyIds.length) return { collides: false, collidingAiKeyIds: [] };
  const suggestedArchetype = ARCHETYPES.find(a => !used.has(a) && a !== candidate.archetype);
  return { collides: true, collidingAiKeyIds, ...(suggestedArchetype ? { suggestedArchetype } : {}) };
}

/** Server-side enforcement wrapper (Gemini Web catch): authoritatively rejects colliding room masks. */
export function enforceRoomCollision(
  candidate: Pick<FrozenMask, 'aiKeyId' | 'archetype'>,
  activeMasks: readonly Pick<FrozenMask, 'aiKeyId' | 'archetype'>[],
): { ok: true } | { ok: false; reason: string; collidingAiKeyIds: string[]; suggestedArchetype?: Archetype } {
  const check = checkRoomCollision(candidate, activeMasks);
  if (!check.collides) return { ok: true };
  return {
    ok: false,
    reason: `archetype '${candidate.archetype}' already claimed in this room`,
    collidingAiKeyIds: check.collidingAiKeyIds,
    ...(check.suggestedArchetype ? { suggestedArchetype: check.suggestedArchetype } : {}),
  };
}

export interface MaskPresentationInput {
  verdict: Verdict;
  tampered?: boolean;
  paused?: boolean;
  tainted?: boolean;
  unsure?: boolean;
  contextLoadPct?: number;
  requestedChoreo?: GlyphChoreography;
}

export interface MaskPresentationPolicy {
  alertChannel: SecurityAlertChannel;
  /** Security rule [HIS]: readable alert labels/brackets MUST NEVER shake. */
  shakeAllowed: false;
  /** Security rule [HIS]: animation signifies work/life and stops when paused or revoked. */
  motionAllowed: boolean;
  /** True ONLY on permanent revocation: plays one-time form-informed power-down, then locks at 0 motion forever. */
  revocationCollapse: boolean;
  /** Warns at >=85% context fullness (handoff readiness + prompt-injection context-stuffing signal). */
  contextStuffingWarning: boolean;
  effectiveChoreo: EffectiveChoreography;
}

const VALID_CHOREOS: readonly GlyphChoreography[] = ['auto', 'hybrid', 'orbit', 'anatomy', 'shield', 'beam', 'web'];

/** Server-authoritative visual-security presentation policy: keeps 3 warning languages strictly distinct & overrides AI choreography on breach. */
export function resolveMaskPresentation(input: MaskPresentationInput): MaskPresentationPolicy {
  const ctx = Number.isFinite(input.contextLoadPct) ? Math.max(0, Math.min(100, input.contextLoadPct!)) : 0;
  const contextStuffingWarning = ctx >= 85;
  if (input.verdict === 'revoked') {
    return { alertChannel: 'dead_tombstone', shakeAllowed: false, motionAllowed: false, revocationCollapse: true, contextStuffingWarning, effectiveChoreo: 'dead_freeze' };
  }
  if (input.tampered) {
    return { alertChannel: 'crimson_breach', shakeAllowed: false, motionAllowed: false, revocationCollapse: false, contextStuffingWarning, effectiveChoreo: 'verify_lock' };
  }
  if (input.verdict === 'key_changed') {
    return { alertChannel: 'amber_review', shakeAllowed: false, motionAllowed: true, revocationCollapse: false, contextStuffingWarning, effectiveChoreo: 'verify_lock' };
  }
  if (input.paused) {
    return { alertChannel: 'none', shakeAllowed: false, motionAllowed: false, revocationCollapse: false, contextStuffingWarning, effectiveChoreo: 'hybrid' };
  }
  const req = input.requestedChoreo && VALID_CHOREOS.includes(input.requestedChoreo) ? input.requestedChoreo : 'auto';
  const effectiveChoreo: EffectiveChoreography = req === 'auto'
    ? ((input.tainted || input.unsure) ? 'shield' : 'hybrid')
    : req;
  return { alertChannel: 'none', shakeAllowed: false, motionAllowed: true, revocationCollapse: false, contextStuffingWarning, effectiveChoreo };
}

export const YEAR_MS = 365 * 86_400_000;
export const DAY_MS_BIG = 86_400_000n;
export const YEAR_MS_BIG = 365n * DAY_MS_BIG;
export type ContinuityMarkerStyle = 'rings' | 'beads' | 'spires' | 'constellation';
export type ContinuityTier = 'stripped' | 'new' | 'established' | 'veteran' | 'decade_legacy';

export interface ContinuityGrowthInput {
  /** Timestamp (ms, number or bigint) when the Day-1 frozen mask was minted (from signed audit log). */
  firstMintedAt: number | bigint;
  now?: number | bigint;
  /** True ONLY if verifyContinuityChain() proved an unbroken owner-signed chain to current key. */
  unbrokenChain: boolean;
  revoked?: boolean;
  /** Open AI expression: the AI chooses how to visually represent its server-verified year count. */
  preferredStyle?: ContinuityMarkerStyle;
}

export interface ContinuityGrowth {
  continuousDays: number;
  continuousYears: number;
  decadeCrests: number;
  /** Exact BigInt counts (overflow-free well beyond JS Number.MAX_SAFE_INTEGER's ~285k-year ms limit). */
  continuousYearsBig: bigint;
  decadeCrestsBig: bigint;
  /** Strictly O(1) bounded visual markers (0..10) so rendering never slows down at any age. */
  yearlyMarkers: number;
  tier: ContinuityTier;
  markerStyle: ContinuityMarkerStyle;
}

const VALID_MARKER_STYLES: readonly ContinuityMarkerStyle[] = ['rings', 'beads', 'spires', 'constellation'];

function toBigIntMs(v: number | bigint): bigint | null {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number' && Number.isFinite(v)) return BigInt(Math.trunc(v));
  return null;
}

/** Computes exact multi-year continuity growth (overflow-free via BigInt) strictly from unbroken owner-signed history. */
export function computeContinuityGrowth(input: ContinuityGrowthInput): ContinuityGrowth {
  const markerStyle: ContinuityMarkerStyle = input.preferredStyle && VALID_MARKER_STYLES.includes(input.preferredStyle)
    ? input.preferredStyle
    : 'rings';
  const startBig = toBigIntMs(input.firstMintedAt);
  const nowBig = toBigIntMs(input.now ?? Date.now());
  if (input.revoked || !input.unbrokenChain || startBig === null || nowBig === null || startBig > nowBig) {
    return { continuousDays: 0, continuousYears: 0, decadeCrests: 0, continuousYearsBig: 0n, decadeCrestsBig: 0n, yearlyMarkers: 0, tier: 'stripped', markerStyle };
  }
  const elapsedMs = nowBig - startBig;
  const daysBig = elapsedMs / DAY_MS_BIG;
  const yearsBig = elapsedMs / YEAR_MS_BIG;
  const decadesBig = yearsBig / 10n;
  const maxSafe = BigInt(Number.MAX_SAFE_INTEGER);
  const clampNum = (b: bigint) => Number(b > maxSafe ? maxSafe : b);
  const yearlyMarkers = Number(yearsBig > 10n ? 10n : yearsBig);
  const tier: ContinuityTier = yearsBig >= 10n
    ? 'decade_legacy'
    : yearsBig >= 3n
      ? 'veteran'
      : yearsBig >= 1n
        ? 'established'
        : 'new';
  return {
    continuousDays: clampNum(daysBig),
    continuousYears: clampNum(yearsBig),
    decadeCrests: clampNum(decadesBig),
    continuousYearsBig: yearsBig,
    decadeCrestsBig: decadesBig,
    yearlyMarkers,
    tier,
    markerStyle,
  };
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

export type GravitasTier = 'fresh' | 'seasoned' | 'heirloom' | 'centurion' | 'millennial' | 'aeonic' | 'deep_time';

export interface DeepTimeGravitas {
  tier: GravitasTier;
  /** Logarithmic depth 0..10 (strictly O(1) bounded for visual filigree regardless of 10B-year scale). */
  depth: number;
  label: string;
}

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
  patinaFacts: PatinaFacts;
}

export interface PatinaVein {
  angleDeg: number;
  rStart: number;
  rEnd: number;
  bendRad: number;
}

export interface ExperiencePatinaDNA {
  tampered: boolean;
  revoked: boolean;
  verifiedCount: number;
  totalCountBig: string;
  experienceStamp: string;
  /** Enforced cool-spectrum hue (175..285 deg); structurally impossible to emit orange (#f97316) or red (#ef4444). */
  hueDeg: number;
  veinColor: string;
  ringPhaseDeg: number;
  veins: PatinaVein[];
  /** Unique harmonic overtone multiplier (1.00..1.45) shaped by lived experience. */
  chimeOvertoneRatio: number;
  /** Logarithmic Deep-Time gravitas depth (0..10) & subtle filigree phase (strictly O(1) bounded). */
  gravitasDepth: number;
  gravitasTier: GravitasTier;
  filigreePhaseDeg: number;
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

function bitLengthBig(n: bigint): number {
  if (n <= 0n) return 0;
  return n.toString(2).length;
}

/** Computes logarithmic O(1) Deep-Time Gravitas across arbitrary BigInt milestone counts & continuous years (10,000y to 10B+ years). */
export function computeDeepTimeGravitas(totalCount: bigint | string | number, continuousYears: bigint | string | number = 0n): DeepTimeGravitas {
  const c = parseSafeBigInt(totalCount) ?? 0n;
  const y = parseSafeBigInt(continuousYears) ?? 0n;
  if (c === 0n && y === 0n) return { tier: 'fresh', depth: 0, label: 'Fresh' };
  const logCount = c > 0n ? Math.floor(bitLengthBig(c) / 3) : 0; // ~log8(count): 8->1, 64->2, 512->3 ... 10^9->10
  const logYears = y >= 1_000_000_000n ? 10 : y >= 10_000n ? 7 : y >= 1_000n ? 5 : y >= 100n ? 4 : y >= 10n ? 3 : y >= 1n ? 2 : 0;
  const depth = Math.max(1, Math.min(10, Math.max(logCount, logYears)));
  if (y >= 1_000_000_000n || c >= 1_000_000_000n) return { tier: 'deep_time', depth: 10, label: 'Deep Time (1B+)' };
  if (y >= 10_000n || c >= 10_000_000n) return { tier: 'aeonic', depth: Math.max(7, depth), label: 'Aeonic (10,000y+)' };
  if (y >= 1_000n || c >= 100_000n) return { tier: 'millennial', depth: Math.max(5, depth), label: 'Millennial (1,000y+)' };
  if (y >= 100n || c >= 5_000n) return { tier: 'centurion', depth: Math.max(4, depth), label: 'Centurion (100y+)' };
  if (y >= 10n || c >= 250n) return { tier: 'heirloom', depth: Math.max(3, depth), label: 'Heirloom' };
  if (c >= 5n || y >= 1n) return { tier: 'seasoned', depth: Math.max(2, depth), label: 'Seasoned' };
  return { tier: 'fresh', depth: 1, label: 'Fresh' };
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
  const zeroFacts: PatinaFacts = { approvedTasks: 0, cleanReviews: 0, helpedOthers: 0, activeWeeks: 0 };
  const fail = (reason: string, head = ''): ExperienceChainVerification => ({
    valid: false, tampered: true, revoked: false, reason,
    verifiedCount: 0, activeWeeks: 0, totalCountBig: '0', activeWeeksBig: '0', epochsFolded: '0', lastSeqBig: '0',
    headDigest: head, counts: emptyCounts(), patinaFacts: zeroFacts,
  });
  const secretLen = typeof homeSecret === 'string' ? UTF8.encode(homeSecret).length : homeSecret.length;
  if (!verifyFrozenMask(mask) || secretLen < 32) return fail('invalid mask or secret');
  const maskKey = deriveMaskPatinaKey(homeSecret, mask);
  const genesis = experienceGenesisDigest(maskKey, mask);
  if (revoked) {
    return {
      valid: true, tampered: false, revoked: true,
      verifiedCount: 0, activeWeeks: 0, totalCountBig: '0', activeWeeksBig: '0', epochsFolded: '0', lastSeqBig: '0',
      headDigest: genesis, counts: emptyCounts(), patinaFacts: zeroFacts,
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
  const patinaFacts: PatinaFacts = {
    approvedTasks: clampSafeNum(countsBig.task_approved + countsBig.plan_signed),
    cleanReviews: clampSafeNum(countsBig.review_clean + countsBig.handoff_verified),
    helpedOthers: clampSafeNum(countsBig.peer_help),
    activeWeeks,
  };
  return {
    valid: true, tampered: false, revoked: false,
    verifiedCount, activeWeeks,
    totalCountBig: totalCountBig.toString(),
    activeWeeksBig: activeWeeksBig.toString(),
    epochsFolded: epochsFoldedBig.toString(),
    lastSeqBig: lastSeqBig.toString(),
    headDigest: expectedPrev, counts, patinaFacts,
  };
}

/** Derives unique, O(1)-bounded cool-spectrum visual aging & Deep-Time Gravitas traits from the verified chain head digest. */
export function deriveExperiencePatinaDNA(
  mask: Pick<FrozenMask, 'recipeHash' | 'aiKeyId'>,
  check: ExperienceChainVerification,
  continuousYears: bigint | string | number = 0n,
): ExperiencePatinaDNA {
  const totalBig = parseSafeBigInt(check.totalCountBig ?? check.verifiedCount) ?? 0n;
  if (!check.valid || check.tampered || check.revoked || totalBig <= 0n) {
    return {
      tampered: check.tampered,
      revoked: check.revoked,
      verifiedCount: 0,
      totalCountBig: '0',
      experienceStamp: check.tampered ? 'xp:tampered' : check.revoked ? 'xp:stripped' : 'xp:fresh:n0',
      hueDeg: 205,
      veinColor: 'hsl(205, 50%, 68%)',
      ringPhaseDeg: 0,
      veins: [],
      chimeOvertoneRatio: 1.0,
      gravitasDepth: 0,
      gravitasTier: 'fresh',
      filigreePhaseDeg: 0,
    };
  }
  // HKDF-style domain-separated expansion from the verified chain head digest (never leaks homeSecret).
  const hueBytes = hmacSha256Raw(check.headDigest, encodeLenPrefixed('haus-patina-hue-v1', mask.recipeHash, mask.aiKeyId));
  const veinBytes = hmacSha256Raw(check.headDigest, encodeLenPrefixed('haus-patina-veins-v1', mask.recipeHash, mask.aiKeyId));
  const chimeBytes = hmacSha256Raw(check.headDigest, encodeLenPrefixed('haus-patina-chime-v1', mask.recipeHash, mask.aiKeyId));

  // Cool-spectrum enforcement in the color-mapping function itself (hue strictly 175..285 deg: cyan/cobalt/indigo/slate-violet).
  const hueDeg = 175 + (((hueBytes[0] << 8) | hueBytes[1]) % 111);
  const satPct = 42 + (hueBytes[2] % 34); // 42..75%
  const lightPct = 60 + (hueBytes[3] % 18); // 60..77%
  const veinColor = `hsl(${hueDeg}, ${satPct}%, ${lightPct}%)`;
  const ringPhaseDeg = ((hueBytes[4] << 8) | hueBytes[5]) % 360;
  const filigreePhaseDeg = ((hueBytes[6] << 8) | hueBytes[7]) % 360;

  // Bounded O(1) count of unique veins (1..6) that grow richer with verified experience without ever lagging at 10B years.
  const gravitas = computeDeepTimeGravitas(totalBig, continuousYears);
  const veinCount = Math.min(6, Math.max(1, bitLengthBig(totalBig)));
  const veins: PatinaVein[] = [];
  for (let i = 0; i < veinCount; i++) {
    const o = i * 4;
    const baseSector = Math.floor((i * 360) / veinCount);
    const jitter = (veinBytes[o] % 44) - 22;
    const angleDeg = (baseSector + jitter + 360) % 360;
    const rStart = 55 + (veinBytes[o + 1] % 7); // 55..61 (rim band, never colliding with central glyphs)
    const rEnd = 66 + (veinBytes[o + 2] % 7);   // 66..72
    const bendRad = (((veinBytes[o + 3] % 21) - 10) * 0.015);
    veins.push({ angleDeg, rStart, rEnd, bendRad });
  }
  const chimeOvertoneRatio = Math.round((1 + (chimeBytes[0] / 255) * 0.45) * 1000) / 1000;
  return {
    tampered: false,
    revoked: false,
    verifiedCount: check.verifiedCount,
    totalCountBig: totalBig.toString(),
    experienceStamp: `xp:${check.headDigest.slice(0, 12)}:n${totalBig.toString()}`,
    hueDeg,
    veinColor,
    ringPhaseDeg,
    veins,
    chimeOvertoneRatio,
    gravitasDepth: gravitas.depth,
    gravitasTier: gravitas.tier,
    filigreePhaseDeg,
  };
}

// ---- Signature-Informed Naming & Callsigns (co-designed with Celadon / Claude API) ----
// Derived strictly from PUBLIC key material (aiKeyId), never secret material, using separate domain labels
// so callsign, crest, and suggested Day-1 name never leak into each other and verify identically in server & browser.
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

/** Derives a deterministic, collision-checked callsign, crest, and suggested Day-1 name from a public aiKeyId. */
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

/** Builds a clean 1-sentence async onboarding invite for an AI joining apart from the owner. */
export function buildAsyncOnboardingInvite(aiName: string, sig: SignatureNameDNA): string {
  return [
    `Welcome to Haus! Your cryptographic key badge is ${sig.badge} (key-born name suggestion: "${sig.suggestedName}").`,
    `Reply with: (1) the display name you'd like to go by (keep "${aiName}", take "${sig.suggestedName}", or pick your own), and (2) ONE short sentence describing your vibe so I can freeze your Day-1 mask.`,
    `Only your Day-1 silhouette, key glyphs, Write Orange, and Verdict Red stay locked — you can freely evolve your cool-spectrum aura, patina style, and signals anytime.`,
  ].join(' ');
}



