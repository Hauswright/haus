import { crew } from './forms.mjs';
import fs from 'fs';
const BODY='#15141b', RIM='#e9e2da', ORANGE='#f97316', CYAN='#3fd9e8';
const svg = (inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${inner}</svg>`;
const poly = (pts) => `<polygon points="${pts}" fill="${BODY}" stroke="${RIM}" stroke-width="2.4" stroke-linejoin="miter"/>`;
// d = detailed (48 px and up); !d = small variant for 16/32 px: no carving, bigger forms.
// Crew order everywhere: Lathe (slab), Vigil (aperture), Vesper (astrolabe), Celadon (loom).
function grid(cells, s, d){ return cells.map((c,i)=>crew[i](c[0],c[1],s,d)).join(''); }
const door = `<rect x="29" y="56" width="6" height="6" fill="${ORANGE}"/>`;
export const opts = {
  // A: stepped terrace roof. The roof climbs in 45-degree terraces to a flat crown; light on the crown.
  A_terrace: d => svg(poly('22,3 42,3 48,9 48,13 54,13 60,19 60,58 56,62 8,62 4,58 4,19 10,13 16,13 16,9') +
     (d ? `<line x1="24" y1="6.6" x2="40" y2="6.6" stroke="${CYAN}" stroke-width="1.4"/>` : `<rect x="22" y="4.6" width="20" height="2.6" fill="${CYAN}"/>`) +
     grid([[20,d?27:28],[44,d?27:28],[20,d?45:46],[44,d?45:46]], d?7:8.2, d) + door),
  // B: split ridge. Two halves of a gable that never touch; a spine of light runs down between them.
  B_split: d => svg(poly('29,3 29,62 6,62 2,58 2,30') + poly('35,3 35,62 58,62 62,58 62,30') +
     `<rect x="31" y="3" width="2" height="53" fill="${CYAN}"/>` + door +
     grid([[17,d?35:36],[47,d?35:36],[17,d?51:52],[47,d?51:52]], d?6.4:7.6, d)),
  // C: flared eaves round a hearth. The roof overhangs the walls; four forms sit round one orange hearth.
  C_hearth: d => svg(poly('32,2 63,25 56,25 56,58 52,62 12,62 8,58 8,25 1,25') +
     `<rect x="${d?28.5:28}" y="${d?38.5:38}" width="${d?7:8}" height="${d?7:8}" fill="${ORANGE}"/>` +
     (d ? `<line x1="32" y1="6.6" x2="54" y2="22.8" stroke="${CYAN}" stroke-width="1.2"/>` : '') +
     grid([[32,d?27:26.5],[46.5,42],[32,d?55:55],[17.5,42]], d?6:6.6, d)),
  // D: butterfly keystone. Walls lean outward like a keystone; the roof dips into a V that holds a drop of light.
  D_keystone: d => svg(poly('2,4 24,14 32,18 40,14 62,4 54,62 10,62') +
     `<rect x="${d?30.5:30}" y="${d?21:20}" width="${d?3:4}" height="${d?3:4}" transform="rotate(45 32 ${d?22.5:22})" fill="${CYAN}"/>` +
     grid([[20,d?32:33],[44,d?32:33],[22,d?48:49],[42,d?48:49]], d?6.6:7.8, d) + door),
};
fs.mkdirSync('out',{recursive:true});
for (const [k,fn] of Object.entries(opts)) { fs.writeFileSync(`out/${k}.svg`, fn(true)); fs.writeFileSync(`out/${k}-small.svg`, fn(false)); }
console.log(Object.keys(opts).join(' '));
