// Composes manifest sprites from the checked-in CC0 source sheets (client/assets/art/, see
// CREDITS.md there) following tools/art-map.json. Pure: the caller passes a loader for
// source images, so tests and the build use the same code. Called by gen-placeholder-art.ts;
// keys without a mapping keep their procedural placeholder.
import type { DecodedPng } from './png-decode.js';
import { Img, hex, type Rgba } from './gen-placeholder-art.js';
import { dropShadow, finish, finishParams, fitDown, type FinishParams } from './art-finish.js';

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
  /** Rows taken out of the body's middle (an idle breath: the top sinks by that many px). */
  squash?: number;
  /** Code-drawn frame (`draw` shorthand); `src` and `rect` are then unused. */
  drawn?: Img;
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
  /** Recolours of the picture alone (a gilded weapon). */
  ops?: readonly Op[];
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
  /** Frame width in the files (default 16; the large figures are 32). */
  w?: number;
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
    /** Recolours of the weapon picture alone (an advanced class's gilded staff or bow). */
    ops?: readonly Op[];
  };
  /**
   * Extra gear pictures worn in every standing frame (a quiver or a throwing axe on the back),
   * placed by `grip` at `at` in the hero frame (after `rows`).
   */
  gear?: readonly {
    src: string;
    grip?: readonly [number, number];
    at: readonly [number, number];
    rot?: number;
    under?: boolean;
    ops?: readonly Op[];
  }[];
  /** The pack has no hit frame for this figure: use idle f0 with the flash. */
  noHit?: boolean;
}

/**
 * Shorthand: one still picture (a single-frame creature tile) animated in code: a breathing
 * idle (the body's middle loses a row), a wind-up and a lunge, and a hurt flash.
 */
export interface StillSpec {
  src: string;
  rect: readonly [number, number, number, number];
}

/** Shorthand: a code-drawn rice-cake dome (the mochi family), quantised to its palette. */
export interface MochiSpec {
  kind: 'mochi';
  w: number;
  h: number;
  /** Outline, then the body's tones from shade to light (4), then the highlight. */
  colors: readonly string[];
  eye?: string;
  blush?: string;
  topping?: 'strawberry' | 'matcha' | 'sesame' | 'gold' | 'none';
  /** A cloth crown (the floured sack the great mochi wears). */
  crown?: boolean;
}

/**
 * Shorthand: a code-drawn clockwork turret (party summons): a wooden tripod, a brass housing
 * with a turning cog and a sight lens, an iron barrel aimed right (at the monsters).
 * Idle frames turn the cog; attack frames recoil and flash at the muzzle.
 */
export interface TurretSpec {
  kind: 'turret';
  /** Brass housing, shade to light (4). */
  brass?: readonly string[];
  /** Wood of the legs, shade to light (3). */
  wood?: readonly string[];
  /** Iron of the barrel, shade to light (3). */
  iron?: readonly string[];
  /** The sight lens. */
  lens?: string;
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
    /**
     * Cut [x, y, w, h] instead of the `tile` grid cell (a prop from a 32 px creature or item
     * tile, e.g. giant bones half-buried in snow); `tile` is then ignored.
     */
    rect?: readonly [number, number, number, number];
    /** Drop the cast shadow of a DCSS item tile (see SpriteMapEntry.unshadow). */
    unshadow?: boolean;
    /** Recolours of this tile alone (red sand over a shared floor tile). */
    ops?: readonly Op[];
  }[];
}

export type Op =
  | { op: 'recolor'; map: Record<string, string> }
  /** Pixels relative to the top of the content's centre column (per frame). */
  | { op: 'stamp'; pixels: readonly (readonly [number, number, string])[] }
  /** Deterministic sprinkle of `color` on pixels currently coloured one of `on`. */
  | { op: 'speckle'; on: readonly string[]; color: string; every: number }
  /**
   * Palette remap: pixels (optionally only those whose hue is in `hue` [from, to] degrees,
   * wrapping, with saturation >= `minSat`) take the colour of `colors` (dark to light) at their
   * brightness. Outlines darker than `keepDark` (luma) stay. Recolours a detailed sheet to a
   * map palette without listing every source colour.
   */
  | {
      op: 'ramp';
      colors: readonly string[];
      hue?: readonly [number, number];
      minSat?: number;
      keepDark?: number;
    }
  /**
   * Code-drawn cape behind a right-facing figure: from `top` rows below the figure's top to
   * `bottom` rows above its feet, `width` px out from the back (left) edge, widening by `flare`
   * px toward the hem; `colors` dark to light (the hem, the body, the fold highlight).
   */
  | {
      op: 'cape';
      colors: readonly string[];
      top: number;
      bottom: number;
      width: number;
      flare?: number;
    };

