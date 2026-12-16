// The Haus icon (tools/icon.mjs, from the PNGs in ui/icons/): the file must be a real .ico with every size, and the
// picture must be the crew's mark (two dark halves, a cyan spine, a stone door, no write-mark orange), not noise.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync, crc32 } from 'node:zlib';
import { hausIco, drawMark, ICON_SIZES } from '../tools/icon.mjs';

test('the .ico: a directory of eight images, each where the directory says, bitmaps up to 64 px and a PNG at 256', () => {
  const ico = hausIco();
  assert.deepEqual([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)], [0, 1, ICON_SIZES.length]);
  let end = 6 + 16 * ICON_SIZES.length;
  ICON_SIZES.forEach((size, i) => {
    const e = 6 + 16 * i, bytes = ico.readUInt32LE(e + 8), at = ico.readUInt32LE(e + 12);
    assert.equal(ico[e], size === 256 ? 0 : size); assert.equal(ico.readUInt16LE(e + 6), 32, '32 bits a pixel');
    assert.equal(at, end, `image ${size} follows the one before`); end = at + bytes;
    const image = ico.subarray(at, at + bytes);
    if (size === 256) {
      assert.equal(image.toString('latin1', 1, 4), 'PNG');
      assert.deepEqual([image.readUInt32BE(16), image.readUInt32BE(20), image[24], image[25]], [256, 256, 8, 6]);
      const len = image.readUInt32BE(33), idat = image.subarray(37, 41 + len);
      assert.equal(idat.toString('latin1', 0, 4), 'IDAT'); assert.equal(image.readUInt32BE(41 + len), crc32(idat) >>> 0, 'the chunk checksum holds');
      assert.equal(inflateSync(idat.subarray(4)).length, 256 * (256 * 4 + 1));
    } else {
      assert.deepEqual([image.readUInt32LE(0), image.readInt32LE(4), image.readInt32LE(8), image.readUInt16LE(14)], [40, size, size * 2, 32]);
      assert.equal(bytes, 40 + size * size * 4 + Math.ceil(size / 32) * 4 * size);
    }
  });
  assert.equal(end, ico.length, 'no bytes left over');
});

test('the picture: clear corners, two dark halves split by a cyan spine, a stone door, no orange; at every size', () => {
  const near = (px, want, tol = 40) => want.every((v, i) => Math.abs(px[i] - v) <= tol);
  for (const size of [...ICON_SIZES, 128, 512]) {
    const px = drawMark(size), at = (x, y) => { const i = (Math.floor(y * size) * size + Math.floor(x * size)) * 4; return [...px.subarray(i, i + 4)]; };
    assert.equal(at(0, 0)[3], 0, `${size}: the top corner is clear`);
    const sp = at(0.5, 0.35); assert.ok(sp[0] < 120 && sp[1] > 150 && sp[2] > 170 && sp[3] > 150, `${size}: the spine at the middle is cyan, got ${sp}`);
    assert.ok(near(at(0.5, 0.9), [0xb5, 0xac, 0xa2, 255], 60), `${size}: the door is stone, got ${at(0.5, 0.9)}`);
    for (const x of [0.25, 0.75]) assert.ok(near(at(x, 0.42), [0x15, 0x14, 0x1b, 255], 40) || at(x, 0.42)[3] === 255, `${size}: the ${x < 0.5 ? 'left' : 'right'} half is solid`);
    for (let i = 0; i < px.length; i += 4)
      assert.ok(!(px[i] > 200 && px[i + 1] > 70 && px[i + 1] < 150 && px[i + 2] < 60), `${size}: no write-mark orange anywhere`);
  }
});
