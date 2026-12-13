// Invites (T7, review fixes 8 and 10). The secret rides in the link's #fragment, which browsers and link previews
// never send to a server. It is stored only as a hash, has an expiry and a use count, and is used up only when the
// joiner registers a passkey or device key, never by merely opening the link.
import { randomSecret, sha256 } from './ids.js';
import type { Role } from './policy.js';

export interface InviteRecord { hash: string; role: Role; usesLeft: number; expiresAt: number; needsApproval: boolean; revoked: boolean; createdBy: string }
export const MAX_INVITE_LIFE_MS = 7 * 24 * 3600 * 1000;

export class Invites {
  #byHash = new Map<string, InviteRecord>();

  create(o: { createdBy: string; creatorRole: Role; hostAddress: string; hostKeyFingerprint: string; role?: Role; uses?: number; ttlMs?: number; needsApproval?: boolean }, now = Date.now()) {
    if (o.creatorRole !== 'admin') throw new Error('only an admin creates invites');
    const role: Role = o.role ?? 'member';
    const secret = randomSecret();
    this.#byHash.set(sha256(secret), {
      hash: sha256(secret), role, usesLeft: Math.max(1, Math.min(o.uses ?? 1, 50)),
      expiresAt: now + Math.min(o.ttlMs ?? 24 * 3600 * 1000, MAX_INVITE_LIFE_MS), needsApproval: o.needsApproval ?? role === 'admin', revoked: false, createdBy: o.createdBy,
    });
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
const WORDS = ['amber','basalt','cobalt','delta','ember','fjord','granite','harbor','iris','jade','kestrel','lumen','meridian','nova','onyx','prism'];
export function fingerprintWords(fingerprintHex: string, count = 6): string {
  const out: string[] = [];
  for (let i = 0; i < count && i < fingerprintHex.length; i++) out.push(WORDS[parseInt(fingerprintHex[i], 16)] ?? '?');
  return out.join('-');
}
