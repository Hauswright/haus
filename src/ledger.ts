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
//                   the confirmer finished a shared task with them, joined through a different host, confirmed
//                   within 180 days, and is someone the viewer can reach (see #reach; never through the subject).
//                   No waiting period: a fresh reviewer showed it only delays honest newcomers (a faker just waits).
//
// RISE ALL BOATS (owner, 2026-12-13: "signals that benefit all"). Credit that only someone ELSE's gain can create,
// so chasing the number means helping people. Each counts distinct beneficiaries, never events:
//   helpedFinish    people whose OWN task finished with this person as a partner (their win, not yours)
//   reusedBy        people who built on this person's finished work (server records the reuse link from the plan)
//   fixesConfirmed  problems someone else reported that this person fixed, confirmed by the reporter only
// A beneficiary counts only if the viewer can reach them (so a pile of fake accounts helped by you counts for nothing
// to strangers).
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

export interface HelpEvent { kind: 'helped-finish' | 'built-on' | 'fix-confirmed'; beneficiary: string; ref: string; at: number }
// value is for the room's own use (how much this person's reuse and confirmations weigh); people see the word and the work.
export interface Standing { word: 'helping now' | 'helped before' | 'new to you'; value: number; recentWork: HelpEvent[]; earlierHistory: boolean }
export const DAY = 24 * 3600 * 1000;
export const FUTURE_SKEW = 5 * 60 * 1000;  // facts may be at most 5 minutes ahead of the server clock
export const HALF_LIFE = 60 * DAY;      // recent help halves every 60 days
export const SHOW_WINDOW = 90 * DAY;    // named, linked work shown in detail
// "helping now" = at least one help in the last 90 days that this viewer can see
export const STANDING_MAX = 3;          // nobody weighs more than 3x a fresh account
// The level from credit: 1 for no history; past help lifts up to +0.5 and never fades; recent help lifts up to +1.5.
// So for equal past work: still helping > stopped > never helped, and stopped never sinks back to fresh.
export function level(lifetime: number, recent: number): number {
  return 1 + 0.5 * (1 - Math.exp(-lifetime / 4)) + 1.5 * (1 - Math.exp(-recent / 3));
}
export const WEEK = 7 * 24 * 3600 * 1000;
export const CONFIRM_LIFE = 180 * 24 * 3600 * 1000;

