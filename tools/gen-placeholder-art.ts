// pnpm gen-art: builds the Godot client's sprites. Writes client/art/generated/**/*.png
// (gitignored) and client/art/manifest.json (committed; the client looks sprites up by id).
// Keys listed in tools/art-map.json are composed from the checked-in CC0 source sheets in
// client/assets/art/ (tools/art-compose.ts; credits in client/assets/art/CREDITS.md); every
// other key keeps a procedural placeholder. Deterministic: placeholder variation comes from
// core's Rng seeded with a hash of the id, so the same inputs give byte-identical files.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { Rng, fnv1a32 } from '../packages/core/src/index.js';
import { compose, type ArtMap, type Loader } from './art-compose.js';
import { decodePng, type DecodedPng } from './png-decode.js';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const CORE_DATA = join(ROOT, 'packages', 'core', 'data');
const CLIENT = join(ROOT, 'client');
const OUT_DIR = join(CLIENT, 'art', 'generated');
const MANIFEST = join(CLIENT, 'art', 'manifest.json');
const SOURCES = join(CLIENT, 'assets', 'art');
const ART_MAP = join(ROOT, 'tools', 'art-map.json');

// ---------------------------------------------------------------- image + PNG

export type Rgba = readonly [number, number, number, number];
export const CLEAR: Rgba = [0, 0, 0, 0];

