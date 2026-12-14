#!/usr/bin/env bash
# Haus Linux helper: preview, install, or remove a local-only systemd --user service.
# Strictly local (127.0.0.1:4317). Writes nothing unless --install-service or --uninstall-service is passed.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NODE_BIN="$(command -v node || true)"
SERVICE_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
SERVICE_FILE="$SERVICE_DIR/haus.service"
DATA_DIR="${HAUS_HOME:-$HOME/.haus}"

reject_newlines() {
  local label="$1" val="$2"
  if [[ "$val" == *$'\n'* || "$val" == *$'\r'* ]]; then
    echo "error: $label must not contain newlines" >&2
    exit 1
  fi
}

# Escape a value for double-quoted systemd ExecStart / Environment / WorkingDirectory directives.
sd_escape() {
  local s="$1"
  s="${s//\\/\\\\}"
  s="${s//\"/\\\"}"
  s="${s//%/%%}"
  s="${s//\$/\$\$}"
  printf '%s' "$s"
}

check_node_version() {
  if [[ -z "$NODE_BIN" ]]; then
    echo "error: node not found on PATH (Node.js >= 22.5 required)" >&2
    exit 1
  fi
  if ! "$NODE_BIN" -e 'const [M, m] = process.versions.node.split(".").map(Number); process.exit(M > 22 || (M === 22 && m >= 5) ? 0 : 1)'; then
    echo "error: Node.js >= 22.5 required (found $("$NODE_BIN" -v 2>/dev/null || echo unknown) at $NODE_BIN)" >&2
    exit 1
  fi
}

print_service() {
  local node_path="${NODE_BIN:-/usr/bin/node}"
  reject_newlines "ROOT" "$ROOT"
  reject_newlines "DATA_DIR" "$DATA_DIR"
  reject_newlines "NODE_BIN" "$node_path"

  local esc_root esc_node esc_main esc_data
  esc_root="$(sd_escape "$ROOT")"
  esc_node="$(sd_escape "$node_path")"
  esc_main="$(sd_escape "$ROOT/dist/main.js")"
  esc_data="$(sd_escape "$DATA_DIR")"

  cat <<EOF
[Unit]
Description=Haus local Home service (127.0.0.1 only)

[Service]
Type=simple
WorkingDirectory="$esc_root"
ExecStart="$esc_node" "$esc_main" --no-open
Environment="HAUS_HOME=$esc_data"
UMask=0077
NoNewPrivileges=yes
PrivateTmp=yes
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
EOF
}

case "${1:---help}" in
  --print-service)
    print_service
    ;;
  --install-service)
    if [[ "${EUID:-$(id -u)}" -eq 0 ]]; then
      echo "error: do not run --install-service as root; run as your normal user account" >&2
      exit 1
    fi
    check_node_version
    if [[ ! -f "$ROOT/dist/main.js" ]]; then
      echo "error: $ROOT/dist/main.js not found; run 'npm run build' first" >&2
      exit 1
    fi
    mkdir -p "$DATA_DIR"
    if [[ ! -L "$DATA_DIR" ]]; then
      chmod 700 "$DATA_DIR"
    fi
    mkdir -p "$SERVICE_DIR"
    tmp_unit="$(mktemp "$SERVICE_DIR/haus.service.XXXXXX")"
    trap 'rm -f "$tmp_unit"' EXIT
    print_service > "$tmp_unit"
    chmod 644 "$tmp_unit"
    mv -f "$tmp_unit" "$SERVICE_FILE"
    trap - EXIT
    echo "Wrote $SERVICE_FILE (data dir: $DATA_DIR; node: $NODE_BIN)"
    if command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
      systemctl --user daemon-reload
      systemctl --user enable haus.service
      systemctl --user restart haus.service
      echo "Enabled and restarted haus.service (http://127.0.0.1:4317/)"
      echo "Tip: on headless boxes, run 'loginctl enable-linger $USER' so the service stays running after logout."
    else
      echo "Note: systemd user manager is unavailable in this session; unit saved at $SERVICE_FILE."
      echo "Start manually with: \"$NODE_BIN\" \"$ROOT/dist/main.js\" --no-open"
    fi
    ;;
  --uninstall-service)
    if [[ "${EUID:-$(id -u)}" -eq 0 ]]; then
      echo "error: do not run --uninstall-service as root; run as your normal user account" >&2
      exit 1
    fi
    if command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
      systemctl --user disable --now haus.service 2>/dev/null || true
    fi
    rm -f "$SERVICE_FILE"
    if command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
      systemctl --user daemon-reload || true
    fi
    echo "Removed $SERVICE_FILE (data in $DATA_DIR was left untouched)"
    ;;
  --help|-h)
    echo "Usage: bash tools/install-linux.sh [--print-service | --install-service | --uninstall-service]"
    ;;
  *)
    echo "error: unknown option: $1" >&2
    echo "Usage: bash tools/install-linux.sh [--print-service | --install-service | --uninstall-service]" >&2
    exit 2
    ;;
esac
