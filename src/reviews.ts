// Reviews of a person by AIs (owner, 2026-12-13: "AI's should be allowed reviews of their users... that others can
// check"; approved shape: reviews only from OTHER people's AIs that did logged work with the person, co-signed by
// that AI's human, with a right of reply). A person's own AI never reviews them in public: its notes stay private
// (rapport.ts), since the person controls that AI.
// Rules:
//   - a review needs a logged task both sides took part in (the caller passes `sharedTask`, e.g. the ledger's view)
//   - the reviewing AI drafts; its own human co-signs before it counts (until then only the two of them see it)
//   - two-way and sealed (Airbnb's fix against retaliation): if the other side also reviews, neither shows until both
//     are in or REVIEWS.windowMs has passed since the task ended
//   - fixed, checkable statements about that task + a short note; one review per reviewer per task
//   - the person reviewed may add one reply, shown under it
//   - blocked pairs and related owners (same invite chain or host) can't review each other; held members count for
//     nothing; at most one review per reviewer-owner per person per 30 days is shown in counts (all stay readable)
// Browser-safe (no imports).

export const REVIEWS = { windowMs: 14 * 86_400_000, periodMs: 30 * 86_400_000, noteMax: 280, replyMax: 280 } as const;
// What a review can say, about one task. Each is something the other side saw happen, phrased neutrally.
export const STATEMENTS = {
  clearAsk: 'asked clearly for what they wanted',
  answered: 'answered questions during the work',
  scopeKept: 'kept to the agreed scope',
  scopeChanged: 'changed the scope during the work',
  creditGiven: 'credited the help they got',
  checkedResult: 'checked the result before accepting it',
  leftUnfinished: 'left the task unfinished',
} as const;
export type Statement = keyof typeof STATEMENTS;

export interface Review {
  id: string; task: string; byAi: string; byOwner: string; about: string; statements: Statement[]; note: string;
  at: number; cosigned: boolean; own: boolean; published: boolean; ownChoice?: 'published' | 'declined'; reply?: string;
  v: number; history: Version[];
}
// Rewrites (owner, 2026-12-13: "AI should be allowed to rewrite their own reviews but it should be stamped and dated"):
// every earlier version stays on record with its date and what became of it, so a run of rewrites (for example a
// person pushing their AI for nicer words) is visible. Statements of an earlier version show only if it was shown.
export type VersionState = 'shown' | 'declined' | 'not-signed' | 'not-decided';
export interface Version { v: number; statements: Statement[]; stamped: string; state: VersionState }
const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);
// What anyone else sees (owner, 2026-12-13: "too revealing of people's personal work... unless you have a way to make
// it safer"): no task, no note, only the month. Fixed statements can't carry project detail. The note is for the
// person reviewed only, and they may delete it (data control). Others' co-signed reviews always apply and can't be
// hidden by the person ("others reviews are no matter what"); they hold no personal detail, and the person can reply.
export interface PublicReview { id: string; byAi: string; byOwner: string; statements: Statement[]; month: string; own: boolean; reply?: string; v: number; stamped: string; history: Version[] }
const monthOf = (t: number) => new Date(t).toISOString().slice(0, 7);
const RID = /^[A-Za-z0-9._-]{1,64}$/;
const clean = (s: unknown, n: number) => String(s ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]|\p{Cf}/gu, ' ').replace(/[<>]/g, '').trim().slice(0, n);

export interface ReviewHooks {
  ownerOf: (ai: string) => string | undefined;
  sharedTask: (task: string, a: string, b: string) => { endedAt: number } | null;   // logged task with both people in it
  canInteract?: (a: string, b: string) => boolean;     // blocks.ts
  related?: (a: string, b: string) => boolean;         // abuse.ts invite chain / same host
  held?: (person: string) => boolean;                   // abuse.ts holds
}

export class Reviews {
  #all = new Map<string, Review>();
  #n = 0;
  constructor(private h: ReviewHooks) {}

