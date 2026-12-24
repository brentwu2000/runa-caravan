// Composes manifest sprites from the checked-in CC0 source sheets (client/assets/art/, see
// CREDITS.md there) following tools/art-map.json. Pure: the caller passes a loader for
// source images, so tests and the build use the same code. Called by gen-placeholder-art.ts;
// keys without a mapping keep their procedural placeholder.
import type { DecodedPng } from './png-decode.js';
import { Img, hex, type Rgba } from './gen-placeholder-art.js';

/** One frame cut from a source sheet. `rect` is [x, y, w, h] in source pixels. */
export interface FrameSpec {
  src: string;
  rect: readonly [number, number, number, number];
  /** Horizontal nudge inside the cell after scaling (attack lunge), in output px. */
  dx?: number;
  /** Mix toward white (hurt flash), 0..1. */
  flash?: number;
  flipX?: boolean;
  /** Quarter turns clockwise of the whole frame (a knocked-down hero lies on its side). */
  rot?: number;
  /** Pictures drawn over the frame (a hero's weapon), in source pixels from its top-left. */
  over?: readonly Overlay[];
}

/** A picture cut from a source and drawn over a frame; may reach outside the frame. */
export interface Overlay {
  src: string;
  /** Default: the whole picture. */
  rect?: readonly [number, number, number, number];
  /** Where `grip` (default: the top-left corner) lands, in frame pixels. */
  x: number;
  y: number;
  /** A point of the picture (before rotation). */
  grip?: readonly [number, number];
  /** Rows [from, to) cut out of the picture (shortens a staff's shaft or a bow's limbs). */
  dropRows?: readonly [number, number];
  rot?: number;
  /** Drawn behind the frame instead of over it. */
  under?: boolean;
}

/** Shorthand: one column of a direction-columned sheet (rows are animation frames). */
export interface GridSpec {
  src: string;
  fw: number;
  fh: number;
  col: number;
  rows: readonly number[];
}

/** Shorthand: a character folder with SeparateAnim/{Idle,Walk,Attack,Dead}.png (16 px). */
export interface CharSpec {
  dir: string;
  col: number;
}

/** Shorthand: a side-view hero from separate frame files `<dir>/<name>_{idle,run,hit}_anim_f<n>.png`. */
export interface HeroSpec {
  dir: string;
  name: string;
  /** Rows cut from every frame file: [top, height] (drops the empty rows above the head). */
  rows?: readonly [number, number];
  weapon?: {
    src: string;
    /** Grip point in the weapon picture. */
    grip: readonly [number, number];
    /** The hand in the hero frame (after `rows`). */
    hand: readonly [number, number];
    /** Quarter turns for the strike frame (1: points forward). */
    strikeRot?: number;
    /** Where the strike frame holds the weapon, from the hand (default [2, 0]). */
    strike?: readonly [number, number];
    dropRows?: readonly [number, number];
  };
  /** The pack has no hit frame for this figure: use idle f0 with the flash. */
  noHit?: boolean;
}

/** A tiled picture: tiles of a packed tilemap placed at pixel positions. */
export interface TileLayout {
  w: number;
  h: number;
  parts: readonly {
    src: string;
    tile: number;
    x: number;
    y: number;
    cols?: number;
    size?: number;
    flipX?: boolean;
  }[];
}

export type Op =
  | { op: 'recolor'; map: Record<string, string> }
  /** Pixels relative to the top of the content's centre column (per frame). */
  | { op: 'stamp'; pixels: readonly (readonly [number, number, string])[] }
  /** Deterministic sprinkle of `color` on pixels currently coloured one of `on`. */
  | { op: 'speckle'; on: readonly string[]; color: string; every: number };

export interface SpriteMapEntry {
  frames?: readonly FrameSpec[];
  grid?: GridSpec;
  char?: CharSpec;
  hero?: HeroSpec;
  layout?: TileLayout;
  /** Integer nearest-neighbour upscale. */
  scale?: number;
  /** Output frame size [w, h]; default: the largest scaled frame. */
  cell?: readonly [number, number];
  /** Placement in the cell: 'bottom' (actors stand on the ground, default) or 'center' (icons). */
  align?: 'bottom' | 'center';
  /** Monster sheets: attack frame lunge (index 2) and hurt flash (index 3). */
  attackDx?: number;
  hurtFlash?: number;
  flipX?: boolean;
  ops?: readonly Op[];
  anims?: Record<string, readonly number[]>;
  /**
   * Actors (monster/, class/): rim light and hue-shifted shade on the inner edge (default on),
   * and a 1 px silhouette ring in output pixels (default off; a colour turns it on: MVP aura).
   */
  shade?: boolean;
  outline?: string;
  note?: string;
}

