// What an AI can do in this Home right now, said to it plainly (owner, 2026-12-13: "inform AI if they have the
// ability within the app to do so"). One small text, made from the live state each time it is asked for: who the AI
// is here and where that name came from, the level it acts under and what that level permits, what always needs the
// person's own tap, the tools it has and when each is for, and the caps. The service fills `Can` (server.ts); the
// tool shows the text with the first read of a session, again whenever it changed, and in the MCP `instructions`
// when Home is already open. It stays under CAN_BUDGET bytes whatever the names are (test/can.test.mjs).
import { CONTROL_WORDS, CONTROL, STORE, TALK_ONLY_WORDS } from './store.js';

export const CAN_BUDGET = 1400;        // 1200 until round 11: level 4 now says what Haus signs by itself, and the caps name searches and waiting plans
export const CAN_HEAD = 'What you can do here';
/** How the connection came by its name: Haus's name for the app the person connected; a name the person typed when
 *  they connected another app; one the AI chose itself (once); one the person gave it afterwards; or, for a
 *  connection without a key of its own, only what its app calls itself. */
export type Named = 'haus' | 'typed' | 'self' | 'person' | 'said';
export interface Can { version: string; name: string; verified: boolean; named: Named; /** the AI app, as Haus calls it */ app: string; formerly?: string;
  canName: boolean; /** the person lets AIs ask Claude API, and it is on */ askClaude?: boolean; /** the level this AI acts under */ level: number; /** the level the person set for all their AIs */ room: number; /** its own limit, if the person set one */ cap?: number; /** on the lowest step: it reads and posts, and Haus refuses its other calls */ talkOnly?: boolean;
  writes: number; reads: number; searches?: number }

// Cut to a number of bytes, on a whole character: a name in any alphabet takes the same room.
const short = (s: string, bytes: number) => { if (Buffer.byteLength(s) <= bytes) return s; let out = ''; for (const ch of s) { if (Buffer.byteLength(out + ch) > bytes - 3) break; out += ch; } return `${out.trimEnd()}…`; };
// What each level lets an AI do in Haus as it is built today. 1 and 3 differ from 0 and 2 in what the AI is told.
const PERMITS = [
  'ask before you act. Every plan and every drafted task waits for the person.',
  'bring ideas unasked. Every plan and every drafted task still waits for the person.',
  'tasks you draft from talk go on the board at once, and they are told. Plans wait for their signature.',
  'as level 2, and your own work is yours to arrange. Plans wait for their signature.',
  'act without asking on room/board drafts (drafted tasks go on the board, and can be taken off). Every plan still waits for the person\'s signature.',
] as const;
/** Every tool by its word after `haus_`, grouped by what it is for. `choose_name` is offered only while it may be used. */
export const CAN_TOOLS = { read: ['read_room', 'wait_for_message', 'changes', 'search', 'route'], speak: ['post'], ask: ['ask'],
  work: ['propose_plan', 'plan_step', 'plans', 'check_plan', 'draft_from_talk'], board: ['tasks', 'task_add', 'task_update'],
  handoff: ['notes_read', 'notes_write'], also: ['status', 'propose_setup', 'friction', 'diagnostics'], name: ['choose_name'], claude: ['ask_claude'] } as const;
/** What a connection without its own key may use: it reads, posts, proposes and reports friction; nothing is kept by name. */
export const CAN_UNVERIFIED = ['read_room', 'wait_for_message', 'changes', 'search', 'route', 'post', 'propose_plan', 'plans', 'check_plan', 'tasks', 'notes_read', 'propose_setup', 'friction', 'diagnostics'] as const;

/** What an AI on the lowest step may use: every read, and post. */
export const TALK_ONLY_TOOLS = ['read_room', 'wait_for_message', 'changes', 'search', 'route', 'plans', 'check_plan', 'tasks', 'notes_read', 'diagnostics', 'post'] as const;

export function canText(c: Can): string {
  const level = Math.max(0, Math.min(CONTROL.max, Math.trunc(Number(c.level)) || 0)), name = short(String(c.name), 40);
  const how = c.named === 'said' ? 'the name your app gave, marked by Haus, because this connection has no key of its own'
    : c.named === 'self' ? 'a name you chose yourself, once'
    : c.named === 'person' ? 'the name the person gave you'
    : c.named === 'typed' ? 'the name the person typed when they connected you'
    : `the name Haus gives ${c.app || 'your app'}, which the person connected`;
  const who = `You are ${name}: ${how}${c.formerly ? ` (formerly ${short(c.formerly, 20)})` : ''}.${c.canName && !c.talkOnly ? ' You may pick your own name, once (choose_name).' : ''}`;
  const limited = c.cap !== undefined && c.cap < c.room ? ` They set level ${c.room} for all and limit you to ${level}.` : '';
  const lvl = `Level ${level} of ${CONTROL.max}, "${CONTROL_WORDS[level]}" (theirs to set): ${PERMITS[level]}${limited}`;
  if (c.talkOnly) return [`${CAN_HEAD} (Haus ${c.version}, now):`, who,
    `You are on the lowest step, "${TALK_ONLY_WORDS}", as every newly connected AI is. Haus answers your reads and takes your messages in the room. It refuses every other call of yours: tasks, plans, drafts, questions, notes, status and the rest.`,
    `Only the person raises this, in Haus (Permissions tab). No tool does. If you need more, say so in the room.`,
    `Tools you can use (haus_ + word): ${TALK_ONLY_TOOLS.join(', ').replace('route,', 'route (advice only),')}.`,
    `Limits: ${c.writes} writes, ${c.reads} reads${c.searches ? `, ${c.searches} searches` : ''} a minute; post ${STORE.maxText} characters.`].join('\n');
  const tap = `Needs the person: signing a plan, answering your question, approving your setup, their own tasks, and anything sensitive (security, permissions/keys/connections, money, deleting data, anything outside Haus: list it under vault). No tool changes the level, the pause or a connection.`;
  const t = CAN_TOOLS;
  const tools = c.verified
    ? `Tools (haus_ + word). Read: ${t.read.join(', ')}. Speak: ${t.speak.join('')}. Their decision: ${t.ask.join('')}. Work: ${t.work.join(', ')}. Board: ${t.board.join(', ')}. Handoff: ${t.handoff.join(', ')}. Also: status, propose_setup, friction (what in Haus slowed or confused you; kept on this PC), diagnostics.${c.askClaude ? ' ask_claude: one answer from Claude (API), on their credit.' : ''}`
    : `Tools you can use (haus_ + word): ${CAN_UNVERIFIED.join(', ')}. The board, notes, questions, drafts, status and plan steps open once the person reconnects you (Haus, "Connect AI").`;
  const caps = `Limits: ${c.writes} writes, ${c.reads} reads${c.searches ? `, ${c.searches} searches` : ''} a minute; post ${STORE.maxText} characters; ${STORE.maxPlansWaiting} plans, ${STORE.maxAsksWaiting} questions, ${STORE.maxDraftsWaiting} draft cards waiting; notes ${STORE.maxNotes}; plan ${STORE.maxSteps} steps.`;
  return [`${CAN_HEAD} (Haus ${c.version}, now):`, who, lvl, tap, tools, caps].join('\n');
}
