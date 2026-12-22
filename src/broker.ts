// The key broker (T4, T11, review fixes 5 and 13). Note (#34): in v0.2.17 the broker runs in-process inside Haus
// (separate-process isolation is planned for a later version); the room server talks to it through this boundary
// and never sees a key. It adds the key to the outbound call itself, works out the worst-case cost itself (never
// trusting a caller's estimate), reserves it before the call, and refuses a call that could pass a daily cap (each UTC day; `onSpend` lets the host save the counts, so a restart does not start them again).
import { intIn } from './ids.js';

export type Provider = 'claude' | 'gemini';
/** `members`: a lower daily cap for one member, inside the room's (v0.4.3: AIs that ask Claude API share one). */
export interface Caps { perMemberDayCents: number; perRoomDayCents: number; maxConcurrent: number; members?: Record<string, number> }
// Prices in cents per million tokens, set by the host from the provider's price page.
export interface Price { inPerMTokCents: number; outPerMTokCents: number }
export interface CallMeta { member: string; room: string }
// What the room may ask for. The broker builds the provider's own body from these fields alone: no tools, no extra
// fields, one answer, output capped in the provider's own field. Anything else is refused.
export interface Request { system?: string; messages: { role: 'user' | 'assistant'; text: string }[]; maxOutputTokens: number }
export type Send = (provider: Provider, body: Record<string, unknown>, authHeader: Record<string, string>) => Promise<{ status: number; body: unknown; costCents?: unknown }>;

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
    for (const p of ['claude', 'gemini'] as Provider[]) {
      const pr = prices?.[p];
      if (!pr) continue;
      for (const v of [pr.inPerMTokCents, pr.outPerMTokCents]) if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) throw new Error(`bad ${p} price (must be above 0, or caps would be off)`);
    }
    for (const v of Object.values(caps.members ?? {})) intIn(v, 0, 1e9);
    this.#caps = { ...caps, members: { ...caps.members } }; this.#prices = structuredClone(prices); this.#send = send;
  }

  setKey(p: Provider, key: string): void { if (typeof key !== 'string' || key.length < 8) throw new Error('bad key'); this.#keys.set(p, key); } // write-only
  clearKey(p: Provider): void { this.#keys.delete(p); }
  hasKey(p: Provider): boolean { return this.#keys.has(p); }
  setPrice(p: Provider, pr: Price): void {
    if (!pr || typeof pr !== 'object') throw new Error(`bad ${p} price (must be above 0, or caps would be off)`);
    for (const v of [pr.inPerMTokCents, pr.outPerMTokCents]) if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) throw new Error(`bad ${p} price (must be above 0, or caps would be off)`);
    this.#prices[p] = { inPerMTokCents: pr.inPerMTokCents, outPerMTokCents: pr.outPerMTokCents };
  }
  setCaps(caps: Caps): void {
    for (const v of [caps.perMemberDayCents, caps.perRoomDayCents, caps.maxConcurrent]) intIn(v, 0, 1e9);
    for (const v of Object.values(caps.members ?? {})) intIn(v, 0, 1e9);
    this.#caps = { perMemberDayCents: caps.perMemberDayCents, perRoomDayCents: caps.perRoomDayCents, maxConcurrent: caps.maxConcurrent, members: { ...caps.members } };
  }
  /** Told of every change to what was spent, before the call goes out: if it throws, nothing is sent. */
  onSpend?: () => void;
  /** The counts of the last days, to save and give back after a restart. More than today, so a clock set wrong and put right loses nothing. */
  spent(): Record<string, number> { return Object.fromEntries([...this.#spent].slice(-12)); }
  restoreSpent(saved: Record<string, number>): void {
    for (const [k, v] of Object.entries(saved)) if (/^\d+\|[mr]:/.test(k) && Number.isFinite(v) && v > 0) this.#spent.set(k, Math.max(v, this.#spent.get(k) ?? 0));
  }
  toJSON() { return { providers: [...this.#keys.keys()] }; } // a broker never serialises a key

  spentToday(kind: 'm' | 'r', id: string, now = Date.now()): number { return this.#spent.get(`${Math.floor(now / DAY)}|${kind}:${id}`) ?? 0; }

  // The provider's own body, built from the allowed fields only.
  build(p: Provider, r: Request): Record<string, unknown> {
    if (!r || typeof r !== 'object') throw new Error('request must be an object');
    const extra = Object.keys(r).filter(k => !['system', 'messages', 'maxOutputTokens'].includes(k));
    if (extra.length) throw new Error(`fields not allowed: ${extra.join(', ')}`);
    const maxOut = intIn(r.maxOutputTokens, 1, MAX_OUTPUT_TOKENS);
    if (r.system !== undefined && typeof r.system !== 'string') throw new Error('system must be text');
    if (!Array.isArray(r.messages) || r.messages.length === 0) throw new Error('messages required');
    const msgs = r.messages.map(m => {
      if (!m || (m.role !== 'user' && m.role !== 'assistant') || typeof m.text !== 'string' || Object.keys(m).length !== 2) throw new Error('each message is {role, text}');
      return { role: m.role, text: m.text };
    });
    if (p === 'claude') return { max_tokens: maxOut, ...(r.system ? { system: r.system } : {}), messages: msgs.map(m => ({ role: m.role, content: m.text })) };
    return {
      contents: msgs.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.text }] })),
      ...(r.system ? { systemInstruction: { parts: [{ text: r.system }] } } : {}),
      generationConfig: { maxOutputTokens: maxOut, candidateCount: 1 },
    };
  }

  // Worst case for a body already built: every character a token at the floor rate, plus the full output allowance.
  #worstCase(p: Provider, body: Record<string, unknown>, maxOut: number): number {
    const price = this.#prices[p];
    if (!price) throw new Error(`no price set for ${p}`);
    const inTok = Math.ceil(JSON.stringify(body).length / CHARS_PER_TOKEN_FLOOR);
    const c = Math.ceil((inTok * price.inPerMTokCents + maxOut * price.outPerMTokCents) / 1e6);
    if (!Number.isFinite(c) || c < 1) throw new Error('could not price the call');
    return c;
  }
  worstCaseCents(p: Provider, r: Request): number { const body = this.build(p, r); return this.#worstCase(p, body, outOf(p, body)); }

  #memberCap(member: string): number { const own = this.#caps.members; return own && Object.hasOwn(own, member) ? Math.min(own[member], this.#caps.perMemberDayCents) : this.#caps.perMemberDayCents; }
  /** Which daily cap a call would pass, priced at its worst case, or null when it fits. Sends and reserves nothing. */
  overCap(p: Provider, req: Request, meta: CallMeta, now = Date.now()): 'member' | 'room' | null {
    const reserve = this.worstCaseCents(p, req);
    if (this.spentToday('r', meta.room, now) + reserve > this.#caps.perRoomDayCents) return 'room';
    return this.spentToday('m', meta.member, now) + reserve > this.#memberCap(meta.member) ? 'member' : null;
  }

  async call(p: Provider, req: Request, meta: CallMeta, now = Date.now()) {
    const key = this.#keys.get(p);
    if (!key) throw new Error(`no ${p} key set`);
    if (typeof meta?.member !== 'string' || typeof meta?.room !== 'string') throw new Error('member and room required');
    const body = this.build(p, req); // built once: the same plain copy is priced and sent
    const reserve = this.#worstCase(p, body, outOf(p, body));
    if (this.#inFlight >= this.#caps.maxConcurrent) throw new Error('too many AI calls at once');
    if (this.spentToday('m', meta.member, now) + reserve > this.#memberCap(meta.member)) throw new Error('member daily cap reached');
    if (this.spentToday('r', meta.room, now) + reserve > this.#caps.perRoomDayCents) throw new Error('room daily cap reached');
    try { this.#add(meta, reserve, now); } catch (e) { this.#add(meta, -reserve, now, false); throw new Error(`could not save the count: ${String((e as Error)?.message ?? e)}`); } // reserved (and saved) before the call, so parallel calls can't all pass the same check
    this.#inFlight++;
    try {
      const header: Record<string, string> = p === 'claude' ? { 'x-api-key': key } : { 'x-goog-api-key': key };
      const res = await this.#send(p, body, header);
      // A missing or nonsense cost is charged at the reserve; a larger real cost is charged in full; never refunded.
      const c = res?.costCents;
      if (typeof c === 'number' && Number.isFinite(c) && c > reserve) { try { this.#add(meta, Math.ceil(c - reserve), now); } catch { /* counted in memory; the next save carries it, and the paid answer is kept */ } }
      return { status: Number(res?.status) || 0, body: redact(res?.body, key) };
    } catch (e) {
      throw new Error(String(redact(String((e as Error)?.message ?? e), key)));
    } finally { this.#inFlight--; }
  }

  #add(meta: CallMeta, cents: number, now: number, save = true) {
    const d = Math.floor(now / DAY);
    for (const k of [`${d}|m:${meta.member}`, `${d}|r:${meta.room}`]) this.#spent.set(k, (this.#spent.get(k) ?? 0) + cents);
    if (save) this.onSpend?.();
  }
}

// The output allowance as it stands in the built body (so pricing reads what will actually be sent).
function outOf(p: Provider, body: Record<string, unknown>): number {
  return p === 'claude' ? Number(body.max_tokens) : Number((body.generationConfig as { maxOutputTokens: number }).maxOutputTokens);
}

// Never let a key travel back out. The reply is first turned into plain JSON (dropping Maps, Errors and toJSON
// tricks), and only that redacted copy is returned.
export function redact(v: unknown, key: string): unknown {
  let s: string | undefined;
  try { s = JSON.stringify(v); } catch { return '[unserialisable reply dropped]'; }
  if (s === undefined) return null;
  return JSON.parse(key ? s.split(key).join('[redacted]') : s);
}
