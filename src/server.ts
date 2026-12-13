// Home's local service (first runnable build). Serves your Home to this computer's browser and lets your own AI
// (through the Haus tool, mcp.ts) read and write the room.
//   - listens on 127.0.0.1 only; answers only to Host 127.0.0.1/localhost on its port (no DNS-rebinding pages)
//   - the browser gets a fresh secret cookie (HttpOnly, SameSite=Strict) when it opens Home; every browser write needs
//     that cookie AND an Origin of this very address, so other web pages can't post or sign for you
//   - an AI connection carries the AI secret from your data folder; it can read, post and propose plans, but it has
//     NO route to sign a plan: only you can, in the browser
//   - the AI pause (kill switch): while you have it on, every AI route answers 423 and nothing is read or written
//   - JSON bodies only, 64 KB max; strict CSP on every page
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { platform, release, arch, homedir } from 'node:os';
import { CSP } from './safe.js';
import { Room, aiToken, dataDir, plain, type Message } from './store.js';
import { STARTERS, validate } from './theme.js';
import { addToClaudeDesktop, claudeDesktopConfigs, type McpEntry } from './connect.js';
import { VERSION } from './version.js';
import { log, logTail } from './log.js';

export const PORT = Number(process.env.HAUS_PORT) || 4317;
// Caps so one runaway AI or tab can't stall Home (review round 9): open pages, waiting AI calls, AI writes a minute.
export const LIMITS = { streams: 20, waiters: 20, aiWritesPerMinute: 30 } as const;
export const MAX_BODY = 65536;
export const PAUSED = 'AI access to this Home is paused by the person. Nothing was read or changed. Tell them, and wait until they resume it in Haus.';
const TYPES: Record<string, string> = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', svg: 'image/svg+xml' };
// Path served -> asset name (the repo-relative file; inside Haus.exe the same names are embedded assets)
export const ASSETS: Record<string, string> = {
  '/': 'ui/room.html', '/room.css': 'ui/room.css', '/room.js': 'ui/room.js', '/icon.svg': 'ui/icon.svg',
  '/setup': 'ui/index.html', '/app.css': 'ui/app.css', '/app.js': 'ui/app.js',
  '/theme.js': 'dist/theme.js', '/mood.js': 'dist/mood.js', '/packs.js': 'dist/packs.js', '/play.js': 'dist/play.js',
  '/chime.js': 'dist/chime.js', '/duet.js': 'dist/duet.js',
};

let sea: { isSea(): boolean; getAsset(n: string, enc: string): string } | null = null;
try { const req = createRequire(process.argv[1] || process.cwd() + '/x'); sea = req('node:sea'); if (!sea!.isSea()) sea = null; } catch { sea = null; }
// Outside Haus.exe the files sit next to the compiled code (dist/..), wherever Haus was started from.
function root(): string {
  if (process.env.HAUS_ASSETS) return process.env.HAUS_ASSETS;
  try { return fileURLToPath(new URL('..', import.meta.url)); } catch { return join(dirname(process.argv[1] || '.'), '..'); }
}
const ROOT = sea ? '' : root();
export function asset(name: string): string {
  if (sea) return sea.getAsset(name, 'utf8');
  return readFileSync(join(ROOT, name), 'utf8');
}

const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
function cookie(req: IncomingMessage, name: string): string {
  for (const part of String(req.headers.cookie ?? '').split(';')) { const [k, ...v] = part.trim().split('='); if (k === name) return v.join('='); }
  return '';
}
// Diagnostics name the data folder without the account name in its path.
const tidy = (p: string) => { const h = homedir(); return h && p.startsWith(h) ? '~' + p.slice(h.length) : p; };
const TOO_BIG = Symbol('too big');
/** The JSON body of a request: undefined when it isn't JSON, TOO_BIG when it is over 64 KB (the rest is thrown away). */
function body(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve) => {
    let n = 0, over = Number(req.headers['content-length']) > MAX_BODY;
    const parts: Buffer[] = [];
    if (over) resolve(TOO_BIG);
    else if (!/^application\/json\b/.test(String(req.headers['content-type'] ?? ''))) { resolve(undefined); req.resume(); return; }
    req.on('data', (c: Buffer) => {
      n += c.length;
      if (over) { if (n > 64 * MAX_BODY) req.destroy(); return; }             // drained unread, up to 4 MB, then cut
      if (n > MAX_BODY) { over = true; parts.length = 0; resolve(TOO_BIG); } else parts.push(c);
    });
    req.on('end', () => { if (over) return; try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8'))); } catch { resolve(undefined); } });
    req.on('error', () => resolve(undefined));
  });
}

