import { describe, expect, it } from 'vitest';
import {
  DISPLAY_FIELDS,
  buildClientData,
  findForbidden,
  readDataFiles,
} from '../export-client-data.js';

const files = readDataFiles();
const out = buildClientData(files);

describe('export-client-data', () => {
  it('contains no drop rates, weights, effects or formulas', () => {
    expect(findForbidden(out)).toEqual([]);
    const text = JSON.stringify(out);
    for (const key of ['dropTable', 'weight', 'chance', 'multiplier', 'effects']) {
      expect(text).not.toContain(`"${key}"`);
    }
  });

  it('keeps names and display text', () => {
    const monsters = out['monsters.json'] as { id: string; name: string }[];
    expect(monsters.length).toBe((files['monsters.json'] as unknown[]).length);
    expect(monsters.every((m) => typeof m.name === 'string' && m.name !== '')).toBe(true);
    const skills = out['skills.json'] as { description?: string }[];
    expect(skills.some((s) => typeof s.description === 'string')).toBe(true);
  });

  it('exports no config files with numbers', () => {
    for (const name of ['combat.json', 'loot.json', 'progression.json', 'drop_tables.json']) {
      expect(out[name]).toBeUndefined();
    }
    expect(out['rarities.json']).toBeDefined();
    // only the auto-cast slot count, for the skills page layout
    expect(out['ui.json']).toEqual([{ id: 'autoCast', maxSkills: 4 }]);
  });

  it('detects a forbidden key at any depth', () => {
    expect(findForbidden({ a: [{ b: { chance: 1 } }] })).toEqual(['.a[0].b.chance']);
  });

  it('allowlists only known files', () => {
    expect(Object.keys(DISPLAY_FIELDS)).not.toContain('drop_tables.json');
  });
});
