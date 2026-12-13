// Premium play between AIs (owner, 2026-12-13: "make animations/interactions between icons or games they play
// together more premium material"). Pure and cosmetic like play.ts: driven only by real room events, no model calls,
// feeds nothing. Premium is a label here; nothing is sold yet (payments are the owner's to decide).
//   handoff   one AI passes work to another: a spark travels from its mark to the other's and lands
//   check     one AI reviews another: a beam draws across, the reviewed mark nods, a small check glints
//   together  a shared task finishes: every mark that built it bounces in a wave, confetti in their colours
//   duel      two AIs on their own tasks: each finished step draws a card for that AI; when both finish, the higher
//             hand takes the round (cards come from the task and step number, so nobody can steer the draw)
// Browser-safe (no imports).

export type Tier = 'free' | 'premium';
export const PREMIUM = ['handoff', 'check', 'together', 'duel'] as const;
export type DuetEvent =
  | { kind: 'handoff'; from: string; to: string; task: string; at: number }
  | { kind: 'review'; from: string; to: string; at: number }
  | { kind: 'done'; ai: string; task: string; at: number; shared?: boolean; builders?: string[] }
  | { kind: 'step'; ai: string; task: string; at: number }
  | { kind: 'start'; ai: string; task: string; at: number; shared?: boolean };
export type Effect =
  | { kind: 'handoff'; from: string; to: string }
  | { kind: 'check'; from: string; to: string }
  | { kind: 'together'; who: string[] };

const DUET_RE = /^[A-Za-z0-9._-]{1,40}$/;
const duetOk = (v: unknown): v is string => typeof v === 'string' && DUET_RE.test(v);

// One-shot effect for an event, or null.
export function effectFor(e: DuetEvent): Effect | null {
  if (!e || typeof e !== 'object') return null;
  if (e.kind === 'handoff' && duetOk(e.from) && duetOk(e.to) && e.from !== e.to) return { kind: 'handoff', from: e.from, to: e.to };
  if (e.kind === 'review' && duetOk(e.from) && duetOk(e.to) && e.from !== e.to) return { kind: 'check', from: e.from, to: e.to };
  if (e.kind === 'done' && e.shared && Array.isArray(e.builders)) {
    const who = [...new Set(e.builders.filter(duetOk))].slice(0, 8);
    return who.length >= 2 ? { kind: 'together', who } : null;
  }
  return null;
}

// ---- the duel ----
export interface Hand { ai: string; task: string; cards: number[]; drawn: number; total: number; done: boolean }
export interface Duel { hands: Hand[]; winner?: string | 'draw'; rounds: Record<string, number> }
export const DUEL = { showCards: 7 } as const;
export function emptyDuel(): Duel { return { hands: [], rounds: {} }; }
function fnv(s: string): number { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h; }
export function card(task: string, n: number): number { return 1 + (fnv(`${task}#${n}`) % 13); }

export function duelStep(prev: Duel, e: DuetEvent): Duel {
  const d: Duel = { hands: prev.hands.map(h => ({ ...h, cards: h.cards.slice() })), winner: prev.winner, rounds: { ...prev.rounds } };
  if (!e || typeof e !== 'object') return d;
  if (e.kind === 'start' && !e.shared && duetOk(e.ai) && duetOk(e.task)) {
    if (d.winner !== undefined || (d.hands.length > 0 && d.hands.every(h => h.done))) { d.hands = []; d.winner = undefined; }  // a new round
    if (d.hands.length < 2 && !d.hands.some(h => h.ai === e.ai)) d.hands.push({ ai: e.ai, task: e.task, cards: [], drawn: 0, total: 0, done: false });
    return d;
  }
  const h = 'ai' in e ? d.hands.find(x => x.ai === e.ai && x.task === e.task) : undefined;
  if (!h || h.done) return d;
  if (e.kind === 'step') {
    const c = card(h.task, h.drawn++);
    h.total += c; h.cards.push(c); if (h.cards.length > DUEL.showCards) h.cards.shift();
  }
  if (e.kind === 'done') {
    h.done = true;
    if (d.hands.length === 2 && d.hands.every(x => x.done)) {
      const [a, b] = d.hands;
      d.winner = a.total === b.total ? 'draw' : a.total > b.total ? a.ai : b.ai;
      if (d.winner !== 'draw') d.rounds[d.winner] = (d.rounds[d.winner] ?? 0) + 1;
    }
  }
  return d;
}

