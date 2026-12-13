// Data scopes: every piece of data carries the set of people allowed to see it. Data may move only to a place whose
// readers are all already allowed. Widening (home -> a room, a DM -> a channel) needs the owner's explicit tap.
// Roadmap: review fix 6 (replaces "no AI holds all three"), T9, T15.

export interface Labelled<T> {
  value: T;
  audience: ReadonlySet<string>;   // user ids allowed to see it
  tainted: boolean;                // came from, or was derived from, untrusted input
  source: string;                  // where it came from, for display ("dm:ana", "general:room7", "home")
}

export type FlowVerdict = { ok: true } | { ok: false; reason: string; needsTapFrom?: string };

export function canFlow(datum: Labelled<unknown>, destinationReaders: ReadonlySet<string>, ownerId: string): FlowVerdict {
  const extra = [...destinationReaders].filter(r => !datum.audience.has(r));
  if (extra.length === 0) return { ok: true };
  return { ok: false, reason: `would reach ${extra.length} reader(s) not allowed to see it`, needsTapFrom: ownerId };
}

// Joining two pieces of data: the result may be seen only by people allowed to see both, and is tainted if either is.
export function combine<A, B, C>(a: Labelled<A>, b: Labelled<B>, f: (x: A, y: B) => C): Labelled<C> {
  return {
    value: f(a.value, b.value),
    audience: new Set([...a.audience].filter(r => b.audience.has(r))),
    tainted: a.tainted || b.tainted,
    source: `${a.source}+${b.source}`,
  };
}

// Anything carried home from a room or the general thread arrives as quoted, quarantined data (T15):
// tainted, visible only to the owner, never an instruction.
export function bringHome<T>(datum: Labelled<T>, ownerId: string): Labelled<{ quoted: T; from: string }> {
  return { value: { quoted: datum.value, from: datum.source }, audience: new Set([ownerId]), tainted: true, source: `quarantine:${datum.source}` };
}
