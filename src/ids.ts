// Small crypto helpers. Everything uses Node's built-in crypto (never home-made cryptography).
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';

export const SECRET_BYTES = 32; // 256-bit secrets for tokens and invites

export function randomSecret(bytes: number = SECRET_BYTES): string {
  return randomBytes(bytes).toString('base64url');
}

export function sha256(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

// Constant-time comparison of two hex digests of equal length.
export function sameHash(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

// Canonical JSON: keys sorted at every depth, so the same object always hashes the same.
export function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  const o = value as Record<string, unknown>;
  return '{' + Object.keys(o).sort().map(k => JSON.stringify(k) + ':' + canonical(o[k])).join(',') + '}';
}
