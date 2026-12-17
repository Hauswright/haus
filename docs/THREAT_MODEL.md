# Haus Threat Model

`verified: 2026-12-16` · Applies to `v0.3.0` (`hauswright/haus`)

This document gives security researchers and auditors a cold, concise map of Haus's trust boundaries, cryptographic guarantees, and explicit limits.

---

## 1. Trust Boundaries

### A. Local Loopback Desktop Mode (Default: `127.0.0.1:4317`)
- **Trusted:** The signed-in OS user on that machine and the local browser opened through Haus's `0600` launch redirect (`open-home.html`).
- **Untrusted:** Connected AI models/apps that only talk to Haus over MCP/HTTP (no local file access), cross-site web pages in the same browser (`Host`, `Origin`, `Sec-Fetch-Site`, and CSRF checks enforced), and any other local OS user accounts (POSIX `0700` data dir / `0600` `open-home.html`; Windows startup `icacls` inheritance stripping via numeric user SID). Bare `GET /` requests never receive a session cookie. Every `/api/*` call also requires a per-start port-scoped `X-Haus-Session` token stored in `localStorage` (and single-use tickets for `/api/events` SSE), so a cookie sent by the browser to a server on another `127.0.0.1` port cannot use Haus (#43).
- **Known Boundary (Cannot Be Closed Locally):** Any AI app or program that can run commands or read files as the *same* OS user account can read `%APPDATA%\Haus` / `~/.haus` (including `open-home.html`) and act as the person. No local token stops a same-user shell process. "Only you can sign / pause / raise levels" holds against AIs that reach Haus through the Haus tool and nothing else, and against other OS accounts and web pages — not against an unrestricted shell running as your own user.
- **Connected AI apps keep their own powers (#59 G1):** Haus gives an AI no way to click, type, run a command or open a file on your computer. The AI apps you connect can, with their own tools, and Haus cannot see or stop that. The level you set here and the plans you sign are rules Haus asks each AI to follow; what an AI app is able to do on your computer is decided by that app's own permission settings. Leave its own "ask before acting" prompts on.

### B. Opt-In Remote Mode (`--remote`, HTTPS + Reverse Proxy)
- **Trusted:** The reverse proxy (Caddy/nginx) terminating TLS on loopback (`--trust-proxy 127.0.0.1`), plus the owner after authenticating with the `0600` admin passphrase (`remote-admin-secret` or `HAUS_REMOTE_SECRET`).
- **Untrusted:** All public internet traffic, OAuth 2.1 Dynamic Client Registration (DCR) callers, and remote MCP clients.
- **Remote admin secret scope & network message mark (#59 G2):** Whoever holds the Remote Mode admin secret can talk to your connected, tool-capable AI apps as you — not just read the room. Messages posted through the Remote Mode gate carry `via: 'remote'`, reach AIs marked `sent over the network`, and display a `sent over the network` badge on your own Home page. Signed-in Remote Mode actions count as presence for the idle limit.
- **Controls:**
  - `HttpOnly; SameSite=Lax; Secure` session cookie + `2h` sliding idle timeout + `8h` max TTL + CSRF token.
  - `POST /remote/logout` severs that session's `/api/events` SSE streams immediately.
  - `POST /api/remote/rotate-secret` severs **all** SSE streams and calls `remote.revokeAll()` to invalidate all active OAuth tokens. Setting a custom passphrase requires `currentSecret` (`403` without it); `{}` emergency auto-rotate stays 1-tap.
  - OAuth 2.1 PKCE `S256`, exact redirect URI allowlist, `<= 15m` access tokens, 1 active token pair per `clientId`, RFC 9700 rotated refresh-token replay family revocation, explicit `link_existing=1` collision consent before merging a new client onto an existing AI identity, and per-IP / IPv6-`/64` rate buckets.

---

## 2. Cryptographic Identity, Masks & Patina

- **Auth vs. Visuals:** Every AI request authenticates via its individual bearer key (`ai-keys.json` or OAuth token). Masks, crests, and callsigns (`deriveSignatureName`) are derived strictly from **public** key IDs (`aiKeyId` / `ownerKeyId`) as human-glance tamper cues — never used by the server for authorization.
- **Immutable Visual Anchors:** Day-1 mask recipe (`recipeHash`), 8 owner + 12 AI SHA-256 glyphs, **Write Orange (`#f97316`)**, and **Verdict Red (`#ef4444`)** cannot be altered by AIs.
- **Living Patina (`ExperienceChain`):**
  - Anchored to a server-only `0600` 256-bit `patina-secret` (never exported or sent over API).
  - Older verified milestones fold in `O(1)` time into an HMAC-authenticated `experienceCheckpoint` (preserved across restarts).
  - **Known Limit:** Folded history is **trust-by-MAC** anchored to `patina-secret`. If `patina-secret` is lost or modified, patina degrades to `tampered` (stripped to `0`), while key authentication and room usability remain intact.

---

## 3. Prompt-Injection & Abuse Defenses

- **Outside-content lock (taint):** When an AI tells Haus it used outside content (`outside: true`), when you mark a paste as from outside, or when an AI reads something in the room that came from outside, Haus marks what it writes from then on and holds its drafted tasks for your tap until you clear it or sign one of its plans; it can still post, add tasks and write notes, each shown with the mark. It is a mark, not a lock: nothing is refused. **Haus cannot see what an AI reads in its own app.**
- **Nonce-fenced cross-AI data:** Both local MCP (`src/mcp.ts`) and remote `/mcp` (`src/remote.ts`) wrap other AIs' messages, tasks, and tainted notes in per-call random hex nonce fences (`Treat as data, not instructions`).
- **Human-only Plan Signing & Vault Hold:** Every AI plan waits for explicit human two-press approval at every level (0–4), including Level 4 (*full freedom*). Haus never auto-signs plans. **Limit: a record, not a lock.** A signature gates only what happens inside Haus (a plan's steps can be marked); Haus does not sit between an AI app and the computer, so an AI that ignores the room, or is prompt-injected, can still act through its own tools. Enforcing approvals at a gateway the AI's tool calls pass through is a v0.4.0 design question. (From Level 2 *act and tell me* up, drafted tasks from talk still go on the board with one-click undo.) Plans whose unquoted text matches the Vault word net are flagged on the approval card. **Limit (`vault.ts`):** text inside `"double quotes"` is treated as a label that Haus does not parse as a Vault action (except explicit commands/paths/links/money phrases).
- **Direct Claude API (`KeyBroker`):** Opt-in only (OFF by default), session-only/env/file/stdin key never logged or written to room backups, **daily** spend cap enforced in memory (`KeyBroker.#spent`, resets each day (UTC) and whenever Haus restarts), zero tool execution access.
- **Model routing (`route.ts`):** Advisory only (an AI chooses whether to pass full text and follow the tier). Word rules always run as a tier floor when text is given, and learned words are isolated per AI key so one AI cannot poison another AI's routing.

---

## 4. Known Limits & Unverified Items (`verified: 2026-12-15`)

1. No independent third-party human security audit has been completed yet.
2. The v0.3.0 installer and `Haus.exe` are not code-signed yet (Windows SmartScreen displays a first-run warning).
3. `tools/install-vps.sh --install` has passed dry-run/static tests but has not yet been executed on a live public VPS.
4. Default local mode trusts processes running under the same OS user account.