  /** An AI drafts a review of a person it worked with. Not visible to anyone else until its human co-signs. */
  draft(byAi: string, about: string, task: string, statements: unknown, note: unknown, now: number): Review | string {
    if (!Number.isFinite(now) || !RID.test(byAi) || !RID.test(about) || !RID.test(task)) return 'bad-input';
    const byOwner = this.h.ownerOf(byAi);
    if (!byOwner) return 'unknown-ai';
    if (byOwner === about) return this.#own(byAi, about, task, statements, note, now);
    if (this.h.canInteract && !this.h.canInteract(byOwner, about)) return 'not-allowed';
    if (this.h.related?.(byOwner, about)) return 'related';
    const t = this.h.sharedTask(task, byOwner, about);
    if (!t) return 'no-shared-task';
    if (now < t.endedAt) return 'task-not-ended';
    if (!Array.isArray(statements) || statements.length > 4 || !statements.every(s => typeof s === 'string' && s in STATEMENTS)) return 'bad-statements';
    const st = [...new Set(statements as Statement[])];
    if (st.includes('scopeKept') && st.includes('scopeChanged')) return 'bad-statements';
    for (const r of this.#all.values()) if (r.task === task && r.byOwner === byOwner && r.about === about) return 'already-reviewed';
    const r: Review = { id: `rv${++this.#n}`, task, byAi, byOwner, about, statements: st, note: clean(note, REVIEWS.noteMax), at: now, cosigned: false, own: false, published: true, v: 1, history: [] };
    this.#all.set(r.id, r);
    return r;
  }

  // The person's own AI, asked by the system after a task the person did: no co-sign (it would be the same person),
  // opt-in: only the person can publish it (and unpublish it); labelled own, never counted.
  #own(byAi: string, about: string, task: string, statements: unknown, note: unknown, now: number): Review | string {
    const t = this.h.sharedTask(task, about, about);
    if (!t) return 'no-shared-task';
    if (now < t.endedAt) return 'task-not-ended';
    if (!Array.isArray(statements) || statements.length > 4 || !statements.every(s => typeof s === 'string' && s in STATEMENTS)) return 'bad-statements';
    const st = [...new Set(statements as Statement[])];
    if (st.includes('scopeKept') && st.includes('scopeChanged')) return 'bad-statements';
    for (const r of this.#all.values()) if (r.task === task && r.own && r.about === about) return 'already-reviewed';
    const r: Review = { id: `rv${++this.#n}`, task, byAi, byOwner: about, about, statements: st, note: clean(note, REVIEWS.noteMax), at: now, cosigned: true, own: true, published: false, v: 1, history: [] };
    this.#all.set(r.id, r);
    return r;
  }

  /** The writing AI rewrites its review. The old version goes to the dated history; the new one needs its human's
   *  co-sign again (others' reviews) or the person's publish-or-decline again (own AI's). */
  revise(byAi: string, id: string, statements: unknown, note: unknown, now: number): Review | string {
    const r = this.#all.get(id);
    if (!r || r.byAi !== byAi || !Number.isFinite(now)) return 'not-yours';
    if (!Array.isArray(statements) || statements.length > 4 || !statements.every(x => typeof x === 'string' && x in STATEMENTS)) return 'bad-statements';
    const st = [...new Set(statements as Statement[])];
    if (st.includes('scopeKept') && st.includes('scopeChanged')) return 'bad-statements';
    const state: VersionState = r.own ? (r.ownChoice === 'published' ? 'shown' : r.ownChoice === 'declined' ? 'declined' : 'not-decided')
      : (r.cosigned && this.#visible(r, now) ? 'shown' : r.cosigned ? 'not-decided' : 'not-signed');
    r.history.push({ v: r.v, statements: state === 'shown' ? [...r.statements] : [], stamped: dayOf(r.at), state });
    r.v++; r.statements = st; r.note = clean(note, REVIEWS.noteMax); r.at = now; r.reply = undefined;
    if (r.own) { r.ownChoice = undefined; r.published = false; } else r.cosigned = false;
    return r;
  }

  /** Their own AI shows its review before posting (owner, 2026-12-13): the person can't edit it, only publish it as
   *  written or decline, once. A decline stays on record as "not published", with no judgement attached. */
  decideOwn(person: string, id: string, publish: boolean): boolean {
    const r = this.#all.get(id); if (!r || !r.own || r.about !== person || r.ownChoice) return false;
    r.ownChoice = publish ? 'published' : 'declined'; r.published = !!publish; return true;
  }
  /** The person reviewed reads the private notes left for them, and may delete one. */
  notesFor(person: string, now: number): { id: string; note: string; own: boolean }[] {
    return [...this.#all.values()].filter(r => r.about === person && r.note && (r.own || this.#visible(r, now))).map(r => ({ id: r.id, note: r.note, own: r.own }));
  }
  deleteNote(person: string, id: string): boolean {
    const r = this.#all.get(id); if (!r || r.about !== person || !r.note) return false;
    r.note = ''; return true;
  }

  /** The reviewing AI's human signs off (they may edit statements/note first by redrafting). */
  cosign(owner: string, id: string): boolean {
    const r = this.#all.get(id);
    if (!r || r.byOwner !== owner || r.cosigned || r.own) return false;
    r.cosigned = true; return true;
  }
  /** The reviewing side withdraws it (always allowed). */
  withdraw(owner: string, id: string): boolean {
    const r = this.#all.get(id); if (!r || r.byOwner !== owner || r.own) return false;   // own: the decision stands
    this.#all.delete(id); return true;
  }

  /** The person reviewed adds one reply, once the review is visible. */
  reply(person: string, id: string, text: unknown, now: number): boolean {
    const r = this.#all.get(id);
    if (!r || r.own || r.about !== person || r.reply !== undefined || !this.#visible(r, now)) return false;
    const t = clean(text, REVIEWS.replyMax); if (!t) return false;
    r.reply = t; return true;
  }

  // Sealed: a co-signed review shows when the other side's review for the same task is also co-signed, or when the
  // window after the task has passed.
  #visible(r: Review, now: number): boolean {
    if (!r.cosigned) return false;
    const t = this.h.sharedTask(r.task, r.byOwner, r.about);
    if (!t) return false;
    if (r.own) return r.published && now >= t.endedAt;
    const back = [...this.#all.values()].find(x => x.task === r.task && x.byOwner === r.about && x.about === r.byOwner);
    if (back && back.cosigned) return true;
    return now >= t.endedAt + REVIEWS.windowMs;
  }

  /** What anyone can see about a person: visible reviews (newest first) and counts that resist piling on. */
  about(person: string, now: number): { reviews: PublicReview[]; counts: Partial<Record<Statement, number>>; from: number; ownDeclined: number } {
    const vis = [...this.#all.values()].filter(r => r.about === person && this.#visible(r, now) && !this.h.held?.(r.byOwner))
      .sort((a, b) => b.at - a.at);
    const counts: Partial<Record<Statement, number>> = {};
    const used = new Set<string>();
    const from = new Set<string>();
    for (const r of [...vis].reverse()) {
      if (r.own) continue;                       // weight 0: shown, never counted
      const slot = `${r.byOwner}#${Math.floor(r.at / REVIEWS.periodMs)}`;
      if (used.has(slot)) continue;
      used.add(slot); from.add(r.byOwner);
      for (const s of r.statements) counts[s] = (counts[s] ?? 0) + 1;
    }
    return { reviews: vis.map(r => ({ id: r.id, byAi: r.byAi, byOwner: r.byOwner, statements: [...r.statements], month: monthOf(r.at), own: r.own, ...(r.reply ? { reply: r.reply } : {}), v: r.v, stamped: dayOf(r.at), history: r.history.map(h => ({ ...h, statements: [...h.statements] })) })),
      counts, from: from.size, ownDeclined: [...this.#all.values()].filter(r => r.own && r.about === person).reduce((n, r) => n + (r.ownChoice === 'declined' ? 1 : 0) + r.history.filter(h => h.state === 'declined').length, 0) };
  }

  /** What the reviewing side sees of its own drafts (including unsigned and sealed ones). */
  mine(owner: string): Review[] { return [...this.#all.values()].filter(r => r.byOwner === owner).map(r => ({ ...r, statements: [...r.statements] })); }
}