export interface HausServer { server: Server; room: Room; port: number; close(): Promise<void> }
export interface ServerOptions { port?: number; dir?: string; exePath?: string; /** tests: Claude Desktop settings files to write instead of the real ones */ claudeConfigs?: string[] }

export function startServer(opts: ServerOptions = {}): Promise<HausServer> {
  const port = opts.port ?? PORT;
  const room = new Room(opts.dir);
  const token = aiToken(opts.dir);
  const session = randomBytes(24).toString('hex');
  const waiters = new Set<{ message(m: Message): void; stop(): void }>();
  const aiWrites: number[] = [];
  const streams = new Set<ServerResponse>();
  let lastAi: { who: string; at: number } | null = null;        // who last used the AI door (this run only)
  const tell = (kind: string, data: unknown) => { const line = `event: ${kind}\ndata: ${JSON.stringify(data)}\n\n`; for (const s of streams) s.write(line); };
  room.on(e => {
    if (e.kind === 'message' && !e.data.ai) for (const w of [...waiters]) w.message(e.data);
    if (e.kind === 'pause' && e.data.paused) for (const w of [...waiters]) w.stop();
    tell(e.kind, e.data);
  });
  const base = { 'Content-Security-Policy': CSP + "; frame-ancestors 'none'", 'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cache-Control': 'no-store' };
  const json = (res: ServerResponse, code: number, v: unknown, extra: Record<string, string> = {}) => { res.writeHead(code, { ...base, 'Content-Type': 'application/json', ...extra }).end(JSON.stringify(v)); };
  const answer = (res: ServerResponse, r: object | string, bad = 400) => json(res, typeof r === 'string' ? bad : 200, typeof r === 'string' ? { error: r } : r);
  const origins = [`http://127.0.0.1:${port}`, `http://localhost:${port}`];
  const look = () => { const l = room.look(); return l ? validate(STARTERS[0], l).look : null; };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const host = String(req.headers.host ?? '');
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) { res.writeHead(421, base).end('wrong host'); return; }
    const url = new URL(req.url ?? '/', `http://${host}`);
    const path = url.pathname;

    // ---- your AI (the Haus tool) ----
    if (path.startsWith('/ai/')) {
      const auth = String(req.headers.authorization ?? '');
      if (!auth.startsWith('Bearer ') || !same(auth.slice(7), token)) { json(res, 401, { error: 'not connected' }); return; }
      if (room.paused()) { json(res, 423, { error: PAUSED, paused: true }); return; }
      const who = plain(req.headers['x-haus-ai'], 40).replace(/\s+/g, ' ') || 'AI';
      const fresh = !lastAi || lastAi.who !== who || Date.now() - lastAi.at > 5000;
      lastAi = { who, at: Date.now() };
      if (fresh) tell('presence', lastAi);
      let b: unknown;
      if (req.method === 'POST') { b = await body(req); if (b === TOO_BIG) { json(res, 413, { error: 'too large: 64 KB at most' }, { Connection: 'close' }); return; } }
      if (req.method === 'GET' && path === '/ai/room') {
        const since = Math.max(0, Number(url.searchParams.get('since')) || 0);
        json(res, 200, { messages: room.messages(since, 100), plans: room.plans().filter(p => p.state === 'waiting' || Date.now() - p.at < 86_400_000), last: room.lastId() }); return;
      }
      if (req.method === 'GET' && path === '/ai/wait') {
        const since = Math.max(0, Number(url.searchParams.get('since')) || 0);
        const ms = Math.min(50_000, Math.max(1000, Number(url.searchParams.get('timeout')) || 25_000));
        const ready = room.messages(since).filter(m => !m.ai);
        if (ready.length) { json(res, 200, { messages: ready, last: room.lastId() }); return; }
        let done = false;
        const finish = (code: number, v: unknown) => { if (done) return; done = true; waiters.delete(w); clearTimeout(timer); json(res, code, v); };
        const w = { message: (m: Message) => finish(200, { messages: [m], last: room.lastId() }), stop: () => finish(423, { error: PAUSED, paused: true }) };
        const timer = setTimeout(() => finish(200, { messages: [], last: room.lastId() }), ms);
        if (waiters.size >= LIMITS.waiters) { finish(429, { error: 'too many waiting; try again in a moment' }); return; }
        waiters.add(w); req.on('close', () => { done = true; waiters.delete(w); clearTimeout(timer); });
        return;
      }
      const m = /^\/ai\/plans\/([a-f0-9]{12})$/.exec(path);
      if (req.method === 'GET' && m) { const p = room.plan(m[1]); json(res, p ? 200 : 404, p ?? { error: 'no such plan' }); return; }
      if (req.method === 'POST') {
        const now = Date.now(); while (aiWrites.length && now - aiWrites[0] > 60_000) aiWrites.shift();
        if (aiWrites.length >= LIMITS.aiWritesPerMinute) { json(res, 429, { error: 'slow down: Home takes 30 AI writes a minute' }); return; }
        aiWrites.push(now);
      }
      if (req.method === 'POST' && path === '/ai/messages') {
        const j = b as { who?: unknown; text?: unknown } | undefined;
        answer(res, j ? room.post(String(j.who ?? who), true, j.text) : 'send JSON'); return;
      }
      if (req.method === 'POST' && path === '/ai/plans') {
        const j = b as { who?: unknown; title?: unknown; steps?: unknown } | undefined;
        answer(res, j ? room.propose(String(j.who ?? who), j.title, j.steps) : 'send JSON'); return;
      }
      if (req.method === 'POST' && path === '/ai/setup') {
        const j = b as { who?: unknown; look?: unknown; control?: unknown; why?: unknown } | undefined;
        if (!j || typeof j.look !== 'object' || j.look === null || Array.isArray(j.look)) { json(res, 400, { error: 'send look (an object), control and why' }); return; }
        const v = validate(STARTERS[0], j.look);
        const r = room.proposeSetup(String(j.who ?? who), { ...v.look }, j.control, j.why);
        if (typeof r !== 'string') tell('setup', r);
        answer(res, typeof r === 'string' ? r : { ...r, dropped: v.dropped }); return;
      }
      json(res, 404, { error: 'no such route' }); return;
    }

    // ---- you, in the browser ----
    if (path.startsWith('/api/')) {
      if (!same(cookie(req, 'haus'), session)) { json(res, 401, { error: 'open Home again from the Haus window' }); return; }
      if (req.method !== 'GET' && !origins.includes(String(req.headers.origin ?? ''))) { json(res, 403, { error: 'wrong origin' }); return; }
      let b: unknown;
      if (req.method === 'POST') { b = await body(req); if (b === TOO_BIG) { json(res, 413, { error: 'too large: 64 KB at most' }, { Connection: 'close' }); return; } }
      if (req.method === 'GET' && path === '/api/room') {
        json(res, 200, { version: VERSION, messages: room.messages(0, 300), plans: room.plans(), paused: room.paused(), ai: lastAi, look: look(), setup: room.setup() ?? null, control: room.control(),
          dataDir: opts.dir ?? dataDir(), connect: connectInfo(opts.exePath) }); return;
      }
      if (req.method === 'GET' && path === '/api/events') {
        res.writeHead(200, { ...base, 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
        if (streams.size >= LIMITS.streams) { json(res, 429, { error: 'too many open Haus pages; close some' }); return; }
        res.write(': open\n\n'); streams.add(res);
        const ping = setInterval(() => res.write(': ping\n\n'), 20_000);
        req.on('close', () => { clearInterval(ping); streams.delete(res); });
        return;
      }
      // Your own copy of the room, as a file.
      if (req.method === 'GET' && path === '/api/export') {
        json(res, 200, { app: 'Haus', version: VERSION, exportedAt: new Date().toISOString(), ...room.export() },
          { 'Content-Disposition': `attachment; filename="haus-room-${new Date().toISOString().slice(0, 10)}.json"` }); return;
      }
      // What helps when something is broken: version, system, counts and the event log. Never what anyone wrote.
      if (req.method === 'GET' && path === '/api/diagnostics') {
        json(res, 200, { version: VERSION, system: `${platform()} ${release()} ${arch()}`, node: process.versions.node, run: isExe() ? 'Haus.exe' : 'dev run',
          port, dataDir: tidy(opts.dir ?? dataDir()), paused: room.paused(), ai: lastAi ? { who: lastAi.who, secondsAgo: Math.round((Date.now() - lastAi.at) / 1000) } : null,
          counts: room.counts(), browsersOpen: streams.size, log: logTail(40) }); return;
      }
      if (req.method === 'POST' && path === '/api/messages') {
        const j = b as { text?: unknown } | undefined;
        answer(res, j ? room.post('you', false, j.text) : 'send JSON'); return;
      }
      if (req.method === 'POST' && path === '/api/pause') {
        const j = b as { paused?: unknown } | undefined;
        if (!j || typeof j.paused !== 'boolean') { json(res, 400, { error: 'say paused: true or false' }); return; }
        room.setPaused(j.paused); log(j.paused ? 'ai-paused' : 'ai-resumed');
        json(res, 200, { paused: room.paused() }); return;
      }
      // Your answer to your AI's setup suggestion. Approving applies its look and control level.
      if (req.method === 'POST' && path === '/api/setup') {
        const j = b as { approve?: unknown } | undefined;
        if (!j || typeof j.approve !== 'boolean') { json(res, 400, { error: 'say approve: true or false' }); return; }
        const r = room.decideSetup(j.approve, (j as { id?: unknown }).id);
        if (typeof r !== 'string') { tell('setup', r); if (j.approve) tell('look', look()); log(j.approve ? 'setup-approved' : 'setup-declined'); }
        answer(res, r, 409); return;
      }
      // The look chosen on the setup page, carried into the room. It passes the same gate as every look change.
      if (req.method === 'POST' && path === '/api/look') {
        const j = b as { look?: unknown } | undefined;
        if (!j || (j.look !== null && (typeof j.look !== 'object' || Array.isArray(j.look)))) { json(res, 400, { error: 'send a look, or null for the plain one' }); return; }
        room.setLook(j.look === null ? undefined : { ...validate(STARTERS[0], j.look).look });
        const l = look(); tell('look', l);
        json(res, 200, { look: l }); return;
      }
      // Writes the one entry mcpServers.haus into Claude Desktop's settings. Nothing in the request decides what is written.
      if (req.method === 'POST' && path === '/api/connect/claude-desktop') {
        const entry = connectInfo(opts.exePath).desktop.mcpServers.haus;
        const results = (opts.claudeConfigs ?? claudeDesktopConfigs()).map(f => addToClaudeDesktop(f, entry));
        const bad = results.find(r => !r.ok);
        log('connect-claude-desktop', { ok: !bad, files: results.length, created: results.some(r => r.ok && r.created) });
        json(res, bad ? 409 : 200, bad ? { error: bad.error, file: bad.file, results } : { ok: true, results }); return;
      }
      const m = /^\/api\/plans\/([a-f0-9]{12})$/.exec(path);
      if (req.method === 'POST' && m) {
        const j = b as { sign?: unknown } | undefined;
        if (!j || typeof j.sign !== 'boolean') { json(res, 400, { error: 'say sign: true or false' }); return; }
        const r = room.decide(m[1], j.sign);
        if (typeof r !== 'string') log(j.sign ? 'plan-signed' : 'plan-declined');
        answer(res, r, 409); return;
      }
      json(res, 404, { error: 'no such route' }); return;
    }

    // ---- pages and files ----
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { ...base, Allow: 'GET, HEAD' }).end(); return; }
    const name = ASSETS[path];
    if (!name) { res.writeHead(404, base).end('not here'); return; }
    let text: string;
    try { text = asset(name); } catch { res.writeHead(500, base).end(); return; }
    const headers: Record<string, string> = { ...base, 'Content-Type': TYPES[name.split('.').pop()!] ?? 'text/plain' };
    if (path === '/' || path === '/setup') headers['Set-Cookie'] = `haus=${session}; HttpOnly; SameSite=Strict; Path=/`;
    res.writeHead(200, headers).end(req.method === 'HEAD' ? undefined : text);
  };

  const server = createServer((req, res) => {
    handle(req, res).catch((e: unknown) => {
      log('server-error', { error: String((e as Error)?.message ?? e).slice(0, 120) });
      try { if (!res.headersSent) json(res, 500, { error: 'Haus hit an error. The Help tab has diagnostics.' }); else res.end(); } catch { /* the connection is gone */ }
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      resolve({ server, room, port, close: () => new Promise(r => { for (const w of [...waiters]) w.stop(); for (const s of streams) s.end(); server.closeAllConnections?.(); server.close(() => r()); }) });
    });
  });
}

