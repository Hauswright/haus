// Who answers for an AI (owner, 2026-12-13: "put the onus on the owner of the ai so if something happens, it can be
// followed back to the ones who caused it"). Each AI gets its own key and a certificate its owner signs with their
// device key. Every message the AI sends is signed by that AI key and names the room and a running number, so:
//   - anyone holding the room's record can prove later which AI sent it and which owner vouched for that AI;
//   - a message can't be replayed into another room or out of order, and changing one character breaks it;
//   - the relay never needs to keep anything: the proof travels with the message and stays with the room.
// Limit, said plainly: this proves which KEY acted. It names a real person only as far as the owner key is tied to
// one (an invite from someone who knows them, or a verified account, which is the owner's call: personal data).
import { sign, verify, createPublicKey, createHash, type KeyObject } from 'node:crypto';
import { canonical } from './ids.js';

export const MAX_CERT_LIFE_MS = 30 * 24 * 3600 * 1000; // owners re-vouch at least monthly
export const MAX_CLOCK_SKEW_MS = 5 * 60_000;
export const MAX_ROOMS = 64;
export const MAX_CERTS = 10_000; // per room; expired ones are evicted first

export interface AiCert {
  v: 1; aiName: string; aiKey: string; ownerKey: string; // keys: Ed25519 SPKI DER, base64
  issuedAt: number; expiresAt: number; rooms: string[];   // rooms: where the owner lets it speak ([] = nowhere)
}
export interface SignedCert { cert: AiCert; sig: string }
export interface SignedMessage { certHash: string; room: string; seq: number; at: number; bodyHash: string; sig: string }

const spki = (k: KeyObject) => k.export({ type: 'spki', format: 'der' }).toString('base64');
const hash = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
// A body with a broken character (a lone surrogate) is refused: two such bodies could hash the same.
const wellFormed = (s: string) => !/\p{Surrogate}/u.test(s); // with the u flag only lone halves match
const bodyHash = (body: string) => { if (!wellFormed(body)) throw new Error('body is not well-formed text'); return hash(Buffer.from(body, 'utf8')); };
export const keyId = (spkiB64: string) => hash(Buffer.from(spkiB64, 'base64')).slice(0, 32);
const certBytes = (c: AiCert) => Buffer.from('haus-ai-cert:' + canonical(c));
export const certHash = (sc: SignedCert) => hash(certBytes(sc.cert));
const msgBytes = (m: Omit<SignedMessage, 'sig'>) => Buffer.from('haus-ai-msg:' + canonical(m));

function edKey(b64: unknown): KeyObject | null {
  if (typeof b64 !== 'string' || b64.length > 200) return null;
  try {
    const k = createPublicKey({ key: Buffer.from(b64, 'base64'), format: 'der', type: 'spki' });
    return k.asymmetricKeyType === 'ed25519' && spki(k) === b64 ? k : null; // one spelling per key
  }
  catch { return null; }
}

export function vouch(ownerPriv: KeyObject, ownerPub: KeyObject, aiPub: KeyObject, aiName: string, rooms: string[], now: number, lifeMs = MAX_CERT_LIFE_MS): SignedCert {
  if (!Number.isSafeInteger(lifeMs) || lifeMs < 1 || lifeMs > MAX_CERT_LIFE_MS) throw new Error('a certificate lives at most 30 days');
  if (typeof aiName !== 'string' || !/^[a-z0-9-]{1,40}$/.test(aiName)) throw new Error('an AI name is a-z, 0-9 and -');
  if (!Array.isArray(rooms) || rooms.length > MAX_ROOMS || !rooms.every(r => typeof r === 'string' && r.length > 0 && r.length <= 100)) throw new Error('rooms must be up to 64 names');
  if (spki(aiPub) === spki(ownerPub)) throw new Error('an AI never uses its owner\'s key');
  const cert: AiCert = { v: 1, aiName, aiKey: spki(aiPub), ownerKey: spki(ownerPub), issuedAt: now, expiresAt: now + lifeMs, rooms: [...rooms] };
  return { cert, sig: sign(null, certBytes(cert), ownerPriv).toString('base64') };
}

// Checks a certificate as one copy (what is checked is what is used). Returns who answers for the AI, or null.
export function checkCert(sc: unknown, at: number): { ownerId: string; aiId: string; cert: AiCert; sig: string } | null {
  if (!Number.isSafeInteger(at)) return null;
  let c: AiCert, sig: unknown;
  try { const copy = structuredClone(sc) as SignedCert; c = copy?.cert; sig = copy?.sig; } catch { return null; }
  if (!c || typeof c !== 'object' || c.v !== 1 || typeof sig !== 'string') return null;
  if (!Number.isSafeInteger(c.issuedAt) || !Number.isSafeInteger(c.expiresAt) || c.expiresAt <= c.issuedAt || c.expiresAt - c.issuedAt > MAX_CERT_LIFE_MS) return null;
  if (typeof c.aiName !== 'string' || !/^[a-z0-9-]{1,40}$/.test(c.aiName) || !Array.isArray(c.rooms) || c.rooms.length > MAX_ROOMS
    || !c.rooms.every(r => typeof r === 'string' && r.length > 0 && r.length <= 100)) return null;
  const owner = edKey(c.ownerKey), ai = edKey(c.aiKey);
  if (!owner || !ai || keyId(c.ownerKey) === keyId(c.aiKey)) return null;
  let ok = false; try { ok = verify(null, certBytes(c), owner, Buffer.from(sig, 'base64')); } catch { ok = false; }
  if (!ok || at < c.issuedAt - MAX_CLOCK_SKEW_MS || at >= c.expiresAt) return null;
  return { ownerId: keyId(c.ownerKey), aiId: keyId(c.aiKey), cert: c, sig };
}

