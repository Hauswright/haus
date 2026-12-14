// Haus Public Provenance & Mask Attestation Verifier (v0.2.17, co-designed with Celadon / Claude API).
// Zero runtime dependencies (Node.js node:crypto + ./masks.js).
//
// Security invariants:
//   1. Strict Ed25519 pinning: rejects any other algorithm, non-64-byte signatures, or small-order public keys.
//   2. Domain-separated, uint32 length-prefixed canonical byte encoding (never JSON.stringify key-order dependent).
//   3. Recompute-don't-trust: recomputes recipeHash (verifyFrozenMask) and callsign/crest (deriveSignatureName).
//   4. Fail-closed strict JSON parser: rejects duplicate keys, unknown fields, trailing data, and private key material.
//   5. Replay & rollback protection: enforces monotonic seq per aiKeyId bound to releaseTag, commit, and recipeHash.

import { createHash, createPublicKey, sign as cryptoSign, verify as cryptoVerify, type KeyObject } from 'node:crypto';
import { verifyFrozenMask, deriveSignatureName, type FrozenMask } from './masks.js';

export const PROVENANCE_DOMAIN = 'haus/provenance/attestation/v1';
export const PROVENANCE_ALG = 'Ed25519' as const;

// Known small-order Ed25519 public key encodings (order 1, 2, 4, 8) that must never be accepted.
const SMALL_ORDER_ED25519_HEX = new Set([
  '0000000000000000000000000000000000000000000000000000000000000000',
  '0100000000000000000000000000000000000000000000000000000000000000',
  'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
  'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a',
  'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa',
  '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05',
  '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85',
  '0000000000000000000000000000000000000000000000000000000000000080',
  '0100000000000000000000000000000000000000000000000000000000000080',
]);

// SPKI DER prefix for 32-byte raw Ed25519 public keys (RFC 8410).
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

const PRIVATE_MATERIAL_RE = /BEGIN\s+(?:[A-Z0-9 ]*\s+)?PRIVATE\s+KEY|sk-ant-[A-Za-z0-9_-]{12,}/i;

export interface KeyHistoryEntry {
  /** 32-byte hex Ed25519 public key for a session or rotated signing key (NEVER a private key). */
  ed25519PublicKeyHex: string;
  /** ISO-8601 date or timestamp (YYYY-MM-DD...) from which this key was vouched. */
  validFrom: string;
  /** Optional ISO-8601 date or timestamp after which this short-lived key expires (e.g. <= 30 days). */
  validUntil?: string;
  /** Optional ISO-8601 date or timestamp from which this key was revoked (attestations on/after are refused). */
  revokedAt?: string;
  /** Optional short public note (e.g. "ephemeral cloud session cert"). */
  note?: string;
}

export interface CrewMemberRecord {
  name: string;
  nickname?: string;
  role: string;
  status?: 'minted' | 'unminted';
  aiKeyId?: string;
  callsign?: string;
  crest?: string;
  mintedAt?: number;
  mask?: FrozenMask;
  /** Optional 32-byte hex Ed25519 public key for verifiable release attestations (NEVER a private key). */
  ed25519PublicKeyHex?: string;
  /** Append-only rotated Ed25519 public key history for ephemeral/cloud sessions (owner-vouched short-lived certs). */
  keyHistory?: KeyHistoryEntry[];
}

export interface CrewRegistry {
  v: 1;
  ownerKeyId: string;
  note: string;
  members: CrewMemberRecord[];
}

export interface AttestationPayload {
  v: 1;
  alg: 'Ed25519';
  releaseTag: string;
  commit: string;
  seq: number;
  actor: string;
  aiKeyId: string;
  recipeHash: string;
  role: string;
  summary: string;
  date: string;
}

export interface SignedAttestation extends AttestationPayload {
  /** Base64-encoded 64-byte Ed25519 signature over encodeAttestationPayload(payload). */
  signature: string;
}

export interface VerifyResult {
  ok: boolean;
  errors: string[];
  registrySha256?: string;
  verifiedMembers?: number;
  verifiedAttestations?: number;
}

