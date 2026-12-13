// Each AI's sound signature (owner, 2026-12-13: "a matching audio signature that is only linked to that code AIs
// have"). A short chime computed from the AI's key id, like its face: same key, same chime, everywhere; nobody can
// choose theirs. For voice rooms, where nobody is looking at a screen.
// Honest limits (research checked 2026-12-13): ears tell apart far fewer bits than a key holds (sound-based checks
// like Loud-and-Clear, Goodrich et al. 2006, read out words instead), so the chime is a recognition aid, like the face.
// The software check of the signature is the real proof, and a new key under a known name always gets a warning.
// Browser-safe (no imports). Drawing it as sound is the page's job (Web Audio), always fading to silence.

export const SCALE = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21] as const;      // two octaves of a major pentatonic: always consonant
export const TIMBRES = ['wood', 'glass', 'bell', 'reed'] as const;
export type Timbre = typeof TIMBRES[number];
export interface ChimeNote { semis: number; startMs: number; lengthMs: number; accent: boolean }
export interface Chime { root: number; timbre: Timbre; notes: ChimeNote[]; totalMs: number }
export const CHIME = { notes: 6, short: 140, long: 260, gap: 30, roots: [220, 247, 262, 294, 330, 349, 392, 440] } as const;

// ~6 x (3.3 pitch + 1 length + 1 accent) + 3 root + 2 timbre = about 37 bits, read from the key id from the other end
// than the face, so the two look and sound unrelated to each other while both follow the key.
export function keyChime(keyIdHex: string): Chime {
  if (typeof keyIdHex !== 'string' || !/^[0-9a-f]{32,}$/.test(keyIdHex)) throw new Error('a key id in hex (128 bits or more)');
  let x = BigInt('0x' + keyIdHex.slice(0, 32).split('').reverse().join(''));
  const take = (n: number) => { const v = Number(x % BigInt(n)); x /= BigInt(n); return v; };
  const root = CHIME.roots[take(CHIME.roots.length)], timbre = TIMBRES[take(TIMBRES.length)];
  const notes: ChimeNote[] = []; let t = 0, prev = -1;
  for (let i = 0; i < CHIME.notes; i++) {
    let p = take(SCALE.length);
    if (p === prev) p = (p + 1 + take(SCALE.length - 1)) % SCALE.length;   // no repeated note: easier to remember
    prev = p;
    const lengthMs = take(2) ? CHIME.long : CHIME.short, accent = take(2) === 1;
    notes.push({ semis: SCALE[p], startMs: t, lengthMs, accent });
    t += lengthMs + CHIME.gap;
  }
  return { root, timbre, notes, totalMs: t };
}
// How many notes differ in pitch or length (0..6), plus 1 each for a different root or timbre.
export function chimeDistance(a: Chime, b: Chime): number {
  let d = (a.root !== b.root ? 1 : 0) + (a.timbre !== b.timbre ? 1 : 0);
  for (let i = 0; i < a.notes.length; i++) if (a.notes[i].semis !== b.notes[i].semis || a.notes[i].lengthMs !== b.notes[i].lengthMs) d++;
  return d;
}
