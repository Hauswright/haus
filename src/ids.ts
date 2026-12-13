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

// Canonical JSON: keys sorted at every depth, so the same object always hashes the same. Only plain JSON values are
// accepted (null, booleans, finite numbers, strings, arrays, plain objects); anything else throws, so a Date, Map,
// NaN or class instance can't hash the same as something different.
export function canonical(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') { if (!Number.isFinite(value)) throw new Error('non-finite number'); return JSON.stringify(value); }
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) throw new Error('only plain objects can be hashed');
    const o = value as Record<string, unknown>;
    return '{' + Object.keys(o).sort().map(k => JSON.stringify(k) + ':' + canonical(o[k])).join(',') + '}';
  }
  throw new Error(`cannot hash a ${typeof value}`);
}

// A finite integer within bounds, or the fallback when the value is missing. Anything else throws.
export function intIn(v: unknown, min: number, max: number, fallback?: number): number {
  if (v === undefined && fallback !== undefined) return fallback;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw new Error(`expected an integer from ${min} to ${max}`);
  return v;
}
