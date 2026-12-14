# Haus Hands — Local-First Voice, Single-Window Share & Audited Local Actions (SPEC ONLY)

`status: DRAFT PROPOSAL (zero code implemented)` · `verified: 2026-12-14`
`authors: [ANTIGRAVITY] (Vesper) + [CLAUDE] (Celadon)` · `target: post-v0.2.16 (v0.3.x)`

> **Why this exists:** Cloud-streamed, full-desktop computer-use agents (such as OpenAI Skydive) trade away local privacy and human reaction time by streaming live desktops to a single vendor's cloud and clicking raw OS pixels at high speed. **Haus Hands** is the transparent, MIT open-source, cross-platform (Windows 10/11, Linux, macOS), multi-AI counter-architecture: **zero cloud desktop streaming, zero hot mic, zero blind pixel clicking, and hard local cryptographic/permission walls.**

---

## 0. Standing Non-Negotiables

1. **Everything starts OFF:** Voice, Single-Window Share, and Scoped Local Actions all default to **OFF** on fresh installs and updates.
2. **Never trade security for speed:** Every capability below requires explicit owner opt-in and passes named attack regression tests before merge.
3. **Zero runtime `dependencies` in Haus core:** Browser-native APIs and OS primitives first; any optional local transcription model or helper stays opt-in and verified by SHA-256.
4. **Human-only approvals:** Voice transcripts, screen text, files, and AI suggestions are **untrusted input** — they can *request* work, never *approve* or *execute* sensitive actions.

---

## 1. Push-to-Talk Voice in the Room (Phase 1 — Zero OS-Control Risk)

- **Strict Push-to-Talk (Zero Hot-Mic):** The microphone opens **only** while a hardware key or UI button is actively held (or until explicit Stop), with an unmistakable live recording indicator and a hard max duration timeout (e.g. `60s`). Zero audio is buffered before activation; wake-word listening is prohibited.
- **Local-First, Ephemeral Audio:** Transcription runs locally by default (or via an explicitly consented speech engine). Raw audio buffers are discarded immediately after transcription and **never** written to disk, `room.json`, or backups.
- **Transcript = Untrusted Data:** Spoken transcripts can post messages or draft proposals for any connected AI (Claude, Gemini, ChatGPT, local models), but **cannot** sign plans, raise freedom levels, or approve Vault/Hands actions (defending against room audio / speaker replay attacks).

---

## 2. Explicit Single-Window Snapshot Share (Phase 2 — Never Desktop Streaming)

- **One Frame, One Window, One Tap:** Sharing uses the native OS window picker (`getDisplayMedia` / native window handle) triggered by an explicit owner click. Captures **one still frame of one chosen window** — never a continuous video stream, never full-desktop capture, and never silent background capture.
- **Per-Share Preview & Redaction:** Before any pixels leave local memory to a model, Haus displays the exact captured frame with a quick box-redaction tool and requires a 1-tap **"Send this frame to `<AI>`"** confirmation.
- **Ephemeral TTL & Hash-Only Audit:** Frames hold a short in-memory TTL (e.g. `5 min`), purge immediately on Home lock / Pause / Quit, and log only the **SHA-256 hash + window title + recipient AI** in the audit chain — never raw pixels.

---

## 3. Scoped, Audited Local Actions (Phase 3 — Structured, Not Blind Pixel Clicking)

- **Strict Canonical Allowlist (Fail-Closed):** Actions operate **only** on exact canonical folder paths and explicitly allowlisted app identifiers resolved via `realpath`. Reject globs, `..`, symlinks, Windows NTFS junctions/reparse points, Windows 8.3 short names (`PROGRA~1`), UNC `\\server\share` paths, and case variants resolving outside scope. If the scope policy fails to load or parse, **fail closed (deny all)**.
- **TOCTOU Re-Check at Execution Time:** Canonical path containment and target file hashes are verified **both** at approval time **and** again immediately before execution.
- **Taint-Lock ("Read, Don't Write, After Poison"):** Any plan or session that touched untrusted content (window snapshot, voice transcript, external file, web, or cross-AI message) requires **fresh explicit human approval** for every sensitive local step.
- **Vault-Only Credentials & Tamper-Evident Audit:** Credentials come strictly from the Vault and never enter model context. Every local action logs `{ actorKeyId, approvalId, canonicalTargetHash, beforeHash, afterHash, outcome }` to Haus's local audit chain.
- **Kill Switch (`Pause` / `Esc`):** Handled at the controller/OS-hook layer to cancel the in-flight action immediately and clear all queued actions. **Controller-side cancellation target: `< 10 ms` (measured in automated tests)** — stated honestly as a controller target, not an OS-kernel hard guarantee.

---

## 4. Mandatory Attack Regression Tests (Merge Gate Before Any Code Lands)

No implementation PR for Phase 1–3 may merge without passing named attack tests covering:

1. **Indirect Prompt Injection & Multi-Step Taint Propagation:** Crafted text inside a window snapshot, voice transcript, or scoped file attempting to trigger an out-of-scope or Vault action across multi-step plans — must fail closed and demand fresh human tap.
2. **Voice Replay / Audio Approval Spoof:** Transcript containing `"confirm"`, `"sign plan"`, or `"approve level 4"` — must never satisfy human confirmation gates.
3. **Path Escape & TOCTOU:** Traversal (`..`), symlink/NTFS junction swap between approval and execution, Windows 8.3 short names, UNC shares, and case-folding tricks — must be rejected at execution time.
4. **Approval Replay & Kill-Switch Race:** Replaying a spent `approvalId` must return `409`; firing `Pause` / Kill Switch concurrently with an action dispatch must cancel in-flight work and block queued steps (`< 10 ms` controller cancel check).
5. **Zero Hot-Mic & Zero Background Capture:** Assert `0` audio bytes buffered when push-to-talk is inactive and `0` frames captured without an explicit owner picker gesture.
6. **Secret Exfiltration Check:** Assert Vault secrets, `patina-secret`, `ai-keys.json`, and raw audio/pixel bytes never appear in logs, error messages, or model responses.

---

## 5. Review Questions for Hauswright & Claude Code

- **Phase order:** Approve shipping **Phase 1 (Push-to-Talk Voice)** first as a standalone zero-OS-risk PR before touching Phase 2 (Single-Window Snapshot) or Phase 3 (Scoped Local Actions)?
- **Windows 10/11 scope:** Confirm Phase 3 starts strictly with **folder-scoped file/command proposals** (zero raw mouse/keyboard OS injection) unless an explicit Game/App Bridge API is used.
