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
    // the auto-cast slot count (skills page layout), the guild page's input hints, the
    // market page's pickers and gates (ids, no prices) and the chat level gates
    expect(out['ui.json']).toEqual([
      { id: 'loot', legendaryPity: 3000 },
      { id: 'autoCast', maxSkills: 4 },
      {
        id: 'guild',
        createMinLevel: 20,
        createCostGold: 50000,
        nameMinLength: 2,
        nameMaxLength: 10,
        donationGold: 100,
        donationGuildCoin: 1,
        bossMonsterId: 'hollow_warden',
      },
      {
        id: 'market',
        materials: [
          'refine_ore',
          'guardStone',
          'soulCrystal',
          'diamondChisel',
          'identifyScroll',
          'cardTongs',
        ],
        equipmentRarities: ['magic', 'rare'],
        maxQuantity: 999,
        listMinLevel: 20,
        listMinPlayHours: 10,
      },
      { id: 'chat', worldMinLevel: 10, reportMinLevel: 10 },
      { id: 'displayName', minLength: 2, maxLength: 12, changeCooldownDays: 30 },
      {
        id: 'stats',
        labels: [
          { key: 'maxHp', name: '生命' },
          { key: 'maxMp', name: '魔力' },
          { key: 'atk', name: '攻擊' },
          { key: 'matk', name: '魔攻' },
          { key: 'def', name: '防禦' },
          { key: 'mdef', name: '魔防' },
          { key: 'aps', name: '攻速' },
          { key: 'hit', name: '命中' },
          { key: 'flee', name: '迴避' },
          { key: 'critChance', name: '暴擊率' },
          { key: 'critDmg', name: '暴擊傷害' },
        ],
      },
    ]);
  });

  it('exports card book region pages as card ids and bonus text', () => {
    const pages = out['card_pages.json'] as { id: string; cards: string[]; bonusText: string }[];
    expect(pages.map((p) => [p.id, p.cards.length, p.bonusText])).toEqual([
      ['wheatfield', 16, '經驗 +5%'],
      ['mossgrove', 15, '最大生命 +5%'],
    ]);
  });

  it('exports guild techs as names, costs and display text only', () => {
    const techs = out['guild_techs.json'] as {
      id: string;
      maxLevel: number;
      levels: { cost: number; text: string }[];
    }[];
    const online = files['online.json'] as { guild: { techs: { id: string }[] } };
    expect(techs.map((t) => t.id)).toEqual(online.guild.techs.map((t) => t.id));
    const lore = techs.find((t) => t.id === 'caravan_lore');
    expect(lore?.maxLevel).toBe(3);
    expect(lore?.levels[0]).toEqual({ cost: 1000, text: '經驗 +2%' });
    expect(techs.find((t) => t.id === 'sturdy_wagons')?.levels[1]?.text).toBe('最大生命 +6%');
    for (const t of techs) {
      expect(Object.keys(t).sort()).toEqual([
        'id',
        'levels',
        'maxLevel',
        'name',
        'name_en',
        'unlockLevel',
      ]);
      for (const l of t.levels) expect(Object.keys(l).sort()).toEqual(['cost', 'text']);
    }
  });

  it('detects a forbidden key at any depth', () => {
    expect(findForbidden({ a: [{ b: { chance: 1 } }] })).toEqual(['.a[0].b.chance']);
  });

  it('allowlists only known files', () => {
    expect(Object.keys(DISPLAY_FIELDS)).not.toContain('drop_tables.json');
  });
});
