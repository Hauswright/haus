// Adding Haus to Claude Desktop's own settings file, when the person presses the button in Home.
// Only the one entry mcpServers.haus is written. Every other key stays as it was, the old file is copied aside first,
// and a file that isn't valid JSON is left untouched (the person is told instead).
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, copyFileSync, readdirSync, unlinkSync } from 'node:fs';
import { join, dirname, win32 } from 'node:path';
import { homedir } from 'node:os';

export type WinSystemBinary = 'icacls.exe' | 'whoami.exe' | 'rundll32.exe' | 'notepad.exe' | 'explorer.exe' | 'WindowsPowerShell\\v1.0\\powershell.exe';

/** Resolves a Windows system binary strictly inside local SystemRoot (never CWD/Downloads or a UNC share). */
export function winSystemExe(exe: WinSystemBinary, env: NodeJS.ProcessEnv = process.env): string {
  const raw = String(env.SystemRoot || env.windir || 'C:\\Windows').trim().replace(/\\+$/, '');
  const root = /^[A-Za-z]:\\[^<>:"/|?*\x00-\x1f]+$/.test(raw) && !raw.includes('..') ? raw : 'C:\\Windows';
  return exe === 'explorer.exe' ? win32.join(root, 'explorer.exe') : win32.join(root, 'System32', exe);
}

/** Extracts the exact numeric user SID (S-1-5-...) from `whoami.exe /user /fo csv /nh` so icacls works on Win10 Home PCs where COMPUTERNAME === USERNAME, Microsoft Accounts, and non-English locales. */
export function parseWhoamiSid(csvOutput: string): string | null {
  const m = /"(S-1-5-\d+(?:-\d+)+)"/.exec(String(csvOutput ?? ''));
  return m ? m[1] : null;
}

/** Builds safe, cmd.exe-free Windows launch commands (preventing CVE-2024-24576 BatBadBut & Downloads CWD hijacking). */
export function windowsOpenWays(target: string, env: NodeJS.ProcessEnv = process.env): [string, string[]][] {
  if (!target || /[\x00-\x1f\x7f]/.test(target)) return [];
  if (/^http:\/\/127\.0\.0\.1:\d{1,5}(\/[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=%-]*)?$/.test(target)) {
    return [[winSystemExe('explorer.exe', env), [target]], [winSystemExe('rundll32.exe', env), ['url.dll,FileProtocolHandler', target]]];
  }
  if (/^[A-Za-z]:\\[^<>:"/|?*\x00-\x1f]+\.txt$/i.test(target)) {
    return [[winSystemExe('notepad.exe', env), [target]], [winSystemExe('explorer.exe', env), [target]]];
  }
  if (/^[A-Za-z]:\\[^<>:"/|?*\x00-\x1f]+\\open-home\.html$/i.test(target)) {
    return [[winSystemExe('explorer.exe', env), [target]], [winSystemExe('rundll32.exe', env), ['url.dll,FileProtocolHandler', target]]];
  }
  return [];
}

export interface McpEntry { command: string; args: string[]; env?: Record<string, string> }
export type AddResult =
  | { ok: true; file: string; created: boolean; unchanged: boolean; backup?: string }
  | { ok: false; file: string; error: string };
export type UndoResult =
  | { ok: true; file: string; restored: 'backup' | 'removed-entry' | 'deleted' | 'unchanged' }
  | { ok: false; file: string; error: string };

const NAME = 'claude_desktop_config.json';

/** Where Claude Desktop keeps its settings on this system. On Windows a Store (MSIX) install reads its own copy
 *  under Packages\Claude_...\LocalCache (community reports, 2026), so that one is filled in too when it is there. */
export function claudeDesktopConfigs(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform, home = homedir()): string[] {
  if (platform === 'win32') {
    const out = [join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'Claude', NAME)];
    const packages = join(env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'Packages');
    try {
      for (const d of readdirSync(packages)) {
        const dir = join(packages, d, 'LocalCache', 'Roaming', 'Claude');
        if (/^Claude_[A-Za-z0-9]+$/.test(d) && existsSync(dir)) out.push(join(dir, NAME));
      }
    } catch { /* no Store apps folder */ }
    return out;
  }
  if (platform === 'darwin') return [join(home, 'Library', 'Application Support', 'Claude', NAME)];
  return [join(env.XDG_CONFIG_HOME || join(home, '.config'), 'Claude', NAME)];
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const stamp = (t: number) => new Date(t).toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');

export function addToClaudeDesktop(file: string, entry: McpEntry, now = Date.now()): AddResult {
  try {
    let config: Record<string, unknown> = {};
    const had = existsSync(file);
    if (had) {
      const raw = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
      if (raw.trim()) {
        let j: unknown;
        try { j = JSON.parse(raw); } catch { return { ok: false, file, error: 'Claude Desktop\'s settings file isn\'t valid JSON, so Haus left it untouched. Fix or remove it, then press the button again.' }; }
        if (!isObject(j)) return { ok: false, file, error: 'Claude Desktop\'s settings file doesn\'t hold a settings object, so Haus left it untouched.' };
        config = j;
      }
    }
    const servers = config.mcpServers;
    if (servers !== undefined && !isObject(servers)) return { ok: false, file, error: 'The mcpServers part of Claude Desktop\'s settings isn\'t a list of servers, so Haus left the file untouched.' };
    if (isObject(servers) && JSON.stringify(servers.haus) === JSON.stringify(entry)) return { ok: true, file, created: false, unchanged: true };
    let backup: string | undefined;
    if (had) {
      backup = `${file}.before-haus-${stamp(now)}`;
      // A Haus entry already in the file carries a connection key: the backup keeps everything else as it was, but not
      // that key, so no extra plain copy of it is left lying around (outside review, 2026-12-17, finding 5).
      const oldEnv = isObject(servers) && isObject(servers.haus) && isObject((servers.haus as Record<string, unknown>).env) ? (servers.haus as Record<string, unknown>).env as Record<string, unknown> : null;
      if (oldEnv && 'HAUS_AI_KEY' in oldEnv) {
        const copy = JSON.parse(JSON.stringify(config)) as { mcpServers: { haus: { env: Record<string, unknown> } } };
        copy.mcpServers.haus.env.HAUS_AI_KEY = '(removed by Haus: a connection key is never kept in a backup)';
        writeFileSync(backup, JSON.stringify(copy, null, 2) + '\n', { mode: 0o600 });
      } else copyFileSync(file, backup);
    }
    else mkdirSync(dirname(file), { recursive: true });
    config.mcpServers = { ...(isObject(servers) ? servers : {}), haus: entry };
    const tmp = `${file}.haus-tmp`;
    writeFileSync(tmp, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });   // it holds this connection's key
    renameSync(tmp, file);
    return { ok: true, file, created: !had, unchanged: false, ...(backup ? { backup } : {}) };
  } catch (e) {
    return { ok: false, file, error: `Haus couldn't write Claude Desktop's settings (${String((e as NodeJS.ErrnoException).code ?? 'error')}). Use "Do it by hand instead".` };
  }
}

/** One-tap undo for an external Claude Desktop settings write: removes only mcpServers.haus (preserving newer edits), deletes a file Haus created if now empty, and leaves unparseable JSON untouched so user edits are never overwritten. */
export function undoClaudeDesktop(file: string, _backup?: string, created = false): UndoResult {
  try {
    if (!existsSync(file)) return { ok: true, file, restored: 'unchanged' };
    let j: unknown;
    try {
      const raw = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
      j = raw.trim() ? JSON.parse(raw) : {};
    } catch {
      return { ok: false, file, error: 'Claude Desktop\'s settings file isn\'t valid JSON right now, so Haus left it untouched. Fix the file or restore your backup manually.' };
    }
    if (!isObject(j) || !isObject(j.mcpServers) || !('haus' in j.mcpServers)) return { ok: true, file, restored: 'unchanged' };
    const rest = { ...j.mcpServers };
    delete rest.haus;
    if (created && Object.keys(rest).length === 0 && Object.keys(j).length === 1) {
      unlinkSync(file);
      return { ok: true, file, restored: 'deleted' };
    }
    const next = { ...j, mcpServers: rest };
    const tmp = `${file}.haus-undo-${process.pid}-${Date.now()}.tmp`;
    writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
    renameSync(tmp, file);
    return { ok: true, file, restored: 'removed-entry' };
  } catch (e) {
    return { ok: false, file, error: `Haus couldn't undo Claude Desktop's settings (${String((e as NodeJS.ErrnoException).code ?? 'error')}).` };
  }
}
