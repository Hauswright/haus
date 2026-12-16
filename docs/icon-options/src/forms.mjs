// Crew forms, drawn around (cx,cy) with half-size s. d = detail (false at tiny sizes).
export const C = {
  slab:  { fill:'#55606f', rim:'#a3adbb', line:'#2a3039' },          // gunmetal
  glass: { fill:'#2b6f84', rim:'#8fd3e3', line:'#123844', op:0.92 },  // glass
  ti:    { fill:'#b4bfcd', rim:'#e6ebf1', line:'#5f6b7c' },           // titanium
  porc:  { fill:'#e3ebe2', rim:'#fbfdf8', line:'#9fb3a3' },           // porcelain, celadon glaze
};
const f = n => +n.toFixed(2);
export function slab(cx, cy, s, d) {
  const w = s*0.72, h = s, k = s*0.22, c = C.slab;
  const p = [[cx-w+k,cy-h],[cx+w-k,cy-h],[cx+w,cy-h+k],[cx+w,cy+h-k],[cx+w-k,cy+h],[cx-w+k,cy+h],[cx-w,cy+h-k],[cx-w,cy-h+k]];
  let o = `<polygon points="${p.map(q=>q.map(f).join(',')).join(' ')}" fill="${c.fill}" stroke="${c.rim}" stroke-width="${f(s*0.12)}" stroke-linejoin="miter"/>`;
  if (d) o += `<rect x="${f(cx-w*0.55)}" y="${f(cy-s*0.08)}" width="${f(w*1.1)}" height="${f(s*0.16)}" fill="${c.line}"/>`;
  return o;
}
export function aperture(cx, cy, s, d) {
  const c = C.glass, n = 7, p = [];
  for (let i=0;i<n;i++){ const a = -Math.PI/2 + i*2*Math.PI/n; p.push([cx+s*Math.cos(a), cy+s*Math.sin(a)]); }
  let o = `<polygon points="${p.map(q=>q.map(f).join(',')).join(' ')}" fill="${c.fill}" fill-opacity="${c.op}" stroke="${c.rim}" stroke-width="${f(s*0.12)}" stroke-linejoin="miter"/>`;
  if (d) { // iris blades: each vertex to a point on the inner opening
    const r = s*0.36;
    for (let i=0;i<n;i++){ const a=-Math.PI/2+i*2*Math.PI/n, b=a+2*Math.PI/n*1.0;
      o += `<line x1="${f(p[i][0])}" y1="${f(p[i][1])}" x2="${f(cx+r*Math.cos(b))}" y2="${f(cy+r*Math.sin(b))}" stroke="${c.rim}" stroke-width="${f(s*0.06)}" opacity="0.7"/>`; }
    o += `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r*0.9)}" fill="${c.line}"/>`;
  }
  return o;
}
export function astrolabe(cx, cy, s, d) {
  const c = C.ti;
  let o = `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(s)}" fill="${c.fill}" stroke="${c.rim}" stroke-width="${f(s*0.12)}"/>`;
  if (d) {
    o += `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(s*0.62)}" fill="none" stroke="${c.line}" stroke-width="${f(s*0.07)}"/>`;
    o += `<line x1="${f(cx-s*0.86)}" y1="${f(cy+s*0.3)}" x2="${f(cx+s*0.86)}" y2="${f(cy-s*0.3)}" stroke="${c.line}" stroke-width="${f(s*0.09)}"/>`;
    o += `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(s*0.12)}" fill="${c.line}"/>`;
  } else o += `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(s*0.5)}" fill="none" stroke="${c.line}" stroke-width="${f(s*0.18)}"/>`;
  return o;
}
export function loom(cx, cy, s, d) {
  const c = C.porc, r = s*0.28;
  let o = `<rect x="${f(cx-s)}" y="${f(cy-s)}" width="${f(2*s)}" height="${f(2*s)}" rx="${f(r)}" fill="${c.fill}" stroke="${c.rim}" stroke-width="${f(s*0.12)}"/>`;
  if (d) for (const t of [-0.4,0,0.4]) {
    o += `<line x1="${f(cx+t*s)}" y1="${f(cy-s*0.72)}" x2="${f(cx+t*s)}" y2="${f(cy+s*0.72)}" stroke="${c.line}" stroke-width="${f(s*0.08)}"/>`;
    o += `<line x1="${f(cx-s*0.72)}" y1="${f(cy+t*s)}" x2="${f(cx+s*0.72)}" y2="${f(cy+t*s)}" stroke="${c.line}" stroke-width="${f(s*0.08)}" opacity="0.6"/>`;
  }
  return o;
}
export const crew = [slab, aperture, astrolabe, loom];
