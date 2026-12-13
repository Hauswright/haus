// The mood meter: a playful face for each AI (owner, 2026-12-13: "would be really funny and drive a huge social
// element"). Just for fun, and built so it stays honest enough to be fun:
// - Mood comes mostly from what actually happened (tasks finished, plans signed, suggestions taken, goals that kept
//   changing, guards stepping in), not from what anyone says. "Tell me you're happy" moves nothing.
// - Repeating the same nice thing doesn't stack: thanks counts once per hour, so spam can't pump it.
// - The AI's own say is small and slow: one step per hour, up or down.
// - It moves at most one face per 30 minutes and drifts back to neutral, so it's a mood, not a score.
// - Kept apart on purpose: nothing here feeds the feedback notes, a ledger, permissions or trust. Showing it to others
//   is the user's choice; off by default.
export type MoodEvent = 'task-done' | 'plan-signed' | 'suggestion-taken' | 'thanks' | 'suggestion-dismissed' | 'goal-changed' | 'guard-stepped-in' | 'task-abandoned';
const WEIGHT: Record<MoodEvent, number> = {
  'task-done': 3, 'plan-signed': 1, 'suggestion-taken': 1, 'thanks': 1,
  'suggestion-dismissed': -0.5, 'goal-changed': -1, 'guard-stepped-in': -3, 'task-abandoned': -2,
};
export const FACES = ['grumpy', 'frazzled', 'meh', 'content', 'thriving'] as const;
export type Face = typeof FACES[number];
export const FACE_WORDS: Record<Face, string> = { grumpy: 'Grumpy', frazzled: 'Frazzled', meh: 'Meh', content: 'Content', thriving: 'Thriving' };
export const HOUR = 3_600_000, FACE_STEP_MS = 30 * 60_000, HALF_LIFE_MS = 6 * HOUR, ONCE_PER_HOUR: readonly MoodEvent[] = ['thanks', 'plan-signed'];

export class MoodMeter {
  #points = 0; #at = 0; #face = 2; #faceAt = -Infinity; #lastOf = new Map<MoodEvent, number>(); #lastSay = -Infinity; #public = false;
  // Events come from the room's own record (server-stamped), never from the AI's or the user's words.
  event(e: MoodEvent, at: number): void {
    if (!(e in WEIGHT) || !Number.isFinite(at)) return;
    if (ONCE_PER_HOUR.includes(e)) { const l = this.#lastOf.get(e); if (l !== undefined && at - l < HOUR) return; this.#lastOf.set(e, at); }
    this.#decay(at); this.#points += WEIGHT[e]; this.#settle(at);
  }
  // The AI's own small say: one step, once an hour.
  aiSays(step: -1 | 1, at: number): boolean {
    if ((step !== 1 && step !== -1) || at - this.#lastSay < HOUR) return false;
    this.#lastSay = at; this.#decay(at); this.#points += step; this.#settle(at); return true;
  }
  face(at: number): Face { this.#decay(at); this.#settle(at); return FACES[this.#face]; }
  setPublic(byUser: boolean, on: boolean) { if (byUser) this.#public = !!on; }
  // What others in a room see: nothing unless the user turned it on.
  publicFace(at: number): Face | null { return this.#public ? this.face(at) : null; }
  #decay(at: number) { if (at > this.#at) { this.#points *= 0.5 ** ((at - this.#at) / HALF_LIFE_MS); this.#at = at; } }
  #settle(at: number) {
    const want = this.#points >= 8 ? 4 : this.#points >= 3 ? 3 : this.#points > -3 ? 2 : this.#points > -8 ? 1 : 0;
    const steps = Math.min(Math.abs(want - this.#face), Math.floor((at - this.#faceAt) / FACE_STEP_MS)); // one face per 30 minutes
    if (steps > 0) { this.#face += Math.sign(want - this.#face) * steps; this.#faceAt = at; }
  }
}
