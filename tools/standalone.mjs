// Joins the Home page into one file for a quick look without the local service (preview only).
import { readFileSync, writeFileSync } from 'node:fs';
const theme = readFileSync('dist/theme.js', 'utf8').replace(/^export /gm, '') + '\n' + readFileSync('dist/mood.js', 'utf8').replace(/^export /gm, '') + '\n' + readFileSync('dist/packs.js', 'utf8').replace(/^export /gm, '') + '\n' + readFileSync('dist/play.js', 'utf8').replace(/^export /gm, '') + '\n' + readFileSync('dist/chime.js', 'utf8').replace(/^export /gm, '');
const app = readFileSync('ui/app.js', 'utf8').replace(/^import .*$/gm, '');
const css = readFileSync('ui/app.css', 'utf8');
let html = readFileSync('ui/index.html', 'utf8')
  .replace('<link rel="stylesheet" href="/app.css">', `<style>\n${css}\n</style>`)
  .replace('<script type="module" src="/app.js"></script>', '');
html = html.replace('<title>Haus: set up your Home</title>', '<title>Haus: set up your Home</title>\n<meta name="claude:search" content="A setup flow for a shared human and AI workspace. Answer a few questions with cards or your own words, pick a starter look, tailor colours and type, and watch a preview of your starting thread restyle as you go. Like an onboarding wizard and theme picker.">');
html = html.replace('</body>', `<script type="module">\n${theme}\n${app}\n</script>\n</body>`);
writeFileSync(process.argv[2] ?? 'build/home-preview.html', html);
console.log('written');