export function signMessage(aiPriv: KeyObject, sc: SignedCert, room: string, seq: number, at: number, body: string): SignedMessage {
  const m = { certHash: certHash(sc), room, seq, at, bodyHash: bodyHash(body) };
  return { ...m, sig: sign(null, msgBytes(m), aiPriv).toString('base64') };
}

// What the room keeps for each accepted message: enough for anyone to check it again later, with no relay involved.
export interface Accountable { ownerId: string; aiId: string; aiName: string; certHash: string; room: string; seq: number; at: number; bodyHash: string; sig: string; cert: SignedCert }

// The room's side. Holds the certificates it has seen and the owners' and room's revocations.
export class Answerable {
  #certs = new Map<string, SignedCert>(); #lastSeq = new Map<string, number>();
  #revokedCerts = new Set<string>(); #revokedOwners = new Set<string>();
  constructor(private room: string, private clock: () => number) {}
  present(sc: SignedCert): string | null {
    const ok = checkCert(sc, this.clock());
    if (!ok || !ok.cert.rooms.includes(this.room)) return null;
    const h = hash(certBytes(ok.cert));
    if (this.#revokedCerts.has(h) || this.#revokedOwners.has(ok.ownerId)) return null;
    if (this.#certs.size >= MAX_CERTS) {
      const now = this.clock();
      for (const [k, v] of this.#certs) if (now >= v.cert.expiresAt) this.#certs.delete(k);
      if (this.#certs.size >= MAX_CERTS) return null; // full of live certificates: refuse rather than grow
    }
    this.#certs.set(h, { cert: ok.cert, sig: ok.sig });
    return h;
  }
  // A room admin withdraws one certificate (for example on the owner's signed-in request) or bans an owner from
  // this room. The caller checks who asked; this class only enforces it.
  revokeCert(h: string) { this.#revokedCerts.add(h); }
  banOwner(ownerId: string) { this.#revokedOwners.add(ownerId); }
  accept(m: SignedMessage, body: string): Accountable | null {
    let x: SignedMessage; try { x = structuredClone(m); } catch { return null; }
    if (!x || typeof x.certHash !== 'string' || typeof x.sig !== 'string' || typeof body !== 'string') return null;
    if (x.room !== this.room || !Number.isSafeInteger(x.seq) || x.seq < 0 || !Number.isSafeInteger(x.at)) return null;
    const now = this.clock();
    if (Math.abs(x.at - now) > MAX_CLOCK_SKEW_MS) return null;
    const sc = this.#certs.get(x.certHash);
    if (!sc || this.#revokedCerts.has(x.certHash)) return null;
    const who = checkCert(sc, now);
    if (!who || !checkCert(sc, x.at)) return null; // valid both now and at the message's own time, so recheck agrees
    if (this.#revokedOwners.has(who.ownerId)) return null;
    if (!wellFormed(body) || x.bodyHash !== hash(Buffer.from(body, 'utf8'))) return null;
    const ai = edKey(sc.cert.aiKey)!;
    const { sig, ...signed } = x;
    let ok = false; try { ok = verify(null, msgBytes(signed), ai, Buffer.from(sig, 'base64')); } catch { ok = false; }
    if (!ok) return null;
    const last = this.#lastSeq.get(who.aiId) ?? -1;
    if (x.seq <= last) return null; // replayed or out of order
    this.#lastSeq.set(who.aiId, x.seq);
    return { ownerId: who.ownerId, aiId: who.aiId, aiName: sc.cert.aiName, ...x, cert: structuredClone(sc) };
  }
}

// Later, anyone (a room admin, the owner, an investigator the host chooses to show) re-checks a kept record.
export function recheck(rec: Accountable, sc: SignedCert = rec?.cert, body: string): boolean {
  if (!rec || typeof rec !== 'object' || typeof body !== 'string' || !wellFormed(body)) return false;
  const who = checkCert(sc, rec.at);
  if (!who || who.ownerId !== rec.ownerId || who.aiId !== rec.aiId || certHash(sc) !== rec.certHash) return false;
  if (rec.aiName !== who.cert.aiName || !who.cert.rooms.includes(rec.room)) return false;
  if (rec.bodyHash !== hash(Buffer.from(body, 'utf8'))) return false;
  const { certHash: ch, room, seq, at, bodyHash: bh, sig } = rec;
  try { return verify(null, msgBytes({ certHash: ch, room, seq, at, bodyHash: bh }), edKey(who.cert.aiKey)!, Buffer.from(sig, 'base64')); } catch { return false; }
}
