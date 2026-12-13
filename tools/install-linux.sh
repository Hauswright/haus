#!/usr/bin/env bash
# Haus Linux helper: preview, install, or remove a local-only systemd --user service.
# Strictly local (127.0.0.1:4317). Writes nothing unless --install-service or --uninstall-service is passed.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NODE_BIN="$(command -v node || true)"
SERVICE_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
SERVICE_FILE="$SERVICE_DIR/haus.service"
DATA_DIR="${HAUS_HOME:-$HOME/.haus}"

print_service() {
  cat <<EOF
[Unit]
Description=Haus local Home service (127.0.0.1 only)
After=network.target

[Service]
Type=simple
WorkingDirectory=$ROOT
ExecStart=${NODE_BIN:-/usr/bin/node} $ROOT/dist/main.js --no-open
Environment=HAUS_HOME=$DATA_DIR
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
    if [[ -z "$NODE_BIN" ]]; then
      echo "error: node not found on PATH (Node.js >= 22.5 required)" >&2
      exit 1
    fi
    if [[ ! -f "$ROOT/dist/main.js" ]]; then
      echo "error: $ROOT/dist/main.js not found; run 'npm run build' first" >&2
      exit 1
    fi
    mkdir -p "$DATA_DIR" && chmod 700 "$DATA_DIR"
    mkdir -p "$SERVICE_DIR"
    print_service > "$SERVICE_FILE"
    echo "Wrote $SERVICE_FILE"
    if command -v systemctl >/dev/null 2>&1; then
      systemctl --user daemon-reload
      systemctl --user enable --now haus.service
      echo "Enabled and started haus.service (http://127.0.0.1:4317/)"
    else
      echo "Note: systemctl not found; start manually with: $NODE_BIN $ROOT/dist/main.js --no-open"
    fi
    ;;
  --uninstall-service)
    if command -v systemctl >/dev/null 2>&1; then
      systemctl --user disable --now haus.service 2>/dev/null || true
    fi
    rm -f "$SERVICE_FILE"
    if command -v systemctl >/dev/null 2>&1; then
      systemctl --user daemon-reload || true
    fi
    echo "Removed $SERVICE_FILE (data in $DATA_DIR was left untouched)"
    ;;
  *)
    echo "Usage: bash tools/install-linux.sh [--print-service | --install-service | --uninstall-service]"
    ;;
esac
