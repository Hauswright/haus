// Haus's own window (owner, 2026-12-15: "people who don't know technology are seeing things to understand what's
// going on and not get scared"). It replaces the browser tab: a double-click on Haus in the Start menu opens this
// window, which shows in plain words what is happening, starts the Haus service (Haus.exe, unchanged, installed
// next to this program) and then shows Home inside the window.
//
// Rules this file keeps (each is checked by test/shell.test.mjs):
// - Everything said on screen is literally true ("exactly what it says on the box", owner 2026-12-15).
// - The window shows only the start screen and Home at the address the running Haus made for this start
//   (http://<32 hex>.localhost:4317, src/address.ts). Any other address is never loaded
//   here; a link the person clicks opens in their own browser instead, and only http(s) links.
// - The start screen has no bridge to this program (no Tauri commands, no capabilities). Its buttons are links to
//   haus-shell://... addresses that the navigation guard below reads and refuses, so Home can't call into it either.
// - Haus.exe is started without the switches and settings that would open it to other computers or the internet
//   (remote mode, a preset API key): see `clean_env`.
// - Closing the window is the same as "Quit Haus": the service stops and nothing keeps running unseen.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use hmac::{Hmac, Mac};
use sha2::Sha256;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

const PORT: u16 = 4317;
const START_LIMIT: Duration = Duration::from_secs(45);
/// Settings Haus.exe reads that would let it be reached from other computers, talk to the internet at start, or
/// listen somewhere the window doesn't look. They are removed for the copy this window starts.
const CLEAN_ENV: [&str; 16] = [
  "HAUS_PORT", "HAUS_PUBLIC_URL", "HAUS_BIND", "HAUS_TRUST_PROXY", "HAUS_REMOTE_REDIRECTS", "HAUS_REMOTE_SECRET",
  "ANTHROPIC_API_KEY", "HAUS_CLAUDE_API", "HAUS_CLAUDE_MODEL", "HAUS_CLAUDE_CAP_CENTS", "NODE_OPTIONS", "NODE_PATH",
  "ANTHROPIC_API_KEY_FILE", "HAUS_ALLOW_KEYFILE_FALLBACK", "NODE_TLS_REJECT_UNAUTHORIZED", "NODE_EXTRA_CA_CERTS",
];
/// Exactly the switches the window starts Haus.exe with: no browser tab of its own. Nothing else.
const HAUS_ARGS: [&str; 1] = ["--no-open"];

struct Shell {
  child: Mutex<Option<Child>>,
  /// The start screen has loaded (its script is there to be called).
  splash_ready: AtomicBool,
  /// A start is under way (Try again pressed twice, or while one runs, starts nothing more).
  starting: AtomicBool,
  home_shown: AtomicBool,
  /// Home's own host for the Haus that is running (`<32 hex>.localhost`), read from the launch file it wrote.
  home_host: Mutex<Option<String>>,
  quitting: AtomicBool,
}

fn data_dir() -> PathBuf {
  if let Some(h) = std::env::var_os("HAUS_HOME") { return PathBuf::from(h); }
  match std::env::var_os("APPDATA") {
    Some(a) => PathBuf::from(a).join("Haus"),
    None => dirs_home().join(".haus"),
  }
}
fn dirs_home() -> PathBuf {
  std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from).unwrap_or_default()
}