/** What the "Connect your AI" panel shows: the command your own Claude Code / Claude Desktop runs to reach Home. */
export function connectInfo(exePath?: string) {
  const exe = exePath || process.execPath;
  // A dev run names Haus's own entry script (next to this file), whichever script started the service.
  let script = process.argv[1];
  try { script = fileURLToPath(new URL('./main.js', import.meta.url)); } catch { /* one bundled file: it is the entry */ }
  const args = exePath || isExe() ? ['--mcp'] : [script, '--mcp'];
  // A Home opened on its own folder or port (tests, a second Home) hands the same ones to the tool.
  const env: Record<string, string> = {};
  for (const k of ['HAUS_HOME', 'HAUS_PORT']) if (process.env[k]) env[k] = process.env[k]!;
  const entry: McpEntry = { command: exe, args, ...(Object.keys(env).length ? { env } : {}) };
  const q = (a: string) => /^[\w:\\/.=-]+$/.test(a) ? a : `"${a.replace(/"/g, '\\"')}"`;
  return {
    desktop: { mcpServers: { haus: entry } },
    code: `claude mcp add ${Object.entries(env).map(([k, v]) => `--env ${q(`${k}=${v}`)} `).join('')}haus -- ${[exe, ...args].map(q).join(' ')}`,
  };
}
export const isExe = () => !!sea;
