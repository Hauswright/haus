# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| `v0.4.3` | Yes |
| `v0.4.2` | No: update to v0.4.3 (in Claude API's prompt, a line in an AI's message can no longer be written to look like one of yours) |
| `v0.4.0` | No: update to v0.4.3 (clearer wording, including what a signature does and does not do; "Masks" are now called "Key marks"; no security fix) |
| `v0.3.5` | No: update to v0.4.3 (the work record: hash-linked, signed with the Home key, checkable from an export, from v0.4.0) |
| `v0.3.4` | No: update to v0.4.3 (each AI's key mark is drawn from its key alone, from v0.3.5) |
| `v0.3.3` | No: update to v0.4.3 (a recovery key counts only once part of it is typed back, from v0.3.4) |
| `v0.3.2` | No: update to v0.4.3 (Institution mode by default: add-ons off and unreachable, from v0.3.3) |
| `v0.3.1` | No: update to v0.4.3 (Home protection choice before the first AI connects, from v0.3.2) |
| `v0.3.0` | No: update to v0.4.3 (outside-review fixes in v0.3.1) |
| `< 0.3.0` | No |

---

## Reporting a Vulnerability (Private Only)

**Please do not open public GitHub Issues or Pull Requests for security vulnerabilities.**

Use **GitHub Private Vulnerability Reporting** on this repository (`Security` tab → **Report a vulnerability**), or email **security@hauswright.com** if you have no GitHub account. Include:
1. Affected file(s), route(s), or commit SHA.
2. Minimal reproduction steps or proof-of-concept.
3. Impact assessment (what boundary is crossed).

**Response target:** We aim to acknowledge reports within **72 hours** and coordinate a tested fix (with a named attack regression test) before public disclosure.

---

## Safe Harbor

Good-faith security research conducted against your own local instance of Haus (or a test instance you own) in accordance with this policy is welcomed and appreciated. Never test against third-party instances you do not own.

---

## Explicit Boundaries & Known Scope

Before reporting, please review [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md):

- **Local single-user desktop boundary (default `127.0.0.1:4317` without `--remote`):** Bare `GET /` returns `401` and sets no cookie; from v0.4.3 Home is at `http://<random>.localhost:4317`, new at each start, and the fixed address serves only the AI tools. Home opens via the per-start `0600` `open-home.html` launch file (`?t=<launchSecret>`) and requires a port-scoped `X-Haus-Session` header on `/api/*`. The launch secret is single use (v0.3.1). Any unrestricted process running under the **same OS user account** still shares that user's OS privileges (including `%APPDATA%\Haus` / `~/.haus`).
- **Same-user programs, including AI apps with their own tools (outside review, 2026-12-17, finding 1):** Claude Code, Antigravity, Gemini CLI and similar apps run commands and read files as you, so they are inside this boundary, not outside it. Such a program can read `%APPDATA%\\Haus` / `~/.haus`, including each AI's connection key in its app's settings file (finding 5), and can open Home the way Haus does. What v0.3.1 does about it: the launch file works once and is deleted when used; opening Home again (`POST /launch/renew`, which needs the `ai-token` file) ends the session already open, so a second holder is visible, not silent; and with a **Home password** set, signing a plan, raising a level or an AI's limit, letting paused AIs back in, clearing an outside-content mark and replacing the recovery key ask for the password every time. Without a Home password, a same-user program can still act as you in Home. Windows Hello confirmation is not built.
- **Untrusted local OS / EOL OS kernels:** Haus cannot patch underlying OS vulnerabilities (such as unpatched Windows 10 kernels without Microsoft ESU). Never expose a Windows 10 desktop directly to the public internet; host Remote Mode on a patched Linux VPS behind TLS (see `docs/VPS.md`).
- **Data at rest (E1):** `room.json`, `ai-keys.json`, and `patina-secret` are sealed with `HAUSENC1` (AES-256-GCM with per-purpose HKDF keys). On Windows, Haus starts Windows PowerShell (`System32\WindowsPowerShell\v1.0\powershell.exe`), hidden, once at startup to wrap/unlock `master.key.dpapi` via Windows DPAPI (`CurrentUser` scope; key bytes travel over stdin/stdout only, never in script text; no silent fallback to a plain key file). On Linux/macOS (or with explicit `--allow-keyfile-fallback`), `master.key` sits beside the data (a copied folder can be opened). Damaged sealed files fail closed and are never overwritten or renamed. **Known limits:** E1 keeps the files secret at rest; it does not detect a file replaced by someone who can write the data folder (valid plain files found on disk are adopted, sealed, logged as `seal-plain-adopted`, and surfaced in a standing notice in Home; replacing a sealed file with an older sealed copy from the same key is also not detected).
- **Home password (optional, #68):** with a password set, the install key in your Haus folder opens only with the password (plus the Windows account on Windows: HKDF over scrypt(password) and a DPAPI-wrapped device key). Haus starts locked; while locked Home is closed, the install key is zero-filled and every AI route (except the local hello check), `/mcp` and every page through Remote Mode answers 423. JavaScript cannot guarantee no other copy of a secret stays in process memory. It does not protect against malware running as the person while Home is unlocked, or a keylogger; a forgotten password is reset only with the recovery key. **Copies made earlier:** the install key itself is made once and is not replaced when you set a password, change it or make a new recovery key. Someone who has a copy of your folder from before the password (or an old copy with the old password or recovery key) can open files written later too, if they also get those.
- **Locked store (E2, optional, human-only):** `locked-store.enc` is encrypted with a user passphrase (12-character minimum — 12 characters is a floor, not a strength check; single repeated character refused; no stored hash) via clamped `scrypt` (`N=2^17`, `r=8`, `p=1`, `maxmem` fixed in code) + `HAUSENC1`. No `/ai/*` route, `/mcp` tool, Claude API prompt, SSE event, `/api/export`, or `/api/diagnostics` carries anything from it, locked or unlocked. Decryption happens inside the Haus process (in Remote Mode, that is the server — unlocked is one state for the whole Haus process, so every signed-in Remote Mode session sees the store while it is unlocked) and locks automatically on Quit Haus and after 15 minutes idle. **Forgotten passphrase:** if you forget your passphrase, those notes are gone for good; Haus has no reset button (to start over, delete `locked-store.enc` from your Haus data folder by hand). **Known limit:** the 12-character floor and in-memory unlock backoff slow guessing through Haus only; against a stolen `locked-store.enc` file, the `scrypt` cost is the defense.
- **Connected AI apps keep their own powers (#59):** Haus gives an AI no way to click, type, run a command or open a file on your computer. The AI apps you connect can, with their own tools, and Haus cannot see or stop that. The level you set in Haus and the plans you sign are rules Haus asks each AI to follow; what an AI app is able to do on your computer is decided by that app's own permission settings. Leave its own "ask before acting" prompts on.
- **Screen-control AIs (important):** An AI that can see and control your screen (an app that clicks and types for you) can press Haus buttons as if it were you, including signing a plan. Haus can't tell its clicks from yours. While one is running, quit Haus, or lock it if you set a Home password. Plan signing is limited to the person at the Home window; Haus cannot tell a person's click from a click made by software acting as that person.
- **Visual/audio identity cues:** Key marks and key-derived callsigns are **human-glance tamper cues only**. Server authorization relies strictly on cryptographic keys and tokens, never display strings or visuals.

---

## Verifying Releases

Every Windows release ships with `SHA256.txt` listing the SHA-256 of `Haus-v0.4.3-setup.exe`, `Haus-v0.4.3-setup.zip` and `Haus-v0.4.3-win-x64.zip`. On Windows PowerShell:

```powershell
Get-FileHash .\Haus-v0.4.3-setup.exe -Algorithm SHA256
Get-FileHash .\Haus-v0.4.3-win-x64.zip -Algorithm SHA256
# For signed releases (see docs/SIGNING.md):
Get-AuthenticodeSignature .\Haus.exe, .\haus-mcp.exe | Format-List Path, Status, SignerCertificate
```

You can also inspect the source and build locally with `npm ci && npm test && npm run build:exe`.
