// Home password (#68): the lock gate in front of Home. It owns the address (127.0.0.1:4317, or the Remote Mode bind)
// and passes every request to Home while Home is open. With a Home password set, Haus starts locked: Home is not
// running, the install key is not open, and room.json, ai-keys.json and patina-secret stay sealed on disk. Until the
// person unlocks:
//   - the lock page and the unlock answer only on this computer (loopback peer, local Host, no forwarded headers),
//     with the same per-start launch secret, cookie, session token and Origin check as Home (#29, #43)
//   - every AI route (/ai/*, /mcp, OAuth) answers 423 "Haus is locked"; the keyless hello still proves this is the
//     person's Haus (Haus.exe's second start and the app window use it; it carries no secret)
//   - in Remote Mode, everything through the tunnel answers 423
// "Lock now" and auto-lock (no activity from the person for the chosen minutes) close Home the way Quit does (AI
// waits ended, read marks written), then zero-fill the install key. JavaScript can't promise no other copy of a
// secret is left in memory; Haus never says it does.
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { startServer, asset, freshTag, freshNames, stillHere, DROP_CACHE, MAX_BODY, type HausServer, type ServerOptions } from './server.js';
import { RemoteGate, isLoopbackIp, NO_STORE, type RemoteOptions } from './remote.js';
import { CSP } from './safe.js';
import { homeAddress, fixedHosts, oldAddress, newLabel, listenHere, isVisit, NOT_HERE, DROP_ALL } from './address.js';
import { helloProof, NONCE, HOME_LOCKED, HOME_LOCKED_CODE } from './hello.js';
export { HOME_LOCKED, HOME_LOCKED_CODE };
import { aiToken } from './store.js';
import { openInstallKey, hasHomePassword, hasRecoveryKey, unlockWithPassword, resetHomePasswordWithRecovery, SealedStoreError, type OpenedInstallKey } from './seal.js';
import { PasswordTries } from './tries.js';
import { log } from './log.js';

/** What a page through the Remote Mode tunnel shows while Home is locked. */
export const LOCKED_REMOTE = 'Haus is locked. The person unlocks it on the computer it runs on.';
export const AUTO_LOCK_TICK_MS = 15_000;

export interface GateOptions {
  port: number;
  dir: string;
  /** Home's own options (listen, keyInfo, onLock, onQuit, remote and remoteGate are set by the gate) */
  serverOpts?: Omit<ServerOptions, 'port' | 'dir' | 'listen' | 'keyInfo' | 'onLock' | 'onQuit' | 'remote' | 'remoteGate' | 'passwordTries' | 'label' | 'plainAddressForTests'>;
  remote?: RemoteOptions;
  /** Quit Haus, from Home or from the lock page */
  onQuit?: () => void;
  /** the launch secret open-home.html should carry now (null: no launch file, Remote Mode while Home is open), and Home's address */
  onLaunch?: (secret: string | null, homeUrl: string) => void;
  /** TESTS ONLY: as ServerOptions.plainAddressForTests */
  plainAddressForTests?: boolean;
  /** tests: how often auto-lock is checked */
  tickMs?: number;
  /** tests: the clock */
  now?: () => number;
}

export interface HomeGate {
  server: Server;
  port: number;
  /** where Home and the lock page are, ending in a slash: the same for the whole run (address.ts) */
  homeUrl: string;
  /** Home while it is open; null while locked */
  home(): HausServer | null;
  locked(): boolean;
  /** the launch secret in use now (lock page or Home) */
  launchSecret(): string;
  lock(reason: string): Promise<boolean>;
  close(): Promise<void>;
}