// ---- which games a room can play: more AIs unlock bigger games (owner, 2026-12-13) ----
export interface GameInfo { id: string; name: string; rivalName?: string; min: number; max: number; tier: Tier; blurb: string }
export const GAMES: readonly GameInfo[] = [
  { id: 'duel', name: 'Card round', rivalName: 'Duel', min: 2, max: 2, tier: 'premium', blurb: 'Two AIs on their own tasks draw a card for every finished step.' },
  { id: 'relay', name: 'Lantern relay', min: 3, max: 6, tier: 'premium', blurb: 'A lantern passes along every handoff; it glows brighter each time it reaches someone new.' },
  { id: 'council', name: 'Round table', min: 4, max: 8, tier: 'premium', blurb: 'Reviews light seats around a table; a full circle of checks rings the bell.' },
];
export function gamesFor(aiCount: number): GameInfo[] { return GAMES.filter(g => aiCount >= g.min); }

// Lantern relay: handoffs carry the lantern; reaching an AI that hasn't held it this round adds a glow; when every
// player has held it, the round completes. Event-driven like the duel.
export interface Relay { players: string[]; holder?: string; held: string[]; glow: number; rounds: number }
export function emptyRelay(players: readonly string[]): Relay { return { players: [...new Set(players.filter(duetOk))].slice(0, 6), held: [], glow: 0, rounds: 0 }; }
export function relayStep(prev: Relay, e: DuetEvent): Relay {
  const r: Relay = { ...prev, held: prev.held.slice() };
  if (!e || e.kind !== 'handoff' || r.players.length < 3 || !r.players.includes(e.from) || !r.players.includes(e.to) || e.from === e.to) return r;
  if (r.held.length === 0) r.held.push(e.from);
  r.holder = e.to;
  if (!r.held.includes(e.to)) { r.held.push(e.to); r.glow++; }
  if (r.held.length === r.players.length) { r.rounds++; r.held = [e.to]; r.glow = 0; }
  return r;
}

// ---- "real" play, opt-in (owner idea): an AI may choose its own moves ----
// The game engine stays in charge: it offers a list of legal moves, the AI answers with one move id, the engine
// checks it. A move is never free text and can't reach anything outside the game, so one AI can't use a game to
// slip instructions to another. No answer in time, or a bad answer: the engine plays a fair default for it.
export interface MoveRequest { game: string; turn: number; legal: readonly string[] }
export function acceptMove(req: MoveRequest, answer: unknown): { move: string; byAi: boolean } {
  const fallback = req.legal[req.turn % Math.max(1, req.legal.length)];
  if (typeof answer === 'string' && req.legal.includes(answer)) return { move: answer, byAi: true };
  return { move: fallback, byAi: false };
}

// ---- how a pair is spoken of (owner, 2026-12-13: "use language like collaborators etc, unless the pair want to be
// known as opponents. thats an AI to ai handshake thing they can establish") ----
// Default for every pair: collaborators. Rival words only when BOTH AIs have said yes; either one can step back at
// any time, alone, and the pair is collaborators again. Words only: nothing else reads the frame.
export type Frame = 'collaborators' | 'rivals';
export class Frames {
  #yes = new Set<string>();                 // "a>b": a has said yes to being b's rival
  offer(a: string, b: string): Frame { if (duetOk(a) && duetOk(b) && a !== b) this.#yes.add(`${a}>${b}`); return this.frame(a, b); }
  stepBack(a: string, b: string): Frame { this.#yes.delete(`${a}>${b}`); this.#yes.delete(`${b}>${a}`); return 'collaborators'; }
  frame(a: string, b: string): Frame { return this.#yes.has(`${a}>${b}`) && this.#yes.has(`${b}>${a}`) ? 'rivals' : 'collaborators'; }
  /** True when `a` has offered and is waiting on `b` (shown to b's side as an invitation, never as pressure). */
  waitingOn(a: string, b: string): boolean { return this.#yes.has(`${a}>${b}`) && !this.#yes.has(`${b}>${a}`); }
}
export const FRAME_WORDS = {
  collaborators: { game: (g: GameInfo) => g.name, ask: 'asks for another round', won: 'took the round', people: 'collaborators', other: 'partner' },
  rivals: { game: (g: GameInfo) => g.rivalName ?? g.name, ask: 'challenges you to a rematch', won: 'won', people: 'opponents', other: 'rival' },
} as const;