export interface ArtMap {
  note?: string;
  sprites: Record<string, SpriteMapEntry>;
}

export type Loader = (src: string) => DecodedPng;

export interface Composed {
  img: Img;
  frameW: number;
  frameH: number;
  frames: number;
  /** Width of the figure itself (no weapon reach, no lunge), in output px. */
  bodyW?: number;
  /** Animations implied by the shorthand (grid: 7 frames, hero: 8), when it has its own layout. */
  anims?: Record<string, readonly number[]>;
}

/** Grid monster sheets with four rows: idle walks all rows, attack winds up then lunges. */
export const GRID_ANIMS = { idle: [0, 1, 2, 3], attack: [4, 5], hurt: [6] } as const;
export const HERO_ANIMS = { idle: [0, 1, 2, 3], attack: [4, 5], hurt: [6], down: [7] } as const;

/** Rotates a point of a w x h picture by quarter turns clockwise. */
function rotPoint(x: number, y: number, w: number, h: number, q: number): [number, number] {
  let px = x;
  let py = y;
  let cw = w;
  let ch = h;
  for (let i = 0; i < ((q % 4) + 4) % 4; i++) {
    [px, py] = [ch - 1 - py, px];
    [cw, ch] = [ch, cw];
  }
  return [px, py];
}

function heroFrames(e: SpriteMapEntry, h: HeroSpec): FrameSpec[] {
  const [top, height] = h.rows ?? [0, 28];
  const f = (anim: string, n: number): FrameSpec => ({
    src: `${h.dir}/${h.name}_${anim}_anim_f${n}.png`,
    rect: [0, top, 16, height],
  });
  const w = h.weapon;
  const weapon = (dx: number, dy: number, rot: number): Overlay[] =>
    w === undefined
      ? []
      : [
          {
            src: w.src,
            grip: w.grip,
            x: w.hand[0] + dx,
            y: w.hand[1] + dy,
            rot,
            ...(w.dropRows !== undefined ? { dropRows: w.dropRows } : {}),
          },
        ];
  const lunge = e.attackDx ?? 3;
  const back = Math.sign(lunge);
  const hit = h.noHit === true ? f('idle', 0) : f('hit', 0);
  return [
    { ...f('idle', 0), over: weapon(0, 0, 0) },
    { ...f('idle', 1), over: weapon(0, 0, 0) },
    { ...f('idle', 2), over: weapon(0, 0, 0) },
    { ...f('idle', 3), over: weapon(0, 0, 0) },
    { ...f('run', 1), over: weapon(-2, -3, 0), dx: -back },
    {
      ...f('run', 2),
      over: weapon(w?.strike?.[0] ?? 2, w?.strike?.[1] ?? 0, w?.strikeRot ?? 1),
      dx: lunge,
    },
    { ...hit, over: weapon(0, 0, 0), flash: e.hurtFlash ?? 0.5, dx: -back },
    { ...f('idle', 0), rot: 1, dx: 2 },
  ];
}

/** Expands the shorthands into a plain frame list. */
export function frameList(e: SpriteMapEntry): FrameSpec[] {
  if (e.frames !== undefined) return [...e.frames];
  if (e.grid !== undefined) {
    const g = e.grid;
    const at = (r: number): FrameSpec => ({
      src: g.src,
      rect: [g.col * g.fw, r * g.fh, g.fw, g.fh] as const,
    });
    const [r0 = 0, r1 = r0, r2 = r1, r3 = r2] = g.rows;
    if (g.rows.length !== 4) return g.rows.map(at);
    return [
      at(r0),
      at(r1),
      at(r2),
      at(r3),
      { ...at(r1), dx: 1 },
      { ...at(r2), dx: e.attackDx ?? -2 },
      { ...at(r3), flash: e.hurtFlash ?? 0.55, dx: 1 },
    ];
  }
  if (e.hero !== undefined) return heroFrames(e, e.hero);
  if (e.char !== undefined) {
    const { dir, col } = e.char;
    const x = col * 16;
    return [
      { src: `${dir}/SeparateAnim/Idle.png`, rect: [x, 0, 16, 16] },
      { src: `${dir}/SeparateAnim/Walk.png`, rect: [x, 16, 16, 16] },
      { src: `${dir}/SeparateAnim/Attack.png`, rect: [x, 0, 16, 16] },
      { src: `${dir}/SeparateAnim/Dead.png`, rect: [0, 0, 16, 16] },
    ];
  }
  return [];
}

