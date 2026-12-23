// A small diagnostics log in the data folder (haus.log). It records events and errors, never a message anyone
// wrote in the room, a note or a task. One kind of line holds words an AI wrote (review round 11, M3): when Haus
// signs a plan for the person under full freedom, the line `auto-signed` carries that plan's title and steps, so a
// record of what Haus signed without their tap exists outside the room file, whatever happens to the room later.
// So: the log is the person's own. It is shown to them whole (Help and data); an AI that asks for diagnostics gets
// it with those words taken out (`logTail(n, true)`), because one AI's plan text is data to another, never a line
// of Haus's own. Before sharing the log with anyone, look at its `auto-signed` lines. Kept under 512 KB (older
// half dropped).
import { appendFileSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir } from './store.js';

const MAX = 512 * 1024;
let file = '';
export function log(event: string, detail: Record<string, string | number | boolean | string[]> = {}) {
  try {
    if (!file) file = join(dataDir(), 'haus.log');
    const line = `${new Date().toISOString()} ${event} ${JSON.stringify(detail)}\n`;
    appendFileSync(file, line, { mode: 0o600 });
    if (statSync(file).size > MAX) { const t = readFileSync(file, 'utf8'); writeFileSync(file, t.slice(t.length / 2)); }
  } catch { /* logging never breaks the app */ }
}
/** The last lines. `noWords`: without the plan text of `auto-signed` lines (for an AI's diagnostics). */
export function logTail(n = 40, noWords = false): string[] {
  try {
    if (!file) file = join(dataDir(), 'haus.log');
    const lines = readFileSync(file, 'utf8').trim().split('\n').slice(-n);
    return noWords ? lines.map(l => / mcp-init \{/.test(l) ? l.replace(/"client":"(?:[^"\\]|\\.)*",?/, '') : / tool-error \{/.test(l) ? l.replace(/,"error":.*\}$/, '}') : / auto-signed \{/.test(l) ? l.replace(/,"title":.*\}$/, ',"words":"left out: the person sees them in Haus"}') : l) : lines;
  } catch { return []; }
}
