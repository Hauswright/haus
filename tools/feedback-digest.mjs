#!/usr/bin/env node
// Haus Dev Feedback Digest — zero-dependency CLI for inspecting human feedback & 👍 votes via `gh`.
// Usage: npm run feedback [-- --repo hauswright/haus --limit 25]
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i !== -1 && args[i + 1] ? args[i + 1] : fallback;
};

const repo = flag('--repo', 'hauswright/haus');
const limit = Number(flag('--limit', '30')) || 30;
if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
  console.error(`FAIL invalid --repo "${repo}"`);
  process.exit(2);
}

const runGh = (ghArgs) => {
  try {
    return execFileSync('gh', ghArgs, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (e) {
    const msg = String(e.stderr || e.message || e).trim();
    console.error(`FAIL gh ${ghArgs.join(' ')}: ${msg}`);
    process.exit(1);
  }
};

const rawIssues = runGh([
  'issue', 'list',
  '--repo', repo,
  '--state', 'open',
  '--limit', String(limit),
  '--json', 'number,title,author,labels,reactionGroups,comments,createdAt,url',
]);

const issues = JSON.parse(rawIssues || '[]')
  .filter(it => !it.author?.is_bot && !/\[bot\]$/i.test(String(it.author?.login || '')))
  .map(it => {
    const thumbsUp = (it.reactionGroups || []).find(r => r.content === 'THUMBS_UP')?.users?.totalCount ?? 0;
    const labels = (it.labels || []).map(l => l.name);
    return {
      number: it.number,
      title: it.title,
      author: it.author?.login || 'unknown',
      labels,
      thumbsUp,
      comments: Array.isArray(it.comments) ? it.comments.length : 0,
      url: it.url,
    };
  })
  .sort((a, b) => b.thumbsUp - a.thumbsUp || b.comments - a.comments || a.number - b.number);

console.log(`Haus Feedback Digest (${repo}) — ${issues.length} open human item(s), sorted by 👍 votes`);
if (issues.length === 0) {
  console.log('  (none yet — ready for the first 10 testers!)');
  process.exit(0);
}
for (const it of issues) {
  const tag = it.labels.length ? `[${it.labels.join(',')}] ` : '';
  console.log(`  👍 ${String(it.thumbsUp).padStart(2, ' ')}  #${it.number}  ${tag}${it.title}  (@${it.author}, ${it.comments} replies)`);
  console.log(`        ${it.url}`);
}