/// Is the program answering on Haus's address this person's own Haus? The same check Haus.exe and the AI tool make
/// (src/hello.ts): asked GET /ai/hello?nonce=<random>, Haus answers HMAC-SHA256(its secret, "haus-hello:<port>:<nonce>")
/// without showing the secret. Only an answer that holds is shown in this window; anything else on the address,
/// even a page that looks like Home, never is. Haus listens on 127.0.0.1 and on ::1, and the window may use either:
/// whatever answers on ::1 must prove itself too.
fn proves_haus() -> bool {
  proves_haus_at(IpAddr::V4(Ipv4Addr::LOCALHOST)) && match connect(IpAddr::V6(Ipv6Addr::LOCALHOST)) {
    Some(_) => proves_haus_at(IpAddr::V6(Ipv6Addr::LOCALHOST)),
    None => true,                                        // nothing there (a computer without IPv6)
  }
}
fn proves_haus_at(ip: IpAddr) -> bool {
  let token = match std::fs::read_to_string(data_dir().join("ai-token")) { Ok(t) => t.trim().to_string(), Err(_) => return false };
  if token.len() != 64 || !token.bytes().all(|c| c.is_ascii_hexdigit()) { return false; }
  let mut raw = [0u8; 16];
  if getrandom::fill(&mut raw).is_err() { return false; }
  let nonce: String = raw.iter().map(|b| format!("{b:02x}")).collect();
  let reply = match http_at(ip, &format!("GET /ai/hello?nonce={nonce} HTTP/1.1\r\nHost: 127.0.0.1:{PORT}\r\nConnection: close\r\n\r\n")) { Some(r) => r, None => return false };
  if !reply.starts_with("HTTP/1.1 200") { return false; }
  let got = reply.split("\"proof\":\"").nth(1).and_then(|r| r.split('"').next()).unwrap_or("");
  let mut mac = match <Hmac<Sha256> as Mac>::new_from_slice(token.as_bytes()) { Ok(m) => m, Err(_) => return false };
  mac.update(format!("haus-hello:{PORT}:{nonce}").as_bytes());
  let want: String = mac.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect();
  // Equal length, compared without stopping early.
  got.len() == want.len() && got.bytes().zip(want.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// Since v0.3.0 (#29) Home opens only through a per-start secret: Haus writes it into open-home.html in the data
/// folder as http://<32 hex>.localhost:4317/?t=<64 hex>. The window reads that address (after the hello proof) and opens it;
/// anything else in the file is refused.
fn launch_url() -> Option<Url> {
  let html = std::fs::read_to_string(data_dir().join("open-home.html")).ok()?;
  let start = html.find("url=")? + 4;
  let dest: String = html[start..].chars().take_while(|c| *c != '"' && *c != '>').collect();
  let (label, secret) = dest.strip_prefix("http://")?.split_once(&format!(".localhost:{PORT}/?t="))?;
  let hex = |s: &str, n: usize| s.len() == n && s.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c));
  if !hex(label, 32) || !hex(secret, 64) { return None; }
  Url::parse(&dest).ok()
}

/// Text for a JS string literal in the start screen (quotes, backslashes, line ends, `<`).
fn js_str(s: &str) -> String {
  let mut o = String::from("\"");
  for c in s.chars() {
    match c {
      '"' => o.push_str("\\\""), '\\' => o.push_str("\\\\"), '\n' => o.push_str("\\n"), '\r' => {}
      '<' => o.push_str("\\u003c"), '\u{2028}' | '\u{2029}' => o.push(' '),
      c if (c as u32) < 0x20 => o.push(' '),
      c => o.push(c),
    }
  }
  o.push('"');
  o
}
/// Words for the start screen wait (up to 10 s) until it has loaded, so none are lost on a fast start or failure.
fn when_ready(win: &WebviewWindow) {
  let shell = win.app_handle().state::<Arc<Shell>>().inner().clone();
  let until = Instant::now() + Duration::from_secs(10);
  while !shell.splash_ready.load(Ordering::SeqCst) && Instant::now() < until { std::thread::sleep(Duration::from_millis(50)); }
}
fn say(win: &WebviewWindow, step: &str, detail: &str) {
  when_ready(win);
  let _ = win.eval(&format!("window.hausSay && window.hausSay({}, {})", js_str(step), js_str(detail)));
}
fn trouble(win: &WebviewWindow, title: &str, detail: &str) {
  when_ready(win);
  let _ = win.eval(&format!("window.hausTrouble && window.hausTrouble({}, {})", js_str(title), js_str(detail)));
}

fn haus_exe(app: &AppHandle) -> Option<PathBuf> {
  let dir = app.path().resource_dir().ok()?;
  let name = if cfg!(windows) { "Haus.exe" } else { "haus" };
  let p = dir.join("service").join(name);
  if p.exists() { return Some(p); }
  // Development builds only: HAUS_SERVICE names the service program to start. An installed Haus ignores it.
  if !cfg!(debug_assertions) { return None; }
  let dev = PathBuf::from(std::env::var_os("HAUS_SERVICE")?);
  dev.exists().then_some(dev)
}

