# The Haus window and Windows installer

Haus used to open Home in a browser tab. This folder holds what replaces that for people who aren't technical:
a Haus window of its own and a normal Windows installer. It's built with Tauri 2 (MIT/Apache-2.0).

- **What the person sees:** one `Haus-vX.Y.ZZ-setup.exe`. It installs for this Windows user only, so there is no
  admin prompt. The program goes in `%LOCALAPPDATA%\Haus`, with a Start menu entry and an uninstaller under
  Installed apps. Double-clicking Haus opens a window that shows in plain words what is happening ("Starting Haus
  on this computer", then "Opening your Home"). Home then opens inside that window. A tray icon by the clock shows
  that Haus is running and has Open and Quit. If something goes wrong, the window shows the reason, with **Try
  again** and **Open the folder with the log**.
- **What it starts:** Haus.exe, unchanged, from the `service` folder, with `--no-open` only. Settings that would
  open Haus to other computers or pass in an API key are removed first (`CLEAN_ENV` in `src-tauri/src/main.rs`).
  Home is shown only after the program on Haus's address passes the same hello proof the AI tool uses
  (`src/hello.ts`). An open port alone is not enough.
- **Closing the window is "Quit Haus".** Nothing keeps running unseen. Since v0.3.0 (F9), an AI app's Haus tool
  never starts Haus by itself, so AI apps can reach Haus only while the window is open.
- **Opening Home:** since v0.3.0 (#29), Home opens only through the per-start secret Haus writes in
  `open-home.html`. The window reads that address once the hello proof holds.
- **Data:** the room stays in `%APPDATA%\Haus`, as before. Neither the installer nor the uninstaller touches it. The page for a PC that already has
  Haus (upgrade, reinstall, uninstall) is `src-tauri/nsis/already-installed.nsh`; `tools/installer-check.ps1` tries it
  on Windows. `src-tauri/nsis/installer.nsi` is Tauri's template with four marked changes.
- **WebView2:** Windows 11 has it, and so do most Windows 10 PCs. When it is missing, the installer downloads
  Microsoft's WebView2 bootstrapper. That download is the only time the installer itself goes online.

Every safety line on the start screen has a test in `test/shell.test.mjs`. A new line on that screen needs a new
test there. `tools/shell-run-check.sh` runs the real window under Xvfb through four situations: a normal start
with Quit, another program on the address, closing with X, and an earlier Haus already open.

## Build (Linux host, cross-compiled)
1. `npm run build:exe` (Haus.exe and haus-mcp.exe in `build/release/<version>/`).
2. One-time tools: `rustup target add x86_64-pc-windows-msvc`, `cargo install --locked cargo-xwin tauri-cli@^2`,
   `apt-get install nsis clang lld libayatana-appindicator3-dev` (the last one only quiets a tauri-cli check).
3. `node tools/build-shell.mjs`. This writes `build/release/<version>/Haus-<version>-setup.exe`.
4. Window checks on Linux: `apt-get install libwebkit2gtk-4.1-dev xvfb openbox xdotool imagemagick`, then
   `node tools/build-shell.mjs --linux && tools/shell-run-check.sh`.

Tauri's docs say building the Windows installer from Linux works but is less tested than building on Windows.
The installer has to be tried on a real Windows PC before it ships, and signed first (docs/SIGNING.md).
