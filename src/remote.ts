// Thin opt-in Remote Mode (`--remote`, OFF by default; without it Haus stays strictly 127.0.0.1-only).
// Lets claude.ai and gemini.google.com connect natively over HTTPS via Streamable HTTP `/mcp`:
//   - Minimal OAuth 2.1: S256 PKCE, exact redirect URI allowlist, Dynamic Client Registration (DCR), and `.well-known` metadata.
//   - Every OAuth Bearer token maps to a dedicated per-AI `key_id` in `AiKeys`, so all Haus identity, taint, and vault rules apply.
//   - Instant Kill Switch: pausing Haus immediately revokes all active OAuth tokens (and revoking a key revokes its tokens).
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { VERSION } from './version.js';
import type { AiKeys, AiKey } from './keys.js';
import type { Room } from './store.js';

export interface RemoteOptions {
  /** Public HTTPS origin (e.g. https://haus.example.com) advertised in OAuth metadata and allowed in Host/Origin. */
  publicUrl: string;
  /** Optional bind IP when running `--remote` (defaults to 127.0.0.1 behind a TLS reverse proxy). */
  bind?: string;
  /** Optional extra exact redirect URIs added to the default Claude/Gemini allowlist. */
  redirectAllowlist?: string[];
}

export const DEFAULT_REDIRECT_ALLOWLIST: readonly string[] = [
  'https://claude.ai/api/mcp/auth_callback',
  'https://claude.com/api/mcp/auth_callback',
  'https://gemini.google.com/mcp/callback',
];

const CODE_TTL_MS = 60_000;
const TOKEN_TTL_MS = 3600_000;
const MAX_CLIENTS = 32;
const MAX_CODES = 64;
const MAX_TOKENS = 64;
const PKCE_RE = /^[A-Za-z0-9_-]{43,128}$/;

interface Client { id: string; name: string; redirectUris: string[]; at: number }
interface AuthCode { code: string; clientId: string; redirectUri: string; challenge: string; keyId: string; exp: number }
interface AccessToken { token: string; keyId: string; clientId: string; exp: number }

const same = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export const s256 = (verifier: string): string =>
  createHash('sha256').update(verifier).digest('base64url');

const escHtml = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

const REMOTE_TOOLS = [
  { name: 'haus_read_room', description: 'Read the Haus room: recent messages, waiting plans, and board summary.', inputSchema: { type: 'object', properties: { since: { type: 'integer', minimum: 0 } } } },
  { name: 'haus_post', description: 'Post a plain-text message in the room as yourself.', inputSchema: { type: 'object', properties: { text: { type: 'string', maxLength: 8000 }, reply_to: { type: 'integer', minimum: 1 }, outside: { type: 'boolean' } }, required: ['text'] } },
  { name: 'haus_tasks', description: 'List shared tasks on the board.', inputSchema: { type: 'object', properties: { done: { type: 'boolean' } } } },
  { name: 'haus_task_add', description: 'Add a task to the shared board.', inputSchema: { type: 'object', properties: { title: { type: 'string', maxLength: 200 }, notes: { type: 'string', maxLength: 2000 }, owner: { type: 'string', maxLength: 40 } }, required: ['title'] } },
  { name: 'haus_propose_plan', description: 'Propose a plan for the person to sign in Haus.', inputSchema: { type: 'object', properties: { title: { type: 'string', maxLength: 200 }, steps: { type: 'array', items: { type: 'string', maxLength: 300 }, minItems: 1, maxItems: 20 } }, required: ['title', 'steps'] } },
  { name: 'haus_notes_read', description: 'Read your handoff notes.', inputSchema: { type: 'object', properties: {} } },
  { name: 'haus_notes_write', description: 'Save your handoff notes for the next session.', inputSchema: { type: 'object', properties: { text: { type: 'string', maxLength: 16000 }, append: { type: 'boolean' } }, required: ['text'] } },
];

export class RemoteGate {
  readonly publicOrigin: string;
  readonly publicHost: string;
  readonly secureCookie: boolean;
  readonly allowlist: Set<string>;
  #clients = new Map<string, Client>();
  #codes = new Map<string, AuthCode>();
  #tokens = new Map<string, AccessToken>();

  constructor(opts: RemoteOptions) {
    const u = new URL(opts.publicUrl);
    this.publicOrigin = u.origin;
    this.publicHost = u.host;
    this.secureCookie = u.protocol === 'https:';
    this.allowlist = new Set([...DEFAULT_REDIRECT_ALLOWLIST, ...(opts.redirectAllowlist ?? [])]);
  }

