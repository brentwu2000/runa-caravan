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
    for (const key of ['monster/toxic_parasol', 'monster/spore_puff', 'monster/mushroom_elder']) {
      const e = art.map.sprites[key];
      if (e === undefined) throw new Error(`${key} unmapped`);
      const { img } = compose(key, e, art.load);
      for (let i = 0; i < img.px.length; i += 4) {
        const red = img.px[i] === 0xe0 && img.px[i + 1] === 0x39 && img.px[i + 2] === 0x4c;
        expect(red && (img.px[i + 3] ?? 0) > 0, `${key} keeps the source red cap`).toBe(false);
      }
    }
  });

  it('is deterministic', () => {
    const a = buildArt(monsters, classes, art);
    const b = buildArt(monsters, classes, art);
    expect(JSON.stringify(a.manifest)).toBe(JSON.stringify(b.manifest));
    a.files.forEach((f, i) => expect(f.png.equals(b.files[i]?.png ?? Buffer.alloc(0))).toBe(true));
  });
});
