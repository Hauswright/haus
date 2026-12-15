// Bidirectional reachability gate for Issue #50 (wire-or-cut):
// Walks static imports from src/main.ts and verifies BOTH directions:
//   1. Any src/*.ts file NOT reached from src/main.ts MUST be listed in docs/unwired.md.
//   2. Any file listed in docs/unwired.md MUST NOT be reached from src/main.ts (and must exist).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function walkTsFiles(dir, rel = 'src') {
  const out = [];
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const p = `${rel}/${ent.name}`;
    if (ent.isDirectory()) out.push(...walkTsFiles(join(dir, ent.name), p));
    else if (ent.name.endsWith('.ts')) out.push(p);
  }
  return out.sort();
}

function reachableFromMain(allFiles) {
  const srcMap = new Map(allFiles.map(f => [f, readFileSync(join(ROOT, f), 'utf8')]));
  const seen = new Set();
  const todo = ['src/main.ts'];
  while (todo.length > 0) {
    const f = todo.pop();
    if (seen.has(f) || !srcMap.has(f)) continue;
    seen.add(f);
    const body = srcMap.get(f);
    for (const m of body.matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g)) {
      let p = normalize(join(dirname(f), m[1])).replace(/\\/g, '/').replace(/\.js$/, '.ts');
      if (!p.endsWith('.ts')) p += '.ts';
      todo.push(p);
    }
  }
  return seen;
}

function checkReachability(allFiles, reached, listed) {
  const unwired = allFiles.filter(f => !reached.has(f));
  const undocumented = unwired.filter(f => !listed.has(f));
  const staleOrReached = [...listed].filter(f => reached.has(f) || !allFiles.includes(f));
  return { undocumented, staleOrReached };
}

test('Issue #50: reachability check fails in both directions (missing unwired file AND stale/reached listed file)', () => {
  const all = ['src/main.ts', 'src/live-wired.ts', 'src/orphan.ts', 'src/lib.ts'];
  const reached = new Set(['src/main.ts', 'src/live-wired.ts']);

  // Direction 1: orphan.ts is neither reached nor listed -> caught
  const d1 = checkReachability(all, reached, new Set(['src/lib.ts']));
  assert.deepEqual(d1.undocumented, ['src/orphan.ts']);
  assert.deepEqual(d1.staleOrReached, []);

  // Direction 2: live-wired.ts is listed in unwired.md even though it IS reached -> caught
  const d2 = checkReachability(all, reached, new Set(['src/lib.ts', 'src/orphan.ts', 'src/live-wired.ts']));
  assert.deepEqual(d2.undocumented, []);
  assert.deepEqual(d2.staleOrReached, ['src/live-wired.ts']);
});

test('Issue #50: every src/*.ts file is either reached from src/main.ts or listed in docs/unwired.md (and vice versa)', () => {
  const allFiles = walkTsFiles(join(ROOT, 'src'));
  const reached = reachableFromMain(allFiles);

  const doc = readFileSync(join(ROOT, 'docs', 'unwired.md'), 'utf8');
  // Parse only the table rows (`| \`src/...\` |`) so prose references to src/main.ts or src/store.ts are ignored.
  const listed = new Set([...doc.matchAll(/^\|\s*`(src\/[a-z0-9_-]+\.ts)`\s*\|/gim)].map(m => m[1]));

  const { undocumented, staleOrReached } = checkReachability(allFiles, reached, listed);
  assert.deepEqual(undocumented, [], `unwired src files missing from docs/unwired.md: ${undocumented.join(', ')}`);
  assert.deepEqual(staleOrReached, [], `stale or already-reached files listed in docs/unwired.md: ${staleOrReached.join(', ')}`);
});