const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
function readJson(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  return new Promise((resolve) => {
    if (Number(req.headers['content-length']) > MAX_BODY || !/^application\/json\b/.test(String(req.headers['content-type'] ?? ''))) { req.resume(); resolve(null); return; }
    const parts: Buffer[] = []; let n = 0, over = false;
    req.on('data', (c: Buffer) => { n += c.length; if (n > MAX_BODY) { over = true; parts.length = 0; } else if (!over) parts.push(c); });
    req.on('end', () => { if (over) { resolve(null); return; } try { const v = JSON.parse(Buffer.concat(parts).toString('utf8')); resolve(v && typeof v === 'object' ? v : null); } catch { resolve(null); } });
    req.on('error', () => resolve(null));
  });
}

export async function openHomeGate(o: GateOptions): Promise<HomeGate> {
  const { port, dir } = o;
  const label = o.remote || o.plainAddressForTests ? null : newLabel();
  const at = homeAddress(port, label);
  const now = o.now ?? Date.now;
  const remoteGate = o.remote ? new RemoteGate(o.remote) : null;
  const tries = new PasswordTries(now);
  const fresh = () => randomBytes(32).toString('hex');
  let home: HausServer | null = null;
  let unlockedAt = 0;
  let lockSecret = fresh(), lockSession = fresh(), lockToken = fresh();
  let quitting = false;
  const tag = freshTag();
  // open-home.html is only written once this program holds the address: a second start that fails to listen must
  // never overwrite the running Haus's launch file with a secret nothing answers to.
  let listening = false;
  const launch = (secret: string | null) => { if (listening) o.onLaunch?.(secret, at.url); };

  const base = { 'Content-Security-Policy': CSP + "; frame-ancestors 'none'", 'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cache-Control': 'no-store' };
  const json = (res: ServerResponse, code: number, v: unknown) => { res.writeHead(code, { ...base, ...NO_STORE, 'Content-Type': 'application/json' }).end(JSON.stringify(v)); };
  const door = fixedHosts(port);

  const quit = () => { if (quitting) return; quitting = true; o.onQuit?.(); };

  // A key Haus was started with is for the first Home: once Home removes, replaces or drops it, unlocking never brings it back.
  let claudeStart = o.serverOpts?.claudeApi;
  // What the person made stricter while the disk was full, when Home closed for a lock before it could be saved.
  let held: { room: string | null; keys: string | null } | null = null;
  const openHome = async (keyInfo: OpenedInstallKey): Promise<HausServer> => {
    let h0: HausServer | null = null;
    const h = h0 = await startServer({
      ...(o.serverOpts ?? {}), ...(claudeStart ? { claudeApi: claudeStart } : {}), onClaudeKeyGone: () => { if (claudeStart) claudeStart = { ...claudeStart, apiKey: null, envKey: null, enabled: false }; }, port, dir, listen: false, ...(label ? { label } : {}), ...(o.plainAddressForTests ? { plainAddressForTests: true } : {}), keyInfo, passwordTries: tries,
      ...(held ? { held } : {}),
      ...(remoteGate ? { remoteGate, remote: o.remote } : {}),
      onLock: () => { void lock('person'); },
      onLaunch: (secret) => { if (home === h0) launch(remoteGate ? null : secret); },
      ...(o.onQuit ? { onQuit: quit } : {}),
    });
    home = h; held = null;
    unlockedAt = now();
    launch(remoteGate ? null : h.launchSecret);
    return h;
  };

  const lock = async (reason: string): Promise<boolean> => {
    const h = home;
    // The open Home's own knowledge counts, not only the file: renaming master.key.password can't stop a lock (round 4).
    if (!h || !(h.room.homePasswordOn() || hasHomePassword(dir))) return false;
    home = null;                                                     // from here on every request meets the lock page
    // A browser that had Home open may open the lock page with what it already holds (its cookie and session token),
    // so a tab left open shows the lock page instead of "start Haus again". In Remote Mode only this computer can.
    lockSession = remoteGate ? fresh() : h.localSession;
    lockToken = remoteGate ? fresh() : h.localToken;
    lockSecret = fresh();
    launch(lockSecret);
    try { await h.close(); } finally { held = h.room.unsaved() || h.keys.unsaved ? { room: h.room.held(), keys: h.keys.held() } : null; h.keyInfo.imk.fill(0); }
    log('home-locked', { reason });
    return true;
  };

  const lockPage = async (req: IncomingMessage, res: ServerResponse) => {
    const host = String(req.headers.host ?? '');
    const peerLoopback = isLoopbackIp(req.socket.remoteAddress);
    const hasForwarded = !!(req.headers['x-forwarded-for'] || req.headers['x-forwarded-host'] || req.headers.forwarded || req.headers['x-real-ip'] || req.headers['cf-connecting-ip']);
    const isLocalHost = door.includes(host) || at.hosts.includes(host);
    if (at.own && oldAddress(host, port) && !isLocalHost) { res.writeHead(401, { ...base, ...NO_STORE, 'Content-Type': 'text/html; charset=utf-8' }).end(NOT_HERE); return; }
    if (!isLocalHost && !(remoteGate && host === remoteGate.publicHost)) { res.writeHead(421, base).end('wrong host'); return; }
    const here = isLocalHost && peerLoopback && !hasForwarded;      // this computer, not through a tunnel or proxy
    const url = new URL(req.url ?? '/', `http://${host}`);
    const path = url.pathname;
    // As in Home (server.ts): the fixed address has the tools' door only, and the lock page is at Home's own address only.
    if (at.own) {
      const atDoor = door.includes(host), forTools = path.startsWith('/ai/') || path === '/launch/renew';
      if (atDoor && !forTools) { res.writeHead(401, { ...base, ...NO_STORE, ...DROP_ALL, 'Content-Type': 'text/html; charset=utf-8' }).end(NOT_HERE); return; }
      if (!atDoor && forTools) { json(res, 404, { error: 'not found' }); return; }
    }
    // Open the lock page again (Haus.exe's second start, the app window): as Home's /launch/renew (server.ts).
    if (path === '/launch/renew') {
      const auth = String(req.headers.authorization ?? ''), bearer = auth.startsWith('Bearer ') ? auth.slice(7) : '';
      if (!here || req.method !== 'POST' || req.headers.origin !== undefined || !bearer || !same(bearer, aiToken(dir))) { json(res, 404, { error: 'not found' }); return; }
      lockSecret = fresh(); lockSession = fresh(); lockToken = fresh();
      launch(lockSecret);
      log('home-reopened', { locked: true });
      json(res, 200, { ok: true }); return;
    }
    const aiRoute = path.startsWith('/ai/') || path === '/mcp' || path.startsWith('/oauth') || path.startsWith('/.well-known/') || path === '/register' || path === '/authorize' || path === '/token';
    if (aiRoute) {
      const nonce = url.searchParams.get('nonce') ?? '';
      if (here && req.method === 'GET' && path === '/ai/hello' && !url.searchParams.has('key') && NONCE.test(nonce)) {
        json(res, 200, { proof: helloProof(aiToken(dir), port, nonce), locked: true }); return;
      }
      json(res, 423, { error: HOME_LOCKED, code: HOME_LOCKED_CODE }); return;
    }
    if (!here) {
      if (path.startsWith('/api/') || req.method !== 'GET') { json(res, 423, { error: LOCKED_REMOTE, code: HOME_LOCKED_CODE }); return; }
      res.writeHead(423, { ...base, ...NO_STORE, 'Content-Type': 'text/html; charset=utf-8' }).end(`<!doctype html><meta charset="utf-8"><title>Haus is locked</title><body><p>${LOCKED_REMOTE}</p></body>`);
      return;
    }
    const signedIn = String(req.headers.cookie ?? '').split(';').some(part => { const [k, ...v] = part.trim().split('='); return k === 'haus' && same(v.join('='), lockSession); });
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (path === '/api/still' && req.method === 'GET') { stillHere(res, base, url, lockToken, true); return; }
      if (path === '/') {
        const t = url.searchParams.get('t') ?? '';
        if (t && same(t, lockSecret) && (o.plainAddressForTests || isVisit(req.headers))) {
          lockSecret = fresh(); launch(null);                         // single use, as Home's (outside review finding 1)
          res.writeHead(200, { ...base, ...NO_STORE, ...DROP_CACHE, 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': `haus=${lockSession}; HttpOnly; SameSite=Strict; Path=/` }).end(
            `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=/?h=${tag}#s=${lockToken}"><title>Opening Haus…</title><body><p>Opening Haus…</p></body>`);
          return;
        }
        if (!signedIn) {
          res.writeHead(401, { ...base, ...NO_STORE, ...DROP_CACHE, 'Content-Type': 'text/html; charset=utf-8' }).end('<!doctype html><meta charset="utf-8"><title>Haus</title><body><p>Start Haus again to open your Home.</p></body>');
          return;
        }
        res.writeHead(200, { ...base, 'Content-Type': 'text/html; charset=utf-8' }).end(req.method === 'HEAD' ? undefined : freshNames(asset('ui/lock.html'), 'ui/lock.html', tag)); return;
      }
      const files: Record<string, [string, string]> = { '/lock.js': ['ui/lock.js', 'text/javascript; charset=utf-8'], '/still.js': ['ui/still.js', 'text/javascript; charset=utf-8'], '/room.css': ['ui/room.css', 'text/css; charset=utf-8'], '/icon.svg': ['ui/icon.svg', 'image/svg+xml'] };
      if (files[path]) { res.writeHead(200, { ...base, 'Content-Type': files[path][1] }).end(req.method === 'HEAD' ? undefined : freshNames(asset(files[path][0]), files[path][0], tag)); return; }
      if (path.startsWith('/api/') || path === '/setup') { json(res, 423, { error: 'Home is locked.', code: HOME_LOCKED_CODE }); return; }
      json(res, 404, { error: 'not found' }); return;
    }
    if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return; }
    // Every lock-page action: the cookie from the launch secret (or the tab that had Home open), the session token,
    // and an Origin of this very address. Other web pages and other programs without the launch file can't try.
    if (!signedIn || !same(String(req.headers['x-haus-session'] ?? ''), lockToken)) { json(res, 401, { error: 'Start Haus again to open your Home.' }); return; }
    if (!at.origins.includes(String(req.headers.origin ?? ''))) { json(res, 403, { error: 'wrong origin' }); return; }
    if (!path.startsWith('/api/')) { json(res, 404, { error: 'not found' }); return; }
    const b = await readJson(req);
    if (path === '/api/lock-state') { json(res, 200, { locked: true, hasRecoveryKey: hasRecoveryKey(dir), unsaved: held !== null, wait: Math.ceil(tries.wait() / 1000) }); return; }
    if (path === '/api/quit') { json(res, 200, { ok: true }); setImmediate(quit); return; }
    if (path === '/api/unlock' || path === '/api/unlock-recovery') {
      if (!b) { json(res, 400, { error: 'send JSON' }); return; }
      if (home) { json(res, 409, { error: 'Home is already open.', next: '/' }); return; }
      if (path === '/api/unlock' && !(typeof b.password === 'string' && b.password)) { json(res, 400, { error: 'Type your Home password first.', code: 'EMPTY' }); return; }   // v0.3.4: not a wrong try
      const why = tries.begin();
      if (why) { json(res, 429, { error: why, code: 'BACKOFF', wait: Math.ceil(tries.wait() / 1000) }); return; }
      let keyInfo: OpenedInstallKey;
      try {
        keyInfo = path === '/api/unlock'
          ? unlockWithPassword(dir, typeof b.password === 'string' ? b.password : '')
          : resetHomePasswordWithRecovery(dir, typeof b.recoveryKey === 'string' ? b.recoveryKey : '', typeof b.password === 'string' ? b.password : '');
      } catch (e) {
        const code = e instanceof SealedStoreError ? e.code : 'ERROR';
        // A new password that is too short is not a wrong try (and clears nothing); everything else is.
        if (code === 'BAD_PASSWORD') tries.cancel(); else tries.done(false);
        log('unlock-failed', { how: path === '/api/unlock' ? 'password' : 'recovery', code, tries: tries.wrongTries() });
        const status = code === 'WRONG_PASSWORD' || code === 'WRONG_RECOVERY_KEY' || code === 'BAD_RECOVERY_KEY' ? 401 : code === 'BAD_PASSWORD' ? 400 : 500;
        json(res, status, { error: e instanceof SealedStoreError ? e.message : 'Haus could not open your Home. Try again. If it keeps happening, start Haus again; the file haus.log in the Haus folder says what went wrong.', code, wait: Math.ceil(tries.wait() / 1000) });
        return;
      }
      tries.done(true);
      // A recovery reset (Vigil's design read, #68): remote sign-ins made before it are signed out.
      if (path === '/api/unlock-recovery' && remoteGate) log('remote-revoked-on-reset', { tokens: remoteGate.revokeAll() });
      try {
        const h = await openHome(keyInfo);
        if (path === '/api/unlock-recovery') h.room.markRecoveryConfirmed();   // v0.3.4: the reset proved the key
        log('home-unlocked', { how: path === '/api/unlock' ? 'password' : 'recovery' });
        json(res, 200, { ok: true, next: remoteGate ? '/' : `/?t=${h.launchSecret}` });
      } catch (e) {
        keyInfo.imk.fill(0);
        log('unlock-open-failed', { error: String((e as Error)?.message ?? e).slice(0, 160) });
        json(res, 500, { error: `The password was right, but Home could not open: ${String((e as Error)?.message ?? e).slice(0, 300)}` });
      }
      return;
    }
    json(res, 423, { error: 'Home is locked.', code: HOME_LOCKED_CODE });
  };

  const server = createServer((req, res) => {
    const h = home;
    if (h) { h.server.emit('request', req, res); return; }
    lockPage(req, res).catch((e: unknown) => {
      log('server-error', { error: String((e as Error)?.message ?? e).slice(0, 120) });
      try { if (!res.headersSent) json(res, 500, { error: 'Something went wrong in Haus. Try again.' }); else res.end(); } catch { /* gone */ }
    });
  });

  // No password: Home opens at once, as before #68 (any error stops the start, before anything listens).
  if (!hasHomePassword(dir)) await openHome(openInstallKey(dir));
  else log('home-start-locked', {});

  const tick = setInterval(() => {
    const h = home;
    if (!h || !(h.room.homePasswordOn() || hasHomePassword(dir))) return;
    const m = h.room.autoLockMinutes();
    if (m > 0 && now() - Math.max(h.room.lastPersonAt(), unlockedAt) > m * 60_000) void lock('idle');
  }, o.tickMs ?? AUTO_LOCK_TICK_MS);
  tick.unref();

  try {
    if (!remoteGate) await listenHere(server, port);
    else await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, remoteGate.bind, () => resolve()); });
  } catch (e) {
    clearInterval(tick);
    const h = home as HausServer | null; home = null;
    if (h) { try { await h.close(); } catch { /* */ } h.keyInfo.imk.fill(0); }
    throw e;
  }
  listening = true;
  launch(home ? (remoteGate ? null : (home as HausServer).launchSecret) : lockSecret);

  return {
    server, port, homeUrl: at.url,
    home: () => home,
    locked: () => !home,
    launchSecret: () => home ? home.launchSecret : lockSecret,
    lock,
    close: async () => {
      clearInterval(tick);
      const h = home; home = null;
      if (h) { try { await h.close(); } finally { h.keyInfo.imk.fill(0); } }
      server.closeAllConnections?.();
      await new Promise<void>(r => server.close(() => r()));
    },
  };
}