export class Img {
  readonly px: Uint8Array;
  constructor(
    readonly w: number,
    readonly h: number,
  ) {
    this.px = new Uint8Array(w * h * 4);
  }
  set(x: number, y: number, c: Rgba): void {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 4;
    this.px[i] = c[0];
    this.px[i + 1] = c[1];
    this.px[i + 2] = c[2];
    this.px[i + 3] = c[3];
  }
  alpha(x: number, y: number): number {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return 0;
    return this.px[(y * this.w + x) * 4 + 3] ?? 0;
  }
  rect(x: number, y: number, w: number, h: number, c: Rgba): void {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.set(i, j, c);
  }
  ellipse(cx: number, cy: number, rx: number, ry: number, c: Rgba): void {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const dx = (x + 0.5 - cx) / rx;
        const dy = (y + 0.5 - cy) / ry;
        if (dx * dx + dy * dy <= 1) this.set(x, y, c);
      }
    }
  }
  line(x0: number, y0: number, x1: number, y1: number, c: Rgba): void {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    for (let i = 0; i <= n; i++) {
      this.set(Math.round(x0 + ((x1 - x0) * i) / n), Math.round(y0 + ((y1 - y0) * i) / n), c);
    }
  }
  /** Draws a 1 px outline around every opaque pixel. */
  outline(c: Rgba): void {
    const mask = Uint8Array.from({ length: this.w * this.h }, (_, i) =>
      (this.px[i * 4 + 3] ?? 0) > 0 ? 1 : 0,
    );
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        if (mask[y * this.w + x] === 1) continue;
        const near = [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ].some(([dx = 0, dy = 0]) => {
          const nx = x + dx;
          const ny = y + dy;
          return nx >= 0 && ny >= 0 && nx < this.w && ny < this.h && mask[ny * this.w + nx] === 1;
        });
        if (near) this.set(x, y, c);
      }
    }
  }
  /** Copies `src` into this image at (ox, oy), skipping transparent pixels. */
  blit(src: Img, ox: number, oy: number): void {
    for (let y = 0; y < src.h; y++) {
      for (let x = 0; x < src.w; x++) {
        const i = (y * src.w + x) * 4;
        const a = src.px[i + 3] ?? 0;
        if (a === 0) continue;
        this.set(ox + x, oy + y, [src.px[i] ?? 0, src.px[i + 1] ?? 0, src.px[i + 2] ?? 0, a]);
      }
    }
  }
  /** Returns a copy with every opaque pixel mixed toward `c` by `t`. */
  tinted(c: Rgba, t: number): Img {
    const out = new Img(this.w, this.h);
    for (let i = 0; i < this.px.length; i += 4) {
      const a = this.px[i + 3] ?? 0;
      if (a === 0) continue;
      for (let k = 0; k < 3; k++) {
        out.px[i + k] = Math.round((this.px[i + k] ?? 0) * (1 - t) + (c[k] ?? 0) * t);
      }
      out.px[i + 3] = a;
    }
    return out;
  }
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of buf) c = (CRC_TABLE[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), Buffer.from(data)]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** Encodes an RGBA8 PNG (no filters; zlib level 9 is deterministic). */
export function encodePng(img: Img): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.w, 0);
  ihdr.writeUInt32BE(img.h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((img.w * 4 + 1) * img.h);
  for (let y = 0; y < img.h; y++) {
    raw[y * (img.w * 4 + 1)] = 0;
    Buffer.from(img.px.buffer, y * img.w * 4, img.w * 4).copy(raw, y * (img.w * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', new Uint8Array(0)),
  ]);
}

export function hex(s: string, a = 255): Rgba {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(s);
  if (m === null || m[1] === undefined) throw new Error(`bad color ${s}`);
  const v = parseInt(m[1], 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255, a];
}

export function shade(c: Rgba, f: number): Rgba {
  const k = (v: number): number => Math.max(0, Math.min(255, Math.round(v * f)));
  return [k(c[0]), k(c[1]), k(c[2]), c[3]];
}

// ---------------------------------------------------------------- monsters

export type Shape = 'blob' | 'quad' | 'biped' | 'flyer' | 'plant' | 'object';
export type Size = 'small' | 'medium' | 'large';

export interface MonsterArtInput {
  id: string;
  shape: Shape;
  size: Size;
  palette: readonly string[];
  tier?: string;
}

/** Frame edge in px by size; boss and mvp tiers get one step larger (capped at large). */
export function monsterCell(size: Size, tier = 'normal'): number {
  const base: Record<Size, number> = { small: 16, medium: 24, large: 32 };
  const big = tier === 'boss' || tier === 'mvp';
  if (!big) return base[size];
  return size === 'small' ? 24 : 32;
}

/** Monster sheet frames (facing left, toward the party). */
export const MONSTER_ANIMS = { idle: [0, 1], attack: [2], hurt: [3] } as const;

interface Pal {
  body: Rgba;
  dark: Rgba;
  accent: Rgba;
  line: Rgba;
  eye: Rgba;
}

function pal(p: readonly string[]): Pal {
  const body = hex(p[0] ?? '#cccccc');
  const dark = hex(p[1] ?? '#666666');
  return {
    body,
    dark,
    accent: hex(p[2] ?? '#ffffff'),
    line: shade(dark, 0.45),
    eye: [24, 20, 28, 255],
  };
}

/**
 * Draws one monster pose. `phase` 0/1 = idle bob, 2 = attack lunge (shifted left).
 * Every proportion is a fraction of the cell so the three sizes share code.
 */
function drawMonster(m: MonsterArtInput, s: number, phase: number, seed: number): Img {
  const img = new Img(s, s);
  const c = pal(m.palette);
  const rng = new Rng(seed);
  const bob = phase === 1 ? 1 : 0;
  const lunge = phase === 2 ? -Math.max(1, Math.round(s / 10)) : 0;
  const g = s - 2; // ground line
  const u = s / 16; // unit
  const eye = (x: number, y: number): void => {
    img.set(Math.round(x), Math.round(y), c.eye);
    if (s >= 24) img.set(Math.round(x), Math.round(y) + 1, c.eye);
  };
  switch (m.shape) {
    case 'blob': {
      const cx = s / 2 + lunge;
      const ry = s * 0.34 - bob * 0.5;
      const cy = g - ry;
      img.ellipse(cx, cy, s * 0.42 + bob * 0.5, ry, c.body);
      img.ellipse(cx, g - ry * 0.35, s * 0.38, ry * 0.4, c.dark);
      img.ellipse(cx - s * 0.16, cy - ry * 0.45, s * 0.08, s * 0.06, c.accent);
      const spots = rng.int(0, 3);
      for (let i = 0; i < spots; i++) {
        img.set(
          Math.round(cx + rng.floatRange(-s * 0.25, s * 0.25)),
          Math.round(cy + rng.floatRange(0, ry * 0.4)),
          c.accent,
        );
      }
      eye(cx - s * 0.12, cy);
      eye(cx + s * 0.06, cy);
      break;
    }
    case 'quad': {
      const by = g - 3 * u - bob;
      img.rect(
        Math.round(3 * u + lunge),
        Math.round(by),
        Math.max(1, Math.round(u)),
        Math.round(3 * u) + bob,
        c.dark,
      );
      img.rect(
        Math.round(5 * u + lunge),
        Math.round(by),
        Math.max(1, Math.round(u)),
        Math.round(3 * u) + bob,
        c.dark,
      );
      img.rect(
        Math.round(10 * u + lunge),
        Math.round(by),
        Math.max(1, Math.round(u)),
        Math.round(3 * u) + bob,
        c.dark,
      );
      img.rect(
        Math.round(12 * u + lunge),
        Math.round(by),
        Math.max(1, Math.round(u)),
        Math.round(3 * u) + bob,
        c.dark,
      );
      img.ellipse(8.5 * u + lunge, by - 2 * u, 5.5 * u, 3 * u, c.body);
      img.ellipse(3.5 * u + lunge, by - 5 * u, 3 * u, 2.6 * u, c.body);
      img.rect(
        Math.round(2 * u + lunge),
        Math.round(by - 8.5 * u),
        Math.max(1, Math.round(u)),
        Math.round(2 * u),
        c.dark,
      );
      img.rect(
        Math.round(4.5 * u + lunge),
        Math.round(by - 8.5 * u),
        Math.max(1, Math.round(u)),
        Math.round(2 * u),
        c.dark,
      );
      img.line(
        Math.round(14 * u + lunge),
        Math.round(by - 3 * u),
        Math.round(15 * u + lunge),
        Math.round(by - 5 * u - bob),
        c.accent,
      );
      img.ellipse(9 * u + lunge, by - 1 * u, 3 * u, 1.2 * u, c.accent);
      eye(2.6 * u + lunge, by - 5.4 * u);
      break;
    }
    case 'biped': {
      const top = 2 * u + bob;
      img.rect(
        Math.round(6 * u + lunge),
        Math.round(g - 4 * u),
        Math.round(1.5 * u),
        Math.round(4 * u),
        c.dark,
      );
      img.rect(
        Math.round(9 * u + lunge),
        Math.round(g - 4 * u),
        Math.round(1.5 * u),
        Math.round(4 * u),
        c.dark,
      );
      img.rect(
        Math.round(5 * u + lunge),
        Math.round(top + 5 * u),
        Math.round(6.5 * u),
        Math.round(g - 4 * u - (top + 5 * u)) + 1,
        c.body,
      );
      img.rect(
        Math.round(5 * u + lunge),
        Math.round(top + 8 * u),
        Math.round(6.5 * u),
        Math.max(1, Math.round(u)),
        c.accent,
      );
      img.ellipse(8 * u + lunge, top + 3 * u, 3 * u, 3 * u, c.body);
      const armX = phase === 2 ? 2 * u : 3.5 * u;
      img.rect(
        Math.round(armX + lunge),
        Math.round(top + 6 * u),
        Math.round(1.5 * u),
        Math.round(4 * u),
        c.dark,
      );
      img.rect(
        Math.round(11.5 * u + lunge),
        Math.round(top + 6 * u),
        Math.round(1.5 * u),
        Math.round(4 * u),
        c.dark,
      );
      if (rng.chance(0.5))
        img.rect(
          Math.round(6 * u + lunge),
          Math.round(top),
          Math.round(4 * u),
          Math.max(1, Math.round(u)),
          c.accent,
        );
      eye(6.8 * u + lunge, top + 3 * u);
      eye(9 * u + lunge, top + 3 * u);
      break;
    }
    case 'flyer': {
      const cy = s * 0.42 + (phase === 1 ? u : 0);
      const cx = s / 2 + lunge;
      const wy = phase === 1 ? cy + 2 * u : cy - 3 * u;
      for (const side of [-1, 1]) {
        for (let t = 0; t <= 6 * u; t++) {
          img.line(
            Math.round(cx),
            Math.round(cy),
            Math.round(cx + side * t),
            Math.round(wy + t * 0.3),
            c.dark,
          );
        }
      }
      img.ellipse(cx, cy, 3 * u, 2.6 * u, c.body);
      img.ellipse(cx, cy + u, 1.6 * u, u, c.accent);
      eye(cx - 1.4 * u, cy - 0.6 * u);
      eye(cx + 0.6 * u, cy - 0.6 * u);
      // shadow on the ground
      img.rect(Math.round(cx - 2 * u), g, Math.round(4 * u), 1, [0, 0, 0, 70]);
      break;
    }
    case 'plant': {
      const sway = phase === 1 ? u : phase === 2 ? -u : 0;
      img.rect(
        Math.round(5 * u),
        Math.round(g - 2 * u),
        Math.round(6 * u),
        Math.round(2 * u) + 1,
        c.dark,
      );
      img.line(
        Math.round(8 * u),
        Math.round(g - 2 * u),
        Math.round(8 * u + sway),
        Math.round(6 * u),
        c.dark,
      );
      img.ellipse(5.5 * u + sway / 2, g - 5 * u, 2.5 * u, 1.2 * u, c.dark);
      img.ellipse(10.5 * u + sway / 2, g - 6 * u, 2.5 * u, 1.2 * u, c.dark);
      img.ellipse(8 * u + sway, 4.5 * u, 3.5 * u, 3 * u, c.body);
      img.ellipse(8 * u + sway, 4.5 * u, 1.5 * u, 1.3 * u, c.accent);
      eye(7 * u + sway, 4 * u);
      eye(9 * u + sway, 4 * u);
      break;
    }
    case 'object': {
      const top = 4 * u - bob;
      img.rect(
        Math.round(3 * u + lunge),
        Math.round(top),
        Math.round(10 * u),
        Math.round(g - top) + 1,
        c.body,
      );
      img.rect(
        Math.round(3 * u + lunge),
        Math.round(top),
        Math.round(10 * u),
        Math.round(2 * u),
        c.dark,
      );
      img.rect(
        Math.round(3 * u + lunge),
        Math.round(top + 5 * u),
        Math.round(10 * u),
        Math.max(1, Math.round(u)),
        c.accent,
      );
      img.rect(
        Math.round(7.5 * u + lunge),
        Math.round(top + 4 * u),
        Math.round(1.5 * u),
        Math.round(2.5 * u),
        c.accent,
      );
      eye(5.5 * u + lunge, top + 3 * u);
      eye(10 * u + lunge, top + 3 * u);
      break;
    }
  }
  img.outline(c.line);
  return img;
}

export function monsterSheet(m: MonsterArtInput): { img: Img; cell: number } {
  const cell = monsterCell(m.size, m.tier);
  const seed = fnv1a32(`monster:${m.id}`);
  const sheet = new Img(cell * 4, cell);
  for (let f = 0; f < 3; f++) sheet.blit(drawMonster(m, cell, f, seed), f * cell, 0);
  sheet.blit(drawMonster(m, cell, 0, seed).tinted([255, 255, 255, 255], 0.65), 3 * cell, 0);
  return { img: sheet, cell };
}

// ---------------------------------------------------------------- party classes

const CLASS_COLORS: Record<string, readonly [string, string, string]> = {
  recruit: ['#c9b38a', '#7a6a4f', '#e8e0cf'],
  blade_guard: ['#5c7fa8', '#2f4566', '#d9dde3'],
  arcanist: ['#7d4fb0', '#3f2766', '#7fe0ff'],
  ranger: ['#4f8a4a', '#2c4d29', '#d9b26a'],
};
export const CLASS_W = 16;
export const CLASS_H = 24;
/** Party sheet frames (facing right). */
export const CLASS_ANIMS = { idle: [0, 1], attack: [2], down: [3] } as const;

function classColors(id: string): Pal {
  const fixed = CLASS_COLORS[id];
  if (fixed !== undefined) return pal(fixed);
  const r = new Rng(fnv1a32(`class:${id}`));
  const ch = (): string => r.int(60, 200).toString(16).padStart(2, '0');
  return pal([`#${ch()}${ch()}${ch()}`, '#3a3440', `#${ch()}${ch()}${ch()}`]);
}

function drawMember(id: string, weapon: string, phase: number): Img {
  const img = new Img(CLASS_W, CLASS_H);
  const c = classColors(id);
  const skin: Rgba = hex('#f1c9a5');
  const bob = phase === 1 ? 1 : 0;
  const lunge = phase === 2 ? 2 : 0;
  if (phase === 3) {
    // knocked down: lying body
    img.rect(2, 19, 11, 3, c.body);
    img.ellipse(13, 20, 2.5, 2.5, skin);
    img.outline(c.line);
    return img;
  }
  const top = 3 + bob;
  img.rect(5 + lunge, 18, 2, 5, c.dark);
  img.rect(9 + lunge, 18, 2, 5, c.dark);
  img.rect(4 + lunge, top + 7, 8, 9 - bob, c.body);
  img.rect(4 + lunge, top + 11, 8, 1, c.accent);
  img.ellipse(8 + lunge, top + 3.5, 3.5, 3.5, skin);
  img.rect(4 + lunge, top, 8, 2, c.dark); // hair / hood
  img.set(9 + lunge, top + 4, c.eye);
  const hx = 12 + lunge;
  const hy = top + 9;
  if (weapon === 'staff') {
    img.line(hx, hy + 6, hx, hy - 7, hex('#8a5a2b'));
    img.ellipse(hx + 0.5, hy - 8, 1.6, 1.6, c.accent);
  } else if (weapon === 'bow') {
    for (let t = -5; t <= 5; t++)
      img.set(hx + 2 - Math.round((t * t) / 10), hy + t, hex('#8a5a2b'));
    img.line(hx, hy - 5, hx, hy + 5, [230, 230, 230, 255]);
  } else {
    const tip = phase === 2 ? [hx + 6, hy - 2] : [hx + 1, hy - 7];
    img.line(hx, hy, tip[0] ?? hx, tip[1] ?? hy, hex('#dfe6ee'));
    img.set(hx, hy + 1, hex('#8a5a2b'));
  }
  img.outline(c.line);
  return img;
}

export function classSheet(id: string, weapon: string): Img {
  const sheet = new Img(CLASS_W * 4, CLASS_H);
  for (let f = 0; f < 4; f++) sheet.blit(drawMember(id, weapon, f), f * CLASS_W, 0);
  return sheet;
}

// ---------------------------------------------------------------- fx and icons

/** Display colors per rarity (beams, item frames). Shared with the client via the manifest. */
export const RARITY_COLORS: Record<string, string> = {
  common: '#c8c8c8',
  magic: '#5b8cff',
  rare: '#ffd23f',
  epic: '#b05cff',
  legendary: '#ff8c1a',
  mythic: '#ff3b5c',
  ancient: '#3fffd0',
};

const WHITE: Rgba = [255, 255, 255, 255];
const mixRgb = (a: Rgba, b: Rgba, t: number, alpha = a[3]): Rgba => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
  alpha,
];

