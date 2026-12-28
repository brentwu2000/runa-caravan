// The shared finishing pass every actor sprite (heroes, creature tiles, code-drawn mochi)
// goes through, so sheets from different packs read as one game: a pixel-aware downscale for
// creature tiles that are drawn larger than the party, a brightness / saturation lift toward
// the bright chibi heroes, one light direction (upper left), a backlight rim on dark figures,
// a 1 px selective outline in one ink, and a single shared palette of hue-shifted ramps.
// Pure functions over Img; no I/O.
import { Img, type Rgba } from './gen-placeholder-art.js';

const lum = (c: Rgba): number => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
const mix = (c: Rgba, to: Rgba, t: number): Rgba => [
  Math.round(c[0] + (to[0] - c[0]) * t),
  Math.round(c[1] + (to[1] - c[1]) * t),
  Math.round(c[2] + (to[2] - c[2]) * t),
  c[3],
];

function get(img: Img, x: number, y: number): Rgba {
  const i = (y * img.w + x) * 4;
  return [img.px[i] ?? 0, img.px[i + 1] ?? 0, img.px[i + 2] ?? 0, img.px[i + 3] ?? 0];
}

const solid = (img: Img, x: number, y: number): boolean =>
  x >= 0 && y >= 0 && x < img.w && y < img.h && img.alpha(x, y) > 0;

// ------------------------------------------------------------------ downscale

/**
 * Takes out a creature tile's baked ground shadow (a pure black blob under the feet): black
 * pixels in the lower 40 % whose eight neighbours are all black or empty. The source's black
 * contour touches colour, so it stays; the stage draws its own shadow.
 */
export function dropShadow(img: Img): Img {
  const black = (x: number, y: number): boolean => {
    if (!solid(img, x, y)) return true;
    const c = get(img, x, y);
    return Math.max(c[0], c[1], c[2]) <= 8;
  };
  let top = img.h;
  let bottom = -1;
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++)
      if (solid(img, x, y)) {
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
  const out = new Img(img.w, img.h);
  out.blit(img, 0, 0);
  const from = Math.ceil(top + (bottom - top + 1) * 0.6);
  for (let y = from; y <= bottom; y++)
    for (let x = 0; x < img.w; x++) {
      if (!solid(img, x, y) || !black(x, y)) continue;
      let alone = true;
      for (let dy = -1; dy <= 1 && alone; dy++)
        for (let dx = -1; dx <= 1; dx++)
          if (!black(x + dx, y + dy)) {
            alone = false;
            break;
          }
      if (alone) out.set(x, y, [0, 0, 0, 0]);
    }
  return out;
}

/**
 * Shrinks a figure so its box fits `maxW` x `maxH` (never enlarges). Each output pixel covers
 * a block of source pixels: it is opaque when about half the block is, and takes the block's
 * medoid colour (a colour that exists in the source, so no blur and no new tones).
 */
