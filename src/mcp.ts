// The Haus tool: how your own Claude Code or Claude Desktop reaches your Home. Your Claude app starts
// `Haus.exe --mcp` itself and talks to it over stdin/stdout (Model Context Protocol, JSON-RPC, one message per line).
// Haus never launches or logs in to any AI; it is a tool your AI chooses to use.
// If Home isn't open yet, this process opens the local service itself, so the room exists while your AI is connected.
import { createInterface } from 'node:readline';
import { platform, release, homedir } from 'node:os';
import { aiToken, dataDir } from './store.js';
import { startServer, PORT, isExe, type HausServer } from './server.js';
import { whoAnswers, NOT_HAUS, OLD_HAUS } from './hello.js';
import { VERSION } from './version.js';
import { log, logTail } from './log.js';

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const BASE = `http://127.0.0.1:${PORT}`;
let who = 'AI';
let ownServer = false;
let own: HausServer | null = null;
let quitByPerson = false;                  // the person pressed Quit Haus on a Home this tool had opened: don't reopen it
let unread = { count: 0, mentions: 0 };    // from the last answer: what this AI has not read in the room

/** The secret goes only to a service that has just proved it is this person's Haus (hello.ts). */
async function prove() {
  const answer = await whoAnswers(BASE, PORT, aiToken());
  if (answer === 'haus') return;
  log('not-haus', { port: PORT, answer });
  throw Object.assign(new Error(answer === 'old' ? OLD_HAUS : NOT_HAUS), { notHaus: true });
}
async function call(path: string, init: { method?: string; body?: unknown } = {}): Promise<any> {
  await prove();
  const r = await fetch(BASE + path, {
    method: init.method ?? 'GET', redirect: 'error',
    headers: { authorization: `Bearer ${aiToken()}`, 'x-haus-ai': who, ...(init.body ? { 'content-type': 'application/json' } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `Home answered ${r.status}`), { status: r.status });
  unread = { count: Number(r.headers.get('x-haus-unread')) || 0, mentions: Number(r.headers.get('x-haus-mentions')) || 0 };
  return j;
}
async function ensureHome() {
  try { await call('/ai/ping'); return; } catch (e) { if ((e as any).notHaus || !/fetch failed|ECONNREFUSED/i.test(String((e as Error).message) + String((e as any).cause?.code ?? ''))) throw e; }
  if (quitByPerson) throw new Error('The person quit Haus. Ask them to start Haus again when they want you back in the room.');
  own = await startServer({ exePath: isExe() ? process.execPath : undefined, onQuit: () => { quitByPerson = true; ownServer = false; const h = own; own = null; void h?.close(); } });
  ownServer = true; log('mcp-opened-home', { port: PORT });
}

const TOOLS = [
  { name: 'haus_read_room', description: 'Start here. Read your Home room in Haus: what is new since you last read it (from the person and other AIs; lines that call you by name are marked), plans waiting for the person\'s signature, and one line each on the task board and your handoff notes. Haus remembers what you have read, also across sessions. Pass since (a message id) to read again from that point.',
    inputSchema: { type: 'object', properties: { since: { type: 'integer', minimum: 0 } } } },
  { name: 'haus_wait_for_message', description: 'Wait (up to 50 seconds) for the person to write in the room, or for another AI to call you by name. Returns those messages, or none if it stayed quiet. Use it to listen while you work together.',
    inputSchema: { type: 'object', properties: { since: { type: 'integer', minimum: 0 }, seconds: { type: 'integer', minimum: 1, maximum: 50 } } } },
  { name: 'haus_post', description: 'Post a message in the room as yourself. Plain text; keep it honest and short.',
    inputSchema: { type: 'object', properties: { text: { type: 'string', maxLength: 8000 } }, required: ['text'] } },
  { name: 'haus_propose_plan', description: 'Propose a plan the person signs before you act. Only they can sign it, in Haus. Then check it with haus_check_plan.',
    inputSchema: { type: 'object', properties: { title: { type: 'string', maxLength: 200 }, steps: { type: 'array', items: { type: 'string', maxLength: 300 }, minItems: 1, maxItems: 20 } }, required: ['title', 'steps'] } },
  { name: 'haus_propose_setup', description: 'Suggest how the person\'s Haus Home should look and how freely you may act, from what you already know about them (their taste, when they work, how much they like on screen). They see a preview and approve or decline it in Haus; nothing applies before that. Fill only the look fields you have a reason for and say why in one or two honest sentences. control: 0 ask me first, 1 suggest, 2 act and tell me, 3 free in my space.',
    inputSchema: { type: 'object', properties: {
      look: { type: 'object', properties: {
        name: { type: 'string', maxLength: 40 }, bg: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' }, surface: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
        ink: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' }, muted: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' }, accent: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
        accent2: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' }, radius: { type: 'number', minimum: 0, maximum: 22 }, density: { type: 'integer', minimum: 0, maximum: 2 },
        border: { type: 'number', minimum: 0, maximum: 3 }, font: { type: 'string', enum: ['grotesk', 'humanist', 'serif', 'geometric', 'rounded', 'condensed'] },
        scale: { type: 'number', minimum: 0.85, maximum: 1.35 }, motion: { type: 'integer', minimum: 0, maximum: 2 }, glow: { type: 'number', minimum: 0, maximum: 1 } } },
      control: { type: 'integer', minimum: 0, maximum: 3 }, why: { type: 'string', maxLength: 400 } }, required: ['look', 'control', 'why'] } },
  { name: 'haus_tasks', description: 'The task board the person and all their AIs share: tasks that are open, doing or blocked, and those done in the last day, each with its owner and notes. Look before you start work, so two AIs don\'t do the same thing. done: true lists every finished task too.',
    inputSchema: { type: 'object', properties: { done: { type: 'boolean' } } } },
  { name: 'haus_task_add', description: 'Add a task to the shared board. status: open (default), doing, blocked or done. owner: "me" (you take it), "person" (it needs the person), another AI\'s name, or leave it out for nobody yet. notes: what done looks like, or why it is blocked.',
    inputSchema: { type: 'object', properties: { title: { type: 'string', maxLength: 200 }, notes: { type: 'string', maxLength: 2000 }, owner: { type: 'string', maxLength: 40 }, status: { type: 'string', enum: ['open', 'doing', 'blocked', 'done'] } }, required: ['title'] } },
  { name: 'haus_task_update', description: 'Change a task on the shared board: take it (status doing), finish it (done), mark it blocked with the reason in notes, or hand it on (owner: "me", "person", an AI\'s name, "" for nobody). Only the fields you send change; notes replace the old notes. A task someone else is doing is refused unless you send takeover: true; ask in the room first.',
    inputSchema: { type: 'object', properties: { id: { type: 'integer', minimum: 1 }, status: { type: 'string', enum: ['open', 'doing', 'blocked', 'done'] }, owner: { type: 'string', maxLength: 40 }, notes: { type: 'string', maxLength: 2000 }, title: { type: 'string', maxLength: 200 }, takeover: { type: 'boolean' } }, required: ['id'] } },
  { name: 'haus_notes_read', description: 'Read your handoff notes: what an earlier session of you left for this one. Read them when a session starts. of: another AI\'s name reads its notes instead (you can read them, not change them).',
    inputSchema: { type: 'object', properties: { of: { type: 'string', maxLength: 40 } } } },
  { name: 'haus_notes_write', description: 'Save your handoff notes for your next session: where you stopped, what comes next, what you learned about how the person likes to work. Plain text, 16000 characters at most. It replaces your notes; append: true adds to their end instead. The person and other AIs can read them, only you write them. Never put passwords or keys in them.',
    inputSchema: { type: 'object', properties: { text: { type: 'string', maxLength: 16000 }, append: { type: 'boolean' } }, required: ['text'] } },
  { name: 'haus_check_plan', description: 'See whether the person has signed or declined a plan you proposed.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', pattern: '^[a-f0-9]{12}$' } }, required: ['id'] } },
  { name: 'haus_diagnostics', description: 'Version, system and the last events from the Haus log (never message text). Use it when something in Haus seems broken.',
    inputSchema: { type: 'object', properties: {} } },
];

