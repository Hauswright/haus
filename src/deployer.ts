// The deploy gate (T16, review fix 1). Runs as its own small program under its own OS user, outside the code the AIs
// edit. It hashes the build itself (never trusts a hash it is handed) and deploys only with a human admin's signature
// over exactly that hash, for one use, before an expiry. The room server can ask for a deploy; it cannot grant one.
import { verify, type KeyObject } from 'node:crypto';
import { sha256, canonical } from './ids.js';

export interface Approval { buildHash: string; nonce: string; expiresAt: number; admin: string; touchesProtected: boolean; sig: string }
export const MAX_APPROVAL_LIFE_MS = 15 * 60 * 1000; // an approval is good for 15 minutes

export function approvalPayload(a: Omit<Approval, 'sig'>): Buffer {
  return Buffer.from('haus-deploy:' + canonical({ buildHash: a.buildHash, nonce: a.nonce, expiresAt: a.expiresAt, admin: a.admin, touchesProtected: a.touchesProtected }));
}

export class Deployer {
  #admins: ReadonlyMap<string, KeyObject>;
  #usedNonces = new Set<string>();
  constructor(adminKeys: Map<string, KeyObject>) { this.#admins = new Map(adminKeys); }

  check(buildBytes: Buffer, a: Approval, protectedTouched: boolean, now = Date.now()): { ok: boolean; reason: string } {
    const key = this.#admins.get(a.admin);
    if (!key) return { ok: false, reason: 'not an admin key' };
    if (sha256(buildBytes) !== a.buildHash) return { ok: false, reason: 'build does not match the approved hash' };
    if (now >= a.expiresAt || a.expiresAt - now > MAX_APPROVAL_LIFE_MS) return { ok: false, reason: 'approval expired or too long-lived' };
    if (this.#usedNonces.has(a.nonce)) return { ok: false, reason: 'approval already used' };
    // The deployer computes whether protected paths changed; the admin must have signed knowing it.
    if (protectedTouched && !a.touchesProtected) return { ok: false, reason: 'build touches the protected zone, approval did not say so' };
    const { sig, ...rest } = a;
    if (!verify(null, approvalPayload(rest), key, Buffer.from(sig, 'base64'))) return { ok: false, reason: 'bad signature' };
    this.#usedNonces.add(a.nonce);
    return { ok: true, reason: 'approved' };
  }
}

// Which changed paths are protected: decided here, in the deployer, not by the code being deployed.
export const PROTECTED_PATHS = ['src/policy.ts', 'src/tokens.ts', 'src/deployer.ts', 'src/broker.ts', 'src/audit.ts', 'src/flow.ts', 'src/invites.ts', 'src/passport.ts', 'package.json', 'package-lock.json', 'tsconfig.json'];
export function touchesProtected(changedPaths: string[]): boolean {
  return changedPaths.some(p => PROTECTED_PATHS.includes(p.replace(/^\.\//, '')) || p.includes('..'));
}
