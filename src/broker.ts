// The key broker (T4, T11, review fixes 5 and 13). Its own process in a real install; the room server talks to it
// and never sees a key. It adds the key to the outbound call itself, works out the worst-case cost itself (never
// trusting a caller's estimate), reserves it before the call, and refuses a call that could pass a cap.
import { intIn } from './ids.js';

export type Provider = 'claude' | 'gemini';
export interface Caps { perMemberDayCents: number; perRoomDayCents: number; maxConcurrent: number }
// Prices in cents per million tokens, set by the host from the provider's price page.
export interface Price { inPerMTokCents: number; outPerMTokCents: number }
export interface CallMeta { member: string; room: string }
export interface Request { max_tokens: number; [k: string]: unknown }
export type Send = (provider: Provider, body: Request, authHeader: Record<string, string>) => Promise<{ status: number; body: unknown; costCents?: unknown }>;

const DAY = 24 * 3600 * 1000;
export const MAX_OUTPUT_TOKENS = 32_000;
export const CHARS_PER_TOKEN_FLOOR = 2; // a cautious floor: real text runs ~4 characters a token

export class KeyBroker {
  #keys = new Map<Provider, string>();
  #spent = new Map<string, number>();
  #inFlight = 0;
  #caps: Caps; #prices: Record<Provider, Price>; #send: Send;
  constructor(caps: Caps, prices: Record<Provider, Price>, send: Send) {
    for (const v of [caps.perMemberDayCents, caps.perRoomDayCents, caps.maxConcurrent]) intIn(v, 0, 1e9);
    this.#caps = { ...caps }; this.#prices = structuredClone(prices); this.#send = send;
  }

  setKey(p: Provider, key: string): void { if (typeof key !== 'string' || key.length < 8) throw new Error('bad key'); this.#keys.set(p, key); } // write-only
  hasKey(p: Provider): boolean { return this.#keys.has(p); }
  toJSON() { return { providers: [...this.#keys.keys()] }; } // a broker never serialises a key

  spentToday(kind: 'm' | 'r', id: string, now = Date.now()): number { return this.#spent.get(`${Math.floor(now / DAY)}|${kind}:${id}`) ?? 0; }

  // Worst case: every character a token at the floor rate, plus the full output allowance.
  worstCaseCents(p: Provider, body: Request): number {
    const price = this.#prices[p];
    if (!price) throw new Error(`no price set for ${p}`);
    const maxOut = intIn(body?.max_tokens, 1, MAX_OUTPUT_TOKENS);
    const inTok = Math.ceil(JSON.stringify(body).length / CHARS_PER_TOKEN_FLOOR);
    return Math.ceil((inTok * price.inPerMTokCents + maxOut * price.outPerMTokCents) / 1e6);
  }

  async call(p: Provider, body: Request, meta: CallMeta, now = Date.now()) {
    const key = this.#keys.get(p);
    if (!key) throw new Error(`no ${p} key set`);
    if (typeof meta?.member !== 'string' || typeof meta?.room !== 'string') throw new Error('member and room required');
    const reserve = this.worstCaseCents(p, body);
    if (this.#inFlight >= this.#caps.maxConcurrent) throw new Error('too many AI calls at once');
    if (this.spentToday('m', meta.member, now) + reserve > this.#caps.perMemberDayCents) throw new Error('member daily cap reached');
    if (this.spentToday('r', meta.room, now) + reserve > this.#caps.perRoomDayCents) throw new Error('room daily cap reached');
    this.#inFlight++;
    this.#add(meta, reserve, now); // reserved before the call, so parallel calls can't all pass the same check
    try {
      const header: Record<string, string> = p === 'claude' ? { 'x-api-key': key } : { 'x-goog-api-key': key };
      const res = await this.#send(p, body, header);
      // A missing or nonsense cost is charged at the reserve; a larger real cost is charged in full; never refunded.
      const c = res?.costCents;
      if (typeof c === 'number' && Number.isFinite(c) && c > reserve) this.#add(meta, Math.ceil(c - reserve), now);
      return { status: Number(res?.status) || 0, body: redact(res?.body, key) };
    } catch (e) {
      throw new Error(String(redact(String((e as Error)?.message ?? e), key)));
    } finally { this.#inFlight--; }
  }

  #add(meta: CallMeta, cents: number, now: number) {
    const d = Math.floor(now / DAY);
    for (const k of [`${d}|m:${meta.member}`, `${d}|r:${meta.room}`]) this.#spent.set(k, (this.#spent.get(k) ?? 0) + cents);
  }
}

// Never let a key travel back out. The reply is first turned into plain JSON (dropping Maps, Errors and toJSON
// tricks), and only that redacted copy is returned.
export function redact(v: unknown, key: string): unknown {
  let s: string | undefined;
  try { s = JSON.stringify(v); } catch { return '[unserialisable reply dropped]'; }
  if (s === undefined) return null;
  return JSON.parse(key ? s.split(key).join('[redacted]') : s);
}
