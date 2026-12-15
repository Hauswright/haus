// Renders the picked mark (tools/icon-art.mjs) to ui/icon.svg, ui/icons/*.svg|png and a check sheet in /tmp.
// Needs Playwright with Chromium (present in Claude's cloud sessions; not a Haus dependency).
// Run from the repo root: node docs/icon-options/src/render-final.mjs
import { createRequire } from 'module'; import fs from 'fs';
import { hausMarkSvg, levelFor } from '../../../tools/icon-art.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256, 512];
fs.mkdirSync('ui/icons', { recursive: true });
for (const lv of ['full', 'small', 'pip']) fs.writeFileSync(`ui/icons/haus-${lv}.svg`, hausMarkSvg(lv));
fs.writeFileSync('ui/icon.svg', hausMarkSvg('small'));                       // the favicon: tabs show it at 16-32 px
const b = await chromium.launch(), p = await b.newPage();
const uri = lv => 'data:image/svg+xml;base64,' + Buffer.from(hausMarkSvg(lv)).toString('base64');
for (const sz of SIZES) {
  await p.setViewportSize({ width: sz, height: sz });
  await p.setContent(`<body style="margin:0"><img src="${uri(levelFor(sz))}" width="${sz}" height="${sz}" style="display:block">`);
  await p.screenshot({ path: `ui/icons/haus-${sz}.png`, omitBackground: true });
}
// Check sheet: each PNG at its real size and at 4x nearest-neighbour, on Windows-like dark and light taskbars.
const img = sz => `data:image/png;base64,${fs.readFileSync(`ui/icons/haus-${sz}.png`).toString('base64')}`;
const row = bg => `<div style="background:${bg};padding:12px;display:flex;gap:14px;align-items:end">` +
  [256, 64, 48, 32, 24, 20, 16].map(s => `<img src="${img(s)}" width="${s}">`).join('') +
  [32, 24, 16].map(s => `<img src="${img(s)}" width="${s * 4}" style="image-rendering:pixelated">`).join('') + `</div>`;
const q = await b.newPage({ deviceScaleFactor: 1 });
await q.setContent(`<body style="margin:0">${row('#202020')}${row('#f3f3f3')}${row('#0c3b5e')}</body>`);
await q.screenshot({ path: '/tmp/icon/final-sheet.png', fullPage: true });
await b.close(); console.log('ok');
