import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { compose, sourcesOf } from '../art-compose.js';
import { PALETTE } from '../art-finish.js';
import { decodePng } from '../png-decode.js';
import { buildArt, loadArtMap, type MonsterArtInput } from '../gen-placeholder-art.js';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const SOURCES = join(ROOT, 'client', 'assets', 'art');
const read = <T>(f: string): T =>
  JSON.parse(readFileSync(join(ROOT, 'packages', 'core', 'data', f), 'utf8')) as T;
const monsters = read<MonsterArtInput[]>('monsters.json');
const classes = read<{ id: string; weaponTypes?: string[] }[]>('classes.json');
const art = loadArtMap();

function pngs(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return pngs(p);
    return n.endsWith('.png') ? [p.slice(SOURCES.length + 1)] : [];
  });
}

describe('art-map (CC0 sprites)', () => {
  const used = new Set(Object.values(art.map.sprites).flatMap((e) => sourcesOf(e)));

  it('reads only checked-in files, and every checked-in sheet is used and credited', () => {
    const credits = readFileSync(join(SOURCES, 'CREDITS.md'), 'utf8');
    for (const s of used) {
      expect(existsSync(join(SOURCES, s)), s).toBe(true);
      expect(credits.includes(`\`${s.slice(s.indexOf('/') + 1)}\``), `CREDITS.md lists ${s}`).toBe(
        true,
      );
    }
    expect(new Set(pngs(SOURCES))).toEqual(used);
    for (const pack of new Set([...used].map((s) => s.split('/')[0] ?? ''))) {
      const lic = ['LICENSE.txt', 'License.txt'].some((f) => existsSync(join(SOURCES, pack, f)));
      expect(lic, `${pack} keeps its licence file`).toBe(true);
    }
  });

  it('maps only known ids, with the manifest frame layout', () => {
    const { manifest } = buildArt(monsters, classes, art);
    const ids = new Set([
      ...monsters.map((m) => `monster/${m.id}`),
      ...classes.map((c) => `class/${c.id}`),
    ]);
    for (const key of Object.keys(art.map.sprites)) {
      const e = manifest.sprites[key];
      expect(e?.source, key).toBe('cc0');
      if (key.startsWith('monster/') || key.startsWith('class/')) {
        expect(ids.has(key), `${key} is in core data`).toBe(true);
        expect(e?.frames ?? 0, key).toBeGreaterThanOrEqual(4);
        const anims = e?.anims ?? {};
        expect(Object.keys(anims).sort(), key).toEqual(
          key.startsWith('monster/')
            ? ['attack', 'hurt', 'idle']
            : key.startsWith('class/') && (e?.frames ?? 0) > 4
              ? ['attack', 'down', 'hurt', 'idle']
              : ['attack', 'down', 'idle'],
        );
        for (const list of Object.values(anims))
          for (const f of list) expect(f, key).toBeLessThan(e?.frames ?? 0);
        // fits the 96 px strip at the stage's 2x scale
        expect((e?.frameH ?? 0) * 2, key).toBeLessThanOrEqual(90);
      }
    }
    // every monster has a composed sprite (no procedural placeholder left on the strip)
    for (const m of monsters) expect(manifest.sprites[`monster/${m.id}`]?.source, m.id).toBe('cc0');
    // legendary icons name a legendary of core data
    const legs = new Set(
      read<{ id: string }[]>('legendaries.json').map((l) => `icon/legendary_${l.id}`),
    );
    for (const key of Object.keys(art.map.sprites))
      if (key.startsWith('icon/legendary_')) expect(legs.has(key), key).toBe(true);
  });

  // 2026-12-24: the user allows a resemblance in style and monster types (CLAUDE.md rule 2), so
  // the pink-share / red-cap colour guards are gone; what stays enforced is provenance: every
  // pixel comes from a credited CC0 sheet in client/assets/art (first test above), never from a
  // reference game, and names still pass ip-check.

  it('gives the party and grid monsters full animations, a figure width and tier rings', () => {
    const { manifest } = buildArt(monsters, classes, art);
    for (const c of classes) {
      const e = manifest.sprites[`class/${c.id}`];
      expect(e?.frames, c.id).toBe(8);
      expect(e?.anims?.idle, c.id).toEqual([0, 1, 2, 3]);
      expect(e?.anims?.attack, c.id).toEqual([4, 5]);
      // the weapon reach is not part of the figure (shadow width, slot span)
      expect(e?.bodyW ?? 0, c.id).toBeLessThanOrEqual(18);
    }
    expect(manifest.sprites['monster/mini_mochi']?.anims?.idle).toEqual([0, 1, 2, 3]);
    // single-tile creatures breathe (frame 2 is a row shorter) and lunge
    const still = manifest.sprites['monster/bog_frog'];
    expect(still?.frames).toBe(7);
    expect(still?.anims).toEqual({ idle: [0, 1, 2, 3], attack: [4, 5], hurt: [6] });
    expect(manifest.sprites['fx/shadow']).toBeDefined();
    // an MVP wears the gold ring: its outermost opaque pixels are the ring colour
    const e = art.map.sprites['monster/great_mochi'];
    if (e === undefined) throw new Error('great_mochi unmapped');
    const { img } = compose('monster/great_mochi', { ...e, outline: '#f5c542' }, art.load);
    let gold = 0;
    for (let i = 0; i < img.px.length; i += 4)
      if (img.px[i] === 0xf5 && img.px[i + 1] === 0xc5 && img.px[i + 2] === 0x42) gold++;
    expect(gold).toBeGreaterThan(20);
  });

  it('sizes the party as protagonists: regular monsters shorter than heroes, MVPs the largest', () => {
    const { files, manifest } = buildArt(monsters, classes, art);
    const figureH = (key: string): number => {
      const e = manifest.sprites[key];
      const f = files.find((x) => e !== undefined && e.file.endsWith(x.path));
      if (e === undefined || f === undefined) throw new Error(key);
      const png = decodePng(f.png, key);
      let top = e.frameH;
      for (let y = 0; y < e.frameH; y++)
        for (let x = 0; x < e.frameW; x++)
          if ((png.px[(y * png.w + x) * 4 + 3] ?? 0) > 0) top = Math.min(top, y);
      return e.frameH - top;
    };
    const heroes = classes.map((c) => figureH(`class/${c.id}`)).sort((a, b) => a - b);
    const heroH = heroes[Math.floor(heroes.length / 2)] ?? 0; // median hero
    let mvpMin = Infinity;
    for (const m of monsters) {
      const h = figureH(`monster/${m.id}`);
      expect(h, m.id).toBeLessThanOrEqual(45);
      if (m.tier === 'mvp') mvpMin = Math.min(mvpMin, h);
      else if ((m.tier ?? 'normal') === 'normal' && m.size === 'small')
        expect(h, m.id).toBeLessThan(heroH);
    }
    for (const m of monsters)
      if ((m.tier ?? 'normal') === 'normal')
        expect(figureH(`monster/${m.id}`), m.id).toBeLessThan(mvpMin);
    // the sand whale (GDD: larger than the other MVPs), the abyssal angler (M21, the largest
    // MVP) and the frost giant king (M25, a giant) are grown to the 45 px cap, taller than every
    // other figure
    const grown = ['sand_whale_saha', 'abyssal_angler', 'hrimthurs_king'];
    const whale = figureH('monster/sand_whale_saha');
    const angler = figureH('monster/abyssal_angler');
    expect(angler).toBe(45);
    expect(angler).toBeGreaterThanOrEqual(whale);
    expect(figureH('monster/hrimthurs_king')).toBe(45);
    for (const m of monsters)
      if (!grown.includes(m.id))
        expect(figureH(`monster/${m.id}`), m.id).toBeLessThan(Math.min(whale, angler));
  });

  it('finishes every actor with the shared ink outline and palette', () => {
    const pal = new Set(PALETTE.map((c) => `${c[0]},${c[1]},${c[2]}`));
    for (const key of ['class/ranger', 'monster/bog_frog', 'monster/mochi_strawberry']) {
      const e = art.map.sprites[key];
      if (e === undefined) throw new Error(key);
      const { img, frameW } = compose(key, e, art.load);
      let off = 0;
      let edgeDark = 0;
      let edges = 0;
      for (let y = 0; y < img.h; y++)
        for (let x = 0; x < frameW; x++) {
          const i = (y * img.w + x) * 4;
          if ((img.px[i + 3] ?? 0) === 0) continue;
          const c = [img.px[i] ?? 0, img.px[i + 1] ?? 0, img.px[i + 2] ?? 0];
          if (!pal.has(c.join(','))) off++;
          if (img.alpha(x - 1, y) === 0 || img.alpha(x + 1, y) === 0 || img.alpha(x, y - 1) === 0) {
            edges++;
            if (0.299 * (c[0] ?? 0) + 0.587 * (c[1] ?? 0) + 0.114 * (c[2] ?? 0) < 90) edgeDark++;
          }
        }
      expect(off, `${key} off-palette pixels`).toBe(0);
      expect(edgeDark / edges, `${key} outlined`).toBeGreaterThan(0.85);
    }
  });

  it('is deterministic', () => {
    const a = buildArt(monsters, classes, art);
    const b = buildArt(monsters, classes, art);
    expect(JSON.stringify(a.manifest)).toBe(JSON.stringify(b.manifest));
    a.files.forEach((f, i) => expect(f.png.equals(b.files[i]?.png ?? Buffer.alloc(0))).toBe(true));
  });
});
