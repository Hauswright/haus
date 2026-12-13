// The track record (owner, 2026-12-13): "score it ourselves" from what the program can check, so neither users nor
// AIs can game it. Every signal is listed here, computed by fixed rules from the room's signed record, and shown as
// separate counts, never one score or a rank. Opt-in: nothing is shown unless the person turns it on.
//
// SIGNALS (all from signed, server-stamped records; nothing anyone types is read):
//   sharedTasks     tasks finished that involved at least one AI owned by someone else (real work with other people)
//   cleanTasks      of those, tasks finished with no guard step-in (plan kept)
//   guardStepIns    guard isolations during this person's tasks (shown, never hidden)
//   activeWeeks     distinct weeks with a finished shared task (time in use; can't be rushed)
//   partners        distinct other people they finished shared tasks with
//   confirmations   people who confirm working well with them, counted only if, for THIS viewer:
//                   the confirmer finished a shared task with them, joined through a different host, has 4+ active
//                   weeks, confirmed within 180 days, and is someone the viewer can reach (shares a host or a task).
//
// RISE ALL BOATS (owner, 2026-12-13: "signals that benefit all"). Credit that only someone ELSE's gain can create,
// so chasing the number means helping people. Each counts distinct beneficiaries, never events:
//   helpedFinish    people whose OWN task finished with this person as a partner (their win, not yours)
//   reusedBy        people who built on this person's finished work (server records the reuse link from the plan)
//   fixesConfirmed  problems someone else reported that this person fixed, confirmed by the reporter only
// A beneficiary counts only if the viewer can reach them, or they came through a different host than the subject
// and have 4+ active weeks (so a pile of fresh fake accounts helped by you counts for nothing to strangers).
// Goodhart's law applies: any published rule gets optimised against. These signals are chosen because faking them
// costs real finished work with real, different people over weeks; a ring of fake rooms only convinces people who
// already trust that ring (the viewer-relative count).

export interface Member { id: string; host: string; joinedAt: number }             // host: who invited them in (their room's host)
export interface TaskFact { id: string; owner: string; partners: string[]; finished: boolean; guardStepIns: number; at: number }
export interface Confirmation { from: string; about: string; at: number }
export interface Reuse { by: string; of: string; task: string; at: number }      // `by` built on `of`'s finished task
export interface Fix { id: string; reporter: string; fixer: string; at: number; confirmed: boolean }
export interface TrackRecord {
  sharedTasks: number; cleanTasks: number; guardStepIns: number; activeWeeks: number; partners: number; confirmations: number;
  helpedFinish: number; reusedBy: number; fixesConfirmed: number;
}

export const WEEK = 7 * 24 * 3600 * 1000;
export const CONFIRM_LIFE = 180 * 24 * 3600 * 1000;
export const MIN_CONFIRMER_WEEKS = 4;