/**
 * A rarity light pillar (stage.gd stretches it vertically, so every row band stays a band):
 * a white core, a light and a full ring of the rarity colour, a dim fringe; opacity rises in
 * four steps toward the ground, with a brighter ground splash and a few sparkles in the fade.
 */
export function beam(color: string): Img {
  const w = 7;
  const h = 48;
  const img = new Img(w, h);
  const c = hex(color);
  const cols: Rgba[] = [
    shade(c, 0.7),
    c,
    mixRgb(c, WHITE, 0.5),
    WHITE,
    mixRgb(c, WHITE, 0.5),
    c,
    shade(c, 0.7),
  ];
  const colAlpha = [0.35, 0.75, 1, 1, 1, 0.75, 0.35];
  for (let y = 0; y < h; y++) {
    const step = Math.min(4, Math.floor((y / h) * 5)); // 0..4, top to bottom
    const a = [0, 0.25, 0.5, 0.75, 1][step] ?? 1;
    for (let x = 0; x < w; x++) {
      const base = cols[x] ?? c;
      const ground = y >= h - 3;
      const col = ground && x > 0 && x < w - 1 ? mixRgb(base, WHITE, 0.35) : base;
      const alpha = Math.round(255 * a * (colAlpha[x] ?? 1) * (ground ? 1 : 0.9));
      if (alpha > 0) img.set(x, y, [col[0], col[1], col[2], alpha]);
    }
  }
  // sparkles rising out of the faded top
  for (const [x, y] of [
    [1, 3],
    [5, 7],
    [3, 1],
    [0, 12],
    [6, 16],
    [2, 20],
  ] as const)
    img.set(x, y, [255, 255, 255, 230]);
  return img;
}