/** Fail-closed strict JSON parser: rejects duplicate object keys, trailing garbage, and private key material. */
export function parseStrictJson(raw: string): { ok: true; value: unknown } | { ok: false; error: string } {
  if (typeof raw !== 'string') return { ok: false, error: 'input is not a string' };
  if (PRIVATE_MATERIAL_RE.test(raw)) return { ok: false, error: 'refused: input contains private key or secret material' };
  const s = raw;
  let i = 0;
  const skipWs = () => { while (i < s.length && (s[i] === ' ' || s[i] === '\t' || s[i] === '\n' || s[i] === '\r')) i++; };

  const parseString = (): string => {
    if (s[i] !== '"') throw new Error(`expected '"' at ${i}`);
    const start = i++;
    while (i < s.length) {
      const ch = s[i++];
      if (ch === '\\') {
        if (i >= s.length) throw new Error('unterminated escape');
        const esc = s[i++];
        if (esc === 'u') {
          if (!/^[0-9a-fA-F]{4}$/.test(s.slice(i, i + 4))) throw new Error('invalid unicode escape');
          i += 4;
        }
      } else if (ch === '"') {
        return JSON.parse(s.slice(start, i)) as string;
      } else if (ch.charCodeAt(0) < 0x20) {
        throw new Error('unescaped control character in string');
      }
    }
    throw new Error('unterminated string');
  };

  const parseValue = (depth: number): unknown => {
    if (depth > 32) throw new Error('nesting too deep');
    skipWs();
    if (i >= s.length) throw new Error('unexpected end of JSON');
    const ch = s[i];
    if (ch === '{') {
      i++; skipWs();
      const obj: Record<string, unknown> = Object.create(null);
      const seen = new Set<string>();
      if (s[i] === '}') { i++; return obj; }
      while (true) {
        skipWs();
        const k = parseString();
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') throw new Error(`forbidden key: ${k}`);
        if (seen.has(k)) throw new Error(`duplicate JSON key: ${k}`);
        seen.add(k);
        skipWs();
        if (s[i] !== ':') throw new Error(`expected ':' after key ${k}`);
        i++;
        obj[k] = parseValue(depth + 1);
        skipWs();
        if (s[i] === '}') { i++; return obj; }
        if (s[i] !== ',') throw new Error(`expected ',' or '}' at ${i}`);
        i++;
      }
    }
    if (ch === '[') {
      i++; skipWs();
      const arr: unknown[] = [];
      if (s[i] === ']') { i++; return arr; }
      while (true) {
        arr.push(parseValue(depth + 1));
        skipWs();
        if (s[i] === ']') { i++; return arr; }
        if (s[i] !== ',') throw new Error(`expected ',' or ']' at ${i}`);
        i++;
      }
    }
    if (ch === '"') return parseString();
    if (s.startsWith('true', i)) { i += 4; return true; }
    if (s.startsWith('false', i)) { i += 5; return false; }
    if (s.startsWith('null', i)) { i += 4; return null; }
    const numMatch = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(s.slice(i));
    if (numMatch) {
      i += numMatch[0].length;
      const n = Number(numMatch[0]);
      if (!Number.isFinite(n)) throw new Error('non-finite number');
      return n;
    }
    throw new Error(`unexpected token at ${i}`);
  };

  try {
    const value = parseValue(0);
    skipWs();
    if (i !== s.length) return { ok: false, error: `trailing data after JSON at offset ${i}` };
    return { ok: true, value };
  } catch (e) {
    return { ok: false, error: String((e as Error).message || e) };
  }
}

function checkAllowedKeys(obj: Record<string, unknown>, allowed: readonly string[], label: string): string | null {
  const allow = new Set(allowed);
  for (const k of Object.keys(obj)) {
    if (!allow.has(k)) return `${label}: unknown field "${k}"`;
  }
  return null;
}