fn spawn_haus(exe: &PathBuf) -> std::io::Result<Child> {
  let mut cmd = Command::new(exe);
  cmd.args(HAUS_ARGS);
  for k in CLEAN_ENV { cmd.env_remove(k); }
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
  }
  cmd.spawn()
}

/// Start Haus (or find the one already open), then show Home. Runs on its own thread.
struct Starting(Arc<Shell>);
impl Drop for Starting { fn drop(&mut self) { self.0.starting.store(false, Ordering::SeqCst); } }

/// End the copy of Haus this window started, if it is still running (asked first by `stop_haus`, or before a retry).
fn end_child(shell: &Shell) {
  if let Some(mut c) = shell.child.lock().unwrap().take() {
    if !matches!(c.try_wait(), Ok(Some(_))) { let _ = c.kill(); let _ = c.wait(); }
  }
}

/// Did this person's Haus start in remote mode (`--remote`, reachable from other computers)? Then Home answers a
/// plain GET / with a redirect to its sign-in page; a local Haus never does.
fn remote_mode() -> bool {
  http(&format!("GET / HTTP/1.1\r\nHost: 127.0.0.1:{PORT}\r\nConnection: close\r\n\r\n"))
    .map(|r| r.starts_with("HTTP/1.1 302") && r.contains("/remote/login")).unwrap_or(false)
}

fn start(app: AppHandle, win: WebviewWindow) {
  let shell = app.state::<Arc<Shell>>().inner().clone();
  if shell.starting.swap(true, Ordering::SeqCst) { return; }
  let _starting = Starting(shell.clone());
  // A copy from an earlier try that is still running (slow, or stuck) is ended first: one Haus at a time.
  end_child(&shell);
  shell.home_shown.store(false, Ordering::SeqCst);
  std::thread::sleep(Duration::from_millis(350));   // let the start screen draw first
  say(&win, "start", "");
  let exe = match haus_exe(&app) {
    Some(p) => p,
    None => { trouble(&win, "Haus's service is missing", "This copy of Haus is incomplete: its service, Haus.exe, is missing from the service folder where Haus is installed. Uninstall Haus and install it again."); return; }
  };
  // The lock is held from the check to the store: a window closed meanwhile either stops this start here, or waits and
  // then ends the copy it finds (security review, v0.4.3).
  let mut slot = shell.child.lock().unwrap();
  if shell.quitting.load(Ordering::SeqCst) { return; }
  match spawn_haus(&exe) {
    Ok(c) => { *slot = Some(c); }
    Err(e) => { drop(slot); trouble(&win, "Windows did not start Haus", &format!("Windows said: {e}. Some security programs stop new programs the first time; if yours asked, allow Haus and press Try again.")); return; }
  }
  drop(slot);
  let began = Instant::now();
  loop {
    // Haus.exe checks who holds the address before it says yes: if another program has it, Haus.exe stops with an
    // error and writes last-error.txt; if an earlier Haus of this person's has it, Haus.exe ends with 0. Either way
    // this window shows Home only once the address has proved it is this person's Haus (`proves_haus`).
    let exited = shell.child.lock().unwrap().as_mut().and_then(|c| c.try_wait().ok().flatten());
    if let Some(status) = exited {
      *shell.child.lock().unwrap() = None;
      if !status.success() {
        let why = std::fs::read_to_string(data_dir().join("last-error.txt")).unwrap_or_default();
        let why = why.lines().skip(2).take_while(|l| !l.starts_with("More detail")).collect::<Vec<_>>().join(" ");
        let why = if why.trim().is_empty() { "Haus stopped before it opened. Its log, haus.log, says more.".to_string() } else { why.trim().to_string() };
        trouble(&win, "Haus could not start", &why);
        return;
      }
      if proves_haus() { break; }   // Haus was already open: it proved itself, and the second copy ended
      trouble(&win, "Haus could not start", "Haus stopped before it opened. Its log, haus.log, says more.");
      return;
    }
    if proves_haus() { break; }
    if began.elapsed() > START_LIMIT {
      trouble(&win, "Haus is taking too long to start", "It has not answered after 45 seconds. A slow or very busy computer can cause this; press Try again. If it keeps happening, open the folder with the log and send haus.log to whoever helps you.");
      return;
    }
    std::thread::sleep(Duration::from_millis(250));
  }
  if remote_mode() {
    trouble(&win, "This Haus is open to other computers", "A Haus started in remote mode is already running, so this window won't show it: the window only shows a Home that stays on this computer. Stop that Haus (Quit Haus in it), then press Try again.");
    return;
  }
  say(&win, "open", "");
  std::thread::sleep(Duration::from_millis(400));
  // The launch secret is single use (outside review finding 1): always ask Haus for a fresh one first (it ends any
  // session already open in a browser), so a spent file left behind is never the one this window opens.
  renew_launch();
  let target = match launch_url() {
    Some(u) => u,
    None => { trouble(&win, "Haus could not open your Home", "Haus started, but the file it writes to open Home (open-home.html in your Haus folder) is missing or not as expected. Press Try again."); return; }
  };
  *shell.home_host.lock().unwrap() = target.host_str().map(str::to_string);
  shell.home_shown.store(true, Ordering::SeqCst);
  let _ = win.navigate(target);
  // Home's "Quit Haus" stops the service: when it no longer answers, this window closes too.
  let mut misses = 0;
  loop {
    std::thread::sleep(Duration::from_secs(2));
    if shell.quitting.load(Ordering::SeqCst) { return; }
    // The copy this window started may end on its own (a second copy, once it has seen the first): only whether
    // this person's Haus still answers counts.
    let ended = shell.child.lock().unwrap().as_mut().and_then(|c| c.try_wait().ok().flatten());
    if let Some(status) = ended {
      *shell.child.lock().unwrap() = None;
      if !status.success() {
        // Haus stopped on its own with an error: say so here instead of closing without a word.
        shell.home_shown.store(false, Ordering::SeqCst);
        shell.splash_ready.store(false, Ordering::SeqCst);
        let splash = if cfg!(windows) { "http://tauri.localhost/" } else { "tauri://localhost/" };
        if let Ok(u) = Url::parse(splash) { let _ = win.navigate(u); }
        trouble(&win, "Haus stopped unexpectedly", "Haus ended with an error. Press Try again. If it keeps happening, open the folder with the log and send haus.log to whoever helps you.");
        return;
      }
    }
    if proves_haus() { misses = 0; } else { misses += 1; }
    // Quit Haus in Home (or an earlier Haus that was quit): it no longer answers, so the window closes too.
    if misses >= 2 { if cfg!(debug_assertions) { eprintln!("[shell] Home stopped answering: closing"); } app.exit(0); return; }
  }
}

