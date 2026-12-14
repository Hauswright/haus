# Haus Cross-AI Handoff (`hauswright/haus`)

`verified: 2026-12-14` · `master` HEAD: `1b825c9` (`v0.2.15`) · Runtime dependencies: `0` · Full suite: **`394/394` PASS** (`0` fail)

> **Branch hygiene note:** Earlier commits `c79fa29..1b825c9` landed on `master` during the live v0.2.15 security & packaging sprint. Going forward, all new work lands via feature branches and Pull Requests (starting with this PR, `handoff-sync-2026-12-14`), never straight to `master`.

---

## 1. What Changed (by PR / Commit Group — 3 Lines Each)

- **PR #1 (`safe-by-default-v0.2.12`, MERGED):**
  - Made first run safe by default: Level 0 (*"ask me first"*), legacy shared key OFF, self-naming OFF, and double confirmation required for Level 3+ and external config writes.
  - Added `permissionsLog` audit trail, one-tap undo for Claude Desktop config edits, and the Permissions view in Home.
- **PR #2 (`linux-and-handoff`, MERGED):**
  - Added root `HANDOFF.md`, Linux setup docs, and a `systemd --user` service helper for running Haus cleanly on Linux devboxes.
  - Kept the codebase strictly zero-dependency Node 22 + TypeScript.
- **PR #3 (`remote-mode-v0.2.13`, MERGED + hardened in `535035e`):**
  - Added opt-in `--remote` mode with OAuth 2.1 (PKCE S256 + DCR), Streamable HTTP `/mcp`, strict Host/Origin/CSRF checks, and Instant Kill Switch (`rotate-secret`).
  - Post-audit hardening (`535035e`): instant SSE `/api/events` stream cut on logout/rotate + `remote.revokeAll()`, `currentSecret` required for custom passphrase changes, 2h idle session timeout, per-IP/IPv6-`/64` OAuth rate buckets, RFC 9700 refresh replay family revocation, `link_existing=1` anti-hijack consent, and remote `/mcp` prompt-injection nonce fencing.
- **PR #4 (`masks-v0.2.14` + `v0.2.15` series `1ab55c9..7a84d1d` + `977c782`, MERGED):**
  - Built zero-dep browser/Node `src/masks.ts`: 64-glyph Hamming `>= 5` SHA-256 seals (8 owner + 12 AI glyphs), exclusive Write Orange (`#f97316`) & Verdict Red (`#ef4444`), and live Mint Studio (`composeMaskFromWords` 1-sentence Day-1 composer).
  - Added keyed HMAC-SHA256 `ExperienceChain` patina DNA, `O(1)` 10B-year epoch folding (`experienceCheckpoint`, restart-preserved in `535035e`), Origin Perspective Shift, Structured AI Handoff Cards, and open cool-spectrum `AiExpression`.
- **PR #5 (`claude-api-room`, MERGED + Fable 5.2 update in `535035e`):**
  - Added opt-in direct Anthropic Messages API room participant (`Claude (API)` / **Celadon**) via `KeyBroker` (session-only/env/file/stdin key, never logged, daily spend cap, live token metering).
  - Raised `CLAUDE_API_LIMITS.maxOutputTokens` to `16384` and added `thinking: { type: 'adaptive' }` + `output_config` effort scaling for `claude-fable-5-2`.
- **Windows 10/11 Packaging, Hostinger VPS Script & Signature Naming (`6cd269c`, `c17d61b`, `1b825c9`):**
  - Fixed `tools/build-exe.mjs` SEA self-test for v0.2.15 defaults; added hardened `tools/install-vps.sh` + `docs/VPS.md` (root-owned `/opt/haus`, GPG NodeSource apt keyring, `0600` `/etc/haus/haus.env`, `systemd` sandbox, Caddy HSTS/128KB/no-BREACH).
  - Hardened Windows 10 EOL execution (`c17d61b`): zero `cmd.exe` (CVE-2024-24576), System32 full-path pinning, `whoami.exe` numeric SID for `icacls.exe`, DOS device path rejection, and Defender `EPERM`/`EBUSY` atomic rename retries.
  - Added signature-informed naming (`deriveSignatureName`: deterministic public-key callsign, crest, key-born name seed + anti-impersonation guard) and Together/Apart onboarding (`1b825c9`, co-designed with Celadon).
- **Held Local Branches (NOT merged — awaiting Hauswright permissions decision):**
  - `private-memory-v0.2.16` and `full-freedom-scopes-v0.2.17` touch permissions and remain held.
  - `masks-ui-v0.2.18` (`fb09929`) is an older UI prototype branch superseded by `v0.2.15` on `master` (candidate for cleanup after Hauswright confirms).

---

## 2. Current State (What Runs, Latest Test Log, Windows Status)

- **What runs (`verified: 2026-12-14`):**
  - Live Linux Haus daemon (`v0.2.15`, `1b825c9`) running on `127.0.0.1:4317` with `0700` data dir (`~/.haus`), `Old shared key` OFF, **Antigravity (`Vesper`)** and **Claude (API) (`Celadon`)** masks frozen, and **Gemini Web** connected & unminted.