export interface SpriteMapEntry {
  frames?: readonly FrameSpec[];
  grid?: GridSpec;
  char?: CharSpec;
  hero?: HeroSpec;
  still?: StillSpec;
  draw?: MochiSpec | TurretSpec;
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
   * Actors (monster/, class/): the shared finishing pass of art-finish.ts (grade, upper-left
   * light, rim on dark figures, selective ink outline, shared palette; default on), and a
   * 1 px silhouette ring in output pixels (default off; a colour turns it on: MVP aura).
   */
  shade?: boolean;
  /**
   * Creature tiles drawn larger than the party: the source figure is shrunk (pixel-aware,
   * never enlarged) to fit [w, h] source px before anything else. Code-drawn and hero frames
   * ignore it. gen-placeholder-art sets it per tier and size unless the entry does.
   */
  fit?: readonly [number, number];
  /**
   * Scale2x passes on the source before `fit` (each doubles it, edges stay pixel-art smooth):
   * with `fit`, a 32 px tile can stand larger than its source (the largest MVP, <= 45 px).
   */
  grow?: number;
  /**
   * Item tiles with a cast shadow (DCSS items): drops translucent pixels and black pixels
   * that touch no coloured pixel (the shadow), keeping the black contour of the picture.
   */
  unshadow?: boolean;
  /** Soul-card portrait: centre of the card window in frame px (default: head and shoulders). */
  cardAt?: readonly [number, number];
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
    rect: [0, top, h.w ?? 16, height],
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
            ...(w.ops !== undefined ? { ops: w.ops } : {}),
          },
        ];
  const gear: Overlay[] = (h.gear ?? []).map((g) => ({
    src: g.src,
    x: g.at[0],
    y: g.at[1],
    ...(g.grip !== undefined ? { grip: g.grip } : {}),
    ...(g.rot !== undefined ? { rot: g.rot } : {}),
    ...(g.under !== undefined ? { under: g.under } : {}),
    ...(g.ops !== undefined ? { ops: g.ops } : {}),
  }));
  const armed = (dx: number, dy: number, rot: number): Overlay[] => [
    ...gear,
    ...weapon(dx, dy, rot),
  ];
  const lunge = e.attackDx ?? 3;
  const back = Math.sign(lunge);
  const hit = h.noHit === true ? f('idle', 0) : f('hit', 0);
  return [
    { ...f('idle', 0), over: armed(0, 0, 0) },
    { ...f('idle', 1), over: armed(0, 0, 0) },
    { ...f('idle', 2), over: armed(0, 0, 0) },
    { ...f('idle', 3), over: armed(0, 0, 0) },
    { ...f('run', 1), over: armed(-2, -3, 0), dx: -back },
    {
      ...f('run', 2),
      over: armed(w?.strike?.[0] ?? 2, w?.strike?.[1] ?? 0, w?.strikeRot ?? 1),
      dx: lunge,
    },
    { ...hit, over: armed(0, 0, 0), flash: e.hurtFlash ?? 0.5, dx: -back },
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
  if (e.still !== undefined) {
    const at: FrameSpec = { src: e.still.src, rect: e.still.rect };
    return [
      at,
      at,
      { ...at, squash: 1 },
      { ...at, squash: 1 },
      { ...at, squash: 1, dx: 1 },
      { ...at, dx: e.attackDx ?? -3 },
      { ...at, flash: e.hurtFlash ?? 0.55, dx: 1 },
    ];
  }
  if (e.draw !== undefined)
    return e.draw.kind === 'turret' ? turretFrames(e.draw) : mochiFrames(e, e.draw);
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
  const s = new Set(
    frameList(e)
      .filter((f) => f.drawn === undefined)
      .flatMap((f) => [f.src, ...(f.over ?? []).map((o) => o.src)]),
  );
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
  } else if (op.op === 'ramp') {
    ramp(img, op);
  } else if (op.op === 'cape') {
    cape(img, op);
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

function copyOf(img: Img): Img {
  const out = new Img(img.w, img.h);
  out.blit(img, 0, 0);
  return out;
}

/** Hue in degrees and saturation (HSV) of a colour. */
function hueSat(c: Rgba): [number, number] {
  const [r, g, b] = [c[0] / 255, c[1] / 255, c[2] / 255];
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const d = mx - mn;
  if (d === 0) return [0, 0];
  let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return [h, mx === 0 ? 0 : d / mx];
}

function cape(img: Img, op: Extract<Op, { op: 'cape' }>): void {
  const b = bbox(img);
  if (b === null) return;
  const cols = op.colors.map((c) => hex(c));
  const dark = cols[0] ?? hex('#3a1020');
  const body = cols[1] ?? dark;
  const light = cols[2] ?? body;
  const y0 = b.y0 + op.top;
  const y1 = b.y1 - op.bottom;
  if (y1 <= y0) return;
  const back: number[] = [];
  for (let y = y0; y <= y1; y++) {
    let x = 0;
    while (x < img.w && img.alpha(x, y) === 0) x++;
    back.push(x);
  }
  // the cape hangs straight from the shoulders: its inner edge is the shoulder line, never
  // following a narrow waist inward
  let inner = img.w;
  back.forEach((x, i) => {
    inner = Math.min(inner, x);
    back[i] = inner;
  });
  back.forEach((x, i) => {
    if (x >= img.w) return;
    const y = y0 + i;
    const t = (y - y0) / Math.max(1, y1 - y0);
    const w = op.width + Math.round((op.flare ?? 0) * t);
    for (let k = 1; k <= w; k++) {
      const px = x - k;
      if (img.alpha(px, y) > 0) continue;
      const c = y === y1 || k === w ? dark : k === 1 && i % 3 === 1 ? light : body;
      img.set(px, y, c);
    }
  });
}

function ramp(img: Img, op: Extract<Op, { op: 'ramp' }>): void {
  const cols = op.colors.map((c) => hex(c));
  const keep = op.keepDark ?? 28;
  const pick = (c: Rgba): boolean => {
    if (c[3] === 0 || lum(c) < keep) return false;
    if (op.hue === undefined) return true;
    const [h, sat] = hueSat(c);
    if (sat < (op.minSat ?? 0.15)) return false;
    const [a, b] = op.hue;
    return a <= b ? h >= a && h <= b : h >= a || h <= b;
  };
  let lo = 255;
  let hi = 0;
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++) {
      const c = get(img, x, y);
      if (!pick(c)) continue;
      lo = Math.min(lo, lum(c));
      hi = Math.max(hi, lum(c));
    }
  if (hi < lo) return;
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++) {
      const c = get(img, x, y);
      if (!pick(c)) continue;
      const t = hi - lo < 1 ? 0.5 : (lum(c) - lo) / (hi - lo);
      const to = cols[Math.min(cols.length - 1, Math.floor(t * cols.length))] ?? c;
      img.set(x, y, [to[0], to[1], to[2], c[3]]);
    }
}