/// Plain HTTP on the loopback address, as the page itself would talk: Home's cookie first, then the same "Quit Haus"
/// request its button sends (cookie + Origin of this very address). Short timeouts: closing never hangs.
fn http(req: &str) -> Option<String> { http_at(IpAddr::V4(Ipv4Addr::LOCALHOST), req) }
fn connect(ip: IpAddr) -> Option<TcpStream> { TcpStream::connect_timeout(&SocketAddr::new(ip, PORT), Duration::from_millis(400)).ok() }
fn http_at(ip: IpAddr, req: &str) -> Option<String> {
  let mut s = connect(ip)?;
  s.set_read_timeout(Some(Duration::from_millis(1500))).ok()?;
  s.write_all(req.as_bytes()).ok()?;
  let mut buf = Vec::new();
  let mut chunk = [0u8; 4096];
  while buf.len() < 65536 {
    match s.read(&mut chunk) { Ok(0) | Err(_) => break, Ok(n) => buf.extend_from_slice(&chunk[..n]) }
  }
  Some(String::from_utf8_lossy(&buf).into_owned())
}
/// Ask the running Haus for a new single-use launch file: POST /launch/renew with the ai-token from this person's
/// Haus folder (the same file the hello proof uses), no Origin. It ends the session open now.
fn renew_launch() -> bool {
  let token = match std::fs::read_to_string(data_dir().join("ai-token")) { Ok(t) => t.trim().to_string(), Err(_) => return false };
  if token.len() != 64 || !token.bytes().all(|c| c.is_ascii_hexdigit()) { return false; }
  http(&format!("POST /launch/renew HTTP/1.1\r\nHost: 127.0.0.1:{PORT}\r\nAuthorization: Bearer {token}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"))
    .map(|r| r.starts_with("HTTP/1.1 200")).unwrap_or(false)
}
fn ask_haus_to_quit() -> bool {
  // The same steps as the page: open Home with a fresh launch secret (cookie + session token), then "Quit Haus".
  // The window is closing, so ending its own session first costs nothing.
  if !renew_launch() { return false; }
  let Some(u) = launch_url() else { return false };
  let (q, host) = (u.query().unwrap_or(""), format!("{}:{PORT}", u.host_str().unwrap_or("")));
  let page = match http(&format!("GET /?{q} HTTP/1.1\r\nHost: {host}\r\nSec-Fetch-Mode: navigate\r\nSec-Fetch-Dest: document\r\nConnection: close\r\n\r\n")) { Some(p) => p, None => return false };
  let cookie = page.lines().take_while(|l| !l.is_empty())
    .filter_map(|l| l.strip_prefix("Set-Cookie: ").or_else(|| l.strip_prefix("set-cookie: ")))
    .filter_map(|c| c.split(';').next()).find(|c| c.starts_with("haus=")).map(str::to_string);
  let token: String = page.split("#s=").nth(1).map(|t| t.chars().take_while(|c| c.is_ascii_hexdigit()).collect()).unwrap_or_default();
  let (Some(cookie), true) = (cookie, token.len() == 64) else { return false };
  let req = format!("POST /api/quit HTTP/1.1\r\nHost: {host}\r\nOrigin: http://{host}\r\nCookie: {cookie}\r\nX-Haus-Session: {token}\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}");
  http(&req).map(|r| r.starts_with("HTTP/1.1 200")).unwrap_or(false)
}

