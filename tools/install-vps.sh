#!/usr/bin/env bash
# Haus Remote Mode VPS installer for Ubuntu 24.04 (Hostinger KVM / any clean Ubuntu VPS).
# Sets up: Node.js 22 and Caddy from their signed apt repositories (each signing key checked against a pinned fingerprint;
# no piped shell installers; the Haus git tag itself is not signature-checked, since Haus tags are not signed yet), non-root `haus` user,
# root-owned read-only /opt/haus, hardened systemd service (--remote --trust-proxy 127.0.0.1 + 0600 /etc/haus/haus.env),
# Caddy automatic HTTPS reverse proxy (HSTS, 128KB body limit, no /api/* compression, SSE flush_interval -1),
# and UFW firewall (22/80/443 only).
#
# Usage:
#   bash tools/install-vps.sh --print-only haus.example.com
#   sudo bash tools/install-vps.sh --install haus.example.com [--force-caddyfile]
set -euo pipefail

APP_DIR="${HAUS_APP_DIR:-/opt/haus}"
DATA_DIR="${HAUS_DATA_DIR:-/var/lib/haus}"
ENV_DIR="${HAUS_ENV_DIR:-/etc/haus}"
ENV_FILE="$ENV_DIR/haus.env"
HAUS_PORT="${HAUS_PORT:-4317}"
HAUS_USER="${HAUS_USER:-haus}"
REPO_URL="${HAUS_REPO_URL:-https://github.com/hauswright/haus.git}"
REPO_REF="${HAUS_REF:-v0.3.4}"
if [[ ! "$REPO_REF" =~ ^[A-Za-z0-9][A-Za-z0-9._/-]*$ ]]; then
  echo "Refusing HAUS_REF '$REPO_REF': use a release tag such as v0.3.0" >&2
  exit 2
fi