/**
 * One code-drawn mochi frame: a flat-bottomed dome lit from the upper left, its body in hard
 * pixel bands (light cap, body, shade crescent, floor shade), an outline (inked further by the
 * shared finishing pass), a highlight, eyes looking left (at the
 * party) and the variety's topping. `sx` / `sy` stretch it (idle squash, attack lunge).
 */
function mochiPic(m: MochiSpec, sx: number, sy: number): Img {
  const w = m.w + sx;
  const h = m.h + sy;
  const crownH = m.crown === true ? Math.max(4, Math.round(m.h * 0.2)) : 0;
  const top = m.topping === 'strawberry' ? 2 : 0;
  const img = new Img(w, h + crownH + top);
  const oy = crownH + top;
  const [
    outline = '#3a2f2a',
    c0 = '#b8a88e',
    c1 = '#d8c9ae',
    c2 = '#efe4cf',
    c3 = '#fbf6ea',
    hl = '#ffffff',
  ] = m.colors;
  const tone = [c0, c1, c2, c3].map((c) => hex(c));
  const cx = w / 2;
  const cy = h * 0.58;
  const rx = w / 2;
  const inside = (x: number, y: number): boolean => {
    const u = (x + 0.5 - cx) / rx;
    const py = y + 0.5;
    if (py < cy) {
      const v = (py - cy) / cy;
      return u * u + v * v <= 1;
    }
    const k = (py - cy) / (h - cy);
    return Math.abs(u) <= 1 - 0.22 * k ** 3;
  };
  const L = [-0.45, -0.75, 0.5];
  const ln = Math.hypot(L[0] ?? 0, L[1] ?? 0, L[2] ?? 0);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!inside(x, y)) continue;
      const nx = (x + 0.5 - cx) / rx;
      const ny = Math.max(-1, Math.min(1, (y + 0.5 - cy) / (y + 0.5 < cy ? cy : (h - cy) * 2.2)));
      const nz = Math.sqrt(Math.max(0.05, 1 - nx * nx - ny * ny));
      const d = (nx * (L[0] ?? 0) + ny * (L[1] ?? 0) + nz * (L[2] ?? 0)) / ln;
      // three hard bands (light cap, body, shade crescent) and a deep shade on the floor
      let t = d > 0.8 ? 3 : d > 0.38 ? 2 : d > -0.05 ? 1 : 0;
      if (y === h - 1 || (y === h - 2 && t > 1)) t = Math.min(t, y === h - 1 ? 0 : 1);
      img.set(x, y + oy, tone[Math.max(0, Math.min(3, t))] ?? [0, 0, 0, 255]);
    }
  // selective outline: the border pixels take the outline colour (darker at the bottom)
  const border: [number, number][] = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!inside(x, y)) continue;
      if (!inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1))
        border.push([x, y]);
    }
  for (const [x, y] of border) img.set(x, y + oy, hex(outline));
  // highlight: a short arc on the upper left
  const hx = Math.round(cx - rx * 0.45);
  const hy = Math.round(cy * 0.42);
  const hc = hex(hl);
  img.set(hx, hy + oy, hc);
  img.set(hx + 1, hy - 1 + oy, hc);
  if (w >= 18) {
    img.set(hx + 2, hy - 1 + oy, hc);
    img.set(hx, hy + 1 + oy, hex(c3));
  }
  // face, a little left of centre
  const eye = hex(m.eye ?? '#2a1f1c');
  const ey = Math.round(cy + (h - cy) * 0.05);
  const gap = Math.max(2, Math.round(w * 0.2));
  const ex = Math.round(cx - w * 0.08);
  const big = h >= 20;
  for (const x of [ex - gap, ex + gap - 1]) {
    img.set(x, ey + oy, eye);
    img.set(x, ey - 1 + oy, eye);
    if (big) {
      img.set(x + 1, ey + oy, eye);
      img.set(x + 1, ey - 1 + oy, eye);
      img.set(x, ey - 1 + oy, [255, 255, 255, 255]);
    }
  }
  if (m.topping === 'sesame') {
    // a cross little frown in the brows
    img.set(ex - gap - 1, ey - 3 + oy, eye);
    img.set(ex - gap, ey - 2 + oy, eye);
    img.set(ex + gap, ey - 2 + oy, eye);
    img.set(ex + gap + (big ? 1 : 0), ey - 3 + oy, eye);
  }
  if (m.blush !== undefined) {
    const b = hex(m.blush);
    img.set(ex - gap - 2, ey + 1 + oy, b);
    img.set(ex - gap - 1, ey + 1 + oy, b);
    img.set(ex + gap + (big ? 1 : 0), ey + 1 + oy, b);
    img.set(ex + gap + (big ? 2 : 1), ey + 1 + oy, b);
  }
  const dot = (x: number, y: number, c: string): void => {
    if (inside(x, y) && !border.some(([bx, by]) => bx === x && by === y))
      img.set(x, y + oy, hex(c));
  };
  const hash = (x: number, y: number): number =>
    (Math.imul((x * 73856093) ^ ((y + 64) * 19349663), 0x27d4eb2d) >>> 7) % 9;
  if (m.topping === 'strawberry') {
    // a strawberry half pressed into the top, with its leaf
    const tx = Math.round(cx) - 1;
    for (const [dx, dy, c] of [
      [-1, 0, '#a8233a'],
      [0, 0, '#e8475f'],
      [1, 0, '#e8475f'],
      [2, 0, '#a8233a'],
      [-1, 1, '#c4304a'],
      [0, 1, '#f26b7f'],
      [1, 1, '#e8475f'],
      [2, 1, '#c4304a'],
      [0, -1, '#5a9a3a'],
      [1, -1, '#3f7a2a'],
      [1, -2, '#5a9a3a'],
    ] as const)
      img.set(tx + dx, dy + oy, hex(c));
    img.set(tx, 1 + oy, hex('#ffd0d8'));
  } else if (m.topping === 'matcha' || m.topping === 'sesame' || m.topping === 'gold') {
    const c = m.topping === 'matcha' ? '#e3efc6' : m.topping === 'sesame' ? '#bfb8a8' : '#fff4b0';
    for (let y = 1; y < h - 2; y++)
      for (let x = 1; x < w - 1; x++) if (hash(x, y) === 0 && Math.abs(y - ey) > 1) dot(x, y, c);
  }
  if (m.crown === true) {
    // a floured-sack crown: a cloth band with three points, tied with a red cord
    const cw = Math.max(9, Math.round(w * 0.42));
    const x0 = Math.round(cx - cw / 2);
    const band = hex('#e9dcc0');
    const dark = hex('#a8936a');
    const base = crownH + top;
    for (let x = 0; x < cw; x++) {
      img.set(x0 + x, base - 1, x === 0 || x === cw - 1 ? dark : band);
      img.set(
        x0 + x,
        base - 2,
        x === 0 || x === cw - 1 ? dark : x % 3 === 1 ? hex('#c43a3a') : band,
      );
    }
    for (const px of [0, Math.floor(cw / 2), cw - 1]) {
      for (let k = 2; k < crownH; k++)
        img.set(x0 + px, base - 1 - k, k === crownH - 1 ? dark : band);
      img.set(x0 + px, base - crownH, hex('#f5c542'));
    }
    for (let x = 0; x < cw; x++) img.set(x0 + x, base, dark);
  }
  return img;
}