/// Closing the window is "Quit Haus". The service is asked the way the button asks it; a copy this window started
/// that is still running after 3 seconds is then ended by Windows (Haus writes every file whole through a rename,
/// so that never leaves half a file).
fn stop_haus(app: &AppHandle) {
  let shell = app.state::<Arc<Shell>>().inner().clone();
  if shell.quitting.swap(true, Ordering::SeqCst) { return; }
  let asked = proves_haus() && ask_haus_to_quit();
  let mut slot = shell.child.lock().unwrap();
  if let Some(child) = slot.as_mut() {
    let until = Instant::now() + Duration::from_secs(if asked { 3 } else { 0 });
    while Instant::now() < until {
      if matches!(child.try_wait(), Ok(Some(_))) { break; }
      std::thread::sleep(Duration::from_millis(100));
    }
    if !matches!(child.try_wait(), Ok(Some(_))) { let _ = child.kill(); let _ = child.wait(); }
  }
  *slot = None;
}

/// The only addresses this window shows. Everything else is refused; a clicked http(s) link opens in the person's
/// own browser.
fn allowed_here(app: &AppHandle, u: &Url) -> bool {
  match u.scheme() {
    "tauri" => u.host_str() == Some("localhost"),
    "http" if u.host_str() == Some("tauri.localhost") => u.port().is_none(),
    "http" => allowed_home(app, u),
    "about" => u.as_str() == "about:blank",
    _ => false,
  }
}
/// Home at the address of the Haus that is running now; an earlier start's address, or 127.0.0.1, is not it.
fn allowed_home(app: &AppHandle, u: &Url) -> bool {
  let host = app.state::<Arc<Shell>>().home_host.lock().unwrap().clone();
  u.scheme() == "http" && host.is_some() && u.host_str() == host.as_deref() && u.port() == Some(PORT)
}
fn open_outside(u: &Url) {
  if !matches!(u.scheme(), "http" | "https") { return; }
  // Windows' own "open this link" (ShellExecute), never a command line the link could add switches to.
  let _ = tauri_plugin_opener::open_url(u.as_str(), None::<&str>);
}

