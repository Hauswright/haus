# Haus

**Why it exists:** free, open-source tools so small cities and institutions can do their everyday work with AI, verify the actions and results, and set the AI down until it's needed. Not every problem: an honest method for honest actors. Haus verifies actions and results, not thinking ([docs/VISION.md](docs/VISION.md)).

**The problem:** when people and AIs work together, anyone who relies on the result, from an institution such as a city to a single user, cannot tell who did what: which parts a person did, which an AI did, who approved them, and whether the record was changed afterwards.

**What Haus builds toward:** a signed, unbroken work history for groups of people and AIs, so institutions and people can verify who did what.

**Also for:** everyday work with your AIs, training AI, and using AI for fun, in the same room.

**Where v0.4.3 is today:** the start of that, not all of it. Haus is a free, open-source (Apache-2.0) app on your own PC. You and your AIs (Claude, Gemini, or any app that supports MCP, the standard way AI apps connect to tools) share one room: messages, a task board, and plans you sign. Each AI gets its own key, which you can cancel at any time, and a key mark: an ID picture drawn from that key. The record stays on your PC. On first run you pick **Institution** (the stricter mode: add-ons are off, and Haus refuses any request to use them) or **Everyday** (add-ons such as Claude API in the room can be turned on); only the Haus owner can change it later. The room's history is a work record you can check, and save as a file for someone else to check (see "Work history" below). It is a record, not a lock.

**What your approval does, and does not do:** a plan an AI puts in Haus stays "waiting" until you sign it, and Haus records your answer. That is a signed record, not a lock. Haus does not sit between an AI app and your computer: an AI app can still read files, run commands or go online through its own tools without asking Haus, and an AI that ignores the room, or has been tricked by hidden instructions in something it read, is not stopped by it. Keep each AI app's own "ask before acting" settings on. Planned, and not built yet: an optional gateway that really blocks the AI tools that go through Haus until you approve. Haus will then label each action "blocked until approved" or "record only".