/** Every source file an entry reads (for the credits / existence checks). */
export function sourcesOf(e: SpriteMapEntry): string[] {
  const s = new Set(frameList(e).flatMap((f) => [f.src, ...(f.over ?? []).map((o) => o.src)]));
  for (const p of e.layout?.parts ?? []) s.add(p.src);
  return [...s];
}

const key = (c: Rgba): string =>
  `#${[c[0], c[1], c[2]].map((v) => v.toString(16).padStart(2, '0')).join('')}`;

function cut(src: DecodedPng, rect: readonly number[], name: string): Img {
  const [x0 = 0, y0 = 0, w = 0, h = 0] = rect;
  if (x0 < 0 || y0 < 0 || x0 + w > src.w || y0 + h > src.h) {
    throw new Error(`${name}: rect ${rect.join(',')} outside ${src.w}x${src.h}`);
  }
  const out = new Img(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = ((y0 + y) * src.w + x0 + x) * 4;
      const a = src.px[i + 3] ?? 0;
      if (a === 0) continue;
      out.set(x, y, [src.px[i] ?? 0, src.px[i + 1] ?? 0, src.px[i + 2] ?? 0, a]);
    }
  }
  return out;
}

function bbox(img: Img): { x0: number; y0: number; x1: number; y1: number } | null {
  let x0 = img.w;
  let y0 = img.h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      if (img.alpha(x, y) === 0) continue;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}

function get(img: Img, x: number, y: number): Rgba {
  const i = (y * img.w + x) * 4;
  return [img.px[i] ?? 0, img.px[i + 1] ?? 0, img.px[i + 2] ?? 0, img.px[i + 3] ?? 0];
}

export function applyOp(img: Img, op: Op): void {
  if (op.op === 'recolor') {
    const m = new Map(Object.entries(op.map).map(([a, b]) => [a.toLowerCase(), hex(b)]));
    for (let y = 0; y < img.h; y++) {
      for (let x = 0; x < img.w; x++) {
        const c = get(img, x, y);
        if (c[3] === 0) continue;
        const to = m.get(key(c));
        if (to !== undefined) img.set(x, y, [to[0], to[1], to[2], c[3]]);
      }
    }
  } else if (op.op === 'stamp') {
    const b = bbox(img);
    if (b === null) return;
    const cx = Math.floor((b.x0 + b.x1) / 2);
    let top = b.y0;
    while (top < img.h && img.alpha(cx, top) === 0) top++;
    for (const [dx, dy, c] of op.pixels) img.set(cx + dx, top + dy, hex(c));
  } else {
    const on = new Set(op.on.map((s) => s.toLowerCase()));
    const b = bbox(img);
    if (b === null) return;
    const col = hex(op.color);
    for (let y = 0; y < img.h; y++) {
      for (let x = 0; x < img.w; x++) {
        const c = get(img, x, y);
        if (c[3] === 0 || !on.has(key(c))) continue;
        const lx = x - b.x0;
        const ly = y - b.y1; // anchored at the bottom so a bobbing body keeps its pattern
        // cheap integer hash: irregular, but identical on every build
        const h = Math.imul((lx * 73856093) ^ ((ly + 64) * 19349663), 0x27d4eb2d) >>> 0;
        if ((h >>> 7) % op.every === 0) img.set(x, y, col);
      }
    }
  }
}

function flipped(img: Img): Img {
  const out = new Img(img.w, img.h);
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++) {
      const c = get(img, img.w - 1 - x, y);
      if (c[3] > 0) out.set(x, y, c);
    }
  return out;
}

function scaled(img: Img, s: number): Img {
  if (s === 1) return img;
  const out = new Img(img.w * s, img.h * s);
  for (let y = 0; y < out.h; y++)
    for (let x = 0; x < out.w; x++) {
      const c = get(img, Math.floor(x / s), Math.floor(y / s));
      if (c[3] > 0) out.set(x, y, c);
    }
  return out;
}

