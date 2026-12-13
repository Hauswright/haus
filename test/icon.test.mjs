// The Haus icon is drawn in code (tools/icon.mjs): the file must be a real .ico with every size, and the picture must
// be the mark (dark rounded square, lilac house), not noise.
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

test('the picture: clear corners, the dark square, the lilac house in the middle, the door cut out; the same at every size', () => {
  for (const size of ICON_SIZES) {
    const px = drawMark(size), at = (x, y) => [...px.subarray((Math.floor(y * size) * size + Math.floor(x * size)) * 4, (Math.floor(y * size) * size + Math.floor(x * size)) * 4 + 4)];
    assert.equal(at(0, 0)[3], 0, `${size}: the corner is clear`);
    assert.deepEqual(at(0.5, 0.04), [0x1d, 0x1a, 0x24, 255], `${size}: the square`);
    assert.deepEqual(at(0.5, 0.4), [0xc9, 0xa3, 0xff, 255], `${size}: the house`);
    assert.deepEqual(at(0.5, 0.72), [0x1d, 0x1a, 0x24, 255], `${size}: the door`);
    assert.deepEqual(at(0.34, 0.72), [0xc9, 0xa3, 0xff, 255], `${size}: the left leg`);
  }
});
