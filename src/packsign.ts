// Server side: a pack from anyone other than Haus is offered only if its publisher signed it with a key the room's
// admin has chosen to trust. The signature covers the canonical pack data, so changing one number breaks it.
// The data must also pass the same gate (checkPack) as our own packs: a signature vouches for who made it, not that it's safe.
import { sign, verify, type KeyObject } from 'node:crypto';
import { canonical } from './ids.js';
import { checkPack, HAUS_PACKS, type Pack } from './packs.js';

const bytes = (p: Pack) => Buffer.from('haus-pack-v1\n' + canonical(p));
export function signPack(pack: Pack, publisherPriv: KeyObject): string { return sign(null, bytes(checkPack(pack)), publisherPriv).toString('base64'); }

export class PackShelf {
  #trusted = new Map<string, KeyObject>(); #packs = new Map<string, Pack>();
  // Only an admin adds a publisher (protected zone: what can be drawn in everyone's room).
  trust(byAdmin: boolean, publisher: string, key: KeyObject): boolean {
    if (!byAdmin || publisher === 'haus' || key.asymmetricKeyType !== 'ed25519' || key.type !== 'public') return false;
    this.#trusted.set(publisher, key); return true;
  }
  distrust(byAdmin: boolean, publisher: string): boolean {
    if (!byAdmin || !this.#trusted.delete(publisher)) return false;
    for (const [id, p] of this.#packs) if (p.by === publisher) this.#packs.delete(id);
    return true;
  }
  // 'ok', or why not. A newer version of a pack replaces the older; never the other way round.
  offer(raw: unknown, sig: string): 'ok' | 'bad-data' | 'unknown-publisher' | 'bad-signature' | 'older' | 'taken' {
    let pack: Pack; try { pack = checkPack(raw); } catch { return 'bad-data'; }
    const key = this.#trusted.get(pack.by); if (!key) return 'unknown-publisher';
    let ok = false; try { ok = typeof sig === 'string' && verify(null, bytes(pack), key, Buffer.from(sig, 'base64')); } catch { ok = false; }
    if (!ok) return 'bad-signature';
    if (HAUS_PACKS.some(h => h.id === pack.id)) return 'taken';
    const cur = this.#packs.get(pack.id);
    if (cur && cur.by !== pack.by) return 'taken';
    if (cur && cur.version >= pack.version) return 'older';
    this.#packs.set(pack.id, pack); return 'ok';
  }
  list(): Pack[] { return [...this.#packs.values()].map(p => structuredClone(p)); }
}