fn navigation(app: &AppHandle, u: &Url) -> bool {
  if u.scheme() == "haus-shell" {
    // The start screen's two buttons. Refused as navigation; acted on here, and only while the start screen is what
    // the window shows: Home (or anything it links to) can't restart or stop the service this way (outside review).
    if app.state::<Arc<Shell>>().home_shown.load(Ordering::SeqCst) { return false; }
    match u.host_str() {
      Some("retry") => {
        if let Some(w) = app.get_webview_window("main") {
          let (a, w2) = (app.clone(), w.clone());
          std::thread::spawn(move || start(a, w2));
        }
      }
      Some("log-folder") => {
        let _ = tauri_plugin_opener::open_path(data_dir(), None::<&str>);
      }
      _ => {}
    }
    return false;
  }
  // Once Home is showing, nothing goes back to the start screen except the shell itself (it clears home_shown first).
  // A mouse Back button took Home away while a one-time recovery key was on screen (owner's Win10 run, 2026-12-16).
  let start_screen = (u.scheme() == "tauri" && u.host_str() == Some("localhost")) || (u.scheme() == "http" && u.host_str() == Some("tauri.localhost"));
  if start_screen && app.state::<Arc<Shell>>().home_shown.load(Ordering::SeqCst) { return false; }
  if allowed_here(app, u) { return true; }
  open_outside(u);
  false
}

fn show(app: &AppHandle) {
  if let Some(w) = app.get_webview_window("main") {
    let _ = w.unminimize();
    let _ = w.show();
    let _ = w.set_focus();
  }
}

fn main() {
  let shell = Arc::new(Shell { child: Mutex::new(None), splash_ready: AtomicBool::new(false), starting: AtomicBool::new(false), home_shown: AtomicBool::new(false), home_host: Mutex::new(None), quitting: AtomicBool::new(false) });
  let app = tauri::Builder::default()
    // A second double-click brings this window forward instead of starting a second Haus.
    .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| show(app)))
    .manage(shell)
    .setup(|app| {
      let handle = app.handle().clone();
      let nav = handle.clone();
      let outside = handle.clone();
      let win = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title("Haus")
        .inner_size(1180.0, 800.0)
        .min_inner_size(720.0, 520.0)
        .center()
        // Home's own words differ by one line in this window: closing it stops Haus (ui/room.js reads this flag).
        .initialization_script("window.__hausWindow = true;")
        .background_color(tauri::window::Color(0x1d, 0x1a, 0x24, 0xff))
        .on_page_load(|w, p| {
          if matches!(p.event(), tauri::webview::PageLoadEvent::Finished) && !allowed_home(w.app_handle(), p.url()) {
            w.app_handle().state::<Arc<Shell>>().splash_ready.store(true, Ordering::SeqCst);
          }
        })
        .on_navigation(move |u| navigation(&nav, u))
        .on_new_window(move |u, _features| {
          // A link meant for a new tab: never a second window here; the person's own browser, if it is http(s).
          if !allowed_here(&outside, &u) { open_outside(&u); }
          NewWindowResponse::Deny
        })
        .build()?;

      // The mark by the clock: Haus is running while it is there.
      let open = MenuItem::with_id(app, "open", "Open Haus", true, None::<&str>)?;
      let quit = MenuItem::with_id(app, "quit", "Quit Haus", true, None::<&str>)?;
      let menu = Menu::with_items(app, &[&open, &quit])?;
      let mut tray = TrayIconBuilder::with_id("haus").tooltip("Haus is running on this computer").menu(&menu)
        .on_menu_event(|app, e| match e.id().as_ref() {
          "open" => show(app),
          "quit" => { stop_haus(app); app.exit(0); }
          _ => {}
        });
      if let Some(icon) = app.default_window_icon() { tray = tray.icon(icon.clone()); }
      tray.build(app)?;

      std::thread::spawn(move || start(handle, win));
      Ok(())
    })
    .on_window_event(|w, e| {
      if let WindowEvent::CloseRequested { api, .. } = e {
        // Hide at once, stop Haus off the window's thread (it can take a few seconds), then end.
        api.prevent_close();
        let _ = w.hide();
        let app = w.app_handle().clone();
        std::thread::spawn(move || { stop_haus(&app); app.exit(0); });
      }
    })
    .build(tauri::generate_context!())
    .expect("Haus's window could not open");
  app.run(|app, e| {
    if cfg!(debug_assertions) { eprintln!("[shell] event {e:?}"); }
    if let RunEvent::Exit = e { stop_haus(app); }
  });
}