/** The light behind a dropped soul card: a ring with four long and four short rays. */
function cardGlow(color: string): Img {
  const size = 24;
  const img = new Img(size, size);
  const c = hex(color);
  const light = mixRgb(c, WHITE, 0.55);
  const r = size / 2;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const dx = x + 0.5 - r;
      const dy = y + 0.5 - r;
      const d = Math.hypot(dx, dy) / r;
      if (d >= 1) continue;
      const axis = Math.min(Math.abs(dx), Math.abs(dy)) < 1 ? 1 : 0;
      const diag = Math.abs(Math.abs(dx) - Math.abs(dy)) < 1 && d < 0.7 ? 1 : 0;
      const ring = Math.abs(d - 0.55) < 0.08 ? 1 : 0;
      const core = d < 0.3 ? 1 : 0;
      let a = 0;
      let col = c;
      if (core) {
        a = 0.9;
        col = d < 0.15 ? WHITE : light;
      } else if (axis) {
        a = d < 0.6 ? 0.85 : 0.5;
        col = d < 0.6 ? light : c;
      } else if (diag) {
        a = 0.6;
      } else if (ring) {
        a = 0.45;
      } else if (d < 0.5) {
        a = 0.2;
      }
      if (a > 0) img.set(x, y, [col[0], col[1], col[2], Math.round(255 * a)]);
    }
  return img;
}

/** Card palettes: back (unknown card), face (a soul card), MVP face. */
const CARD = {
  outline: hex('#1d1424'),
  back: [hex('#2b2140'), hex('#3d2f5c'), hex('#574384')],
  gold: [hex('#8a5a14'), hex('#d49a2a'), hex('#f5c542'), hex('#fff1b0')],
  silver: [hex('#4a5468'), hex('#8592ab'), hex('#c3cddf'), hex('#f2f6ff')],
  parchment: [hex('#b89a6a'), hex('#dcc596'), hex('#f2e4bf')],
  gem: [hex('#7a0f22'), hex('#d6283f'), hex('#ff8a9a')],
};

/** A bevelled 1 px frame: light on the top / left, dark on the bottom / right. */
function bevel(img: Img, x: number, y: number, w: number, h: number, ramp: Rgba[]): void {
  const [d = WHITE, m = WHITE, l = WHITE, hl = WHITE] = ramp;
  img.rect(x, y, w, 1, l);
  img.rect(x, y, 1, h, l);
  img.rect(x, y + h - 1, w, 1, d);
  img.rect(x + w - 1, y, 1, h, d);
  img.set(x, y, hl);
  img.set(x + w - 1, y, m);
  img.set(x, y + h - 1, m);
}

/** The card back (16 x 16 icon): violet with a gold frame and a rune diamond. */
function cardBack(img: Img): void {
  const [b0 = WHITE, b1 = WHITE, b2 = WHITE] = CARD.back;
  img.rect(3, 1, 10, 14, b1);
  for (let y = 2; y < 14; y++)
    for (let x = 4; x < 12; x++) if ((x + y) % 4 === 0) img.set(x, y, b0);
  bevel(img, 3, 1, 10, 14, CARD.gold);
  bevel(img, 4, 2, 8, 12, [b0, b1, b2, b2]);
  const g = CARD.gold;
  for (const [x, y, k] of [
    [7, 5, 2],
    [8, 5, 1],
    [6, 6, 2],
    [9, 6, 1],
    [6, 7, 3],
    [9, 7, 0],
    [6, 8, 2],
    [9, 8, 0],
    [7, 9, 1],
    [8, 9, 0],
    [7, 7, 3],
    [8, 7, 2],
    [7, 8, 2],
    [8, 8, 1],
  ] as const)
    img.set(x, y, g[k] ?? WHITE);
  img.outline(CARD.outline);
}

/** A turned-over soul card on the strip (16 x 16): parchment in a gold or silver frame. */
function cardFace(img: Img, mvp: boolean): void {
  const metal = mvp ? CARD.gold : CARD.silver;
  const [p0 = WHITE, p1 = WHITE, p2 = WHITE] = CARD.parchment;
  img.rect(3, 1, 10, 14, p1);
  img.rect(5, 3, 6, 6, p2);
  img.rect(5, 9, 6, 1, p0);
  img.rect(5, 11, 6, 1, p0);
  img.rect(5, 12, 4, 1, p0);
  bevel(img, 3, 1, 10, 14, metal);
  // a star in the picture window
  const s = mvp ? CARD.gem : [metal[0] ?? WHITE, metal[1] ?? WHITE, metal[3] ?? WHITE];
  for (const [x, y, k] of [
    [7, 3, 1],
    [8, 3, 1],
    [7, 4, 2],
    [8, 4, 1],
    [5, 5, 1],
    [6, 5, 2],
    [7, 5, 2],
    [8, 5, 1],
    [9, 5, 1],
    [10, 5, 0],
    [6, 6, 1],
    [7, 6, 2],
    [8, 6, 1],
    [9, 6, 0],
    [6, 7, 1],
    [9, 7, 0],
    [5, 8, 0],
    [10, 8, 0],
  ] as const)
    img.set(x, y, s[k] ?? WHITE);
  if (mvp) {
    const g = CARD.gold;
    for (const [x, y] of [
      [2, 0],
      [13, 0],
      [2, 15],
      [13, 15],
    ] as const)
      img.set(x, y, g[2] ?? WHITE);
  }
  img.outline(CARD.outline);
}

export const CARD_W = 28;
export const CARD_H = 36;
/** The picture window of the card frame (the client draws the monster's portrait in it). */
export const CARD_WINDOW = { x: 4, y: 4, w: 20, h: 22 } as const;

/** The cards-tab card frame: a metal border, a dark picture window and a name plate. */
function cardFrame(mvp: boolean): Img {
  const img = new Img(CARD_W, CARD_H);
  const metal = mvp ? CARD.gold : CARD.silver;
  const [m0 = WHITE, m1 = WHITE, m2 = WHITE, m3 = WHITE] = metal;
  const [p0 = WHITE, p1 = WHITE, p2 = WHITE] = CARD.parchment;
  img.rect(1, 1, CARD_W - 2, CARD_H - 2, m1);
  bevel(img, 1, 1, CARD_W - 2, CARD_H - 2, metal);
  bevel(img, 2, 2, CARD_W - 4, CARD_H - 4, [m1, m2, m3, m3]);
  const { x, y, w, h } = CARD_WINDOW;
  // the window: a dusk gradient in three bands, recessed by a dark rim
  const sky = mvp
    ? [hex('#3a1c3c'), hex('#5a2a48'), hex('#7a3a50')]
    : [hex('#1c2a3c'), hex('#26384e'), hex('#304860')];
  for (let j = 0; j < h; j++)
    img.rect(x, y + j, w, 1, sky[Math.min(2, Math.floor((j / h) * 3))] ?? WHITE);
  bevel(img, x - 1, y - 1, w + 2, h + 2, [m3, m2, m0, m0]);
  // name plate
  const py = y + h + 2;
  img.rect(4, py, CARD_W - 8, 5, p1);
  img.rect(4, py, CARD_W - 8, 1, p2);
  img.rect(4, py + 4, CARD_W - 8, 1, p0);
  img.rect(7, py + 2, CARD_W - 14, 1, p0);
  if (mvp) {
    const [g0 = WHITE, g1 = WHITE, g2 = WHITE] = CARD.gem;
    const cx = CARD_W / 2 - 1;
    img.rect(cx, py + 1, 2, 3, g1);
    img.set(cx, py + 1, g2);
    img.set(cx + 1, py + 3, g0);
    for (const [cxk, cyk] of [
      [0, 0],
      [CARD_W - 3, 0],
      [0, CARD_H - 3],
      [CARD_W - 3, CARD_H - 3],
    ] as const) {
      img.rect(cxk, cyk, 3, 3, m2);
      img.set(cxk + 1, cyk + 1, m3);
    }
  }
  // the window stays clear for the portrait; ring the card
  const out = new Img(CARD_W, CARD_H);
  out.blit(img, 0, 0);
  out.outline(CARD.outline);
  return out;
}