const text = (t: string, isError = false) => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });
const fmt = (ms: any[]) => ms.map(m => `${m.mention ? (m.unread ? '[new, calls you] ' : '[calls you] ') : m.unread ? '[new] ' : ''}#${m.id} ${m.ai ? `${m.who} (AI)` : 'the person'}${m.plan ? ` [plan ${m.plan}]` : ''}: ${m.text}`).join('\n') || '(no new messages)';
const day = (at: number) => new Date(at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
const owner = (o: unknown) => o === 'me' ? who : o;
const holder = (o: string) => !o ? 'nobody' : o === 'you' ? 'the person' : o === who ? 'you' : o;
const task = (t: any) => `task ${t.id} [${t.status}] ${t.title} (owner: ${holder(t.owner)})${t.notes ? `\n    notes: ${t.notes.replace(/\n/g, '\n    ')}` : ''}`;
const boardLine = (b: any) => `Board: ${b.open} open, ${b.doing} doing, ${b.blocked} blocked${b.yours?.length ? `; yours: ${b.yours.map((n: number) => `task ${n}`).join(', ')}` : ''} (haus_tasks).`;
// After a tool that isn't a read: one line when the room holds something this AI hasn't read.
const news = () => unread.count ? `\n${unread.count} new in the room${unread.mentions ? `, ${unread.mentions} calling you by name` : ''}: haus_read_room.` : '';

async function useTool(name: string, a: any): Promise<any> {
  let trouble = '';
  // Diagnostics still answers when Home itself is the trouble; a pause (423) stops every tool alike.
  try { await ensureHome(); } catch (e: any) { if (name !== 'haus_diagnostics' || e.status === 423) throw e; trouble = String(e.message).slice(0, 120); }
  switch (name) {
    case 'haus_read_room': {
      const asked = a?.since !== undefined && a?.since !== null;
      const r = await call(asked ? `/ai/room?since=${Number(a.since) || 0}` : '/ai/room');
      const waiting = r.plans.filter((p: any) => p.state === 'waiting').map((p: any) => `plan ${p.id} by ${p.by}: ${p.title} (waiting)`);
      const head = asked ? '' : r.unread ? `${r.unread} new since you last read${r.mentions ? `, ${r.mentions} calling you by name` : ''}.\n` : r.messages.length ? 'Nothing new since you last read. The last few, for context:\n' : '';
      const pad = r.notes ? `Your handoff notes: ${r.notes.size} characters, saved ${day(r.notes.at)} (haus_notes_read).` : 'You have no handoff notes yet (haus_notes_write before you stop).';
      return text(`${head}${fmt(r.messages)}${waiting.length ? '\n\nWaiting for signature:\n' + waiting.join('\n') : ''}\n\n${boardLine(r.board)}\n${pad}\nlast id: ${r.last}. Home: ${BASE}/`);
    }
    case 'haus_wait_for_message': {
      const s = Math.min(50, Math.max(1, Number(a?.seconds) || 25));
      const r = await call(`/ai/wait?since=${Number(a?.since) || 0}&timeout=${s * 1000}`);
      return text(`${r.messages.length ? fmt(r.messages) : '(they stayed quiet)'}\n\nlast id: ${r.last}`);
    }
    case 'haus_post': { const m = await call('/ai/messages', { method: 'POST', body: { who, text: a?.text } }); return text(`posted #${m.id}${news()}`); }
    case 'haus_tasks': {
      const r = await call(`/ai/tasks${a?.done === true ? '?done=1' : ''}`);
      return text(`${r.tasks.length ? r.tasks.map(task).join('\n') : '(the board is empty)'}\n\n${boardLine(r.board)}${news()}`);
    }
    case 'haus_task_add': { const t = await call('/ai/tasks', { method: 'POST', body: { title: a?.title, notes: a?.notes, owner: owner(a?.owner), status: a?.status } }); return text(`added ${task(t)}${news()}`); }
    case 'haus_task_update': {
      const t = await call(`/ai/tasks/${Math.trunc(Number(a?.id)) || 0}`, { method: 'POST', body: { title: a?.title, notes: a?.notes, owner: owner(a?.owner), status: a?.status, takeover: a?.takeover === true } });
      return text(`now ${task(t)}${news()}`);
    }
    case 'haus_notes_read': {
      const r = await call(`/ai/notes${a?.of ? `?of=${encodeURIComponent(String(a.of))}` : ''}`);
      const others = r.others.length ? `\n\nOther notes you can read (of: name): ${r.others.map((o: any) => `${o.ai} (${o.size} characters, ${day(o.at)})`).join(', ')}.` : '';
      const whose = r.own ? 'Your handoff notes' : `${r.ai}'s handoff notes (read only)`;
      return text(`${r.text ? `${whose}, saved ${day(r.at)}:\n${r.text}` : r.own ? 'You have no handoff notes yet. Save some with haus_notes_write before you stop.' : `${r.ai} has no handoff notes.`}${others}${news()}`);
    }
    case 'haus_notes_write': {
      const n = await call('/ai/notes', { method: 'POST', body: { text: a?.text, append: a?.append === true } });
      return text(`${n.text ? `saved: your handoff notes are ${n.text.length} of 16000 characters` : 'your handoff notes are cleared'}${news()}`);
    }
    case 'haus_propose_plan': {
      const p = await call('/ai/plans', { method: 'POST', body: { who, title: a?.title, steps: a?.steps } });
      return text(`plan ${p.id} is waiting for their signature in Haus (${BASE}/). Check it with haus_check_plan.`);
    }
    case 'haus_propose_setup': {
      const r = await call('/ai/setup', { method: 'POST', body: { who, look: a?.look, control: a?.control, why: a?.why } });
      return text(`Your suggestion is waiting in Haus for their approval (${BASE}/).${r.dropped?.length ? ` Haus left out: ${r.dropped.join(', ')} (outside what it can draw readably).` : ''} Colours are adjusted so text stays readable.`);
    }
    case 'haus_check_plan': { const p = await call(`/ai/plans/${String(a?.id ?? '')}`); return text(`plan ${p.id}: ${p.state}`); }
    case 'haus_diagnostics':
      return text([`Haus ${VERSION}`, `system: ${platform()} ${release()}, node ${process.versions.node}, ${isExe() ? 'Haus.exe' : 'dev run'}`,
        `data folder: ${dataDir().replace(homedir(), '~')}`, `Home: ${BASE}/ (${trouble ? `not reachable: ${trouble}` : ownServer ? 'opened by this tool' : 'already open'})`, 'recent log:', ...logTail(30)].join('\n'));
    default: throw Object.assign(new Error(`unknown tool ${name}`), { code: -32602 });
  }
}

export function runMcp(input = process.stdin, output = process.stdout) {
  const send = (m: unknown) => output.write(JSON.stringify(m) + '\n');
  const rl = createInterface({ input, crlfDelay: Infinity });
  log('mcp-start', { version: VERSION });
  rl.on('line', async (line) => {
    let msg: any;
    try { msg = JSON.parse(line); } catch { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }); return; }
    const { id, method, params } = msg ?? {};
    if (id === undefined || id === null) return;                     // notifications need no answer
    try {
      if (method === 'initialize') {
        const asked = String(params?.protocolVersion ?? '');
        const cn = String(params?.clientInfo?.name ?? '');
        who = /claude/i.test(cn) ? 'Claude' : /gemini|antigravity/i.test(cn) ? 'Gemini' : (cn.replace(/[^\w .-]/g, '').slice(0, 30) || 'AI');
        log('mcp-init', { client: cn.slice(0, 40), protocol: asked.slice(0, 20) });
        send({ jsonrpc: '2.0', id, result: { protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0], capabilities: { tools: {} },
          serverInfo: { name: 'haus', version: VERSION.slice(1) },
          instructions: 'Haus is the person\'s Home: a room where they and their AIs work, with a shared task board and handoff notes each AI keeps for its own next session. When a session starts: haus_read_room (what is new, the board, your notes in one answer), then haus_notes_read if you have notes. Take a task on the board before you work on it. Propose a plan for anything that changes their files, and wait for their signature. Before you stop, save where you are with haus_notes_write. If Haus says AI access is paused, tell the person and stop using Haus until they resume it.' } });
      } else if (method === 'ping') send({ jsonrpc: '2.0', id, result: {} });
      else if (method === 'tools/list') send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
      else if (method === 'tools/call') {
        try { send({ jsonrpc: '2.0', id, result: await useTool(String(params?.name), params?.arguments ?? {}) }); }
        catch (e: any) { if (e.code === -32602) throw e; log('tool-error', { tool: String(params?.name).slice(0, 40), error: String(e.message).slice(0, 120) }); send({ jsonrpc: '2.0', id, result: text(`Haus: ${e.message}`, true) }); }
      } else send({ jsonrpc: '2.0', id, error: { code: -32601, message: `no method ${method}` } });
    } catch (e: any) { send({ jsonrpc: '2.0', id, error: { code: e.code ?? -32603, message: String(e.message) } }); }
  });
  rl.on('close', () => { log('mcp-stop'); process.exit(0); });
}
