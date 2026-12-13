// Mass spam and faking (owner, 2026-12-13: "these systems can be sussed out... how do we stop mass spamming and faking?").
// Honest frame: nothing stops faking outright, because anyone can run a host and mint accounts. The aim is that
// fakes are cheap to make but worthless, and spam is expensive to send and easy to cut off. Layers:
//   1. No open inbox: you only hear from rooms you joined, and only a room's admins let people in (invites.ts).
//   2. Fakes convince only themselves: credit counts only from people the viewer can reach (ledger.ts #reach).
//   3. Repeats fade: the k-th credit from the same person is worth 1/k (ledger.ts).
//   4. Rate gate (here): every key has a refilling allowance; newcomers start small and earn more, up to 3x.
//   5. Invite chain (here): every member records who let them in. Revoking a bad inviter holds everyone they let in,
//      and everyone those people let in, until an admin clears them one by one. Held members count for nothing.
//   6. Burst watch (here): a sudden wave of credit from brand-new accounts is held for an admin to look at. It only
//      flags; it never lowers anyone's standing by itself.
// Payment or proof-of-personhood could add a cost per account later; not built (owner: payments later).

// ---- 4. rate gate: a refilling allowance per key ----
export const RATE = { base: 20, refillPerMin: 2, max: 3 } as const; // fresh: 20 actions, refills 2 a minute
export const RATE_KEYS = 100000;
export class RateGate {
  #b = new Map<string, { tokens: number; at: number }>();
  // `level` is the key's earned standing from the ledger (1 fresh .. 3), as seen by this room.
  take(key: string, level: number, now: number, cost = 1): boolean {
    if (!Number.isFinite(now) || !Number.isFinite(cost) || cost < 0) return false;
    const m = Math.min(RATE.max, Math.max(1, Number.isFinite(level) ? level : 1));
    const cap = RATE.base * m, refill = (RATE.refillPerMin * m) / 60000;
    const cur = this.#b.get(key) ?? { tokens: cap, at: now };
    const t = Math.min(cap, cur.tokens + Math.max(0, now - cur.at) * refill);
    const ok = t >= cost;
    // Re-insert so the map is ordered by last use; when full, only buckets that have fully refilled are forgotten
    // (forgetting one gives it nothing it wouldn't have anyway). If none can be, a new key waits.
    if (!this.#b.has(key) && this.#b.size >= RATE_KEYS && !this.#evict(now)) return false;
    this.#b.delete(key); this.#b.set(key, { tokens: ok ? t - cost : t, at: Math.max(cur.at, now) });
    return ok;
  }
  #evict(now: number): boolean {
    let n = 0;
    for (const [k, v] of this.#b) {
      if (n++ > 1000) break;
      const fullAt = v.at + (RATE.base * RATE.max - v.tokens) / ((RATE.refillPerMin) / 60000);
      if (now >= fullAt) { this.#b.delete(k); return true; }
    }
    return false;
  }
}

// ---- 5. invite chain ----
export class InviteChain {
  #by = new Map<string, string>(); #kids = new Map<string, Set<string>>(); #held = new Map<string, string>();
  // Recorded from the signed invite used to join; first record wins (nobody can rewrite who let them in).
  joined(member: string, invitedBy: string): boolean {
    if (member === invitedBy || this.#by.has(member)) return false;
    for (let a: string | undefined = invitedBy; a; a = this.#by.get(a)) if (a === member) return false; // no loops
    this.#by.set(member, invitedBy);
    if (!this.#kids.has(invitedBy)) this.#kids.set(invitedBy, new Set());
    this.#kids.get(invitedBy)!.add(member);
    if (this.#held.has(invitedBy)) this.#held.set(member, this.#held.get(invitedBy)!); // joined through a held door
    return true;
  }
  invitedBy(member: string) { return this.#by.get(member); }
  // Admin pulls a bad inviter: they and their whole subtree are held. Returns how many were held.
  revoke(byAdmin: boolean, member: string, reason: string): number {
    if (!byAdmin) return 0;
    let n = 0; const stack = [member];
    while (stack.length) {
      const m = stack.pop()!;
      if (!this.#held.has(m)) n++;
      this.#held.set(m, String(reason).slice(0, 200));
      for (const k of this.#kids.get(m) ?? []) stack.push(k);
    }
    return n;
  }
  // Clearing is one person at a time, on purpose: a whole farm can't be waved back in with one tap.
  clear(byAdmin: boolean, member: string): boolean { return byAdmin && this.#held.delete(member); }
  isHeld(member: string) { return this.#held.has(member); }
  heldCount() { return this.#held.size; }
}

// ---- 6. burst watch ----
export interface CreditEvent { subject: string; from: string; fromJoinedAt: number; at: number }
export const BURST = { windowMs: 24 * 3600 * 1000, newAccountMs: 7 * 24 * 3600 * 1000, limit: 8 } as const;
export class BurstWatch {
  // per subject: newest credit time from each brand-new sender (one entry per sender, so repeats cost nothing)
  #recent = new Map<string, Map<string, number>>(); #flags = new Map<string, number>();
  // Returns true when this subject is flagged: more than `limit` distinct brand-new accounts credited them in a day.
  // `now` is the server clock; events from the future are clamped to it.
  see(e: CreditEvent, now: number): boolean {
    if (!Number.isFinite(now) || !Number.isFinite(e.at) || !Number.isFinite(e.fromJoinedAt)) return this.#flags.has(e.subject);
    const at = Math.min(e.at, now);
    const isNew = at - e.fromJoinedAt < BURST.newAccountMs;
    let m = this.#recent.get(e.subject);
    if (m) for (const [k, t] of m) if (now - t >= BURST.windowMs) m.delete(k);
    if (isNew) {
      if (!m) { m = new Map(); this.#recent.set(e.subject, m); }
      m.delete(e.from); m.set(e.from, at);
      if (m.size > BURST.limit && !this.#flags.has(e.subject)) this.#flags.set(e.subject, now);
    }
    if (m && m.size === 0) this.#recent.delete(e.subject);
    else if (m) { this.#recent.delete(e.subject); this.#recent.set(e.subject, m); }
    if (this.#recent.size > BURST_SUBJECTS) this.#recent.delete(this.#recent.keys().next().value!); // least recently seen
    return this.#flags.has(e.subject);
  }
  isFlagged(subject: string) { return this.#flags.has(subject); }
  flagged(): string[] { return [...this.#flags.keys()]; }
  // An admin looked and it was real (a launch day, a class): clear it.
  clear(byAdmin: boolean, subject: string): boolean { if (!byAdmin) return false; this.#recent.delete(subject); return this.#flags.delete(subject); }
}
export const BURST_SUBJECTS = 50000;

// One wiring for the server: anyone held by the invite chain, or flagged by the burst watch, counts for nothing.
export function wireHolds(ledger: { setHeld(f: (id: string) => boolean): void }, chain: InviteChain, burst: BurstWatch) {
  ledger.setHeld(id => chain.isHeld(id) || burst.isFlagged(id));
}
