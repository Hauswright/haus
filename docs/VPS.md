# Running Haus on a Hostinger VPS (Ubuntu 24.04)

Haus Remote Mode (`--remote`) stays strictly on `127.0.0.1:4317` behind **Caddy** (automatic HTTPS) so your browser, **claude.ai**, **gemini.google.com**, and other MCP clients can connect securely from anywhere — with instant kill-switch revocation and per-IP rate limiting via `--trust-proxy 127.0.0.1`.

## Before you run the installer (2 minutes on Hostinger)
1. **Pick OS:** Choose **Ubuntu 24.04 LTS** (plain OS, no control panel needed).
2. **Point a domain or subdomain:** In your DNS panel, add an **A record** pointing e.g. `haus.yourdomain.com` -> your Hostinger VPS IPv4 address.
3. **Open Hostinger's Browser Terminal** (or SSH in from your Windows PC: `ssh root@<VPS_IP>`).

## One-command setup on the VPS
Because `hauswright/haus` is a private repository, clone it once (with a read-only GitHub Personal Access Token or deploy key) or copy the folder to `/opt/haus`, then run the installer:

```bash
git clone https://github.com/hauswright/haus.git /opt/haus
sudo bash /opt/haus/tools/install-vps.sh --install haus.yourdomain.com
```

Want to inspect the exact `systemd` unit and `Caddyfile` first without changing anything?
```bash
bash /opt/haus/tools/install-vps.sh --print-only haus.yourdomain.com
```

## What the installer configures automatically
- **Node.js 22+** and built `dist/main.js` under `/opt/haus`.
- **Dedicated non-root `haus` user** with `0700` data directory `/var/lib/haus` and `UMask=0077`.
- **Hardened `systemd` service** (`haus-remote.service`) running:
  `--no-open --remote --public-url https://haus.yourdomain.com --trust-proxy 127.0.0.1`
- **Caddy reverse proxy** with automatic Let's Encrypt HTTPS and `flush_interval -1` so SSE events & live Claude streaming work smoothly.
- **UFW firewall** allowing only ports `22` (SSH), `80` (ACME HTTPS renewal), and `443` (HTTPS) — port `4317` is never exposed directly to the internet.

## First sign-in & rotating your passphrase
1. Read your auto-generated 256-bit admin passphrase (stored `0600`, never printed to logs):
   ```bash
   sudo cat /var/lib/haus/remote-admin-secret
   ```
2. Open `https://haus.yourdomain.com/` and sign in with that passphrase.
3. Rotate the passphrase anytime from inside Haus (`POST /api/remote/rotate-secret`) — rotating immediately invalidates all old browser cookies.
4. Connect remote AIs via OAuth MCP URL: `https://haus.yourdomain.com/mcp`.

## Updating Haus later
```bash
cd /opt/haus && git pull --ff-only origin master && npm ci && npm run build
sudo systemctl restart haus-remote.service
```
