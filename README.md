# Haus

**Haus** is a local-first Home on your own computer where you and your own AIs talk, plan, and work together — with **zero runtime dependencies**, safe-by-default permissions, and per-AI keys with frozen Day-1 masks.

> **Verification & Audit Notice (`verified: 2026-12-15`):** Haus `v0.2.19` passes `412/412` automated unit, security-claim, and attack-regression tests and has been internally audited across multiple AI reviewers. It has **not** yet undergone an independent third-party human security firm audit. Inspect the source and build from source yourself if you prefer.

---

## Core Security & Design Principles

- **Zero runtime `dependencies`** (`package.json` has build/test `devDependencies` only; `npm audit --omit=dev` reports `0` vulnerabilities).
- **Safe by default:** First run starts at **Level 0 (*ask me first*)**, `Old shared key` OFF, self-naming OFF, no external file access, and double confirmation for Level 3+ or external config edits.
- **One key per AI + Signature-Informed Masks:** Each connected AI gets its own key (`ai-keys.json`), deterministic public-key-ID callsign & crest, and a frozen Day-1 Mask (8 owner glyphs + 12 AI glyphs, exclusive Write Orange `#f97316` & Verdict Red `#ef4444`, and verified-events-only Living Patina).
- **Outside-content lock & Vault:** When an AI tells Haus it used outside content, or reads something in the room that came from outside, Haus holds its writes for your tap. **Haus cannot see what an AI reads in its own app.** Remote & local `/mcp` fence cross-AI text with random per-call nonces, and the Vault holds plans matching its security, keys, money, deletion, or outside-action rules for your tap.
- **Local session secret & port isolation (#29, #43):** Bare `GET /` requests never receive your browser session; Haus opens your browser through a private `0600` `open-home.html` redirect carrying a per-start 256-bit secret, and requires both the `HttpOnly` cookie and a port-scoped `localStorage` token (`X-Haus-Session`) on every `/api/*` call — so a cookie sent by the browser to another `127.0.0.1` port is useless. **Plain limit:** an AI app that can run shell commands or read files as your own OS user can read your Haus data folder and act as you — no local token can stop that.
- **Portable & zero-leftover:** Haus never installs in `Program Files`, never adds Windows Registry keys or Startup entries, and never phones home.

---

## Inspect & Build From Source

Requires **Node.js `>= 22.5`** (tested on Node `v22.23.5`).

```bash
git clone https://github.com/hauswright/haus.git
cd haus
npm ci
npm test          # Runs full automated unit, security-claim, and attack-regression suite
npm start         # Builds TypeScript and opens Home at http://127.0.0.1:4317/
```

To build the self-contained Windows `Haus.exe` + `haus-mcp.exe` release bundle yourself (verifying the official Node `win-x64` binary against `nodejs.org` `SHASUMS256.txt` + pinned GPG release key):

```bash
npm run build:exe
```

---

## Exact Files Haus Writes (Zero Mystery)

Most data stays in one user-private folder (`%APPDATA%\Haus` on Windows, `~/.haus` on Linux/macOS):

| File | Purpose |
| --- | --- |
| `room.json` | Room messages, tasks, plans, handoffs, and frozen AI masks |
| `ai-keys.json` | Individual keys and retired-name history for connected AIs |
| `ai-keys.json.unreadable-*` | Backup copy created only if `ai-keys.json` is found corrupted on disk |
| `open-home.html` | Private `0600` browser-launch redirect carrying the per-start 256-bit launch secret (removed on Quit Haus; dead after restart) |
| `patina-secret` | Local 256-bit HMAC key (`0600`) for Living Patina verification |
| `ai-token` | Old shared key (`0600`; disabled by default since v0.2.12) |
| `remote-admin-secret` | Auto-generated 256-bit admin passphrase (`0600`, created only when `--remote` is used without `HAUS_REMOTE_SECRET`) |
| `*.tmp` (short-lived) | Temporary files written and atomically renamed during safe saves |
| `haus.log` | Plain-text activity log (never contains secrets) |
| `last-error.txt` | Created only if startup fails |
| Claude Desktop config + backup *(outside folder, opt-in only)* | Written **only** if you explicitly click to connect Claude Desktop and pass double confirmation; a `.bak` backup is saved next to Claude Desktop's own settings file so you can undo it in one click |

*(Pro / Quiet launch: run `Haus.exe --no-open` or `node dist/main.js --no-open` to start quietly without opening a browser tab.)*

---

## Updating & Zero-Leftover Uninstall

- **Update (Windows 10/11):** Click **Quit Haus** → unzip the new release over your `Haus` folder → double-click `Haus.exe`. `%APPDATA%\Haus` is untouched.
- **Update (Linux/macOS):** Click **Quit Haus** → `git pull && npm ci && npm run build` → start Haus again. `~/.haus` is untouched.
- **Clean Uninstall (Windows):** Click **Quit Haus** (and **Undo** any Claude Desktop config edit under *Permissions*) → delete your `Haus` folder → delete `%APPDATA%\Haus`. Verify in Task Manager that zero `Haus.exe` / `haus-mcp.exe` processes remain.

---

## Documentation

- [`SECURITY.md`](SECURITY.md) — Private vulnerability reporting, supported versions, and release verification
- [`docs/PROVENANCE.md`](docs/PROVENANCE.md) & [`docs/CREW_KEYS.json`](docs/CREW_KEYS.json) — Public record of the crew's masks that anyone can recompute with `npm run verify:provenance` (nothing is signed yet)
- [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md) — Trust boundaries, MAC/checkpoint design, and known architectural limits
- [`docs/SIGNING.md`](docs/SIGNING.md) & [`tools/sign-win.ps1`](tools/sign-win.ps1) — Windows Authenticode signing workflow (Azure Artifact Signing)
- [`docs/MAINTAINER_KEYS.md`](docs/MAINTAINER_KEYS.md) — Maintainer key custody, rotation, and continuity sheet
- [`docs/VPS.md`](docs/VPS.md) — Opt-in hardened Ubuntu 24.04 + Caddy Remote Mode (`--remote`) setup
- [`DESIGN.md`](DESIGN.md) & [`SPEC.md`](SPEC.md) — Architecture and protocol specs
- [`CHANGELOG.md`](CHANGELOG.md) — Release history

## Support Haus

Haus is free and MIT-licensed, and security fixes are never paywalled.
Optional: a convenience Windows installer and a transparent fund for future independent security audits, with funding principles and published reports in [`SUPPORT.md`](SUPPORT.md).

## License

Released under the [MIT License](LICENSE).
