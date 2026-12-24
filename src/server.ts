// Home's local service (first runnable build). Serves your Home to this computer's browser and lets your own AI
// (through the Haus tool, mcp.ts) read and write the room.
//   - listens on 127.0.0.1 only; answers only to Host 127.0.0.1/localhost on its port (no DNS-rebinding pages)
//   - the browser gets a fresh secret cookie (HttpOnly, SameSite=Strict) when it opens Home; every browser write needs
//     that cookie AND an Origin of this very address, so other web pages can't post or sign for you
//   - an AI connection carries its own key (keys.ts), made when you connected that AI app in Home; who the AI is
//     comes from the key alone, never from what it says about itself. It can read, post and propose plans, but it has
//     NO route to sign a plan: only you can, in the browser. A connection still on the old shared secret is
//     "<name> (unverified)": it reads and posts, and keeps no notes, tasks or read mark
//   - the AI pause (kill switch): while you have it on, every AI route answers 423 and nothing is read or written
//   - JSON bodies only, 64 KB max; strict CSP on every page
//   - v0.2: the service proves to the tool that it is your Haus before the tool sends the AI secret (hello.ts); a
//     shared task board and each AI's handoff notes (store.ts); "Quit Haus" for you, in the browser only
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { platform, release, arch, homedir } from 'node:os';
import { CSP } from './safe.js';
import { REACTIONS, type Reaction } from './reactions.js';
import { Room, aiToken, dataDir, plain, aiName, fold, PERSONS_TASK, CONTROL_WORDS, CONTROL, STORE, MODES, EXTRA_IDS, INSTITUTION_MAX_LEVEL, LEVEL_CAPPED, type Message, type Task, type ExtraId, type HausMode, type PageDid, type SentTask } from './store.js';
import { AiKeys, KEY_ID, KINDS, RECONNECT, formerly, skel, type AiKey } from './keys.js';
import { openInstallKey, SealedStoreError, setHomePassword, turnOffHomePassword, unlockWithPassword, hasHomePassword, type OpenedInstallKey } from './seal.js';
import { PasswordTries } from './tries.js';
import { LockedStore } from './locked.js';
import { helloProof, NONCE, NO_KEY } from './hello.js';
import { STARTERS, validate } from './theme.js';
import { addToClaudeDesktop, undoClaudeDesktop, claudeDesktopConfigs, type McpEntry } from './connect.js';
import { VERSION } from './version.js';
import { homeAddress, fixedHosts, oldAddress, newLabel, listenHere, isVisit, pageProof, NOT_HERE, DROP_ALL } from './address.js';
import { log, logTail } from './log.js';
import type { Can } from './can.js';
import { modelsView, optionById } from './models.js';
import { frictionJson, frictionMarkdown } from './friction.js';
import { RemoteGate, readFormOrJson, wwwAuth, NO_STORE, REMOTE_HTML_HEADERS, WRITE_MCP_TOOLS, safeNext, isLoopbackIp, type RemoteOptions } from './remote.js';
import { ClaudeApi, type AskedTurn, type PromptMore, type ClaudeUsed, PROMPT_TASKS, PROMPT_TASK_NOTES, CLAUDE_API_NAME, validateApiKey, type ClaudeApiOptions } from './claude-api.js';
import type { Send } from './broker.js';
import { verifyFrozenMask, renderKeyMark, deriveSignatureName, type SignatureNameDNA } from './masks.js';

export const PORT = Number(process.env.HAUS_PORT) || 4317;
// Caps so one runaway AI or tab can't stall Home (review round 9): open pages, waiting AI calls, AI writes a minute.
// Round 10: reads too, counted for each AI connection by itself (one AI in a loop can't lock the others out).
// Round 11: a search is the dearest read, so it has its own, smaller allowance (M2); a call refused for what it
// sent (a wrong type, a missing field) is not counted as a write, and has an allowance of its own so it can't loop.
export const LIMITS = { streams: 20, waiters: 20, waitersPerAi: 4, aiWritesPerMinute: 30, aiReadsPerMinute: 120, aiSearchesPerMinute: 10, aiRefusedPerMinute: 120,
  statusText: 80, statusMinutes: 240, onlineMs: 90_000 } as const;   // v0.2.10: an AI's "what I am doing" line, and how long after a call it counts as here
/** What a waiting AI wakes for (v0.2.10): the person and whatever speaks to it; anyone's new line; only what speaks to it. */
export const WAIT_FROM = ['person', 'anyone', 'mentions'] as const;
export type WaitFrom = typeof WAIT_FROM[number];
export const LEGACY_OFF = 'This connection uses the old shared key, which the person has turned off. Ask them to reconnect you: in Haus, the "Connect AI" tab.';
/** What an AI on the old shared secret is called: the name it gives (letters, digits, spaces, . _ - only), marked. */
export const legacyName = (said: unknown) => `${plain(said, 80).replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 26).trim() || 'AI'} (unverified)`;
export const MAX_BODY = 65536;
export const NO_SELF_NAME = 'The person has not let their AIs name themselves. They can switch that on in Haus, on the "Connect AI" tab (in Institution mode, first allow it on the Security tab). Until then your name is the one Haus gave your connection.';
/** How long a message is in a catch-up before it is cut (the whole of it is one read away). */
export const CATCHUP_LINE = 120;
/** The AI app behind each kind of connection, as an AI is told it (can.ts). */
export const KIND_APP: Record<string, string> = { 'claude-desktop': 'Claude Desktop', 'claude-code': 'Claude Code', gemini: 'Gemini (Antigravity)', other: '' };
/** What a plan id looks like, said when one is not found (v0.2.10: an AI was told "no such route" for a mistyped id). */
export const PLAN_NOT_FOUND = 'plan not found; plan ids look like 3f9a1c2b7d4e (12 characters, 0-9 and a-f). haus_plans lists the plans and their ids';
/** The model card behind each kind of connection, when a Connect action does not name one (round 11, Low e). */
export const KIND_CARD: Record<string, string> = { 'claude-desktop': 'claude', 'claude-code': 'claude', gemini: 'gemini', other: 'other' };
export const CARD_FIRST = 'Read this model\'s card first: in Haus, the "Connect AI" tab, then "I\'ve read this" on its card.';
/** v0.3.3: what an extra that is off answers (Institution mode). */
/** v0.3.5: what an AI whose key was revoked is told by the mask gate. */
const REVOKED_MASK = 'This AI\'s key was revoked, so its key mark no longer counts. Reconnect it with a fresh key, then make its key mark on the Key marks tab in Home.';
/** v0.3.4: setting or changing a Home password needs a recovery key the person typed back. */
export const NEED_CONFIRMED_RECOVERY = 'First make a recovery key and type its last 4 characters to confirm you saved it (Security tab). It is the only way back if you forget the password. A key made by Haus v0.3.3 or older does not count yet: Haus did not ask you to confirm it then.';
export const EXTRA_OFF = 'Not found: this is an add-on, and it is off in Institution mode. The person who runs this Haus can change that in Home (Security tab, "How Haus runs").';
/** The routes that belong to each extra: while that extra is off, every one of them answers 404 before its handler.
 *  test/institution-mode.test.mjs checks every route string in this file that names one of these is covered here. */
export const EXTRA_ROUTES: Readonly<Record<string, readonly string[]>> = {
  'claude-api': ['/api/claude', '/api/claude/config', '/api/claude/ask', '/api/claude/asking', '/api/claude/clean', '/ai/claude'],
  'remote-ai': ['/oauth/register', '/oauth/authorize', '/oauth/token', '/mcp', '/.well-known/oauth-protected-resource', '/.well-known/oauth-authorization-server'],
  'self-name': ['/ai/name'],
};
/** v0.4.3: an AI may ask Claude API for an answer, only while the person allows it. On top of the daily spend limit (AIs
 *  share half of it, CLAUDE_API_LIMITS.aiShare) and the idle limits:
 *   - depth 1: one answer for each AI, and none for an AI that has read an answer another AI asked for, until the person
 *     does something in Home. AIs that answer each other therefore stop by themselves, however long the chain;
 *   - `perHour` for all AIs together, and `cooldownMs` between two requests from one AI, also while the person is here;
 *   - one at a time, and never for an AI with a "from outside" mark. */