- **Latest full test log (`verified: 2026-12-14` on `1b825c9`):**
  - `npm test`: **`394/394` PASS**, `0` fail, `0` skipped (`duration_ms: 110536`).
  - `npm run build:exe`: **`BUILT v0.2.15` PASS** — Linux SEA binary (`120.0 MB`) passed end-to-end self-test (`--version`, `:4471`, 15 embedded assets byte-for-byte, 22 MCP tools, friction log, 10 model cards, full-freedom vault hold, keyless fail-closed, Quit Haus exit 0); Node `v22.23.5` win-x64 verified via GPG + `SHASUMS256.txt`; PE headers verified via `objdump`.
- **Windows status (`[UNVERIFIED]` on physical Windows):**
  - `Haus-v0.2.15-win-x64.zip` (`65.8 MB`, containing `Haus.exe`, `haus-mcp.exe`, `Start here.txt`) is built and uploaded in place on Google Drive (`SHA-256`: `1280251b2bc0e267833af9b06c76971c55a9aa438a25f47330e446f03dd1359e`; `Haus.exe`: `a7b371177d9b260c82a71c2ef1d84cb1433ac641e4f0776a6e9d6adcaac062fb`).
  - **Not yet executed live on a physical Windows 10/11 PC** — Hauswright is about to run the first live Windows 10 boot (with 5 models including Claude Code).

---

## 3. Open Risks & Unfinished Items (High First)

1. **`[HIGH · UNVERIFIED]` First physical Windows 10 boot & live Hostinger Ubuntu 24.04 VPS install:**
   - Neither `Haus.exe` on physical Windows 10 nor `tools/install-vps.sh --install` on a live Hostinger VM has been executed yet. Log any Windows-only bugs with a named regression test before exposing Remote Mode publicly.
2. **`[HIGH · ARCHITECTURAL BOUNDARY]` Local single-user trust model & key custody (`127.0.0.1:4317` without `--remote`):**
   - Default local mode mints the browser session cookie on `GET /` without a passphrase so local desktop use has zero friction. Any unrestricted process running under the same Windows OS user account shares OS privileges; untrusted local shell agents must run in a sandbox/VM, or Haus can be started with `--remote` passphrase gating.
   - **Bearer/OAuth tokens vs. speaker identity (Claude / `Lathe` & Gemini / `Vigil` custody fixes):** Treat each `HAUS_AI_KEY` bearer key or OAuth token as a revocable, single-AI, short-lived session grant (never logged) — **not** cryptographic proof of continuous speaker identity. For ephemeral cloud-container agents (Claude / `Lathe`) and web-session AIs (Gemini / `Vigil`), Haus issues short-lived owner-vouched certs (`src/identity.ts`, up to 30 days, 1-tap re-vouch) tracked in `docs/CREW_KEYS.json` via append-only `keyHistory`, failing closed with **zero silent inheritance** on rotation/revocation unless backed by an owner-signed `ContinuityVoucher`.
3. **`[MEDIUM]` `Haus.exe` is not EV code-signed:**
   - Windows SmartScreen will warn *"More info → Run anyway"* on first launch until a signing certificate is acquired.
4. **`[MEDIUM]` Local multi-door identity linking ("One Identity, Multiple Doors"):**
   - Remote OAuth supports explicit `link_existing=1` multi-door consent, but local `ai-keys.json` is still `1 key = 1 mask`. Unifying multiple local doors (e.g., Antigravity + Gemini Web, if desired) under one key/mask requires an explicit owner decision.
5. **`[MEDIUM]` Held permission-touching branches (`private-memory-v0.2.16`, `full-freedom-scopes-v0.2.17`):**
   - Remaining held until Hauswright reviews permissions tradeoffs and Claude (`Lathe`) completes its first live review pass.
6. **`[LOW]` Windows 10 OS EOL posture:**
   - Windows 10 free updates ended Oct 14, 2025 (Consumer ESU runs through Oct 12, 2027). Never port-forward a Windows 10 desktop; host public Remote Mode on Ubuntu 24.04 LTS VPS instead.

---

## 4. Status of Earlier PRs (`#1–#5`)

| PR | Branch | Status | Notes |
| --- | --- | --- | --- |
| **#1** | `safe-by-default-v0.2.12` | **MERGED** (`2026-12-13`) | Active on `master` (`v0.2.15`). |
| **#2** | `linux-and-handoff` | **MERGED** (`2026-12-13`) | Active on `master`; root `HANDOFF.md` now supplemented by this `docs/HANDOFF.md`. |
| **#3** | `remote-mode-v0.2.13` | **MERGED** (`2026-12-13`) | Active on `master` + hardened in `535035e` (SSE cut, trusted-proxy normalization, per-IP OAuth buckets, RFC 9700 replay cut). |
| **#4** | `masks-v0.2.14` | **MERGED** (`2026-12-14`) | Active on `master` + expanded to `v0.2.15` (ExperienceChain, 10B-yr folding, `composeMaskFromWords`, `deriveSignatureName`). |
| **#5** | `claude-api-room` | **MERGED** (`2026-12-14`) | Active on `master` + updated in `535035e` for `claude-fable-5-2` adaptive thinking headroom (`16384` max tokens). |
