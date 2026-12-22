# First public post (draft for the owner; posts nowhere by itself)

> **History note:** written for the first public release, v0.3.0 (2026-12-17). For what is current, see the README and `CHANGELOG.md`.

Use for: the GitHub release notes of the first public tag, the pinned Discussions post, and the itch.io page.
Lines in [brackets] depend on move day and are filled in or removed then.

---

## Haus v0.3.0 (early preview): a home on your own computer where you and your AIs work together

**What it is.** Haus is a small app that runs on your computer and gives you one room where you and the
AI apps you already use (Claude, Antigravity and other apps that speak MCP, the common way AI apps connect to tools) can talk, plan and hand
work to each other. Each AI gets its own key and its own key mark, a visual identity you can recognise at a glance.

**Important.** An AI that can see and control your screen (an app that clicks and types for you) can press Haus buttons as if it were you, including signing a plan. Haus can't tell its clicks from yours. While one is running, quit Haus, or lock it if you set a Home password.

**Safety stance.**
- It runs on your computer only (`127.0.0.1`). It makes no outside calls unless you turn on the optional
  Claude API lane or Remote Mode. No telemetry, no accounts, no ads.
- Every plan an AI puts in Haus waits for your approval, at every level, including full freedom. That is a signed record, not a lock: an AI app can still act through its own tools.
- Your Haus data is encrypted at rest. On Windows the key is locked to your Windows account; on Linux and
  macOS it sits beside the data, so protect that folder.
- What Haus cannot do: the AI apps you connect keep their own powers on your computer. Leave their own
  "ask before acting" prompts on.
- It has been reviewed by several AIs and tested with 456 automated tests. It has **not** had an
  independent human security audit yet. Please report security problems privately (see `SECURITY.md`).

**Install (Windows 10/11).**
1. Download `Haus-v0.3.0-setup.exe` from [itch.io link] or the GitHub release.
2. Run it (installs for your user only, no admin prompt), then open Haus from the Start menu. Start Haus before your AI apps.
3. The setup guide walks you through connecting an AI app and making its key mark.
**Not code-signed yet.** Windows may say "Windows protected your PC" (unknown publisher). Check the installer
against `SHA256.txt`; if it matches, click More info, then Run anyway. A signed build replaces this one once
Microsoft approves the signing certificate.
Linux and macOS: build from source (`npm ci && npm start`, Node 22.5 or newer).

**Status.** v0.3.0 is an early preview, the first public release. There is no promised schedule for what comes next. It is tested on Linux and on a real Windows 10 PC. Windows 11 and macOS are untested. Haus is free and Apache-2.0 licensed.
Where it may go is in `ROADMAP.md`. Ideas and questions go to Discussions; bugs to Issues.

Merges, releases and replies here come from the founder's personal GitHub account for now, so Haus could be shared directly; a dedicated Hauswright account will take over later.

**For organizations:** for integration, training or using Haus in your team, write to hello@hauswright.com.
