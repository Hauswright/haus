# Running Haus on a Hostinger VPS (Ubuntu 24.04)

Haus Remote Mode (`--remote`) stays strictly on `127.0.0.1:4317` behind **Caddy** (automatic HTTPS) so your browser, **claude.ai**, **gemini.google.com**, and other MCP clients can connect securely from anywhere — with instant kill-switch revocation and per-IP/subnet rate limiting via `--trust-proxy 127.0.0.1`.

## Before you run the installer (2 minutes on Hostinger)
1. **Pick OS:** Choose **Ubuntu 24.04 LTS** (plain OS, no control panel needed) and enable **SSH key authentication** (disable root password SSH login).
2. **Point a domain or subdomain:** In your DNS panel, add an **A record** pointing e.g. `haus.yourdomain.com` -> your Hostinger VPS IPv4 address.
3. **Open Hostinger's Browser Terminal** (or SSH in from your Windows PC: `ssh root@<VPS_IP>`).

## One-command setup on the VPS
Because `hauswright/haus` is a private repository, clone it once using a **read-only GitHub deploy key** (recommended over personal tokens) to `/opt/haus`, then run the installer:

```bash
git clone https://github.com/hauswright/haus.git /opt/haus
sudo git -C /opt/haus checkout --detach v0.3.0   # install a release tag, not whatever master is
sudo bash /opt/haus/tools/install-vps.sh --install haus.yourdomain.com
```

Want to inspect the exact `systemd` unit and `Caddyfile` first without changing anything?
```bash
bash /opt/haus/tools/install-vps.sh --print-only haus.yourdomain.com
```

## Security Hardening Configured Automatically
- **GPG-verified Node.js 22+** (installed via signed apt keyring, zero `curl | bash` scripts) and `npm ci --ignore-scripts`.
- **Root-owned read-only `/opt/haus` (`root:root`, `.git` mode `0700`):** The non-root `haus` daemon cannot modify application code or read `.git/config`, preventing privilege escalation on future upgrades.
- **Locked `0700` `/var/lib/haus` & root-only `0600` `/etc/haus/haus.env`:** Secrets (like `ANTHROPIC_API_KEY`) live in `/etc/haus/haus.env` (`0600` `root:root`), loaded by `systemd` before dropping capabilities (`CapabilityBoundingSet=`, `ProtectSystem=strict`, `ProtectProc=invisible`, `MemoryMax=512M`).
- **Hardened Caddy TLS edge:** HSTS, `128KB` request body cap, stripped untrusted `X-Forwarded-Host`/`Forwarded`/`X-Real-Ip` headers, `flush_interval -1` for SSE streaming, and compression excluded on `/api/*`, `/oauth/*`, `/remote/*`, and `/mcp` (prevents BREACH CSRF side-channels).
- **UFW firewall** allowing only ports `22` (SSH), `80` (ACME HTTPS renewal), and `443` (HTTPS) — port `4317` is never exposed to the internet.

## First sign-in & rotating your passphrase
1. Read your auto-generated 256-bit admin passphrase (stored `0600`, never printed to logs):
   ```bash
   sudo cat /var/lib/haus/remote-admin-secret
   ```
2. Open `https://haus.yourdomain.com/` and sign in with that passphrase.
3. Rotate the passphrase anytime (`POST /api/remote/rotate-secret`) — rotating immediately invalidates all old browser cookies, closes all open SSE event streams, and revokes active OAuth tokens. **Keep your admin passphrase private:** whoever holds it can talk to your connected, tool-capable AI apps as you (messages sent through Remote Mode are marked `sent over the network` when AIs read them).
4. Connect remote AIs via OAuth MCP URL: `https://haus.yourdomain.com/mcp`. Note: Haus's 4 owner-reserved OAuth registration slots only apply to registrations carrying the owner's signed-in cookie; an AI app's own unauthenticated registration request will still receive HTTP `429` during an active registration flood until the flood clears.

## Starting Remote Mode by hand
`--remote` refuses to start unless it is told what stands in front of it: `--trust-proxy 127.0.0.1` behind Caddy or nginx (each visitor then has their own sign-in limit), or `--no-proxy` when nothing does. Without either, every visitor through a proxy would share one limit of five wrong sign-ins a minute, and anyone could lock you out.

## Emergency SSH tunnel fallback
If you ever cannot reach your public domain (or want to sign in without going through the public reverse proxy), forward Haus's loopback port over SSH:
```bash
ssh -L 4317:127.0.0.1:4317 user@your-vps
```
Then open `http://127.0.0.1:4317/remote/login` in your local browser and sign in with your admin passphrase. Direct loopback connections over SSH are exempt from remote rate limits.

## Updating Haus later
```bash
cd /opt/haus && sudo git fetch --tags && sudo git checkout --detach vX.Y.Z && sudo npm ci --ignore-scripts && sudo npm run build   # vX.Y.Z = the new release tag
sudo systemctl restart haus-remote.service
```