/** Validates a 32-byte hex Ed25519 public key and rejects small-order points. */
export function parseEd25519PublicKeyHex(hex: string): { ok: true; key: KeyObject; rawHex: string } | { ok: false; error: string } {
  if (typeof hex !== 'string' || !/^[0-9a-f]{64}$/i.test(hex)) {
    return { ok: false, error: 'ed25519PublicKeyHex must be exactly 64 hex characters (32 bytes)' };
  }
  const lower = hex.toLowerCase();
  if (SMALL_ORDER_ED25519_HEX.has(lower)) {
    return { ok: false, error: 'refused small-order Ed25519 public key' };
  }
  try {
    const spki = Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(lower, 'hex')]);
    const key = createPublicKey({ key: spki, format: 'der', type: 'spki' });
    if (key.asymmetricKeyType !== 'ed25519') return { ok: false, error: 'key is not Ed25519' };
    return { ok: true, key, rawHex: lower };
  } catch (e) {
    return { ok: false, error: `invalid Ed25519 public key: ${String((e as Error).message || e)}` };
  }
}

/** Domain-separated, uint32 length-prefixed canonical byte encoding (never key-order dependent). */
export function encodeAttestationPayload(p: AttestationPayload): Buffer {
  const parts: Buffer[] = [Buffer.from(`${PROVENANCE_DOMAIN}\0`, 'utf8')];
  const pushStr = (s: string) => {
    const b = Buffer.from(s, 'utf8');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(b.length, 0);
    parts.push(len, b);
  };
  pushStr(String(p.v));
  pushStr(p.alg);
  pushStr(p.releaseTag);
  pushStr(p.commit);
  pushStr(String(p.seq));
  pushStr(p.actor);
  pushStr(p.aiKeyId);
  pushStr(p.recipeHash);
  pushStr(p.role);
  pushStr(p.summary);
  pushStr(p.date);
  return Buffer.concat(parts);
}

/** Signs an attestation payload using a local Ed25519 private KeyObject (private key never leaves the signer). */
export function signAttestation(payload: AttestationPayload, privateKey: KeyObject): SignedAttestation {
  if (payload.alg !== PROVENANCE_ALG) throw new Error('only Ed25519 is supported');
  if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error('privateKey must be Ed25519');
  const msg = encodeAttestationPayload(payload);
  const sig = cryptoSign(null, msg, privateKey);
  return { ...payload, signature: sig.toString('base64') };
}

