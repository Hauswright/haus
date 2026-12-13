// The Haus tool: how your own Claude Code or Claude Desktop reaches your Home. Your Claude app starts
// `Haus.exe --mcp` itself and talks to it over stdin/stdout (Model Context Protocol, JSON-RPC, one message per line).
// Haus never launches or logs in to any AI; it is a tool your AI chooses to use.
// If Home isn't open yet, this process opens the local service itself, so the room exists while your AI is connected.
import { createInterface } from 'node:readline';
import { platform, release, homedir } from 'node:os';
import { aiToken, dataDir } from './store.js';
import { startServer, PORT, isExe } from './server.js';
import { VERSION } from './version.js';
import { log, logTail } from './log.js';

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const BASE = `http://127.0.0.1:${PORT}`;
let who = 'AI';
let ownServer = false;

async function call(path: string, init: { method?: string; body?: unknown } = {}): Promise<any> {
  const r = await fetch(BASE + path, {
    method: init.method ?? 'GET',
    headers: { authorization: `Bearer ${aiToken()}`, 'x-haus-ai': who, ...(init.body ? { 'content-type': 'application/json' } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `Home answered ${r.status}`), { status: r.status });
  return j;
}
async function ensureHome() {
  try { await call('/ai/room?since=999999999'); return; } catch (e) { if (!/fetch failed|ECONNREFUSED/i.test(String((e as Error).message) + String((e as any).cause?.code ?? ''))) throw e; }
  await startServer({ exePath: isExe() ? process.execPath : undefined });
  ownServer = true; log('mcp-opened-home', { port: PORT });
}

const TOOLS = [
  { name: 'haus_read_room', description: 'Read your Home room in Haus: recent messages from the person and AIs, and plans waiting for their signature. Pass since (a message id) to get only newer ones.',
    inputSchema: { type: 'object', properties: { since: { type: 'integer', minimum: 0 } } } },
  { name: 'haus_wait_for_message', description: 'Wait (up to 50 seconds) for the person to write in the room. Returns their new messages, or none if they stayed quiet. Use it to listen while you work together.',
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
  { name: 'haus_check_plan', description: 'See whether the person has signed or declined a plan you proposed.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', pattern: '^[a-f0-9]{12}$' } }, required: ['id'] } },
  { name: 'haus_diagnostics', description: 'Version, system and the last events from the Haus log (never message text). Use it when something in Haus seems broken.',
    inputSchema: { type: 'object', properties: {} } },
];

const text = (t: string, isError = false) => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });
const fmt = (ms: any[]) => ms.map(m => `#${m.id} ${m.ai ? `${m.who} (AI)` : 'the person'}${m.plan ? ` [plan ${m.plan}]` : ''}: ${m.text}`).join('\n') || '(no new messages)';

async function useTool(name: string, a: any): Promise<any> {
  let trouble = '';
  // Diagnostics still answers when Home itself is the trouble; a pause (423) stops every tool alike.
  try { await ensureHome(); } catch (e: any) { if (name !== 'haus_diagnostics' || e.status === 423) throw e; trouble = String(e.message).slice(0, 120); }
  switch (name) {
    case 'haus_read_room': {
      const r = await call(`/ai/room?since=${Number(a?.since) || 0}`);
      const waiting = r.plans.filter((p: any) => p.state === 'waiting').map((p: any) => `plan ${p.id} by ${p.by}: ${p.title} (waiting)`);
      return text(`${fmt(r.messages)}${waiting.length ? '\n\nWaiting for signature:\n' + waiting.join('\n') : ''}\n\nlast id: ${r.last}. Home: ${BASE}/`);
    }
    case 'haus_wait_for_message': {
      const s = Math.min(50, Math.max(1, Number(a?.seconds) || 25));
      const r = await call(`/ai/wait?since=${Number(a?.since) || 0}&timeout=${s * 1000}`);
      return text(`${r.messages.length ? fmt(r.messages) : '(they stayed quiet)'}\n\nlast id: ${r.last}`);
    }
    case 'haus_post': { const m = await call('/ai/messages', { method: 'POST', body: { who, text: a?.text } }); return text(`posted #${m.id}`); }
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
          instructions: 'Haus is the person\'s Home: a room where they and their AIs work. Read the room first, propose a plan for anything that changes their files, and wait for their signature. If Haus says AI access is paused, tell the person and stop using Haus until they resume it.' } });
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
