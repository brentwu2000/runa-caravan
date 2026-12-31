import { describe, expect, it } from 'vitest';
import {
  cardText,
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
          { key: 'healPower', name: '治療加成' },
          { key: 'poisonDamage', name: '毒傷加成' },
          { key: 'summonDamage', name: '召喚物傷害' },
        ],
      },
      {
        id: 'techStats',
        labels: [
          { key: 'xpGain', name: '經驗' },
          { key: 'goldFind', name: '金幣' },
          { key: 'magicFind', name: '寶物發現' },
          { key: 'cardFind', name: '魂卡發現' },
          { key: 'variantFind', name: '變種發現' },
          { key: 'maxHp', name: '最大生命' },
          { key: 'atk', name: '攻擊' },
          { key: 'matk', name: '魔攻' },
          { key: 'def', name: '防禦' },
          { key: 'mdef', name: '魔防' },
        ],
      },
      // M18: local dev data (online.content.demo false) locks no class release gate
      { id: 'content', lockedGates: [] },
      {
        id: 'classStarters',
        classes: [
          { classId: 'arcanist', baseIds: ['staff_1'] },
          { classId: 'ranger', baseIds: ['bow_1'] },
          { classId: 'cleric', baseIds: ['staff_1'] },
          { classId: 'shadowstep', baseIds: ['sword_1'] },
          { classId: 'artificer', baseIds: ['bow_1'] },
        ],
      },
    ]);
  });

  it('exports the new classes with their release gate and summon names only', () => {
    const classes = out['classes.json'] as { id: string; releaseGate?: string }[];
    for (const id of ['cleric', 'shadowstep', 'artificer']) {
      expect(classes.find((c) => c.id === id)?.releaseGate).toBe('post_demo');
    }
    expect(classes.find((c) => c.id === 'blade_guard')?.releaseGate).toBeUndefined();
    expect((out['skills.json'] as unknown[]).length).toBe(96);
    expect(out['summons.json']).toEqual([
      { id: 'gear_turret', name: '齒輪砲台', name_en: 'Gear Turret' },
    ]);
  });

  it('exports the M20 advanced classes (tier, parent, Lv 50, gate, bonus points) and skills', () => {
    const classes = out['classes.json'] as Record<string, unknown>[];
    expect(classes.find((c) => c['id'] === 'hawkeye')).toMatchObject({
      tier: 'advanced',
      parentId: 'ranger',
      unlockLevel: 50,
      releaseGate: 'post_demo',
      promotionSkillPoints: 10,
    });
    const skills = out['skills.json'] as Record<string, unknown>[];
    const own = skills.filter((s) => s['classId'] === 'trapper');
    expect(own).toHaveLength(8);
    // display fields only: no multipliers, cooldowns or effects reach the client
    for (const s of own) {
      expect(s['multiplier']).toBeUndefined();
      expect(s['effects']).toBeUndefined();
      expect(s['cooldownSec']).toBeUndefined();
    }
  });

  it('exports region 3 with its release gate, maps and the whale (M19)', () => {
    const regions = out['regions.json'] as { id: string; releaseGate?: string; mvp: boolean }[];
    expect(regions.find((r) => r.id === 'redsand')).toMatchObject({
      releaseGate: 'post_demo',
      mvp: true,
    });
    expect(regions.find((r) => r.id === 'mossgrove')?.releaseGate).toBeUndefined();
    const maps = out['maps.json'] as { id: string; regionId: string; mvpId?: string }[];
    expect(maps.filter((m) => m.regionId === 'redsand').map((m) => m.id)).toEqual([
      'redsand_1',
      'redsand_2',
      'redsand_nest',
    ]);
    expect(maps.find((m) => m.id === 'redsand_nest')?.mvpId).toBe('sand_whale_saha');
    const monsters = out['monsters.json'] as { id: string; shell?: boolean }[];
    expect(monsters.find((m) => m.id === 'sand_whale_saha')?.shell).toBeUndefined();
    expect(monsters.find((m) => m.id === 'sandpit_wormmother')).toBeDefined();
  });

  it('exports card book region pages as card ids and bonus text', () => {
    const pages = out['card_pages.json'] as { id: string; cards: string[]; bonusText: string }[];
    expect(pages.map((p) => [p.id, p.cards.length, p.bonusText])).toEqual([
      ['wheatfield', 16, '經驗 +5%'],
      ['mossgrove', 15, '最大生命 +5%'],
      ['redsand', 15, '寶物發現 +3%'],
      ['fogharbor', 15, '防禦 +5%'],
      ['skylibrary', 15, '魔防 +5%'],
      ['frostfang', 15, '金幣 +5%'],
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

  it('exports card effects as display text only', () => {
    const out = buildClientData(readDataFiles());
    const card = (out['cards.json'] as { id: string; text: string }[]).find(
      (c) => c.id === 'mochi_strawberry_card',
    );
    expect(card?.text).toBe('最大生命 +8%、LUK +2');
    expect(
      cardText([
        { kind: 'stat', stat: 'aps', op: 'mul', value: -0.03 },
        { kind: 'damageVs', filter: { race: 'undead' }, value: 0.2 },
        {
          kind: 'trigger',
          on: 'hit',
          chance: 0.1,
          action: { do: 'applyStatus', status: 'poison' },
        },
      ]),
    ).toBe('攻速 -3%、對不死族傷害 +20%、命中時 10%機率使目標中毒');
  });

  it('gives every card a display text with no raw ids', () => {
    const cards = out['cards.json'] as { id: string; text: string }[];
    for (const c of cards) {
      expect(c.text, c.id).not.toBe('');
      expect(c.text, c.id).not.toMatch(/[a-z]{3,}|觸發特殊效果/);
    }
    const text = (id: string): string | undefined => cards.find((c) => c.id === id)?.text;
    expect(text('hel_queen_card')).toBe(
      '最大生命 +6%、生命低於 35% 時回復 25% 最大生命（冷卻 30 秒）',
    );
    expect(text('hrimthurs_king_card')).toBe(
      '防禦 +12%、受到攻擊時 10%機率使攻擊者冰凍 1.5 秒（冷卻 6 秒）',
    );
    expect(text('nidr_shadow_card')).toBe('傷害 +8%、對首領與MVP傷害 +15%');
  });

  it('exports the gold-card text with the server-side multiplier applied', () => {
    const cards = out['cards.json'] as { id: string; goldText: string }[];
    const gold = (id: string): string | undefined => cards.find((c) => c.id === id)?.goldText;
    expect(gold('mochi_strawberry_card')).toBe('最大生命 +12%、LUK +3');
    expect(gold('rusty_millstone_card')).toBe('防禦 +18、攻速 -3%'); // penalties not amplified
    expect(gold('skoll_sunchaser_card')).toBe('攻速 +15%、暴擊時 37.5%機率使目標燃燒');
  });

  it('allowlists only known files', () => {
    expect(Object.keys(DISPLAY_FIELDS)).not.toContain('drop_tables.json');
  });
});