/** A soft ground shadow under every actor (stage.gd scales it to the sprite's width). */
function groundShadow(): Img {
  const img = new Img(16, 5);
  img.ellipse(8, 2.5, 8, 2.5, [18, 14, 30, 70]);
  img.ellipse(8, 2.5, 6, 1.8, [18, 14, 30, 110]);
  return img;
}

const ICONS: Record<string, (img: Img) => void> = {
  offline: (img) => {
    const red: Rgba = hex('#ff5a5a');
    const grey: Rgba = hex('#d0d0d0');
    img.ellipse(8, 8, 6.5, 6.5, [40, 40, 48, 230]);
    img.rect(5, 5, 2, 4, grey);
    img.rect(9, 5, 2, 4, grey);
    img.rect(4, 8, 8, 2, grey);
    img.rect(7, 10, 2, 3, grey);
    img.line(3, 3, 12, 12, red);
    img.line(4, 3, 13, 12, red);
  },
  online: (img) => {
    img.ellipse(8, 8, 4, 4, hex('#59d96b'));
    img.outline(hex('#1d4a24'));
  },
  menu: (img) => {
    const c: Rgba = hex('#f0e6d2');
    img.rect(3, 4, 10, 2, c);
    img.rect(3, 7, 10, 2, c);
    img.rect(3, 10, 10, 2, c);
  },
  handle: (img) => {
    const c: Rgba = hex('#f0e6d2');
    for (let y = 2; y < 14; y += 3) {
      img.rect(5, y, 2, 2, c);
      img.rect(9, y, 2, 2, c);
    }
  },
  gold: (img) => {
    img.ellipse(8, 8, 5, 5, hex('#ffcc33'));
    img.ellipse(8, 8, 3, 3, hex('#e0a800'));
    img.outline(hex('#6b4a00'));
  },
  // M18 skill cues on the strip (Stage `cast` / turret shots)
  fx_heal: (img) => {
    // a soft green cross with a light core
    img.rect(6, 2, 4, 12, hex('#3fae5a'));
    img.rect(2, 6, 12, 4, hex('#3fae5a'));
    img.rect(7, 3, 2, 10, hex('#8ff0a0'));
    img.rect(3, 7, 10, 2, hex('#8ff0a0'));
    img.rect(7, 7, 2, 2, hex('#f0fff2'));
    img.outline(hex('#16502a'));
  },
  fx_poison: (img) => {
    // three rising bubbles, green with a violet rim
    img.ellipse(5, 10, 3.5, 3.5, hex('#7ad04a'));
    img.ellipse(11, 7, 2.5, 2.5, hex('#9be05a'));
    img.ellipse(8, 3, 1.6, 1.6, hex('#b8ee7a'));
    img.set(4, 9, hex('#eaffd0'));
    img.set(10, 6, hex('#eaffd0'));
    img.outline(hex('#4a2a6a'));
  },
  fx_curse: (img) => {
    // a violet rune ring with a closed eye
    img.ellipse(8, 8, 6.5, 6.5, hex('#6a3a9a'));
    img.ellipse(8, 8, 4.5, 4.5, [0, 0, 0, 0]);
    img.rect(5, 8, 6, 1, hex('#d8a8ff'));
    img.set(4, 7, hex('#d8a8ff'));
    img.set(11, 7, hex('#d8a8ff'));
    for (const [x, y] of [
      [8, 1],
      [1, 8],
      [14, 8],
      [8, 14],
    ] as const)
      img.set(x, y, hex('#f0dcff'));
    img.outline(hex('#22102e'));
  },
  fx_bind: (img) => {
    // iron snare jaws closing from both sides, a spring between them
    const steel: Rgba = hex('#9aa3b5');
    const dark: Rgba = hex('#4a5060');
    for (let k = 0; k < 4; k++) {
      img.set(2 + k, 12 - k * 2, steel);
      img.set(13 - k, 12 - k * 2, steel);
      img.set(2 + k, 13 - k * 2, dark);
      img.set(13 - k, 13 - k * 2, dark);
    }
    img.rect(2, 13, 12, 2, dark);
    img.rect(3, 13, 10, 1, steel);
    for (let x = 5; x <= 10; x += 2) img.set(x, 11, hex('#c99a3e'));
    img.outline(hex('#1e2028'));
  },
  fx_bolt: (img) => {
    // the turret's shot: a short bright streak
    img.rect(3, 7, 9, 2, hex('#ffd04a'));
    img.rect(9, 7, 4, 2, hex('#fff4b0'));
    img.outline(hex('#6b3a00'));
  },
  fx_burrow: (img) => {
    // a sand mound with a dorsal fin cutting through it (a monster under the sand)
    img.ellipse(8, 13, 7.5, 3, hex('#b85a2e'));
    img.ellipse(8, 12.5, 6, 2, hex('#d8834a'));
    img.rect(4, 12, 3, 1, hex('#eeb078'));
    for (let k = 0; k < 6; k++) img.rect(7, 4 + k, Math.max(1, 6 - k), 1, hex('#8a6239'));
    img.line(7, 4, 7, 10, hex('#e0bb88'));
    img.outline(hex('#3a160c'));
  },
  fx_shield: (img) => {
    // a pale sand-gold shell (the dive's barrier)
    img.ellipse(8, 8, 6.5, 6.5, hex('#e8c878'));
    img.ellipse(8, 8, 4.5, 4.5, [0, 0, 0, 0]);
    img.set(5, 4, hex('#fff4c8'));
    img.set(4, 5, hex('#fff4c8'));
    img.outline(hex('#5a3a10'));
  },
  fx_sand_wave: (img) => {
    // a curling crest of sand
    img.ellipse(7, 10, 6.5, 4, hex('#b85a2e'));
    img.ellipse(9, 8, 5, 3.5, hex('#d8834a'));
    img.ellipse(11, 7, 2.5, 2, [0, 0, 0, 0]);
    img.rect(3, 9, 4, 1, hex('#eeb078'));
    img.set(13, 5, hex('#eeb078'));
    img.set(14, 4, hex('#d8834a'));
    img.outline(hex('#3a160c'));
  },
  fx_stun: (img) => {
    // three dizzy stars in a ring
    const star = (cx: number, cy: number, c: Rgba): void => {
      img.rect(cx - 1, cy, 3, 1, c);
      img.rect(cx, cy - 1, 1, 3, c);
    };
    star(3, 9, hex('#ffe066'));
    star(8, 5, hex('#fff4b0'));
    star(13, 9, hex('#ffe066'));
    img.line(5, 11, 11, 11, hex('#f0a830'));
    img.outline(hex('#4a3000'));
  },
  // M21 abyssal angler cues (Stage _ability_cue: lure / abyss_tide; conduct reactions)
  fx_lure: (img) => {
    // a glowing lantern bulb on a curled stalk, with a halo of light
    img.ellipse(9, 10, 6, 5.5, hex('#ffe9a0'));
    img.ellipse(9, 10, 4.5, 4, [0, 0, 0, 0]);
    img.line(2, 1, 5, 1, hex('#6a88aa'));
    img.line(5, 1, 8, 4, hex('#6a88aa'));
    img.ellipse(9, 10, 3, 3, hex('#f0a030'));
    img.ellipse(9, 9.5, 2, 2, hex('#ffd166'));
    img.set(8, 8, hex('#fff8d0'));
    img.outline(hex('#1b263b'));
  },
  fx_shock: (img) => {
    // a small zigzag spark (shocked: the lure's light runs through the member)
    const y: Rgba = hex('#ffe066');
    img.line(9, 1, 5, 7, y);
    img.line(5, 7, 10, 8, y);
    img.line(10, 8, 6, 15, y);
    img.set(9, 2, hex('#fff8d0'));
    img.set(8, 8, hex('#fff8d0'));
    img.outline(hex('#2a2a6a'));
  },
  fx_arc: (img) => {
    // a horizontal crackling arc (a conduct reaction jumping between neighbours)
    const pts: readonly (readonly [number, number])[] = [
      [0, 8],
      [3, 5],
      [6, 9],
      [9, 4],
      [12, 9],
      [15, 6],
    ];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1] ?? [0, 0];
      const b = pts[i] ?? [0, 0];
      img.line(a[0], a[1], b[0], b[1], hex('#9fe8ff'));
    }
    img.set(9, 4, hex('#ffffff'));
    img.set(6, 9, hex('#ffffff'));
    img.outline(hex('#1a2a5a'));
  },
  fx_tide: (img) => {
    // a curling crest of dark sea water with foam
    img.ellipse(7, 10, 6.5, 4, hex('#22446a'));
    img.ellipse(9, 8, 5, 3.5, hex('#3c6e9a'));
    img.ellipse(11, 7, 2.5, 2, [0, 0, 0, 0]);
    img.rect(3, 9, 4, 1, hex('#8ec6e0'));
    img.set(13, 5, hex('#d8f0f8'));
    img.set(14, 4, hex('#8ec6e0'));
    img.set(12, 5, hex('#d8f0f8'));
    img.outline(hex('#0a1626'));
  },
  // M22 nameless codex cues (Stage _ability_cue: page turn / burn / erase name / forbidden chapter)
  fx_page: (img) => {
    // a page lifting off an open book and curling over (the codex turns a page)
    const paper: Rgba = hex('#f4f1de');
    const shade: Rgba = hex('#c8c2a8');
    img.rect(1, 11, 6, 3, shade);
    img.rect(9, 11, 6, 3, shade);
    img.rect(7, 10, 2, 4, hex('#8d99ae'));
    for (let k = 0; k < 6; k++) img.rect(8 + Math.floor(k / 2), 9 - k, 4, 1, paper);
    img.line(8, 10, 13, 3, hex('#8d99ae'));
    img.set(12, 4, hex('#ffffff'));
    img.line(2, 12, 5, 12, hex('#8d99ae'));
    img.outline(hex('#2b2d42'));
  },
  fx_burn: (img) => {
    // a page whose corner is eaten by a flame (fire burns the codex's pages)
    img.rect(2, 6, 9, 9, hex('#f4f1de'));
    img.rect(3, 8, 6, 1, hex('#8d99ae'));
    img.rect(3, 10, 5, 1, hex('#8d99ae'));
    img.rect(8, 11, 3, 4, hex('#3a1a10'));
    img.rect(9, 12, 2, 3, [0, 0, 0, 0]);
    img.ellipse(11, 9, 3.5, 5, hex('#fb8500'));
    img.ellipse(11, 10, 2, 3, hex('#ffb703'));
    img.set(11, 10, hex('#fff3c4'));
    img.set(12, 4, hex('#fb8500'));
    img.set(10, 3, hex('#ffb703'));
    img.outline(hex('#3a1000'));
  },
  fx_erase: (img) => {
    // an ink smear struck through a name glyph (the member's name is erased)
    const ink: Rgba = hex('#2b2d42');
    img.rect(5, 3, 1, 9, hex('#8d99ae'));
    img.rect(3, 5, 6, 1, hex('#8d99ae'));
    img.rect(9, 4, 1, 8, hex('#8d99ae'));
    img.rect(10, 7, 3, 1, hex('#8d99ae'));
    img.ellipse(8, 8, 7, 2.5, ink);
    img.line(1, 12, 14, 3, hex('#ef233c'));
    img.line(1, 13, 14, 4, hex('#ef233c'));
    img.set(13, 11, ink);
    img.set(3, 12, ink);
    img.outline(hex('#0c0c18'));
  },
  fx_chapter: (img) => {
    // pages bursting out of a wide-open book (the forbidden chapter opens)
    const cover: Rgba = hex('#4a4e69');
    img.rect(1, 12, 6, 3, cover);
    img.rect(9, 12, 6, 3, cover);
    img.rect(2, 11, 5, 1, hex('#f4f1de'));
    img.rect(9, 11, 5, 1, hex('#f4f1de'));
    img.rect(7, 11, 2, 4, hex('#ef233c'));
    const page = (x: number, y: number): void => {
      img.rect(x, y, 3, 2, hex('#f4f1de'));
      img.set(x, y + 1, hex('#c8c2a8'));
    };
    page(2, 6);
    page(7, 2);
    page(11, 6);
    page(5, 8);
    page(10, 3);
    img.set(8, 7, hex('#ffe066'));
    img.set(7, 9, hex('#ffe066'));
    img.outline(hex('#14152a'));
  },
  // M25 frost giant king cues (Stage _ability_cue: frost stomp / blizzard / bone rise /
  // glacial wrath) and the frozen mark over a member at three frost stacks
  fx_stomp: (img) => {
    // a giant's boot (side view, toe forward) slamming down on cracked ice: every member
    // takes a frost stack
    const boot: Rgba = hex('#4a90c8');
    img.rect(3, 0, 5, 7, boot);
    img.rect(3, 6, 10, 3, boot);
    img.set(13, 7, boot);
    img.set(13, 8, boot);
    img.rect(3, 9, 11, 1, hex('#023e8a'));
    img.rect(4, 1, 1, 7, hex('#90e0ef'));
    img.rect(5, 6, 6, 1, hex('#90e0ef'));
    img.rect(3, 2, 5, 1, hex('#023e8a'));
    const crack: Rgba = hex('#caf0f8');
    img.line(8, 11, 3, 15, crack);
    img.line(8, 11, 13, 15, crack);
    img.line(8, 11, 0, 12, crack);
    img.line(8, 11, 15, 11, crack);
    img.line(8, 11, 8, 15, crack);
    img.set(1, 6, hex('#ffffff'));
    img.set(0, 8, hex('#ffffff'));
    img.set(15, 5, hex('#ffffff'));
    img.outline(hex('#011a40'));
  },
  fx_blizzard: (img) => {
    // a snow swirl with flakes blowing off it (the blizzard hits the party)
    const wind: Rgba = hex('#90e0ef');
    img.line(2, 5, 11, 3, wind);
    img.line(11, 3, 13, 6, wind);
    img.line(13, 6, 9, 8, wind);
    img.line(3, 10, 12, 9, hex('#caf0f8'));
    img.line(12, 9, 13, 11, hex('#caf0f8'));
    const flake = (x: number, y: number): void => {
      img.set(x, y, hex('#ffffff'));
      img.set(x - 1, y, hex('#caf0f8'));
      img.set(x + 1, y, hex('#caf0f8'));
      img.set(x, y - 1, hex('#caf0f8'));
      img.set(x, y + 1, hex('#caf0f8'));
    };
    flake(4, 13);
    flake(10, 13);
    flake(6, 7);
    img.set(14, 2, hex('#ffffff'));
    img.set(1, 8, hex('#ffffff'));
    img.outline(hex('#023e8a'));
  },
  fx_bone: (img) => {
    // a skull and a bony hand rising out of a snow drift (two rimebone thralls rise)
    const bone: Rgba = hex('#edf6f9');
    const hole: Rgba = hex('#006d77');
    // skull, left
    img.ellipse(4.5, 6.5, 3.5, 3.5, bone);
    img.rect(3, 9, 4, 2, bone);
    img.set(3, 6, hole);
    img.set(6, 6, hole);
    img.set(4, 10, hole);
    img.set(6, 10, hole);
    // hand, right: forearm and three fingers
    img.rect(11, 6, 2, 7, bone);
    img.rect(10, 4, 4, 2, bone);
    img.set(9, 2, bone);
    img.set(9, 3, bone);
    img.set(11, 1, bone);
    img.set(11, 2, bone);
    img.set(11, 3, bone);
    img.set(13, 2, bone);
    img.set(13, 3, bone);
    img.set(14, 5, bone);
    img.set(11, 9, hex('#83c5be'));
    // snow drift
    img.ellipse(8, 13.5, 8, 2.5, hex('#a8c8dc'));
    img.rect(0, 13, 16, 2, hex('#dceaf4'));
    img.outline(hex('#00363c'));
  },
  fx_wrath: (img) => {
    // a jagged ice crown with shards bursting out (glacial wrath: the king hits harder)
    const ice: Rgba = hex('#90e0ef');
    img.rect(3, 9, 10, 4, ice);
    for (const [x, h] of [
      [3, 3],
      [6, 5],
      [9, 5],
      [12, 3],
    ] as const)
      img.rect(x, 9 - h, 1, h, ice);
    img.rect(3, 12, 10, 1, hex('#4a90c8'));
    img.set(7, 10, hex('#ef233c'));
    img.set(8, 10, hex('#ef233c'));
    img.set(6, 5, hex('#ffffff'));
    img.set(9, 5, hex('#ffffff'));
    img.line(0, 3, 2, 6, hex('#caf0f8'));
    img.line(15, 3, 13, 6, hex('#caf0f8'));
    img.line(1, 14, 3, 13, hex('#caf0f8'));
    img.line(14, 14, 12, 13, hex('#caf0f8'));
    img.outline(hex('#011a40'));
  },
  fx_frozen: (img) => {
    // a faceted ice block (the member is frozen solid)
    img.rect(3, 2, 10, 12, hex('#90e0ef'));
    img.rect(3, 2, 10, 2, hex('#caf0f8'));
    img.rect(3, 4, 2, 10, hex('#caf0f8'));
    img.rect(11, 4, 2, 10, hex('#4a90c8'));
    img.rect(5, 12, 6, 2, hex('#4a90c8'));
    img.line(6, 5, 9, 9, hex('#ffffff'));
    img.set(10, 6, hex('#ffffff'));
    img.set(4, 3, hex('#ffffff'));
    img.outline(hex('#023e8a'));
  },
  // M20 promotion celebration on the strip (Stage set_party, base -> advanced)
  fx_promote: (img) => {
    // a gold four-point sparkle over a rising chevron
    const gold: Rgba = hex('#ffd04a');
    const light: Rgba = hex('#fff4b0');
    img.rect(7, 1, 2, 9, gold);
    img.rect(3, 4, 10, 2, gold);
    img.rect(7, 3, 2, 4, light);
    img.rect(6, 4, 4, 2, light);
    for (let k = 0; k < 5; k++) {
      img.rect(3 + k, 13 - k, 2, 1, hex('#f0a830'));
      img.rect(11 - k, 13 - k, 2, 1, hex('#f0a830'));
    }
    img.outline(hex('#4a3000'));
  },
  card: cardBack,
  card_face: (img) => cardFace(img, false),
  card_face_mvp: (img) => cardFace(img, true),
  hit: (img) => {
    const c: Rgba = hex('#fff2a8');
    img.line(8, 1, 8, 15, c);
    img.line(1, 8, 15, 8, c);
    img.line(3, 3, 13, 13, c);
    img.line(13, 3, 3, 13, c);
    img.ellipse(8, 8, 2.5, 2.5, [255, 255, 255, 255]);
  },
  pause: (img) => {
    img.rect(4, 3, 3, 10, hex('#f0e6d2'));
    img.rect(9, 3, 3, 10, hex('#f0e6d2'));
  },
  app: (img) => {
    // tray icon: a small caravan wagon
    img.rect(2, 5, 12, 6, hex('#c98d4a'));
    img.rect(3, 2, 10, 4, hex('#f0e6d2'));
    img.ellipse(5, 12, 2, 2, hex('#3a2a1a'));
    img.ellipse(11, 12, 2, 2, hex('#3a2a1a'));
    img.outline(hex('#2a1a0a'));
  },
};

