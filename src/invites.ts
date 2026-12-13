// Invites (T7, review fixes 8 and 10). The secret rides in the link's #fragment, which browsers and link previews
// never send to a server. It is stored only as a hash, has an expiry and a use count, and is used up only when the
// joiner registers a passkey or device key, never by merely opening the link.
import { randomSecret, sha256, intIn } from './ids.js';
import type { Role } from './policy.js';

export interface InviteRecord { hash: string; role: Role; usesLeft: number; expiresAt: number; needsApproval: boolean; revoked: boolean; createdBy: string }
export const MAX_INVITE_LIFE_MS = 7 * 24 * 3600 * 1000;

export class Invites {
  #byHash = new Map<string, InviteRecord>();

  create(o: { createdBy: string; creatorRole: Role; hostAddress: string; hostKeyFingerprint: string; role?: Role; uses?: number; ttlMs?: number; needsApproval?: boolean }, now = Date.now()) {
    if (o.creatorRole !== 'admin') throw new Error('only an admin creates invites');
    const role: Role = o.role ?? 'member';
    if (role !== 'member' && role !== 'admin') throw new Error('role must be member or admin');
    const uses = intIn(o.uses, 1, 50, 1);
    const ttl = intIn(o.ttlMs, 1, MAX_INVITE_LIFE_MS, 24 * 3600 * 1000);
    // An admin invite always needs another admin's approval; the creator can't switch that off.
    const needsApproval = role === 'admin' ? true : o.needsApproval === true;
    const secret = randomSecret();
    this.#byHash.set(sha256(secret), { hash: sha256(secret), role, usesLeft: uses, expiresAt: now + ttl, needsApproval, revoked: false, createdBy: o.createdBy });
    // The host's key fingerprint travels in the link so the app can pin it (no certificate company needed).
    const link = `haus://${encodeURIComponent(o.hostAddress)}?k=${encodeURIComponent(o.hostKeyFingerprint)}#${secret}`;
    return { link, secret };
  }

  // Opening the link: shows the room, uses nothing up.
  peek(secret: string, now = Date.now()): { valid: boolean; role?: Role } {
    const r = this.#byHash.get(sha256(String(secret)));
    return r && !r.revoked && r.usesLeft > 0 && now < r.expiresAt ? { valid: true, role: r.role } : { valid: false };
  }

  // Registering a passkey or device key: the only step that uses the invite.
  redeem(secret: string, registeredDeviceKey: boolean, now = Date.now()): { ok: boolean; role?: Role; pendingApproval?: boolean; reason?: string } {
    if (!registeredDeviceKey) return { ok: false, reason: 'register a passkey or device key first' };
    const r = this.#byHash.get(sha256(String(secret)));
    if (!r || r.revoked) return { ok: false, reason: 'unknown or revoked invite' };
    if (now >= r.expiresAt) return { ok: false, reason: 'expired' };
    if (r.usesLeft <= 0) return { ok: false, reason: 'used up' };
    r.usesLeft--;
    return { ok: true, role: r.role, pendingApproval: r.needsApproval };
  }

  revoke(secret: string): void { const r = this.#byHash.get(sha256(String(secret))); if (r) r.revoked = true; }
}

// The fingerprint shown as words, for people to compare with the host out loud (look-alike room defence).
// 256 short generated words (16 x 4 x 4), one per byte; 16 words = 128 bits, so a near-match by sound still leaves
// far too many bits to grind a look-alike key (the Signal safety-number idea).
const C1 = 'bdfghjklmnprstvz', V = 'aeio', C2 = 'nrsl';
const WORD = (b: number) => C1[b >> 4] + V[(b >> 2) & 3] + C2[b & 3];
export const FINGERPRINT_WORDS = 16;
export function fingerprintWords(fingerprintHex: string): string {
  if (!/^[0-9a-f]{32,}$/i.test(fingerprintHex)) throw new Error('fingerprint must be at least 128 bits of hex');
  const out: string[] = [];
  for (let i = 0; i < FINGERPRINT_WORDS; i++) out.push(WORD(parseInt(fingerprintHex.slice(i * 2, i * 2 + 2), 16)));
  return out.join('-');
}
