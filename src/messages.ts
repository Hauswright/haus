// Messages, stored in SQLite (built into Node). Every message is stamped by the server from the authenticated sender:
// who wrote it (human, AI, visitor AI, add-on), for whom, and which audience may read it. A client can't set or
// forge these fields; anything it sends besides the text is ignored (T1, T12).
import { DatabaseSync } from 'node:sqlite';
import type { ActorKind } from './policy.js';

export interface Sender { id: string; kind: ActorKind; forUser?: string }
export interface Stored { id: number; thread: string; senderId: string; senderKind: ActorKind; forUser: string | null; body: string; at: number; trusted: number }
export const MAX_BODY = 20_000;

export class MessageStore {
  #db: DatabaseSync;
  constructor(path = ':memory:') {
    this.#db = new DatabaseSync(path);
    this.#db.exec(`CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT, thread TEXT NOT NULL, sender_id TEXT NOT NULL, sender_kind TEXT NOT NULL,
      for_user TEXT, body TEXT NOT NULL, at INTEGER NOT NULL, trusted INTEGER NOT NULL)`);
  }

  // `sender` comes from the verified session or token, never from the request body.
  post(sender: Sender, thread: string, input: unknown, now = Date.now()): Stored {
    const body = typeof input === 'object' && input !== null && 'text' in input ? (input as { text: unknown }).text : input;
    if (typeof body !== 'string' || body.length === 0 || body.length > MAX_BODY) throw new Error('text must be 1..20000 characters');
    if (!/^[a-z0-9:_-]{1,64}$/.test(thread)) throw new Error('bad thread id');
    // Only a human writing in their own name counts as a trusted instruction source for their own AI.
    const trusted = sender.kind === 'human' ? 1 : 0;
    const r = this.#db.prepare('INSERT INTO messages (thread, sender_id, sender_kind, for_user, body, at, trusted) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(thread, sender.id, sender.kind, sender.forUser ?? null, body, now, trusted);
    return this.get(Number(r.lastInsertRowid))!;
  }

  get(id: number): Stored | undefined {
    const row = this.#db.prepare('SELECT id, thread, sender_id, sender_kind, for_user, body, at, trusted FROM messages WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row && { id: Number(row.id), thread: String(row.thread), senderId: String(row.sender_id), senderKind: row.sender_kind as ActorKind, forUser: (row.for_user as string) ?? null, body: String(row.body), at: Number(row.at), trusted: Number(row.trusted) };
  }

  thread(thread: string, limit = 100): Stored[] {
    const rows = this.#db.prepare('SELECT id FROM messages WHERE thread = ? ORDER BY id DESC LIMIT ?').all(thread, Number.isInteger(limit) ? Math.max(1, Math.min(limit, 500)) : 100) as { id: number }[];
    return rows.reverse().map(r => this.get(Number(r.id))!);
  }

  // What an AI may treat as an instruction: only its own user's messages. Everything else is data.
  instructionsFor(aiForUser: string, m: Stored): boolean { return m.senderKind === 'human' && m.senderId === aiForUser && m.trusted === 1; }
}