// ---------------------------------------------------------------- manifest

export interface SpriteEntry {
  file: string;
  frameW: number;
  frameH: number;
  frames: number;
  anims?: Record<string, readonly number[]>;
  /** 'cc0' when composed from client/assets/art (see CREDITS.md); absent for placeholders. */
  source?: 'cc0';
  bodyW?: number;
  /** Soul-card portrait centre in frame px (art-map `cardAt`). */
  cardAt?: readonly [number, number];
}

export interface Manifest {
  version: 1;
  note: string;
  rarityColors: Record<string, string>;
  sprites: Record<string, SpriteEntry>;
}

export interface ArtFile {
  path: string; // relative to client/art/generated
  png: Buffer;
}

interface ClassRec {
  id: string;
  weaponTypes?: string[];
}

/** Output sub-folder per key prefix (`bg/...` -> bg/). */
const SUBDIR: Record<string, string> = {
  monster: 'monsters',
  class: 'classes',
  summon: 'summons',
  fx: 'fx',
  icon: 'icons',
  bg: 'bg',
};

/** Builds every file and the manifest from data (pure: no I/O; sources come from `load`). */
/** Composed monsters above the normal tier wear a 1 px ring (elite steel, boss ember, MVP gold). */
export const TIER_RING: Record<string, string | undefined> = {
  elite: '#9fb4d8',
  boss: '#e8743b',
  mvp: '#f5c542',
};

