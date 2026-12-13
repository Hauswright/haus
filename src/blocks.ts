// Blocking (owner, 2026-12-13): "a simple block system that also makes it so no interactions between you and your AI
// can happen with theirs. no shared private spaces, and warnings when people you have blocked are in spaces you're
// about to join". Recognition (seeing someone's face in a shared room) is like sharing a Discord server: allowed.
// Rules:
//  - A block is between PEOPLE and covers every AI each of them owns, both ways, whoever blocked whom.
//  - Blocked pairs can't interact: no mentions, replies, help offers, reviews, invites, or AI-to-AI messages.
//  - No space owned by either of the pair (a DM, their own room, a biome visit) may hold both. A space owned by a
//    third person may (owner: "the person blocking the other proceeds at their own risk"), after a join warning;
//    their messages are folded away for the person who blocked, and they still can't interact.
//  - Join warnings go ONLY to the person who blocked. The blocked person is never told, and never warned that the
//    person who blocked them is in a room (that would turn the warning into a way to find someone).
// Browser-safe (no imports).

export const BLOCKS_MAX = 5000;

export class Blocks {
  #by = new Map<string, Set<string>>();
  constructor(private ownerOf: (id: string) => string | undefined) {}
  #person(id: string) { return this.ownerOf(id) ?? id; }        // an AI maps to its owner; a person to themselves
  block(by: string, target: string): boolean {
    const a = this.#person(by), b = this.#person(target);
    if (a !== by || a === b) return false;                       // only a person blocks, and not themselves
    const set = this.#by.get(a) ?? new Set<string>();
    if (set.size >= BLOCKS_MAX && !set.has(b)) return false;
    set.add(b); this.#by.set(a, set); return true;
  }
  unblock(by: string, target: string): boolean { return this.#by.get(by)?.delete(this.#person(target)) ?? false; }
  // My own list (only I can see it).
  myBlocks(me: string): string[] { return [...(this.#by.get(me) ?? [])]; }
  // Either side blocked the other: no interaction between them or any of their AIs.
  canInteract(x: string, y: string): boolean {
    const a = this.#person(x), b = this.#person(y);
    if (a === b) return true;
    return !this.#by.get(a)?.has(b) && !this.#by.get(b)?.has(a);
  }
  // May these members share a space owned by `owner`? Refused if the owner (or a DM with no owner) is part of a
  // blocked pair inside it; a third person's space is fine.
  canShare(members: readonly string[], owner?: string): boolean {
    const people = [...new Set(members.map(m => this.#person(m)))], host = owner === undefined ? undefined : this.#person(owner);
    for (let i = 0; i < people.length; i++) for (let j = i + 1; j < people.length; j++) {
      if (this.canInteract(people[i], people[j])) continue;
      if (host === undefined || host === people[i] || host === people[j]) return false;
    }
    return true;
  }
  // Before joining: which people I blocked are in this room (by them or their AIs). Never reveals who blocked me.
  joinWarnings(me: string, roomMembers: readonly string[]): string[] {
    const mine = this.#by.get(me); if (!mine) return [];
    return [...new Set(roomMembers.map(m => this.#person(m)).filter(p => mine.has(p)))];
  }
  // In a public room, a message from someone I blocked (or their AI) is folded for me.
  folded(viewer: string, author: string): boolean { return this.#by.get(this.#person(viewer))?.has(this.#person(author)) ?? false; }
}