  /** Instant Kill Switch: revokes every active OAuth token and pending auth code immediately. */
  revokeAll(): number {
    const n = this.#tokens.size;
    this.#tokens.clear();
    this.#codes.clear();
    return n;
  }

  /** Revokes all OAuth tokens bound to a single revoked AI key. */
  revokeForKey(keyId: string): number {
    let n = 0;
    for (const [t, rec] of this.#tokens) if (rec.keyId === keyId) { this.#tokens.delete(t); n++; }
    for (const [c, rec] of this.#codes) if (rec.keyId === keyId) this.#codes.delete(c);
    return n;
  }

  activeTokens(): number {
    const now = Date.now();
    for (const [t, rec] of this.#tokens) if (rec.exp <= now) this.#tokens.delete(t);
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
      grant_types_supported: ['authorization_code'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
    };
  }

  registerClient(body: unknown): { status: number; body: unknown } {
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
      const oldest = this.#clients.keys().next().value;
      if (oldest) this.#clients.delete(oldest);
    }
    const id = 'hc_' + randomBytes(12).toString('hex');
    const name = typeof j.client_name === 'string' && j.client_name.trim() ? j.client_name.trim().slice(0, 60) : 'Remote AI';
    const c: Client = { id, name, redirectUris: uris, at: Date.now() };
    this.#clients.set(id, c);
    return {
      status: 201,
      body: { client_id: id, client_name: name, redirect_uris: uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code'], response_types: ['code'] },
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

  consentPage(q: URLSearchParams, csrf: string): { status: number; html: string } {
    const v = this.validateAuthorize(q);
    if (typeof v === 'string') return { status: 400, html: `<!doctype html><meta charset="utf-8"><p>${escHtml(v)}</p>` };
    const html = `<!doctype html><meta charset="utf-8"><title>Connect to Haus</title>
<body style="font-family:system-ui;max-width:460px;margin:40px auto;padding:20px">
<h2>Connect ${escHtml(v.client.name)} to Haus?</h2>
<p>Redirect: <code>${escHtml(v.redirectUri)}</code></p>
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
    return { status: 200, html };
  }

  approveAuthorize(params: URLSearchParams, keys: AiKeys): { redirect: string } | { error: string; status: number } {
    const v = this.validateAuthorize(params);
    if (typeof v === 'string') return { error: v, status: 400 };
    const u = new URL(v.redirectUri);
    if (params.get('decision') !== 'approve') {
      u.searchParams.set('error', 'access_denied');
      if (v.state) u.searchParams.set('state', v.state);
      return { redirect: u.toString() };
    }
    const aiName = (params.get('ai_name') || v.client.name || 'Remote AI').trim();
    const minted = keys.mint('other', aiName);
    if (typeof minted === 'string') return { error: minted, status: 400 };
    if (this.#codes.size >= MAX_CODES) {
      const oldest = this.#codes.keys().next().value;
      if (oldest) this.#codes.delete(oldest);
    }
    const code = randomBytes(24).toString('hex');
    this.#codes.set(code, { code, clientId: v.client.id, redirectUri: v.redirectUri, challenge: v.challenge, keyId: minted.key.id, exp: Date.now() + CODE_TTL_MS });
    u.searchParams.set('code', code);
    if (v.state) u.searchParams.set('state', v.state);
    return { redirect: u.toString() };
  }

  exchangeToken(params: Record<string, string>, keys: AiKeys): { status: number; body: unknown } {
    if (params.grant_type !== 'authorization_code') return { status: 400, body: { error: 'unsupported_grant_type' } };
    const code = params.code ?? '', verifier = params.code_verifier ?? '', cid = params.client_id ?? '', uri = params.redirect_uri ?? '';
    const rec = this.#codes.get(code);
    if (rec) this.#codes.delete(code); // single-use
    if (!rec || rec.exp <= Date.now()) return { status: 400, body: { error: 'invalid_grant' } };
    if (rec.clientId !== cid || rec.redirectUri !== uri) return { status: 400, body: { error: 'invalid_grant' } };
    if (!PKCE_RE.test(verifier) || !same(s256(verifier), rec.challenge)) return { status: 400, body: { error: 'invalid_grant', error_description: 'PKCE S256 check failed' } };
    if (!keys.byId(rec.keyId)) return { status: 400, body: { error: 'invalid_grant', error_description: 'AI key was revoked' } };
    if (this.#tokens.size >= MAX_TOKENS) {
      const oldest = this.#tokens.keys().next().value;
      if (oldest) this.#tokens.delete(oldest);
    }
    const token = 'haus_rt_' + randomBytes(32).toString('hex');
    this.#tokens.set(token, { token, keyId: rec.keyId, clientId: rec.clientId, exp: Date.now() + TOKEN_TTL_MS });
    return { status: 200, body: { access_token: token, token_type: 'Bearer', expires_in: Math.floor(TOKEN_TTL_MS / 1000) } };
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
    const ok = (result: unknown) => ({ status: 200, body: { jsonrpc: '2.0', id, result } });
    const err = (code: number, message: string) => ({ status: 200, body: { jsonrpc: '2.0', id, error: { code, message } } });
    if (req.method === 'notifications/initialized') return { status: 202 };
    if (req.method === 'ping') return ok({});
    if (req.method === 'initialize') {
      return ok({ protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'haus', version: VERSION }, instructions: `You are ${key.name} (key ${key.id}) in Haus.` });
    }
    if (req.method === 'tools/list') return ok({ tools: REMOTE_TOOLS });
    if (req.method === 'tools/call') {
      const name = String(req.params?.name ?? ''), a = req.params?.arguments ?? {};
      const me = key.name;
      const txt = (t: string, isError = false) => ok({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });
      if (name === 'haus_read_room') {
        const ms = room.messages(Number(a.since) || 0, 50, me);
        for (const m of ms) room.handed(me, m);
        if (ms.length) room.markSeen(me, ms[ms.length - 1].id);
        const lines = ms.map(m => `#${m.id} ${m.ai ? m.who : room.person()}: ${m.text}`).join('\n') || '(no messages)';
        return txt(`You are ${me}.\n${lines}`);
      }
      if (name === 'haus_post') {
        const r = room.post(me, true, a.text, { re: a.reply_to, outside: a.outside });
        return typeof r === 'string' ? txt(r, true) : txt(`Posted #${r.id} as ${me}.`);
      }
      if (name === 'haus_tasks') {
        const list = room.tasks(a.done === true);
        for (const t of list) room.handedRecord(me, t, `task ${t.id}`);
        return txt(list.map(t => `#${t.id} [${t.status}] ${t.title}`).join('\n') || '(no tasks)');
      }
      if (name === 'haus_task_add') {
        const owner = a.owner === 'me' ? me : a.owner === 'person' ? 'you' : undefined;
        const r = room.addTask(me, true, a.title, { notes: a.notes, ...(owner ? { owner } : {}) });
        return typeof r === 'string' ? txt(r, true) : txt(`Added task #${r.id}: ${r.title}`);
      }
      if (name === 'haus_propose_plan') {
        const r = room.propose(me, a.title, a.steps);
        return typeof r === 'string' ? txt(r, true) : txt(`Proposed plan ${r.id} (${r.state}).`);
      }
      if (name === 'haus_notes_read') return txt(room.notes(me)?.text || '(no notes yet)');
      if (name === 'haus_notes_write') {
        const r = room.writeNotes(me, a.text, a.append === true);
        return typeof r === 'string' ? txt(r, true) : txt(`Saved ${r.text.length} chars of notes.`);
      }
      return err(-32601, `unknown tool: ${name}`);
    }
    return err(-32601, `unknown method: ${req.method}`);
  }
}

/** Reads an application/x-www-form-urlencoded or application/json body up to 64 KB. */
export function readFormOrJson(req: IncomingMessage, maxBytes = 65536): Promise<Record<string, string> | undefined> {
  return new Promise((resolve) => {
    let n = 0;
    const parts: Buffer[] = [];
    req.on('data', (c: Buffer) => { n += c.length; if (n <= maxBytes) parts.push(c); });
    req.on('end', () => {
      if (n > maxBytes) { resolve(undefined); return; }
      const raw = Buffer.concat(parts).toString('utf8');
      const ct = String(req.headers['content-type'] ?? '');
      if (/^application\/json\b/i.test(ct)) {
        try {
          const j = JSON.parse(raw);
          if (!j || typeof j !== 'object') { resolve(undefined); return; }
          const out: Record<string, string> = {};
          for (const [k, v] of Object.entries(j as Record<string, unknown>)) if (typeof v === 'string') out[k] = v;
          resolve(out);
        } catch { resolve(undefined); }
        return;
      }
      const p = new URLSearchParams(raw);
      const out: Record<string, string> = {};
      for (const [k, v] of p.entries()) out[k] = v;
      resolve(out);
    });
    req.on('error', () => resolve(undefined));
  });
}

export function wwwAuth(res: ServerResponse, publicOrigin: string, base: Record<string, string>) {
  res.writeHead(401, {
    ...base,
    'Content-Type': 'application/json',
    'WWW-Authenticate': `Bearer resource_metadata="${publicOrigin}/.well-known/oauth-protected-resource"`,
  }).end(JSON.stringify({ error: 'unauthorized' }));
}
