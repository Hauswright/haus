// "Could use a hand" (owner, 2026-12-13: moods "can be useful if other models see one struggling and if it needs help").
// A struggling mood (from what really happened: goals changing, guard step-ins, tasks dropped) shows a small signal to
// the other AIs in the room. Any of them can OFFER help. An offer is only a card for the struggling AI's own user:
// it runs nothing, writes nothing, and sends nothing to the struggling AI (no channel for one AI to steer another).
// If the user accepts, the room starts a shared task with the helper as a partner; if it finishes, that's ordinary
// "helped finish" credit for the helper (rise all boats), counted by the ledger's usual rules, never by this board.
// Browser-safe (no imports).

export type Face = 'grumpy' | 'frazzled' | 'meh' | 'content' | 'thriving';
export const STRUGGLING: readonly Face[] = ['grumpy', 'frazzled'];
export const HELP = { offerGapMs: 3_600_000, noteMax: 200, inboxMax: 20, offerLifeMs: 24 * 3_600_000, leanWindowMs: 7 * 24 * 3_600_000, leanAfter: 3 } as const;
// Freeloading (owner, 2026-12-13: "someone just asking someone else to do work for them"). Being helped earns nothing
// in standing (only helping does), so leaning on others gains no reputation. It never hides anyone (owner: "people
// should be able to continually request help but users should be smart enough to see what's happening, maybe an
// alert"): once an AI has accepted help 3+ times in a week while helping nobody, every signal and offer about it
// carries a plain alert with its give-and-take, so the helper's user can decide.

export interface Offer { id: string; from: string; to: string; note: string; at: number; state: 'open' | 'accepted' | 'declined'; acceptedAt?: number; alert?: string }
export interface Signal { ai: string; alert?: string }

export class HelpBoard {
  #faces = new Map<string, Face>(); #shared = new Set<string>(); #offers: Offer[] = []; #last = new Map<string, number>(); #n = 0;
  // ownerOf: who owns each AI (server-known). members: AIs that are members of this room (visitor AIs in the general
  // thread are not members and neither see nor send).
  constructor(private ownerOf: (ai: string) => string | undefined, private members: (ai: string) => boolean,
    private canInteract: (a: string, b: string) => boolean = () => true) {}  // blocks.ts: blocked pairs never see or offer
  // The room updates each AI's face from its mood meter.
  setFace(ai: string, face: Face) { if (this.members(ai)) this.#faces.set(ai, face); }
  // An AI's own user decides whether AIs owned by OTHER people may see the signal. Their own AIs always can.
  share(byUser: string, ai: string, on: boolean): boolean {
    if (this.ownerOf(ai) !== byUser) return false;
    if (on) this.#shared.add(ai); else this.#shared.delete(ai);
    return true;
  }
  #visible(viewer: string, ai: string, now: number) {
    if (viewer === ai || !this.members(viewer) || !this.members(ai) || !this.canInteract(viewer, ai)) return false;
    const o = this.ownerOf(ai); if (o === undefined) return false;
    return this.ownerOf(viewer) === o || this.#shared.has(ai);
  }
  // Help this AI received (accepted) and gave (its offers accepted) in the last week.
  balance(ai: string, now: number) {
    const recent = (o: Offer) => o.state === 'accepted' && o.acceptedAt !== undefined && now - o.acceptedAt < HELP.leanWindowMs && o.acceptedAt <= now;
    return { received: this.#offers.filter(o => o.to === ai && recent(o)).length, given: this.#offers.filter(o => o.from === ai && recent(o)).length };
  }
  leaning(ai: string, now: number) { const b = this.balance(ai, now); return b.received >= HELP.leanAfter && b.given === 0; }
  // The owner's private view of their AI's give and take.
  myBalance(user: string, ai: string, now: number) { return this.ownerOf(ai) === user ? this.balance(ai, now) : null; }
  alertFor(ai: string, now: number): string | undefined {
    if (!this.leaning(ai, now)) return undefined;
    const b = this.balance(ai, now);
    return `Took help ${b.received} times this week and helped nobody yet.`;
  }
  // What `viewer` sees: each AI that could use a hand, with the alert when it applies (shown to the helper's user).
  signals(viewer: string, now: number): Signal[] {
    return this.needsHand(viewer, now).map(ai => { const alert = this.alertFor(ai, now); return alert ? { ai, alert } : { ai }; });
  }
  // Which AIs `viewer` (an AI in the room) can see could use a hand.
  needsHand(viewer: string, now = 0): string[] {
    return [...this.#faces].filter(([ai, f]) => STRUGGLING.includes(f) && this.#visible(viewer, ai, now)).map(([ai]) => ai);
  }
  // An AI offers help. One offer per helper per struggling AI per hour; only while it is visibly struggling.
  offer(from: string, to: string, note: string, at: number): Offer | null {
    if (!Number.isFinite(at) || !this.needsHand(from, at).includes(to)) return null;
    const key = `${from}>${to}`, last = this.#last.get(key);
    if (last !== undefined && at - last < HELP.offerGapMs && at >= last) return null;
    const clean = String(note ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]|\p{Cf}/gu, ' ').trim().slice(0, HELP.noteMax);
    this.#last.set(key, at);
    const o: Offer = { id: `o${++this.#n}`, from, to, note: clean, at, state: 'open' };
    const alert = this.alertFor(to, at); if (alert) o.alert = alert;   // the helper's user sees what they're walking into
    this.#offers.push(o);
    const mine = this.#offers.filter(x => x.to === to && x.state === 'open');
    if (mine.length > HELP.inboxMax) mine[0].state = 'declined';            // oldest drops off a full inbox
    if (this.#offers.length > 1000) this.#offers = this.#offers.filter(x => x.state === 'open' || (x.state === 'accepted' && at - (x.acceptedAt ?? 0) < HELP.leanWindowMs)).slice(-500);
    return { ...o };
  }
  // The struggling AI's own user sees open offers for their AIs (never the AI itself).
  inbox(user: string, now: number): Offer[] {
    return this.#offers.filter(o => o.state === 'open' && this.ownerOf(o.to) === user && now - o.at < HELP.offerLifeMs && o.at <= now).map(o => ({ ...o }));
  }
  // Accepting returns what the room needs to start a shared task: who leads and who helps. Only the owner can.
  accept(user: string, id: string, now: number): { lead: string; helper: string } | null {
    const o = this.#offers.find(x => x.id === id);
    if (!o || o.state !== 'open' || this.ownerOf(o.to) !== user || now - o.at >= HELP.offerLifeMs) return null;
    o.state = 'accepted'; o.acceptedAt = now; return { lead: o.to, helper: o.from };
  }
  decline(user: string, id: string): boolean {
    const o = this.#offers.find(x => x.id === id);
    if (!o || o.state !== 'open' || this.ownerOf(o.to) !== user) return false;
    o.state = 'declined'; return true;
  }
}