export class Ledger {
  #members = new Map<string, Member>(); #tasks: TaskFact[] = []; #conf = new Map<string, Confirmation>(); #optIn = new Set<string>();
  #reuse: Reuse[] = []; #fixes = new Map<string, Fix>(); #held: (id: string) => boolean = () => false;
  // Members held by the invite chain or the burst watch count for nothing, for every viewer, until cleared.
  setHeld(isHeld: (id: string) => boolean) { this.#held = isHeld; }
  // With a clock (the server's), facts dated in the future are refused, so nobody banks "recent" help for later.
  #clock?: () => number;
  constructor(opts: { clock?: () => number } = {}) { this.#clock = opts.clock; }
  #future(at: number) { return !Number.isFinite(at) || (this.#clock !== undefined && at > this.#clock() + FUTURE_SKEW); }
  addMember(m: Member) { if (!this.#members.has(m.id)) this.#members.set(m.id, { ...m }); }
  // Task facts come from the room's signed log: the server builds them, never a client.
  addTask(t: TaskFact): boolean {
    if (this.#future(t.at)) return false;
    this.#tasks.push({ ...t, partners: [...new Set(t.partners.filter(p => p !== t.owner))] }); return true;
  }
  showMine(id: string, on: boolean) { if (on) this.#optIn.add(id); else this.#optIn.delete(id); }
  // A person confirms working well with someone: one per pair (the latest replaces the earlier), and only if they
  // actually finished a shared task together.
  confirm(from: string, about: string, at: number): boolean {
    if (from === about || !this.#members.has(from) || !this.#members.has(about) || this.#future(at)) return false;
    if (!this.#worked(from, about)) return false;
    this.#conf.set(`${from}>${about}`, { from, about, at });
    return true;
  }
  // Reuse links come from the server reading a signed plan that names the task it builds on; only finished work by
  // someone else can be reused.
  addReuse(r: Reuse): boolean {
    if (r.by === r.of || !this.#members.has(r.by) || !this.#members.has(r.of) || this.#future(r.at)) return false;
    const task = this.#tasks.find(t => t.id === r.task && t.finished && (t.owner === r.of || t.partners.includes(r.of)));
    if (!task || task.owner === r.by || task.partners.includes(r.by)) return false;      // building on work you did isn't reuse
    if (this.#reuse.some(x => x.by === r.by && x.of === r.of && x.task === r.task)) return false;  // once per work
    this.#reuse.push({ ...r }); return true;
  }
  // A fix is filed by the server when a task closes a reported problem; only the reporter can confirm it.
  addFix(f: Omit<Fix, 'confirmed'>): boolean {
    if (f.reporter === f.fixer || this.#fixes.has(f.id) || !this.#members.has(f.reporter) || !this.#members.has(f.fixer) || this.#future(f.at)) return false;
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
    const sHost = this.#members.get(subject)?.host, keep = this.#reach(viewer, subject);
    let confirmations = 0;
    for (const c of this.#conf.values()) {
      if (c.about !== subject || now - c.at > CONFIRM_LIFE || c.at > now) continue;
      const cm = this.#members.get(c.from); if (!cm) continue;
      if (cm.host === sHost) continue;                                  // same front door as the subject: doesn't count
      if (!this.#worked(c.from, subject)) continue;
      if (!keep(c.from)) continue;                                               // a stranger ring convinces only its own members
      confirmations++;
    }
    // Beneficiaries: count distinct people, only those this viewer has reason to believe are real.
    const counts = (people: Set<string>) => {
      let n = 0;
      for (const p of people) {
        const pm = this.#members.get(p); if (!pm || p === subject) continue;
        if (keep(p)) n++;
      }
      return n;
    };
    const helped = new Set(this.#tasks.filter(t => t.finished && t.at <= now && t.owner !== subject && t.partners.includes(subject)).map(t => t.owner));
    const reusers = new Set(this.#reuse.filter(r => r.of === subject && r.at <= now).map(r => r.by));
    const fixed = new Set([...this.#fixes.values()].filter(f => f.fixer === subject && f.confirmed && f.at <= now).map(f => f.reporter));
    return {
      helpedFinish: counts(helped), reusedBy: counts(reusers), fixesConfirmed: counts(fixed),
      sharedTasks: mine.length, cleanTasks: mine.filter(t => t.guardStepIns === 0).length,
      guardStepIns: this.#tasks.filter(t => t.owner === subject).reduce((s, t) => s + Math.max(0, t.guardStepIns), 0),
      activeWeeks: this.#weeks(subject), partners: partners.size, confirmations,
    };
  }

  // ---- earned standing (owner, 2026-12-13) ----
  // "someone actively helping succeed at tasks is worth more than someone who did equally then stopped, but the one
  // who did it equally and stopped is still above a new fresh account with no history." Earned, not inherited:
  // nothing comes from account age, who invited you, or your host. Shown as words, never as a number to compare.
  helpEvents(subject: string): HelpEvent[] {
    const out: HelpEvent[] = [];
    for (const t of this.#tasks) if (t.finished && t.owner !== subject && t.partners.includes(subject)) out.push({ kind: 'helped-finish', beneficiary: t.owner, ref: t.id, at: t.at });
    for (const r of this.#reuse) if (r.of === subject) out.push({ kind: 'built-on', beneficiary: r.by, ref: r.task, at: r.at });
    for (const f of this.#fixes.values()) if (f.fixer === subject && f.confirmed) out.push({ kind: 'fix-confirmed', beneficiary: f.reporter, ref: f.id, at: f.at });
    return out.sort((a, b) => a.at - b.at);
  }
  // Credit sums: each event is worth (the beneficiary's weight) x 1/2^(k-1) for the k-th from the same beneficiary,
  // newest first, so one person can never add more than 2x their weight however often they repeat (fresh review:
  // 1/k kept growing). `recent` fades with a half-life; `lifetime` never fades.
  #credit(subject: string, now: number, weigh: (b: string) => number, keep: (b: string) => boolean) {
    const perPerson = new Map<string, number>(); let lifetime = 0, recent = 0;
    const ws = new Map<string, number>();
    for (const e of this.helpEvents(subject).reverse()) {
      if (e.at > now || e.beneficiary === subject || !keep(e.beneficiary)) continue;
      const k = (perPerson.get(e.beneficiary) ?? 0) + 1; perPerson.set(e.beneficiary, k);
      if (!ws.has(e.beneficiary)) ws.set(e.beneficiary, weigh(e.beneficiary));
      const c = ws.get(e.beneficiary)! / Math.pow(2, k - 1);
      lifetime += c; recent += c * Math.pow(0.5, (now - e.at) / HALF_LIFE);
    }
    return { lifetime, recent };
  }
  // A beneficiary's weight is their OWN earned level from their own help to others (one level deep, unweighted),
  // never what others gave them: reuse by an active helper counts more (owner), at most 3x a fresh account's.
  // Counted with the viewer's own reach (fresh review: fakes "helped" by a beneficiary must not lift them), and help to
  // the subject doesn't count (no trading credit back and forth).
  #weight(b: string, now: number, keep: (x: string) => boolean, subject: string) {
    const c = this.#credit(b, now, () => 1, x => x !== subject && keep(x)); return level(c.lifetime, c.recent);
  }
  // Who the viewer has reason to believe is real: themselves, their host's members, people they finished work with,
  // and one step further, but never through the subject (so a subject can't vouch for their own fake partners).
  #reach(viewer: string, subject: string): (b: string) => boolean {
    const vHost = this.#members.get(viewer)?.host;
    const direct = new Set<string>(); for (const t of this.#tasks) if (t.finished) { const all = [t.owner, ...t.partners]; if (all.includes(viewer)) for (const p of all) direct.add(p); }
    direct.delete(subject);
    return (b: string) => {
      if (this.#held(b)) return false;
      if (b === viewer || direct.has(b)) return true;
      const m = this.#members.get(b); if (m && vHost !== undefined && m.host === vHost) return true;
      for (const d of direct) if (d !== viewer && this.#worked(d, b)) return true;
      return false;
    };
  }
  standing(viewer: string, subject: string, now: number): Standing {
    if (this.#held(subject)) return { word: 'new to you', value: 1, recentWork: [], earlierHistory: false };
    const keep = this.#reach(viewer, subject);
    const c = this.#credit(subject, now, b => this.#weight(b, now, keep, subject), keep);
    const value = level(c.lifetime, c.recent);
    const shown = this.helpEvents(subject).filter(e => e.at <= now && keep(e.beneficiary));
    const window = shown.filter(e => now - e.at <= SHOW_WINDOW);
    const word: Standing['word'] = window.length > 0 ? 'helping now' : c.lifetime > 0 ? 'helped before' : 'new to you';
    return { word, value, recentWork: window, earlierHistory: shown.length > window.length };
  }
}
