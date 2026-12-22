// Haus's window and Windows installer (shell/, Tauri 2): one per-user setup.exe that needs no admin rights, puts
// Haus in the Start menu and in "Installed apps" (with an uninstaller), installs Microsoft's WebView2 only if the PC
// lacks it, and carries Haus.exe unchanged in a "service" folder. Run after `npm run build:exe`.
//   node tools/build-shell.mjs            -> shell/src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/*.exe
// Its page for a PC that already has Haus is in shell/src-tauri/nsis/; tools/installer-check.ps1 tries it on Windows.
//   node tools/build-shell.mjs --linux    -> a development build of the window for this Linux machine (no installer)
// Needs (Linux host): Rust with the x86_64-pc-windows-msvc target, cargo-xwin, tauri-cli 2, NSIS (makensis), clang
// and lld; tauri-cli also looks for libayatana-appindicator3-dev. See shell/README.md.
import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { hausIco, drawMark, pngOf } from './icon.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const VERSION = readFileSync(join(ROOT, 'VERSION'), 'utf8').trim();          // v0.2.17
const TAURI = join(ROOT, 'shell', 'src-tauri');
const RELEASE = join(ROOT, 'build', 'release', VERSION);
const say = (s) => console.log(s);

// The icon: the crew's Haus mark (#19, ui/icons/), the same as Haus.exe's: the window, its program, the Start menu and
// the tray take icon.ico; the installer takes it too, and the mark on its header and on its first and last pages.
mkdirSync(join(TAURI, 'icons'), { recursive: true });
writeFileSync(join(TAURI, 'icons', 'icon.ico'), hausIco());
writeFileSync(join(TAURI, 'icons', 'icon.png'), pngOf(256, drawMark(256)));
/** A 24-bit BMP (what NSIS shows) of width x height on `bg`, with the mark at `size` px placed at (x0, y0). */
function bmpWith(width, height, bg, size, x0, y0) {
  const mark = drawMark(size), row = (width * 3 + 3) & ~3, out = Buffer.alloc(54 + row * height);
  out.write('BM', 0); out.writeUInt32LE(out.length, 2); out.writeUInt32LE(54, 10); out.writeUInt32LE(40, 14);
  out.writeInt32LE(width, 18); out.writeInt32LE(height, 22); out.writeUInt16LE(1, 26); out.writeUInt16LE(24, 28); out.writeUInt32LE(row * height, 34);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let [r, g, b] = bg; const mx = x - x0, my = y - y0;
    if (mx >= 0 && my >= 0 && mx < size && my < size) {
      const i = (my * size + mx) * 4, a = mark[i + 3] / 255;
      r = Math.round(mark[i] * a + r * (1 - a)); g = Math.round(mark[i + 1] * a + g * (1 - a)); b = Math.round(mark[i + 2] * a + b * (1 - a));
    }
    const o = 54 + (height - 1 - y) * row + x * 3; out[o] = b; out[o + 1] = g; out[o + 2] = r;
  }
  return out;
}
// The start screen shows the same mark.
copyFileSync(join(ROOT, 'ui', 'icons', 'haus-full.svg'), join(ROOT, 'shell', 'splash', 'haus.svg'));
writeFileSync(join(TAURI, 'icons', 'nsis-header.bmp'), bmpWith(150, 57, [255, 255, 255], 48, 150 - 48 - 6, 4));
writeFileSync(join(TAURI, 'icons', 'nsis-sidebar.bmp'), bmpWith(164, 314, [0x1d, 0x1a, 0x24], 128, 18, 60));

// Version and the files the installer carries, from this build.
const conf = JSON.parse(readFileSync(join(TAURI, 'tauri.conf.json'), 'utf8'));
conf.version = VERSION.replace(/^v/, '');
Object.assign(conf.bundle.windows.nsis, { installerIcon: 'icons/icon.ico', headerImage: 'icons/nsis-header.bmp', sidebarImage: 'icons/nsis-sidebar.bmp' });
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
// On Windows itself (the installer check in windows.yml) no cross-compiler is needed; tauri-cli may come from npm there.
const target = ['--target', 'x86_64-pc-windows-msvc'];
if (process.platform === 'win32') execFileSync(`npx --yes @tauri-apps/cli@2.13.1 build ${target.join(' ')}`, { cwd: TAURI, stdio: 'inherit', shell: true });
else execFileSync('cargo', ['tauri', 'build', '--runner', 'cargo-xwin', ...target], { cwd: TAURI, stdio: 'inherit' });
const name = `Haus_${conf.version}_x64-setup.exe`;
const built = join(TAURI, 'target', 'x86_64-pc-windows-msvc', 'release', 'bundle', 'nsis', name);
const out = join(RELEASE, `Haus-${VERSION}-setup.exe`);
copyFileSync(built, out);
const sha = createHash('sha256').update(readFileSync(out)).digest('hex');
say(`BUILT ${out}\nsha256 ${sha}\nNOT code-signed: sign it (docs/SIGNING.md) before it goes on itch.io.`);
