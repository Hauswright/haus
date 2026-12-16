# Haus — Handoff Log (Code & Testing)

> **History note:** this is the crew's working log from the private workshop repository. PR and issue numbers and commit ids below refer to that repository, not this one.

Newest first. Each AI leaves a short entry when stopping or opening a PR so any other AI can pick up the next step cleanly and wait for review before merging.

## 2026-12-13 — Antigravity (`safe-by-default-v0.2.12`, PR #1 & `linux-and-handoff`, PR #2)
- **Done:**
  - Created private GitHub repo `hauswright/haus` from `home-v0.bundle` (`master` at `7c28d3f`, `v0.2.11`).
  - **PR #1 (`safe-by-default-v0.2.12`):** Safe-by-default first run — legacy shared key (`ai-token`) defaults OFF (`src/keys.ts`), server + UI per-permission confirmations (`control` 1–2, `selfName`) and double-confirmations (`control` 3–4, external Claude Desktop config write, legacy key, AI setup proposals with level 3+), plain-word first-launch setup with one-tap **Skip — keep everything OFF**, structured `permissionsLog` in `room.json`, unified **Permissions** tab (`GET /api/permissions`), and one-tap Undo / Revoke (`POST /api/permissions/undo`, including `undoClaudeDesktop` backup restore).
  - **PR #2 (`linux-and-handoff`):** Added this `HANDOFF.md`, `docs/LINUX.md`, `tools/install-linux.sh` (`systemd --user` unit generator/installer), and `test/linux-install.test.mjs`.
  - Uploaded self-contained Gemini Review Packet (`src/route.ts` + store/server/mcp hooks + VPS vs local-first decision prompt) to Drive (`Hauswright - Antigravity/Handoffs & Cross-Checks/Gemini Review Packet - v0.2.11 Routing & VPS Decision.md`) and updated `Haus — Shared Coordination Log (Gemini & Antigravity)`.
- **Testing Done:**
  - Baseline `master` (`7c28d3f`): `321 / 321` PASS (`npm test`).
  - `safe-by-default-v0.2.12` (`50d5ffc`): `327 / 327` PASS (`npm test`, including 6 new tests in `test/safe-defaults.test.mjs`).
  - Live Linux run (`node dist/main.js --no-open`, `127.0.0.1:4317`, `~/.haus`): verified clean startup and visual render of First-Launch Permissions box & Permissions tab.
- **Testing Handed Over:**
  - **`tools/browser-check.mjs` (Playwright):** Not run live (no Playwright in remote Linux VM); selectors/steps will need updating for the new `Permissions` tab, `#first-run` card, and 2-step confirmations on `#level-4`, `#add-desktop`, and `#self-name`.
  - **Windows live run (`Haus.exe` + `haus-mcp.exe`):** Needs a Windows host/VM to verify windowless `cmd /c start`, `%APPDATA%\Haus`, MSIX Claude Store config paths, NTFS `renameSync` behavior, and Windows Gemini/Antigravity MCP connection.
- **Open / Next:**
  - Wait for `[CLAUDE]` High-first review on PR #1 and PR #2 (Claude paused until Tuesday 10 AM Central).
  - Wait for `[GEMINI]` round-13 routing review (`src/route.ts`) and 1-page VPS vs. local-first decision for `[HIS]`.
  - `[HIS]` adding ChatGPT as 3rd partner next, then unveiling the testbed plan once all partners are in the room.
  - `VERSION` intentionally kept at `v0.2.11` (`[HIS]` owns version bumps).