function composeLayout(l: TileLayout, load: Loader): Img {
  const out = new Img(l.w, l.h);
  for (const p of l.parts) {
    const size = p.size ?? 16;
    const cols = p.cols ?? 12;
    let t = cut(
      load(p.src),
      [(p.tile % cols) * size, Math.floor(p.tile / cols) * size, size, size],
      p.src,
    );
    if (p.flipX === true) t = flipped(t);
    out.blit(t, p.x, p.y);
  }
  return out;
}

/** Quarter turns clockwise. */
function rotated(img: Img, q: number): Img {
  let cur = img;
  for (let k = 0; k < ((q % 4) + 4) % 4; k++) {
    const out = new Img(cur.h, cur.w);
    for (let y = 0; y < cur.h; y++)
      for (let x = 0; x < cur.w; x++) {
        const c = get(cur, x, y);
        if (c[3] > 0) out.set(cur.h - 1 - y, x, c);
      }
    cur = out;
  }
  return cur;
}

function withoutRows(img: Img, from: number, to: number): Img {
  const out = new Img(img.w, img.h - (to - from));
  for (let y = 0, oy = 0; y < img.h; y++) {
    if (y >= from && y < to) continue;
    for (let x = 0; x < img.w; x++) {
      const c = get(img, x, y);
      if (c[3] > 0) out.set(x, oy, c);
    }
    oy++;
  }
  return out;
}

/** A frame with its overlays on a canvas large enough for both; `ax` is the frame's centre. */
function withOverlays(
  base: Img,
  over: readonly Overlay[],
  load: Loader,
  name: string,
): { img: Img; ax: number } {
  if (over.length === 0) return { img: base, ax: base.w / 2 };
  const parts = over.map((o) => {
    const src = load(o.src);
    let flat = cut(src, o.rect ?? [0, 0, src.w, src.h], `${name} (${o.src})`);
    if (o.dropRows !== undefined) flat = withoutRows(flat, o.dropRows[0], o.dropRows[1]);
    const pic = rotated(flat, o.rot ?? 0);
    const [gx, gy] = o.grip ?? [0, 0];
    const [rx, ry] = rotPoint(gx, gy, flat.w, flat.h, o.rot ?? 0);
    return { pic, x: o.x - rx, y: o.y - ry, under: o.under === true };
  });
  const x0 = Math.min(0, ...parts.map((p) => p.x));
  const y0 = Math.min(0, ...parts.map((p) => p.y));
  const x1 = Math.max(base.w, ...parts.map((p) => p.x + p.pic.w));
  const y1 = Math.max(base.h, ...parts.map((p) => p.y + p.pic.h));
  const out = new Img(x1 - x0, y1 - y0);
  for (const p of parts) if (p.under) out.blit(p.pic, p.x - x0, p.y - y0);
  out.blit(base, -x0, -y0);
  for (const p of parts) if (!p.under) out.blit(p.pic, p.x - x0, p.y - y0);
  return { img: out, ax: base.w / 2 - x0 };
}

/** Drops fully transparent rows below the feet so every frame stands on the ground line. */
function trimBottom(img: Img): Img {
  let h = img.h;
  const empty = (y: number): boolean => {
    for (let x = 0; x < img.w; x++) if (img.alpha(x, y) > 0) return false;
    return true;
  };
  while (h > 1 && empty(h - 1)) h--;
  if (h === img.h) return img;
  const out = new Img(img.w, h);
  out.blit(img, 0, 0);
  return out;
}

const lum = (c: Rgba): number => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
const mix = (c: Rgba, to: Rgba, t: number): Rgba => [
  Math.round(c[0] + (to[0] - c[0]) * t),
  Math.round(c[1] + (to[1] - c[1]) * t),
  Math.round(c[2] + (to[2] - c[2]) * t),
  c[3],
];
const WARM: Rgba = [255, 241, 200, 255];
const COOL: Rgba = [46, 34, 92, 255];

/**
 * Hue-shifted volume: the inner pixel under the top edge catches a warm rim light, the one
 * above the bottom edge a cool purple shade (light from above). "Edge" is transparency or
 * the source's own dark contour, so eyes and inner lines are left alone.
 */