/**
 * One code-drawn turret frame, 18 x 16: `turn` (0..3) steps the cog's teeth by a quarter of
 * their spacing, `recoil` pulls the barrel back, `flash` adds a muzzle flash.
 */
function turretPic(t: TurretSpec, turn: number, recoil: number, flash: boolean): Img {
  const img = new Img(18, 16);
  const [b0 = '#5a3a16', b1 = '#9a6a2a', b2 = '#c99a3e', b3 = '#f0cf6a'] = t.brass ?? [];
  const [w0 = '#4a2f1a', w1 = '#7a5230', w2 = '#a8774a'] = t.wood ?? [];
  const [i0 = '#2e313b', i1 = '#555b6b', i2 = '#8c93a6'] = t.iron ?? [];
  const lens = t.lens ?? '#7fe0ff';
  const put = (x: number, y: number, c: string): void => {
    if (x >= 0 && y >= 0 && x < img.w && y < img.h) img.set(x, y, hex(c));
  };
  // tripod: two splayed legs and a short back strut, lit on their upper-left faces
  for (let k = 0; k < 6; k++) {
    put(6 - Math.floor(k * 0.7), 10 + k, k % 2 === 0 ? w1 : w2);
    put(7 - Math.floor(k * 0.7), 10 + k, w0);
    put(10 + Math.floor(k * 0.7), 10 + k, w1);
    put(11 + Math.floor(k * 0.7), 10 + k, w0);
  }
  for (let k = 0; k < 4; k++) put(8 + (k > 1 ? 1 : 0), 11 + k, k % 2 === 0 ? w0 : w1);
  for (const x of [2, 3, 14, 15]) put(x, 15, i0); // iron feet
  // pivot block
  for (let x = 6; x <= 11; x++) put(x, 10, x < 8 ? w2 : w1);
  for (let x = 6; x <= 11; x++) put(x, 11, w0);
  // brass housing: a rounded box, light from the upper left
  for (let y = 4; y <= 9; y++)
    for (let x = 5; x <= 12; x++) {
      if ((y === 4 || y === 9) && (x === 5 || x === 12)) continue;
      const c = y === 4 || x === 5 ? b3 : y >= 8 || x === 12 ? b0 : y === 5 || x === 6 ? b2 : b1;
      put(x, y, c);
    }
  // rivets and the sight lens
  put(7, 8, b3);
  put(11, 5, b0);
  put(10, 6, lens);
  put(11, 6, '#e8fbff');
  put(10, 7, '#3a8fb0');
  // cog on the left flank: hub, ring and four teeth that step around with `turn`
  const cx = 4;
  const cy = 7;
  const [c0, c1, c2] = ['#6e3520', '#b8643a', '#e8a066'];
  for (const [dx, dy] of [
    [-1, -1],
    [0, -1],
    [1, -1],
    [-1, 0],
    [1, 0],
    [-1, 1],
    [0, 1],
    [1, 1],
  ] as const)
    put(cx + dx, cy + dy, dx + dy < 0 ? c2 : dx + dy > 0 ? c0 : c1);
  put(cx, cy, b3);
  const teeth: readonly (readonly [number, number])[][] = [
    [
      [0, -2],
      [2, 0],
      [0, 2],
      [-2, 0],
    ],
    [
      [1, -2],
      [2, 1],
      [-1, 2],
      [-2, -1],
    ],
    [
      [2, -2],
      [2, 2],
      [-2, 2],
      [-2, -2],
    ],
    [
      [2, -1],
      [1, 2],
      [-2, 1],
      [-1, -2],
    ],
  ];
  for (const [dx, dy] of teeth[turn % 4] ?? []) put(cx + dx, cy + dy, dy < 0 || dx < 0 ? c1 : c0);
  // barrel: three rows of iron, a brass band, the muzzle ring at the tip
  const x0 = 12 - recoil;
  for (let x = x0; x <= 16 - recoil; x++) {
    put(x, 5, i2);
    put(x, 6, i1);
    put(x, 7, i0);
  }
  put(x0 + 1, 5, b3);
  put(x0 + 1, 6, b2);
  put(x0 + 1, 7, b0);
  put(17 - recoil, 5, i1);
  put(17 - recoil, 6, i0);
  put(17 - recoil, 7, i0);
  if (flash) {
    // a 3 x 3 burst past the muzzle: its core stays bright under the outline pass
    for (const [x, y, c] of [
      [16, 5, '#ffe07a'],
      [16, 6, '#fffbe0'],
      [16, 7, '#ffe07a'],
      [17, 4, '#ff9a3a'],
      [17, 5, '#ffd04a'],
      [17, 6, '#fff4b0'],
      [17, 7, '#ffd04a'],
      [17, 8, '#ff9a3a'],
    ] as const)
      put(x, y, c);
  }
  return img;
}

