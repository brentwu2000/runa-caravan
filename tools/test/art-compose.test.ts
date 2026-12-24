import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { compose, sourcesOf } from '../art-compose.js';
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
        expect(e?.frames, key).toBe(4);
        expect(Object.keys(e?.anims ?? {}).sort()).toEqual(
          key.startsWith('monster/') ? ['attack', 'hurt', 'idle'] : ['attack', 'down', 'idle'],
        );
        // fits the 96 px strip at the stage's 2x scale
        expect((e?.frameH ?? 0) * 2, key).toBeLessThanOrEqual(90);
      }
    }
    // unmapped keys keep a placeholder
    expect(manifest.sprites['monster/dandelion_hare']?.source).toBeUndefined();
  });

  it('keeps the IP guard: no pink rice cakes, no red caps with white dots', () => {
    const pinkish = (r: number, g: number, b: number): boolean =>
      r > 200 && b > 140 && g < 0.8 * r && b > g + 10;
    for (const key of Object.keys(art.map.sprites).filter((k) => /mochi/.test(k))) {
      const e = art.map.sprites[key];
      if (e === undefined) continue;
      const { img } = compose(key, e, art.load);
      let pink = 0;
      let opaque = 0;
      for (let i = 0; i < img.px.length; i += 4) {
        if ((img.px[i + 3] ?? 0) === 0) continue;
        opaque++;
        if (pinkish(img.px[i] ?? 0, img.px[i + 1] ?? 0, img.px[i + 2] ?? 0)) pink++;
      }
      expect(pink / opaque, `${key} pink share`).toBeLessThan(0.02);
    }
    // red caps: any strongly saturated red hue (not one exact palette entry), and
    // white dots: near-white pixels touching a red pixel
    const isRed = (r: number, g: number, b: number): boolean => {
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      if (max < 110 || max - min < 0.45 * max) return false;
      let hue: number;
      if (max === r) hue = (60 * (g - b)) / (max - min);
      else if (max === g) hue = 120 + (60 * (b - r)) / (max - min);
      else hue = 240 + (60 * (r - g)) / (max - min);
      hue = (hue + 360) % 360;
      return hue <= 20 || hue >= 335;
    };
    const isWhite = (r: number, g: number, b: number): boolean =>
      Math.min(r, g, b) >= 200 && Math.max(r, g, b) - Math.min(r, g, b) <= 40;
    const capStats = (img: {
      w: number;
      h: number;
      px: Uint8Array;
    }): { red: number; dots: number } => {
      const at = (x: number, y: number): [number, number, number] | null => {
        if (x < 0 || y < 0 || x >= img.w || y >= img.h) return null;
        const o = (y * img.w + x) * 4;
        if ((img.px[o + 3] ?? 0) === 0) return null;
        return [img.px[o] ?? 0, img.px[o + 1] ?? 0, img.px[o + 2] ?? 0];
      };
      const red = (x: number, y: number): boolean => {
        const c = at(x, y);
        return c !== null && isRed(...c);
      };
      let reds = 0;
      let opaque = 0;
      let dots = 0;
      for (let y = 0; y < img.h; y++) {
        for (let x = 0; x < img.w; x++) {
          const c = at(x, y);
          if (c === null) continue;
          opaque++;
          if (isRed(...c)) reds++;
          else if (
            isWhite(...c) &&
            (red(x - 1, y) || red(x + 1, y) || red(x, y - 1) || red(x, y + 1))
          )
            dots++;
        }
      }
      return { red: opaque === 0 ? 0 : reds / opaque, dots };
    };
    for (const key of ['monster/toxic_parasol', 'monster/spore_puff', 'monster/mushroom_elder']) {
      const e = art.map.sprites[key];
      if (e === undefined) throw new Error(`${key} unmapped`);
      if (key === 'monster/mushroom_elder') {
        // the check itself must catch the untouched red-capped source sheet
        const raw = capStats(compose(key, { ...e, ops: [] }, art.load).img);
        expect(raw.red, `${key} source cap is detected as red`).toBeGreaterThan(0.1);
        expect(raw.dots, `${key} source white dots are detected`).toBeGreaterThan(0);
      }
      const out = capStats(compose(key, e, art.load).img);
      expect(out.red, `${key} red share`).toBeLessThan(0.02);
      expect(out.dots, `${key} white dots on a red cap`).toBe(0);
    }
  });

  it('is deterministic', () => {
    const a = buildArt(monsters, classes, art);
    const b = buildArt(monsters, classes, art);
    expect(JSON.stringify(a.manifest)).toBe(JSON.stringify(b.manifest));
    a.files.forEach((f, i) => expect(f.png.equals(b.files[i]?.png ?? Buffer.alloc(0))).toBe(true));
  });
});
