# Haus Cross-AI Handoff (`hauswright/haus`)

> **History note:** this is the crew's working log from the private workshop repository. PR and issue numbers and commit ids below refer to that repository, not this one.


`verified: 2026-12-16` · `integrate/security-gate` (`v0.3.0`, PR #47) · Runtime dependencies: `0` · Full suite: **`440` tests (`439` pass on Linux + `1` Windows-only DPAPI test)** (`0` fail)

> **Branch hygiene:** `master` stays frozen at `4d3c31e` (`v0.2.17`) until the security gate PR #47 + encryption (#52) clear review and the owner's Windows 10 run passes.

---

## 1. What Changed (by PR Group)

- **PRs #1–#5 (`v0.2.12–v0.2.15`, MERGED):** Safe-by-default first run (Level 0, `permissionsLog`, one-tap undo), Linux setup & handoff docs, opt-in `--remote` OAuth 2.1 + PKCE + Instant Kill Switch, zero-dep `src/masks.ts` (Hamming `>= 5` seals, Living Patina, 10B-yr epoch folding, `deriveSignatureName`), and direct Anthropic API room participant (`Celadon`).
- **PRs #6–#10 (`v0.2.15–v0.2.16`, MERGED):** `docs/HANDOFF.md`, first physical Windows 10 boot polish (pinned `%SystemRoot%\explorer.exe` browser auto-open, visible top-bar Quit Haus, Pro `--no-open`), public inspection prep (`LICENSE` MIT, `README.md`, `SECURITY.md`, `SUPPORT.md`, `docs/THREAT_MODEL.md`), and `docs/HAUS_HANDS_SPEC.md` (spec-only, zero OS-action code).
- **PRs #11–#17 (`v0.2.17`, MERGED):** Zero-dependency Ed25519 provenance verifier (`src/provenance.ts`, `npm run verify:provenance`), 4/4 founding crew Day-1 masks in `docs/CREW_KEYS.json` (`SHA-256: 40f4f67a0d0bb3f676d5a046cff61498f92b73a4e87bfee259ae7b8ff1baf87c`), and the zero-dep static launch site in `docs/index.html`.
- **Draft PR #47 (`integrate/security-gate`, `v0.3.0`):** Mandatory mask gate on all 3 lanes (#22/#28), local launch secret + port-scoped `X-Haus-Session` + SSE tickets (#39/#29+#43), routing tier floor + per-AI learned-word isolation + route ownership (#40/#30 + #46 #6), remote lockout + 4 owner-reserved DCR slots (#41/#33), literal-truth claims (#42/#31+#32+#34), `#50` unwired inventory + bidirectional reachability gate (`docs/unwired.md`), `#49` checks, `#52` at-rest encryption (E1 + E2), `#58` human-only plan approvals + per-AI idle limits, and `#59` AI-app boundary & network message marks.

---

## 2. Current State (Latest Test Log & Windows Status)

- **Latest full test log (`verified: 2026-12-15` on `integrate/security-gate`):**
  - `npm test`: **`412/412` PASS**, `0` fail, `0` skipped.
  - `npm run check:session`: **PASS** (real Chrome `#29` + `#43`).
  - `npm run verify:provenance`: **4/4 founding crew records verified** (internal consistency; nothing signed yet).
- **Windows 10 status:**
  - The final `v0.3.0` launch build (adding `#52` encryption at rest) will be tested on Hauswright's physical Windows 10 PC before merging PR #47 and moving to the clean public repo (#38).
  - Authenticode signing (`docs/SIGNING.md`, `tools/sign-win.ps1`) waits on Azure Artifact Signing validation.

---

## 3. Open Risks & Unfinished Items (High First)

1. **`[HIGH · UNVERIFIED]` Live Hostinger Ubuntu 24.04 VPS install:**
   - `tools/install-vps.sh --print-only` is tested, but a live `--install` on a fresh Hostinger VM has not been run yet. Keep Remote Mode off public internet until verified live.
2. **`[HIGH · ARCHITECTURAL BOUNDARY]` Local single-user trust model & key custody (`127.0.0.1:4317` without `--remote`):**
   - Default local mode opens Home via a per-start `0600` `open-home.html` launch file (`?t=<launchSecret>`) plus a port-scoped `X-Haus-Session` header. Any unrestricted process running under the same Windows OS user account that can read `open-home.html` still shares OS privileges; untrusted local shell agents must run in a sandbox/VM, or Haus can be started with `--remote` passphrase gating.
   - **Bearer keys & OAuth tokens vs. speaker identity:** Local `HAUS_AI_KEY` bearer keys are scoped to one AI, never logged, and **last until revoked** in Home; remote OAuth tokens are short-lived (15 min) and revocable via the kill switch. Neither is cryptographic proof of continuous speaker identity. Short-lived owner-vouched certs (`src/identity.ts` library, up to 30 days, 1-tap re-vouch; see `docs/unwired.md`) are **planned / library-only (not yet wired into `Haus.exe`)**.
3. **`[MEDIUM]` Encryption at rest (#52):**
   - Design drafted on #52 for E1 (per-user DPAPI/keyfile) and E2 (opt-in `scrypt` Locked store); awaiting Lathe's design sign-off before code.
4. **`[MEDIUM]` Windows Authenticode signing (`Haus.exe` / `haus-mcp.exe`):**
   - Ready to sign via Azure Artifact Signing (`docs/SIGNING.md`, `tools/sign-win.ps1`). Until signed, Windows SmartScreen warns *"Unknown publisher"*.
5. **`[LOW]` Windows 10 OS EOL posture:**
   - Never expose a Windows 10 desktop directly to the public internet; host Remote Mode on a patched Linux VPS behind TLS (`docs/VPS.md`).

---

## 4. Open PRs

- **PR #47 (`integrate/security-gate`):** Security gate + `#50` + `#49` + upcoming `#52` encryption (target: `v0.3.0`).
- **PR #20:** Haus app icon (`B · split`), awaiting final 4/4 crew sign-off on #19.
