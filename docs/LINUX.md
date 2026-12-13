# Running Haus on Linux

Haus runs natively on Linux with zero runtime dependencies (Node.js 22.5+ required).

## Quick Start

```bash
npm ci
npm run build
node dist/main.js
```

- **Address:** `http://127.0.0.1:4317/` (loopback only — never exposed to LAN or internet).
- **Data folder:** `~/.haus` (override with `HAUS_HOME=/path/to/dir`; files written with `0600` permissions).
- **Headless / server start:** `node dist/main.js --no-open` (skips `xdg-open`).

## Optional: `systemd --user` Background Service

Preview the generated unit file without writing anything:

```bash
bash tools/install-linux.sh --print-service
```

Install and enable it for your user account (stays strictly on `127.0.0.1:4317`):

```bash
bash tools/install-linux.sh --install-service
```

Remove the user service:

```bash
bash tools/install-linux.sh --uninstall-service
```

## Connecting AI Apps on Linux

All connections are created from Haus’s **Connect your AI** tab so each AI gets its own isolated key (`HAUS_AI_KEY`):

- **Claude Code:** Copy the `claude mcp add ...` command shown in Haus.
- **Antigravity (`agy` CLI / App):** Copy the `agy mcp add ...` command (or `~/.gemini/config/mcp_config.json` block) shown in Haus.
- **Claude Desktop (Linux beta):** Uses `~/.config/Claude/claude_desktop_config.json` (or `$XDG_CONFIG_HOME/Claude/claude_desktop_config.json`).
- **ChatGPT / other MCP clients:** Use **Another AI app** on the **Connect your AI** tab, give it its own name (e.g., `ChatGPT`), and paste the generated `mcpServers.haus` entry into that client’s MCP settings.
