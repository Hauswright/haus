// The key broker (T4, T11, review fixes 5 and 13). Its own process in a real install; the room server talks to it
// and never sees a key. It adds the key to the outbound call itself and refuses a call that would pass a cap.
export type Provider = 'claude' | 'gemini';
export interface Caps { perMemberDayCents: number; perRoomDayCents: number; maxConcurrent: number }
export interface CallMeta { member: string; room: string; estimateCents: number }
export type Send = (provider: Provider, body: unknown, authHeader: Record<string, string>) => Promise<{ status: number; body: unknown; costCents: number }>;

const DAY = 24 * 3600 * 1000;

export class KeyBroker {
  #keys = new Map<Provider, string>();
  #spent = new Map<string, number>(); // `${day}|m:${member}` or `${day}|r:${room}` -> cents
  #inFlight = 0;
  constructor(private caps: Caps, private send: Send) {}

  setKey(p: Provider, key: string): void { this.#keys.set(p, key); } // write-only: there is no getter
  hasKey(p: Provider): boolean { return this.#keys.has(p); }

  spentToday(kind: 'm' | 'r', id: string, now = Date.now()): number { return this.#spent.get(`${Math.floor(now / DAY)}|${kind}:${id}`) ?? 0; }

  async call(p: Provider, body: unknown, meta: CallMeta, now = Date.now()) {
    const key = this.#keys.get(p);
    if (!key) throw new Error(`no ${p} key set`);
    if (!(meta.estimateCents >= 0) || !Number.isFinite(meta.estimateCents)) throw new Error('estimate must be a finite number >= 0');
    if (this.#inFlight >= this.caps.maxConcurrent) throw new Error('too many AI calls at once');
    if (this.spentToday('m', meta.member, now) + meta.estimateCents > this.caps.perMemberDayCents) throw new Error('member daily cap reached');
    if (this.spentToday('r', meta.room, now) + meta.estimateCents > this.caps.perRoomDayCents) throw new Error('room daily cap reached');
    this.#inFlight++;
    // Reserve the estimate now so parallel calls can't all pass the same check.
    this.#add(meta, meta.estimateCents, now);
    try {
      const header: Record<string, string> = p === 'claude' ? { 'x-api-key': key } : { 'x-goog-api-key': key };
      const res = await this.send(p, body, header);
      this.#add(meta, Math.max(0, res.costCents - meta.estimateCents), now); // charge any overrun; never refund below estimate
      return { status: res.status, body: redact(res.body, key) };
    } catch (e) {
      throw new Error(redact(String((e as Error)?.message ?? e), key) as string);
    } finally { this.#inFlight--; }
  }

  #add(meta: CallMeta, cents: number, now: number) {
    const d = Math.floor(now / DAY);
    for (const k of [`${d}|m:${meta.member}`, `${d}|r:${meta.room}`]) this.#spent.set(k, (this.#spent.get(k) ?? 0) + cents);
  }
}

// Never let a key travel back out in a reply or an error.
export function redact(v: unknown, key: string): unknown {
  if (!key) return v;
  const s = JSON.stringify(v);
  if (s === undefined || !s.includes(key)) return v;
  return JSON.parse(s.split(key).join('[redacted]'));
}
