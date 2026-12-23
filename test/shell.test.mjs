// The Haus window (shell/): every line it shows about safety is checked here (owner, 2026-12-15: "always do exactly
// what it says on the box in terms of safety"). Each test is named after the words on the start screen it backs.
// What needs the real window (start, error screen, Try again, close = quit, an earlier Haus) is run by
// tools/shell-run-check.sh on Linux under Xvfb; the Windows installer needs a Windows PC (see shell/README.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
// Line ends as LF whatever the checkout did (a Windows checkout can turn them into CRLF): the checks below read code.
const read = (p) => readFileSync(join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const RS = read('shell/src-tauri/src/main.rs');
const CONF = JSON.parse(read('shell/src-tauri/tauri.conf.json'));
const CARGO = read('shell/src-tauri/Cargo.toml');
const SPLASH = read('shell/splash/index.html');
const claims = [...SPLASH.matchAll(/<li>([^<]*(?:<code>[^<]*<\/code>[^<]*)*)<\/li>/g)].map(m => m[1].replace(/<\/?code>/g, ''));
const rsList = (name) => {
  const m = new RegExp(`const ${name}: \\[&str; (\\d+)\\] = \\[([^\\]]*)\\]`).exec(RS);
  assert.ok(m, `${name} not found in main.rs`);
  const items = [...m[2].matchAll(/"([^"]*)"/g)].map(x => x[1]);
  assert.equal(items.length, Number(m[1]));
  return items;
};

test('the start screen says exactly these six things (a new claim needs its own test here)', () => {
  assert.deepEqual(claims, [
    "Haus runs only on this computer. Other computers can't reach your Home.",
    'Haus has no account and sends nothing over the internet on its own.',
    "If you turn on Claude API, Haus sends Anthropic, the company that makes Claude, recent messages from your room (yours and your AIs') with the names of files they point at, the name you go by, the time, how many plans and questions wait for you, the names of your connected AIs, Claude's notes page, and the board tasks given to Claude or left by it for you.",
    "Your room (chats, tasks and your AIs' keys) is saved in %APPDATA%\\Haus. Uninstalling Haus leaves it there for you.",
    "Closing this window stops Haus. Nothing keeps running in the background, and your AI apps can't reach Haus until you open it again.",
    "This window uses Windows' own web view, Microsoft Edge WebView2. Microsoft keeps it updated, and it follows your Windows privacy settings. If your PC didn't have it, the Haus installer downloaded it from Microsoft.",
  ]);
});

test("\"Other computers can't reach your Home\": the window starts Haus without remote mode, and Haus listens on 127.0.0.1 only", async () => {
  assert.deepEqual(rsList('HAUS_ARGS'), ['--no-open']);
  const clean = rsList('CLEAN_ENV');
  for (const k of ['HAUS_PUBLIC_URL', 'HAUS_BIND', 'HAUS_TRUST_PROXY', 'HAUS_REMOTE_SECRET', 'HAUS_REMOTE_REDIRECTS', 'HAUS_PORT', 'ANTHROPIC_API_KEY_FILE', 'HAUS_ALLOW_KEYFILE_FALLBACK', 'NODE_TLS_REJECT_UNAUTHORIZED', 'NODE_EXTRA_CA_CERTS']) assert.ok(clean.includes(k), `${k} is not removed`);
  assert.doesNotMatch(RS, /"--remote|"--bind|"--public-url/);
  process.env.HAUS_HOME = mkdtempSync(join(tmpdir(), 'haus-shell-'));
  const { startServer } = await import('../dist/server.js');
  const home = await startServer({ plainAddressForTests: true, port: 4419 });
  try { assert.equal(home.server.address().address, '127.0.0.1'); } finally { await home.close(); }
});

test('"sends nothing over the internet on its own": the only address outside this computer Haus calls is the Claude API, and that starts off', () => {
  const outward = [];
  for (const f of readdirSync(join(ROOT, 'src')).filter(f => f.endsWith('.ts'))) {
    const t = read(`src/${f}`);
    assert.doesNotMatch(t, /from 'node:(https|net|tls|dgram|http2)'/, `${f} imports a network module`);
    for (const m of t.matchAll(/import ([^;]*) from 'node:http'/g)) assert.doesNotMatch(m[1], /\b(request|get|Agent)\b|\* as/, `${f} imports a way to call out from node:http`);
    for (const m of t.matchAll(/\bfetch\(([^,)]*)/g)) outward.push(`${f}: ${m[1].trim()}`);
  }
  // hello.ts and mcp.ts call Haus's own loopback address; claude-api.ts calls CLAUDE_API_URL.
  assert.deepEqual(outward.sort(), ['claude-api.ts: CLAUDE_API_URL', 'hello.ts: `${base}/ai/hello?nonce=${nonce}${keyId ? `&key=${keyId}` : \'\'}`', 'hello.ts: `http://127.0.0.1:${port}/launch/renew`', 'mcp.ts: BASE + path']);
  assert.match(read('src/mcp.ts'), /const BASE = `http:\/\/127\.0\.0\.1:\$\{PORT\}`/);
  // Haus.exe checks a second start against the loopback address only.
  assert.match(read('src/main.ts'), /whoAnswers\(`http:\/\/127\.0\.0\.1:\$\{PORT\}`/);
  // The window itself: no HTTP client, no updater, no telemetry, no auto-start.
  assert.doesNotMatch(CARGO, /reqwest|ureq|hyper|updater|autostart|analytics|sentry|telemetry/i);
  assert.equal(CONF.bundle.windows.webviewInstallMode.type, 'downloadBootstrapper');   // the download the start screen names
  assert.equal(CONF.plugins, undefined);
  assert.doesNotMatch(RS, /https:\/\//);
});

test('"...that AI\'s company, and nowhere else": the Claude API address is fixed, starts off, and a preset key is not passed in', () => {
  assert.match(read('src/claude-api.ts'), /export const CLAUDE_API_URL = 'https:\/\/api\.anthropic\.com\/v1\/messages';/);
  const clean = rsList('CLEAN_ENV');
  for (const k of ['ANTHROPIC_API_KEY', 'HAUS_CLAUDE_API', 'HAUS_CLAUDE_MODEL', 'HAUS_CLAUDE_CAP_CENTS', 'NODE_OPTIONS']) assert.ok(clean.includes(k), `${k} is not removed`);
});

test('"Uninstalling Haus leaves it there": the uninstaller\'s own folders never name %APPDATA%\\Haus', () => {
  // Tauri's NSIS uninstaller may remove $APPDATA\<identifier> and $LOCALAPPDATA\<identifier>; the program goes in
  // $LOCALAPPDATA\<productName>. None of these may be %APPDATA%\Haus, where the room lives (src/store.ts dataDir).
  assert.notEqual(CONF.identifier.toLowerCase(), 'haus');
  assert.match(CONF.identifier, /^[a-z]+(\.[a-z]+)+$/);
  assert.equal(CONF.bundle.windows.nsis.installMode, 'currentUser');
  assert.match(read('src/store.ts'), /join\(process\.env\.APPDATA, 'Haus'\)/);
});

test('"Closing this window stops Haus": a close asks Haus to quit the way the button does, then ends the copy it started', () => {
  assert.match(RS, /WindowEvent::CloseRequested \{ api, \.\. \} = e \{[\s\S]{0,300}?std::thread::spawn\(move \|\| \{ stop_haus\(&app\); app\.exit\(0\); \}\);/);
  assert.match(RS, /RunEvent::Exit = e \{ stop_haus\(/);
  assert.match(RS, /POST \/api\/quit HTTP\/1\.1/);
  assert.match(RS, /X-Haus-Session: \{token\}/);
  // Home opens only through the per-start launch secret Haus writes (v0.3.0, #29), checked before it is used.
  assert.match(RS, /strip_prefix\("http:\/\/"\)\?\.split_once\(&format!\("\.localhost:\{PORT\}\/\?t="\)\)\?;/);
  assert.match(RS, /if !hex\(label, 32\) \|\| !hex\(secret, 64\) \{ return None; \}/);
  assert.match(RS, /c\.kill\(\)/);
  assert.match(RS, /let asked = proves_haus\(\) && ask_haus_to_quit\(\);/);
  // Try again ends a copy still running from the try before; two presses start one Haus.
  assert.match(RS, /if shell\.starting\.swap\(true, Ordering::SeqCst\) \{ return; \}\n  let _starting = Starting\(shell\.clone\(\)\);\n[^\n]*\n  end_child\(&shell\);/);
  // Home's own lines about closing and updating switch inside the window.
  assert.match(read('ui/room.js'), /if \(window\.__hausWindow\) for \(const n of document\.querySelectorAll\('\.in-tab, \.in-window'\)\)/);
  assert.doesNotMatch(read('ui/room.html').replace(/<span class="in-tab">[^<]*<\/span>/g, ''), /Closing this tab/);
  // ...and an AI app's Haus tool never starts Haus itself (v0.3.0, F9), so a closed window means Haus is off.
  assert.doesNotMatch(read('src/mcp.ts'), /startServer|child_process|spawn\(/);
  // ...and Home says the same thing inside the window, not the browser-tab sentence.
  // v0.3.3: the first-run permissions card (which said it too) became the mode choice; "What to expect" says it.
  assert.match(read('ui/room.html'), /<span class="in-window" hidden>Closing this window stops it, the same as "Quit Haus"/);
  assert.match(RS, /initialization_script\("window\.__hausWindow = true;"\)/);
});

test('the window shows only its start screen and Home after Home has proved it is this person\'s Haus', () => {
  // No bridge from any page into the window program.
  assert.equal(CONF.app.withGlobalTauri, false);
  assert.deepEqual(CONF.app.security.capabilities, []);
  assert.match(CONF.app.security.csp, /connect-src 'none'/);
  assert.doesNotMatch(RS, /#\[tauri::command\]|invoke_handler/);
  // Home is shown only after the hello proof holds (the same HMAC as src/hello.ts), never on an open port alone.
  assert.match(RS, /fn proves_haus\(\) -> bool/);
  // ...and never a Haus started in remote mode (reachable from other computers): the window refuses to show it.
  assert.match(RS, /if remote_mode\(\) \{\n    trouble\(/);
  assert.match(read('src/server.ts'), /Location: `\/remote\/login\?next=/);
  assert.match(RS, /haus-hello:\{PORT\}:\{nonce\}/);
  assert.match(read('src/hello.ts'), /`haus-hello:\$\{port\}:\$\{nonce\}`/);
  assert.doesNotMatch(RS, /fn port_open/);
  // Only these addresses load in the window; other links open in the person's own browser, http(s) only.
  const guard = /fn allowed_here\(app: &AppHandle, u: &Url\) -> bool \{([\s\S]*?)\n\}/.exec(RS)[1];
  assert.match(guard, /"http" => allowed_home\(app, u\),/);
  // Home only at the address in the launch file the running Haus wrote (v0.4.3), never 127.0.0.1 or an earlier start's.
  assert.match(RS, /host\.is_some\(\) && u\.host_str\(\) == host\.as_deref\(\) && u\.port\(\) == Some\(PORT\)/);
  assert.equal([...RS.matchAll(/home_host\.lock\(\)\.unwrap\(\) = /g)].length, 1);
  assert.match(RS, /\*shell\.home_host\.lock\(\)\.unwrap\(\) = target\.host_str\(\)/);
  // What answers on ::1 must prove itself as well: the web view may go there first.
  assert.match(RS, /proves_haus_at\(IpAddr::V4\(Ipv4Addr::LOCALHOST\)\) && match connect\(IpAddr::V6\(Ipv6Addr::LOCALHOST\)\)/);
  assert.match(RS, /if !matches!\(u\.scheme\(\), "http" \| "https"\) \{ return; \}/);
  assert.doesNotMatch(RS, /explorer\.exe/);   // links open through ShellExecute (opener), never a command line
  // A development switch that picks the program to start is ignored by an installed (release) build.
  assert.match(RS, /if !cfg!\(debug_assertions\) \{ return None; \}\n  let dev = PathBuf::from\(std::env::var_os\("HAUS_SERVICE"\)/);
});
