// A small diagnostics log in the data folder (haus.log). It records events and errors only, never what anyone wrote,
// so it is safe to share when something goes wrong. Kept under 512 KB (older half dropped).
import { appendFileSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir } from './store.js';

const MAX = 512 * 1024;
let file = '';
export function log(event: string, detail: Record<string, string | number | boolean> = {}) {
  try {
    if (!file) file = join(dataDir(), 'haus.log');
    const line = `${new Date().toISOString()} ${event} ${JSON.stringify(detail)}\n`;
    appendFileSync(file, line, { mode: 0o600 });
    if (statSync(file).size > MAX) { const t = readFileSync(file, 'utf8'); writeFileSync(file, t.slice(t.length / 2)); }
  } catch { /* logging never breaks the app */ }
}
export function logTail(n = 40): string[] {
  try { if (!file) file = join(dataDir(), 'haus.log'); return readFileSync(file, 'utf8').trim().split('\n').slice(-n); } catch { return []; }
}
