# Changelog

## v0.1.00 (2026-12-13): the first build you can run
Security review round 9 (REVIEWS.md): 0 High; 2 Medium fixed. Built on Node 22.24.0: run the build with that Node.
The first Haus that starts: `Haus.exe` for Windows, one file, nothing to install.

### Added
- Your AI can suggest your Home's setup (look and how freely it may act) from what it knows about you; you preview it and choose "Use this setup" or "No thanks". Connecting your AI is the first step.
- **Home, the room.** Running Haus opens a local service on `127.0.0.1:4317` and your browser at Home. You and your
  own AIs write in one thread; it is kept in `room.json` in your data folder (`%APPDATA%\Haus`) and nowhere else.
- **Your own AI joins as a tool.** Claude Desktop, Claude Code or Gemini (Antigravity CLI) starts `Haus.exe --mcp`
  itself and gets six tools: read the room, wait for you, post, propose a plan, check a plan, diagnostics. Haus never
  signs in to or starts an AI.
- **Plans only you sign.** An AI proposes a plan with steps; the card in the room has Sign and Decline. A plan is
  decided once. The AI door has no route that signs. The tab title shows `(1) Haus` while a plan waits.
- **Connect tab.** One button adds Haus to Claude Desktop's settings (only the `mcpServers.haus` entry; the old file
  is copied aside first; a file that isn't valid JSON is left untouched and you are told). A Store install's own
  settings copy is filled in too when it is there. The line for Claude Code and the JSON for Gemini are there to copy.
- **AI pause (kill switch).** One button in the room: while it is on, every AI route answers 423, a waiting AI is let
  go, and the tool tells the AI you paused it. It lasts across restarts until you resume. No AI can resume it.
- **Extras:** who last checked in ("Claude last checked in at 12:03"); save a copy of the room as JSON; diagnostics to
  show and copy (version, system, counts, event log; never message text, and the account name is cut from the
  folder path); the look chosen under "Change the look" is carried into the room; the page reconnects by itself and
  gets a new pass after Haus restarts; a welcome on first run that names the first step; a tab icon.
- **Build:** `npm run build:exe` bundles the app (esbuild), embeds every page as an asset in a Node single-executable
  blob, injects it (postject) into the official Windows `node.exe` of the same Node version (sha256 checked against
  nodejs.org's `SHASUMS256.txt`), and writes `build/release/<version>/` with `Haus.exe`, `Start here.txt`, the zip and
  `SHA256.txt`. The same blob is injected into this machine's node and run as a check.

### Kept from the security core
- Listens on 127.0.0.1 only and answers only to its own host name (421 otherwise).
- Browser writes need the HttpOnly SameSite=Strict cookie and this address as Origin; AI calls need the secret from
  the data folder; neither works on the other's door. JSON only, 64 KB at most (413), strict CSP, text shown as text.

### Tests
- 206 tests (`npm test`), 33 of them new: `room-store` (plain text, whole-file saves, damaged file set aside, a plan
  decided once), `room-server` (421, cookie and Origin, AI secret, an AI cannot sign, pause 423, 413, export,
  diagnostics, look, the Claude Desktop button), `room-mcp` (the tool run as an AI app runs it), `connect`.
- `npm run browser-check`: a headless browser walks the first run, a signed and a declined plan, the pause, the tabs,
  the look, and a restart, with no console error or blocked load.
- `npm run build:exe` runs the built Linux twin: `--version`, every embedded page byte for byte, the MCP handshake.

### Known issues
- **Haus.exe has not been run on Windows yet.** It was checked as a file only (64-bit PE, the blob and fuse inside,
  no signature block). The first run on the owner's PC is the test.
- **Not code-signed:** Windows SmartScreen warns on first run ("More info", "Run anyway"). The file's properties and
  icon still say Node.js.
- The Store-install settings path for Claude Desktop comes from community reports, not from Anthropic's docs.
- Any program running as you on this PC can reach Home the way your browser does. Haus guards against web pages
  and against the AI door; it cannot guard against other software you run under your own account.
- An AI is in the room only while you talk with it in its own app.
- Moving `Haus.exe` breaks the Claude Desktop entry until the button is pressed again.
