// Adding Haus to Claude Desktop's own settings file, when the person presses the button in Home.
// Only the one entry mcpServers.haus is written. Every other key stays as it was, the old file is copied aside first,
// and a file that isn't valid JSON is left untouched (the person is told instead).
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, copyFileSync, readdirSync, unlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';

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
    if (had) { backup = `${file}.before-haus-${stamp(now)}`; copyFileSync(file, backup); }
    else mkdirSync(dirname(file), { recursive: true });
    config.mcpServers = { ...(isObject(servers) ? servers : {}), haus: entry };
    const tmp = `${file}.haus-tmp`;
    writeFileSync(tmp, JSON.stringify(config, null, 2) + '\n');
    renameSync(tmp, file);
    return { ok: true, file, created: !had, unchanged: false, ...(backup ? { backup } : {}) };
  } catch (e) {
    return { ok: false, file, error: `Haus couldn't write Claude Desktop's settings (${String((e as NodeJS.ErrnoException).code ?? 'error')}). Use "Do it by hand instead".` };
  }
}

/** One-tap undo for an external Claude Desktop settings write: removes only mcpServers.haus (preserving newer edits), deletes a file Haus created if now empty, or falls back to a same-folder backup if unparseable. */
export function undoClaudeDesktop(file: string, backup?: string, created = false): UndoResult {
  try {
    if (!existsSync(file)) return { ok: true, file, restored: 'unchanged' };
    try {
      const raw = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
      const j: unknown = raw.trim() ? JSON.parse(raw) : {};
      if (!isObject(j) || !isObject(j.mcpServers) || !('haus' in j.mcpServers)) return { ok: true, file, restored: 'unchanged' };
      const rest = { ...j.mcpServers };
      delete rest.haus;
      if (created && Object.keys(rest).length === 0 && Object.keys(j).length === 1) {
        unlinkSync(file);
        return { ok: true, file, restored: 'deleted' };
      }
      const next = { ...j, mcpServers: rest };
      const tmp = `${file}.haus-undo-tmp`;
      writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n');
      renameSync(tmp, file);
      return { ok: true, file, restored: 'removed-entry' };
    } catch {
      if (backup && dirname(backup) === dirname(file) && existsSync(backup)) {
        const tmp = `${file}.haus-undo-tmp`;
        copyFileSync(backup, tmp);
        renameSync(tmp, file);
        return { ok: true, file, restored: 'backup' };
      }
      throw new Error('invalid JSON');
    }
  } catch (e) {
    return { ok: false, file, error: `Haus couldn't undo Claude Desktop's settings (${String((e as NodeJS.ErrnoException).code ?? 'error')}).` };
  }
}