export function fitDown(img: Img, maxW: number, maxH: number): Img {
  let x0 = img.w;
  let y0 = img.h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++) {
      if (img.alpha(x, y) === 0) continue;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  if (x1 < 0) return img;
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const f = Math.min(1, maxW / bw, maxH / bh);
  if (f >= 1) return img;
  const ow = Math.max(1, Math.round(bw * f));
  const oh = Math.max(1, Math.round(bh * f));
  const out = new Img(ow, oh);
  for (let oy = 0; oy < oh; oy++)
    for (let ox = 0; ox < ow; ox++) {
      const sx0 = x0 + Math.floor((ox * bw) / ow);
      const sx1 = x0 + Math.max(Math.floor(((ox + 1) * bw) / ow), Math.floor((ox * bw) / ow) + 1);
      const sy0 = y0 + Math.floor((oy * bh) / oh);
      const sy1 = y0 + Math.max(Math.floor(((oy + 1) * bh) / oh), Math.floor((oy * bh) / oh) + 1);
      const cs: Rgba[] = [];
      let n = 0;
      for (let y = sy0; y < sy1; y++)
        for (let x = sx0; x < sx1; x++) {
          n++;
          const c = get(img, x, y);
          if (c[3] > 0) cs.push(c);
        }
      if (cs.length === 0 || cs.length / n < 0.45) continue;
      let best = cs[0] ?? [0, 0, 0, 255];
      let bestD = Infinity;
      for (const a of cs) {
        let d = 0;
        for (const b of cs) d += (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
        if (d < bestD) {
          bestD = d;
          best = a;
        }
      }
      out.set(ox, oy, [best[0], best[1], best[2], 255]);
    }
  return out;
}

// ------------------------------------------------------------------ palette

/** OKLab of an sRGB colour (perceptual distance for the palette lookup). */
function oklab(c: Rgba): [number, number, number] {
  const lin = (v: number): number => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = [lin(c[0]), lin(c[1]), lin(c[2])];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function hsv(h: number, s: number, v: number): Rgba {
  const f = (n: number): number => {
    const k = (n + h / 60) % 6;
    return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return [f(5), f(3), f(1), 255];
}

/** Moves hue `h` toward `to` by `t` (0..1) the short way round. */
function hueToward(h: number, to: number, t: number): number {
  const d = ((to - h + 540) % 360) - 180;
  return (h + d * t + 360) % 360;
}

/**
 * The shared palette: twelve hues at a strong and a muted saturation, seven steps each,
 * shadows leaning blue-violet and lights leaning yellow (hue-shifted ramps), plus a cool
 * neutral ramp and the outline ink.
 */
export const INK: Rgba = [26, 18, 38, 255];
export const PALETTE: readonly Rgba[] = (() => {
  const out: Rgba[] = [INK];
  const values = [0.18, 0.3, 0.44, 0.58, 0.73, 0.87, 0.98];
  for (const h0 of [0, 22, 40, 52, 75, 110, 150, 185, 210, 235, 265, 300, 335])
    for (const sat of [0.82, 0.48, 0.24])
      values.forEach((v, i) => {
        const t = (i - 3) / 3; // -1 shadow .. +1 light
        const h = t < 0 ? hueToward(h0, 250, -t * 0.22) : hueToward(h0, 55, t * 0.18);
        const s = sat * (1 - 0.35 * Math.abs(t) ** 2);
        out.push(hsv(h, s, v));
      });
  for (const v of [0.1, 0.2, 0.32, 0.45, 0.6, 0.75, 0.88, 0.97, 1]) out.push(hsv(230, 0.08, v));
  return out;
})();
const PAL_LAB = PALETTE.map(oklab);
const nearestCache = new Map<number, Rgba>();

/** The palette colour closest to `c` (alpha kept). */
export function nearest(c: Rgba): Rgba {
  const k = (c[0] << 16) | (c[1] << 8) | c[2];
  let hit = nearestCache.get(k);
  if (hit === undefined) {
    const [L, A, B] = oklab(c);
    let best = 0;
    let bd = Infinity;
    PAL_LAB.forEach(([l, a, b], i) => {
      const d = 1.4 * (l - L) ** 2 + (a - A) ** 2 + (b - B) ** 2;
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    hit = PALETTE[best] ?? c;
    nearestCache.set(k, hit);
  }
  return [hit[0], hit[1], hit[2], c[3]];
}

// ------------------------------------------------------------------ finish

/** Per-sprite settings, measured once (on the first frame) so every frame gets the same look. */
export interface FinishParams {
  /** Channel gamma (< 1 lifts the mid tones; blacks stay black). */
  gamma: number;
  /** Saturation multiplier. */
  sat: number;
  /** Strength of the cool backlight rim on dark figures, 0..1. */
  rim: number;
}

/** Brightness the party is drawn at (mean luma of the 0x72 heroes is ~110). */
const TARGET_LUMA = 122;
const WARM: Rgba = [255, 236, 188, 255];
const COOL: Rgba = [52, 36, 104, 255];
const RIM: Rgba = [206, 226, 255, 255];

/** Mean luma of the figure's inside (its edge ring left out). */
function innerLuma(img: Img): number {
  let sum = 0;
  let n = 0;
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++) {
      if (!solid(img, x, y)) continue;
      if (!solid(img, x - 1, y) || !solid(img, x + 1, y)) continue;
      if (!solid(img, x, y - 1) || !solid(img, x, y + 1)) continue;
      sum += lum(get(img, x, y));
      n++;
    }
  return n === 0 ? TARGET_LUMA : sum / n;
}

function graded(c: Rgba, p: FinishParams): Rgba {
  const g = (v: number): number => 255 * (v / 255) ** p.gamma;
  let [r, gg, b] = [g(c[0]), g(c[1]), g(c[2])];
  if (p.sat !== 1) {
    const l = 0.299 * r + 0.587 * gg + 0.114 * b;
    r = l + (r - l) * p.sat;
    gg = l + (gg - l) * p.sat;
    b = l + (b - l) * p.sat;
  }
  const cl = (v: number): number => Math.max(0, Math.min(255, Math.round(v)));
  return [cl(r), cl(gg), cl(b), c[3]];
}

/** Measures the grade for a sprite from one representative frame. */
export function finishParams(img: Img): FinishParams {
  const L = innerLuma(img);
  let gamma = 1;
  if (L < TARGET_LUMA) {
    const want = L + (TARGET_LUMA - L) * 0.6;
    gamma = Math.max(0.5, Math.min(1, Math.log(want / 255) / Math.log(Math.max(1, L) / 255)));
  }
  const p: FinishParams = { gamma, sat: 1.18, rim: 0 };
  // what is left dark after the lift gets a backlight rim so it stands off a dark taskbar
  const after = innerLuma(gradedCopy(img, p));
  p.rim = Math.max(0, Math.min(1, (100 - after) / 45)) * 0.6;
  return p;
}

function gradedCopy(img: Img, p: FinishParams): Img {
  const out = new Img(img.w, img.h);
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++) {
      const c = get(img, x, y);
      if (c[3] > 0) out.set(x, y, graded(c, p));
    }
  return out;
}

/**
 * Grades, lights and outlines one frame. Light comes from the upper left: the pixel inside
 * the top / left edge catches a warm light, the one inside the bottom / right edge a cool
 * violet shade; dark figures also get a cool rim inside every edge but the floor. The edge
 * ring becomes a selective outline (each pixel's own colour pushed toward one ink), and the
 * whole frame snaps to the shared palette.
 */
export function finish(img: Img, p: FinishParams): Img {
  const src = gradedCopy(img, p);
  const out = new Img(img.w, img.h);
  out.blit(src, 0, 0);
  const edge = (x: number, y: number): boolean =>
    solid(src, x, y) &&
    (!solid(src, x - 1, y) ||
      !solid(src, x + 1, y) ||
      !solid(src, x, y - 1) ||
      !solid(src, x, y + 1));
  for (let y = 0; y < src.h; y++)
    for (let x = 0; x < src.w; x++) {
      if (!solid(src, x, y)) continue;
      const c = get(src, x, y);
      if (edge(x, y)) {
        const ink = mix(c, INK, 0.74);
        out.set(x, y, nearest(lum(c) < lum(ink) ? c : ink));
        continue;
      }
      if (lum(c) < 34) {
        out.set(x, y, nearest(c)); // eyes and the source's inner lines stay as drawn
        continue;
      }
      const up = edge(x, y - 1);
      const left = edge(x - 1, y);
      const down = edge(x, y + 1);
      const right = edge(x + 1, y);
      let o = c;
      if (up || left) o = mix(o, WARM, 0.3);
      else if (down || right) o = mix(o, COOL, 0.26);
      if (p.rim > 0 && (up || left || right) && !down) o = mix(o, RIM, p.rim);
      out.set(x, y, nearest(o));
    }
  return out;
}
