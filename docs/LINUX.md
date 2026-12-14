# Running Haus on Linux

Haus runs natively on Linux with zero runtime dependencies (Node.js 22.5+ required; `npm ci` installs build/test devDependencies only).

## Quick Start

```bash
npm ci
npm run build
node dist/main.js
```

- **Address:** `http://127.0.0.1:4317/` (loopback only — never exposed to LAN or internet). Note: on multi-user Linux servers, loopback is shared across local OS users, so run Haus only on a trusted user account (or keep the OS user isolated).
- **Data folder:** `~/.haus` (override with `HAUS_HOME=/path/to/dir`; directory created `0700` and state files written `0600`).
- **Headless / server start:** `node dist/main.js --no-open` (skips `xdg-open`).

## Optional: `systemd --user` Background Service

Preview the generated unit file without writing anything:

```bash
bash tools/install-linux.sh --print-service
```

Install, enable, and start/restart it for your normal user account (do not run with `sudo`; propagates `HAUS_HOME` if set and hardens with `UMask=0077`, `NoNewPrivileges=yes`, `PrivateTmp=yes`):

```bash
bash tools/install-linux.sh --install-service
```

- **Headless / SSH servers:** Run `loginctl enable-linger "$USER"` so your user service starts at boot and keeps running after logout.
- **Node version managers (`nvm`, `fnm`, `volta`):** The unit locks the absolute path of `node` and this repo checkout at install time. If you move the repo or remove that Node version, re-run `--install-service`.

Remove the user service (leaves `~/.haus` data intact):

```bash
bash tools/install-linux.sh --uninstall-service
```

## Connecting AI Apps on Linux

All connections are created from Haus’s **Connect your AI** tab so each AI gets its own isolated key (`HAUS_AI_KEY`). Keep any client MCP config files containing keys restricted (`chmod 600`), and prefix pasted CLI commands with a leading space (when `HISTCONTROL=ignorespace` is set) to avoid saving keys in shell history:

- **Claude Code:** Copy the `claude mcp add ...` command shown in Haus.
- **Antigravity (`agy` CLI / App):** Copy the `agy mcp add ...` command (or MCP config JSON block) shown in Haus.
- **Claude Desktop (Linux / community builds):** Uses `~/.config/Claude/claude_desktop_config.json` (or `$XDG_CONFIG_HOME/Claude/claude_desktop_config.json`).
- **ChatGPT / other MCP clients:** Use **Another AI app** on the **Connect your AI** tab, give it its own name (e.g., `ChatGPT`), and paste the generated `mcpServers.haus` entry into that client’s MCP settings.
