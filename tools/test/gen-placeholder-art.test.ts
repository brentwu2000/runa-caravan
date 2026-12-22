import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  RARITY_COLORS,
  buildArt,
  encodePng,
  Img,
  monsterCell,
  type MonsterArtInput,
} from '../gen-placeholder-art.js';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const read = <T>(f: string): T =>
  JSON.parse(readFileSync(join(ROOT, 'packages', 'core', 'data', f), 'utf8')) as T;
const monsters = read<MonsterArtInput[]>('monsters.json');
const classes = read<{ id: string; weaponTypes?: string[] }[]>('classes.json');

describe('gen-placeholder-art', () => {
  it('is deterministic (byte-identical files and manifest)', () => {
    const a = buildArt(monsters, classes);
    const b = buildArt(monsters, classes);
    expect(JSON.stringify(a.manifest)).toBe(JSON.stringify(b.manifest));
    expect(a.files.length).toBe(b.files.length);
    a.files.forEach((f, i) => expect(f.png.equals(b.files[i]?.png ?? Buffer.alloc(0))).toBe(true));
  });

  it('has a sprite for every monster, class, rarity beam and the UI icons', () => {
    const { manifest } = buildArt(monsters, classes);
    for (const m of monsters) expect(manifest.sprites[`monster/${m.id}`]).toBeDefined();
    for (const c of classes) expect(manifest.sprites[`class/${c.id}`]).toBeDefined();
    for (const r of Object.keys(RARITY_COLORS))
      expect(manifest.sprites[`fx/beam_${r}`]).toBeDefined();
    for (const id of ['offline', 'menu', 'handle', 'app', 'card']) {
      expect(manifest.sprites[`icon/${id}`]).toBeDefined();
    }
  });

  it('sizes monster frames by size (boss / mvp one step larger)', () => {
    expect(monsterCell('small')).toBe(16);
    expect(monsterCell('medium')).toBe(24);
    expect(monsterCell('large')).toBe(32);
    expect(monsterCell('small', 'mvp')).toBe(24);
    const m = monsters[0];
    if (m === undefined) throw new Error('no monsters');
    const e = buildArt([m], []).manifest.sprites[`monster/${m.id}`];
    expect(e?.frames).toBe(4);
    expect(e?.frameW).toBe(monsterCell(m.size, m.tier));
  });

  it('encodes a valid PNG header', () => {
    const png = encodePng(new Img(3, 2));
    expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]));
    expect(png.readUInt32BE(16)).toBe(3);
    expect(png.readUInt32BE(20)).toBe(2);
  });
});
