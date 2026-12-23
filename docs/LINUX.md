# Running Haus on Linux

Haus runs natively on Linux with zero runtime dependencies (Node.js 22.5+ required; `npm ci` installs build/test devDependencies only).

## Quick Start

```bash
npm ci
npm run build
node dist/main.js
```

- **Address:** new at each start, `http://<random>.localhost:4317/`; Haus opens it for you, or open `~/.haus/open-home.html` (loopback only — never exposed to LAN or internet; AI apps use `127.0.0.1:4317`). Note: on multi-user Linux servers, loopback is shared across local OS users, so run Haus only on a trusted user account (or keep the OS user isolated).
- **Data folder:** `~/.haus` (override with `HAUS_HOME=/path/to/dir`; directory created `0700` and state files written `0600`).
- **Headless / server start:** `node dist/main.js --no-open` (skips `xdg-open`).

## Optional: `systemd --user` Background Service

Preview the generated unit file without writing anything:

```bash
bash tools/install-linux.sh --print-service
```

Install, enable, and start/restart it for your normal user account (do not run with `sudo`; propagates `HAUS_HOME` if set and hardens with `UMask=0077` and `NoNewPrivileges=yes`):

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

All connections are created from Haus’s **Connect AI** tab so each AI gets its own isolated key (`HAUS_AI_KEY`). Keep any client MCP config files containing keys restricted (`chmod 600`), and prefix pasted CLI commands with a leading space (when `HISTCONTROL=ignorespace` is set) to avoid saving keys in shell history:

- **Claude Code:** Copy the `claude mcp add ...` command shown in Haus.
- **Antigravity (`agy` CLI / App):** Copy the `agy mcp add ...` command (or MCP config JSON block) shown in Haus.
- **Claude Desktop (Anthropic's Linux beta, for Ubuntu 22.04 or newer and Debian 12 or newer):** Uses `~/.config/Claude/claude_desktop_config.json` (or `$XDG_CONFIG_HOME/Claude/claude_desktop_config.json`).
- **Other MCP clients:** Use **Another AI app** on the **Connect AI** tab, give the AI its own name, and paste the generated `mcpServers.haus` entry into that client’s MCP settings.
- **Codex, or the ChatGPT desktop app where it is offered:** They read `~/.codex/config.toml`, not that JSON. Use the same command, arguments and key: `codex mcp add haus --env HAUS_AI_KEY=<key> -- <command and arguments>` ([OpenAI’s docs](https://learn.chatgpt.com/docs/extend/mcp), read 2026-12-22; not yet tested with Haus). The ChatGPT website can’t start a program on your computer.