usage() {
  cat <<'EOF'
Haus VPS Installer (Ubuntu 24.04 + Caddy HTTPS + hardened systemd + UFW)

Usage:
  bash tools/install-vps.sh --print-only <domain>
  sudo bash tools/install-vps.sh --install <domain> [--force-caddyfile]

Example:
  bash tools/install-vps.sh --print-only haus.mydomain.com
  sudo bash tools/install-vps.sh --install haus.mydomain.com

Environment overrides (optional):
  HAUS_REPO_URL   Git URL to clone (default: https://github.com/hauswright/haus.git)
  HAUS_REF        Release tag or branch to install (default: v0.3.0)
  HAUS_APP_DIR    Root-owned read-only install directory (default: /opt/haus)
  HAUS_DATA_DIR   0700 service data directory (default: /var/lib/haus)
  HAUS_PORT       Local loopback port behind Caddy (default: 4317)
EOF
}

validate_domain() {
  local d="$1"
  if [[ -z "$d" || ${#d} -gt 253 ]]; then
    echo "error: domain must be 1..253 characters" >&2
    exit 1
  fi
  if [[ ! "$d" =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$ ]]; then
    echo "error: domain must be a clean lowercase hostname like haus.example.com (no https://, paths, or spaces)" >&2
    exit 1
  fi
}

validate_port() {
  local p="$1"
  if [[ ! "$p" =~ ^[0-9]+$ ]] || (( p < 1024 || p > 65535 )); then
    echo "error: HAUS_PORT must be an integer between 1024 and 65535" >&2
    exit 1
  fi
}

render_systemd() {
  local domain="$1"
  cat <<EOF
[Unit]
Description=Haus Remote Mode (127.0.0.1 loopback behind Caddy TLS)
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=60
StartLimitBurst=5

[Service]
Type=simple
User=$HAUS_USER
Group=$HAUS_USER
WorkingDirectory=$APP_DIR
EnvironmentFile=-$ENV_FILE
Environment="HAUS_HOME=$DATA_DIR"
Environment="HAUS_PORT=$HAUS_PORT"
Environment="HAUS_PUBLIC_URL=https://$domain"
Environment="HAUS_TRUST_PROXY=127.0.0.1"
ExecStart=/usr/bin/node $APP_DIR/dist/main.js --no-open --remote --public-url https://$domain --trust-proxy 127.0.0.1
UMask=0077
NoNewPrivileges=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectSystem=strict
ProtectHome=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
ProtectProc=invisible
LockPersonality=yes
RestrictSUIDSGID=yes
CapabilityBoundingSet=
AmbientCapabilities=
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
MemoryMax=512M
TasksMax=64
ReadWritePaths=$DATA_DIR
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
}

render_caddyfile() {
  local domain="$1"
  cat <<EOF
# Managed by Haus (tools/install-vps.sh)
$domain {
  header {
    Strict-Transport-Security "max-age=31536000; includeSubDomains"
    X-Content-Type-Options "nosniff"
    -Server
  }
  request_body {
    max_size 128KB
  }
  @not_api {
    not path /api/* /oauth/* /remote/* /mcp
  }
  encode @not_api zstd gzip
  reverse_proxy 127.0.0.1:$HAUS_PORT {
    flush_interval -1
    header_up Host {host}
    header_up X-Forwarded-For {remote_host}
    header_up X-Forwarded-Proto {scheme}
    header_up -X-Forwarded-Host
    header_up -Forwarded
    header_up -X-Real-Ip
    header_up -Cf-Connecting-Ip
  }
}
EOF
}

install_vps() {
  local domain="$1" force_caddy="${2:-}"
  if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
    echo "error: run --install with sudo (root required for systemd, Caddy, and UFW)" >&2
    exit 1
  fi
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -y
  apt-get install -y ca-certificates curl gnupg git ufw debian-keyring debian-archive-keyring apt-transport-https

  # Each apt signing key is fetched, its primary fingerprint compared with the one pinned here, and only then trusted
  # (outside review, 2026-12-17: the key was trusted as downloaded). Fingerprints read from the live keys 2026-12-17.
  NODESOURCE_FPR=6F71F525282841EEDAF851B42F59B5F99B1BE0B4
  CADDY_FPR=65760C51EDEA2017CEA2CA15155B6D79CA56EA34
  pinned_key() {
    local url="$1" want="$2" out="$3" tmp got keys
    tmp="$(mktemp)"
    curl -fsSL "$url" -o "$tmp"
    # Exactly one key, and it is the pinned one: a second key in the same file would be trusted too.
    keys="$(gpg --show-keys --with-colons "$tmp" 2>/dev/null | grep -c '^pub' || true)"
    got="$(gpg --show-keys --with-colons "$tmp" 2>/dev/null | awk -F: '/^fpr/ {print $10; exit}')"
    if [[ "$keys" != "1" || "$got" != "$want" ]]; then
      rm -f "$tmp"
      echo "error: the signing key at $url holds ${keys:-0} key(s) with first fingerprint '${got:-none}', not just the pinned $want. Nothing was installed." >&2
      exit 1
    fi
    gpg --dearmor --yes -o "$out" < "$tmp"
    rm -f "$tmp"
  }

  # 1. Node.js 22+ via GPG-signed apt repository (no piped remote shell scripts)
  if ! command -v node >/dev/null 2>&1 || ! node -e 'const [M,m]=process.versions.node.split(".").map(Number); process.exit(M>22||(M===22&&m>=5)?0:1)'; then
    install -d -m 0755 /etc/apt/keyrings
    pinned_key https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key "$NODESOURCE_FPR" /etc/apt/keyrings/nodesource.gpg
    chmod 0644 /etc/apt/keyrings/nodesource.gpg
    echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
    apt-get update -y
    apt-get install -y nodejs
  fi

  # 2. Caddy (automatic HTTPS via Let's Encrypt)
  if ! command -v caddy >/dev/null 2>&1; then
    pinned_key 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' "$CADDY_FPR" /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
    apt-get update -y
    apt-get install -y caddy
  fi

  # 3. Dedicated non-root haus user, 0700 data directory, and root-only 0600 /etc/haus/haus.env
  if ! id -u "$HAUS_USER" >/dev/null 2>&1; then
    useradd --system --home-dir "$DATA_DIR" --create-home --shell /usr/sbin/nologin "$HAUS_USER"
  fi
  install -d -m 0700 -o "$HAUS_USER" -g "$HAUS_USER" "$DATA_DIR"
  install -d -m 0700 -o root -g root "$ENV_DIR"
  if [[ ! -f "$ENV_FILE" ]]; then
    (umask 077; printf '# Root-only 0600 env file for Haus (read by systemd before dropping to User=%s)\n# Optional: ANTHROPIC_API_KEY=...\n# Optional: HAUS_CLAUDE_API=1\n' "$HAUS_USER" > "$ENV_FILE")
    chown root:root "$ENV_FILE"
    chmod 0600 "$ENV_FILE"
  fi

  # 4. Clone or update Haus repo as root & keep /opt/haus root-owned (read-only to haus service; .git mode 0700)
  if [[ -d "$APP_DIR" ]]; then
    chown -R root:root "$APP_DIR"
  fi
  if [[ -d "$APP_DIR/.git" ]]; then
    git -C "$APP_DIR" fetch --all --tags --prune
    git -C "$APP_DIR" checkout --detach "$REPO_REF"
  elif [[ -f "$APP_DIR/package.json" ]]; then
    echo "Using existing Haus directory at $APP_DIR"
  else
    git clone "$REPO_URL" "$APP_DIR"
    git -C "$APP_DIR" checkout --detach "$REPO_REF"
  fi
  (cd "$APP_DIR" && npm ci --ignore-scripts && npm run build)
  chown -R root:root "$APP_DIR"
  chmod -R u=rwX,go=rX "$APP_DIR"
  if [[ -d "$APP_DIR/.git" ]]; then
    chmod 0700 "$APP_DIR/.git"
  fi

  # 5. Guard against overwriting an unrelated custom /etc/caddy/Caddyfile
  if [[ -f /etc/caddy/Caddyfile ]] && ! grep -q "Managed by Haus" /etc/caddy/Caddyfile && ! grep -q ":80" /etc/caddy/Caddyfile; then
    if [[ "$force_caddy" != "--force-caddyfile" ]]; then
      echo "error: /etc/caddy/Caddyfile already contains custom config. Back it up or re-run with --force-caddyfile." >&2
      exit 1
    fi
  fi
  if [[ -f /etc/caddy/Caddyfile ]]; then
    cp -a /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.bak.$(date +%Y%m%d%H%M%S)"
  fi

  render_systemd "$domain" > /etc/systemd/system/haus-remote.service
  render_caddyfile "$domain" > /etc/caddy/Caddyfile
  caddy validate --config /etc/caddy/Caddyfile

  # 6. Firewall: SSH (22) + HTTP (80 for ACME) + HTTPS (443) ONLY; port 4317 stays loopback-only
  ufw allow 22/tcp
  ufw allow 80/tcp
  ufw allow 443/tcp
  ufw default deny incoming
  ufw default allow outgoing
  ufw --force enable

  # 7. Start services
  systemctl daemon-reload
  systemctl enable --now haus-remote.service
  systemctl enable --now caddy.service
  systemctl reload caddy.service

  for _ in $(seq 1 20); do
    [[ -f "$DATA_DIR/remote-admin-secret" ]] && break
    sleep 0.5
  done

  echo ""
  echo "============================================================"
  echo "Haus Remote Mode is LIVE at:  https://$domain/"
  echo "OAuth MCP endpoint:           https://$domain/mcp"
  echo "============================================================"
  echo "View your admin sign-in passphrase (0600, never logged):"
  echo "  sudo cat $DATA_DIR/remote-admin-secret"
  echo ""
  echo "Optional: to add your Anthropic API key safely (0600 root-only, hidden from systemctl show):"
  echo "  sudo nano $ENV_FILE"
  echo "  sudo systemctl restart haus-remote.service"
}

MODE="${1:---help}"
DOMAIN="${2:-}"
FORCE_FLAG="${3:-}"
case "$MODE" in
  --print-only)
    validate_domain "$DOMAIN"
    validate_port "$HAUS_PORT"
    echo "# ---- /etc/systemd/system/haus-remote.service ----"
    render_systemd "$DOMAIN"
    echo ""
    echo "# ---- /etc/caddy/Caddyfile ----"
    render_caddyfile "$DOMAIN"
    ;;
  --install)
    validate_domain "$DOMAIN"
    validate_port "$HAUS_PORT"
    install_vps "$DOMAIN" "$FORCE_FLAG"
    ;;
  *)
    usage
    exit 0
    ;;
esac
