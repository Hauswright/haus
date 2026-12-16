import { createRequire } from 'module'; const { chromium } = createRequire(import.meta.url)('playwright');
import fs from 'fs';
const names = process.argv.slice(2);
const b = await chromium.launch(); const p = await b.newPage({deviceScaleFactor:+(process.env.DSF||1)});
const uri = f => 'data:image/svg+xml;base64,'+fs.readFileSync(f).toString('base64');
const row = (n,bg,fg) => `<div style="background:${bg};display:flex;align-items:end;gap:18px;padding:16px;color:${fg}">
 <img src="${uri(`out/${n}.svg`)}" width="256" height="256">
 <img src="${uri(`out/${n}.svg`)}" width="64" height="64">
 <img src="${uri(`out/${n}-small.svg`)}" width="32" height="32">
 <img src="${uri(`out/${n}-small.svg`)}" width="16" height="16">
 <img src="${uri(`out/${n}-small.svg`)}" width="16" height="16" style="image-rendering:pixelated;width:64px;height:64px" class="z"></div>`;
let html = `<body style="margin:0;font:14px sans-serif">`;
for (const n of names) html += `<div style="font:600 18px sans-serif;padding:10px 16px 0;background:#202124;color:#eee">${n.replace("_"," · ")}</div><div style="display:flex">${row(n,'#202124','#eee')}${row(n,'#f1f3f4','#222')}</div>`;
await p.setContent(html);
// draw 16px zoom honestly: render tiny then upscale via canvas
await p.evaluate(async()=>{ for (const im of document.querySelectorAll('img.z')) { await im.decode(); const c=document.createElement('canvas'); c.width=16;c.height=16; const x=c.getContext('2d'); x.fillStyle=getComputedStyle(im.parentElement).backgroundColor; x.fillRect(0,0,16,16); x.drawImage(im,0,0,16,16); const big=document.createElement('canvas'); big.width=64;big.height=64; const y=big.getContext('2d'); y.imageSmoothingEnabled=false; y.drawImage(c,0,0,64,64); im.replaceWith(big);} });
await p.screenshot({path:'sheet.png', fullPage:true}); await b.close();
