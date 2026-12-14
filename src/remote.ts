// Thin opt-in Remote Mode (`--remote`, OFF by default; without it Haus stays strictly 127.0.0.1-only).
// Lets claude.ai and gemini.google.com connect natively over HTTPS via Streamable HTTP `/mcp`:
//   - Minimal OAuth 2.1: S256 PKCE, exact redirect URI allowlist, Dynamic Client Registration (DCR),
//     rotating single-use refresh tokens, and `.well-known` metadata.
//   - Every OAuth client binds to ONE per-AI `key_id` minted at token exchange (reused across re-auth so taint,
//     notes, and identity never reset, and abandoned auth codes never leave orphan keys).
//   - Instant Kill Switch: pausing Haus immediately revokes all active access & refresh tokens and auth codes.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { VERSION } from './version.js';
import type { AiKeys, AiKey } from './keys.js';
import type { Room } from './store.js';

export interface RemoteOptions {
  /** Public HTTPS origin (e.g. https://haus.example.com) advertised in OAuth metadata and allowed in Host/Origin. */
  publicUrl: string;
  /** Optional loopback bind IP when running `--remote` (strictly 127.0.0.1 or ::1; TLS reverse proxy sits in front). */
  bind?: string;
  /** Optional trusted reverse-proxy peer IPs (OFF by default — X-Forwarded-For is ignored unless peer is listed here). */
  trustedProxies?: string[];
  /** Optional extra exact redirect URIs added to the default Claude/Gemini allowlist. */
  redirectAllowlist?: string[];
  /** Human admin sign-in secret for Remote Mode (>= 32 chars; auto-generated 256-bit secret if omitted). */
  adminSecret?: string;
  /** True when loaded from HAUS_REMOTE_SECRET env var (live rotation refused so restart cannot silently revert). */
  secretFromEnv?: boolean;
  /** Optional persistence hook invoked BEFORE swapping the rotated secret in memory (never logged). */
  onSecretRotated?: (nextSecret: string) => void;
}

export const MIN_ADMIN_SECRET_LEN = 32;
export const generateAdminSecret = (): string => randomBytes(32).toString('base64url');
const validateAdminSecret = (raw: string): string => {
  const s = raw.trim();
  if (s.length < MIN_ADMIN_SECRET_LEN || /\s/.test(s)) {
    throw new Error(`adminSecret must be at least ${MIN_ADMIN_SECRET_LEN} non-whitespace characters`);
  }
  return s;
};

export const isLoopbackIp = (raw: string | undefined): boolean => {
  const ip = String(raw ?? '').trim().toLowerCase();
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
};

export const DEFAULT_REDIRECT_ALLOWLIST: readonly string[] = [
  'https://claude.ai/api/mcp/auth_callback',
  'https://claude.com/api/mcp/auth_callback',
  'https://gemini.google.com/mcp/callback',
];

const CODE_TTL_MS = 60_000;
/** Haus security rule: AI access tokens last 15 minutes at most. */
export const TOKEN_TTL_MS = 15 * 60_000;
/** Rotating single-use refresh tokens allow seamless re-issue without re-consent sprawl (revoked by kill switch). */
export const REFRESH_TTL_MS = 7 * 24 * 60 * 60_000;
const MAX_CLIENTS = 32;
const MAX_CODES = 64;
const MAX_TOKENS = 64;
const MAX_REFRESH = 64;
const PKCE_RE = /^[A-Za-z0-9_-]{43,128}$/;

interface Client { id: string; name: string; redirectUris: string[]; keyId?: string; at: number }
interface AuthCode { code: string; clientId: string; redirectUri: string; challenge: string; aiName: string; exp: number }
interface AccessToken { token: string; keyId: string; clientId: string; exp: number }
interface RefreshToken { token: string; keyId: string; clientId: string; exp: number }

const same = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export const s256 = (verifier: string): string =>
  createHash('sha256').update(verifier).digest('base64url');

