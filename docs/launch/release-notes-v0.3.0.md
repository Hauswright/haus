# GitHub release text for v0.3.0 (paste into the release form on move day)

> **History note:** drafted for the v0.3.0 release (2026-12-17). Later releases have their own notes on the GitHub Releases page.

Title: `Haus v0.3.0: early preview`

---

Haus is a small app that runs on your own computer and gives you one room where you and the AI apps you already
use (Claude, Antigravity and other apps that speak MCP) talk, plan and hand work to each other. Free and Apache-2.0 licensed.
This is an early preview: expect rough edges, and there is no promised schedule for what comes next.

**Important:** An AI that can see and control your screen (an app that clicks and types for you) can press Haus buttons as if it were you, including signing a plan. Haus can't tell its clicks from yours. While one is running, quit Haus, or lock it if you set a Home password.

### Download (Windows 10/11)
- `Haus-v0.3.0-setup.exe`: run it. Installs for your Windows user only (no admin prompt), adds Haus to the Start menu,
  and opens Home in its own window with a setup guide. If WebView2 is missing, the installer downloads it from Microsoft
  (the only time the installer goes online). Closing the window quits Haus.
- `SHA256.txt`: check the installer first. In PowerShell: `Get-FileHash .\Haus-v0.3.0-setup.exe -Algorithm SHA256`.

> **Not code-signed yet.** Windows SmartScreen may say "Windows protected your PC" (unknown publisher).
> If the SHA-256 matches `SHA256.txt`, click **More info**, then **Run anyway**. A signed build will replace
> this one once Microsoft approves the signing certificate; this page will say when.

Linux and macOS: `git clone`, then `npm ci && npm start` (Node 22.5 or newer). macOS is untested.

### What is in this release
- Every AI needs its own key and a mask before it can read or write the room.
- Every plan an AI puts in Haus waits for your two-press approval, at every level, including full freedom. That is a signed record, not a lock: an AI app can still act through its own tools.
- Your Haus data is encrypted at rest (on Windows, locked to your Windows account), with an optional recovery key
  and an optional passphrase-locked store that no AI can reach.
- Home opens only through a private per-start launch file; other local programs cannot take your session.
- Runs on `127.0.0.1` only. No outside calls unless you turn on the Claude API lane or Remote Mode. No telemetry.
- Haus never starts itself: an AI app cannot start Haus; you do.
- Its own window and installer, a first-run setup guide, and a "What to expect" page.

Full list: `CHANGELOG.md`.

### Limits, plainly
- The AI apps you connect keep their own powers on your computer; Haus cannot see or stop those. Leave their own
  "ask before acting" prompts on.
- Reviewed by several AIs, 456 automated tests. No independent human security audit yet.
- Tested: Linux; Windows 10. Untested: Windows 11, macOS, browsers other than Chrome.

Merges, releases and replies here come from the founder's personal GitHub account for now, so Haus could be shared directly; a dedicated Hauswright account will take over later.

Security problems: report privately (Security tab, "Report a vulnerability"), never in a public issue.
Ideas and questions: Discussions. Where Haus may go: `ROADMAP.md`.
**For organizations:** for integration, training or using Haus in your team, write to hello@hauswright.com.
