import { describe, expect, it } from 'vitest';
import { dropShadow, fitDown } from '../art-finish.js';
import { Img, type Rgba } from '../gen-placeholder-art.js';

const INK: Rgba = [0, 0, 0, 255];
const GREEN: Rgba = [60, 160, 60, 255];

function opaque(img: Img): number {
  let n = 0;
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) if (img.alpha(x, y) > 0) n++;
  return n;
}

/** Rows (top to bottom) that hold at least one opaque pixel, as a contiguous count. */
function rowsCovered(img: Img): number[] {
  const rows: number[] = [];
  for (let y = 0; y < img.h; y++) {
    let any = false;
    for (let x = 0; x < img.w; x++) if (img.alpha(x, y) > 0) any = true;
    if (any) rows.push(y);
  }
  return rows;
}

describe('fitDown', () => {
  it('keeps a thin outlined stroke connected (a vine)', () => {
    // a 3 px wide vertical vine (ink, green, ink) 32 px tall next to a solid block
    const img = new Img(32, 32);
    for (let y = 0; y < 32; y++) {
      img.set(4, y, INK);
      img.set(5, y, GREEN);
      img.set(6, y, INK);
    }
    img.rect(14, 8, 16, 24, GREEN);
    const out = fitDown(img, 24, 18);
    expect(out.h).toBe(18);
    const rows = rowsCovered(out);
    expect(rows.length).toBe(18);
    // every output row still has a vine pixel in the left third
    for (let y = 0; y < out.h; y++) {
      let vine = false;
      for (let x = 0; x < Math.floor(out.w / 3); x++) if (out.alpha(x, y) > 0) vine = true;
      expect(vine, `row ${y}`).toBe(true);
    }
  });

  it('keeps a 1 px diagonal line from breaking into pieces', () => {
    const img = new Img(30, 30);
    for (let i = 0; i < 30; i++) img.set(i, i, INK);
    const out = fitDown(img, 15, 15);
    expect(rowsCovered(out).length).toBe(out.h);
  });

  it('shrinks a solid shape to a solid shape of the fitted size, and never enlarges', () => {
    const img = new Img(32, 32);
    img.rect(0, 0, 32, 32, GREEN);
    const out = fitDown(img, 16, 16);
    expect([out.w, out.h]).toEqual([16, 16]);
    expect(opaque(out)).toBe(256);
    const small = new Img(10, 10);
    small.rect(2, 2, 6, 6, GREEN);
    expect(fitDown(small, 20, 20)).toBe(small);
  });

  it('is deterministic', () => {
    const img = new Img(32, 32);
    for (let y = 0; y < 32; y++)
      for (let x = 0; x < 32; x++)
        if ((x * 7 + y * 13) % 5 < 3) img.set(x, y, [(x * 8) % 256, (y * 8) % 256, 90, 255]);
    const a = fitDown(img, 20, 20);
    const b = fitDown(img, 20, 20);
    expect(Buffer.from(a.px).equals(Buffer.from(b.px))).toBe(true);
  });
});

describe('dropShadow', () => {
  it('removes a wide flat black blob under the feet but keeps thick black legs', () => {
    const img = new Img(32, 32);
    img.rect(8, 0, 16, 20, GREEN); // body
    img.rect(10, 20, 4, 10, INK); // two 4 px wide black legs, taller than wide
    img.rect(18, 20, 4, 10, INK);
    img.rect(4, 29, 24, 3, INK); // the baked ground shadow
    const out = dropShadow(img);
    // the shadow's middle row is gone outside the legs
    expect(out.alpha(6, 30)).toBe(0);
    expect(out.alpha(26, 30)).toBe(0);
    // the legs above the shadow are untouched
    for (let y = 20; y < 28; y++) {
      expect(out.alpha(11, y), `left leg ${y}`).toBeGreaterThan(0);
      expect(out.alpha(20, y), `right leg ${y}`).toBeGreaterThan(0);
    }
  });

  it('keeps an upright black blob (not shadow-shaped)', () => {
    const img = new Img(32, 32);
    img.rect(8, 0, 16, 18, GREEN);
    img.rect(12, 18, 5, 14, INK);
    const out = dropShadow(img);
    expect(opaque(out)).toBe(opaque(img));
  });
});
