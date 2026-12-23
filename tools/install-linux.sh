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

require_absolute() {
  local label="$1" val="$2"
  if [[ "$val" != /* ]]; then
    echo "error: $label must be an absolute path (got: $val)" >&2
    exit 1
  fi
}

# Per-directive systemd escaping:
# - WorkingDirectory: unquoted path; only % specifiers expand.
sd_escape_wd() {
  local s="$1"
  printf '%s' "${s//%/%%}"
}
# - Environment="K=V": double-quoted; escapes \, ", and % (systemd does NOT expand $ in Environment=).
sd_escape_env() {
  local s="$1"
  s="${s//\\/\\\\}"
  s="${s//\"/\\\"}"
  s="${s//%/%%}"
  printf '%s' "$s"
}
# - ExecStart="...": double-quoted; escapes \, ", %, and $ (systemd expands $VAR in ExecStart=).
sd_escape_exec() {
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
  local node_path="$NODE_BIN"
  if [[ -z "$node_path" ]]; then
    node_path="/usr/bin/node"
    echo "warning: node not found on PATH; preview uses /usr/bin/node" >&2
  fi
  reject_newlines "ROOT" "$ROOT"
  reject_newlines "DATA_DIR" "$DATA_DIR"
  reject_newlines "NODE_BIN" "$node_path"
  require_absolute "ROOT" "$ROOT"
  require_absolute "DATA_DIR" "$DATA_DIR"
  require_absolute "NODE_BIN" "$node_path"

  local esc_wd esc_node esc_main esc_data
  esc_wd="$(sd_escape_wd "$ROOT")"
  esc_node="$(sd_escape_exec "$node_path")"
  esc_main="$(sd_escape_exec "$ROOT/dist/main.js")"
  esc_data="$(sd_escape_env "$DATA_DIR")"

  cat <<EOF
[Unit]
Description=Haus local Home service (127.0.0.1 only)
StartLimitIntervalSec=60
StartLimitBurst=5

[Service]
Type=simple
WorkingDirectory=$esc_wd
ExecStart="$esc_node" "$esc_main" --no-open
Environment="HAUS_HOME=$esc_data"
UMask=0077
NoNewPrivileges=yes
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
    require_absolute "HAUS_HOME" "$DATA_DIR"
    if [[ ! -f "$ROOT/dist/main.js" ]]; then
      echo "error: $ROOT/dist/main.js not found; run 'npm run build' first" >&2
      exit 1
    fi
    (umask 077; mkdir -p "$DATA_DIR")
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
      if systemctl --user enable haus.service && systemctl --user restart haus.service; then
        sleep 0.5
        if systemctl --user is-active --quiet haus.service; then
          echo "Enabled and active: haus.service (open ~/.haus/open-home.html to see Home)"
        else
          echo "warning: haus.service was enabled but is not active yet; check 'journalctl --user -u haus.service'" >&2
        fi
        echo "Tip: on headless boxes, run 'loginctl enable-linger $USER' so the service stays running after logout."
      else
        echo "warning: could not enable haus.service automatically (if using custom XDG_CONFIG_HOME, run 'systemctl --user link \"$SERVICE_FILE\"')." >&2
      fi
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
