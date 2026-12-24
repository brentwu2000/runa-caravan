import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { decodePng } from '../png-decode.js';

const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  // the decoder does not check CRCs; any 4 bytes do
  return Buffer.concat([len, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]);
}

function ihdr(w: number, h: number, depth = 8, ctype = 6): Buffer {
  const d = Buffer.alloc(13);
  d.writeUInt32BE(w, 0);
  d.writeUInt32BE(h, 4);
  d[8] = depth;
  d[9] = ctype;
  return chunk('IHDR', d);
}

/** 2x1 RGBA: opaque red, half-transparent blue; `rows` overrides the raw scanlines. */
function png(
  opts: { rows?: Buffer; w?: number; h?: number; idat?: boolean; end?: boolean } = {},
): Buffer {
  const rows = opts.rows ?? Buffer.from([0, 255, 0, 0, 255, 0, 0, 255, 128]);
  return Buffer.concat([
    SIG,
    ihdr(opts.w ?? 2, opts.h ?? 1),
    ...(opts.idat === false ? [] : [chunk('IDAT', deflateSync(rows))]),
    ...(opts.end === false ? [] : [chunk('IEND', Buffer.alloc(0))]),
  ]);
}

describe('decodePng', () => {
  it('decodes a small RGBA image', () => {
    const img = decodePng(png());
    expect([img.w, img.h]).toEqual([2, 1]);
    expect([...img.px]).toEqual([255, 0, 0, 255, 0, 0, 255, 128]);
  });

  it('applies the sub filter', () => {
    // filter 1: each byte adds the one 4 bytes earlier
    const img = decodePng(png({ rows: Buffer.from([1, 10, 20, 30, 255, 5, 5, 5, 0]) }));
    expect([...img.px]).toEqual([10, 20, 30, 255, 15, 25, 35, 255]);
  });

  it('rejects missing IHDR / IDAT / IEND', () => {
    expect(() => decodePng(Buffer.concat([SIG, chunk('IEND', Buffer.alloc(0))]))).toThrow(/IHDR/);
    expect(() => decodePng(png({ idat: false }))).toThrow(/missing IDAT/);
    expect(() => decodePng(png({ end: false }))).toThrow(/IEND/);
  });

  it('rejects truncated files instead of filling zeros', () => {
    const full = png();
    expect(() => decodePng(full.subarray(0, full.length - 6))).toThrow(/truncated/);
    expect(() => decodePng(full.subarray(0, 5))).toThrow(/not a PNG/);
    // image data shorter than the header promises
    expect(() => decodePng(png({ rows: Buffer.from([0, 255, 0, 0]) }))).toThrow(/expected 9/);
    // and longer
    expect(() => decodePng(png({ rows: Buffer.alloc(40) }))).toThrow(/bad image data|expected 9/);
  });

  it('rejects unknown filter types', () => {
    expect(() => decodePng(png({ rows: Buffer.from([5, 1, 2, 3, 4, 5, 6, 7, 8]) }))).toThrow(
      /filter type 5/,
    );
  });

  it('caps the pixel count', () => {
    expect(() => decodePng(png({ w: 100000, h: 100000 }))).toThrow(/exceeds/);
  });
});