function turretFrames(t: TurretSpec): FrameSpec[] {
  const at = (pic: Img, rest: Partial<FrameSpec> = {}): FrameSpec => ({
    src: '',
    rect: [0, 0, 0, 0],
    drawn: pic,
    ...rest,
  });
  return [
    at(turretPic(t, 0, 0, false)),
    at(turretPic(t, 1, 0, false)),
    at(turretPic(t, 2, 0, false)),
    at(turretPic(t, 3, 0, false)),
    at(turretPic(t, 0, 1, false)),
    at(turretPic(t, 1, 0, true)),
    at(turretPic(t, 0, 0, false), { flash: 0.55 }),
  ];
}

function mochiFrames(e: SpriteMapEntry, m: MochiSpec): FrameSpec[] {
  const at = (sx: number, sy: number, rest: Partial<FrameSpec> = {}): FrameSpec => ({
    src: '',
    rect: [0, 0, 0, 0],
    drawn: mochiPic(m, sx, sy),
    ...rest,
  });
  return [
    at(0, 0),
    at(0, 0),
    at(1, -1),
    at(1, -1),
    at(-2, 1, { dx: 1 }),
    at(2, -1, { dx: e.attackDx ?? -3 }),
    at(0, 0, { flash: e.hurtFlash ?? 0.55, dx: 1 }),
  ];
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
      p.rect ?? [(p.tile % cols) * size, Math.floor(p.tile / cols) * size, size, size],
      p.src,
    );
    if (p.unshadow === true) t = unshadow(t);
    if (p.flipX === true) t = flipped(t);
    for (const op of p.ops ?? []) applyOp(t, op);
    out.blit(t, p.x, p.y);
  }
  return out;
}