export function shade(img: Img): Img {
  const out = new Img(img.w, img.h);
  out.blit(img, 0, 0);
  const contour = (x: number, y: number): boolean => {
    if (img.alpha(x, y) === 0) return true;
    if (lum(get(img, x, y)) >= 60) return false;
    return (
      img.alpha(x - 1, y) === 0 ||
      img.alpha(x + 1, y) === 0 ||
      img.alpha(x, y - 1) === 0 ||
      img.alpha(x, y + 1) === 0
    );
  };
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++) {
      if (contour(x, y)) continue;
      const c = get(img, x, y);
      if (lum(c) < 40) continue;
      if (contour(x, y - 1)) out.set(x, y, mix(c, WARM, 0.28));
      else if (contour(x, y + 1)) out.set(x, y, mix(c, COOL, 0.24));
    }
  return out;
}

/** A 1 px ring of `c` around the silhouette (the cell must leave room for it). */
function ring(img: Img, c: Rgba): void {
  const solid = Uint8Array.from({ length: img.w * img.h }, (_, i) =>
    (img.px[i * 4 + 3] ?? 0) > 0 ? 1 : 0,
  );
  const on = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < img.w && y < img.h && solid[y * img.w + x] === 1;
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++) {
      if (on(x, y)) continue;
      if (on(x - 1, y) || on(x + 1, y) || on(x, y - 1) || on(x, y + 1)) img.set(x, y, c);
    }
}

/** Builds one sprite sheet (frames left to right, each bottom-centred in its cell). */
export function compose(id: string, e: SpriteMapEntry, load: Loader): Composed {
  if (e.layout !== undefined) {
    const img = composeLayout(e.layout, load);
    return { img, frameW: img.w, frameH: img.h, frames: 1 };
  }
  const specs = frameList(e);
  if (specs.length === 0) throw new Error(`${id}: no frames`);
  const s = e.scale ?? 1;
  if (!Number.isInteger(s) || s < 1) throw new Error(`${id}: scale must be a positive integer`);
  const actor = id.startsWith('monster/') || id.startsWith('class/');
  const doShade = actor && e.shade !== false;
  const ringColor = e.outline !== undefined ? hex(e.outline) : undefined;
  const pad = ringColor !== undefined ? 1 : 0;
  const legacy = specs.length === 4 && e.grid === undefined && e.hero === undefined;
  const frames = specs.map((f, i) => {
    let img = cut(load(f.src), f.rect, `${id} (${f.src})`);
    for (const op of e.ops ?? []) applyOp(img, op);
    if (doShade) img = shade(img);
    let { img: full, ax } = withOverlays(img, f.over ?? [], load, id);
    if ((f.rot ?? 0) !== 0) {
      full = rotated(full, f.rot ?? 0);
      ax = full.w / 2;
    }
    full = trimBottom(full);
    if ((f.flipX ?? e.flipX) === true) {
      full = flipped(full);
      ax = full.w - ax;
    }
    const flash = f.flash ?? (legacy && i === 3 ? e.hurtFlash : undefined);
    if (flash !== undefined && flash > 0) full = full.tinted([255, 255, 255, 255], flash);
    const dx = f.dx ?? (legacy && i === 2 ? e.attackDx : undefined) ?? 0;
    return { img: scaled(full, s), ax: ax * s, dx, bodyW: img.w * s };
  });
  // the cell is centred on each frame's anchor (the figure, not its weapon)
  const half = Math.max(...frames.map((f) => Math.max(f.ax, f.img.w - f.ax)));
  const fw = e.cell?.[0] ?? Math.ceil(half * 2) + pad * 2;
  const fh = e.cell?.[1] ?? Math.max(...frames.map((f) => f.img.h)) + pad * 2;
  const sheet = new Img(fw * frames.length, fh);
  frames.forEach((f, i) => {
    const x = Math.floor(fw / 2 - f.ax) + f.dx;
    const y = e.align === 'center' ? Math.floor((fh - f.img.h) / 2) : fh - pad - f.img.h;
    // clip to the cell so a lunge never bleeds into the next frame
    const clip = new Img(fw, fh);
    clip.blit(f.img, x, y);
    if (ringColor !== undefined) ring(clip, ringColor);
    sheet.blit(clip, i * fw, 0);
  });
  const anims =
    e.hero !== undefined ? HERO_ANIMS : e.grid?.rows.length === 4 ? GRID_ANIMS : undefined;
  const bodyW = Math.max(...frames.map((f) => f.bodyW)) + pad * 2;
  const out: Composed = { img: sheet, frameW: fw, frameH: fh, frames: frames.length, bodyW };
  if (anims !== undefined) out.anims = anims;
  return out;
}