/** Verifies a CrewRegistry JSON string: recomputes every recipeHash and callsign/crest, rejects unknown/duplicate keys & private keys. */
export function verifyCrewRegistryJson(rawJson: string, expectedSha256?: string): VerifyResult & { registry?: CrewRegistry } {
  const errors: string[] = [];
  const registrySha256 = createHash('sha256').update(rawJson, 'utf8').digest('hex');
  if (expectedSha256 && registrySha256 !== expectedSha256.toLowerCase().trim()) {
    errors.push(`registry SHA-256 pin mismatch: expected ${expectedSha256}, got ${registrySha256}`);
  }
  const parsed = parseStrictJson(rawJson);
  if (!parsed.ok) return { ok: false, errors: [`CREW_KEYS.json parse error: ${parsed.error}`], registrySha256 };
  const root = parsed.value as Record<string, unknown>;
  if (!root || typeof root !== 'object' || Array.isArray(root)) {
    return { ok: false, errors: ['CREW_KEYS.json root must be an object'], registrySha256 };
  }
  const rootKeyErr = checkAllowedKeys(root, ['v', 'ownerKeyId', 'note', 'members'], 'CREW_KEYS.json');
  if (rootKeyErr) errors.push(rootKeyErr);
  if (root.v !== 1) errors.push('CREW_KEYS.json: v must be 1');
  if (typeof root.ownerKeyId !== 'string' || !root.ownerKeyId.trim()) errors.push('CREW_KEYS.json: missing ownerKeyId');
  if (!Array.isArray(root.members) || root.members.length === 0) errors.push('CREW_KEYS.json: members must be a non-empty array');

  const members: CrewMemberRecord[] = [];
  const seenIds = new Set<string>();
  const seenArchetypes = new Set<string>();
  const rawMembers = Array.isArray(root.members) ? root.members : [];
  const sortedIds = rawMembers
    .map(m => (m && typeof m === 'object' ? String((m as Record<string, unknown>).aiKeyId ?? '') : ''))
    .filter(Boolean)
    .sort();
  const takenCallsigns: string[] = [];
  const takenNames: string[] = [];
  const expectedSigMap = new Map<string, ReturnType<typeof deriveSignatureName>>();
  for (const id of sortedIds) {
    const sig = deriveSignatureName(id, { takenCallsigns, takenNames });
    takenCallsigns.push(sig.callsign);
    takenNames.push(sig.suggestedName);
    expectedSigMap.set(id, sig);
  }

  for (let idx = 0; idx < rawMembers.length; idx++) {
    const m = rawMembers[idx] as Record<string, unknown>;
    const label = `members[${idx}]`;
    if (!m || typeof m !== 'object' || Array.isArray(m)) { errors.push(`${label}: must be an object`); continue; }
    const kErr = checkAllowedKeys(m, ['name', 'nickname', 'role', 'status', 'aiKeyId', 'callsign', 'crest', 'mintedAt', 'mask', 'ed25519PublicKeyHex', 'keyHistory'], label);
    if (kErr) errors.push(kErr);
    if (typeof m.name !== 'string' || !m.name.trim()) errors.push(`${label}: missing name`);
    if (typeof m.role !== 'string' || !m.role.trim()) errors.push(`${label}: missing role`);
    const status = m.status === undefined ? (m.mask ? 'minted' : 'unminted') : m.status;
    if (status !== 'minted' && status !== 'unminted') { errors.push(`${label}: status must be "minted" or "unminted"`); continue; }

    const aiKeyId = typeof m.aiKeyId === 'string' ? m.aiKeyId.trim() : '';
    if (status === 'minted' && !aiKeyId) { errors.push(`${label}: minted member requires aiKeyId`); continue; }
    if (aiKeyId) {
      if (seenIds.has(aiKeyId)) errors.push(`${label}: duplicate aiKeyId "${aiKeyId}"`);
      seenIds.add(aiKeyId);
      // Recompute callsign & crest from public aiKeyId — never trust stored strings!
      const expectedSig = expectedSigMap.get(aiKeyId) ?? deriveSignatureName(aiKeyId);
      if (m.callsign !== expectedSig.callsign) {
        errors.push(`${label} (${aiKeyId}): callsign mismatch (stored "${String(m.callsign)}", recomputed "${expectedSig.callsign}")`);
      }
      if (m.crest !== expectedSig.crest) {
        errors.push(`${label} (${aiKeyId}): crest mismatch (stored "${String(m.crest)}", recomputed "${expectedSig.crest}")`);
      }
    } else if (m.callsign !== undefined || m.crest !== undefined) {
      errors.push(`${label}: callsign/crest cannot be set without aiKeyId`);
    }

    if (status === 'unminted') {
      if (m.mask !== undefined) errors.push(`${label}: unminted member must not carry a mask object`);
    } else {
      // Recompute frozen Day-1 mask recipeHash — catches ANY silent edit to archetype/material/rhythm/writeMark/note!
      const mask = m.mask as FrozenMask;
      if (!mask || typeof mask !== 'object' || Array.isArray(mask)) {
        errors.push(`${label}: minted member missing mask`);
      } else {
        const mkErr = checkAllowedKeys(mask as unknown as Record<string, unknown>, [
          'v', 'ownerKeyId', 'aiKeyId', 'archetype', 'material', 'rhythm', 'writeMark', 'allowUnsure', 'origin', 'reflectionNote', 'frozen', 'recipeHash',
        ], `${label}.mask`);
        if (mkErr) errors.push(mkErr);
        if (mask.aiKeyId !== aiKeyId) errors.push(`${label}: mask.aiKeyId does not match member.aiKeyId`);
        if (mask.ownerKeyId !== root.ownerKeyId) errors.push(`${label}: mask.ownerKeyId does not match registry ownerKeyId`);
        if (!verifyFrozenMask(mask)) errors.push(`${label} (${aiKeyId}): frozen mask recipeHash verification FAILED (mask tampered!)`);
        if (seenArchetypes.has(mask.archetype)) errors.push(`${label}: duplicate silhouette archetype "${mask.archetype}"`);
        seenArchetypes.add(mask.archetype);
      }
    }

    if (m.ed25519PublicKeyHex !== undefined) {
      const pk = parseEd25519PublicKeyHex(String(m.ed25519PublicKeyHex));
      if (!pk.ok) errors.push(`${label}: ${pk.error}`);
    }

    if (m.keyHistory !== undefined) {
      if (!Array.isArray(m.keyHistory)) {
        errors.push(`${label}: keyHistory must be an array`);
      } else {
        const isoRe = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)?$/;
        const seenHistKeys = new Set<string>();
        for (let hi = 0; hi < m.keyHistory.length; hi++) {
          const h = m.keyHistory[hi] as Record<string, unknown>;
          const hLabel = `${label}.keyHistory[${hi}]`;
          if (!h || typeof h !== 'object' || Array.isArray(h)) { errors.push(`${hLabel}: must be an object`); continue; }
          const hKeyErr = checkAllowedKeys(h, ['ed25519PublicKeyHex', 'validFrom', 'validUntil', 'revokedAt', 'note'], hLabel);
          if (hKeyErr) errors.push(hKeyErr);
          const pk = parseEd25519PublicKeyHex(String(h.ed25519PublicKeyHex ?? ''));
          if (!pk.ok) errors.push(`${hLabel}: ${pk.error}`);
          else {
            if (seenHistKeys.has(pk.rawHex)) errors.push(`${hLabel}: duplicate key in keyHistory`);
            seenHistKeys.add(pk.rawHex);
          }
          if (typeof h.validFrom !== 'string' || !isoRe.test(h.validFrom)) errors.push(`${hLabel}: validFrom must be ISO-8601 date (YYYY-MM-DD...)`);
          if (h.validUntil !== undefined && (typeof h.validUntil !== 'string' || !isoRe.test(h.validUntil))) errors.push(`${hLabel}: validUntil must be ISO-8601 date`);
          if (h.revokedAt !== undefined && (typeof h.revokedAt !== 'string' || !isoRe.test(h.revokedAt))) errors.push(`${hLabel}: revokedAt must be ISO-8601 date`);
          if (typeof h.validFrom === 'string' && typeof h.validUntil === 'string' && h.validUntil < h.validFrom) {
            errors.push(`${hLabel}: validUntil cannot precede validFrom`);
          }
          if (h.note !== undefined && typeof h.note !== 'string') errors.push(`${hLabel}: note must be a string`);
        }
      }
    }

    members.push(m as unknown as CrewMemberRecord);
  }

  return {
    ok: errors.length === 0,
    errors,
    registrySha256,
    verifiedMembers: errors.length === 0 ? members.length : 0,
    ...(errors.length === 0 ? { registry: { v: 1, ownerKeyId: String(root.ownerKeyId), note: String(root.note ?? ''), members } } : {}),
  };
}

