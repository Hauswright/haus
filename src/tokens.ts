// Scoped tokens for the open API. Stored only as hashes. No token can ever carry a protected-zone power.
// Roadmap: open endpoints, T5, review fix 11 (who may issue which scopes).
import { randomSecret, sha256 } from './ids.js';
import type { ActorKind, Role } from './policy.js';

export const SCOPES = [
  'read:channel', 'post:channel', 'read:own-space', 'write:own-space', 'read:general', 'post:general',
  'webhook:receive', 'media:upload',
] as const;
export type Scope = typeof SCOPES[number];

export interface Issuer { id: string; kind: ActorKind; role?: Role }
export interface TokenRecord {
  hash: string; subject: string; subjectKind: 'ai' | 'visitor-ai' | 'addon'; forUser?: string;
  scopes: Scope[]; channels: string[]; issuedBy: string; expiresAt: number; revoked: boolean;
}

export const MAX_TOKEN_TTL_MS = 30 * 24 * 3600 * 1000; // tokens expire within 30 days; rotation is routine
const MEMBER_AI_SCOPES: readonly Scope[] = ['read:channel', 'post:channel', 'read:own-space', 'write:own-space', 'media:upload'];
const VISITOR_SCOPES: readonly Scope[] = ['read:general', 'post:general'];

export class TokenStore {
  #byHash = new Map<string, TokenRecord>();

  issue(issuer: Issuer, req: { subject: string; subjectKind: TokenRecord['subjectKind']; forUser?: string; scopes: string[]; channels?: string[]; ttlMs?: number }, now = Date.now()): string {
    if (issuer.kind !== 'human') throw new Error('only a human may issue tokens');
    for (const s of req.scopes) if (!(SCOPES as readonly string[]).includes(s)) throw new Error(`unknown or forbidden scope: ${s}`);
    const scopes = [...new Set(req.scopes)] as Scope[];
    if (req.subjectKind === 'addon') {
      if (issuer.role !== 'admin') throw new Error('only an admin installs add-ons');
    } else if (req.subjectKind === 'ai') {
      if (req.forUser !== issuer.id && issuer.role !== 'admin') throw new Error("a member may issue a token only for their own AI");
      if (!req.forUser) throw new Error('an AI token names the user it acts for');
      for (const s of scopes) if (!MEMBER_AI_SCOPES.includes(s)) throw new Error(`an AI token may not hold ${s}`);
    } else if (req.subjectKind === 'visitor-ai') {
      if (req.forUser !== issuer.id) throw new Error('a visitor AI token is issued by its own user');
      for (const s of scopes) if (!VISITOR_SCOPES.includes(s)) throw new Error(`a visitor AI may hold only general-thread scopes, not ${s}`);
    } else throw new Error('unknown subject kind');
    const ttl = Math.min(req.ttlMs ?? MAX_TOKEN_TTL_MS, MAX_TOKEN_TTL_MS);
    const secret = randomSecret();
    this.#byHash.set(sha256(secret), {
      hash: sha256(secret), subject: req.subject, subjectKind: req.subjectKind, forUser: req.forUser, scopes,
      channels: req.channels ?? [], issuedBy: issuer.id, expiresAt: now + ttl, revoked: false,
    });
    return secret; // shown once; only the hash is kept
  }

  verify(secret: string, need: Scope, channel?: string, now = Date.now()): TokenRecord | null {
    if (typeof secret !== 'string' || secret.length < 20) return null;
    const rec = this.#byHash.get(sha256(secret)); // lookup by hash: no secret comparison to time
    if (!rec || rec.revoked || now >= rec.expiresAt || !rec.scopes.includes(need)) return null;
    if (channel !== undefined && need.endsWith(':channel') && !rec.channels.includes(channel)) return null;
    return rec;
  }

  revoke(secret: string): boolean {
    const rec = this.#byHash.get(sha256(secret));
    if (!rec) return false;
    rec.revoked = true;
    return true;
  }
}