const escHtml = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** Strictly allowlists post-login redirect targets to printable-ASCII '/', '/setup', or '/oauth/authorize?...' (blocks /\evil.com, //evil, control & non-ASCII chars). */
export const safeNext = (raw: string): string => {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return '/';
  if (!/^[\x21-\x7e]+$/.test(raw)) return '/';
  if (raw.includes('\\') || raw.startsWith('//')) return '/';
  if (raw === '/' || raw === '/setup') return raw;
  if (raw.startsWith('/oauth/authorize?')) return raw;
  return '/';
};

export const WRITE_MCP_TOOLS = new Set(['haus_post', 'haus_task_add', 'haus_propose_plan', 'haus_notes_write']);

const REMOTE_TOOLS = [
  { name: 'haus_read_room', description: 'Read the Haus room: recent messages, waiting plans, and board summary.', inputSchema: { type: 'object', properties: { since: { type: 'integer', minimum: 0 } } } },
  { name: 'haus_post', description: 'Post a plain-text message in the room as yourself.', inputSchema: { type: 'object', properties: { text: { type: 'string', maxLength: 8000 }, reply_to: { type: 'integer', minimum: 1 }, outside: { type: 'boolean' } }, required: ['text'] } },
  { name: 'haus_tasks', description: 'List shared tasks on the board.', inputSchema: { type: 'object', properties: { done: { type: 'boolean' } } } },
  { name: 'haus_task_add', description: 'Add a task to the shared board.', inputSchema: { type: 'object', properties: { title: { type: 'string', maxLength: 200 }, notes: { type: 'string', maxLength: 2000 }, owner: { type: 'string', maxLength: 40 } }, required: ['title'] } },
  { name: 'haus_propose_plan', description: 'Propose a plan for the person to sign in Haus.', inputSchema: { type: 'object', properties: { title: { type: 'string', maxLength: 200 }, steps: { type: 'array', items: { type: 'string', maxLength: 300 }, minItems: 1, maxItems: 20 } }, required: ['title', 'steps'] } },
  { name: 'haus_notes_read', description: 'Read your handoff notes.', inputSchema: { type: 'object', properties: {} } },
  { name: 'haus_notes_write', description: 'Save your handoff notes for the next session.', inputSchema: { type: 'object', properties: { text: { type: 'string', maxLength: 16000 }, append: { type: 'boolean' } }, required: ['text'] } },
];

export const NO_STORE = { 'Cache-Control': 'no-store', Pragma: 'no-cache' } as const;
export const REMOTE_HTML_HEADERS = {
  ...NO_STORE,
  'Content-Type': 'text/html; charset=utf-8',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
} as const;

export class RemoteGate {
  readonly publicOrigin: string;
  readonly publicHost: string;
  readonly bind: string;
  readonly secureCookie: boolean;
  readonly allowlist: Set<string>;
  readonly trustedProxies: Set<string>;
  readonly secretFromEnv: boolean;
  #adminSecret: string;
  #onSecretRotated?: (nextSecret: string) => void;
  #clients = new Map<string, Client>();
  #codes = new Map<string, AuthCode>();
  #tokens = new Map<string, AccessToken>();
  #refresh = new Map<string, RefreshToken>();
  #loginHitsByIp = new Map<string, number[]>();
  #dcrHits: number[] = [];
  #tokenHits: number[] = [];

  constructor(opts: RemoteOptions) {
    const u = new URL(opts.publicUrl);
    if (u.username || u.password || u.search || u.hash || (u.pathname && u.pathname !== '/')) {
      throw new Error('publicUrl must be a clean origin (e.g. https://haus.example.com)');
    }
    const isLocal = u.hostname === '127.0.0.1' || u.hostname === 'localhost';
    if (u.protocol !== 'https:' && !isLocal) {
      throw new Error('publicUrl must use https:// for non-local remote hosts');
    }
    const bind = (opts.bind ?? '127.0.0.1').trim();
    if (!isLoopbackIp(bind)) {
      throw new Error('Remote mode must bind to loopback (127.0.0.1 or ::1) behind a TLS reverse proxy');
    }
    this.publicOrigin = u.origin;
    this.publicHost = u.host;
    this.bind = bind;
    this.secureCookie = u.protocol === 'https:';
    this.allowlist = new Set([...DEFAULT_REDIRECT_ALLOWLIST, ...(opts.redirectAllowlist ?? [])]);
    this.trustedProxies = new Set((opts.trustedProxies ?? []).map(p => p.trim().toLowerCase()).filter(Boolean));
    this.secretFromEnv = opts.secretFromEnv === true;
    this.#adminSecret = opts.adminSecret !== undefined ? validateAdminSecret(opts.adminSecret) : generateAdminSecret();
    this.#onSecretRotated = opts.onSecretRotated;
  }

  get adminSecret(): string { return this.#adminSecret; }

  /** Resolves client IP safely: honors X-Forwarded-For ONLY when socket peer is in configured trustedProxies. */
  clientIp(req: IncomingMessage): string {
    const peer = String(req.socket.remoteAddress ?? 'unknown').trim().toLowerCase();
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim() && this.trustedProxies.has(peer)) {
      const hops = xff.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
      for (let i = hops.length - 1; i >= 0; i--) {
        if (!this.trustedProxies.has(hops[i])) return hops[i].slice(0, 64);
      }
      if (hops.length) return hops[0].slice(0, 64);
    }
    return peer.slice(0, 64);
  }

  /** Persists first, then swaps the admin secret in memory; refuses in env mode so restarts never silently revert. */
  rotateAdminSecret(nextSecret?: string): string {
    if (this.secretFromEnv) {
      throw new Error('Admin secret is loaded from HAUS_REMOTE_SECRET; update the environment variable and restart Haus to rotate.');
    }
    const fresh = nextSecret !== undefined ? validateAdminSecret(nextSecret) : generateAdminSecret();
    this.#onSecretRotated?.(fresh);
    this.#adminSecret = fresh;
    this.#loginHitsByIp.clear();
    return fresh;
  }

  #allowRate(bucket: number[], limit: number, windowMs = 60_000): boolean {
    const now = Date.now();
    while (bucket.length && now - bucket[0] > windowMs) bucket.shift();
    if (bucket.length >= limit) return false;
    bucket.push(now);
    return true;
  }

  /** Verifies admin passphrase with constant-time compare + per-IP rate limit (true non-proxied loopback can exempt lockout). */
  verifyAdmin(secret: string, clientIp = 'unknown', exemptLockout = false): 'ok' | 'bad' | 'rate_limited' {
    if (!exemptLockout) {
      const ip = String(clientIp || 'unknown').slice(0, 64);
      let bucket = this.#loginHitsByIp.get(ip);
      if (!bucket) {
        if (this.#loginHitsByIp.size >= 256) {
          const oldest = this.#loginHitsByIp.keys().next().value;
          if (oldest !== undefined) this.#loginHitsByIp.delete(oldest);
        }
        bucket = [];
        this.#loginHitsByIp.set(ip, bucket);
      }
      if (!this.#allowRate(bucket, 5)) return 'rate_limited';
    }
    return secret && same(secret, this.#adminSecret) ? 'ok' : 'bad';
  }

  loginPage(nextPath: string, error?: string): string {
    const safe = safeNext(nextPath);
    return `<!doctype html><meta charset="utf-8"><title>Sign in to Haus</title>
<body style="font-family:system-ui;max-width:420px;margin:48px auto;padding:20px">
<h2>Sign in to Haus (Remote Mode)</h2>
<p>Enter your Haus admin passphrase to open Home or approve an AI connection.</p>
${error ? `<p style="color:#b91c1c">${escHtml(error)}</p>` : ''}
<form method="POST" action="/remote/login">
<input type="hidden" name="next" value="${escHtml(safe)}">
<label>Admin passphrase: <input type="password" name="secret" autocomplete="current-password" required></label>
<div style="margin-top:16px"><button type="submit">Sign in</button></div>
</form></body>`;
  }

  /** Instant Kill Switch: revokes every active access token, refresh token, and pending auth code immediately. */
  revokeAll(): number {
    const n = this.#tokens.size + this.#refresh.size;
    this.#tokens.clear();
    this.#refresh.clear();
    this.#codes.clear();
    return n;
  }

  /** Revokes all OAuth access tokens, refresh tokens, and pending codes bound to a single revoked AI key. */
  revokeForKey(keyId: string): number {
    let n = 0;
    const clientIds = new Set<string>();
    for (const c of this.#clients.values()) if (c.keyId === keyId) { clientIds.add(c.id); delete c.keyId; }
    for (const [t, rec] of this.#tokens) if (rec.keyId === keyId) { clientIds.add(rec.clientId); this.#tokens.delete(t); n++; }
    for (const [r, rec] of this.#refresh) if (rec.keyId === keyId) { clientIds.add(rec.clientId); this.#refresh.delete(r); n++; }
    for (const [code, rec] of this.#codes) if (clientIds.has(rec.clientId)) this.#codes.delete(code);
    return n;
  }

  activeTokens(): number {
    const now = Date.now();
    for (const [t, rec] of this.#tokens) if (rec.exp <= now) this.#tokens.delete(t);
    for (const [r, rec] of this.#refresh) if (rec.exp <= now) this.#refresh.delete(r);
    for (const [c, rec] of this.#codes) if (rec.exp <= now) this.#codes.delete(c);
    return this.#tokens.size;
  }

  protectedResourceMeta() {
    return {
      resource: `${this.publicOrigin}/mcp`,
      authorization_servers: [this.publicOrigin],
      bearer_methods_supported: ['header'],
    };
  }

  authServerMeta() {
    return {
      issuer: this.publicOrigin,
      authorization_endpoint: `${this.publicOrigin}/oauth/authorize`,
      token_endpoint: `${this.publicOrigin}/oauth/token`,
      registration_endpoint: `${this.publicOrigin}/oauth/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
    };
  }

  registerClient(body: unknown): { status: number; body: unknown } {
    if (!this.#allowRate(this.#dcrHits, 15)) {
      return { status: 429, body: { error: 'slow_down', error_description: 'too many client registrations' } };
    }
    const j = body as { client_name?: unknown; redirect_uris?: unknown } | undefined;
    if (!j || !Array.isArray(j.redirect_uris) || !j.redirect_uris.length || j.redirect_uris.length > 8) {
      return { status: 400, body: { error: 'invalid_redirect_uri', error_description: 'redirect_uris must be a non-empty array' } };
    }
    const uris: string[] = [];
    for (const raw of j.redirect_uris) {
      if (typeof raw !== 'string' || !this.allowlist.has(raw)) {
        return { status: 400, body: { error: 'invalid_redirect_uri', error_description: 'redirect_uri is not in Haus exact allowlist' } };
      }
      uris.push(raw);
    }
    if (this.#clients.size >= MAX_CLIENTS) {
      // Never evict a client with an active token, refresh token, pending auth code, or bound AI key.
      this.activeTokens();
      const pinned = new Set<string>([
        ...[...this.#tokens.values()].map(t => t.clientId),
        ...[...this.#refresh.values()].map(r => r.clientId),
        ...[...this.#codes.values()].map(c => c.clientId),
      ]);
      const victim = [...this.#clients.entries()].find(([id, c]) => !pinned.has(id) && !c.keyId)?.[0];
      if (!victim) return { status: 429, body: { error: 'too_many_clients', error_description: 'active client slots full' } };
      this.#clients.delete(victim);
    }
    const id = 'hc_' + randomBytes(12).toString('hex');
    const name = typeof j.client_name === 'string' && j.client_name.trim() ? j.client_name.trim().slice(0, 60) : 'Remote AI';
    const c: Client = { id, name, redirectUris: uris, at: Date.now() };
    this.#clients.set(id, c);
    return {
      status: 201,
      body: { client_id: id, client_name: name, redirect_uris: uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] },
    };
  }

  validateAuthorize(q: URLSearchParams): { client: Client; redirectUri: string; challenge: string; state: string } | string {
    if (q.get('response_type') !== 'code') return 'response_type must be code';
    const cid = q.get('client_id') ?? '', uri = q.get('redirect_uri') ?? '';
    const client = this.#clients.get(cid);
    if (!client) return 'unknown client_id';
    if (!this.allowlist.has(uri) || !client.redirectUris.includes(uri)) return 'redirect_uri not allowed for this client';
    if (q.get('code_challenge_method') !== 'S256') return 'code_challenge_method must be S256';
    const challenge = q.get('code_challenge') ?? '';
    if (!PKCE_RE.test(challenge)) return 'invalid code_challenge';
    return { client, redirectUri: uri, challenge, state: (q.get('state') ?? '').slice(0, 200) };
  }

  consentPage(q: URLSearchParams, csrf: string): { status: number; html: string; redirectOrigin?: string } {
    const v = this.validateAuthorize(q);
    if (typeof v === 'string') return { status: 400, html: `<!doctype html><meta charset="utf-8"><p>${escHtml(v)}</p>` };
    const redirectOrigin = new URL(v.redirectUri).origin;
    const html = `<!doctype html><meta charset="utf-8"><title>Connect to Haus</title>
<body style="font-family:system-ui;max-width:460px;margin:40px auto;padding:20px">
<h2>Connect ${escHtml(v.client.name)} to Haus?</h2>
<p style="font-size:13px;color:#555">Self-reported client name (unverified). Only approve if <strong>you</strong> just clicked Connect, and verify the redirect URI below:</p>
<p>Redirect: <code>${escHtml(v.redirectUri)}</code></p>
<p>Access token lifetime: <strong>15 minutes max</strong> (rotating refresh token revoked on Kill Switch).</p>
<form method="POST" action="/oauth/authorize">
<input type="hidden" name="csrf" value="${escHtml(csrf)}">
<input type="hidden" name="response_type" value="code">
<input type="hidden" name="client_id" value="${escHtml(v.client.id)}">
<input type="hidden" name="redirect_uri" value="${escHtml(v.redirectUri)}">
<input type="hidden" name="code_challenge" value="${escHtml(v.challenge)}">
<input type="hidden" name="code_challenge_method" value="S256">
<input type="hidden" name="state" value="${escHtml(v.state)}">
<label>AI name in Haus: <input name="ai_name" value="${escHtml(v.client.name)}" maxlength="40"></label>
<div style="margin-top:16px"><button type="submit" name="decision" value="approve">Approve</button>
<button type="submit" name="decision" value="deny">Deny</button></div>
</form></body>`;
    return { status: 200, html, redirectOrigin };
  }

  approveAuthorize(params: URLSearchParams): { redirect: string } | { error: string; status: number } {
    const v = this.validateAuthorize(params);
    if (typeof v === 'string') return { error: v, status: 400 };
    const u = new URL(v.redirectUri);
    if (params.get('decision') !== 'approve') {
      u.searchParams.set('error', 'access_denied');
      if (v.state) u.searchParams.set('state', v.state);
      return { redirect: u.toString() };
    }
    // Defer key minting until token exchange so abandoned/expired codes never leave orphan keys (H4).
    const aiName = (params.get('ai_name') || v.client.name || 'Remote AI').trim();
    if (this.#codes.size >= MAX_CODES) {
      const oldest = this.#codes.keys().next().value;
      if (oldest) this.#codes.delete(oldest);
    }
    const code = randomBytes(24).toString('hex');
    this.#codes.set(code, { code, clientId: v.client.id, redirectUri: v.redirectUri, challenge: v.challenge, aiName, exp: Date.now() + CODE_TTL_MS });
    u.searchParams.set('code', code);
    if (v.state) u.searchParams.set('state', v.state);
    return { redirect: u.toString() };
  }

  #issueTokenPair(keyId: string, clientId: string): { access_token: string; refresh_token: string; token_type: 'Bearer'; expires_in: number } {
    if (this.#tokens.size >= MAX_TOKENS) {
      const oldest = this.#tokens.keys().next().value;
      if (oldest) this.#tokens.delete(oldest);
    }
    if (this.#refresh.size >= MAX_REFRESH) {
      const oldest = this.#refresh.keys().next().value;
      if (oldest) this.#refresh.delete(oldest);
    }
    const now = Date.now();
    const token = 'haus_rt_' + randomBytes(32).toString('hex');
    const refresh = 'haus_rf_' + randomBytes(32).toString('hex');
    this.#tokens.set(token, { token, keyId, clientId, exp: now + TOKEN_TTL_MS });
    this.#refresh.set(refresh, { token: refresh, keyId, clientId, exp: now + REFRESH_TTL_MS });
    return { access_token: token, refresh_token: refresh, token_type: 'Bearer', expires_in: Math.floor(TOKEN_TTL_MS / 1000) };
  }

  exchangeToken(params: Record<string, string>, keys: AiKeys): { status: number; body: unknown; mintedKey?: boolean } {
    if (!this.#allowRate(this.#tokenHits, 30)) {
      return { status: 429, body: { error: 'slow_down', error_description: 'too many token requests' } };
    }
    const grant = params.grant_type;
    if (grant === 'refresh_token') {
      const rt = params.refresh_token ?? '', cid = params.client_id ?? '';
      const rec = this.#refresh.get(rt);
      if (rec) this.#refresh.delete(rt); // single-use rotation
      if (!rec || rec.exp <= Date.now()) return { status: 400, body: { error: 'invalid_grant' } };
      if (!same(rec.clientId, cid)) return { status: 400, body: { error: 'invalid_grant' } };
      if (!keys.byId(rec.keyId)) return { status: 400, body: { error: 'invalid_grant', error_description: 'AI key was revoked' } };
      return { status: 200, body: this.#issueTokenPair(rec.keyId, rec.clientId) };
    }
    if (grant !== 'authorization_code') return { status: 400, body: { error: 'unsupported_grant_type' } };
    const code = params.code ?? '', verifier = params.code_verifier ?? '', cid = params.client_id ?? '', uri = params.redirect_uri ?? '';
    const rec = this.#codes.get(code);
    if (rec) this.#codes.delete(code); // single-use
    if (!rec || rec.exp <= Date.now()) return { status: 400, body: { error: 'invalid_grant' } };
    if (!same(rec.clientId, cid) || rec.redirectUri !== uri) return { status: 400, body: { error: 'invalid_grant' } };
    if (!PKCE_RE.test(verifier) || !same(s256(verifier), rec.challenge)) return { status: 400, body: { error: 'invalid_grant', error_description: 'PKCE S256 check failed' } };

    const client = this.#clients.get(rec.clientId);
    if (!client) return { status: 400, body: { error: 'invalid_grant' } };
    // Reuse the client's existing bound key (or existing named key after restart) so identity, notes, and taint never reset (H4/M4).
    const byName = keys.byName(rec.aiName);
    let keyId = (client.keyId && keys.byId(client.keyId) ? client.keyId : undefined) ?? (byName?.kind === 'other' ? byName.id : undefined);
    let mintedKey = false;
    if (!keyId) {
      const minted = keys.mint('other', rec.aiName);
      if (typeof minted === 'string') return { status: 400, body: { error: 'invalid_grant', error_description: minted } };
      keyId = minted.key.id;
      mintedKey = true;
    }
    client.keyId = keyId;
    return { status: 200, body: this.#issueTokenPair(keyId, rec.clientId), mintedKey };
  }

  /** Resolves an OAuth Bearer token to its active per-AI key (or undefined if missing/expired/revoked). */
  authenticate(bearer: string, keys: AiKeys): AiKey | undefined {
    if (!bearer.startsWith('haus_rt_')) return undefined;
    const rec = this.#tokens.get(bearer);
    if (!rec) return undefined;
    if (rec.exp <= Date.now()) { this.#tokens.delete(bearer); return undefined; }
    const k = keys.byId(rec.keyId);
    if (!k) { this.#tokens.delete(bearer); return undefined; }
    return k;
  }

  /** Handles one Streamable HTTP JSON-RPC `/mcp` request for an authenticated per-AI key. */
  handleMcp(rpc: unknown, key: AiKey, room: Room): { status: number; body?: unknown } {
    const req = rpc as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: any } | undefined;
    if (!req || req.jsonrpc !== '2.0' || typeof req.method !== 'string') {
      return { status: 400, body: { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'invalid JSON-RPC request' } } };
    }
    const id = req.id;
    // JSON-RPC notifications (no id, or notifications/*) must never get a response body (202 Accepted).
    if (req.method.startsWith('notifications/') || (id === undefined && req.method !== 'initialize')) return { status: 202 };
    const ok = (result: unknown) => ({ status: 200, body: { jsonrpc: '2.0', id, result } });
    const err = (code: number, message: string) => ({ status: 200, body: { jsonrpc: '2.0', id, error: { code, message } } });
    if (req.method === 'ping') return ok({});
    if (req.method === 'initialize') {
      return ok({ protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'haus', version: VERSION }, instructions: `You are ${key.name} (key ${key.id}) in Haus.` });
    }
    if (req.method === 'tools/list') return ok({ tools: REMOTE_TOOLS });
    if (req.method === 'tools/call') {
      const name = String(req.params?.name ?? ''), a = (req.params?.arguments && typeof req.params.arguments === 'object') ? req.params.arguments : {};
      const me = key.name;
      const txt = (t: string, isError = false) => ok({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });
      if (name === 'haus_read_room') {
        const since = typeof a.since === 'number' && Number.isFinite(a.since) ? Math.max(0, Math.floor(a.since)) : 0;
        const ms = room.messages(since, 50, me);
        for (const m of ms) room.handed(me, m);
        if (ms.length) room.markSeen(me, ms[ms.length - 1].id);
        const taint = room.taintOf(me);
        const head = taint ? `You are ${me}. [TAINTED — read-only until cleared: ${taint.why}]` : `You are ${me}.`;
        const lines = ms.map(m => `#${m.id} ${m.ai ? m.who : room.person()}: ${m.text}`).join('\n') || '(no messages)';
        return txt(`${head}\n${lines}`);
      }
      if (name === 'haus_post') {
        if (typeof a.text !== 'string') return txt('text must be a string', true);
        const r = room.post(me, true, a.text, { re: a.reply_to, outside: a.outside });
        return typeof r === 'string' ? txt(r, true) : txt(`Posted #${r.id} as ${me}.`);
      }
      if (name === 'haus_tasks') {
        const list = room.tasks(a.done === true);
        for (const t of list) room.handedRecord(me, t, `task ${t.id}`);
        return txt(list.map(t => `#${t.id} [${t.status}] ${t.title}`).join('\n') || '(no tasks)');
      }
      if (name === 'haus_task_add') {
        if (typeof a.title !== 'string') return txt('title must be a string', true);
        const owner = a.owner === 'me' ? me : a.owner === 'person' ? 'you' : undefined;
        const r = room.addTask(me, true, a.title, { notes: a.notes, ...(owner ? { owner } : {}) });
        return typeof r === 'string' ? txt(r, true) : txt(`Added task #${r.id}: ${r.title}`);
      }
      if (name === 'haus_propose_plan') {
        if (typeof a.title !== 'string' || !Array.isArray(a.steps)) return txt('title (string) and steps (string[]) are required', true);
        const r = room.propose(me, a.title, a.steps);
        return typeof r === 'string' ? txt(r, true) : txt(`Proposed plan ${r.id} (${r.state}).`);
      }
      if (name === 'haus_notes_read') {
        const n = room.notes(me);
        if (n) room.handedRecord(me, n, `${me}'s notes`);
        return txt(n?.text || '(no notes yet)');
      }
      if (name === 'haus_notes_write') {
        if (typeof a.text !== 'string') return txt('text must be a string', true);
        const r = room.writeNotes(me, a.text, a.append === true);
        return typeof r === 'string' ? txt(r, true) : txt(`Saved ${r.text.length} chars of notes.`);
      }
      return err(-32601, `unknown tool: ${name}`);
    }
    return err(-32601, `unknown method: ${req.method}`);
  }
}

/** Reads an application/x-www-form-urlencoded or application/json body up to 64 KB with immediate fast-fail DoS abort. */
export function readFormOrJson(req: IncomingMessage, maxBytes = 65536): Promise<Record<string, string> | undefined> {
  return new Promise((resolve) => {
    let n = 0, done = false;
    const parts: Buffer[] = [];
    const finish = (v: Record<string, string> | undefined) => { if (done) return; done = true; resolve(v); };
    req.on('data', (c: Buffer) => {
      if (done) return;
      n += c.length;
      if (n > maxBytes) { req.destroy(); finish(undefined); return; }
      parts.push(c);
    });
    req.on('end', () => {
      if (done) return;
      const raw = Buffer.concat(parts).toString('utf8');
      const ct = String(req.headers['content-type'] ?? '');
      if (/^application\/json\b/i.test(ct)) {
        try {
          const j = JSON.parse(raw);
          if (!j || typeof j !== 'object' || Array.isArray(j)) { finish(undefined); return; }
          const out: Record<string, string> = {};
          for (const [k, v] of Object.entries(j as Record<string, unknown>)) if (typeof v === 'string') out[k] = v;
          finish(out);
        } catch { finish(undefined); }
        return;
      }
      const p = new URLSearchParams(raw);
      const out: Record<string, string> = {};
      for (const [k, v] of p.entries()) out[k] = v;
      finish(out);
    });
    req.on('error', () => finish(undefined));
  });
}

export function wwwAuth(res: ServerResponse, publicOrigin: string, base: Record<string, string>) {
  res.writeHead(401, {
    ...base,
    ...NO_STORE,
    'Content-Type': 'application/json',
    'WWW-Authenticate': `Bearer resource_metadata="${publicOrigin}/.well-known/oauth-protected-resource"`,
  }).end(JSON.stringify({ error: 'unauthorized' }));
}
