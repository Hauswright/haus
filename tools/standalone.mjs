// Joins the Home page into one file for a quick look without the local service (preview only).
import { readFileSync, writeFileSync } from 'node:fs';
const theme = readFileSync('dist/theme.js', 'utf8').replace(/^export /gm, '') + '\n' + readFileSync('dist/mood.js', 'utf8').replace(/^export /gm, '') + '\n' + readFileSync('dist/packs.js', 'utf8').replace(/^export /gm, '') + '\n' + readFileSync('dist/play.js', 'utf8').replace(/^export /gm, '') + '\n' + readFileSync('dist/chime.js', 'utf8').replace(/^export /gm, '') + '\n' + readFileSync('dist/duet.js', 'utf8').replace(/^export /gm, '');
const app = readFileSync('ui/app.js', 'utf8').replace(/^import .*$/gm, '');
const css = readFileSync('ui/app.css', 'utf8');
let html = readFileSync('ui/index.html', 'utf8')
  .replace('<link rel="stylesheet" href="/app.css">', `<style>\n${css}\n</style>`)
  .replace('<script type="module" src="/app.js"></script>', '');
html = html.replace('<title>Haus: set up your Home</title>', '<title>Haus: set up your Home</title>\n<meta name="claude:search" content="A setup flow for a shared human and AI workspace. Answer a few questions with cards or your own words, pick a starter look, tailor colours and type, and watch a preview of your starting thread restyle as you go. Like an onboarding wizard and theme picker.">');
html = html.replace(' <a class="back" href="/">Back to your room</a>', ''); // the preview file has no room to go back to
html = html.replace('</body>', `<script type="module">\n${theme}\n${app}\n</script>\n</body>`);
// One shared scope: refuse to write a page whose modules clash (two top-level names alike).
import('node:child_process').then(({ execFileSync }) => {
  writeFileSync('build/.joined-check.mjs', theme + '\n' + app);
  try { execFileSync(process.execPath, ['--check', 'build/.joined-check.mjs'], { stdio: 'pipe' }); }
  catch (e) { console.error('joined page does not parse:\n' + String(e.stderr)); process.exit(1); }
  writeFileSync(process.argv[2] ?? 'build/home-preview.html', html);
  console.log('written');
});