/**
 * Largest figure box [w, h] (source px) of a composed creature tile by tier and size, so the
 * party (0x72 heroes, about 16 x 21 plus weapons) reads as the protagonists: regular monsters stand a
 * little shorter than a hero, elites about as tall, bosses taller, and MVPs keep their full
 * 32 px tile (the largest on the strip). Code-drawn and hero-sheet frames are not shrunk.
 */
export function fitBox(tier: string, size: string): readonly [number, number] | undefined {
  if (tier === 'mvp') return undefined;
  const h =
    tier === 'boss'
      ? 29
      : ({ small: 18, medium: 21, large: 24 }[size] ?? 21) + (tier === 'elite' ? 3 : 0);
  return [Math.round(h * 1.35), h];
}

export function buildArt(
  monsters: readonly MonsterArtInput[],
  classes: readonly ClassRec[],
  mapped?: { map: ArtMap; load: Loader },
): { files: ArtFile[]; manifest: Manifest } {
  const files: ArtFile[] = [];
  const sprites: Record<string, SpriteEntry> = {};
  const add = (
    id: string,
    path: string,
    img: Img,
    fw: number,
    fh: number,
    anims?: Record<string, readonly number[]>,
  ): void => {
    files.push({ path, png: encodePng(img) });
    const e: SpriteEntry = {
      file: `res://art/generated/${path}`,
      frameW: fw,
      frameH: fh,
      frames: Math.round(img.w / fw),
    };
    if (anims !== undefined) e.anims = anims;
    sprites[id] = e;
  };
  for (const m of [...monsters].sort(byId)) {
    const { img, cell } = monsterSheet(m);
    add(`monster/${m.id}`, `monsters/${m.id}.png`, img, cell, cell, MONSTER_ANIMS);
  }
  for (const c of [...classes].sort(byId)) {
    const weapon = c.weaponTypes?.[0] ?? 'sword';
    add(
      `class/${c.id}`,
      `classes/${c.id}.png`,
      classSheet(c.id, weapon),
      CLASS_W,
      CLASS_H,
      CLASS_ANIMS,
    );
  }
  for (const [r, col] of Object.entries(RARITY_COLORS)) {
    const b = beam(col);
    add(`fx/beam_${r}`, `fx/beam_${r}.png`, b, b.w, b.h);
  }
  const g = cardGlow('#ffd966');
  add('fx/card_glow', 'fx/card_glow.png', g, 24, 24);
  for (const mvp of [false, true]) {
    const id = mvp ? 'card_frame_mvp' : 'card_frame';
    add(`icon/${id}`, `icons/${id}.png`, cardFrame(mvp), CARD_W, CARD_H);
  }
  const sh = groundShadow();
  add('fx/shadow', 'fx/shadow.png', sh, sh.w, sh.h);
  for (const [id, draw] of Object.entries(ICONS)) {
    const img = new Img(16, 16);
    draw(img);
    add(`icon/${id}`, `icons/${id}.png`, img, 16, 16);
  }
  if (mapped !== undefined) {
    const tierOf = new Map(monsters.map((m) => [m.id, m.tier ?? 'normal']));
    const sizeOf = new Map(monsters.map((m) => [m.id, m.size]));
    for (const id of Object.keys(mapped.map.sprites).sort()) {
      const e = mapped.map.sprites[id];
      if (e === undefined) continue;
      const [prefix = '', name = ''] = id.split('/');
      const sub = SUBDIR[prefix];
      if (sub === undefined || name === '') throw new Error(`art-map: bad key ${id}`);
      const tier = prefix === 'monster' ? tierOf.get(name) : undefined;
      const ringed = e.outline === undefined && tier !== undefined ? TIER_RING[tier] : undefined;
      const fit =
        e.fit ?? (tier !== undefined ? fitBox(tier, sizeOf.get(name) ?? 'medium') : undefined);
      const c = compose(
        id,
        {
          ...e,
          ...(ringed !== undefined ? { outline: ringed } : {}),
          ...(fit !== undefined ? { fit } : {}),
        },
        mapped.load,
      );
      const defaults =
        prefix === 'monster' ? MONSTER_ANIMS : prefix === 'class' ? CLASS_ANIMS : undefined;
      const anims = e.anims ?? c.anims ?? (c.frames === 4 ? defaults : undefined);
      const path = `${sub}/${name}.png`;
      const i = files.findIndex((f) => f.path === path);
      if (i >= 0) files.splice(i, 1);
      add(id, path, c.img, c.frameW, c.frameH, anims);
      const entry = sprites[id];
      if (entry !== undefined) {
        entry.source = 'cc0';
        // only when a weapon or a lunge makes the cell wider than the figure
        if (c.bodyW !== undefined && c.bodyW < c.frameW) entry.bodyW = c.bodyW;
        if (e.cardAt !== undefined) entry.cardAt = e.cardAt;
      }
    }
  }
  return {
    files,
    manifest: {
      version: 1,
      note: 'Generated by `pnpm gen-art` (tools/gen-placeholder-art.ts + tools/art-map.json). Do not edit by hand.',
      rarityColors: RARITY_COLORS,
      sprites,
    },
  };
}

