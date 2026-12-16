import { createRequire } from 'module'; const { chromium } = createRequire(import.meta.url)('playwright');
import fs from 'fs';
const b = await chromium.launch(); const p = await b.newPage();
for (const n of process.argv.slice(2)) for (const [sz, f] of [[512,n],[256,n],[48,n],[32,n+'-small'],[16,n+'-small']]) {
  await p.setViewportSize({width:sz,height:sz});
  await p.setContent(`<body style="margin:0;background:transparent"><img src="data:image/svg+xml;base64,${fs.readFileSync('out/'+f+'.svg').toString('base64')}" width="${sz}" height="${sz}" style="display:block">`);
  await p.screenshot({path:`out/${n}-${sz}.png`, omitBackground:true});
}
await b.close();
