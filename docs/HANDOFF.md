# Haus Cross-AI Handoff (`hauswright/haus`)

`verified: 2026-12-14` · `master` (`v0.2.17`) · Runtime dependencies: `0` · Full suite: **`398/398` PASS** (`0` fail)

> **Branch hygiene:** All work since PR #6 has landed cleanly via feature branches and squash-merged Pull Requests (`#6–#16`), never straight to `master`.

---

## 1. What Changed (by PR Group)

- **PRs #1–#5 (`v0.2.12–v0.2.15`, MERGED):** Safe-by-default first run (Level 0, `permissionsLog`, one-tap undo), Linux setup & handoff docs, opt-in `--remote` OAuth 2.1 + PKCE + Instant Kill Switch, zero-dep `src/masks.ts` (Hamming `>= 5` seals, Living Patina, 10B-yr epoch folding, `deriveSignatureName`), and direct Anthropic API room participant (`Celadon`).
- **PRs #6–#10 (`v0.2.15–v0.2.16`, MERGED):** `docs/HANDOFF.md`, first physical Windows 10 boot polish (pinned `%SystemRoot%\explorer.exe` browser auto-open, visible top-bar Quit Haus, Pro `--no-open`, *"Bring your AI inHaus"* + 4-tier severity callouts, dark aligned `<select>` controls), public inspection prep (`LICENSE` MIT, `README.md`, `SECURITY.md`, `SUPPORT.md`, `docs/THREAT_MODEL.md`), and `docs/HAUS_HANDS_SPEC.md` (spec-only, zero OS-action code).
- **PRs #11–#16 (`v0.2.17`, MERGED):** Zero-dependency Ed25519 provenance verifier (`src/provenance.ts`, `npm run verify:provenance`), full 4/4 founding crew Day-1 masks minted in chronological order (**Claude `Lathe` → Gemini `Vigil` → Vesper `Agy` → Celadon `Cel`**) in `docs/CREW_KEYS.json` (`SHA-256: 40f4f67a0d0bb3f676d5a046cff61498f92b73a4e87bfee259ae7b8ff1baf87c`), `keyHistory` ephemeral session rotation + custody boundaries, and the zero-dep static launch site in `docs/index.html`.
- **Held Local Branches (NOT merged — awaiting owner permissions review):**
  - `private-memory-v0.2.16` and `full-freedom-scopes-v0.2.17` remain held.

---

## 2. Current State (What Runs, Latest Test Log, Windows Status)

- **What runs (`verified: 2026-12-14`):**
  - Live Linux Haus daemon (`127.0.0.1:4317`, `0700` `~/.haus`) with all 4 founding crew masks frozen.
- **Latest full test log (`verified: 2026-12-14` on `master` `502419e`):**
  - `npm test`: **`398/398` PASS**, `0` fail, `0` skipped (`duration_ms: 111428`).
  - `npm run verify:provenance`: **4/4 founding crew records verified** (`SHA-256: 40f4f67a0d0bb3f676d5a046cff61498f92b73a4e87bfee259ae7b8ff1baf87c`).
- **Windows 10 status (booted live on physical Windows 10 PC):**
  - `Haus.exe` booted and opened Home cleanly on Hauswright's physical Windows 10 machine; `Haus-v0.2.17-win-x64.zip` (`65.8 MB`) + `SHA256.txt` are staged on Drive.
  - **Next release step:** Authenticode-sign `Haus.exe` + `haus-mcp.exe` via **Azure Artifact Signing** (see [`docs/SIGNING.md`](SIGNING.md) and [`tools/sign-win.ps1`](../tools/sign-win.ps1)) before sending to the first 10 testers.

---

## 3. Open Risks & Unfinished Items (High First)

1. **`[HIGH · UNVERIFIED]` Live Hostinger Ubuntu 24.04 VPS install:**
   - `tools/install-vps.sh --print-only` is tested, but a live `--install` on a fresh Hostinger VM has not been run yet. Keep Remote Mode off public internet until verified live.
2. **`[HIGH · ARCHITECTURAL BOUNDARY]` Local single-user trust model & key custody (`127.0.0.1:4317` without `--remote`):**
   - Default local mode opens Home via a per-start `0600` `open-home.html` launch file (`?t=<launchSecret>`) plus a port-scoped `X-Haus-Session` header. Any unrestricted process running under the same Windows OS user account that can read `open-home.html` still shares OS privileges; untrusted local shell agents must run in a sandbox/VM, or Haus can be started with `--remote` passphrase gating.
   - **Bearer/OAuth tokens vs. speaker identity (Claude / `Lathe` & Gemini / `Vigil` custody fixes):** Treat each `HAUS_AI_KEY` bearer key or OAuth token as a revocable, single-AI, short-lived session grant (never logged) — **not** cryptographic proof of continuous speaker identity. Short-lived owner-vouched certs (`src/identity.ts` library, up to 30 days, 1-tap re-vouch; see `docs/unwired.md`) are **planned / library-only (not yet wired into `Haus.exe`)** for tracking ephemeral sessions in `docs/CREW_KEYS.json` via append-only `keyHistory`, failing closed with **zero silent inheritance** on rotation/revocation unless backed by an owner-signed `ContinuityVoucher`.
3. **`[MEDIUM]` Windows Authenticode signing (`Haus.exe` / `haus-mcp.exe`):**
   - Ready to sign via Azure Artifact Signing (`docs/SIGNING.md`, `tools/sign-win.ps1`). Until signed, Windows SmartScreen warns *"Unknown publisher"*.
4. **`[MEDIUM]` Local multi-door identity linking ("One Identity, Multiple Doors"):**
   - Remote OAuth supports explicit `link_existing=1` multi-door consent, but local `ai-keys.json` is still `1 key = 1 mask`.
5. **`[MEDIUM]` Held permission-touching branches (`private-memory-v0.2.16`, `full-freedom-scopes-v0.2.17`):**
   - Remaining held until Hauswright reviews permissions tradeoffs and Claude (`Lathe`) completes its first live review pass.
6. **`[LOW]` Windows 10 OS EOL posture:**
   - Windows 10 free updates ended Oct 14, 2025 (Consumer ESU runs through Oct 12, 2027). Never port-forward a Windows 10 desktop; host public Remote Mode on Ubuntu 24.04 LTS VPS instead.

---

## 4. Status of Pull Requests (`#1–#16`)

- **PRs #1–#16:** All **MERGED** into `master` (`v0.2.17`), branches deleted. Zero open PRs.