/** See SpriteMapEntry.unshadow. */
export function unshadow(img: Img): Img {
  const out = copyOf(img);
  const black = (c: Rgba): boolean => c[3] > 0 && c[0] + c[1] + c[2] < 24;
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++) {
      const c = get(img, x, y);
      if (c[3] === 0) continue;
      if (c[3] < 200) {
        out.set(x, y, [0, 0, 0, 0]);
        continue;
      }
      if (!black(c)) continue;
      let touches = false;
      for (let dy = -1; dy <= 1 && !touches; dy++)
        for (let dx = -1; dx <= 1 && !touches; dx++) {
          if (dx === 0 && dy === 0) continue;
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= img.w || yy >= img.h) continue;
          const n = get(img, xx, yy);
          if (n[3] >= 200 && !black(n)) touches = true;
        }
      if (!touches) out.set(x, y, [0, 0, 0, 0]);
    }
  return out;
}

/**
 * Scale2x (EPX): doubles a picture; a pixel's corner takes a neighbour's colour where two
 * neighbours agree, so diagonal edges stay stepped instead of turning into 2x2 blocks.
 */
export function scale2x(img: Img): Img {
  const out = new Img(img.w * 2, img.h * 2);
  const at = (x: number, y: number): Rgba =>
    get(img, Math.min(img.w - 1, Math.max(0, x)), Math.min(img.h - 1, Math.max(0, y)));
  const same = (a: Rgba, b: Rgba): boolean =>
    a[3] === b[3] && (a[3] === 0 || (a[0] === b[0] && a[1] === b[1] && a[2] === b[2]));
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++) {
      const p = at(x, y);
      const a = at(x, y - 1);
      const b = at(x + 1, y);
      const c = at(x - 1, y);
      const d = at(x, y + 1);
      const q = !same(a, d) && !same(c, b);
      const corners: Rgba[] = [
        q && same(c, a) ? a : p,
        q && same(a, b) ? b : p,
        q && same(d, c) ? c : p,
        q && same(b, d) ? d : p,
      ];
      corners.forEach((v, i) => {
        if (v[3] > 0) out.set(x * 2 + (i % 2), y * 2 + Math.floor(i / 2), v);
      });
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
    for (const op of o.ops ?? []) applyOp(flat, op);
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
    // a ground strip may be recoloured too (a map palette over shared tiles)
    for (const op of e.ops ?? []) applyOp(img, op);
    return { img, frameW: img.w, frameH: img.h, frames: 1 };
  }
  const specs = frameList(e);
  if (specs.length === 0) throw new Error(`${id}: no frames`);
  const s = e.scale ?? 1;
  if (!Number.isInteger(s) || s < 1) throw new Error(`${id}: scale must be a positive integer`);
  const actor = id.startsWith('monster/') || id.startsWith('class/') || id.startsWith('summon/');
  const doShade = actor && e.shade !== false;
  const ringColor = e.outline !== undefined ? hex(e.outline) : undefined;
  const pad = ringColor !== undefined ? 1 : 0;
  const legacy = specs.length === 4 && e.grid === undefined && e.hero === undefined;
  let grade: FinishParams | undefined;
  const frames = specs.map((f, i) => {
    let img =
      f.drawn !== undefined ? copyOf(f.drawn) : cut(load(f.src), f.rect, `${id} (${f.src})`);
    if (e.unshadow === true) img = unshadow(img);
    if (e.fit !== undefined && f.drawn === undefined && e.hero === undefined) {
      img = dropShadow(img);
      for (let g = 0; g < (e.grow ?? 0); g++) img = scale2x(img);
      img = fitDown(img, e.fit[0], e.fit[1]);
    }
    if ((f.squash ?? 0) > 0) {
      const b = bbox(img);
      if (b !== null) {
        const mid = Math.floor((b.y0 + b.y1) * 0.5);
        img = withoutRows(img, mid, mid + (f.squash ?? 0));
      }
    }
    for (const op of e.ops ?? []) applyOp(img, op);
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
    if (doShade) {
      grade ??= finishParams(full);
      full = finish(full, grade);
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
    e.hero !== undefined
      ? HERO_ANIMS
      : e.grid?.rows.length === 4 || e.still !== undefined || e.draw !== undefined
        ? GRID_ANIMS
        : undefined;
  const bodyW = Math.max(...frames.map((f) => f.bodyW)) + pad * 2;
  const out: Composed = { img: sheet, frameW: fw, frameH: fh, frames: frames.length, bodyW };
  if (anims !== undefined) out.anims = anims;
  return out;
}