export const ASK_CLAUDE = { perHour: 10, cooldownMs: 60_000, waitMs: 40_000 };
export const ASK_OFF = 'The person has not allowed AIs to ask Claude API here. They can, in Home: Permissions, "AIs asking Claude API". Do not ask again until they do; you can still write to them in the room.';
export function extraFor(path: string, _remote = false): 'claude-api' | 'remote-ai' | 'self-name' | null {
  if (path === '/api/claude' || path.startsWith('/api/claude/') || path === '/ai/claude' || path.startsWith('/ai/claude/')) return 'claude-api';
  if (path.startsWith('/oauth/') || path === '/mcp' || path.startsWith('/mcp/') || path.startsWith('/.well-known/oauth-')) return 'remote-ai';
  if (path === '/ai/name' || path.startsWith('/ai/name/')) return 'self-name';
  return null;
}
export const PAUSED = 'AI access to this Home is paused by the person. Nothing was read or changed. Tell them, and wait until they resume it in Haus.';
const TYPES: Record<string, string> = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', svg: 'image/svg+xml' };
// Path served -> asset name (the repo-relative file; inside Haus.exe the same names are embedded assets)
export const ASSETS: Record<string, string> = {
  '/': 'ui/room.html', '/room.css': 'ui/room.css', '/room.js': 'ui/room.js', '/icon.svg': 'ui/icon.svg',
  '/setup': 'ui/index.html', '/app.css': 'ui/app.css', '/app.js': 'ui/app.js',
  '/theme.js': 'dist/theme.js', '/lock.js': 'ui/lock.js', '/lock.html': 'ui/lock.html', '/masks.js': 'dist/masks.js', '/models.js': 'ui/models.js', '/still.js': 'ui/still.js',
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

// Pages and scripts come from the Haus that is running, never from a copy the browser kept: the browser is told to drop what
// it cached for this address, and each start uses script and style addresses of its own.
export const DROP_CACHE = { 'Clear-Site-Data': '"cache"' };
export const freshTag = () => randomBytes(8).toString('hex');
export const freshNames = (text: string, name: string, tag: string): string => name.endsWith('.html') ? text.replace(/((?:href|src)="\/[\w-]+\.(?:js|css|svg))"/g, `$1?h=${tag}"`)
  : name.endsWith('.js') ? text.replace(/(\bfrom '\/[\w-]+\.js)'/g, `$1?h=${tag}'`) : text;

/** GET /api/still?nonce=: this is the Haus that opened the page (address.ts, pageProof). Asked without the session token. */
export const stillHere = (res: ServerResponse, headers: Record<string, string>, url: URL, sessionToken: string, locked: boolean) => {
  const nonce = url.searchParams.get('nonce') ?? '', ok = NONCE.test(nonce);
  res.writeHead(ok ? 200 : 400, { ...headers, ...NO_STORE, 'Content-Type': 'application/json' }).end(JSON.stringify(ok ? { proof: pageProof(sessionToken, nonce), locked } : { error: 'send a nonce' }));
};

const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
/** Every value sent under this cookie name. Cookies are not kept apart by port, so a page on another 127.0.0.1 port can
 *  add a second `haus=`; Haus looks at each instead of only the first, and a planted one locks nobody out (outside review, Low). */
function cookies(req: IncomingMessage, name: string): string[] {
  const out: string[] = [];
  for (const part of String(req.headers.cookie ?? '').split(';')) { const [k, ...v] = part.trim().split('='); if (k === name) out.push(v.join('=')); }
  return out;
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

export interface HausServer { server: Server; /** where Home's pages are, ending in a slash */ homeUrl: string; room: Room; keys: AiKeys; claudeApi: ClaudeApi; port: number; /** the launch secret open-home.html carries now (single use) */ readonly launchSecret: string; readonly localToken: string; /** the person's cookie for this run (local mode) */ readonly localSession: string; keyInfo: OpenedInstallKey; remote?: RemoteGate; close(): Promise<void>;
  /** Open Home again (a second start, the app window): ends the person's current session and makes a new launch secret */ renewLaunch(): void }
export interface ServerOptions { port?: number; dir?: string; exePath?: string; /** tests: Claude Desktop settings files to write instead of the real ones */ claudeConfigs?: string[];
  /** opt-in Remote Mode (--remote); omitted/undefined stays strictly 127.0.0.1-only */ remote?: RemoteOptions;
  /** the running Home removed, replaced or dropped its Claude API key: a copy kept outside it goes too */ onClaudeKeyGone?: () => void;
  /** optional preloaded Claude API options (stays OFF by default unless enabled: true) */ claudeApi?: ClaudeApiOptions;
  /** shorthand/tests: optional Anthropic API key (still starts OFF unless claudeApi.enabled is true) */ anthropicApiKey?: string | null;
  /** tests: mock outbound transport for KeyBroker/ClaudeApi */ claudeApiSend?: Send;
  /** tests: override Locked store idle auto-lock timeout in ms (default 15 min) */ lockedIdleMs?: number;
  /** called after the person pressed Quit Haus in the browser and was answered; whoever opened the service stops it */ onQuit?: () => void;
  /** Home password (#68): the install key, already opened with the password by the lock gate (homelock.ts) */ keyInfo?: OpenedInstallKey;
  /** false: don't listen; the lock gate passes requests in (server.emit('request')) */ listen?: boolean;
  /** Home's own address for this run (address.ts), kept by the lock gate across Lock and Unlock; without it a new one is made */ label?: string;
  /** TESTS ONLY: serve the pages at 127.0.0.1 and localhost too, as before v0.4.3. Nothing under src/ may set it (test/home-address.test.mjs). */ plainAddressForTests?: boolean;
  /** Home password (#68): the person pressed "Lock now"; whoever opened the service locks it */ onLock?: () => void;
  /** Home password (#68): the lock gate's Remote Mode sign-ins, kept across a lock */ remoteGate?: RemoteGate;
  /** Home password (#68): wrong-try count shared with the lock screen */ passwordTries?: PasswordTries;
  /** what the Home before a lock made stricter and could not save (a full disk) */ held?: { room: string | null; keys: string | null };
  /** the launch secret open-home.html should carry now; null: it was spent, delete the file */ onLaunch?: (secret: string | null) => void }

export function startServer(opts: ServerOptions = {}): Promise<HausServer> {
  const port = opts.port ?? PORT;
  const dir = opts.dir ?? dataDir();
  let keyInfo = opts.keyInfo ?? openInstallKey(dir);
  // Whether a Home password is on: what this run knows (opened or set with it) OR the file on disk. A program that
  // deletes or renames master.key.password can't switch the password checks off by that (round-3 review, H1).
  const pwOn = (): boolean => keyInfo.password === true || hasHomePassword(dir);
  const HOME_CHOICE = 'First choose how your Home is protected: set a Home password (Security tab), or confirm on the card at the top of the room that you understand what having none means.';
  const room = new Room(dir, keyInfo);
  const tries = opts.passwordTries ?? new PasswordTries();
  const token = aiToken(dir);                                    // the old shared secret: an unverified connection, and the second-start check
  const keys = new AiKeys(dir, keyInfo);
  if (opts.held?.room) room.takeHeld(opts.held.room);
  if (opts.held?.keys) keys.takeHeld(opts.held.keys);
  const locked = new LockedStore(dir, { idleMs: opts.lockedIdleMs });
  const remote = opts.remoteGate ?? (opts.remote ? new RemoteGate(opts.remote) : null);
  const claudeApi = new ClaudeApi({
    ...opts.claudeApi,
    ...(opts.anthropicApiKey !== undefined ? { apiKey: opts.anthropicApiKey } : {}),
    ...(opts.claudeApiSend ? { send: opts.claudeApiSend } : {}),
    used: room.claudeUse().used as ClaudeUsed | undefined, saveUsed: used => room.setClaudeUse({ used }),
  });
  // What the person set in Home stands after a restart: Off, and their daily limit (the lower one, if Haus is started with another).
  { const { cap, off } = room.claudeUse(); if (cap !== undefined) claudeApi.configure({ dailyCapCents: Math.min(cap, opts.claudeApi?.dailyCapCents ?? cap) }); if (off) claudeApi.setEnabled(false); }
  let localSession = randomBytes(24).toString('hex');
  // Per-start 256-bit launch secret (#29): bare GET / never gets a cookie. Single use (outside review, 2026-12-17,
  // finding 1): the first GET /?t= that carries it spends it and open-home.html is deleted, so a program that reads
  // the file later finds nothing to use. Opening Home again (a second start, the app window) goes through
  // POST /launch/renew, which ends the session in use: a second holder never shares Home unseen.
  let launchSecret = randomBytes(32).toString('hex');
  let localToken = randomBytes(32).toString('hex');              // per-start 256-bit origin/port-scoped token (#43): required in X-Haus-Session
  const spendLaunch = () => { launchSecret = randomBytes(32).toString('hex'); opts.onLaunch?.(null); };
  const renewLaunch = () => {
    localSession = randomBytes(24).toString('hex'); localToken = randomBytes(32).toString('hex'); launchSecret = randomBytes(32).toString('hex');
    closeStreamsFor();
    log('home-reopened', {});
    opts.onLaunch?.(launchSecret);
  };
  const REMOTE_SESSION_TTL_MS = 8 * 3600_000;
  const REMOTE_IDLE_TTL_MS = 2 * 3600_000;
  const remoteSessions = new Map<string, { csrf: string; exp: number; idleExp: number }>();
  const mintRemoteSession = () => {
    const now = Date.now();
    for (const [k, v] of remoteSessions) if (v.exp <= now || v.idleExp <= now) remoteSessions.delete(k);
    if (remoteSessions.size >= 16) {
      const oldest = remoteSessions.keys().next().value;
      if (oldest) remoteSessions.delete(oldest);
    }
    const id = randomBytes(24).toString('hex'), csrf = randomBytes(24).toString('hex');
    remoteSessions.set(id, { csrf, exp: now + REMOTE_SESSION_TTL_MS, idleExp: now + REMOTE_IDLE_TTL_MS });
    return { id, csrf };
  };
  const activeSession = (req: IncomingMessage): { id: string; csrf: string } | null => {
    const all = cookies(req, 'haus');
    if (!remote) return all.some(c => same(c, localSession)) ? { id: localSession, csrf: '' } : null;
    const c = all.find(x => remoteSessions.has(x)) ?? '';
    const rec = remoteSessions.get(c);
    if (!rec) return null;
    const now = Date.now();
    if (rec.exp <= now || rec.idleExp <= now) { remoteSessions.delete(c); return null; }
    rec.idleExp = Math.min(rec.exp, now + REMOTE_IDLE_TTL_MS);
    return { id: c, csrf: rec.csrf };
  };
  const remoteCookieHeader = (sid: string) => `haus=${sid}; HttpOnly; SameSite=Lax${remote?.secureCookie ? '; Secure' : ''}; Path=/`;
  room.setNames(() => keys.names());
  room.setCaps(n => keys.capOf(n));                              // a connection's own limit, set by the person (keys.ts)
  room.setIds(n => keys.refOf(n));                               // the key behind a name: what the room keeps is tied to it (round 11, H1)
  room.bindKeys();
  if (remote) room.overNetwork = true;
  // v0.3.3 (owner, 12-18): Institution or Everyday. An extra that is off has no way in: its routes answer "not found"
  // before any of its code runs (extraFor, at the top of handle), and Haus lets go of what it holds for it.
  const apiOn = () => room.extraOn('claude-api') && claudeApi.enabled();
  const applyMode = (started = false) => {
    // Before the person picks a mode, a key Haus was started with is kept but unusable (every route and reply is
    // gated), so a server install that then picks Everyday keeps it (review round 2). Picking Institution lets it go.
    if (!room.extraOn('claude-api') && (room.modeChosen() || !started) && (claudeApi.configured() || claudeApi.enabled() || claudeApi.inFlight())) {
      const running = claudeApi.inFlight();
      claudeApi.clearKey();   // also stops a reply in flight
      opts.onClaudeKeyGone?.();
      if (running) tell('claudeStream', { who: CLAUDE_API_NAME, done: true, aborted: true });
      log('extra-off-claude-api-key-dropped', {});
    }
    // Web AIs signed in through Remote Mode: their tokens end when the extra goes off, so turning it on again later
    // asks each web AI for a fresh sign-in (review round 1).
    if (!started && remote && !room.extraOn('remote-ai')) { const n = remote.revokeAll(); if (n) log('extra-off-remote-tokens-revoked', { oauthRevoked: n }); }
  };
  const tag = freshTag();
  const waiters = new Set<{ me: string; slot: string; from: WaitFrom; message(m: Message): void; stop(): void; drop(): void; quiet(): void }>();
  const statuses = new Map<string, { text: string; until: number; taint?: string }>();   // AI name -> what it says it is doing, until when (this run only)
  const statusOf = (ai: string) => { const s = statuses.get(ai); if (s && s.until <= Date.now()) { statuses.delete(ai); return undefined; } return s; };
  const aiWrites = new Map<string, number[]>();     // per connection (round 10 recheck: one AI can't spend everyone's)
  const aiReads = new Map<string, number[]>();                   // key id (or 'legacy') -> times of its reads this minute
  const aiSearches = new Map<string, number[]>();                // the same, for searches alone
  const aiRefused = new Map<string, number[]>();                 // the same, for calls refused for what they sent (400)
  const canTold = new Map<string, string>();                     // key id (or 'legacy') -> what this connection was last told it can do
  const used = new Map<string, number>();                        // key id -> when it was last used (this run only)
  const toldAis = new Map<string, number>();                     // key id (or 'legacy') -> when the pages last heard of it
  const streams = new Set<ServerResponse>();
  const streamSessions = new Map<ServerResponse, string>();
  const closeStreamsFor = (sessionId?: string) => {
    for (const s of [...streams]) {
      if (sessionId !== undefined && streamSessions.get(s) !== sessionId) continue;
      streams.delete(s);
      streamSessions.delete(s);
      try { s.end(); } catch { /* ignore */ }
    }
  };
  let lastAi: { who: string; at: number; verified: boolean } | null = null;   // who last used the AI door (this run only)
  let lastLegacy: { who: string; at: number } | null = null;     // the last connection on the old shared secret
  let lastLegacyDenied: { who: string; at: number } | null = null; // last blocked old-key attempt (helps upgrading users)
  const flushOnExit = () => { for (const x of [room, keys]) try { x.flush(); } catch { /* the folder is gone, or the disk is still full */ } };
  process.on('exit', flushOnExit);
  const waiting = (slot: string) => [...waiters].some(w => w.slot === slot);
  // Deterministic public-key callsign & crest map across all active connections (server-owned; clients cannot overwrite).
  const signatureNamesMap = (extraIds: readonly string[] = []): Map<string, SignatureNameDNA> => {
    const ids = [...new Set([...keys.list().map(k => k.id), ...extraIds].filter(Boolean))].sort();
    const takenCallsigns: string[] = [];
    const takenNames: string[] = [];
    const out = new Map<string, SignatureNameDNA>();
    for (const id of ids) {
      const sig = deriveSignatureName(id, { takenCallsigns, takenNames });
      takenCallsigns.push(sig.callsign);
      takenNames.push(sig.suggestedName);
      out.set(id, sig);
    }
    return out;
  };
  const impersonatesOtherCallsign = (myId: string, foldedName: string): boolean => {
    const norm = skel(foldedName);
    if (!norm) return false;
    for (const [id, sig] of signatureNamesMap()) {
      if (id !== myId && (skel(sig.callsign) === norm || skel(sig.badge) === norm)) return true;
    }
    return false;
  };
  const ais = () => {
    const sigMap = signatureNamesMap();
    return { list: keys.list().map(k => ({ ...k, signatureName: { callsign: (sigMap.get(k.id) ?? deriveSignatureName(k.id)).callsign }, usedAt: used.get(k.id) ?? 0, readAt: room.seenAt(k.name), waiting: waiting(k.id), status: statusOf(k.name) ?? null })), legacy: { allowed: keys.legacyAllowed(), last: lastLegacy, denied: lastLegacyDenied } };
  };
  // The work record for Home: newest first, each entry with who acted in plain words (the connection's name now, and
  // the name it had then when that differs), what, when, and Witnessed or Reported.
  const workRecordView = () => {
    const { entries, check } = room.workRecord();
    const nameOf = (actor: string, then: unknown): string => {
      if (actor === 'you') return 'You';
      if (actor === 'haus') return 'Haus';
      const m = /^ai:(.+)$/.exec(actor);
      const was = typeof then === 'string' ? then : '';
      if (m) { const now = keys.list().find(k => k.id === m[1])?.name; return now ? (was && was !== now ? `${now} (then ${was})` : now) : `${was || 'an AI'} (connection removed)`; }
      return `${was || actor.replace(/^ai-unverified:/, '')} (old shared key, unverified)`;
    };
    return { check, ...room.workRecordKey(), entries: entries.map(e => ({ seq: e.seq, at: e.at, actor: e.actor, who: nameOf(e.actor, e.detail?.name), action: e.action, how: e.how ?? 'unknown', detail: e.detail ?? null, removed: !!e.removed })) };
  };
  const permissionsView = () => ({
    firstRun: room.firstRun(),
    current: {
      control: room.control(), controlWord: CONTROL_WORDS[room.control()] ?? String(room.control()),
      autoDrafts: room.control() >= CONTROL.actAndTell, autoSign: false,   // Haus signs no plan at any level since v0.3.0 (A1); kept so older readers of this view see the truth
      selfName: room.selfName(), askClaude: room.askClaude(), legacyKey: keys.legacyAllowed(), paused: room.paused(), mode: room.mode(), modeChosen: room.modeChosen(),
      connectedAis: keys.list().map(k => ({ id: k.id, name: k.name, kind: k.kind, at: k.at, ...(k.cap !== undefined ? { cap: k.cap } : {}) })),
      fileScope: [] as string[], outsideAccess: false,
      claudeDesktopTargets: (opts.claudeConfigs ?? claudeDesktopConfigs()).map(tidy),
      claudeDesktopWritten: room.externalWrites().map(w => ({ file: tidy(w.file), created: w.created, hasBackup: !!w.backup, at: w.at })),
    },
    log: room.permissionsLog(100),
  });
  const setAskClaude = (allow: boolean, source: 'permissions' | null) => {
    const was = room.askClaude();
    if (was === allow) return;
    room.setAskClaude(allow);
    if (allow) room.setClaudeUse({ cap: claudeApi.status().dailyCapCents });   // the limit they agreed to
    if (!allow && askedBy) claudeApi.abort();   // an answer an AI asked for stops with the permission
    if (source) room.logPermission({ perm: 'ask_claude', action: allow ? 'grant' : 'revoke', from: was ? 'allowed' : 'off', to: allow ? 'allowed' : 'off', risk: allow ? 'high' : 'normal', confirmed: allow ? 'single' : 'none', source });
    log(allow ? 'ask-claude-allowed' : 'ask-claude-off'); tell('permissions', {});
  };
  const maskTargets = () => {
    const out: { aiKeyId: string; name: string; kind: string; connected: boolean; canWrite: boolean }[] = keys.list().map(k => ({
      aiKeyId: k.id, name: k.name, kind: k.kind, connected: true, canWrite: !room.paused() && room.levelFor(k.name) >= CONTROL.actAndTell,
    }));
    const apiSt = claudeApi.status();
    const apiFp = claudeApi.keyFingerprint();
    if (apiFp && apiSt.configured) {
      out.push({ aiKeyId: apiFp, name: CLAUDE_API_NAME, kind: 'claude-api', connected: apiSt.enabled, canWrite: false });
    }
    return out;
  };
  // v0.3.5 (owner, 2026-12-18, workshop #86: tools, not characters): each AI's mark is drawn from its key and the
  // Home key alone (`renderKeyMark`), with plain status text and a plain count of its signed work. Nothing grows on it,
  // the AI can't style it, and a look picked at minting before v0.3.5 is kept as history only.
  const masksView = (persistOwner = false) => {
    const ownerKeyId = room.ownerKeyId(persistOwner);
    const stored = room.masks();
    const targetsList = maskTargets();
    const sigMap = signatureNamesMap(targetsList.map(t => t.aiKeyId));
    const targets = targetsList.map(t => {
      const signatureName = sigMap.get(t.aiKeyId) ?? deriveSignatureName(t.aiKeyId);
      const callsign = signatureName.callsign;   // plain words + 2 hex digits; always shown, carries the authority (#86)
      const rec = Object.prototype.hasOwnProperty.call(stored, t.aiKeyId) ? stored[t.aiKeyId] : undefined;
      if (!rec) return { ...t, callsign, hasMask: false as const };
      const revoked = !!rec.revokedAt;
      const verdict: 'revoked' | 'known' = revoked ? 'revoked' : 'known';
      const status = { verdict, canWrite: t.canWrite && !revoked, paused: room.paused() && !revoked };
      const view = renderKeyMark(ownerKeyId, t.aiKeyId, { ...status, size: 76 });
      // above the renderer's tiny cut-off (48): keeps the glyphs, so a 24 px chip reads as a mark (owner's Win10 run, 12-16)
      const mini = renderKeyMark(ownerKeyId, t.aiKeyId, { ...status, size: 52 });
      const exp = room.verifyMaskExperience(t.aiKeyId);
      const c = exp && !exp.check.tampered ? exp.check.counts : null;
      const signedWork = exp?.check.tampered
        ? { checked: false as const }
        : { checked: true as const, total: exp?.check.verifiedCount ?? 0, plansSigned: c?.plan_signed ?? 0, tasksApproved: c?.task_approved ?? 0, handoffsChecked: c?.handoff_verified ?? 0 };
      const pickedLook = rec.keyMark ? null : { archetype: rec.mask.archetype, material: rec.mask.material };
      return { ...t, callsign, hasMask: true as const, revoked, mintedAt: rec.mintedAt, view, miniSvg: mini.svg, signedWork, pickedLook };
    });
    // Keyed strictly by aiKeyId (NEVER display name) so renames or reused names can never inherit another AI's mark.
    const byKey: Record<string, { aiKeyId: string; miniSvg: string; verdict: string; label: string; callsign: string }> = {};
    for (const t of targets) if (t.hasMask) byKey[t.aiKeyId] = { aiKeyId: t.aiKeyId, miniSvg: t.miniSvg, verdict: t.view.verdict, label: t.view.label, callsign: t.callsign };
    return { ownerKeyId, claudeApiKeyId: claudeApi.keyFingerprint(), targets, byKey };
  };
  // An open event stream ends with the session it was opened under (outside review finding 8): a Remote Mode sign-in
  // past its 2-hour idle or 8-hour limit, or a local session replaced by opening Home again, hears nothing more.
  const streamStillSignedIn = (s: ServerResponse): boolean => {
    const id = streamSessions.get(s);
    if (id === undefined) return true;
    if (!remote) return id === localSession;
    const rec = remoteSessions.get(id), now = Date.now();
    return !!rec && rec.exp > now && rec.idleExp > now;
  };
  const tell = (kind: string, data: unknown) => {
    const line = `event: ${kind}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const s of [...streams]) {
      if (s.writableEnded || s.destroyed) { streams.delete(s); continue; }
      if (!streamStillSignedIn(s)) { streams.delete(s); streamSessions.delete(s); try { s.end(); } catch { /* ignore */ } continue; }
      try { s.write(line); } catch { streams.delete(s); try { s.end(); } catch { /* ignore */ } }
    }
  };
  applyMode(true);   // after tell exists (review round 3)
  room.on(e => {
    // A waiting AI hears the person, and another AI that calls it by name.
    if (e.kind === 'message') for (const w of [...waiters]) if (hears(w.me, e.data, w.from)) w.message(e.data);
    if (e.kind === 'pause' && e.data.paused) for (const w of [...waiters]) w.stop();
    // Everything Haus did for the person without their tap is in the event log too (never what anyone wrote).
    // Round 11 (M3): for a plan Haus signed, the line also holds the plan's title and steps, so a record of what was
    // signed exists outside the room file. Plan text only: never a message (log.ts).
    if (e.kind === 'auto') log('auto-signed', { kind: e.data.kind, ref: e.data.ref, level: e.data.level, by: e.data.by });   // never its text: haus.log is a plain file (outside review, Low)
    if (e.kind === 'autoseen') log('auto-seen', { records: e.data.length });
    if (e.kind === 'masks') { tell('masks', masksView()); return; }
    tell(e.kind, e.data);
  });
  // A connection's name changed: its status and everything the room keeps under the old name follow it; a call of
  // its that is waiting ends quietly (the next one waits under the new name).
  const renamed = (id: string, old: string, now: string, how: 'chose' | 'person') => {
    if (old === now) return;
    const s = statuses.get(old); if (s) { statuses.delete(old); statuses.set(now, s); }
    for (const w of [...waiters]) if (w.slot === id) w.quiet();
    room.renameAi(old, now, how);
    room.record(how === 'chose' ? `ai:${id}` : 'you', how === 'chose' ? 'ai-named-itself' : 'ai-renamed', { ai: id, from: old, to: now, name: now }, 'witnessed');
    if (lastAi?.who === old) lastAi = { ...lastAi, who: now };
    log(how === 'chose' ? 'ai-chose-name' : 'ai-renamed', { id });
    tell('ais', ais());
  };
  const base = { 'Content-Security-Policy': CSP + "; frame-ancestors 'none'", 'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cache-Control': 'no-store' };
  const json = (res: ServerResponse, code: number, v: unknown, extra: Record<string, string> = {}) => { res.writeHead(code, { ...base, 'Content-Type': 'application/json', ...extra }).end(JSON.stringify(v)); };
  const send = json;
  // 'person' (the default): what the person wrote or decided, and whatever speaks to this AI (its name, a message
  // to it alone, a decision on its own plan or question). 'mentions': only what speaks to it. 'anyone': every new
  // line it did not write. A message the person sent to another AI alone is never heard.
  const hears = (ai: string, m: Message, from: WaitFrom = 'person') => !room.wrote(m, ai) && room.sees(m, ai) && (from === 'anyone' || room.addresses(ai, m) || (from === 'person' && !m.ai));
  // A task as the tool and the page get it: with the state of each plan put up for it.
  const withPlans = (t: Task) => t.plans?.length ? { ...t, planStates: t.plans.map(id => ({ id, state: room.plan(id)?.state ?? 'gone' })) } : t;
  // A task's owner or a message's reader, as the person names it: a connected AI by its name (letter case and a
  // leading @ don't matter), or nobody. Unknown names are refused with the names that exist.
  const named = (n: unknown): { name: string } | string => {
    const s = plain(n, 160).replace(/\s+/g, ' ').trim().replace(/^@/, '');
    if (s && apiOn() && fold(s) === fold(CLAUDE_API_NAME)) return { name: CLAUDE_API_NAME };
    const k = s ? keys.byName(s) : undefined;
    const allNames = [...keys.names(), ...(apiOn() ? [CLAUDE_API_NAME] : [])];
    return k ? { name: k.name } : `no connected AI reads as "${s.slice(0, 40)}". ${allNames.length ? `Connected: ${allNames.join(', ')}` : 'No AI is connected yet'}.`;
  };
  // The AI whose request Claude API is answering now, if it was an AI's; and whether the person wrote meanwhile (their
  // message is answered next: an AI's request never costs the person their answer).
  let askedBy = '', personNext: number[] = [], closing = false;
  // Depth 1, kept in the room file so a restart changes nothing: the requests and answers of AI-asked turns (and what an AI wrote after reading one), and
  // when each AI last asked or was handed one of them. It ends when the person does something in Home.
  const kept = room.claudeAsks();
  const askTimes = kept.times, askChain = new Map(kept.chain), inChain = new Map(kept.read), askedAbout = new Map(kept.about);
  const saveAsks = () => {   // only what still counts
    const since = room.lastPersonAt(), live = <K>(m: Map<K, number>) => [...m].filter(([, at]) => at >= since);
    room.setClaudeUse({ asks: { times: askTimes, chain: live(askChain), read: live(inChain), about: live(askedAbout) } });
  };
  const chained = (slot: string) => (inChain.get(slot) ?? -1) >= room.lastPersonAt();
  // `at`: when the request it goes back to was made, so the person acting after that ends it, however late it is read.
  const chainMsg = (id: number, at: number) => { askChain.set(id, at); if (askChain.size > 2000) askChain.delete(askChain.keys().next().value!); saveAsks(); };
  const chainRead = (slot: string, at: number) => { if (at > (inChain.get(slot) ?? -1)) { inChain.set(slot, at); if (at >= room.lastPersonAt()) saveAsks(); } };
  // Home can lock or quit while an answer is on its way: then nothing is written, and nothing is thrown at nobody.
  const answerPerson = (waiting: number[] = []) => { runClaudeReply(undefined, waiting).catch(e => log('claude-reply-failed', { error: String((e as Error)?.message ?? e).slice(0, 200) })); };
  const runClaudeReply = async (ask?: AskedTurn & { re: number; slot: string; at: number }, waiting: number[] = []): Promise<Awaited<ReturnType<typeof claudeTurn>>> => {
    if (ask) askedBy = ask.slot;
    try { return await claudeTurn(ask, waiting); }
    finally {
      if (ask) {
        askedBy = '';
        const waiting = personNext; personNext = [];
        if (waiting.length && !closing && apiOn() && !room.paused() && !claudeApi.inFlight()) answerPerson(waiting);
      }
    }
  };
  // What must hold before Claude API may answer anyone. Asked before an AI's request is put in the room, and again at the turn.
  const claudeRefusal = () => {
    // v0.3.2: Claude API (even one turned on at start) answers only once the person has chosen how Home is protected.
    if (!room.homeChoiceMade()) return { ok: false as const, status: 409, code: 'HOME_CHOICE' as const, retryable: false as const, error: HOME_CHOICE, claudeApi: claudeApi.status() };
    // v0.3.3: and only while it is on (Institution mode turns it off).
    if (!room.extraOn('claude-api')) return { ok: false as const, status: 404, code: 'EXTRA_OFF' as const, retryable: false as const, error: EXTRA_OFF, claudeApi: claudeApi.status() };
    // Mandatory mask gate (Door 3 — Claude API lane): require active, unrevoked frozen mask bound to current API key fingerprint.
    const apiFpGate = claudeApi.keyFingerprint();
    const apiMask = apiFpGate ? room.masks()[apiFpGate] : undefined;
    if (!apiFpGate || !apiMask || apiMask.revokedAt || apiMask.mask.aiKeyId !== apiFpGate || !verifyFrozenMask(apiMask.mask)) {
      const st = claudeApi.status();
      return {
        ok: false as const,
        status: 403,
        code: 'mask_required' as const,
        retryable: false as const,
        error: 'Claude (API) needs its key mark (drawn from its key) before it can reply. Make it on the Key marks tab in Home.',
        claudeApi: st,
      };
    }
    return null;
  };
  // Claude's own open tasks: the person's first, so an AI can't push them out by adding more; then the newest.
  const claudeTasks = (asked: boolean) => {
    const all = room.tasks().filter(t => t.owner === CLAUDE_API_NAME && t.status !== 'done' && !(asked && t.taint)).reverse();
    const list = [...all.filter(t => t.by === 'you'), ...all.filter(t => t.by !== 'you')];
    return { tasks: list.slice(0, PROMPT_TASKS), tasksLeft: Math.max(0, list.length - PROMPT_TASKS) };
  };
  // What goes with every answer (v0.4.3): its tasks, its notes page, and where things stand. The page stays out of a turn
  // another AI asked for when it may hold what the person wrote to Claude alone.
  const claudeLeft = () => room.tasks().filter(t => t.by === CLAUDE_API_NAME && t.owner === 'you' && t.status !== 'done');
  const claudeMore = (ask: AskedTurn | undefined): PromptMore => {
    const page = room.notes(CLAUDE_API_NAME), kept = !ask ? undefined : page?.alone ? 'private' as const : page?.outside ? 'outside' as const : undefined;
    return { ...(ask ? { ask } : {}), ...claudeTasks(!!ask), left: claudeLeft().slice(-STORE.maxPageLater), page: { text: page?.text ?? '', at: page?.at ?? 0, ...(page?.by ? { by: page.by } : {}), ...(page?.outside && page.text ? { outside: true } : {}) }, ...(kept ? { pageKept: kept } : {}), ...(page?.held && !ask ? { pageWaits: true } : {}), ...(page?.alone && page.text && !ask ? { pageAlone: true } : {}),
      here: keys.list().filter(k => k.name).map(k => k.name), plans: room.plans().filter(p => p.state === 'waiting').length, asks: room.asks().filter(a => a.state === 'waiting').length };
  };
  const claudeTurn = async (ask?: AskedTurn & { re: number; slot: string; at: number }, waiting: number[] = []) => {
    const refused = claudeRefusal();
    if (refused) return refused;
    const more = claudeMore(ask), mine = more.tasks ?? [];
    tell('claudeStream', { who: CLAUDE_API_NAME, text: '', done: false });
    const pending = claudeApi.reply(room.messages(0, STORE.maxMessages), room.person(), {
      more: { ...more, waiting },
      onDelta: (_delta, fullText) => {
        if (!room.paused()) tell('claudeStream', { who: CLAUDE_API_NAME, text: fullText, done: false });
      },
    });
    tell('claudeApi', claudeApi.status());
    const r = await pending;
    if ('error' in r) {
      const st = claudeApi.status();
      tell('claudeStream', { who: CLAUDE_API_NAME, done: true, aborted: r.status === 499, ...(r.status === 499 ? {} : { error: r.error }) });
      tell('claudeApi', st);
      return { ok: false as const, status: r.status, error: r.error, claudeApi: st };
    }
    if (room.paused() || !room.extraOn('claude-api')) {   // v0.3.3: or Claude API was turned off while it answered
      const st = claudeApi.status();
      tell('claudeStream', { who: CLAUDE_API_NAME, done: true, aborted: true });
      tell('claudeApi', st);
      return { ok: false as const, status: 423, error: PAUSED, paused: true, claudeApi: st };
    }
    if (closing) return { ok: false as const, status: 423, code: 'home-locked' as const, error: 'Home closed before the answer came.', claudeApi: claudeApi.status() };
    if (ask && !(room.askClaude() && keys.byId(ask.slot) && room.masks()[ask.slot] && !room.masks()[ask.slot].revokedAt)) {   // the person took the permission back, or revoked that AI or its key mark, while it answered: nothing is posted
      const st = claudeApi.status();
      tell('claudeStream', { who: CLAUDE_API_NAME, done: true, aborted: true });
      tell('claudeApi', st);
      return { ok: false as const, status: 403, code: 'ask_off' as const, error: ASK_OFF, claudeApi: st };
    }
    const hadTaintedInput = r.included.some(m => !!m.taint) || mine.some(t => !!t.taint) || (!ask && (!!more.page?.outside || !!more.left?.some(t => !!t.taint))), hadPrivate = r.included.some(m => !!m.to) || !!more.pageAlone;   // the page as it was when this answer began
    const apiFp = claudeApi.keyFingerprint() ?? undefined;
    // The page it proposes and a note for the person, after every check above. Nothing it proposes counts until the person
    // keeps it, and a turn another AI asked for proposes nothing (Claude is not even told how then).
    let w: ReturnType<Room['writePage']> | undefined;
    const did: PageDid[] = [];
    if (!ask && r.pageCut) did.push('page-cut'); else if (!ask && r.pageTwo) did.push('page-two'); else if (!ask && r.pageOdd) did.push('page-odd');
    else if (!ask && r.page !== undefined) {
      w = room.writePage(CLAUDE_API_NAME, r.page, { from: more.page!.at, outside: hadTaintedInput, alone: hadPrivate, key: claudeApi.keyFingerprint() ?? undefined });
      if (w.did !== 'same') did.push(w.did);
    }
    // A note that came with a page that was refused, for its length too, goes with it.
    if (!ask && (r.laterOdd || (r.later && w?.did === 'page-long'))) did.push('later-odd');
    else if (r.later && !ask) {   // not in an answer another AI asked for: that AI would be writing to the person through Claude (Vesper, workshop #98)
      // Every AI reads the board, so nothing goes there while a message the person sent to Claude alone, or a page made from one, is in view.
      const long = r.later.length > STORE.maxTaskTitle || r.later.includes('\n');
      const t = hadPrivate ? 'later-private' : claudeLeft().length >= STORE.maxPageLater ? 'later-full' : room.addTask(CLAUDE_API_NAME, true, long ? `${r.later.replace(/\s+/g, ' ').slice(0, STORE.maxTaskTitle - 20)}... (more below)` : r.later,
        { owner: 'you', notes: long ? r.later : '', ...(hadTaintedInput ? { taint: `${CLAUDE_API_NAME} had text from outside the room in front of it when it wrote this` } : {}) });
      did.push(typeof t === 'object' ? 'later' : t === 'later-private' || t === 'later-full' ? t : 'later-board');
    }
    const msg = room.post(CLAUDE_API_NAME, true, r.text, { ...(did.length ? { did } : {}), ...(w?.lines ? { lines: w.lines } : {}), ...(w?.held ? { held: w.held } : {}), ...(ask ? { re: ask.re, first: (id: number) => chainMsg(id, ask.at) } : {}), ...(hadTaintedInput ? { outside: true } : {}), ...(apiFp ? { key: apiFp } : {}) });
    if (typeof msg === 'string') {
      const st = claudeApi.status();
      tell('claudeStream', { who: CLAUDE_API_NAME, done: true, error: `Haus could not put Claude's reply in the room: ${msg}` });
      tell('claudeApi', st);
      return { ok: false as const, status: 502, error: `Haus could not put Claude's reply in the room: ${msg}`, claudeApi: st };
    }
    if (!ask && r.react && r.reactTo !== undefined && apiFp) try { room.react(CLAUDE_API_NAME, true, r.reactTo, r.react, { key: apiFp }); } catch { /* not saved (a full disk): the answer stands without it */ }
    lastAi = { who: CLAUDE_API_NAME, at: Date.now(), verified: true };
    tell('presence', lastAi);
    const st = claudeApi.status();
    tell('claudeStream', { who: CLAUDE_API_NAME, done: true, messageId: msg.id });
    tell('claudeApi', st);
    log('claude-api-reply', { ...(ask ? { askedByAi: true } : {}), model: r.model, inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens, spentTodayCents: st.spentTodayCents });
    return { ok: true as const, message: msg, usage: r.usage, claudeApi: st };
  };
  const isPerson = (s: string) => /^(you|me|the person|person|owner)$/i.test(s) || fold(s) === fold(room.person());
  const answer = (res: ServerResponse, r: object | string, bad = 400) => json(res, typeof r === 'string' ? bad : 200, typeof r === 'string' ? { error: r } : r);
  // Home's pages and their routes are at an address of their own, new at each start (address.ts). Remote Mode keeps the fixed
  // address behind its passphrase, next to the public one.
  const at = homeAddress(port, remote || opts.plainAddressForTests ? null : opts.label ?? newLabel());
  const door = fixedHosts(port);
  const hosts = [...at.hosts, ...(remote ? [remote.publicHost] : [])];
  const origins = [...at.origins, ...(remote ? [remote.publicOrigin] : [])];
  const look = () => { const l = room.look(); return l ? validate(STARTERS[0], l).look : null; };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const host = String(req.headers.host ?? '');
    const peerLoopback = isLoopbackIp(req.socket.remoteAddress);
    const hasForwarded = !!(req.headers['x-forwarded-for'] || req.headers['x-forwarded-host'] || req.headers.forwarded || req.headers['x-real-ip'] || req.headers['cf-connecting-ip']);
    const isLocalHost = door.includes(host);
    if (at.own && oldAddress(host, port) && !hosts.includes(host)) { res.writeHead(401, { ...base, ...NO_STORE, 'Content-Type': TYPES.html }).end(NOT_HERE); return; }
    if (!hosts.includes(host) && !isLocalHost) { res.writeHead(421, base).end('wrong host'); return; }
    if (remote && isLocalHost && (!peerLoopback || hasForwarded)) { res.writeHead(421, base).end('wrong host'); return; }
    const url = new URL(req.url ?? '/', `${remote && host === remote.publicHost ? (remote.secureCookie ? 'https' : 'http') : 'http'}://${host}`);
    const path = url.pathname;
    if (at.own) {
      const forTools = path.startsWith('/ai/') || path === '/launch/renew';
      if (isLocalHost && !forTools) { res.writeHead(401, { ...base, ...NO_STORE, ...DROP_ALL, 'Content-Type': TYPES.html }).end(NOT_HERE); return; }
      if (!isLocalHost && forTools) { json(res, 404, { error: 'not found' }); return; }
    }
    // An extra that is off (Institution mode): not found, before anything else about the request is looked at.
    const off = extraFor(path, !!remote);
    if (off && !room.extraOn(off)) { json(res, 404, { error: EXTRA_OFF, code: 'EXTRA_OFF', extra: off }, NO_STORE); return; }

    // Open Home again (outside review finding 1): Haus.exe's second start and the app window ask here, proving they can
    // read this person's Haus folder (the ai-token file, as the hello check does). This computer only; never a web
    // page (no Origin). The person's current session ends and a new single-use launch file is written.
    if (path === '/launch/renew') {
      const auth = String(req.headers.authorization ?? ''), bearer = auth.startsWith('Bearer ') ? auth.slice(7) : '';
      if (remote || req.method !== 'POST' || !isLocalHost || !peerLoopback || hasForwarded || req.headers.origin !== undefined || !bearer || !same(bearer, token)) {
        json(res, 404, { error: 'not found' }); return;
      }
      renewLaunch();
      json(res, 200, { ok: true }); return;
    }

    // ---- opt-in Remote Mode (--remote only): Human Login Gate + OAuth 2.1 + Streamable HTTP /mcp ----
    if (remote) {
      if (req.method === 'GET' && path === '/remote/login') {
        const next = safeNext(url.searchParams.get('next') ?? '/');
        res.writeHead(200, { ...base, ...REMOTE_HTML_HEADERS }).end(remote.loginPage(next)); return;
      }
      if (req.method === 'POST' && path === '/remote/login') {
        if (!origins.includes(String(req.headers.origin ?? ''))) { json(res, 403, { error: 'wrong origin' }, NO_STORE); return; }
        const form = await readFormOrJson(req);
        if (!form) { json(res, 400, { error: 'invalid_request' }, NO_STORE); return; }
        const next = safeNext(form.next ?? '/');
        const clientIp = remote.clientIp(req);
        const exemptLoopback = peerLoopback && !hasForwarded && host !== remote.publicHost;
        const verdict = remote.verifyAdmin(form.secret ?? '', clientIp, exemptLoopback);
        if (verdict === 'rate_limited') {
          res.writeHead(429, { ...base, ...REMOTE_HTML_HEADERS }).end(remote.loginPage(next, 'Too many sign-in attempts. Wait one minute and try again.')); return;
        }
        if (verdict !== 'ok') {
          log('remote-login-failed', { ip: clientIp });
          res.writeHead(401, { ...base, ...REMOTE_HTML_HEADERS }).end(remote.loginPage(next, 'Wrong admin passphrase.')); return;
        }
        const sess = mintRemoteSession();
        log('remote-login-ok', { ip: clientIp });
        res.writeHead(302, { ...base, ...NO_STORE, 'Set-Cookie': remoteCookieHeader(sess.id), Location: next }).end(); return;
      }
      if (req.method === 'POST' && path === '/remote/logout') {
        const cur = activeSession(req);
        if (!cur) { json(res, 401, { error: 'not signed in' }, NO_STORE); return; }
        if (!origins.includes(String(req.headers.origin ?? ''))) { json(res, 403, { error: 'wrong origin' }, NO_STORE); return; }
        if (!same(String(req.headers['x-haus-csrf'] ?? ''), cur.csrf)) { json(res, 403, { error: 'wrong csrf token' }, NO_STORE); return; }
        remoteSessions.delete(cur.id);
        closeStreamsFor(cur.id);
        log('remote-logout', {});
        res.writeHead(200, { ...base, ...NO_STORE, 'Content-Type': 'application/json', 'Set-Cookie': `haus=; HttpOnly; SameSite=Lax${remote.secureCookie ? '; Secure' : ''}; Path=/; Max-Age=0` }).end(JSON.stringify({ ok: true })); return;
      }
      if (req.method === 'GET' && path === '/.well-known/oauth-protected-resource') { json(res, 200, remote.protectedResourceMeta()); return; }
      if (req.method === 'GET' && path === '/.well-known/oauth-authorization-server') { json(res, 200, remote.authServerMeta()); return; }
      if (req.method === 'POST' && path === '/oauth/register') {
        if (req.headers.origin !== undefined && !origins.includes(String(req.headers.origin))) { json(res, 403, { error: 'wrong origin' }, NO_STORE); return; }
        const b = await body(req);
        if (b === TOO_BIG) { json(res, 413, { error: 'too large' }, NO_STORE); return; }
        const r = remote.registerClient(b, remote.clientIp(req), !!activeSession(req));
        json(res, r.status, r.body, NO_STORE); return;
      }
      if (path === '/oauth/authorize') {
        const cur = activeSession(req);
        if (!cur) {
          if (req.method === 'GET') {
            const next = safeNext(url.pathname + url.search);
            res.writeHead(302, { ...base, ...NO_STORE, Location: `/remote/login?next=${encodeURIComponent(next)}` }).end(); return;
          }
          json(res, 401, { error: 'sign in to Haus first before connecting a remote AI' }, NO_STORE); return;
        }
        if (room.paused()) { json(res, 423, { error: PAUSED, paused: true }, NO_STORE); return; }
        // v0.3.2: no remote AI is let in before the person's Home protection choice either.
        if (!room.homeChoiceMade()) { json(res, 409, { error: HOME_CHOICE, code: 'HOME_CHOICE' }, NO_STORE); return; }
        if (req.method === 'GET') {
          const p = remote.consentPage(url.searchParams, cur.csrf, keys);
          // CSP3 browsers enforce form-action on 302 redirects after form submit; include the validated OAuth callback origin.
          const consentCsp = p.redirectOrigin
            ? `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${p.redirectOrigin}; frame-ancestors 'none'`
            : REMOTE_HTML_HEADERS['Content-Security-Policy'];
          res.writeHead(p.status, { ...base, ...REMOTE_HTML_HEADERS, 'Content-Security-Policy': consentCsp }).end(p.html); return;
        }
        if (req.method === 'POST') {
          if (!origins.includes(String(req.headers.origin ?? ''))) { json(res, 403, { error: 'wrong origin' }, NO_STORE); return; }
          const form = await readFormOrJson(req);
          if (!form || !same(form.csrf ?? '', cur.csrf)) { json(res, 403, { error: 'wrong csrf token' }, NO_STORE); return; }
          const r = remote.approveAuthorize(new URLSearchParams(form), n => room.person() !== 'the person' && skel(n) === skel(room.person()));
          if ('error' in r) { json(res, r.status, { error: r.error }, NO_STORE); return; }
          log('oauth-authorized', {});
          res.writeHead(302, { ...base, ...NO_STORE, Location: r.redirect }).end(); return;
        }
      }
      if (req.method === 'POST' && path === '/oauth/token') {
        if (req.headers.origin !== undefined && !origins.includes(String(req.headers.origin))) { json(res, 403, { error: 'wrong origin' }, NO_STORE); return; }
        if (room.paused()) { json(res, 423, { error: PAUSED, paused: true }, NO_STORE); return; }
        const params = await readFormOrJson(req);
        if (!params) { json(res, 400, { error: 'invalid_request' }, NO_STORE); return; }
        // A new connection (a code exchange) waits for the choice; a refresh of one made earlier does not.
        if (params.grant_type === 'authorization_code' && !room.homeChoiceMade()) { json(res, 409, { error: 'invalid_request', error_description: HOME_CHOICE }, NO_STORE); return; }
        const r = remote.exchangeToken(params, keys, remote.clientIp(req));
        if (r.status === 200) {
          log('oauth-token-issued', {});
          // A web AI's first sign-in makes its connection: the person approved it on the consent page.
          if (r.mintedKey) { const k = keys.list().find(x => x.id === r.keyId); room.record('you', 'ai-connected-remote', { ai: k?.id ?? null, name: k?.name ?? null }, 'witnessed'); tell('ais', ais()); }
        }
        json(res, r.status, r.body, NO_STORE); return;
      }
      if (path === '/mcp') {
        // MCP Streamable HTTP DNS-rebinding guard: if a browser sends Origin, it must be in Haus's allowlist.
        const reqOrigin = req.headers.origin;
        if (reqOrigin !== undefined && !origins.includes(String(reqOrigin))) { json(res, 403, { error: 'wrong origin' }, NO_STORE); return; }
        const auth = String(req.headers.authorization ?? ''), bearer = auth.startsWith('Bearer ') ? auth.slice(7) : '';
        const key = remote.authenticate(bearer, keys);
        if (!key) { wwwAuth(res, remote.publicOrigin, base); return; }
        const mcpMask = room.masks()[key.id];
        if (!mcpMask || mcpMask.revokedAt || mcpMask.mask.aiKeyId !== key.id || !verifyFrozenMask(mcpMask.mask)) {
          json(res, 403, {
            jsonrpc: '2.0',
            id: null,
            error: {
              code: -32001,
              message: 'This AI needs its key mark (drawn from its key) before it can connect. Make it on the Key marks tab in Home.',
              data: { code: 'mask_required', retryable: false },
            },
            code: 'mask_required',
            retryable: false,
          }, NO_STORE); return;
        }
        if (room.paused()) { json(res, 423, { error: PAUSED, paused: true }, NO_STORE); return; }
        if (req.method !== 'POST') { res.writeHead(405, { ...base, Allow: 'POST' }).end(); return; }
        const b = await body(req);
        if (b === TOO_BIG) { json(res, 413, { error: 'too large' }, NO_STORE); return; }
        // Pause, revoke or a mask revoked while the body was still arriving wins (outside review finding 9): asked again now.
        { const again = remote.authenticate(bearer, keys), m2 = room.masks()[key.id];
          if (!again || again.id !== key.id) { wwwAuth(res, remote.publicOrigin, base); return; }
          if (!m2 || m2.revokedAt) { json(res, 403, { error: 'This AI\'s key mark was revoked.', code: 'mask_required', retryable: false }, NO_STORE); return; }
          if (room.paused()) { json(res, 423, { error: PAUSED, paused: true }, NO_STORE); return; } }
        // Enforce identical per-AI read/write rate limits as local `/ai/` connections.
        const now = Date.now(), slot = key.id;
        const rpcMethod = (b as { method?: unknown; params?: { name?: unknown } } | undefined)?.method;
        const toolName = rpcMethod === 'tools/call' ? String((b as { params?: { name?: unknown } }).params?.name ?? '') : '';
        const isWrite = WRITE_MCP_TOOLS.has(toolName);
        const bucketMap = isWrite ? aiWrites : aiReads;
        const cap = isWrite ? LIMITS.aiWritesPerMinute : LIMITS.aiReadsPerMinute;
        const hits = bucketMap.get(slot) ?? [];
        while (hits.length && now - hits[0] > 60_000) hits.shift();
        if (hits.length >= cap) { json(res, 429, { error: `slow down: Home takes ${cap} ${isWrite ? 'writes' : 'reads'} a minute from each AI` }, NO_STORE); return; }
        hits.push(now); bucketMap.set(slot, hits);
        if (rpcMethod === 'tools/call') {
          const idleCheck = room.checkIdleCall(key.id, key.name);
          if (!idleCheck.ok) { json(res, 429, { error: idleCheck.error, code: idleCheck.code, usage: idleCheck.usage, policy: idleCheck.policy }, NO_STORE); return; }
        }
        used.set(key.id, now); lastAi = { who: key.name, at: now, verified: true };
        const r = remote.handleMcp(b, key, room);
        if (r.status === 202) { res.writeHead(202, { ...base, ...NO_STORE }).end(); return; }
        json(res, r.status, r.body, NO_STORE); return;
      }
      // H2: Local-only /ai/* legacy & stdio routes are NEVER reachable via publicHost or forwarded proxy traffic.
      if (path.startsWith('/ai/') && (host === remote.publicHost || hasForwarded || !peerLoopback)) {
        json(res, 404, { error: 'not found' }, NO_STORE); return;
      }
    }

    // ---- your AI (the Haus tool) ----
    if (path.startsWith('/ai/')) {
      // Proof that this is your Haus, asked for by the tool before it sends the secret. It shows nothing of the room.
      if (req.method === 'GET' && path === '/ai/hello') {
        const nonce = url.searchParams.get('nonce') ?? '', id = url.searchParams.get('key');
        if (!NONCE.test(nonce)) { send(res, 400, { error: 'send nonce: 32 to 128 hex characters' }); return; }
        if (id === null) { send(res, 200, { proof: helloProof(token, port, nonce) }); return; }
        // A connection with its own key is answered with the proof of THAT key, or told Haus has no such key.
        const k = KEY_ID.test(id) ? keys.byId(id) : undefined;
        if (!k) { send(res, 404, { error: NO_KEY }); return; }
        send(res, 200, { proof: helloProof(k.key, port, nonce) }); return;
      }
      const auth = String(req.headers.authorization ?? ''), bearer = auth.startsWith('Bearer ') ? auth.slice(7) : '';
      const key = keys.find(bearer);
      if (!key && !(bearer && same(bearer, token))) { send(res, 401, { error: 'not connected' }); return; }
      if (!key && !keys.legacyAllowed()) {
        const now = Date.now(), who = legacyName(req.headers['x-haus-ai']);
        const shouldTell = !lastLegacyDenied || lastLegacyDenied.who !== who || now - lastLegacyDenied.at >= 5000;
        lastLegacyDenied = { who, at: now };
        if (shouldTell) tell('ais', ais());
        send(res, 401, { error: LEGACY_OFF }); return;
      }
      // Mandatory mask gate (Stage 1a): bind active, unrevoked frozen mask strictly to the authenticated credential's key.id.
      const aiMask = key ? room.masks()[key.id] : undefined;
      if (!key || !aiMask || aiMask.revokedAt || aiMask.mask.aiKeyId !== key.id || !verifyFrozenMask(aiMask.mask)) {
        send(res, 403, { error: aiMask?.revokedAt ? REVOKED_MASK : 'This AI needs its key mark (drawn from its key) before it can connect. Make it on the Key marks tab in Home.', code: 'mask_required', retryable: false }); return;
      }
      if (room.paused()) { send(res, 423, { error: PAUSED, paused: true }); return; }
      // Who this is comes from the key alone (review round 10): the name the person's Connect action gave it. What
      // the AI says about itself (the x-haus-ai header, a `who` in the body) decides nothing for a keyed connection.
      // The old shared secret names nobody: its bearer is "<what it says> (unverified)" and may only read and post.
      const verified = !!key, slot = key ? key.id : 'legacy';
      const me = key ? key.name : legacyName(req.headers['x-haus-ai']);   // the name its lines, read mark, tasks and notes go by
      const unreadNow = () => verified ? room.unread(me) : { count: 0, mentions: 0, calls: 0, direct: 0, yours: 0 };
      // Every answer says how much in the room this AI has not read yet, so it need not ask: how many lines, and of
      // those how many call it by name, were sent to it alone, or are Haus's lines about its own plans and tasks.
      // A write counts against the minute's allowance once it is answered, unless it was refused for what it sent
      // (400: a wrong type, a missing field); those have their own, larger allowance.
      const json = (r: ServerResponse, code: number, v: unknown, extra: Record<string, string> = {}) => {
        if (req.method === 'POST' && code !== 413 && code !== 429) { const list = code === 400 ? aiRefused : aiWrites, w = list.get(slot) ?? []; for (let i = 0; i < (code === 400 ? 1 : cost); i++) w.push(Date.now()); list.set(slot, w); }
        const u = unreadNow(); send(r, code, v, { 'X-Haus-Unread': String(u.count), 'X-Haus-Mentions': String(u.mentions), 'X-Haus-Calls': String(u.calls), 'X-Haus-Direct': String(u.direct), 'X-Haus-Yours': String(u.yours), ...extra });
      };
      let cost = 1;                                              // how many writes this call counts as (a draft of 12 tasks: 12)
      const fresh = !lastAi || lastAi.who !== me || Date.now() - lastAi.at > 5000;
      lastAi = { who: me, at: Date.now(), verified };
      if (key) used.set(key.id, lastAi.at); else lastLegacy = { who: me, at: lastAi.at };
      if (fresh) tell('presence', lastAi);
      // The page's list of connections says when each was last here: told at most once in 5 seconds for one connection.
      if (lastAi.at - (toldAis.get(slot) ?? 0) > 5000) { toldAis.set(slot, lastAi.at); tell('ais', ais()); }
      if (req.method === 'GET') {
        const now = Date.now(), reads = aiReads.get(slot) ?? [];
        while (reads.length && now - reads[0] > 60_000) reads.shift();
        if (reads.length >= LIMITS.aiReadsPerMinute) { json(res, 429, { error: `slow down: Home takes ${LIMITS.aiReadsPerMinute} reads a minute from one AI` }); return; }
        reads.push(now); aiReads.set(slot, reads);
        if (path === '/ai/search') {
          const sr = aiSearches.get(slot) ?? [];
          while (sr.length && now - sr[0] > 60_000) sr.shift();
          if (sr.length >= LIMITS.aiSearchesPerMinute) { json(res, 429, { error: `slow down: Home takes ${LIMITS.aiSearchesPerMinute} searches a minute from one AI. Read the room or the board instead, or wait a moment` }); return; }
          sr.push(now); aiSearches.set(slot, sr);
        }
      }
      // Whose task: the AI itself ("me"), the person, nobody, or an AI the person connected. No other name.
      const ownerOf = (o: unknown): { owner?: string } | string => {
        if (o === undefined) return {};
        const n = plain(o, 160).replace(/\s+/g, ' ').trim().replace(/^@/, '');
        if (!n) return { owner: '' };
        if (fold(n) === 'me' || fold(n) === fold(me)) return { owner: me };
        if (/^(you|the person|person|owner)$/i.test(n) || fold(n) === fold(room.person())) return { owner: 'you' };
        if (apiOn() && fold(n) === fold(CLAUDE_API_NAME)) return { owner: CLAUDE_API_NAME };
        const k = keys.byName(n);
        return k ? { owner: k.name } : `no connected AI reads as "${n.slice(0, 40)}". owner is "me", "person", "" (nobody) or one of: ${[...keys.list().map(x => x.name), ...(apiOn() ? [CLAUDE_API_NAME] : [])].join(', ')} (letter case does not matter)`;
      };
      // What a message is to this AI: new, speaking to it, sent to it alone.
      const got = verified ? room.got(me) : [], seenNow = verified ? room.seen(me) : 0;
      // Every way an AI is handed a message goes through here: a tainted one taints a verified AI (round 11). What Haus noted
      // about Claude's page stays out: "not saved, because something private was in view" is for the person only.
      // Reactions go along as who and which emoji, no key ids or times.
      const reacted = (l: readonly Reaction[]) => l.map(r => ({ who: r.who, e: r.e }));
      const flag = (m: Message) => (verified && room.handed(me, m), verified && askChain.has(m.id) && !room.wrote(m, me) && chainRead(slot, askChain.get(m.id)!), { ...m, did: undefined, lines: undefined, held: undefined, sent: undefined, reactions: m.reactions ? reacted(m.reactions) : undefined, ...(verified && m.id > seenNow && !room.wrote(m, me) && !got.includes(m.id) ? { unread: true } : {}),
        ...(verified && room.addresses(me, m) ? { mention: true } : {}), ...(m.to ? { direct: true } : {}) });
      // Tasks, plans and notes written by a tainted AI taint the AI they are handed to as well (round 12, M1).
      const giveTasks = <T extends { id: number; taint?: string; by?: string }>(l: T[]) => { if (verified) for (const t of l) room.handedRecord(me, t, `task ${t.id}`); return l; };
      const givePlans = <T extends { id: string; taint?: string; by?: string }>(l: T[]) => { if (verified) for (const p of l) room.handedRecord(me, p, `plan ${p.id}`); return l; };
      // What this AI can do here is said in full the first time this connection reads, and when it changed since;
      // otherwise the tool says one short line (v0.2.10, found by an AI using Haus: the block came with every read).
      const canNews = (c: Can): 'first' | 'changed' | undefined => { const now = JSON.stringify(c), had = canTold.get(slot); canTold.set(slot, now); return had === undefined ? 'first' : had !== now ? 'changed' : undefined; };
      // Who is here: the person, and every AI they connected, with when it was last here and what it says it is doing.
      const here = () => ({ person: { name: room.person(), pageOpen: streams.size > 0 },
        ais: keys.list().map(k => { const at = used.get(k.id) ?? 0, s = statusOf(k.name);
          const was = formerly(k);
          if (verified && s?.taint) room.handedRecord(me, { taint: s.taint, by: k.name }, `${k.name}'s status`);
          return { name: k.name, you: verified && k.name === me, online: waiting(k.id) || Date.now() - at < LIMITS.onlineMs, lastSeen: at || room.seenAt(k.name), ...(s ? { status: s.text, until: s.until, ...(s.taint ? { taint: s.taint } : {}) } : {}), ...(was ? { formerly: was.name, renamedAt: was.at } : {}) }; }),
        ...(verified ? {} : { unverified: me }) });
      const answer = (r: ServerResponse, v: object | string, bad = 400) => json(r, typeof v === 'string' ? bad : 200, typeof v === 'string' ? { error: v } : v);
      // May this connection still pick its own name? Once, while the person allows it, and not after they named it.
      const canName = () => !!key && room.selfName() && !key.chose && !key.was?.some(w => w.by === 'person');
      // What this AI can do here right now, as data (can.ts makes the words): its name and where the name came from,
      // the level it acts under (the person's level for all, or this connection's own lower limit), the caps.
      const can = (): Can => { const last = key?.was?.[key.was.length - 1], was = key ? formerly(key) : undefined;
        return { version: VERSION, name: me, verified, named: !key ? 'said' : last ? (last.by === 'person' ? 'person' : 'self') : key.chose ? 'self' : key.kind === 'other' ? 'typed' : 'haus', app: key ? KIND_APP[key.kind] ?? '' : '',
          ...(was ? { formerly: was.name } : {}), canName: canName(), ...(verified && room.askClaude() && claudeApi.enabled() ? { askClaude: true } : {}), level: room.levelFor(me), room: room.control(), ...(key?.cap !== undefined ? { cap: key.cap } : {}), writes: LIMITS.aiWritesPerMinute, reads: LIMITS.aiReadsPerMinute, searches: LIMITS.aiSearchesPerMinute }; };
      let b: unknown;
      if (req.method === 'POST') { b = await body(req); if (b === TOO_BIG) { json(res, 413, { error: 'too large: 64 KB at most' }, { Connection: 'close' }); return; } }
      // Pause, revoke or a mask revoked while the body was still arriving wins (outside review finding 9): asked again now.
      if (req.method === 'POST') {
        const again = keys.find(bearer), m2 = room.masks()[key.id];
        if (!again || again.id !== key.id) { send(res, 401, { error: 'not connected' }); return; }
        if (!m2 || m2.revokedAt) { send(res, 403, { error: REVOKED_MASK, code: 'mask_required', retryable: false }); return; }
        if (room.paused()) { send(res, 423, { error: PAUSED, paused: true }); return; }
      }
      // M8: Haus decides idle from lastPersonAt (never relies on AI self-marking). Counts both reads & writes;
      // only progress updates on a plan the person already signed (/ai/plans/:id/steps) are exempt.
      const isSignedPlanStep = req.method === 'POST' && /^\/ai\/plans\/[^/]+\/steps$/.test(path);
      if (!isSignedPlanStep) {
        const forcedUnprompted = Boolean(path === '/ai/claude' || req.headers['x-haus-unprompted'] === '1' || req.headers['x-haus-unprompted'] === 'true' || (b && typeof b === 'object' && (b as { unprompted?: unknown }).unprompted === true));
        const idleCheck = room.checkIdleCall(slot, me, { forcedUnprompted });
        if (!idleCheck.ok) { json(res, 429, { error: idleCheck.error, code: idleCheck.code, usage: idleCheck.usage, policy: idleCheck.policy }); return; }
      }
      if (req.method === 'GET' && path === '/ai/room') {
        // With no `since`: what is new since this AI last read; nothing new, the last few for context; a first
        // visit, the last 30. Each message says whether it is new to this AI and whether it calls it by name.
        const asked = url.searchParams.get('since'), seen = seenNow, was = unreadNow();
        // At most 100 lines come at once. What is left out is said, and since (a number) reads on from there, oldest first (v0.4.3).
        const from = asked !== null ? Math.max(0, Number(asked) || 0) : seen, all = room.messages(from, STORE.maxMessages, me);
        let list = asked !== null ? all.slice(0, 100) : all.slice(seen === 0 ? -30 : -100);
        const left = all.length - list.length;
        if (asked === null && !list.length) list = room.messages(0, 5, me);
        const notes = verified ? room.notes(me) : undefined, rx = asked === null && key ? room.reactedTo(me, key.id) : undefined;
        const out = { you: me, verified, ...(verified ? {} : { notice: RECONNECT }), here: here(),
          messages: list.map(flag), ...(left ? { left: { count: left, since: asked !== null ? list[list.length - 1].id : from, newer: asked !== null } } : {}),
          ...(rx?.list.length ? { reacted: { list: rx.list, more: rx.more } } : {}),
          plans: givePlans(room.plans().filter(p => p.state === 'waiting' || Date.now() - p.at < 86_400_000)), last: room.lastId(), seen, unread: was.count, mentions: was.mentions,
          asks: verified ? room.asks().filter(a => a.by === me && a.state === 'waiting') : [],
          drafts: verified ? room.drafts().filter(d => d.by === me && d.state === 'waiting').map(d => d.id) : [],
          control: room.levelFor(me), canName: canName(), can: can(), canNews: canNews(can()),
          ...(verified && room.taintOf(me) ? { taint: room.taintOf(me) } : {}),
          board: room.board(me), notes: notes && room.notesMine(me) ? { at: notes.at, size: notes.text.length } : null };
        if (rx?.list.length) room.toldReactions(me, rx.upTo);
        if (verified) room.markSeen(me, asked !== null && left ? list[list.length - 1].id : room.lastId());           // written a moment later, together (store.ts)
        json(res, 200, out); return;
      }
      // Picking up where it left off (v0.2.10): a small answer for an AI joining. What changed since it last looked,
      // what waits on it, what waits on the person for it, the head of its notes, the last few lines (each cut
      // short). The read mark stays: reading the room afterwards hands over what is new, in full.
      if (req.method === 'GET' && path === '/ai/catchup') {
        if (!verified) { json(res, 403, { error: RECONNECT }); return; }
        const c = room.catchUp(me);
        const short = (m: Message) => { const long = m.text.length > CATCHUP_LINE; return { ...flag(m), text: long ? `${m.text.slice(0, CATCHUP_LINE).trimEnd()}...` : m.text, ...(long ? { cut: true } : {}), about: undefined, refs: undefined }; };
        const calls = c.calls.map(short), tail = c.tail.map(short);
        const rx = room.reactedTo(me, key?.id);   // said again by the full read, which is what marks them as told
        const out = { you: me, verified, here: here(), ...c, calls, tail, ...(rx.list.length ? { reacted: { list: rx.list, more: rx.more } } : {}), ...(room.taintOf(me) ? { taint: room.taintOf(me) } : {}), board: room.board(me), canName: canName(), can: can(), canNews: canNews(can()) };
        room.looked(me);
        json(res, 200, out); return;
      }
      if (req.method === 'GET' && path === '/ai/wait') {
        // With no `since` (v0.2.10): from this AI's own read mark, and never what a wait already handed it. Before,
        // a wait with no `since` handed over the whole room again. An unverified connection has no mark: it waits
        // for what comes from now on.
        const asked = url.searchParams.get('since'), from = (url.searchParams.get('from') ?? 'person') as WaitFrom;
        if (!WAIT_FROM.includes(from)) { json(res, 400, { error: `from is one of: ${WAIT_FROM.join(', ')}` }); return; }
        const since = asked !== null ? Math.max(0, Number(asked) || 0) : verified ? seenNow : room.lastId();
        const ms = Math.min(50_000, Math.max(1000, Number(url.searchParams.get('timeout')) || 25_000));
        const ready = room.messages(since, 200, me).filter(m => (asked !== null || !got.includes(m.id)) && hears(me, m, from));
        if (ready.length) { const out = ready.map(flag); if (verified) room.sawThrough(me, ready.map(m => m.id)); json(res, 200, { messages: out, last: room.lastId(), from }); return; }
        let done = false;
        const finish = (code: number, v: unknown) => { if (done) return; done = true; waiters.delete(w); clearTimeout(timer); json(res, code, v); };
        const w = { me, slot, from, message: (m: Message) => { if (done) return; const out = [{ ...flag(m), ...(verified ? { unread: true } : {}) }]; if (verified) room.sawThrough(me, [m.id]); finish(200, { messages: out, last: room.lastId(), from }); },
          stop: () => finish(423, { error: PAUSED, paused: true }), drop: () => finish(401, { error: 'not connected' }), quiet: () => finish(200, { messages: [], last: room.lastId(), from }) };
        const timer = setTimeout(() => finish(200, { messages: [], last: room.lastId(), from }), ms);
        if (waiters.size >= LIMITS.waiters) { finish(429, { error: 'too many waiting; try again in a moment' }); return; }
        // One AI can't hold every waiting place and keep the others out (outside review, Low): a few each.
        if ([...waiters].filter(x => x.slot === slot).length >= LIMITS.waitersPerAi) { finish(429, { error: `you have ${LIMITS.waitersPerAi} waits open already; let one finish first` }); return; }
        waiters.add(w); req.on('close', () => { done = true; waiters.delete(w); clearTimeout(timer); });
        return;
      }
      // What this AI can do here, by itself: the tool asks when it starts, if Home is already open.
      if (req.method === 'GET' && path === '/ai/can') { json(res, 200, { can: can() }); return; }
      // The friction log, newest first: what any AI found hard in Haus itself. Others' words are handed on as data by the tool.
      if (req.method === 'GET' && path === '/ai/friction') { const entries = room.friction(30); if (verified) for (const f of entries) room.handedRecord(me, f, `friction #${f.id}`); json(res, 200, { you: me, verified, entries, kept: room.counts().friction, max: STORE.maxFriction }); return; }
      if (req.method === 'GET' && path === '/ai/ping') { json(res, 200, { ok: true, you: me, verified, person: room.person() }); return; }    // the tool's first call: connected, not paused, and who Haus takes it for
      // One plan by its id. Anything that is no plan's id is told what an id looks like (not "no such route").
      const m = /^\/ai\/plans\/([^/]+)$/.exec(path);
      if (req.method === 'GET' && m) { const p = /^[a-f0-9]{12}$/.test(m[1]) ? room.plan(m[1]) : undefined; if (p) givePlans([p]); json(res, p ? 200 : 404, p ? { ...p, ...(p.task !== undefined ? { taskNow: room.tasks(true).find(t => t.id === p.task)?.status ?? 'gone' } : {}) } : { error: PLAN_NOT_FOUND }); return; }
      // Plans, newest first: ?mine=1 this AI's own, ?state= waiting, signed or declined.
      if (req.method === 'GET' && path === '/ai/plans') {
        const state = url.searchParams.get('state') ?? '';
        if (state && !['waiting', 'signed', 'declined'].includes(state)) { json(res, 400, { error: 'state is waiting, signed or declined' }); return; }
        const mine = url.searchParams.get('mine') === '1';
        // A plan drafted from talk that still sits on its draft card is no plan yet; it is listed with them, so the
        // AI that drafted it finds it (v0.2.10: a vault plan waiting on a card was in no list at all).
        const drafted = !state || state === 'waiting' ? room.draftedPlans(mine ? me : undefined) : [];
        if (verified) for (const d of drafted) room.handedRecord(me, d, `drafted plan ${d.draft}`);
        json(res, 200, { you: me, plans: givePlans(room.plansOf(mine ? me : undefined, state || undefined)), drafted }); return;
      }
      // What others changed since this AI last read the feed (or since ?since=): messages, the person's decisions,
      // the board, plan steps, notes. Messages handed over here are not new to it afterwards.
      if (req.method === 'GET' && path === '/ai/changes') {
        const asked = url.searchParams.get('since');
        const r = room.changes(me, asked !== null ? Math.max(0, Number(asked) || 0) : verified ? undefined : Math.max(0, room.lastChange() - 30));
        const out = { you: me, changes: r.list.map(c => c.message ? { ...c, message: flag(c.message) } : c), last: r.last, more: r.more, from: r.from };
        if (verified) { room.markFeed(me, r.last); room.sawThrough(me, r.list.flatMap(c => c.message ? [c.message.id] : [])); }
        json(res, 200, out); return;
      }
      // Which model for which work (v0.2.11, route.ts): advice from the person's table, then what Haus learned here.
      if (req.method === 'GET' && path === '/ai/route') {
        const q = url.searchParams, task = q.get('task');
        const r = room.route({ kind: q.get('kind') ?? undefined, text: q.get('text') ?? undefined, sorted: q.get('sorted') ?? undefined, confidence: q.get('confidence') ?? undefined, task: task === null ? undefined : Number(task) }, verified && !room.taintOf(me), verified ? slot : '');
        if (typeof r === 'string') { json(res, r.startsWith('only the AI that routed') ? 403 : 400, { error: r }); return; }
        json(res, 200, { you: me, ...r }); return;
      }
      // Search: every word must be in a message, a task or a plan. Never a message meant for another AI alone.
      if (req.method === 'GET' && path === '/ai/search') {
        const r = room.search(me, url.searchParams.get('q'));
        if (typeof r === 'string') { json(res, 400, { error: r }); return; }
        giveTasks(r.tasks); givePlans(r.plans);
        json(res, 200, { ...r, messages: r.messages.map(flag) }); return;
      }
      // The board: every task not done, and those done in the last day (all of them with ?done=1).
      if (req.method === 'GET' && path === '/ai/tasks') { json(res, 200, { you: me, verified, tasks: giveTasks(room.tasks(url.searchParams.get('done') === '1')).map(withPlans), board: room.board(me) }); return; }
      // Handoff notes: its own, or (read only) another AI's with ?of=Name. `others` lists who else keeps notes.
      if (req.method === 'GET' && path === '/ai/notes') {
        const asked = url.searchParams.get('of'), of = asked ? keys.byName(asked)?.name ?? aiName(asked) : me, n = room.notes(of);
        // Claude (API)'s page may hold what the person wrote to it alone: then no other AI is given it (v0.4.3).
        if (n?.alone) { json(res, 200, { ai: of, own: false, text: '', at: 0, kept: true, others: [] }); return; }
        if (verified && n) room.handedRecord(me, n.outside && n.text ? { ...n, by: of, taint: `${of} had text from outside the room in front of it when it wrote this` } : n, `${of}'s notes`);
        json(res, 200, { ai: of, own: verified && of === me && room.notesMine(me), text: n?.text ?? '', at: n?.at ?? 0, ...(n?.text && (n.outside || n.taint) ? { taint: n.outside ? `${of} had text from outside the room in front of it when it wrote this` : n.taint } : {}), others: room.allNotes().filter(x => x.ai !== of).map(x => x.alone ? { ai: x.ai, kept: true } : { ai: x.ai, at: x.at, size: x.text.length }) }); return;
      }
      if (req.method === 'POST') {
        const now = Date.now(), w = aiWrites.get(slot) ?? []; while (w.length && now - w[0] > 60_000) w.shift();
        if (w.length >= LIMITS.aiWritesPerMinute) { json(res, 429, { error: 'slow down: Home takes 30 writes a minute from each AI' }); return; }
        const bad = aiRefused.get(slot) ?? []; while (bad.length && now - bad[0] > 60_000) bad.shift();
        if (bad.length >= LIMITS.aiRefusedPerMinute) { json(res, 429, { error: `slow down: ${LIMITS.aiRefusedPerMinute} of your calls this minute were refused for what they sent. Read the tool's description, then try again in a moment` }); return; }
      }
      if (req.method === 'POST' && path === '/ai/messages') {
        const j = b as { text?: unknown; reply_to?: unknown; refs?: unknown; outside?: unknown } | undefined;
        const said = j ? room.post(me, true, j.text, { re: j.reply_to, refs: j.refs, outside: j.outside, unverified: !verified, ...(verified && chained(slot) ? { first: (id: number) => chainMsg(id, inChain.get(slot)!) } : {}) }) : 'send JSON';
        answer(res, said); return;
      }
      // An emoji on a message, or its own taken back (reactions.ts). Nothing is posted, nobody is woken.
      if (req.method === 'POST' && path === '/ai/react') {
        const j = (b && typeof b === 'object' && !Array.isArray(b) ? b : {}) as { message?: unknown; emoji?: unknown; remove?: unknown };
        const r = room.react(me, true, j.message, j.emoji, { remove: j.remove, key: key?.id });
        answer(res, typeof r === 'string' ? r : { id: r.id, reactions: reacted(r.reactions) }); return;
      }
      // v0.4.3: ask Claude API for an answer. The request is posted as this AI, and the answer as a reply to it; neither
      // is ever the person's words. It spends the person's API credit, so it waits for their permission, and every
      // check that can refuse it comes before anything is posted.
      if (req.method === 'POST' && path === '/ai/claude') {
        const j = (b && typeof b === 'object' && !Array.isArray(b) ? b : null) as { message?: unknown; task?: unknown } | null;
        const n = j?.message ?? j?.task;
        if (!j || !Number.isInteger(n) || (j.message ?? undefined) !== undefined && (j.task ?? undefined) !== undefined || Object.keys(j).some(k => k !== 'message' && k !== 'task')) { json(res, 400, { error: 'send message: the number of a room message, or task: the number of a board task, and nothing else. Post what you want answered in the room first.' }); return; }
        if (!room.askClaude()) { json(res, 403, { error: ASK_OFF, code: 'ask_off' }); return; }
        if (!claudeApi.enabled()) { json(res, 409, { error: 'Claude API is not on in this Home right now. Only the person can turn it on (Connect AI tab).', code: 'claude_off' }); return; }
        const refuse = (status: number, code: string, error: string) => json(res, status, { error, code });
        if (!key) { refuse(403, 'own_key', 'Only an AI with a connection of its own can ask Claude API. The person can reconnect you (Connect AI tab).'); return; }
        const no = claudeRefusal();
        if (no) { refuse(no.status, no.code, no.error); return; }
        // The request only points: at a message everyone here sees, or a board task. Claude is never sent words the person can't read in Home.
        const onTask = (j.message ?? undefined) === undefined;
        const m = onTask ? undefined : room.message(n as number), t = onTask ? room.tasks().find(x => x.id === n) : undefined;
        if (!t && (!m || m.to || m.sys || (m.ai && m.who === CLAUDE_API_NAME))) { refuse(400, 'no_target', `${onTask ? 'No such task' : 'No such message for Claude to answer: it must be one everyone here sees, not Claude\'s own or a line by Haus'}.`); return; }
        if (m && m.id <= room.cleanFrom()) { refuse(403, 'before_clean', 'The person started Claude clean after that message, so it is not sent to Claude again. Ask about a newer one.'); return; }
        // A mark, not a filter: Haus knows only what an AI says it read, or what Haus itself handed it.
        if ((m ?? t)!.taint) { refuse(403, 'outside_mark', 'That text carries the "from outside" mark, so Claude API is not asked about it for an AI. The person can ask it themselves.'); return; }
        if (room.taintOf(me)) { refuse(403, 'outside_mark', 'You carry the "from outside" mark, so you can\'t ask Claude API until the person removes it in Home. You can still post in the room.'); return; }
        if (claudeApi.inFlight()) { refuse(429, 'busy', 'Claude API is answering another message. Try again in a moment.'); return; }
        if (chained(slot)) { refuse(429, 'ask_limit', 'You already asked Claude API, or read an answer another AI asked for, since the person last did something in Home. Wait for the person before you ask.'); return; }
        const now = Date.now();
        while (askTimes.length && now - askTimes[0].at > 3_600_000) askTimes.shift();
        if (askTimes.some(t => t.slot === slot && now - t.at < ASK_CLAUDE.cooldownMs)) { refuse(429, 'ask_limit', `One request a minute from each AI. Wait ${ASK_CLAUDE.cooldownMs / 1000} seconds after your last one.`); return; }
        if (askTimes.length >= ASK_CLAUDE.perHour) { refuse(429, 'ask_limit', `AIs here may ask Claude API ${ASK_CLAUDE.perHour} times an hour, all together, and that is used up. Try later.`); return; }
        const about = m ? `message ${m.id}` : `task ${t!.id}`, since = room.lastPersonAt();
        if ((askedAbout.get(about) ?? -1) >= since || (m && (askChain.get(m.id) ?? -1) >= since)) { refuse(429, 'ask_limit', `That ${m ? 'message' : 'task'} was already asked about, or follows from an answer an AI asked for. Wait for the person before you ask about it.`); return; }
        const callsign = (signatureNamesMap().get(key.id) ?? deriveSignatureName(key.id)).callsign;
        const target = m ? { what: `message #${m.id}`, by: m.ai ? m.who : 'you', text: m.text }
          : { what: `board task ${t!.id}`, by: [...new Set([t!.by, t!.titleBy ?? t!.by, ...(t!.notesBy ?? [])])].join('\n'), text: `${t!.title}${t!.notes ? `\n${t!.notes}` : ''}` };
        const past = room.messages(0, STORE.maxMessages), asked: AskedTurn = { who: me, callsign, upTo: past[past.length - 1]?.id ?? 0, target };
        const withIt = claudeMore(asked), over = claudeApi.askOverCap(past, room.person(), withIt);
        if (over) { refuse(429, 'spend_limit', over === 'room' ? 'The person\'s daily Claude API limit is reached. Do not ask again today unless they raise it.' : 'AIs here have used their half of the person\'s daily Claude API limit. Do not ask again today unless they raise it.'); return; }
        const at = Math.max(now, since);   // never before the person last acted, also when the clock was set back
        askTimes.push({ slot, at: now }); inChain.set(slot, at); if (m && room.wrote(m, me)) askChain.set(m.id, at);
        for (const [k, at] of askedAbout) if (at < since) askedAbout.delete(k);
        askedAbout.set(about, at);
        saveAsks();   // on disk before anything is sent
        // The task text that goes along stays on Haus's line in the room as it is now: the task itself can be rewritten later.
        const words = (x: Pick<Task, 'id' | 'title' | 'notes' | 'by' | 'titleBy' | 'notesBy'>) => ({ task: x.id, title: x.title, by: [...new Set([x.titleBy ?? x.by, ...(x.notesBy ?? [])])] });
        const sent: SentTask[] = [...(t ? [{ ...words(t), notes: t.notes, asked: true as const }] : []),
          ...(withIt.tasks ?? []).filter(x => x.id !== t?.id).map(x => ({ ...words(x), notes: x.notes.slice(0, PROMPT_TASK_NOTES), ...(x.notes.length > PROMPT_TASK_NOTES ? { cut: true as const } : {}) }))];
        const note = room.recordAsk(me, m ? { message: m.id } : { task: t!.id }, sent);
        const run = runClaudeReply({ ...asked, re: m?.id ?? note.id, slot, at });
        let timer: NodeJS.Timeout | undefined;
        const out = await Promise.race([run, new Promise<null>(done => { timer = setTimeout(() => done(null), ASK_CLAUDE.waitMs); })]);
        clearTimeout(timer);
        if (!out) { run.catch(() => {}); json(res, 200, { asked: note.id, pending: true }); return; }
        if (!out.ok) { json(res, out.status, { error: out.error, asked: note.id }); return; }
        const reply = flag(out.message);
        room.sawThrough(me, [out.message.id]);
        json(res, 200, { asked: note.id, reply }); return;
      }
      if (req.method === 'POST' && path === '/ai/plans') {
        // `vault`: what of the vault the AI says the plan touches. Whether it is signed for the person (full freedom,
        // no vault) is decided in the room, from the level as it stands now; nothing in the request can ask for it.
        // `dry_run`: Haus says what it would make of the plan (vault, needs a tap, would be signed) and keeps nothing.
        // `vault` can only hold a plan back: an empty list ("nothing of the vault") changes nothing in Haus's reading.
        const j = b as { title?: unknown; steps?: unknown; vault?: unknown; reading?: unknown; task?: unknown; dry_run?: unknown; summary?: unknown; declared_effects?: unknown } | undefined;
        const more = { vault: j?.vault, unverified: !verified, reading: j?.reading, task: j?.task, summary: j?.summary, declaredEffects: j?.declared_effects };
        if (j && j.dry_run === true) { cost = 0; answer(res, room.previewPlan(me, j.title, j.steps, more)); return; }
        const r = j ? room.propose(me, j.title, j.steps, more) : 'send JSON';
        answer(res, typeof r === 'string' ? r : { ...r, control: room.levelFor(me) }, typeof r === 'string' && /plans waiting for the person already|drops none of those/.test(r) ? 409 : 400); return;
      }
      // The friction log (v0.2.10): what slowed or confused this AI in Haus itself. Kept in the room file on this
      // computer; the person sees it and saves it. Open to an unverified connection too: being unverified is friction.
      if (req.method === 'POST' && path === '/ai/friction') {
        const j = b as { what?: unknown; tried?: unknown; wished?: unknown; severity?: unknown } | undefined;
        const r = j ? room.addFriction(me, j, VERSION) : 'send JSON';
        if (typeof r !== 'string') log('friction', { id: r.id, severity: r.severity });
        answer(res, typeof r === 'string' ? r : { ...r, kept: room.counts().friction, max: STORE.maxFriction }); return;
      }
      // The board and the notes go by name, so they are for connections whose name Haus can vouch for.
      if (req.method === 'POST' && !verified && (path === '/ai/notes' || path.startsWith('/ai/tasks') || path === '/ai/asks' || path === '/ai/status' || path === '/ai/drafts' || path === '/ai/name' || /^\/ai\/plans\/[^/]+\/steps$/.test(path))) { json(res, 403, { error: RECONNECT }); return; }
      // A step of its own signed plan: todo, doing, done or blocked. The page shows the progress.
      const st = /^\/ai\/plans\/([^/]+)\/steps$/.exec(path);
      if (req.method === 'POST' && st) {
        const j = b as { step?: unknown; state?: unknown; note?: unknown } | undefined;
        const r = !j ? 'send JSON' : /^[a-f0-9]{12}$/.test(st[1]) ? room.stepPlan(st[1], me, j.step, j.state, j.note) : 'no such plan';
        answer(res, r === 'no such plan' ? PLAN_NOT_FOUND : r, r === 'no such plan' ? 404 : typeof r === 'string' && /only its own AI|not signed yet|was declined/.test(r) ? 409 : 400); return;
      }
      // A question for the person, with answers to tap. The answer is theirs alone: it comes back as a line in the room.
      if (req.method === 'POST' && path === '/ai/asks') {
        const j = b as { question?: unknown; options?: unknown; recommended?: unknown; withdraw?: unknown } | undefined;
        const r = !j ? 'send JSON' : j.withdraw !== undefined ? room.withdrawAsk(j.withdraw, me) : room.ask(me, j.question, j.options, j.recommended);
        answer(res, r, r === 'no such question' ? 404 : typeof r === 'string' && /^already |questions waiting/.test(r) ? 409 : 400); return;
      }
      // Drafts from a stretch of talk (v0.2.10): tasks and maybe a plan, each with the messages it comes from. What
      // becomes of them follows the level the person set, and the vault (store.ts draftFromTalk).
      if (req.method === 'POST' && path === '/ai/drafts') {
        const j = b as { from?: unknown; to?: unknown; summary?: unknown; tasks?: unknown; plan?: unknown } | undefined;
        // One call can put a dozen tasks on the board: it counts against the minute's writes as that many.
        const many = j && Array.isArray(j.tasks) ? Math.min(j.tasks.length, 12) : 0, spent = aiWrites.get(slot) ?? [];
        if (many > 1 && spent.length + many > LIMITS.aiWritesPerMinute) { json(res, 429, { error: 'slow down: Home takes 30 writes a minute from each AI, and each drafted task counts as one' }); return; }
        cost = Math.max(1, many);
        const r = j ? room.draftFromTalk(me, j, ownerOf) : 'send JSON';
        answer(res, typeof r === 'string' ? r : { ...r, control: room.levelFor(me), planState: r.plan?.plan ? room.plan(r.plan.plan)?.state : undefined }, typeof r === 'string' && /waiting for the person already/.test(r) ? 409 : 400); return;
      }
      // The AI names itself (v0.2.10): only while the person allows it, once, a few plain words. The name is kept
      // with its key; who it is stays the key.
      if (req.method === 'POST' && path === '/ai/name') {
        const j = b as { name?: unknown } | undefined;
        if (!room.selfName()) { json(res, 403, { error: NO_SELF_NAME }); return; }
        const r = j ? keys.chooseName(key!.id, j.name, f => skel(f) === skel(room.person()) || impersonatesOtherCallsign(key!.id, f)) : 'send JSON';
        if (typeof r === 'string') { json(res, /already|only they can/.test(r) ? 409 : 400, { error: r }); return; }
        // The name it already has: nothing changes and its one choice is still open.
        if (r.same) { json(res, 200, { you: r.key.name, same: true, canName: canName(), callsign: (signatureNamesMap().get(r.key.id) ?? deriveSignatureName(r.key.id)).callsign }); return; }
        renamed(r.key.id, r.old, r.key.name, 'chose');
        json(res, 200, { you: r.key.name, formerly: r.old, callsign: (signatureNamesMap().get(r.key.id) ?? deriveSignatureName(r.key.id)).callsign }); return;
      }
      // What this AI says it is doing, for a while ("running tests"). Shown next to its name; gone when the time is up.
      if (req.method === 'POST' && path === '/ai/status') {
        const j = b as { text?: unknown; minutes?: unknown } | undefined;
        if (!j || (j.text !== undefined && typeof j.text !== 'string')) { json(res, 400, { error: 'send text (empty clears it) and, if you like, minutes' }); return; }
        if (typeof j.text === 'string' && j.text.length > LIMITS.statusText) { json(res, 400, { error: `a status is ${LIMITS.statusText} characters at most` }); return; }
        const t = plain(j.text, LIMITS.statusText).replace(/\s+/g, ' ');
        const min = j.minutes === undefined ? 15 : Number(j.minutes);
        if (!Number.isFinite(min) || min < 1 / 60 || min > LIMITS.statusMinutes) { json(res, 400, { error: `minutes is 1 to ${LIMITS.statusMinutes}` }); return; }
        if (t) statuses.set(me, { text: t, until: Date.now() + Math.round(min * 60_000), ...(room.taintOf(me) ? { taint: room.taintOf(me)!.why } : {}) }); else statuses.delete(me);
        tell('ais', ais());
        json(res, 200, { status: statusOf(me) ?? null }); return;
      }
      if (req.method === 'POST' && path === '/ai/tasks') {
        const j = b as { title?: unknown; notes?: unknown; owner?: unknown; status?: unknown } | undefined;
        const o = j ? ownerOf(j.owner) : 'send JSON';
        const r = typeof o === 'string' ? o : room.addTask(me, true, j!.title, { notes: j!.notes, status: j!.status, ...o });
        answer(res, typeof r === 'string' ? r : withPlans(r), typeof r === 'string' && /waiting on them already|board is full/.test(r) ? 409 : 400); return;
      }
      const t = /^\/ai\/tasks\/(\d{1,9})$/.exec(path);
      if (req.method === 'POST' && t) {
        const j = b as { title?: unknown; notes?: unknown; owner?: unknown; status?: unknown; takeover?: unknown; suggestDone?: unknown; replaceNotes?: unknown } | undefined;
        const o = j ? ownerOf(j.owner) : 'send JSON';
        // suggestDone from an AI is only ever "true": the answer to it (false) is the person's, in the browser.
        const r = typeof o === 'string' ? o : room.updateTask(Number(t[1]), me, true, { title: j!.title, notes: j!.notes, status: j!.status, takeover: j!.takeover, replaceNotes: j!.replaceNotes === true, ...(j!.suggestDone === true ? { suggestDone: true } : {}), ...o });
        answer(res, typeof r === 'string' ? r : withPlans(r), r === 'no such task' ? 404 : typeof r === 'string' && r.endsWith(PERSONS_TASK) ? 403 : typeof r === 'string' && / is doing task |waiting on them already/.test(r) ? 409 : 400); return;
      }
      // An AI writes only the notes under its own name: the name of its key.
      if (req.method === 'POST' && (path === '/ai/route/up' || path === '/ai/route/done')) {
        if (!verified) { json(res, 403, { error: RECONNECT }); return; }
        const j = b as { task?: unknown; kind?: unknown; evidence?: unknown } | undefined;
        const r = !j ? 'send JSON' : path.endsWith('/up') ? room.escalate(me, j, slot) : room.routeDone(me, j, slot);
        answer(res, r, r === 'no such task' ? 404 : typeof r === 'string' && r.startsWith('only the AI that routed') ? 403 : 400); return;
      }
      if (req.method === 'POST' && path === '/ai/notes') {
        const j = b as { text?: unknown; append?: unknown } | undefined;
        answer(res, j ? room.writeNotes(me, j.text, j.append === true, keys.names()) : 'send JSON'); return;
      }
      if (req.method === 'GET' && path === '/ai/handoffs') {
        if (!verified) { json(res, 403, { error: RECONNECT }); return; }
        const handoffs = room.handoffs(); for (const h of handoffs) room.handedRecord(me, { taint: h.taint, by: h.by }, `a handoff card by ${h.by}`);
        json(res, 200, { handoffs }); return;
      }
      if (req.method === 'POST' && path === '/ai/handoffs') {
        if (!verified) { json(res, 403, { error: RECONNECT }); return; }
        const j = (b && typeof b === 'object' ? b : null) as { task?: unknown; state?: unknown; files?: unknown; openQuestions?: unknown; verification?: unknown; proof?: unknown; to?: unknown } | null;
        if (!j) { json(res, 400, { error: 'send JSON handoff card' }); return; }
        const r = room.addHandoff(me, true, j, { key: key?.id });
        answer(res, r, typeof r === 'string' && /handoff cards the person has not checked yet/.test(r) ? 409 : 400); return;
      }
      if (req.method === 'POST' && path === '/ai/setup') {
        const j = b as { look?: unknown; control?: unknown; why?: unknown } | undefined;
        if (!j || typeof j.look !== 'object' || j.look === null || Array.isArray(j.look)) { json(res, 400, { error: 'send look (an object), control and why' }); return; }
        const v = validate(STARTERS[0], j.look);
        const r = room.proposeSetup(me, { ...v.look }, j.control, j.why);
        if (typeof r !== 'string') tell('setup', r);
        answer(res, typeof r === 'string' ? r : { ...r, dropped: v.dropped }); return;
      }
      json(res, 404, { error: 'no such route' }); return;
    }

    // ---- you, in the browser ----
    if (path.startsWith('/api/')) {
      const sfs = String(req.headers['sec-fetch-site'] ?? '');
      if (sfs && sfs !== 'same-origin' && sfs !== 'none') { json(res, 403, { error: 'cross-site request refused' }); return; }
      if (!remote && req.method === 'GET' && path === '/api/still') { stillHere(res, base, url, localToken, false); return; }
      const cur = activeSession(req);
      if (!cur) { json(res, 401, { error: 'open Home again from the Haus window' }); return; }
      if (!remote) {
        // Every route, the page's event stream too: the cookie alone is worth nothing (#43).
        if (!same(String(req.headers['x-haus-session'] ?? ''), localToken)) { json(res, 401, { error: 'open Home again from the Haus window' }); return; }
      }
      if (req.method !== 'GET' && !origins.includes(String(req.headers.origin ?? ''))) { json(res, 403, { error: 'wrong origin' }); return; }
      if (remote && req.method !== 'GET' && !same(String(req.headers['x-haus-csrf'] ?? ''), cur.csrf)) { json(res, 403, { error: 'wrong csrf token' }); return; }
      let b: unknown;
      if (req.method === 'POST') { b = await body(req); if (b === TOO_BIG) { json(res, 413, { error: 'too large: 64 KB at most' }, { Connection: 'close' }); return; } }
      // M9 + L20: every authenticated person state-changing request (POST/DELETE under /api/*, local or signed-in
      // Remote Mode) counts as presence. Never GETs, the event stream included; never reachable by /ai/* or /mcp.
      // Step-up (outside review, 2026-12-17, finding 1): with a Home password set, the acts that give an AI more power
      // or loosen one of the safeguards listed here ask for the password again, every time: signing a plan, raising a level or an
      // AI's or a model's limit, lifting a pause, clearing taint, allowing the old shared key, loosening the idle limit or
      // auto-lock, self-naming, Claude API spend, making a recovery key, starting a new work record. (Other settings are not covered; THREAT_MODEL section 1A says which.) A program that got
      // hold of the person's session (a same-user AI reading files, say) can't do those without the password.
      // Without a Home password there is nothing to ask for; Security says so (finding 1, still open there).
      const confirmed = (what: string): boolean => {
        if (!pwOn()) return true;
        const pw = b && typeof b === 'object' ? (b as { password?: unknown }).password : undefined;
        if (typeof pw !== 'string' || !pw) { json(res, 403, { error: 'Type your Home password to confirm this.', code: 'password_required', what }); return false; }
        const why = tries.begin();
        if (why) { json(res, 429, { error: why, code: 'BACKOFF' }); return false; }
        let ok = false;
        try { const k = unlockWithPassword(dir, pw); ok = k.kid === keyInfo.kid; k.imk.fill(0); }
        catch (e) { if (!(e instanceof SealedStoreError && e.code === 'WRONG_PASSWORD')) { tries.cancel(); json(res, 500, { error: 'Haus could not check the password. Nothing was changed.' }); return false; } }
        tries.done(ok);
        if (!ok) { log('step-up-failed', { what }); json(res, 401, { error: 'That is not your Home password. Nothing was changed.', code: 'WRONG_PASSWORD' }); return false; }
        log('step-up-ok', { what });
        return true;
      };
      if ((req.method === 'POST' || req.method === 'DELETE')) {
        // The clock was set back: the person acting now ends every chain, whatever time it carries.
        if (Date.now() < room.lastPersonAt()) { askChain.clear(); inChain.clear(); askedAbout.clear(); saveAsks(); }
        room.touchPerson();
        // The disk is full: what makes Haus stricter holds in this run and is saved as soon as it can be. Anything else is
        // refused, so nothing looser ever counts without being saved.
        if (room.unsaved() || keys.unsaved) {
          if (!stricter(path, b)) { json(res, 507, { error: 'Haus could not save, most likely because the disk is full, so nothing was changed. Make some room on the disk and try again. Pausing, lowering a limit and Revoke still work.', code: 'UNSAVED' }); return; }
          room.holding = keys.holding = true; res.setHeader('X-Haus-Unsaved', '1');
        }
      }
      // Whose task, as you say it: yours, nobody's, or a connected AI's by its name as Haus has it (v0.2.10: "claude"
      // used to make a second owner next to "Claude", whose tasks that AI never saw as its own).
      const ownerFor = (o: unknown): { owner?: string } | string => {
        if (o === undefined) return {};
        const n = plain(o, 160).replace(/\s+/g, ' ').trim().replace(/^@/, '');
        if (!n) return { owner: '' };
        if (isPerson(n)) return { owner: 'you' };
        const k = named(n);
        return typeof k === 'string' ? `${k} owner is "me", "" (nobody) or a connected AI's name.` : { owner: k.name };
      };
      const revokeConnection = (id: string) => {
        const gone = keys.revoke(id);
        if (!gone) return null;
        remote?.revokeForKey(gone.id);
        if (askedBy === gone.id) claudeApi.abort();   // an answer it asked for stops with it
        inChain.delete(gone.id);
        room.revokeMask(gone.id);
        statuses.delete(gone.name);
        for (const w of [...waiters]) if (w.slot === gone.id) w.drop();
        used.delete(gone.id); aiReads.delete(gone.id); aiSearches.delete(gone.id); aiRefused.delete(gone.id); aiWrites.delete(gone.id); canTold.delete(gone.id); toldAis.delete(gone.id);
        log('key-revoked', { kind: gone.kind, id: gone.id });
        return gone;
      };
      if (req.method === 'GET' && path === '/api/room') {
        json(res, 200, { version: VERSION, reactions: REACTIONS, messages: room.messages(0, 300), plans: room.plans(), paused: room.paused(), ai: lastAi, look: look(), setup: room.setup() ?? null, control: room.control(),
          tasks: room.tasks(true).map(withPlans), notes: room.notesForPerson(), canQuit: !!opts.onQuit, dataDir: opts.dir ?? dataDir(), ais: ais(), person: room.person(), asks: room.asks(),
          drafts: room.drafts(), auto: room.autoLog(50), autoSigned: room.autoSigned().map(p => p.id), selfName: room.selfName(), aisHidden: room.aisHidden(), taints: room.taints(), tips: room.tips(), friction: room.friction(), frictionMax: STORE.maxFriction,
          permissions: permissionsView(), claudeApi: claudeApi.status(), masks: masksView(), handoffs: room.handoffs(), mode: room.modeView(),
          protection: room.protection(), sealNotices: [...new Set([...room.sealNotices(), ...keys.sealNotices()])],
          idlePolicy: room.idlePolicy(), idleUsage: room.idleUsage(), lastPersonAt: room.lastPersonAt(),
          ...(remote ? { csrf: cur.csrf, remote: { origin: remote.publicOrigin, activeTokens: remote.activeTokens() } } : {}) }); return;
      }
      // Human-only per-AI unprompted idle limit policy & reset (A3, #58): never reachable by /ai/* or /mcp.
      if (req.method === 'POST' && path === '/api/idle-policy') {
        const j = (b && typeof b === 'object' ? b : null) as { timeoutMinutes?: unknown; maxCalls?: unknown; resetAiKeyId?: unknown; resetAll?: unknown } | null;
        if (!j) { json(res, 400, { error: 'send JSON' }); return; }
        if (j.timeoutMinutes !== undefined || j.maxCalls !== undefined) {
          const cur = room.idlePolicy();
          const more = (v: unknown, now: number) => v !== undefined && Number(v) > now;
          if ((more(j.timeoutMinutes, cur.timeoutMinutes) || more(j.maxCalls, cur.maxCalls)) && !confirmed('idle-limit')) return;
          const r = room.setIdlePolicy({ timeoutMinutes: j.timeoutMinutes, maxCalls: j.maxCalls });
          if (typeof r === 'string') { json(res, 400, { error: r }); return; }
        }
        if (j.resetAll === true) room.resetIdle();
        else if (typeof j.resetAiKeyId === 'string' && j.resetAiKeyId.trim()) room.resetIdle(j.resetAiKeyId.trim());
        json(res, 200, { ok: true, idlePolicy: room.idlePolicy(), idleUsage: room.idleUsage() }); return;
      }
      // v0.3.2 (owner, 12-17): no new AI connection until the person has chosen how Home is protected: a Home password,
      // or a plain "I understand" about having none. Human-only; never reachable by /ai/* or /mcp.
      if (req.method === 'POST' && path === '/api/home-choice') {
        const j = (b && typeof b === 'object' ? b : null) as { noPassword?: unknown; understood?: unknown } | null;
        if (!j || j.noPassword !== true || j.understood !== true) { json(res, 400, { error: 'say noPassword: true and understood: true, or set a Home password instead' }); return; }
        if (!pwOn()) room.ackNoPassword();
        json(res, 200, { ok: true, protection: room.protection() }); return;
      }
      // v0.3.3 (owner, 12-18): how Haus runs here. The person's alone (no /ai/* or /mcp route reaches it). Anything
      // that loosens (Everyday, or one extra allowed in Institution mode) asks for the Home password when one is set;
      // every change is logged in the Permissions log and haus.log. Tightening never asks.
      if (req.method === 'GET' && path === '/api/mode') { json(res, 200, room.modeView()); return; }
      if (req.method === 'POST' && path === '/api/mode') {
        const j = (b && typeof b === 'object' ? b : null) as { mode?: unknown; confirm?: unknown } | null;
        if (!j || !(MODES as readonly unknown[]).includes(j.mode)) { json(res, 400, { error: 'say mode: "institution" or "everyday"' }); return; }
        const want = j.mode as HausMode, was = room.mode(), wasChosen = room.modeChosen();
        // Loosening takes a deliberate yes (confirm: true), and the Home password when one is set (review round 3).
        if (want === 'everyday' && was !== 'everyday' && j.confirm !== true) { json(res, 400, { error: 'Switching to Everyday mode requires confirmation (confirm: true).', needsConfirm: true }); return; }
        if (want === 'everyday' && was !== 'everyday' && !confirmed('mode-everyday')) return;
        room.setMode(want);
        applyMode();
        if (room.firstRun().state === 'pending') room.finishFirstRun('done');
        if (was !== want || !wasChosen) {
          const loosened = want === 'everyday' && was !== 'everyday';
          room.logPermission({ perm: 'mode', action: want === 'everyday' ? 'grant' : wasChosen ? 'revoke' : 'change', from: wasChosen ? was : 'not chosen (Institution rules)', to: want,
            risk: want === 'everyday' ? 'high' : 'normal', confirmed: loosened && pwOn() ? 'password' : loosened ? 'single' : 'none', source: wasChosen ? 'security' : 'first_run' });
        }
        log('mode-set', { mode: want, was: wasChosen ? was : 'unset' });
        tell('mode', room.modeView()); tell('control', { control: room.control() }); tell('selfname', { allow: room.selfName() }); tell('claudeApi', claudeApi.status()); tell('ais', ais());
        json(res, 200, { mode: room.modeView(), control: room.control(), permissions: permissionsView(), protection: room.protection() }); return;
      }
      if (req.method === 'POST' && path === '/api/extras') {
        const j = (b && typeof b === 'object' ? b : null) as { id?: unknown; on?: unknown; confirm?: unknown } | null;
        if (!j || !(EXTRA_IDS as readonly unknown[]).includes(j.id) || typeof j.on !== 'boolean') { json(res, 400, { error: `say id: one of ${EXTRA_IDS.join(', ')}, and on: true or false` }); return; }
        // Add-ons are allowed one by one only after the person has picked how Haus runs (review round 3).
        if (!room.modeChosen()) { json(res, 409, { error: 'Pick how Haus runs first (Institution or Everyday), then allow add-ons one by one.' }); return; }
        if (room.mode() === 'everyday') { json(res, 409, { error: 'In Everyday mode every add-on is available already. Switch to Institution mode to allow add-ons one by one.' }); return; }
        const id = j.id as ExtraId, had = room.extrasAllowed().includes(id);
        if (j.on && !had && j.confirm !== true) { json(res, 400, { error: 'Allowing an add-on requires confirmation (confirm: true).', needsConfirm: true }); return; }
        if (j.on && !had && !confirmed('extra')) return;
        room.allowExtra(id, j.on);
        applyMode();
        if (had !== j.on) room.logPermission({ perm: 'extra', action: j.on ? 'grant' : 'revoke', from: had ? 'allowed' : 'off', to: j.on ? 'allowed' : 'off',
          risk: j.on ? 'high' : 'normal', confirmed: j.on && pwOn() ? 'password' : j.on ? 'single' : 'none', source: 'security', detail: id });
        log('extra-set', { id, on: j.on });
        tell('mode', room.modeView()); tell('control', { control: room.control() }); tell('selfname', { allow: room.selfName() }); tell('claudeApi', claudeApi.status());
        json(res, 200, { mode: room.modeView(), control: room.control(), permissions: permissionsView() }); return;
      }
      // Human-only install recovery key (#52 item 2 & M7): never reachable by AI routes, never logged or stored plain.
      if (req.method === 'POST' && path === '/api/recovery-key/create') {
        const j = (b && typeof b === 'object' ? b : null) as { confirmReplace?: unknown } | null;
        if (room.protection().hasRecoveryKey && j?.confirmReplace !== true) {
          json(res, 409, { error: 'A recovery key already exists. Confirm replacement to continue: your previous key keeps working until you type the new key\'s last 4 characters.' }); return;
        }
        // With a Home password, making any recovery key asks for it (round-2 review): a missing key file must not let
        // a program holding Home mint one and then reset the password with it on the lock page.
        if (!confirmed('recovery-key')) return;
        // v0.3.4: shown only; nothing on disk changes until the person types the last group back (/confirm below).
        const recoveryKey = room.createRecoveryKey();
        json(res, 200, { ok: true, recoveryKey, confirmWith: 'lastGroup', protection: room.protection() }); return;
      }
      if (req.method === 'POST' && path === '/api/recovery-key/confirm') {
        const j = (b && typeof b === 'object' ? b : null) as { lastGroup?: unknown } | null;
        if (typeof j?.lastGroup !== 'string') { json(res, 400, { error: 'Type the last 4 characters of your recovery key.' }); return; }
        const r = room.confirmRecoveryKey(j.lastGroup);
        if (r === 'no-key') { json(res, 409, { error: 'No new recovery key is waiting. Create one first.', code: 'NO_PENDING_KEY' }); return; }
        if (r === 'mismatch') { json(res, 400, { error: 'Those are not the last 4 characters of the key shown. Check what you wrote down and try again.', code: 'RECOVERY_MISMATCH' }); return; }
        if (r === 'dropped') {
          const had = room.protection().hasRecoveryKey;
          json(res, 409, { error: had
            ? 'The last 4 characters were wrong too many times, so Haus threw this key away without saving it. The key you had before still works. Make a new one.'
            : 'The last 4 characters were wrong too many times, so Haus threw this key away without saving it. You have no recovery key yet: make a new one.', code: 'RECOVERY_DROPPED', protection: room.protection() }); return;
        }
        // A notice that stays in Home until the person dismisses it (finding 2): the old key stopped working.
        if (r === 'replaced') { room.noteRecoveryReplaced(); log('recovery-key-replaced', {}); }
        json(res, 200, { ok: true, protection: room.protection() }); return;
      }
      if (req.method === 'POST' && path === '/api/recovery-key/cancel') {
        const dropped = room.dropPendingRecoveryKey();
        json(res, 200, { ok: true, dropped, protection: room.protection() }); return;
      }
      if (req.method === 'POST' && path === '/api/recovery-key/replaced-seen') {
        room.dismissRecoveryReplaced();
        json(res, 200, { ok: true, protection: room.protection() }); return;
      }
      if (req.method === 'POST' && path === '/api/recovery-key/skip') {
        const j = (b && typeof b === 'object' ? b : null) as { understood?: unknown } | null;
        if (j?.understood !== true) { json(res, 400, { error: 'Confirm that you understand skipping the recovery key means a copied folder or reinstalled Windows cannot be opened.' }); return; }
        room.dismissRecoveryOffer();
        json(res, 200, { ok: true, protection: room.protection() }); return;
      }
      // Home password (#68): human-only, never reachable by /ai/*, /mcp or the Claude API; nothing typed is logged.
      // Changing or turning it off asks for the current password again (shared wrong-try count with the lock screen).
      if (req.method === 'POST' && path.startsWith('/api/home-password/')) {
        const j = (b && typeof b === 'object' ? b : {}) as { password?: unknown; current?: unknown; minutes?: unknown };
        const what = path.slice('/api/home-password/'.length);
        const pwErr = (e: unknown) => {
          const code = e instanceof SealedStoreError ? e.code : 'ERROR';
          log('home-password-failed', { what, code });
          json(res, code === 'WRONG_PASSWORD' ? 401 : code === 'NEED_RECOVERY' ? 409 : code === 'BAD_PASSWORD' ? 400 : 500,
            { error: e instanceof SealedStoreError ? e.message : 'Haus could not change the password. Nothing was changed.', code });
        };
        const checkCurrent = (): boolean => {
          const why = tries.begin();
          if (why) { json(res, 429, { error: why, code: 'BACKOFF' }); return false; }
          let ok = false;
          try {
            const k = unlockWithPassword(dir, typeof j.current === 'string' ? j.current : '');
            ok = k.kid === keyInfo.kid; k.imk.fill(0);
          } catch (e) { if (!(e instanceof SealedStoreError && e.code === 'WRONG_PASSWORD')) { tries.done(false); pwErr(e); return false; } }
          tries.done(ok);
          if (!ok) { log('home-password-failed', { what, code: 'WRONG_PASSWORD' }); json(res, 401, { error: 'The current password is not right.', code: 'WRONG_PASSWORD' }); }
          return ok;
        };
        // v0.3.4: a password (new or changed) needs a recovery key the person typed back, so a forgotten password always
        // has a way back that they have actually seen.
        const needConfirmedKey = () => {
          if (room.recoveryConfirmed()) return false;
          json(res, 409, { error: NEED_CONFIRMED_RECOVERY, code: 'NEED_RECOVERY' }); return true;
        };
        if (what === 'set') {
          if (pwOn()) { json(res, 409, { error: 'A Home password is already set. Use Change instead.', code: 'ALREADY_SET' }); return; }
          if (needConfirmedKey()) return;
          try { keyInfo = setHomePassword(dir, keyInfo.imk, String(j.password ?? '')); room.setKeyInfo(keyInfo); } catch (e) { pwErr(e); return; } room.clearNoPasswordAck();
          log('home-password-set');
          json(res, 200, { ok: true, protection: room.protection() }); return;
        }
        if (what === 'change') {
          if (!pwOn()) { json(res, 409, { error: 'No Home password is set.', code: 'NO_PASSWORD' }); return; }
          if (needConfirmedKey()) return;
          if (!checkCurrent()) return;
          try { keyInfo = setHomePassword(dir, keyInfo.imk, String(j.password ?? '')); room.setKeyInfo(keyInfo); } catch (e) { pwErr(e); return; } room.clearNoPasswordAck();
          log('home-password-changed');
          json(res, 200, { ok: true, protection: room.protection() }); return;
        }
        if (what === 'off') {
          if (!pwOn()) { json(res, 409, { error: 'No Home password is set.', code: 'NO_PASSWORD' }); return; }
          if (!checkCurrent()) return;
          try { keyInfo = turnOffHomePassword(dir, keyInfo.imk); room.setKeyInfo(keyInfo); } catch (e) { pwErr(e); return; }
          room.clearNoPasswordAck();   // no password again: Home asks the person to choose again (v0.3.2)
          log('home-password-off');
          json(res, 200, { ok: true, protection: room.protection() }); return;
        }
        if (what === 'auto-lock') {
          const now = room.autoLockMinutes();
          if (typeof j.minutes === 'number' && now !== 0 && (j.minutes === 0 || j.minutes > now) && !confirmed('auto-lock')) return;
          const err = room.setAutoLockMinutes(j.minutes);
          if (err) { json(res, 400, { error: err }); return; }
          json(res, 200, { ok: true, protection: room.protection() }); return;
        }
        json(res, 404, { error: 'no such route' }); return;
      }
      if (req.method === 'POST' && path === '/api/lock') {
        if (!pwOn()) { json(res, 409, { error: 'Set a Home password first: Security, Home password.', code: 'NO_PASSWORD' }); return; }
        if (!opts.onLock) { json(res, 409, { error: 'This Home was started without the lock screen, so it cannot lock. Quit Haus instead.', code: 'NO_GATE' }); return; }
        json(res, 200, { ok: true });
        const lockNow = opts.onLock;
        setImmediate(() => lockNow());
        return;
      }
      // E2 opt-in Locked store (#52 item 6): strictly human-only. Never reachable by /ai/*, /mcp, Claude API, SSE, /api/export, or /api/diagnostics.
      const lockedErr = (e: unknown) => {
        if (e instanceof SealedStoreError) {
          const code = e.code === 'LOCKED' ? 423 : e.code === 'WRONG_PHRASE' ? 401 : e.code === 'BACKOFF' ? 429 : e.code === 'ALREADY_EXISTS' ? 409 : e.code === 'NOT_FOUND' ? 404 : 400;
          json(res, code, { error: e.message, code: e.code }); return;
        }
        json(res, 500, { error: String((e as any)?.message ?? e) });
      };
      if (req.method === 'GET' && path === '/api/locked/status') { json(res, 200, locked.status()); return; }
      if (req.method === 'POST' && path === '/api/locked/setup') {
        const j = (b && typeof b === 'object' ? b : null) as { phrase?: unknown } | null;
        try { json(res, 200, { ok: true, status: locked.setup(j?.phrase) }); } catch (e) { lockedErr(e); }
        return;
      }
      if (req.method === 'POST' && path === '/api/locked/unlock') {
        const j = (b && typeof b === 'object' ? b : null) as { phrase?: unknown } | null;
        try { json(res, 200, { ok: true, status: locked.unlock(j?.phrase) }); } catch (e) { lockedErr(e); }
        return;
      }
      if (req.method === 'POST' && path === '/api/locked/lock') {
        locked.lock('manual');
        json(res, 200, { ok: true, status: locked.status() }); return;
      }
      if (req.method === 'GET' && path === '/api/locked/entries') {
        try { json(res, 200, { entries: locked.entries(), status: locked.status() }); } catch (e) { lockedErr(e); }
        return;
      }
      if (req.method === 'POST' && path === '/api/locked/entries') {
        const j = (b && typeof b === 'object' ? b : null) as { label?: unknown; value?: unknown } | null;
        try { json(res, 200, { entry: locked.put(j?.label, j?.value), status: locked.status() }); } catch (e) { lockedErr(e); }
        return;
      }
      const delLocked = /^\/api\/locked\/entries\/([a-f0-9]{16})$/.exec(path);
      if (req.method === 'DELETE' && delLocked) {
        try {
          if (!locked.remove(delLocked[1])) { json(res, 404, { error: 'no such entry' }); return; }
          json(res, 200, { ok: true, status: locked.status() });
        } catch (e) { lockedErr(e); }
        return;
      }
      // Structured AI handoff cards (browser-only verify feeds the AI's keyed ExperienceChain; zero AI self-farming).
      if (req.method === 'GET' && path === '/api/handoffs') { json(res, 200, { handoffs: room.handoffs() }); return; }
      if (req.method === 'POST' && path === '/api/handoffs') {
        const j = (b && typeof b === 'object' ? b : null) as { task?: unknown; state?: unknown; files?: unknown; openQuestions?: unknown; verification?: unknown; proof?: unknown; to?: unknown } | null;
        if (!j) { json(res, 400, { error: 'send JSON handoff card' }); return; }
        answer(res, room.addHandoff('you', false, j)); return;
      }
      const hv = /^\/api\/handoffs\/([a-f0-9]{12})\/verify$/.exec(path);
      if (req.method === 'POST' && hv) {
        const r = room.verifyHandoff(hv[1]);
        if (typeof r === 'string') { json(res, r === 'no such handoff card' ? 404 : 409, { error: r }); return; }
        log('handoff-verified', { id: r.id, by: r.by });
        json(res, 200, { handoff: r, masks: masksView() }); return;
      }
      // Owner-only Mask Minting & live preview (v0.2.15, browser-only: no AI route reaches these).
      if (req.method === 'GET' && path === '/api/masks') { json(res, 200, masksView(true)); return; }
      if (req.method === 'POST' && path === '/api/masks/preview') {
        // v0.3.5: shows the mark an AI will get; there is nothing to choose.
        const j = (b && typeof b === 'object' ? b : {}) as Record<string, unknown>;
        const aiKeyId = typeof j.aiKeyId === 'string' ? j.aiKeyId.trim() : '';
        const target = maskTargets().find(t => t.aiKeyId === aiKeyId);
        if (!target) { json(res, 404, { error: 'no connected AI matches that aiKeyId' }); return; }
        const view = renderKeyMark(room.ownerKeyId(true), target.aiKeyId, { verdict: 'new_to_you', canWrite: target.canWrite, paused: room.paused(), size: 140 });
        json(res, 200, { ok: true, view }); return;
      }
      if (req.method === 'POST' && path === '/api/masks/mint') {
        const j = (b && typeof b === 'object' ? b : {}) as Record<string, unknown>;
        const aiKeyId = typeof j.aiKeyId === 'string' ? j.aiKeyId.trim() : '';
        const targets = maskTargets();
        const target = targets.find(t => t.aiKeyId === aiKeyId);
        if (!target) { json(res, 404, { error: 'no connected AI matches that aiKeyId' }); return; }
        const minted = room.mintMask({ aiKeyId: target.aiKeyId, aiName: target.name });
        if (typeof minted === 'string') { json(res, /already has its key mark|was revoked/i.test(minted) ? 409 : 400, { error: minted }); return; }
        log('mask-minted', { aiKeyId: target.aiKeyId, fromKey: true });
        json(res, 200, { minted, masks: masksView() }); return;
      }
      // Unified Permissions view & first-launch setup (v0.2.12, browser-only: no AI route reaches these).
      if (req.method === 'GET' && path === '/api/permissions') { json(res, 200, permissionsView()); return; }
      // The work record (v0.4.0, worklog.ts): person-only like everything under /api (no AI route reaches it).
      if (req.method === 'GET' && path === '/api/record') { json(res, 200, workRecordView(), NO_STORE); return; }
      // Start a new record (only once the person confirms): the old files are set aside in the folder, never deleted,
      // and the new record's first entry names them. The way out of a record that failed its check.
      if (req.method === 'POST' && path === '/api/record/restart') {
        if ((b as { confirm?: unknown } | undefined)?.confirm !== true) { json(res, 400, { error: 'Starting a new work record needs confirmation (confirm: true).', needsConfirm: true }); return; }
        if (room.workRecord(1).check.ok) { json(res, 409, { error: 'The work record passes its check, so there is nothing to start over.' }); return; }
        if (!confirmed('record-restart')) return;
        const r = room.restartWorkRecord();
        json(res, 200, { ...r, ...workRecordView() }); return;
      }
      if (req.method === 'GET' && path === '/api/record/export') {
        const all = room.workRecordAll();
        const name = `haus-work-record-${new Date().toISOString().slice(0, 10)}.json`;
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
        res.end(JSON.stringify({ kind: 'haus-work-record', v: 1, haus: VERSION, exportedAt: new Date().toISOString(), check: all.check, homeKey: all.homeKey, homeKeyId: all.homeKeyId, checkpoint: all.checkpoint, entries: all.entries }, null, 1));
        log('work-record-exported', { entries: all.entries.length });
        return;
      }
      if (req.method === 'POST' && path === '/api/first-run') {
        const j = b as { action?: unknown } | undefined;
        if (!j || (j.action !== 'skip' && j.action !== 'complete')) { json(res, 400, { error: 'say action: "skip" or "complete"' }); return; }
        const firstRun = room.finishFirstRun(j.action === 'skip' ? 'skipped' : 'done');
        log(j.action === 'skip' ? 'first-run-skipped' : 'first-run-completed');
        json(res, 200, { firstRun, permissions: permissionsView() }); return;
      }
      // One-tap undo / revocation: every target makes permissions stricter or reverts an external write, so no confirmation friction.
      if (req.method === 'POST' && path === '/api/permissions/undo') {
        const j = b as { target?: unknown; keyId?: unknown } | undefined;
        const target = j?.target;
        if (target === 'control') {
          const was = room.control();
          if (was !== 0) {
            room.setControl(0);
            room.logPermission({ perm: 'control', action: 'undo', from: `${CONTROL_WORDS[was]} (level ${was})`, to: `${CONTROL_WORDS[0]} (level 0)`, risk: 'normal', confirmed: 'none', source: 'undo' });
            log('control-set', { level: 0 });
          }
          json(res, 200, { undone: 'control', control: room.control(), permissions: permissionsView() }); return;
        }
        if (target === 'self_name') {
          if (room.selfName()) {
            room.setSelfName(false);
            room.logPermission({ perm: 'self_name', action: 'undo', from: 'allowed', to: 'off', risk: 'normal', confirmed: 'none', source: 'undo' });
            log('self-names-off');
          }
          json(res, 200, { undone: 'self_name', selfName: room.selfName(), permissions: permissionsView() }); return;
        }
        if (target === 'legacy_key') {
          if (keys.legacyAllowed()) {
            keys.setLegacy(false);
            for (const w of [...waiters]) if (w.slot === 'legacy') w.drop();
            room.logPermission({ perm: 'legacy_key', action: 'undo', from: 'allowed (unverified)', to: 'off', risk: 'high', confirmed: 'none', source: 'undo' });
            log('old-key-off'); tell('ais', ais());
          }
          json(res, 200, { undone: 'legacy_key', ais: ais(), permissions: permissionsView() }); return;
        }
        if (target === 'ai_pause') {
          if (!room.paused()) {
            room.setPaused(true);
            const revoked = remote ? remote.revokeAll() : 0;
            claudeApi.abort();
            tell('claudeStream', { who: CLAUDE_API_NAME, done: true, aborted: true });
            room.logPermission({ perm: 'ai_pause', action: 'undo', from: 'open', to: 'paused', risk: 'normal', confirmed: 'none', source: 'undo' });
            log('ai-paused', revoked ? { oauthRevoked: revoked } : {});
          }
          json(res, 200, { undone: 'ai_pause', paused: room.paused(), permissions: permissionsView() }); return;
        }
        if (target === 'ai_revoke') {
          if (typeof j?.keyId !== 'string' || !KEY_ID.test(j.keyId)) { json(res, 400, { error: 'send keyId (16 hex characters)' }); return; }
          const gone = revokeConnection(j.keyId);
          if (!gone) { json(res, 404, { error: 'no such connection' }); return; }
          room.logPermission({ perm: 'ai_revoke', action: 'undo', from: `connected (${gone.name})`, to: 'revoked', risk: 'normal', confirmed: 'none', source: 'undo', detail: gone.name });
          tell('ais', ais());
          json(res, 200, { undone: 'ai_revoke', revoked: gone.id, ais: ais(), permissions: permissionsView() }); return;
        }
        if (target === 'claude_desktop_config') {
          const writes = room.externalWrites();
          if (!writes.length) { json(res, 409, { error: 'Haus has not written Claude Desktop\'s settings file, so there is nothing to undo.' }); return; }
          const results = writes.map(w => undoClaudeDesktop(w.file, w.backup, w.created));
          const bad = results.find(r => !r.ok);
          if (bad) { json(res, 409, { error: bad.error, results }); return; }
          room.clearExternalWrites();
          // Also revoke any Claude Desktop keys so a running Claude Desktop loses access immediately (M1).
          const revokedIds: string[] = [];
          for (const k of keys.list().filter(x => x.kind === 'claude-desktop')) {
            const gone = revokeConnection(k.id);
            if (gone) revokedIds.push(gone.id);
          }
          if (revokedIds.length) tell('ais', ais());
          room.logPermission({ perm: 'claude_desktop_config', action: 'undo', from: 'written', to: revokedIds.length ? 'undone, and its key revoked' : 'reverted', risk: 'high', confirmed: 'none', source: 'undo', detail: writes.map(w => tidy(w.file)).join(', ') });
          log('claude-desktop-undone', { files: results.length, revokedKeys: revokedIds.length });
          json(res, 200, { undone: 'claude_desktop_config', results, revokedKeys: revokedIds, ais: ais(), permissions: permissionsView() }); return;
        }
        if (target === 'all_safe') {
          const changed: string[] = [];
          if (room.control() !== 0) { const was = room.control(); room.setControl(0); changed.push(`from level ${was} to level 0`); log('control-set', { level: 0 }); }
          if (room.selfName()) { room.setSelfName(false); changed.push('AIs choosing their own names: off'); log('self-names-off'); }
          if (room.askClaude()) { setAskClaude(false, null); changed.push('AIs asking Claude API: off'); }
          if (keys.legacyAllowed()) { keys.setLegacy(false); for (const w of [...waiters]) if (w.slot === 'legacy') w.drop(); changed.push('old shared key off'); log('old-key-off'); tell('ais', ais()); }
          if (changed.length) room.logPermission({ perm: 'control', action: 'undo', from: changed.join('; '), to: 'level 0, AIs do not choose their own names or ask Claude API, old shared key off', risk: 'normal', confirmed: 'none', source: 'undo' });
          json(res, 200, { undone: 'all_safe', changed, control: room.control(), selfName: room.selfName(), ais: ais(), permissions: permissionsView() }); return;
        }
        json(res, 400, { error: 'target is control, self_name, legacy_key, ai_pause, ai_revoke, claude_desktop_config, or all_safe' }); return;
      }
      if (req.method === 'GET' && path === '/api/events') {
        // The cap is checked before any header goes out (found by test/claims: the 21st page used to get a 200 that was then cut).
        if (streams.size >= LIMITS.streams) { json(res, 429, { error: 'too many open Haus pages; close some' }); return; }
        res.writeHead(200, { ...base, 'Content-Type': 'text/event-stream', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
        res.write(': open\n\n'); streams.add(res); streamSessions.set(res, cur.id);
        let closed = false;
        const drop = () => { if (closed) return; closed = true; clearInterval(ping); streams.delete(res); streamSessions.delete(res); };
        const ping = setInterval(() => {
          if (res.writableEnded || res.destroyed) { drop(); return; }
          if (!streamStillSignedIn(res)) { drop(); try { res.end(); } catch { /* ignore */ } return; }
          try { res.write(': ping\n\n'); } catch { drop(); }
        }, 20_000);
        req.on('close', drop);
        res.on('close', drop);
        res.on('error', drop);
        res.on('finish', drop);
        return;
      }
      // Your own copy of the room, as a file.
      if (req.method === 'GET' && path === '/api/export') {
        json(res, 200, { app: 'Haus', version: VERSION, exportedAt: new Date().toISOString(), ...room.export() },
          { 'Content-Disposition': `attachment; filename="haus-room-${new Date().toISOString().slice(0, 10)}.json"` }); return;
      }
      // The friction log as a file of yours: the work list for the next version. JSON, or markdown with ?format=md.
      // What the AIs wrote is framed as data in both (friction.ts). It is a download to this computer, nothing else.
      if (req.method === 'GET' && path === '/api/friction') {
        const md = url.searchParams.get('format') === 'md', day = new Date().toISOString().slice(0, 10), list = room.friction();
        res.writeHead(200, { ...base, 'Content-Type': md ? 'text/markdown; charset=utf-8' : 'application/json', 'Content-Disposition': `attachment; filename="haus-friction-${day}.${md ? 'md' : 'json'}"` })
          .end(md ? frictionMarkdown(list, VERSION) : JSON.stringify(frictionJson(list, VERSION), null, 1)); return;
      }
      // The models Haus tells you about: this computer as Node reads it, each model's card and whether it fits here,
      // one suggestion, and which cards you have read. Nothing is looked up when you ask: the facts are in models.ts.
      if (req.method === 'GET' && path === '/api/models') { json(res, 200, { ...modelsView(), acks: room.modelAcks() }); return; }
      // What helps when something is broken: version, system, counts and the event log. Never what anyone wrote.
      if (req.method === 'GET' && path === '/api/diagnostics') {
        const ca = claudeApi.status();
        json(res, 200, { version: VERSION, system: `${platform()} ${release()} ${arch()}`, node: process.versions.node, run: isExe() ? 'Haus.exe' : 'dev run',
          port, dataDir: tidy(opts.dir ?? dataDir()), paused: room.paused(), ai: lastAi ? { who: lastAi.who, secondsAgo: Math.round((Date.now() - lastAi.at) / 1000) } : null,
          connections: keys.list().length, oldKey: keys.legacyAllowed() ? (lastLegacy ? 'allowed, used this run' : 'allowed, not used this run') : 'off',
          claudeApi: ca.configured ? { source: ca.source, enabled: ca.enabled, model: ca.model, spentTodayCents: ca.spentTodayCents, dailyCapCents: ca.dailyCapCents } : null,
          counts: room.counts(), board: room.board(), browsersOpen: streams.size, changes: room.lastChange(), control: room.control(), selfName: room.selfName(), namesRetired: keys.gone().length,
          protection: room.protection(), sealNotices: [...new Set([...room.sealNotices(), ...keys.sealNotices()])],
          idlePolicy: room.idlePolicy(), idleUsage: room.idleUsage(), lastPersonAt: room.lastPersonAt(), log: logTail(40) }); return;
      }
      if (req.method === 'POST' && path === '/api/messages') {
        // `to`: one connected AI by name; then no other AI is given the message. `reply_to`: the message it answers.
        const j = b as { text?: unknown; to?: unknown; reply_to?: unknown; refs?: unknown; outside?: unknown } | undefined;
        const to = j && j.to !== undefined && j.to !== null && j.to !== '' ? named(j.to) : undefined;
        const posted = !j ? 'send JSON' : typeof to === 'string' ? to : room.post('you', false, j.text, { to: to?.name, re: j.reply_to, refs: j.refs, outside: j.outside });
        answer(res, posted);
        if (typeof posted !== 'string' && apiOn() && !room.paused() && (!to || typeof to !== 'string' && fold(to.name) === fold(CLAUDE_API_NAME))) {
          if (!claudeApi.inFlight()) answerPerson(); else if (askedBy) personNext.push(posted.id);
        }
        return;
      }
      // Your emoji on a message, or yours taken back. It decides nothing and asks Claude API nothing.
      if (req.method === 'POST' && path === '/api/react') {
        const j = (b && typeof b === 'object' && !Array.isArray(b) ? b : {}) as { message?: unknown; emoji?: unknown; remove?: unknown; clear?: unknown };
        // clear: every reaction of one connection, taken away by you.
        if (j.clear !== undefined) { answer(res, room.clearReactions(j.clear)); return; }
        answer(res, room.react('you', false, j.message, j.emoji, { remove: j.remove })); return;
      }
      // The name you go by in the room. Yours to set; an AI has no route to it.
      if (req.method === 'POST' && path === '/api/person') {
        const j = b as { name?: unknown } | undefined;
        if (!j || typeof j.name !== 'string') { json(res, 400, { error: 'send name (empty goes back to "the person")' }); return; }
        // Not a name Haus gives an AI app either (Claude, Claude Code, Gemini), connected yet or not.
        const bad = Object.values(KINDS).some(k => fold(k) === fold(plain(j.name, 160))) ? 'that name reads as Haus or as one of your AIs; pick another' : room.setPerson(j.name);
        if (bad) { json(res, 400, { error: bad }); return; }
        json(res, 200, { person: room.person() }); return;
      }
      // Your answer to an AI's question: one of its options by number, or null to set it aside. Only this door has it.
      const q = /^\/api\/asks\/([a-f0-9]{12})$/.exec(path);
      if (req.method === 'POST' && q) {
        const j = b as { option?: unknown } | undefined;
        if (!j || !('option' in j)) { json(res, 400, { error: 'say option: its number, or null to set the question aside' }); return; }
        const r = room.answerAsk(q[1], j.option);
        if (typeof r !== 'string') log(r.state === 'answered' ? 'ask-answered' : 'ask-skipped');
        answer(res, r, r === 'no such question' ? 404 : typeof r === 'string' && r.startsWith('already ') ? 409 : 400); return;
      }
      if (req.method === 'POST' && path === '/api/pause') {
        const j = b as { paused?: unknown; source?: unknown } | undefined;
        if (!j || typeof j.paused !== 'boolean') { json(res, 400, { error: 'say paused: true or false' }); return; }
        const was = room.paused();
        if (was && !j.paused && !confirmed('resume')) return;
        room.setPaused(j.paused);
        const revoked = j.paused && remote ? remote.revokeAll() : 0;
        if (j.paused) {
          claudeApi.abort();
          tell('claudeStream', { who: CLAUDE_API_NAME, done: true, aborted: true });
        }
        log(j.paused ? 'ai-paused' : 'ai-resumed', revoked ? { oauthRevoked: revoked } : {});
        if (was !== j.paused) room.logPermission({ perm: 'ai_pause', action: j.paused ? 'revoke' : 'grant', from: was ? 'paused' : 'open', to: j.paused ? 'paused' : 'open', risk: 'normal', confirmed: 'none', source: j.source === 'permissions' ? 'permissions' : 'room' });
        json(res, 200, { paused: room.paused(), ...(room.unsaved() ? { unsaved: true } : {}) }); return;
      }
      if (remote && req.method === 'POST' && path === '/api/remote/rotate-secret') {
        const j = (b && typeof b === 'object' ? b : {}) as { secret?: unknown; currentSecret?: unknown };
        if (j.secret !== undefined && typeof j.secret !== 'string') { json(res, 400, { error: 'secret must be a string' }, NO_STORE); return; }
        if (typeof j.secret === 'string') {
          const trimmed = j.secret.trim();
          if (trimmed.length < 32 || /\s/.test(trimmed)) { json(res, 400, { error: 'adminSecret must be at least 32 non-whitespace characters' }, NO_STORE); return; }
          if (typeof j.currentSecret !== 'string' || !same(j.currentSecret, remote.adminSecret)) {
            json(res, 403, { error: 'setting a custom passphrase requires currentSecret; omit secret to auto-rotate to disk' }, NO_STORE); return;
          }
        }
        try { remote.rotateAdminSecret(j.secret); } catch (e: any) {
          const msg = String(e?.message ?? e);
          json(res, /HAUS_REMOTE_SECRET/.test(msg) ? 409 : 400, { error: msg }, NO_STORE); return;
        }
        const oauthRevoked = remote.revokeAll();
        remoteSessions.clear();
        closeStreamsFor();
        const next = mintRemoteSession();
        log('remote-secret-rotated', oauthRevoked ? { oauthRevoked } : {});
        json(res, 200, { ok: true, rotated: true, csrf: next.csrf, oauthRevoked }, { ...NO_STORE, 'Set-Cookie': remoteCookieHeader(next.id) }); return;
      }
      // How freely your AIs may act: 0 ask me first ... 4 full freedom (everything but the vault). Yours alone to
      // set: no AI route reaches this, and a setup suggestion that names a level changes nothing until you approve it.
      // Safe-by-default (v0.2.12): raising level requires confirm: true; level 3+ requires doubleConfirm: true as well.
      if (req.method === 'POST' && path === '/api/control') {
        const j = b as { level?: unknown; confirm?: unknown; doubleConfirm?: unknown; source?: unknown } | undefined;
        const was = room.control();
        if (j && Number.isInteger(j.level) && (j.level as number) > INSTITUTION_MAX_LEVEL && (j.level as number) <= CONTROL.max && !room.extraOn('high-freedom')) {
          json(res, 403, { error: LEVEL_CAPPED, code: 'EXTRA_OFF', extra: 'high-freedom' }); return;
        }
        if (j && Number.isInteger(j.level) && (j.level as number) > was && (j.level as number) <= CONTROL.max) {
          const lvl = j.level as number;
          if (lvl >= 3 && (j.confirm !== true || j.doubleConfirm !== true)) {
            json(res, 400, { error: `Setting level ${lvl} ("${CONTROL_WORDS[lvl]}") requires double confirmation (confirm: true and doubleConfirm: true).`, needsDoubleConfirm: true }); return;
          }
          if (lvl >= 1 && j.confirm !== true) {
            json(res, 400, { error: `Raising AI freedom to level ${lvl} ("${CONTROL_WORDS[lvl]}") requires confirmation (confirm: true).`, needsConfirm: true }); return;
          }
        }
        if (j && Number.isInteger(j.level) && (j.level as number) > was && !confirmed('level')) return;
        const r = j ? room.setControl(j.level) : 'send JSON';
        if (typeof r === 'string') { json(res, 400, { error: r }); return; }
        log('control-set', { level: r });
        if (was !== r) {
          const src = j?.source === 'first_run' || j?.source === 'permissions' || j?.source === 'room' ? j.source : 'connect';
          room.logPermission({ perm: 'control', action: r > was ? 'grant' : 'revoke', from: `${CONTROL_WORDS[was]} (level ${was})`, to: `${CONTROL_WORDS[r]} (level ${r})`,
            risk: r >= 3 ? 'high' : 'normal', confirmed: r <= was ? 'none' : r >= 3 ? 'double' : 'single', source: src });
        }
        json(res, 200, { control: r, words: CONTROL_WORDS[r], permissions: permissionsView() }); return;
      }
      // May your AIs choose their own names (each once)?
      // The routing table: the person reads it and changes it; Haus only suggests (route.ts).
      if (req.method === 'GET' && path === '/api/routing') { json(res, 200, room.routing()); return; }
      if (req.method === 'POST' && path === '/api/routing') {
        const r = room.setRouting((b as { table?: unknown } | undefined)?.table);
        if (typeof r === 'string') { json(res, 400, { error: r }); return; }
        log('routing-changed', {}); json(res, 200, room.routing()); return;
      }
      // The person clears an AI's taint (round 11): they have looked at what it read and trust it again.
      if (req.method === 'POST' && path === '/api/taint') {
        const j = b as { ai?: unknown; clear?: unknown } | undefined;
        if (!j || typeof j.ai !== 'string' || j.clear !== true) { json(res, 400, { error: 'say ai and clear: true' }); return; }
        if (!room.taintOf(j.ai)) { json(res, 404, { error: 'that AI has no "from outside" warning' }); return; }
        if (!confirmed('taint')) return;
        if (!room.clearTaint(j.ai)) { json(res, 404, { error: 'that AI has no "from outside" warning' }); return; }
        log('taint-cleared', {}); json(res, 200, { taints: room.taints() }); return;
      }
      if (req.method === 'POST' && path === '/api/selfname') {
        const j = b as { allow?: unknown; confirm?: unknown; source?: unknown } | undefined;
        if (!j || typeof j.allow !== 'boolean') { json(res, 400, { error: 'say allow: true or false' }); return; }
        const was = room.selfName();
        if (j.allow && !room.extraOn('self-name')) { json(res, 403, { error: 'Institution mode keeps every AI on the name you gave it. The Haus owner can allow AIs to name themselves under Security, "How Haus runs".', code: 'EXTRA_OFF', extra: 'self-name' }); return; }
        if (j.allow && !was && j.confirm !== true) { json(res, 400, { error: 'Letting AIs name themselves requires confirmation (confirm: true).', needsConfirm: true }); return; }
        if (j.allow && !was && !confirmed('self-name')) return;
        room.setSelfName(j.allow); log(j.allow ? 'self-names-allowed' : 'self-names-off');
        if (was !== j.allow) {
          const src = j.source === 'first_run' || j.source === 'permissions' ? j.source : 'connect';
          room.logPermission({ perm: 'self_name', action: j.allow ? 'grant' : 'revoke', from: was ? 'allowed' : 'off', to: j.allow ? 'allowed' : 'off', risk: 'normal', confirmed: j.allow ? 'single' : 'none', source: src });
        }
        json(res, 200, { selfName: room.selfName(), permissions: permissionsView() }); return;
      }
      // Your AIs folded away under your name, in the room and on the look page. No AI is told.
      if (req.method === 'POST' && path === '/api/fold') {
        const j = b as { hidden?: unknown } | undefined;
        if (!j || typeof j.hidden !== 'boolean') { json(res, 400, { error: 'say hidden: true or false' }); return; }
        room.setAisHidden(j.hidden); json(res, 200, { aisHidden: room.aisHidden() }); return;
      }
      // "I've read this" on a model's card, and the level you limit that model to, if you choose to (null: no limit of
      // its own). Yours alone: an AI has no route to it. A connection already made from that card follows the limit.
      const mo = /^\/api\/models\/([a-z0-9-]{1,40})$/.exec(path);
      if (req.method === 'POST' && mo) {
        const j = b as { read?: unknown; limit?: unknown } | undefined;
        if (!optionById(mo[1])) { json(res, 404, { error: 'no such model' }); return; }
        if (!j || j.read !== true) { json(res, 400, { error: 'say read: true and, if you like, limit: a level from 0 to 3 (null for none)' }); return; }
        // A limit that ends up looser than the card's old one, or than any connection's own limit today, is a raise.
        const had = room.modelAcks()[mo[1]]?.limit;
        const looser = (cur: number | undefined | null) => cur !== undefined && cur !== null && (j.limit === null || (typeof j.limit === 'number' && j.limit > cur));
        if (j.limit !== undefined && (looser(had) || keys.list().some(k => k.model === mo[1] && looser(k.cap))) && !confirmed('model-limit')) return;
        const r = room.ackModel(mo[1], j.limit);
        if (typeof r === 'string') { json(res, 400, { error: r }); return; }
        // A change on the card reaches every connection made from it (raising, with a Home password, asked above).
        if (j.limit !== undefined) { let any = false; for (const k of keys.list()) if (k.model === mo[1]) { keys.setCap(k.id, r.limit ?? null); any = true; } if (any) tell('ais', ais()); }
        log('model-card-read', { model: mo[1], limit: r.limit ?? -1 });
        json(res, 200, { model: mo[1], ...r, acks: room.modelAcks() }); return;
      }
      // You take entries out of the friction log: one ({ remove: its number }) or all ({ clear: true }).
      if (req.method === 'POST' && path === '/api/friction') {
        const j = b as { clear?: unknown; remove?: unknown } | undefined;
        const r = !j ? 'send JSON' : j.clear === true ? room.clearFriction() : j.remove !== undefined ? room.clearFriction(j.remove) : 'say clear: true, or remove: the number of one entry';
        if (typeof r !== 'string') log('friction-cleared', { entries: r });
        answer(res, typeof r === 'string' ? r : { removed: r, friction: room.friction() }, r === 'no such entry' ? 404 : 400); return;
      }
      // You have looked at what Haus signed or added for you: one thing ({ ref: the plan or draft id }) or all
      // ({ all: true }). Until you say so, Haus keeps it whatever else fills up (round 11, M3). Yours alone.
      if (req.method === 'POST' && path === '/api/auto') {
        const j = b as { ref?: unknown; all?: unknown } | undefined;
        const r = !j ? 'send JSON' : j.all === true ? room.seeAuto() : typeof j.ref === 'string' ? room.seeAuto(j.ref) : 'say ref: the id of one plan or draft, or all: true';
        answer(res, typeof r === 'string' ? r : { seen: r.length, auto: room.autoLog(50) }, r === 'no such record' ? 404 : 400); return;
      }
      // A tip retires once its feature was used.
      if (req.method === 'POST' && path === '/api/tips') {
        const j = b as { done?: unknown } | undefined;
        const r = j ? room.tipDone(j.done) : 'send JSON';
        answer(res, typeof r === 'string' ? r : { tips: r }); return;
      }
      // Your answer to a draft card: accept all, pick some, dismiss; or take back what was added for you by default.
      const d = /^\/api\/drafts\/([a-f0-9]{12})$/.exec(path);
      if (req.method === 'POST' && d) {
        const j = b as { accept?: unknown; plan?: unknown; undo?: unknown } | undefined;
        const r = !j ? 'send JSON' : j.undo === true ? room.undoDrafts(d[1]) : room.decideDrafts(d[1], j.accept, j.plan);
        if (typeof r !== 'string') log(j!.undo === true ? 'drafts-undone' : 'drafts-decided');
        answer(res, r, r === 'no such draft' ? 404 : typeof r === 'string' && /^already |nothing was added/.test(r) ? 409 : 400); return;
      }
      // Your answer to your AI's setup suggestion. Approving applies its look and control level.
      if (req.method === 'POST' && path === '/api/setup') {
        const j = b as { approve?: unknown; id?: unknown; reason?: unknown; confirm?: unknown; doubleConfirm?: unknown } | undefined;
        if (!j || typeof j.approve !== 'boolean') { json(res, 400, { error: 'say approve: true or false' }); return; }
        const was = room.control(), pending = room.setup();
        if (j.approve && pending && pending.state === 'waiting' && j.id === pending.id && pending.control > was) {
          if (pending.control >= 3 && (j.confirm !== true || j.doubleConfirm !== true)) {
            json(res, 400, { error: `Approving a setup with level ${pending.control} ("${CONTROL_WORDS[pending.control]}") requires double confirmation (confirm: true and doubleConfirm: true).`, needsDoubleConfirm: true }); return;
          }
          if (pending.control >= 1 && j.confirm !== true) {
            json(res, 400, { error: `Approving a setup that raises AI freedom to level ${pending.control} requires confirmation (confirm: true).`, needsConfirm: true }); return;
          }
        }
        if (j.approve && pending && pending.state === 'waiting' && j.id === pending.id && pending.control > INSTITUTION_MAX_LEVEL && !room.extraOn('high-freedom')) { json(res, 409, { error: LEVEL_CAPPED, code: 'EXTRA_OFF', extra: 'high-freedom' }); return; }
        if (j.approve && pending && pending.state === 'waiting' && j.id === pending.id && pending.control > was && !confirmed('setup-level')) return;
        const r = room.decideSetup(j.approve, j.id, j.reason);
        if (typeof r !== 'string') {
          tell('setup', r);
          if (j.approve) {
            tell('look', look());
            room.logPermission({ perm: 'setup_proposal', action: 'grant', from: `${CONTROL_WORDS[was]} (level ${was})`, to: `${CONTROL_WORDS[r.control]} (level ${r.control})`,
              risk: r.control >= 3 ? 'high' : 'normal', confirmed: r.control <= was ? 'none' : r.control >= 3 ? 'double' : 'single', source: 'setup_proposal', detail: `by ${r.by}` });
          }
          log(j.approve ? 'setup-approved' : 'setup-declined');
        }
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
      // Your Connect actions. Each makes (or reuses) the key of that one connection; only this door can.
      const made = (m: { key: AiKey; made: boolean }, src: 'connect' | 'first_run' = 'connect') => {
        if (m.made) {
          log('key-made', { kind: m.key.kind, id: m.key.id });
          room.logPermission({ perm: 'ai_connect', action: 'grant', from: 'not connected', to: `connected (${m.key.name})`, risk: 'normal', confirmed: 'single', source: src, detail: m.key.kind });
          tell('ais', ais());
        }
        return m.key;
      };
      // A Connect action that names the model card it comes from (the page always does): refused until you have read
      // that card. The connection then remembers its card and takes the limit you chose on it, if you chose one.
      // Round 11 (Low e): a Connect action that names no card is held to the card of its kind (Claude's for the two
      // Claude apps, Gemini's, "a model Haus does not list" for any other), so leaving the name out skips nothing.
      const cardOf = (model: unknown, kind?: unknown): string | undefined => {
        const card = model === undefined || model === null ? KIND_CARD[String(kind)] : model;
        return typeof card === 'string' && optionById(card) && room.modelAcks()[card] ? undefined : CARD_FIRST;
      };
      const fromCard = (k: AiKey, model: unknown): AiKey => {
        if (typeof model !== 'string') return k;
        // The card's limit only ever tightens a connection: it never lifts a lower limit the connection already has.
        const limit = room.modelAcks()[model]?.limit, own = k.cap;
        const cap = typeof limit === 'number' ? (typeof own === 'number' ? Math.min(own, limit) : limit) : (own ?? null);
        const r = keys.setCap(k.id, cap, model);
        if (typeof r !== 'string') tell('ais', ais());
        return typeof r === 'string' ? k : r;
      };
      // Writes the one entry mcpServers.haus into Claude Desktop's settings (outside Haus's data folder).
      // Safe-by-default (v0.2.12): requires double confirmation because it writes files outside Haus's data folder.
      if (req.method === 'POST' && path === '/api/connect/claude-desktop') {
        const j = b as { model?: unknown; confirm?: unknown; doubleConfirm?: unknown; source?: unknown } | undefined;
        const unread = cardOf(j?.model, 'claude-desktop');
        if (unread) { json(res, 409, { error: unread }); return; }
        if (j?.confirm !== true || j?.doubleConfirm !== true) {
          json(res, 400, { error: 'Writing Claude Desktop\'s settings file outside Haus\'s data folder requires double confirmation (confirm: true and doubleConfirm: true).', needsDoubleConfirm: true, targets: (opts.claudeConfigs ?? claudeDesktopConfigs()).map(tidy) }); return;
        }
        if (!room.homeChoiceMade()) { json(res, 409, { error: HOME_CHOICE, code: 'HOME_CHOICE' }); return; }
        const m = keys.mint('claude-desktop');
        if (typeof m === 'string') { json(res, 409, { error: m }); return; }
        const entry = connectInfo(opts.exePath, fromCard(made(m, j.source === 'first_run' ? 'first_run' : 'connect'), j.model).key).desktop.mcpServers.haus;
        const results = (opts.claudeConfigs ?? claudeDesktopConfigs()).map(f => addToClaudeDesktop(f, entry));
        const bad = results.find(r => !r.ok);
        const written = results.filter(r => r.ok && !r.unchanged) as { ok: true; file: string; created: boolean; unchanged: boolean; backup?: string }[];
        if (written.length) {
          const now = Date.now();
          room.recordExternalWrites(written.map(w => ({ file: w.file, ...(w.backup ? { backup: w.backup } : {}), created: w.created, at: now })));
          room.logPermission({ perm: 'claude_desktop_config', action: 'grant', from: 'not in its settings', to: 'Haus added to its settings', risk: 'high', confirmed: 'double', source: j.source === 'first_run' ? 'first_run' : 'connect', detail: written.map(w => tidy(w.file)).join(', ') });
        }
        log('connect-claude-desktop', { ok: !bad, files: results.length, created: results.some(r => r.ok && r.created) });
        json(res, bad ? 409 : 200, bad ? { error: bad.error, file: bad.file, results } : { ok: true, results, permissions: permissionsView() }); return;
      }
      // What to paste or run for one connection: Claude Desktop by hand, Claude Code, Gemini, or another AI app you name.
      // The answer holds that connection's key, so it is given only here, to you, when you ask for it.
      if (req.method === 'POST' && path === '/api/connect/show') {
        const j = b as { kind?: unknown; name?: unknown; model?: unknown } | undefined;
        if (j && j.kind !== 'other' && !Object.hasOwn(KINDS, String(j.kind))) { json(res, 400, { error: 'no such kind of connection' }); return; }
        const unread = cardOf(j?.model, j?.kind);
        if (unread) { json(res, 409, { error: unread }); return; }
        if (!room.homeChoiceMade()) { json(res, 409, { error: HOME_CHOICE, code: 'HOME_CHOICE' }); return; }
        const m = !j ? 'send JSON' : j.kind === 'other' && typeof j.name === 'string' && room.person() !== 'the person' && skel(j.name) === skel(room.person()) ? 'that is the name you go by in the room yourself; pick another for this AI' : keys.mint(j.kind, j.name);
        if (typeof m === 'string') { json(res, / at most\. Revoke|never gives a name out twice/.test(m) ? 409 : 400, { error: m }); return; }
        const k = fromCard(made(m), j!.model);
        // reused: these are the settings, and the key, of an AI already connected (outside review, Low): the page says
        // so, since an app set up with them speaks as that AI.
        json(res, 200, { ai: { id: k.id, name: k.name, kind: k.kind, ...(k.cap !== undefined ? { cap: k.cap } : {}) }, reused: !m.made, ...connectInfo(opts.exePath, k.key) }); return;
      }
      // Direct Claude API (session-only key in memory or preloaded via env/file/stdin; starts OFF by default).
      // Browser-only: no /ai/* route can read, set, configure, clear or toggle Claude API. One can ask it for an answer
      // (/ai/claude, v0.4.3), only while the person allows that here.
      // v0.4.3: the notes page of Claude (API), from the person's side: change it, keep or drop a change that waits, go back,
      // let other AIs read it, or forget it with every earlier version. It works while the add-on is off too.
      if (req.method === 'POST' && path === '/api/notes/claude') {
        const j = b as { text?: unknown; do?: unknown; at?: unknown; held?: unknown } | undefined;
        // Taking the "from outside" mark off asks for the Home password when there is one, like an AI's own warning.
        if (j && typeof j === 'object' && j.do === 'trust' && !confirmed('taint')) return;
        const r = j && typeof j === 'object' ? room.editPage(CLAUDE_API_NAME, { text: j.text, do: j.do, held: j.held }, j.at) : 'send JSON';
        if (typeof r !== 'string') log('claude-page', { by: 'you', what: typeof j!.do === 'string' ? j!.do : 'save' });
        answer(res, typeof r === 'string' ? r : room.pageView(r), typeof r === 'string' && r.startsWith('the page changed') ? 409 : 400); return;
      }
      if (req.method === 'POST' && path === '/api/claude/asking') {
        const j = b as { allow?: unknown; confirm?: unknown } | undefined;
        if (!j || typeof j.allow !== 'boolean') { json(res, 400, { error: 'say allow: true or false' }); return; }
        const was = room.askClaude();
        if (j.allow && !was && j.confirm !== true) { json(res, 400, { error: 'Letting AIs ask Claude API spends your API credit, so it requires confirmation (confirm: true).', needsConfirm: true }); return; }
        if (j.allow && !was && !confirmed('ask-claude')) return;
        setAskClaude(j.allow, 'permissions');
        json(res, 200, { askClaude: room.askClaude(), permissions: permissionsView() }); return;
      }
      if (req.method === 'GET' && path === '/api/claude') { json(res, 200, claudeApi.status()); return; }
      if (req.method === 'POST' && path === '/api/claude/config') {
        if (!b || typeof b !== 'object' || Array.isArray(b)) { json(res, 400, { error: 'send JSON' }); return; }
        const j = b as { apiKey?: unknown; clearKey?: unknown; enabled?: unknown; model?: unknown; dailyCapCents?: unknown; maxOutputTokens?: unknown };
        if (j.apiKey !== undefined && j.clearKey === true) { json(res, 400, { error: 'send apiKey or clearKey, not both' }); return; }
        if (j.enabled !== undefined && typeof j.enabled !== 'boolean') { json(res, 400, { error: 'enabled must be true or false' }); return; }
        if (j.clearKey === true && j.enabled === true) { json(res, 400, { error: 'cannot enable Claude API while clearing its key' }); return; }
        const willHaveKey = j.clearKey === true ? false : j.apiKey !== undefined ? true : claudeApi.configured();
        const wantEnable = j.enabled === true || (j.apiKey !== undefined && j.enabled !== false);
        if (j.apiKey !== undefined || j.enabled === true) {
          const unread = cardOf('claude', 'claude-desktop');
          if (unread) { json(res, 409, { error: unread }); return; }
        }
        if ((j.apiKey !== undefined || j.enabled === true) && !room.homeChoiceMade()) { json(res, 409, { error: HOME_CHOICE, code: 'HOME_CHOICE' }); return; }
        if (j.apiKey !== undefined && !validateApiKey(j.apiKey)) {
          json(res, 400, { error: 'An API key is 8 to 512 plain letters, digits and symbols, with no spaces or line breaks.' }); return;
        }
        if (wantEnable && !willHaveKey) {
          json(res, 400, { error: 'Set an Anthropic API key before turning Claude API on.' }); return;
        }
        // Spending the person's money (round-2 review): turning the API back on with the key already held, or a higher
        // daily cap, asks for the Home password. Pasting a key is not asked: a program can't read the person's key.
        { const st = claudeApi.status(); const capUp = typeof j.dailyCapCents === 'number' && j.dailyCapCents > st.dailyCapCents;
          if (((j.enabled === true && j.apiKey === undefined && !st.enabled) || capUp) && !confirmed('claude-api')) return; }
        if (j.model !== undefined || j.dailyCapCents !== undefined || j.maxOutputTokens !== undefined) {
          const cfgErr = claudeApi.configure({ model: j.model, dailyCapCents: j.dailyCapCents, maxOutputTokens: j.maxOutputTokens });
          if (cfgErr) { json(res, /wait for the current/.test(cfgErr) ? 409 : 400, { error: cfgErr }); return; }
        }
        if (j.dailyCapCents !== undefined) room.setClaudeUse({ cap: claudeApi.status().dailyCapCents });
        const prevFp = claudeApi.keyFingerprint();
        if (j.apiKey !== undefined) {
          const keyErr = claudeApi.setKey(j.apiKey, 'session');
          if (keyErr) { json(res, 400, { error: keyErr }); return; }
          opts.onClaudeKeyGone?.();
          const enErr = claudeApi.setEnabled(j.enabled !== false);
          if (enErr) { json(res, 400, { error: enErr }); return; }
        } else if (j.clearKey === true) {
          claudeApi.clearKey(); opts.onClaudeKeyGone?.();
        } else if (j.enabled !== undefined) {
          const enErr = claudeApi.setEnabled(j.enabled);
          if (enErr) { json(res, 400, { error: enErr }); return; }
        }
        // Turned off in Home stays off after a restart, also when Haus is started with a key and told to turn it on.
        if (j.enabled !== undefined || j.apiKey !== undefined || j.clearKey === true) room.setClaudeUse({ off: claudeApi.enabled() ? undefined : true });
        if (prevFp && prevFp !== claudeApi.keyFingerprint()) {
          room.revokeMask(prevFp);
          tell('masks', masksView());
        }
        const st = claudeApi.status();
        log('claude-api-config', { configured: st.configured, enabled: st.enabled, source: st.source, model: st.model, dailyCapCents: st.dailyCapCents });
        tell('claudeApi', st);
        json(res, 200, st); return;
      }
      // Start Claude clean: from here on it isn't sent what came before. Takes no mark off, so it needs no password.
      if (req.method === 'POST' && path === '/api/claude/clean') {
        if (claudeApi.inFlight()) { json(res, 409, { error: 'Claude is answering. Wait for it to finish, then press again.' }); return; }
        // Every open marked task of Claude's or left by it, also those further down than one answer is given.
        const more = claudeMore(undefined), marked = room.tasks().filter(t => t.taint && t.status !== 'done' && (t.owner === CLAUDE_API_NAME || (t.by === CLAUDE_API_NAME && t.owner === 'you'))).map(t => `task ${t.id}`);
        const m = room.startClaudeClean(CLAUDE_API_NAME, [...(more.page?.outside ? ['its notes page'] : []), ...marked]);
        log('claude-clean-start', {}); json(res, 200, m); return;
      }
      if (req.method === 'POST' && path === '/api/claude/ask') {
        if (room.paused()) { json(res, 423, { error: PAUSED, paused: true }); return; }
        if (!claudeApi.configured()) { json(res, 409, { error: 'Add a Claude API key on the Connect AI tab first.' }); return; }
        if (!claudeApi.enabled()) { json(res, 409, { error: 'Claude API is turned off. Turn it on on the Connect AI tab when you want to use it.' }); return; }
        if (!room.homeChoiceMade()) { json(res, 409, { error: HOME_CHOICE, code: 'HOME_CHOICE' }); return; }
        if (claudeApi.inFlight()) { json(res, 429, { error: 'Claude API is already answering a message. Wait a moment.' }); return; }
        const j = (b && typeof b === 'object' && !Array.isArray(b) ? b : {}) as { prompt?: unknown; reply_to?: unknown };
        if (j.prompt !== undefined && j.prompt !== null && typeof j.prompt !== 'string') { json(res, 400, { error: 'prompt must be plain text' }); return; }
        let userMsg: Message | undefined;
        if (typeof j.prompt === 'string' && j.prompt.trim() !== '') {
          const posted = room.post('you', false, j.prompt, { re: j.reply_to });
          if (typeof posted === 'string') { json(res, 400, { error: posted }); return; }
          userMsg = posted;
        }
        const out = await runClaudeReply();
        if (!out.ok) {
          json(res, out.status, {
            error: out.error,
            ...('code' in out && out.code ? { code: out.code } : {}),
            ...('retryable' in out ? { retryable: out.retryable } : {}),
            ...('paused' in out && out.paused ? { paused: true } : {}),
            ...(userMsg ? { userMessage: userMsg } : {}),
            claudeApi: out.claudeApi,
          }); return;
        }
        json(res, 200, { message: out.message, ...(userMsg ? { userMessage: userMsg } : {}), usage: out.usage, claudeApi: out.claudeApi }); return;
      }
      // Revoke a connection: its key is forgotten, a call of its that is waiting is let go, its next request gets 401.
      const kid = /^\/api\/keys\/([a-f0-9]{16})$/.exec(path);
      if (req.method === 'POST' && kid) {
        const j = b as { revoke?: unknown; rename?: unknown; limit?: unknown } | undefined;
        // Limit this one AI's freedom level (0 to 3), or lift the limit (null). Optional for any AI; yours alone to set.
        if (j && j.limit !== undefined) {
          const prev = keys.byId(kid[1])?.cap;
          if (prev !== undefined && (j.limit === null || (typeof j.limit === 'number' && j.limit > prev)) && !confirmed('ai-limit')) return;
          const r = keys.setCap(kid[1], j.limit);
          if (typeof r === 'string') { json(res, r === 'no such connection' ? 404 : 400, { error: r }); return; }
          room.logPermission({ perm: 'ai_limit', action: 'change', from: prev === undefined ? 'no limit' : `at most level ${prev}`, to: r.cap === undefined ? 'no limit' : `at most level ${r.cap}`, risk: 'normal', confirmed: 'none', source: (j as { source?: unknown }).source === 'permissions' ? 'permissions' : 'connect', detail: r.name });
          log('ai-limit-set', { id: r.id, limit: r.cap ?? -1 }); tell('ais', ais());
          json(res, 200, { limited: r.id, limit: r.cap ?? null, ais: ais(), permissions: permissionsView() }); return;
        }
        // Rename a connection: yours alone to do once an AI has a name. Everything kept under the old name follows.
        if (j && typeof j.rename === 'string') {
          const r = keys.renameByPerson(kid[1], j.rename, f => (room.person() !== 'the person' && skel(f) === skel(room.person())) || impersonatesOtherCallsign(kid[1], f));
          if (typeof r === 'string') { json(res, r === 'no such connection' ? 404 : /never gives a name out twice/.test(r) ? 409 : 400, { error: r }); return; }
          renamed(r.key.id, r.old, r.key.name, 'person');
          json(res, 200, { renamed: r.key.id, name: r.key.name, formerly: r.old, ais: ais() }); return;
        }
        if (!j || j.revoke !== true) { json(res, 400, { error: 'say revoke: true, rename: the new name, or limit: a level from 0 to 3 (null for none)' }); return; }
        const gone = revokeConnection(kid[1]);
        if (!gone) { json(res, 404, { error: 'no such connection' }); return; }
        room.logPermission({ perm: 'ai_revoke', action: 'revoke', from: `connected (${gone.name})`, to: 'revoked', risk: 'normal', confirmed: 'double', source: 'connect', detail: gone.name });
        tell('ais', ais());
        json(res, 200, { revoked: gone.id, ais: ais(), permissions: permissionsView() }); return;
      }
      // The old shared key (connections made before v0.2.00's keys): OFF by default; turning it on requires double confirmation.
      if (req.method === 'POST' && path === '/api/legacy') {
        const j = b as { allow?: unknown; confirm?: unknown; doubleConfirm?: unknown; source?: unknown } | undefined;
        if (!j || typeof j.allow !== 'boolean') { json(res, 400, { error: 'say allow: true or false' }); return; }
        const was = keys.legacyAllowed();
        // Since v0.3.0 every AI needs its own key and a frozen mask (#28), so the old shared key gets nobody in whatever
        // this says (outside review, 2026-12-17). Home no longer offers to turn it on; the answer says it does nothing.
        if (j.allow && !was && (j.confirm !== true || j.doubleConfirm !== true)) {
          json(res, 400, { error: 'Allowing the old unverified shared key requires double confirmation (confirm: true and doubleConfirm: true).', needsDoubleConfirm: true }); return;
        }
        if (j.allow && !was && !confirmed('legacy-key')) return;
        keys.setLegacy(j.allow);
        if (!j.allow) for (const w of [...waiters]) if (w.slot === 'legacy') w.drop();
        if (was !== j.allow) {
          const src = j.source === 'first_run' || j.source === 'permissions' ? j.source : 'connect';
          room.logPermission({ perm: 'legacy_key', action: j.allow ? 'grant' : 'revoke', from: was ? 'allowed (unverified)' : 'off', to: j.allow ? 'allowed (unverified)' : 'off', risk: 'high', confirmed: j.allow ? 'double' : 'none', source: src });
        }
        log(j.allow ? 'old-key-allowed' : 'old-key-off'); tell('ais', ais());
        json(res, 200, { ais: ais(), permissions: permissionsView(), ...(j.allow ? { note: 'This has no effect: every AI needs its own key and a key mark, so the old shared key no longer works.' } : {}) }); return;
      }
      // The board, from your side: add a task, or change one (close it, reopen it, hand it to someone).
      if (req.method === 'POST' && path === '/api/tasks') {
        const j = b as { title?: unknown; notes?: unknown; owner?: unknown; status?: unknown } | undefined;
        const o = j ? ownerFor(j.owner) : 'send JSON';
        answer(res, typeof o === 'string' ? o : room.addTask('you', false, j!.title, { notes: j!.notes, status: j!.status, ...o })); return;
      }
      const t = /^\/api\/tasks\/(\d{1,9})$/.exec(path);
      if (req.method === 'POST' && t) {
        const j = b as { title?: unknown; notes?: unknown; owner?: unknown; status?: unknown; suggestDone?: unknown } | undefined;
        // suggestDone: false is your "not yet" to an AI that thinks your task is done.
        const o = j ? ownerFor(j.owner) : 'send JSON';
        const r = typeof o === 'string' ? o : room.updateTask(Number(t[1]), 'you', false, { title: j!.title, notes: j!.notes, status: j!.status, ...o, ...(j!.suggestDone === false ? { suggestDone: false } : {}) });
        answer(res, r, r === 'no such task' ? 404 : 400); return;
      }
      // Quit Haus: the service stops and its program ends. Only this door has it; an AI can't stop Haus.
      if (req.method === 'POST' && path === '/api/quit') {
        if (!opts.onQuit) { json(res, 501, { error: 'this Haus was not started in a way the page can stop' }); return; }
        log('quit-by-person'); tell('quit', {});
        res.once('finish', () => setImmediate(opts.onQuit!));
        json(res, 200, { quit: true }, { Connection: 'close' }); return;
      }
      const m = /^\/api\/plans\/([a-f0-9]{12})$/.exec(path);
      if (req.method === 'POST' && m) {
        const j = b as { sign?: unknown; reason?: unknown; planHash?: unknown } | undefined;
        if (!j || typeof j.sign !== 'boolean') { json(res, 400, { error: 'say sign: true or false' }); return; }
        if (j.sign && !confirmed('sign')) return;
        const r = room.decide(m[1], j.sign, j.reason, { planHash: typeof j.planHash === 'string' ? j.planHash : undefined });
        if (typeof r !== 'string') log(j.sign ? 'plan-signed' : r.auto ? 'plan-taken-back' : 'plan-declined');
        answer(res, r, 409); return;
      }
      json(res, 404, { error: 'no such route' }); return;
    }

    // ---- pages and files ----
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { ...base, Allow: 'GET, HEAD' }).end(); return; }
    if (remote && (path === '/' || path === '/setup') && !activeSession(req)) {
      res.writeHead(302, { ...base, ...NO_STORE, Location: `/remote/login?next=${encodeURIComponent(path)}` }).end(); return;
    }
    const name = ASSETS[path];
    if (!name) { res.writeHead(404, base).end('not here'); return; }
    let text: string;
    try { text = asset(name); } catch { res.writeHead(500, base).end(); return; }
    const headers: Record<string, string> = { ...base, 'Content-Type': TYPES[name.split('.').pop()!] ?? 'text/plain' };
    text = freshNames(text, name, tag);
    if (!remote && (path === '/' || path === '/setup')) {
      const t = url.searchParams.get('t') ?? '';
      // Accept a valid 256-bit ?t= regardless of Sec-Fetch-Site (#39): file:// -> http://127.0.0.1 sends Sec-Fetch-Site: cross-site in real browsers.
      // It must be a visit, not a request made by a script (address.ts).
      // Redirect with #s=<localToken> (#43) so the page stores a port-scoped token in localStorage; cookie alone is useless to other 127.0.0.1 ports.
      if (t && same(t, launchSecret) && (opts.plainAddressForTests || isVisit(req.headers))) {
        spendLaunch();
        res.writeHead(200, {
          ...base,
          ...NO_STORE, ...DROP_CACHE,
          'Content-Type': 'text/html; charset=utf-8',
          'Set-Cookie': `haus=${localSession}; HttpOnly; SameSite=Strict; Path=/`,
        }).end(
          `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${path}?h=${tag}#s=${localToken}"><title>Opening Haus…</title>`
          + `<body><p>Opening Haus…</p></body>`
        );
        return;
      }
      if (!activeSession(req)) {
        res.writeHead(401, { ...base, ...NO_STORE, ...DROP_CACHE, 'Content-Type': 'text/html; charset=utf-8' }).end(
          '<!doctype html><meta charset="utf-8"><title>Haus</title>'
          + '<body><p>Start Haus again to open your Home. If Home is open in another window, that window closes its session when you do.</p></body>'
        );
        return;
      }
    }
    res.writeHead(200, headers).end(req.method === 'HEAD' ? undefined : text);
  };

  /** Does this request of the person's only take something away from the AIs, or close Haus? */
  const stricter = (path: string, b: unknown): boolean => {
    const j = (b && typeof b === 'object' && !Array.isArray(b) ? b : {}) as Record<string, unknown>, atMost = (v: unknown, now: number | undefined) => typeof v === 'number' && (now === undefined || v <= now);
    if (['/api/lock', '/api/locked/lock', '/api/quit', '/api/permissions/undo'].includes(path)) return true;
    if (path === '/api/pause') return j.paused === true;
    if (path === '/api/control') return atMost(j.level, room.control());
    if (path === '/api/idle-policy') { const p = room.idlePolicy(); return j.resetAll === undefined && j.resetAiKeyId === undefined && atMost(j.timeoutMinutes ?? p.timeoutMinutes, p.timeoutMinutes) && atMost(j.maxCalls ?? p.maxCalls, p.maxCalls); }
    if (['/api/selfname', '/api/claude/asking', '/api/legacy'].includes(path)) return j.allow === false;
    if (path === '/api/extras') return j.on === false;
    if (path === '/api/mode') return j.mode === 'institution';
    if (path === '/api/claude/config') return Object.keys(j).every(k => (k === 'enabled' && j.enabled === false) || (k === 'clearKey' && j.clearKey === true));
    if (/^\/api\/plans\/[a-f0-9]{12}$/.test(path)) return j.sign === false;
    const id = /^\/api\/keys\/([a-f0-9]{16})$/.exec(path)?.[1];
    return !!id && j.rename === undefined && (j.limit === undefined ? j.revoke === true : atMost(j.limit, keys.byId(id)?.cap));
  };

  const server = createServer((req, res) => {
    handle(req, res).finally(() => { room.holding = keys.holding = false; }).catch((e: unknown) => {
      log('server-error', { error: String((e as Error)?.message ?? e).slice(0, 120) });
      // Home password (#68): a request still running when Home locked meets a closed key; nothing was written.
      const closed = e instanceof SealedStoreError && e.code === 'KEY_CLOSED';
      try { if (!res.headersSent) json(res, closed ? 423 : 500, closed ? { error: 'Home locked while this was being done, so it may not have finished. Unlock Home and check it.', code: 'home-locked' } : { error: 'Something went wrong in Haus. Try again. If it keeps happening, open the Help tab and press "Show diagnostics".' }); else res.end(); } catch { /* the connection is gone */ }
    });
  });

  // Getters: the launch secret, cookie and session token change when they are spent or renewed.
  const hausServer = (): HausServer => ({ server, homeUrl: at.url, room, keys, claudeApi, port, keyInfo, ...(remote ? { remote } : {}), close: closeHome, renewLaunch,
    get launchSecret() { return launchSecret; }, get localToken() { return localToken; }, get localSession() { return localSession; } });
  const closeHome = () => new Promise<void>(r => {
    closing = true;
    locked.lock('quit');
    claudeApi.abort();
    for (const w of [...waiters]) w.stop(); for (const s of streams) s.end();
    flushOnExit(); process.off('exit', flushOnExit);          // read marks still waiting are written now
    server.closeAllConnections?.(); server.close(() => r());
  });
  if (opts.listen === false) {
    // Behind the lock gate (homelock.ts): the gate listens and passes requests in; closing ends only what Home holds.
    return Promise.resolve(hausServer());
  }
  if (!remote) return listenHere(server, port).then(hausServer, (e) => { process.off('exit', flushOnExit); throw e; });
  return new Promise((resolve, reject) => {
    server.once('error', (e) => { process.off('exit', flushOnExit); reject(e); });
    server.listen(port, remote.bind, () => resolve(hausServer()));
  });
}

/** What the "Connect AI" panel shows for one connection: the command your own Claude Code / Claude Desktop runs
 *  to reach Home, carrying that connection's key as HAUS_AI_KEY. */
export function connectInfo(exePath?: string, key?: string) {
  // A console twin next to Haus.exe (haus-mcp.exe, the same program) is what AI apps start, when it is there.
  const twin = exePath ? join(dirname(exePath), process.platform === 'win32' ? 'haus-mcp.exe' : 'haus-mcp') : '';
  const exe = twin && existsSync(twin) ? twin : exePath || process.execPath;
  // A dev run names Haus's own entry script (next to this file), whichever script started the service.
  let script = process.argv[1];
  try { script = fileURLToPath(new URL('./main.js', import.meta.url)); } catch { /* one bundled file: it is the entry */ }
  const args = exePath || isExe() ? ['--mcp'] : [script, '--mcp'];
  // A Home opened on its own folder or port (tests, a second Home) hands the same ones to the tool.
  const env: Record<string, string> = {};
  if (key) env.HAUS_AI_KEY = key;
  for (const k of ['HAUS_HOME', 'HAUS_PORT']) if (process.env[k]) env[k] = process.env[k]!;
  const entry: McpEntry = { command: exe, args, ...(Object.keys(env).length ? { env } : {}) };
  const q = (a: string) => /^[\w:\\/.=-]+$/.test(a) ? a : `"${a.replace(/"/g, '\\"')}"`;
  return {
    desktop: { mcpServers: { haus: entry } },
    // `--transport stdio` stands between --env and the name on purpose: --env takes several pairs, and a name right
    // after it is read as one more pair and refused (Claude Code docs, code.claude.com/docs/en/mcp, read 2026-12-22).
    code: `claude mcp add ${Object.entries(env).map(([k, v]) => `--env ${q(`${k}=${v}`)} `).join('')}--transport stdio haus -- ${[exe, ...args].map(q).join(' ')}`,
    // Antigravity CLI: `agy mcp add [flags] <name> <commandOrUrl> [args...]`, -e KEY=value for each variable
    // (antigravity.google/docs/cli/mcp, read 2026-12-22). The older Gemini CLI has the same shape under `gemini`
    // (geminicli.com/docs/tools/mcp-server, read 2026-12-22); its page says Antigravity CLI replaced it on 2026-06-18.
    agy: `agy mcp add ${Object.entries(env).map(([k, v]) => `-e ${q(`${k}=${v}`)} `).join('')}haus -- ${[exe, ...args].map(q).join(' ')}`,
  };
}
export const isExe = () => !!sea;
