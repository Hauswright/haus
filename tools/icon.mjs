// The Haus mark as a Windows icon: the crew's pick (issue #19, tools/icon-art.mjs), read from the PNGs rendered into
// ui/icons/ (one a size, each drawn at its own level of detail). One .ico with eight sizes; 16 to 64 px are 32-bit
// bitmaps (read by every Windows), 256 px is a PNG (Vista and later). Node built-ins only.
import { deflateSync, inflateSync, crc32 } from 'node:zlib';
import { readFileSync } from 'node:fs';

export const ICON_SIZES = [16, 20, 24, 32, 40, 48, 64, 256];
const ICONS = new URL('../ui/icons/', import.meta.url);

/** RGBA pixels (top row first) of an 8-bit RGBA, non-interlaced PNG: the kind ui/icons/ holds. */
export function decodePng(buf) {
  if (buf.toString('latin1', 1, 4) !== 'PNG') throw new Error('not a PNG');
  let at = 8, w = 0, h = 0; const idat = [];
  while (at < buf.length) {
    const len = buf.readUInt32BE(at), type = buf.toString('latin1', at + 4, at + 8), data = buf.subarray(at + 8, at + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4);
      if (data[8] !== 8 || data[9] !== 6 || data[12] !== 0) throw new Error('ui/icons PNGs must be 8-bit RGBA, not interlaced');
    } else if (type === 'IDAT') idat.push(data);
    at += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat)), stride = w * 4, out = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const ft = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), o = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? out[o + x - 4] : 0, b = y ? out[o - stride + x] : 0, c = x >= 4 && y ? out[o - stride + x - 4] : 0;
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      const pred = ft === 0 ? 0 : ft === 1 ? a : ft === 2 ? b : ft === 3 ? (a + b) >> 1 : (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      out[o + x] = (line[x] + pred) & 255;
    }
  }
  return { w, h, rgba: out };
}
/** RGBA pixels (top row first) of the mark at `size` px. */
export function drawMark(size) {
  const { w, h, rgba } = decodePng(readFileSync(new URL(`haus-${size}.png`, ICONS)));
  if (w !== size || h !== size) throw new Error(`ui/icons/haus-${size}.png is ${w}x${h}`);
  return rgba;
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