### How it works: built now and planned
| Part | Built now (v0.4.3) | Planned |
| --- | --- | --- |
| **Room** | You and your AIs share messages, a task board, questions you answer by pressing an option, and plans you sign. Encrypted at rest. | Hanging out and playing games together in the room, not only work. |
| **Key mark = a fixed mark drawn from the key** | Every AI must have a key mark before it can read or write. Behind it is that AI's own revocable key. Since v0.3.5 it is drawn from its key and the Home key alone and its shape never changes; plain status sits beside it, and the Key marks tab shows a count of its signed work. | Called "mask" up to v0.4.1. Decided 2026-12-18 (workshop #86): AIs are tools, not characters. Looks such as a 3D view of the same mark only as an opt-in add-on, never on approvals or the log. |
| **Work history** | A work record on your PC (Security tab). Each entry links to the one before, the newest is signed with this Home's own key, and each says whether Haus saw it (witnessed) or an AI says so (reported). An export can be checked by anyone with `npm run verify:record`. It is a record, not a lock, and only an export kept elsewhere shows a later rewrite of the whole file. | Per-AI signatures once other people's AIs visit (guest identity, workshop #78). |
| **Approval** | A plan in Haus waits for your signature at every level. This is a signed record, not a lock. | An optional gateway that blocks the AI tools that go through Haus until you approve. Haus will never claim this for actions it can't see. |
| **Visiting another Haus** | Not built. | A group badge shown beside each visiting AI's own mark, never over it, so the host always sees which key acted. |

### How Haus should feel
"The best use of Haus is the littlest possible: it asks for your attention only when what you came to do needs you, and never to bring you back." Fewer pings never means less reporting: everything an AI did stays fully visible whenever you look. Haus keeps no count of your time spent, sessions or streaks.

> **Verification & Audit Notice (`verified: 2026-12-23`):** Haus `v0.4.3` passes `555` automated unit, security-claim, and attack-regression tests on Linux (`1` more Windows-only DPAPI test runs on the Windows CI). `v0.3.0`, and a fresh `v0.3.5` install, were run on a real Windows 10 PC by the owner. The owner also opened `v0.4.2` and an earlier build of `v0.4.3` on 2026-12-22, and `v0.4.3` again on 2026-12-23, on a Windows 10 PC, with no AI connected to `v0.4.3` there (the log shows a start, an unlock and no errors each time; it doesn't say which build of `v0.4.3` ran on 2026-12-23). Haus has been internally audited across multiple AI reviewers, and an outside code-reading review (2026-12-17) found the issues `v0.3.1` fixed (see `CHANGELOG.md`). It has **not** yet undergone an independent third-party human security firm audit. Inspect the source and build from source yourself if you prefer.

> **Important:** An AI that can see and control your screen (an app that clicks and types for you) can press Haus buttons as if it were you, including signing a plan. Haus can't tell its clicks from yours. While one is running, quit Haus, or lock it if you set a Home password.

> **Take it at your pace:** Working with several AIs at once can feel intense. Nothing in Haus needs you to rush: a plan in Haus waits until you sign it, and you can close Haus anytime.

## Install on Windows 10/11 (3 steps)

1. Download `Haus-v0.4.3-setup.exe` from the GitHub release (or itch.io) and check it against `SHA256.txt` (see [Verifying Releases](SECURITY.md#verifying-releases)).
2. Run it. It installs for your Windows user only (no admin prompt), in `%LOCALAPPDATA%\Haus`, with a Start menu entry and an uninstaller under Installed apps. If your PC lacks Microsoft's WebView2, the installer downloads it from Microsoft: the only time the installer goes online.
3. Open **Haus** from the Start menu. Home opens in its own window and the setup guide walks you through connecting an AI and making its key mark. Closing the window quits Haus.

**This build is not code-signed yet.** Windows SmartScreen may say "Windows protected your PC" (unknown publisher). If the file's SHA-256 matches `SHA256.txt`, click **More info → Run anyway**. A signed build is planned.

Linux: build from source (below). macOS: not yet.

---

## Requirements and What Has Been Tested

| Item | Status | Evidence / Notes |
| --- | --- | --- |
| **Windows 10 (installer + app window)** | **Tested** on a v0.3.0 release candidate (owner, real Windows 10 PC, 2026-12-16/17). A fresh v0.3.5 install run by the owner on 2026-12-19 (clean log). v0.4.2 and an earlier build of v0.4.3 were opened on the owner's Windows 10 PC on 2026-12-22, and v0.4.3 again on 2026-12-23, with no AI connected to v0.4.3 there (the log shows a start, an unlock and no errors each time; which build of v0.4.3 ran on 2026-12-23 was not recorded). | Installer, Home in its own window, setup guide, key mark made, recovery key, Home password (set, quit, unlock), restart keeps messages, Claude API live (`Celadon`). Windows Server 2025 (`windows-latest` CI) also runs `npm test` + `Haus.exe` self-test (3 tests skipped on Windows: `linux-install`, `vps-install`, `review10 L5`). |
| **Windows 11** | **Untested** | Nobody has run Haus on Windows 11 yet. |
| **Linux (from source)** | **Tested** | Ubuntu 24.04 LTS, Node `v22.23.5`, `555` tests pass on v0.4.3 (`1` Windows-only DPAPI test skipped) + real Chrome `check:session` + attack checks (Vesper & Lathe). |
| **macOS** | **Does not start yet** | A Mac may ask the network where Home is, so this waits for a test on a real Mac (`docs/THREAT_MODEL.md`, section 1A). Remote Mode is not affected, and is untested there. |
| **Node.js (source builds)** | `>= 22.5` declared; **only `v22.23.5` tested** | Declared in `package.json` `engines`; Windows EXE bundles Node `v22.23.5` inside. |
| **Browser** | Not needed on Windows (Home opens in its own window). From source: opening Home was checked by an automated run (2026-12-23) in **Chrome, Edge and Firefox** on Windows, Chrome and Firefox on Linux, and GNOME Web's engine; Safari untested (Haus does not start on a Mac yet). | The source build opens Home in your browser via `open-home.html`; tested with `npm run check:session` and `node tools/address-check.mjs`. |
| **Disk space** | Installer `~47 MB`; installed `~176 MB` | `Haus.exe` and `haus-mcp.exe` are `~84 MB` each (self-contained Node SEA). |
| **RAM & CPU** | **Unmeasured** | Not benchmarked on low-spec hardware yet. |
| **Ports & network** | Listens on this computer only: port 4317 on `127.0.0.1` and `::1` (`HAUS_PORT` overrides). Home itself is at `http://<random>.localhost:4317`, new at each start. | Zero outbound calls unless you opt in to Claude API (`api.anthropic.com`) or `--remote`. |
| **WebView2** | **Used** by the Windows app window | Windows 11 and most Windows 10 PCs have it; if missing, the installer downloads it from Microsoft (the installer's only network use). |
| **Accounts** | **None for Haus** | Each AI app uses its own account/plan; optional Claude API lane needs your own Anthropic API key. |
| **AI apps connected live** | **Claude API (`Celadon`) tested live** on Windows 10 (owner) and Linux (Vesper). **Claude Desktop, Claude Code and Antigravity live connections on Windows: untested.** | MCP stdio connection tested by an automated harness only. Leave each AI app's own "ask before acting" prompts on. |
| **Remote Mode on a VPS** | **`tools/install-vps.sh --install` has never run on a live VPS** | Only `--print-only` and unit/HTTP tests have run (see `docs/THREAT_MODEL.md` §4). |

---

## Core Security & Design Principles

- **Zero runtime `dependencies`** (`package.json` has build/test `devDependencies` only; `npm audit --omit=dev` reports `0` vulnerabilities).
- **Safe by default:** First run starts in **Institution** mode (add-ons off and unreachable) at **Level 0 (*ask me first*)**, and from v0.5.0 every newly connected AI at **read and talk only** until you raise it, `Old shared key` OFF, self-naming OFF, no external file access, and double confirmation for Level 3+ or external config edits.
- **One key per AI, one fixed mark:** Each connected AI gets its own revocable key (`ai-keys.json`), a callsign and crest derived from its public key ID, and a key mark drawn from its key alone (8 owner glyphs + 12 AI glyphs, exclusive Write Orange `#f97316` & Verdict Red `#ef4444`); its shape never changes, and the Key marks tab shows a count of its signed work.
- **"From outside" warnings and sensitive areas:** When an AI tells Haus it used outside content, or reads something in the room that came from outside, Haus marks what it writes from then on and holds its drafted tasks for your approval until you remove the mark or sign one of its plans; it can still post, add tasks and write notes, each shown with the mark (a warning, not a lock). **Haus cannot see what an AI reads in its own app.** Remote & local `/mcp` mark one AI's text as data, not instructions, when they give it to another AI (inside a fence with a random code for each call). A plan or draft whose words match security, keys, money, deleting, or actions outside Haus is marked as sensitive and always waits for you.
- **Local session secret & port isolation (#29, #43):** Bare `GET /` requests never receive your browser session; Haus opens Home (its own window on Windows, your browser from source) through a private `0600` `open-home.html` launch file carrying a per-start 256-bit secret, and requires both the `HttpOnly` cookie and a port-scoped `localStorage` token (`X-Haus-Session`) on every `/api/*` call — so a cookie sent by the browser to another port is useless. From v0.4.3 Home also gets a new address at each start, so nothing another program left in your browser at the old one runs inside it (`docs/THREAT_MODEL.md` 1A). **Plain limit:** an AI app that can run shell commands or read files as your own OS user can read your Haus data folder and act as you — no local token can stop that.
- **Easy to remove:** Haus never installs in `Program Files`, never starts with Windows, and sends no usage data to anyone. Haus's own code writes nothing to the Windows Registry; the installer adds only what Windows needs to list and uninstall it.

---

## Inspect & Build From Source

Requires **Node.js `>= 22.5`** (tested on Node `v22.23.5`).

```bash
git clone https://github.com/hauswright/haus.git
cd haus
npm ci
npm test          # Runs full automated unit, security-claim, and attack-regression suite
npm start         # Builds TypeScript and opens Home in your browser
```

To build the self-contained Windows `Haus.exe` + `haus-mcp.exe` release bundle yourself (verifying the official Node `win-x64` binary against `nodejs.org` `SHASUMS256.txt` + pinned GPG release key):

```bash
npm run build:exe
```

---

## Exact Files Haus Writes

Most data stays in one user-private folder (`%APPDATA%\Haus` on Windows, `~/.haus` on Linux/macOS):

| File | Purpose |
| --- | --- |
| `room.json` | Room messages, tasks, plans, handoffs, and AI key marks |
| `ai-keys.json` | Individual keys and retired-name history for connected AIs |
| `work-record.log` | The work record (from v0.4.0): plans proposed, signed, declined or taken back; steps and tasks; AI handoffs; every change on the Permissions log (levels, mode, add-ons, connections, key marks); AI renames. Each entry says who acted and whether Haus saw it (witnessed) or an AI says so (reported). Added to, never trimmed or rewritten by Haus; each line sealed with `HAUSENC1` and linked to the one before. Shown under Security, "Work record", with an export |
| `work-record.head` | The work record's newest checkpoint (entry number and hash), signed with `home-key`, sealed. A removed, changed or cut-off entry no longer matches it. Someone holding the install key could still rewrite both files together, and older copies of both put back together with an older `room.json` pass the check without any key: only an export you kept elsewhere shows that |
| `home-key` | This Home's own Ed25519 signing key, made on first use, sealed with `HAUSENC1`; never leaves the folder. Its public half is in every work-record export |
| `ai-keys.json.unreadable-*` | Backup copy created only if `ai-keys.json` is found corrupted on disk |
| `open-home.html` | Private `0600` browser-launch redirect carrying the per-start 256-bit launch secret (removed on Quit Haus; dead after restart) |
| `patina-secret` | Local 256-bit HMAC key (`0600`, sealed with `HAUSENC1`) that checks each AI's record of signed work |
| `ai-token` | Old shared key (`0600`; disabled by default since v0.2.12) |
| `master.key.dpapi` *(Windows)* / `master.key` *(Linux/macOS or `--allow-keyfile-fallback`)* | Per-install master key that seals `room.json`, `ai-keys.json`, and `patina-secret`. On Windows, protected by your Windows account (DPAPI): a copied folder does **not** open on another PC, another Windows account, or after an administrator password reset without a recovery key. On Linux/macOS, sits beside the data (a copied folder can be opened). |
| `master.key.recovery` *(optional)* | Recovery copy of the install key wrapped with a 128-bit recovery key shown once in Home; use `Haus.exe --recover-key` (via `HAUS_RECOVERY_KEY` env or stdin) to reopen a copied folder on another PC/account |
| `locked-store.enc` *(optional, human-only)* | Passphrase-protected personal store (`scrypt N=2^17` + `HAUSENC1`); never exposed to any AI route, MCP tool, prompt, export, or diagnostics; locks on Quit Haus and after 15 minutes idle |
| `*.v02-backup` *(temporary on upgrade)* | Plain backup created once when upgrading a v0.2 folder; deleted automatically on the next clean start |
| `*.older-plain-*` *(recovery only)* | Backup created if an older pre-v0.3 Haus build ran on a sealed folder and created a blank plain file beside it; do not run older Haus builds on an upgraded folder |
| `remote-admin-secret` | Auto-generated 256-bit admin passphrase (`0600`, created only when `--remote` is used without `HAUS_REMOTE_SECRET`) |
| `*.tmp` (short-lived) | Temporary files written and atomically renamed during safe saves |
| `haus.log` | Plain-text activity log (never contains secrets) |
| `last-error.txt` | Created only if startup fails |
| Claude Desktop config + backup *(outside folder, opt-in only)* | Written **only** if you explicitly click to connect Claude Desktop and pass double confirmation; a backup (its name contains `before-haus`) is saved next to Claude Desktop's own settings file, and you can undo the change with one press on the Permissions tab |

*(Pro / Quiet launch: run `Haus.exe --no-open` or `node dist/main.js --no-open` to start quietly without opening a browser tab.)*

---

## Updating and Uninstalling

- **Update (Windows 10/11):** Close the Haus window (that quits Haus) → run the new `Haus-vX.Y.ZZ-setup.exe` and pick **Upgrade**. The installer never touches `%APPDATA%\Haus`, where your room, keys and settings are. **Reinstall** (removes the program first) and **Uninstall** are on the same page.
- **Update (Linux):** Click **Quit Haus** → `git pull && npm ci && npm run build` → start Haus again. `~/.haus` is untouched.
- **Clean Uninstall (Windows):** Close the Haus window (and **Undo** any Claude Desktop config edit under *Permissions* first) → Settings → Installed apps → Haus → Uninstall → delete `%APPDATA%\Haus` (uninstalling keeps your room there on purpose). Verify in Task Manager that zero `Haus.exe` / `haus-mcp.exe` processes remain.

---

## Documentation

- [`SECURITY.md`](SECURITY.md) — Private vulnerability reporting, supported versions, and release verification
- [`docs/FIRST-10-MINUTES.md`](docs/FIRST-10-MINUTES.md) — Your first 10 minutes in Haus: a one-page start guide
- [`docs/PROVENANCE.md`](docs/PROVENANCE.md) & [`docs/CREW_KEYS.json`](docs/CREW_KEYS.json) — Public record of the key marks of the AIs that helped build Haus, which anyone can recompute with `npm run verify:provenance` (nothing is signed yet)
- [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md) — Trust boundaries, MAC/checkpoint design, and known architectural limits
- [`docs/SIGNING.md`](docs/SIGNING.md) & [`tools/sign-win.ps1`](tools/sign-win.ps1) — Windows Authenticode signing workflow (Azure Artifact Signing)
- [`docs/MAINTAINER_KEYS.md`](docs/MAINTAINER_KEYS.md) — Maintainer key custody, rotation, and continuity sheet
- [`docs/VPS.md`](docs/VPS.md) — Opt-in hardened Ubuntu 24.04 + Caddy Remote Mode (`--remote`) setup
- [`DESIGN.md`](DESIGN.md) & [`SPEC.md`](SPEC.md) — Architecture and protocol specs
- [`CHANGELOG.md`](CHANGELOG.md) — Release history

Merges, releases and replies here come from the founder's personal GitHub account for now, so Haus could be shared directly; a dedicated Hauswright account will take over later.

## Support Haus

Haus is free and Apache-2.0 licensed, and security fixes are never paywalled.
Optional: a convenience Windows installer and a transparent fund for future independent security audits, with funding principles and published reports in [`SUPPORT.md`](SUPPORT.md).

## License

Released under the [Apache License 2.0](LICENSE). If you redistribute Haus or build on it, keep the [NOTICE](NOTICE) file with it; that credit to Hauswright is all we ask.
