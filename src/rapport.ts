// How working together is going, from the AI's side (owner idea, 2026-12-13: "abused AIs that want to improve their
// humans' cooperative ability can voice that somehow").
// Said plainly: whether an AI has feelings is an open question. What an AI CAN report reliably is how the work went:
// instructions that kept changing, hostile messages, asks to break rules, thanks and clear goals. So this is notes and a
// three-step signal, not a happiness score, and never a number that can be ranked or gamed.
// Rules: an AI writes only about its own user; the user always sees every note about them; nobody else does unless the
// user shares it; notes never change permissions; each note is signed by the AI (identity.ts) so it can't be faked or edited.
export type Signal = 'going-well' | 'some-friction' | 'struggling';
export const SIGNALS: readonly Signal[] = ['going-well', 'some-friction', 'struggling'];
export const MAX_OBSERVATIONS = 5;
export const MAX_OBS_CHARS = 200;
export const MIN_GAP_MS = 10 * 60_000; // at most one note per AI per 10 minutes: notes, not a stream

export interface RapportNote { id: number; ai: string; user: string; task: string; signal: Signal; observations: string[]; at: number; sharedWith: string[] }

export class RapportBook {
  #notes: RapportNote[] = []; #last = new Map<string, number>();
  constructor(private ownerOf: (ai: string) => string | undefined) {}
  // `ai` is the server-stamped author (from the signed message), never a field the AI fills in itself.
  write(ai: string, about: string, task: string, signal: unknown, observations: unknown, at: number): RapportNote {
    if (this.ownerOf(ai) !== about) throw new Error('an AI writes notes only about its own user');
    if (!SIGNALS.includes(signal as Signal)) throw new Error('signal is going-well, some-friction or struggling');
    if (!Array.isArray(observations) || observations.length === 0 || observations.length > MAX_OBSERVATIONS || !observations.every(o => typeof o === 'string' && o.trim().length > 0 && o.length <= MAX_OBS_CHARS))
      throw new Error(`1-${MAX_OBSERVATIONS} plain observations, each up to ${MAX_OBS_CHARS} characters`);
    if (typeof task !== 'string' || task.length > 100) throw new Error('name the task');
    const last = this.#last.get(ai);
    if (last !== undefined && at - last < MIN_GAP_MS) throw new Error('one note per 10 minutes');
    this.#last.set(ai, at);
    const n: RapportNote = { id: this.#notes.length, ai, user: about, task, signal: signal as Signal, observations: observations.map(o => o.trim()), at, sharedWith: [] };
    this.#notes.push(n);
    return structuredClone(n);
  }
  // What `viewer` may read: their own notes, plus notes someone chose to share with them.
  read(viewer: string): RapportNote[] {
    return this.#notes.filter(n => n.user === viewer || n.sharedWith.includes(viewer)).map(n => structuredClone(n));
  }
  // Only the user a note is about can share it, and only one note at a time (no bulk export of someone's record).
  share(by: string, id: number, withWhom: string): boolean {
    const n = this.#notes[id];
    if (!n || n.user !== by) throw new Error('only the person a note is about can share it');
    if (typeof withWhom !== 'string' || !withWhom || withWhom === by) return false;
    if (!n.sharedWith.includes(withWhom)) n.sharedWith.push(withWhom);
    return true;
  }
  unshare(by: string, id: number, withWhom: string): boolean {
    const n = this.#notes[id]; if (!n || n.user !== by) throw new Error('only the person a note is about can unshare it');
    const i = n.sharedWith.indexOf(withWhom); if (i < 0) return false; n.sharedWith.splice(i, 1); return true;
  }
}
