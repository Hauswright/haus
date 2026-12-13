// The passport: the only profile that leaves Home (T15). Built from fields the owner marked shareable; everything
// else stays home. Learned preferences from tainted input need the owner's confirmation first (review fix 6).

export interface Preference { key: string; value: string; learnedFrom: 'own-action' | 'own-message' | 'quoted-or-pasted'; confirmed: boolean; shareable: boolean }

// Only confirmed preferences shape behaviour. One learned from quoted or pasted text starts unconfirmed.
export function learn(list: Preference[], p: Omit<Preference, 'confirmed' | 'shareable'>): Preference[] {
  // Only the user's own actions and own messages count; anything else (pasted, fetched, a typo) waits for a yes.
  const confirmed = p.learnedFrom === 'own-action' || p.learnedFrom === 'own-message';
  return [...list.filter(x => x.key !== p.key), { ...p, confirmed, shareable: false }];
}

export function active(list: Preference[]): Preference[] { return list.filter(p => p.confirmed); }

export function passport(list: Preference[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of list) if (p.shareable && p.confirmed) out[p.key] = p.value;
  return out;
}

// A biome seed: the same person in the same room always gets the same biome, rebuilt from the passport alone.
import { sha256, canonical } from './ids.js';
export function biomeSeed(pass: Record<string, string>, roomId: string): string { return sha256(canonical({ pass, roomId })).slice(0, 16); }