const byId = (a: { id: string }, b: { id: string }): number =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(join(CORE_DATA, file), 'utf8')) as T;
}

/** Reads tools/art-map.json and a caching loader over client/assets/art. */
export function loadArtMap(): { map: ArtMap; load: Loader } {
  const map = JSON.parse(readFileSync(ART_MAP, 'utf8')) as ArtMap;
  const cache = new Map<string, DecodedPng>();
  const load: Loader = (src) => {
    let png = cache.get(src);
    if (png === undefined) {
      png = decodePng(readFileSync(join(SOURCES, src)), src);
      cache.set(src, png);
    }
    return png;
  };
  return { map, load };
}

function main(): void {
  const monsters = readJson<MonsterArtInput[]>('monsters.json');
  const classes = readJson<ClassRec[]>('classes.json');
  const { files, manifest } = buildArt(monsters, classes, loadArtMap());
  const keep = new Set(files.map((f) => f.path));
  for (const sub of Object.values(SUBDIR)) {
    const dir = join(OUT_DIR, sub);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      // stale sprites (and their Godot .import sidecars) of removed ids
      const png = name.replace(/\.import$/, '');
      if (png.endsWith('.png') && !keep.has(`${sub}/${png}`)) rmSync(join(dir, name));
    }
  }
  for (const f of files) {
    const p = join(OUT_DIR, f.path);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, f.png);
  }
  writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
  const cc0 = Object.values(manifest.sprites).filter((e) => e.source === 'cc0').length;
  console.log(
    `gen-art: ${files.length} images, ${Object.keys(manifest.sprites).length} sprites (${cc0} from CC0 sources) -> client/art`,
  );
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
