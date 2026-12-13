// Haus.exe entry. No arguments: open your Home (local service + your browser). `--mcp`: the Haus tool your own
// Claude Code / Claude Desktop starts. `--version`, `--no-open`.
import { spawn } from 'node:child_process';
import { startServer, PORT, isExe } from './server.js';
import { runMcp } from './mcp.js';
import { VERSION } from './version.js';
import { log } from './log.js';
import { dataDir } from './store.js';

function openBrowser(url: string) {
  try {
    const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
    spawn(cmd, args as string[], { stdio: 'ignore', detached: true, windowsHide: true }).unref();
  } catch { /* the address is printed anyway */ }
}

async function main() {
  const argv = process.argv.slice(2);   // the same in Haus.exe: Node repeats the exe path where the script path would be
  if (argv.includes('--version')) { console.log(`Haus ${VERSION}`); return; }
  if (argv.includes('--mcp')) { runMcp(); return; }
  const url = `http://127.0.0.1:${PORT}/`;
  try {
    await startServer({ exePath: isExe() ? process.execPath : undefined });
  } catch (e: any) {
    if (e.code === 'EADDRINUSE') { console.log(`Haus is already open: ${url}`); if (!argv.includes('--no-open')) openBrowser(url); return; }
    log('start-failed', { error: String(e.message).slice(0, 120) }); throw e;
  }
  log('home-open', { version: VERSION, port: PORT });
  console.log(`Haus ${VERSION}\nYour Home is open at ${url} (this computer only).\nData folder: ${dataDir()}\nKeep this window open while you use Haus. Close it to stop.`);
  if (!argv.includes('--no-open')) openBrowser(url);
}
main().catch(e => {
  console.error('Haus could not start:', e.message); process.exitCode = 1;
  // Started by a double-click, the window would vanish with the reason: keep it up long enough to read.
  if (isExe() && process.platform === 'win32' && !process.argv.includes('--mcp')) { console.error('This window closes in 30 seconds.'); setTimeout(() => { }, 30_000); }
});
