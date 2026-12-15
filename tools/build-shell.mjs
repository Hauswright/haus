// Haus's window and Windows installer (shell/, Tauri 2): one per-user setup.exe that needs no admin rights, puts
// Haus in the Start menu and in "Installed apps" (with an uninstaller), installs Microsoft's WebView2 only if the PC
// lacks it, and carries Haus.exe unchanged in a "service" folder. Run after `npm run build:exe`.
//   node tools/build-shell.mjs            -> shell/src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/*.exe
//   node tools/build-shell.mjs --linux    -> a development build of the window for this Linux machine (no installer)
// Needs (Linux host): Rust with the x86_64-pc-windows-msvc target, cargo-xwin, tauri-cli 2, NSIS (makensis), clang
// and lld; tauri-cli also looks for libayatana-appindicator3-dev. See shell/README.md.
import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hausIco, drawMark, pngOf } from './icon.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const VERSION = readFileSync(join(ROOT, 'VERSION'), 'utf8').trim();          // v0.2.17
const TAURI = join(ROOT, 'shell', 'src-tauri');
const RELEASE = join(ROOT, 'build', 'release', VERSION);
const say = (s) => console.log(s);

// The icon: the same house as Haus.exe's, drawn in code.
mkdirSync(join(TAURI, 'icons'), { recursive: true });
writeFileSync(join(TAURI, 'icons', 'icon.ico'), hausIco());
writeFileSync(join(TAURI, 'icons', 'icon.png'), pngOf(256, drawMark(256)));

// Version and the files the installer carries, from this build.
const conf = JSON.parse(readFileSync(join(TAURI, 'tauri.conf.json'), 'utf8'));
conf.version = VERSION.replace(/^v/, '');
const rel = `../../build/release/${VERSION}`;
conf.bundle.resources = {
  [`${rel}/Haus.exe`]: 'service/Haus.exe',
  [`${rel}/haus-mcp.exe`]: 'service/haus-mcp.exe',
  [`${rel}/Licences.txt`]: 'Licences.txt',
  [`${rel}/Start here.txt`]: 'service/Start here.txt',
};
writeFileSync(join(TAURI, 'tauri.conf.json'), JSON.stringify(conf, null, 2) + '\n');
const cargo = readFileSync(join(TAURI, 'Cargo.toml'), 'utf8').replace(/^version = ".*"$/m, `version = "${conf.version}"`);
writeFileSync(join(TAURI, 'Cargo.toml'), cargo);

if (process.argv.includes('--linux')) {
  execFileSync('cargo', ['build'], { cwd: TAURI, stdio: 'inherit' });
  say(`BUILT window (development) ${join(TAURI, 'target', 'debug', 'haus-shell')}`);
  process.exit(0);
}
for (const f of ['Haus.exe', 'haus-mcp.exe', 'Licences.txt', 'Start here.txt']) {
  if (!existsSync(join(RELEASE, f))) throw new Error(`build/release/${VERSION}/${f} is missing: run npm run build:exe first`);
}
execFileSync('cargo', ['tauri', 'build', '--runner', 'cargo-xwin', '--target', 'x86_64-pc-windows-msvc'], { cwd: TAURI, stdio: 'inherit' });
const name = `Haus_${conf.version}_x64-setup.exe`;
const built = join(TAURI, 'target', 'x86_64-pc-windows-msvc', 'release', 'bundle', 'nsis', name);
const out = join(RELEASE, `Haus-${VERSION}-setup.exe`);
copyFileSync(built, out);
const sha = execFileSync('sha256sum', [out], { encoding: 'utf8' }).split(' ')[0];
say(`BUILT ${out}\nsha256 ${sha}\nNOT code-signed: sign it (docs/SIGNING.md) before it goes on itch.io.`);
