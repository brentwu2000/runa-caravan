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

export function beam(color: string): Img {
  const w = 8;
  const h = 64;
  const img = new Img(w, h);
  const c = hex(color);
  for (let y = 0; y < h; y++) {
    const a = Math.round(255 * Math.pow(y / (h - 1), 1.6));
    for (let x = 0; x < w; x++) {
      const edge = x === 0 || x === w - 1 ? 0.35 : x === 1 || x === w - 2 ? 0.7 : 1;
      const core = x >= 3 && x <= 4;
      const col = core ? shade(c, 1.25) : c;
      img.set(x, y, [col[0], col[1], col[2], Math.round(a * edge)]);
    }
  }
  return img;
}

/** A soft ground shadow under every actor (stage.gd scales it to the sprite's width). */
function groundShadow(): Img {
  const img = new Img(16, 5);
  img.ellipse(8, 2.5, 8, 2.5, [18, 14, 30, 70]);
  img.ellipse(8, 2.5, 6, 1.8, [18, 14, 30, 110]);
  return img;
}

function glow(size: number, color: string): Img {
  const img = new Img(size, size);
  const c = hex(color);
  const r = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x + 0.5 - r, y + 0.5 - r) / r;
      if (d >= 1) continue;
      // stepped falloff keeps it pixel-art instead of a smooth gradient
      const a = Math.round(4 * (1 - d)) / 4;
      img.set(x, y, [c[0], c[1], c[2], Math.round(220 * a)]);
    }
  }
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
  card: (img) => {
    img.rect(4, 2, 8, 12, hex('#f5e6b8'));
    img.rect(5, 3, 6, 6, hex('#c9a227'));
    img.rect(5, 10, 6, 1, hex('#8a6d1a'));
    img.rect(5, 12, 4, 1, hex('#8a6d1a'));
    img.outline(hex('#5a4510'));
  },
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
  const g = glow(24, '#ffd966');
  add('fx/card_glow', 'fx/card_glow.png', g, 24, 24);
  const sh = groundShadow();
  add('fx/shadow', 'fx/shadow.png', sh, sh.w, sh.h);
  for (const [id, draw] of Object.entries(ICONS)) {
    const img = new Img(16, 16);
    draw(img);
    add(`icon/${id}`, `icons/${id}.png`, img, 16, 16);
  }
  if (mapped !== undefined) {
    const tierOf = new Map(monsters.map((m) => [m.id, m.tier ?? 'normal']));
    for (const id of Object.keys(mapped.map.sprites).sort()) {
      const e = mapped.map.sprites[id];
      if (e === undefined) continue;
      const [prefix = '', name = ''] = id.split('/');
      const sub = SUBDIR[prefix];
      if (sub === undefined || name === '') throw new Error(`art-map: bad key ${id}`);
      const tier = prefix === 'monster' ? tierOf.get(name) : undefined;
      const ringed = e.outline === undefined && tier !== undefined ? TIER_RING[tier] : undefined;
      const c = compose(id, ringed !== undefined ? { ...e, outline: ringed } : e, mapped.load);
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