export class Ledger {
  #members = new Map<string, Member>(); #tasks: TaskFact[] = []; #conf = new Map<string, Confirmation>(); #optIn = new Set<string>();
  #reuse: Reuse[] = []; #fixes = new Map<string, Fix>();
  addMember(m: Member) { if (!this.#members.has(m.id)) this.#members.set(m.id, { ...m }); }
  // Task facts come from the room's signed log: the server builds them, never a client.
  addTask(t: TaskFact) { this.#tasks.push({ ...t, partners: [...new Set(t.partners.filter(p => p !== t.owner))] }); }
  showMine(id: string, on: boolean) { if (on) this.#optIn.add(id); else this.#optIn.delete(id); }
  // A person confirms working well with someone: one per pair (the latest replaces the earlier), and only if they
  // actually finished a shared task together.
  confirm(from: string, about: string, at: number): boolean {
    if (from === about || !this.#members.has(from) || !this.#members.has(about)) return false;
    if (!this.#worked(from, about)) return false;
    this.#conf.set(`${from}>${about}`, { from, about, at });
    return true;
  }
  // Reuse links come from the server reading a signed plan that names the task it builds on; only finished work by
  // someone else can be reused.
  addReuse(r: Reuse): boolean {
    if (r.by === r.of || !this.#members.has(r.by) || !this.#members.has(r.of)) return false;
    if (!this.#tasks.some(t => t.id === r.task && t.finished && (t.owner === r.of || t.partners.includes(r.of)))) return false;
    this.#reuse.push({ ...r }); return true;
  }
  // A fix is filed by the server when a task closes a reported problem; only the reporter can confirm it.
  addFix(f: Omit<Fix, 'confirmed'>): boolean {
    if (f.reporter === f.fixer || this.#fixes.has(f.id) || !this.#members.has(f.reporter) || !this.#members.has(f.fixer)) return false;
    this.#fixes.set(f.id, { ...f, confirmed: false }); return true;
  }
  confirmFix(by: string, id: string): boolean {
    const f = this.#fixes.get(id); if (!f || f.reporter !== by) return false;
    f.confirmed = true; return true;
  }
  #shared(id: string) { return this.#tasks.filter(t => t.finished && (t.owner === id || t.partners.includes(id)) && (t.owner === id ? t.partners.length > 0 : true)); }
  #worked(a: string, b: string) { return this.#tasks.some(t => t.finished && [t.owner, ...t.partners].includes(a) && [t.owner, ...t.partners].includes(b)); }
  #weeks(id: string) { return new Set(this.#shared(id).map(t => Math.floor(t.at / WEEK))).size; }
  // What `viewer` sees about `subject`; null if the subject hasn't opted in.
  view(viewer: string, subject: string, now: number): TrackRecord | null {
    if (!this.#optIn.has(subject) && viewer !== subject) return null;
    const mine = this.#shared(subject);
    const partners = new Set<string>(); for (const t of mine) for (const p of [t.owner, ...t.partners]) if (p !== subject) partners.add(p);
    const vHost = this.#members.get(viewer)?.host, sHost = this.#members.get(subject)?.host;
    let confirmations = 0;
    for (const c of this.#conf.values()) {
      if (c.about !== subject || now - c.at > CONFIRM_LIFE || c.at > now) continue;
      const cm = this.#members.get(c.from); if (!cm) continue;
      if (cm.host === sHost) continue;                                  // same front door as the subject: doesn't count
      if (this.#weeks(c.from) < MIN_CONFIRMER_WEEKS) continue;          // new accounts can't vouch yet
      if (!this.#worked(c.from, subject)) continue;
      const reachable = c.from === viewer || cm.host === vHost || this.#worked(c.from, viewer);
      if (!reachable) continue;                                         // a stranger ring convinces only its own members
      confirmations++;
    }
    // Beneficiaries: count distinct people, only those this viewer has reason to believe are real.
    const counts = (people: Set<string>) => {
      let n = 0;
      for (const p of people) {
        const pm = this.#members.get(p); if (!pm || p === subject) continue;
        const reach = p === viewer || pm.host === vHost || this.#worked(p, viewer);
        const established = pm.host !== sHost && this.#weeks(p) >= MIN_CONFIRMER_WEEKS;
        if (reach || established) n++;
      }
      return n;
    };
    const helped = new Set(this.#tasks.filter(t => t.finished && t.owner !== subject && t.partners.includes(subject)).map(t => t.owner));
    const reusers = new Set(this.#reuse.filter(r => r.of === subject && r.at <= now).map(r => r.by));
    const fixed = new Set([...this.#fixes.values()].filter(f => f.fixer === subject && f.confirmed).map(f => f.reporter));
    return {
      helpedFinish: counts(helped), reusedBy: counts(reusers), fixesConfirmed: counts(fixed),
      sharedTasks: mine.length, cleanTasks: mine.filter(t => t.guardStepIns === 0).length,
      guardStepIns: this.#tasks.filter(t => t.owner === subject).reduce((s, t) => s + Math.max(0, t.guardStepIns), 0),
      activeWeeks: this.#weeks(subject), partners: partners.size, confirmations,
    };
  }
}