/** Collects all active, unrevoked Ed25519 public keys for a member on a given attestation date. */
function candidateKeysForDate(member: CrewMemberRecord, dateStr: string): { keys: KeyObject[]; errors: string[] } {
  const keys: KeyObject[] = [];
  const errors: string[] = [];
  const attDay = dateStr.slice(0, 10);
  if (member.ed25519PublicKeyHex) {
    const pk = parseEd25519PublicKeyHex(member.ed25519PublicKeyHex);
    if (pk.ok) keys.push(pk.key);
    else errors.push(pk.error);
  }
  if (Array.isArray(member.keyHistory)) {
    for (const h of member.keyHistory) {
      const fromDay = h.validFrom.slice(0, 10);
      const untilDay = h.validUntil ? h.validUntil.slice(0, 10) : null;
      const revokedDay = h.revokedAt ? h.revokedAt.slice(0, 10) : null;
      if (attDay < fromDay) continue;
      if (untilDay && attDay > untilDay) continue;
      if (revokedDay && attDay >= revokedDay) continue;
      const pk = parseEd25519PublicKeyHex(h.ed25519PublicKeyHex);
      if (pk.ok) keys.push(pk.key);
      else errors.push(pk.error);
    }
  }
  return { keys, errors };
}

/** Verifies a list of signed Ed25519 attestation JSON strings against a verified CrewRegistry, enforcing monotonic seq (anti-rollback). */
export function verifyAttestationsJson(rawAttestations: readonly string[], registry: CrewRegistry): VerifyResult {
  const errors: string[] = [];
  const byKeyId = new Map<string, CrewMemberRecord>();
  for (const m of registry.members) if (m.aiKeyId) byKeyId.set(m.aiKeyId, m);
  const lastSeq = new Map<string, number>();

  for (let idx = 0; idx < rawAttestations.length; idx++) {
    const label = `attestation[${idx}]`;
    const parsed = parseStrictJson(rawAttestations[idx]);
    if (!parsed.ok) { errors.push(`${label}: parse error: ${parsed.error}`); continue; }
    const obj = parsed.value as Record<string, unknown>;
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) { errors.push(`${label}: root must be object`); continue; }
    const kErr = checkAllowedKeys(obj, ['v', 'alg', 'releaseTag', 'commit', 'seq', 'actor', 'aiKeyId', 'recipeHash', 'role', 'summary', 'date', 'signature'], label);
    if (kErr) { errors.push(kErr); continue; }
    if (obj.v !== 1) { errors.push(`${label}: v must be 1`); continue; }
    if (obj.alg !== PROVENANCE_ALG) { errors.push(`${label}: unsupported alg "${String(obj.alg)}" (must be Ed25519)`); continue; }
    if (!Number.isInteger(obj.seq) || (obj.seq as number) < 1) { errors.push(`${label}: seq must be a positive integer`); continue; }
    for (const f of ['releaseTag', 'commit', 'actor', 'aiKeyId', 'recipeHash', 'role', 'summary', 'date', 'signature'] as const) {
      if (typeof obj[f] !== 'string' || !(obj[f] as string).trim()) { errors.push(`${label}: missing string field ${f}`); }
    }
    if (errors.length) continue;

    const att = obj as unknown as SignedAttestation;
    const member = byKeyId.get(att.aiKeyId);
    if (!member || !member.mask) { errors.push(`${label}: unknown or unminted aiKeyId "${att.aiKeyId}"`); continue; }
    if (att.recipeHash !== member.mask.recipeHash) {
      errors.push(`${label}: recipeHash mismatch (attestation "${att.recipeHash}", frozen mask "${member.mask.recipeHash}")`);
      continue;
    }
    if (!member.ed25519PublicKeyHex && (!member.keyHistory || member.keyHistory.length === 0)) {
      errors.push(`${label}: member "${member.name}" has no pinned ed25519PublicKeyHex or keyHistory in CREW_KEYS.json`);
      continue;
    }
    const candidates = candidateKeysForDate(member, att.date);
    if (candidates.errors.length) { errors.push(`${label}: ${candidates.errors.join('; ')}`); continue; }
    if (candidates.keys.length === 0) {
      errors.push(`${label}: no active unrevoked Ed25519 key for "${member.name}" on date ${att.date}`);
      continue;
    }

    // Monotonic seq anti-replay / anti-rollback per aiKeyId
    const prev = lastSeq.get(att.aiKeyId) ?? 0;
    if (att.seq <= prev) {
      errors.push(`${label}: non-monotonic seq ${att.seq} <= ${prev} for ${att.aiKeyId} (replay/rollback refused)`);
      continue;
    }

    // Strict 64-byte raw Ed25519 signature check
    const sigBuf = Buffer.from(att.signature, 'base64');
    if (sigBuf.length !== 64 || sigBuf.toString('base64') !== att.signature.trim()) {
      errors.push(`${label}: signature must be canonical base64 of exactly 64 bytes`);
      continue;
    }
    const payloadBytes = encodeAttestationPayload(att);
    const valid = candidates.keys.some(k => cryptoVerify(null, payloadBytes, k, sigBuf));
    if (!valid) {
      errors.push(`${label}: Ed25519 signature verification FAILED for ${att.actor} (${att.aiKeyId})`);
      continue;
    }
    lastSeq.set(att.aiKeyId, att.seq);
  }

  return {
    ok: errors.length === 0,
    errors,
    verifiedAttestations: errors.length === 0 ? rawAttestations.length : 0,
  };
}
