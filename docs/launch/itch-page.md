# itch.io page text for Haus (paste into the project's edit page)

**Short description (tagline field):** A local-first, open-source room where you and your AIs (Claude, Gemini, MCP apps) work together, with a record of who did what.

**Tags (itch allows 10):** ai, mcp, local-first, open-source, self-hosted, privacy, productivity, claude, gemini, windows

**Classification:** Tool. **Platforms:** Windows. **Pricing:** "$0 or donate", no suggested amount (owner, 12-16 afternoon).

---

## Haus

**The problem:** when people and AIs work together, anyone who relies on the result, from a city IT team to one
person, can't tell who did what, or whether the record was changed.

**The goal:** a signed, unbroken work history for groups of people and AIs that institutions and people can verify.
Haus v0.3.0 is the start of it: one room on your own computer where you and the AI apps you already use talk, plan and
hand work to each other. Each AI must wear a mask, and under the mask is its own revocable key, so your room shows which
AI did what.

**Built now:** rooms, AI connections, masks, plan signing, encryption at rest.
**Planned:** the tamper-evident log switched on, faces grown from that history, guests in an Over Mask, approvals that
really block where AI tools pass through Haus, and games you play with your AIs. Roadmap: https://github.com/hauswright/haus/blob/master/ROADMAP.md

**Important:** An AI that can see and control your screen (an app that clicks and types for you) can press Haus buttons as if it were you, including signing a plan. Haus can't tell its clicks from yours. While one is running, quit Haus, or lock it if you set a Home password.

**Your computer, your rules**
- Runs on your machine only. No accounts, no ads, no telemetry. (The installer downloads Microsoft's WebView2 only if your PC lacks it.)
- Every plan an AI puts in Haus waits for your approval, at every level. That is a record, not a lock: your AI apps keep their own powers, so leave their own "ask before acting" prompts on.
- Your Haus data is encrypted at rest, locked to your Windows account.
- Free and open source (Apache-2.0). Donations are optional and support the work; everyone gets the same build.

**Install**
1. Download `Haus-v0.3.0-setup.exe` and run it. It installs for your Windows user only, with no admin prompt.
2. Open Haus from the Start menu. Home opens in its own window.
3. The setup guide walks you through connecting an AI and making its mask.

**Not code-signed yet.** Windows may say "Windows protected your PC" (unknown publisher). Compare the installer with
`SHA256.txt` from the GitHub release; if it matches, click More info, then Run anyway. A signed build will replace
this one once Microsoft approves the certificate.

**Status:** early preview (v0.3.0), no promised schedule. Tested on Windows 10 and Linux; Windows 11 and macOS untested. The AI apps you
connect keep their own powers on your computer: leave their own "ask before acting" prompts on.

Source, security policy and roadmap: https://github.com/hauswright/haus

**For organizations:** for integration, training or using Haus in your team, write to hello@hauswright.com.
