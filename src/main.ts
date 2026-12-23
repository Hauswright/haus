// Haus.exe entry. No arguments: open your Home (local service + your browser). `--mcp`: the Haus tool your own
// Claude Code / Claude Desktop starts. `--version`, `--no-open`.
// On Windows Haus.exe is a windowless program (v0.2): no black console. It runs until "Quit Haus" in Home; starting
// it again while it runs only opens Home in the browser.
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { release, userInfo } from 'node:os';
import { join } from 'node:path';
import { PORT, isExe } from './server.js';
import { openHomeGate, type HomeGate } from './homelock.js';
import { generateAdminSecret, MIN_ADMIN_SECRET_LEN } from './remote.js';
import { loadClaudeStartup } from './claude-api.js';
import { whoAnswers, renewLaunch } from './hello.js';
import { runMcp } from './mcp.js';
import { VERSION } from './version.js';
import { log } from './log.js';
import { dataDir, aiToken, atomicWriteSync } from './store.js';
import { macKeepsNames, namesStayHere } from './address.js';
import { winSystemExe, parseWhoamiSid, windowsOpenWays } from './connect.js';
import { recoverInstallKey } from './seal.js';

function hardenWindowsDataDir(dir: string) {
  if (process.platform !== 'win32') return;
  try {
    let principal = '';
    try {
      const csv = execFileSync(winSystemExe('whoami.exe'), ['/user', '/fo', 'csv', '/nh'], {
        windowsHide: true, encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'],
      });
      const sid = parseWhoamiSid(csv);
      if (sid) principal = `*${sid}:(OI)(CI)F`;
    } catch { /* fallback to qualified domain\user */ }
    if (!principal) {
      const u = userInfo().username;
      const dom = String(process.env.USERDOMAIN || '').trim();
      if (u && !/["\r\n\\/]/.test(u)) {
        const qual = dom && !/["\r\n\\/]/.test(dom) ? `${dom}\\${u}` : u;
        principal = `${qual}:(OI)(CI)F`;
      }
    }
    if (principal) {
      execFileSync(winSystemExe('icacls.exe'), [dir, '/inheritance:r', '/grant:r', '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F', principal], {
        windowsHide: true, timeout: 5000, stdio: 'ignore',
      });
    }
  } catch { /* best-effort on restricted Windows hosts */ }
}

function saveSecretFile(file: string, secret: string) {
  atomicWriteSync(file, `${secret}\n`, 0o600);
}

// Opens an address or a file with whatever this computer uses for it. With no Haus window, the browser opening is the
// only sign that Haus started: a first way that fails falls back to a second, and never takes Haus down with it.
function open(target: string) {
  const ways: [string, string[]][] = process.platform === 'win32' ? windowsOpenWays(target)
    : process.platform === 'darwin' ? [['open', [target]]] : [['xdg-open', [target]]];
  const tryWay = (i: number) => {
    if (i >= ways.length) { log('open-failed', { what: /^http/.test(target) ? 'browser' : 'file' }); return; }
    try {
      const child = spawn(ways[i][0], ways[i][1], { stdio: 'ignore', detached: true });
      child.on('error', () => tryWay(i + 1));
      child.unref();
    } catch { tryWay(i + 1); }
  };
  tryWay(0);
}
const openBrowser = open;

// Haus.exe has no window of its own (v0.2), so a start that fails would be silent: the reason goes into
// last-error.txt in the data folder, and on Windows that file is opened for the person.
function fail(reason: string) {
  log('start-failed', { error: reason.slice(0, 160) });
  console.error('Haus could not start:', reason); process.exitCode = 1;
  if (process.argv.includes('--mcp')) return;
  try {
    const file = join(dataDir(), 'last-error.txt');
    writeFileSync(file, `Haus ${VERSION} could not start (${new Date().toISOString()}).\r\n\r\n${reason}\r\n\r\nMore detail: haus.log in this folder.\r\n`);
    if (isExe() && process.platform === 'win32' && !process.argv.includes('--no-open')) open(file);
  } catch { /* the log has it */ }
}

async function main() {
  const argv = process.argv.slice(2);   // the same in Haus.exe: Node repeats the exe path where the script path would be
  // Secrets given as settings are read once from this copy and taken out of process.env at once, so no program Haus
  // starts (PowerShell for DPAPI, whoami, icacls, the browser) inherits them (outside review, 2026-12-17, Low).
  const startEnv: NodeJS.ProcessEnv = { ...process.env };
  for (const k of ['ANTHROPIC_API_KEY', 'HAUS_REMOTE_SECRET', 'HAUS_RECOVERY_KEY']) delete process.env[k];
  if (argv.includes('--version')) { console.log(`Haus ${VERSION}`); return; }
  hardenWindowsDataDir(dataDir());
  if (argv.includes('--allow-keyfile-fallback')) {
    process.env.HAUS_ALLOW_KEYFILE_FALLBACK = '1';
    log('seal-keyfile-fallback', { explicit: true });
  } else if (process.platform === 'win32' && process.env.HAUS_ALLOW_KEYFILE_FALLBACK === '1') {
    // The setting does what the switch does, so it is said and logged the same way (outside review, Low).
    console.warn('HAUS_ALLOW_KEYFILE_FALLBACK=1: your Haus key is kept in a plain key file instead of being protected by your Windows account.');
    log('seal-keyfile-fallback', { explicit: true, from: 'env' });
  }
  if (argv.includes('--recover-key')) {
    const rawKey = (startEnv.HAUS_RECOVERY_KEY || (process.stdin.isTTY ? '' : readFileSync(0, 'utf8'))).trim();
    if (!rawKey) { fail('Pass your recovery key via HAUS_RECOVERY_KEY (environment variable) or stdin — never as a CLI argument.'); return; }
    const opened = recoverInstallKey(dataDir(), rawKey);
    opened.imk.fill(0);
    console.log(`Haus install key recovered (${opened.statusLine}).${opened.passwordRemoved ? ' Your Home password is now off; set a new one in Home under Security.' : ''} You can now start Haus normally.`);
    return;
  }
  if (argv.includes('--mcp')) { runMcp(); return; }
  const argVal = (flag: string) => { const i = argv.indexOf(flag); const v = i >= 0 && i + 1 < argv.length ? argv[i + 1] : ''; return v.startsWith('--') ? '' : v; };
  const isRemote = argv.includes('--remote');
  let remote: { publicUrl: string; bind?: string; trustedProxies?: string[]; redirectAllowlist?: string[]; adminSecret?: string; secretFromEnv?: boolean; onSecretRotated?: (s: string) => void } | undefined;
  let secretFile: string | undefined;
  if (isRemote) {
    if (argv.includes('--remote-secret')) { fail('Pass remote secrets via HAUS_REMOTE_SECRET (env) or the 0600 file — never as a CLI flag.'); return; }
    const publicUrl = (argVal('--public-url') || process.env.HAUS_PUBLIC_URL || '').trim();
    if (!publicUrl || !/^https:\/\/[^/\s]+$/i.test(publicUrl)) { fail('--remote requires a clean HTTPS origin via --public-url https://... or HAUS_PUBLIC_URL.'); return; }
    const bind = (argVal('--bind') || process.env.HAUS_BIND || '').trim() || undefined;
    const trustedProxies = (argVal('--trust-proxy') || process.env.HAUS_TRUST_PROXY || '').split(',').map(s => s.trim()).filter(Boolean);
    const extra = (argVal('--remote-redirect') || process.env.HAUS_REMOTE_REDIRECTS || '').split(',').map(s => s.trim()).filter(Boolean);
    const envSecret = (startEnv.HAUS_REMOTE_SECRET || '').trim();
    let adminSecret: string;
    if (envSecret) {
      if (envSecret.length < MIN_ADMIN_SECRET_LEN || /\s/.test(envSecret)) {
        fail(`HAUS_REMOTE_SECRET must be at least ${MIN_ADMIN_SECRET_LEN} non-whitespace characters.`); return;
      }
      adminSecret = envSecret;
    } else {
      secretFile = join(dataDir(), 'remote-admin-secret');
      const existing = existsSync(secretFile) ? readFileSync(secretFile, 'utf8').trim() : '';
      if (existing.length >= MIN_ADMIN_SECRET_LEN && !/\s/.test(existing)) {
        adminSecret = existing;
        try { chmodSync(secretFile, 0o600); } catch { /* Windows ignores POSIX mode */ }
      } else {
        adminSecret = generateAdminSecret();
        saveSecretFile(secretFile, adminSecret);
      }
    }
    // Behind a reverse proxy without --trust-proxy, every visitor shares the proxy's address, so five wrong sign-ins a
    // minute from anyone would lock the owner out (outside review, 2026-12-17, finding 7). Say which it is, or Haus
    // does not start: --trust-proxy <proxy address> behind Caddy/nginx, --no-proxy when nothing stands in front
    // (an SSH tunnel, a direct bind).
    if (!trustedProxies.length && !argv.includes('--no-proxy') && process.env.HAUS_NO_PROXY !== '1') {
      fail('--remote needs --trust-proxy <address> (behind Caddy or nginx: --trust-proxy 127.0.0.1), or --no-proxy when nothing stands in front of Haus (an SSH tunnel). Without it, anyone could lock you out of signing in.'); return;
    }
    if (!trustedProxies.length) log('remote-no-proxy');
    remote = {
      publicUrl, bind,
      ...(trustedProxies.length ? { trustedProxies } : {}),
      ...(extra.length ? { redirectAllowlist: extra } : {}),
      adminSecret,
      secretFromEnv: !!envSecret,
      ...(secretFile ? { onSecretRotated: (next) => saveSecretFile(secretFile!, next) } : {}),
    };
  }
  const claudeStartup = await loadClaudeStartup(argv, startEnv);
  if ('error' in claudeStartup) { fail(claudeStartup.error); return; }
  const url = `http://127.0.0.1:${PORT}/`;          // the fixed address: the AI tools' door, and all of Home in Remote Mode
  // Home gets an address of its own at each start (address.ts). A Mac may ask the network where that is: not measured yet, so not used.
  if (process.platform === 'darwin' && !remote && !(process.env.HAUS_MAC_TRIAL === '1' && macKeepsNames(release()) && await namesStayHere())) {
    fail('Haus does not start on a Mac yet. A Mac may ask the network where Home is, and then someone on that network could answer in Haus\'s place. This waits for a test on a real Mac.'); return;
  }
  let gate: HomeGate;
  let launchFile = join(dataDir(), 'open-home.html');
  const cleanLaunchFile = () => { try { if (existsSync(launchFile)) unlinkSync(launchFile); } catch { /* best-effort */ } };
  try {
    // The lock gate (homelock.ts, #68) holds the address. Without a Home password it opens Home at once, as before;
    // with one, Haus starts locked and open-home.html leads to the lock page. Quit Haus (in Home or on the lock page):
    // the service closes, then this program ends. A stuck close can't keep it alive.
    gate = await openHomeGate({
      port: PORT, dir: dataDir(), remote,
      serverOpts: { exePath: isExe() ? process.execPath : undefined, claudeApi: claudeStartup },
      onQuit: () => { cleanLaunchFile(); setTimeout(() => process.exit(0), 2000).unref(); void gate.close().then(() => process.exit(0)); },
      onLaunch: (secret, homeUrl) => { if (secret) launchFile = writeLaunchFile(dataDir(), homeUrl, secret); else cleanLaunchFile(); },
    });
  } catch (e: any) {
    if (e.code !== 'EADDRINUSE') throw e;
    // Started a second time: only if what holds the address proves it is this person's Haus, show it.
    const there = await whoAnswers(`http://127.0.0.1:${PORT}`, PORT, aiToken()).catch(() => 'other' as const);
    if (there === 'other') { fail(`Another program is using Haus's address (${url}), and it is not Haus. Close that program, or restart the computer, then start Haus again.`); return; }
    // Something that answers the way Haus v0.1 did proves nothing: anything can say that (review round 10, L5).
    // The browser is not sent there.
    if (there !== 'haus') { fail(`An older Haus (before v0.2), or another program that answers like one, is using Haus's address (${url}). It could not prove it is this Haus, so Home was not opened there. Close the older Haus (its black window) or that program, or restart the computer, then start Haus again.`); return; }
    console.log('Haus is already open.'); log('second-start', { there });
    // The launch secret is single use (outside review finding 1): ask the running Haus for a new one. That ends the
    // session already open, so Home is never shared with a second holder unseen.
    if (!argv.includes('--no-open')) {
      if (await renewLaunch(PORT, aiToken()) && existsSync(launchFile)) openLaunchFile(launchFile);
      else fail('Haus is already running, but it gave no page to open. If it runs in Remote Mode, open its public address in your browser. If not, close Haus, then start it again.');
    }
    return;
  }
  process.once('exit', cleanLaunchFile);
  log('home-open', { version: VERSION, port: PORT, remote: isRemote, locked: gate.locked() });
  console.log(`Haus ${VERSION}\nYour Home ${gate.locked() ? 'is locked; Haus is running' : 'is open'} at ${remote ? `${remote.publicUrl} (and ${url} — admin passphrase required on both)` : 'its own address on this computer, new at each start (start Haus again to open it in a new page)'}.\nData folder: ${dataDir()}\nTo stop Haus: press "Quit Haus" at the top of Home.`);
  if (gate.locked()) console.log('Home has a password: type it on the page that opens (on this computer).');
  if (remote) {
    console.log(secretFile
      ? `Remote admin passphrase stored (0600, never logged): ${secretFile}`
      : 'Remote admin passphrase loaded from HAUS_REMOTE_SECRET (never logged; update env & restart to rotate).');
  }
  if (!argv.includes('--no-open') && (!remote || gate.locked())) openLaunchFile(launchFile);
}

function writeLaunchFile(dir: string, url: string, secret: string): string {
  const file = join(dir, 'open-home.html');
  const dest = `${url}?t=${encodeURIComponent(secret)}`;
  const html = `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${dest}"><title>Opening Haus…</title>`
    + `<body style="font-family:system-ui,sans-serif;margin:48px auto;max-width:480px;color:#111">`
    + `<p>Opening Haus… <a href="${dest}">Click here if your browser did not redirect.</a></p></body>\n`;
  atomicWriteSync(file, html, 0o600);
  try { chmodSync(file, 0o600); } catch { /* Windows uses ACLs on dataDir */ }
  return file;
}

/** Home opens only through the file the running Haus wrote, never at the fixed address. */
function openLaunchFile(file: string) {
  if (!existsSync(file)) { log('open-failed', { what: 'launch-file' }); return; }
  openBrowser(process.platform === 'win32' ? file : `file://${encodeURI(file)}`);
}

main().catch(e => fail(String(e?.message ?? e)));
