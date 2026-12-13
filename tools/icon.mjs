// The Haus mark as a Windows icon, drawn here in code: the same house as ui/icon.svg (a roof over two legs and a
// bar, which also reads as an H), lilac on the dark rounded square. One .ico with eight sizes; 16 to 64 px are
// 32-bit bitmaps (read by every Windows), 256 px is a PNG (Vista and later). Node built-ins only.
import { deflateSync, crc32 } from 'node:zlib';

export const ICON_SIZES = [16, 20, 24, 32, 40, 48, 64, 256];
const BG = [0x1d, 0x1a, 0x24], FG = [0xc9, 0xa3, 0xff];             // --bg and --accent of the page
// ui/icon.svg's path on its 32-unit grid: M16 6 5 15.5h3.2V26h5.6v-6.5h4.4V26h5.6V15.5H27z
const HOUSE = [[16, 6], [5, 15.5], [8.2, 15.5], [8.2, 26], [13.8, 26], [13.8, 19.5], [18.2, 19.5], [18.2, 26], [23.8, 26], [23.8, 15.5], [27, 15.5]];
const RADIUS = 7, SS = 8;                                           // corner radius on the 32 grid; samples per pixel side

function inHouse(x, y) {
  let inside = false;
  for (let i = 0, j = HOUSE.length - 1; i < HOUSE.length; j = i++) {
    const [xi, yi] = HOUSE[i], [xj, yj] = HOUSE[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function inSquare(x, y) {
  const cx = Math.min(Math.max(x, RADIUS), 32 - RADIUS), cy = Math.min(Math.max(y, RADIUS), 32 - RADIUS);
  return (x - cx) ** 2 + (y - cy) ** 2 <= RADIUS * RADIUS;
}
/** RGBA pixels (top row first) of the mark at `size` px, edges smoothed by SS x SS samples a pixel. */
export function drawMark(size) {
  const px = Buffer.alloc(size * size * 4), unit = 32 / size;
  for (let py = 0; py < size; py++) for (let pxl = 0; pxl < size; pxl++) {
    let square = 0, house = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const x = (pxl + (sx + 0.5) / SS) * unit, y = (py + (sy + 0.5) / SS) * unit;
      if (inSquare(x, y)) { square++; if (inHouse(x, y)) house++; }
    }
    const o = (py * size + pxl) * 4, mix = square ? house / square : 0;
    for (let c = 0; c < 3; c++) px[o + c] = Math.round(BG[c] + (FG[c] - BG[c]) * mix);
    px[o + 3] = Math.round(255 * square / (SS * SS));
  }
  return px;
}

function png(size, rgba) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body) >>> 0, body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13); head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head[8] = 8; head[9] = 6;   // 8 bits, RGBA
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);              // filter 0 on every row
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
// A 32-bit icon bitmap: header (height doubled, as icons want), BGRA rows bottom-up, then the 1-bit mask (0 = shown).
function bmp(size, rgba) {
  const maskRow = Math.ceil(size / 32) * 4, out = Buffer.alloc(40 + size * size * 4 + maskRow * size);
  out.writeUInt32LE(40, 0); out.writeInt32LE(size, 4); out.writeInt32LE(size * 2, 8); out.writeUInt16LE(1, 12); out.writeUInt16LE(32, 14);
  out.writeUInt32LE(size * size * 4 + maskRow * size, 20);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const s = (y * size + x) * 4, d = 40 + ((size - 1 - y) * size + x) * 4;
    out[d] = rgba[s + 2]; out[d + 1] = rgba[s + 1]; out[d + 2] = rgba[s]; out[d + 3] = rgba[s + 3];
    if (rgba[s + 3] === 0) out[40 + size * size * 4 + (size - 1 - y) * maskRow + (x >> 3)] |= 0x80 >> (x & 7);
  }
  return out;
}
/** The whole .ico file. */
export function hausIco(sizes = ICON_SIZES) {
  const images = sizes.map(size => { const rgba = drawMark(size); return { size, data: size >= 256 ? png(size, rgba) : bmp(size, rgba) }; });
  const dir = Buffer.alloc(6 + 16 * images.length);
  dir.writeUInt16LE(1, 2); dir.writeUInt16LE(images.length, 4);
  let offset = dir.length;
  images.forEach((im, i) => {
    const e = 6 + 16 * i;
    dir[e] = im.size >= 256 ? 0 : im.size; dir[e + 1] = im.size >= 256 ? 0 : im.size;
    dir.writeUInt16LE(1, e + 4); dir.writeUInt16LE(32, e + 6); dir.writeUInt32LE(im.data.length, e + 8); dir.writeUInt32LE(offset, e + 12);
    offset += im.data.length;
  });
  return Buffer.concat([dir, ...images.map(im => im.data)]);
}
export { png as pngOf };
