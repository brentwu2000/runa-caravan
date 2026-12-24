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
}

/** Expands the shorthands into a plain frame list. */
export function frameList(e: SpriteMapEntry): FrameSpec[] {
  if (e.frames !== undefined) return [...e.frames];
  if (e.grid !== undefined) {
    const g = e.grid;
    return g.rows.map((r) => ({ src: g.src, rect: [g.col * g.fw, r * g.fh, g.fw, g.fh] as const }));
  }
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
  const s = new Set(frameList(e).map((f) => f.src));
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
  const frames = specs.map((f, i) => {
    let img = cut(load(f.src), f.rect, `${id} (${f.src})`);
    for (const op of e.ops ?? []) applyOp(img, op);
    if ((f.flipX ?? e.flipX) === true) img = flipped(img);
    const flash = f.flash ?? (i === 3 ? e.hurtFlash : undefined);
    if (flash !== undefined && flash > 0) img = img.tinted([255, 255, 255, 255], flash);
    const dx = f.dx ?? (i === 2 ? e.attackDx : undefined) ?? 0;
    return { img: scaled(img, s), dx };
  });
  const fw = e.cell?.[0] ?? Math.max(...frames.map((f) => f.img.w));
  const fh = e.cell?.[1] ?? Math.max(...frames.map((f) => f.img.h));
  const sheet = new Img(fw * frames.length, fh);
  frames.forEach((f, i) => {
    const x = i * fw + Math.floor((fw - f.img.w) / 2) + f.dx;
    const y = e.align === 'center' ? Math.floor((fh - f.img.h) / 2) : fh - f.img.h;
    // clip to the cell so a lunge never bleeds into the next frame
    const clip = new Img(fw, fh);
    clip.blit(f.img, x - i * fw, y);
    sheet.blit(clip, i * fw, 0);
  });
  return { img: sheet, frameW: fw, frameH: fh, frames: frames.length };
}
