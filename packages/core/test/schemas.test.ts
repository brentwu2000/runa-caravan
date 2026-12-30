import { describe, expect, it } from 'vitest';
import affixes from '../data/affixes.json' with { type: 'json' };
import attributePassives from '../data/attribute_passives.json' with { type: 'json' };
import cards from '../data/cards.json' with { type: 'json' };
import classes from '../data/classes.json' with { type: 'json' };
import combat from '../data/combat.json' with { type: 'json' };
import dropTables from '../data/drop_tables.json' with { type: 'json' };
import items from '../data/items.json' with { type: 'json' };
import legendaries from '../data/legendaries.json' with { type: 'json' };
import loot from '../data/loot.json' with { type: 'json' };
import maps from '../data/maps.json' with { type: 'json' };
import online from '../data/online.json' with { type: 'json' };
import monsters from '../data/monsters.json' with { type: 'json' };
import progression from '../data/progression.json' with { type: 'json' };
import regions from '../data/regions.json' with { type: 'json' };
import runes from '../data/runes.json' with { type: 'json' };
import skills from '../data/skills.json' with { type: 'json' };
import {
  AttributePassive,
  Effect,
  Monster,
  Progression,
  checkReferences,
  parseGameData,
} from '../src/index.js';

// Imported as JSON modules (not node:fs) so the test stays within core's import rules.
const RAW: Readonly<Record<string, unknown>> = {
  'affixes.json': affixes,
  'attribute_passives.json': attributePassives,
  'cards.json': cards,
  'classes.json': classes,
  'combat.json': combat,
  'drop_tables.json': dropTables,
  'items.json': items,
  'legendaries.json': legendaries,
  'loot.json': loot,
  'maps.json': maps,
  'online.json': online,
  'monsters.json': monsters,
  'progression.json': progression,
  'regions.json': regions,
  'runes.json': runes,
  'skills.json': skills,
};

/** Fresh deep copy of every real data file, keyed by file name. */
function loadFiles(): Record<string, unknown> {
  return JSON.parse(JSON.stringify(RAW)) as Record<string, unknown>;
}

type Rec = Record<string, unknown>;
const records = (files: Record<string, unknown>, name: string): Rec[] => files[name] as Rec[];

function monster(id: string, extra: Rec = {}): Rec {
  return {
    id,
    name: '測試',
    name_en: 'Test',
    tier: 'normal',
    level: 3,
    race: 'plant',
    element: 'none',
    size: 'small',
    behavior: 'passive',
    shape: 'blob',
    palette: ['#ffffff', '#000000', '#ff0000'],
    artNote: 'x',
    dropTableId: 'tier_normal',
    cardId: `${id}_card`,
    ...extra,
  };
}

/** Errors from parsing real data with `monsters.json[0]` replaced by `rec`. */
function errorsWithMonster(rec: Rec): string[] {
  const files = loadFiles();
  const list = records(files, 'monsters.json');
  list[0] = { ...list[0], ...rec };
  return parseGameData(files).errors;
}

describe('real data', () => {
  it('passes validation with expected counts', () => {
    const { data, errors } = parseGameData(loadFiles());
    expect(errors).toEqual([]);
    expect(data).not.toBeNull();
    expect(data?.classes.size).toBe(13);
    expect(data?.skills.size).toBe(96);
    expect(data?.runes.size).toBe(10);
    expect(data?.monsters.size).toBe(83);
    expect(data?.maps.size).toBe(16);
    expect(data?.monsters.get('mochi_strawberry')?.name).toBe('草莓大福麻糬');
    expect(data?.progression.starterClassId).toBe('recruit');
  });

  it('is deeply frozen', () => {
    const { data } = parseGameData(loadFiles());
    if (data === null) throw new Error('expected data');
    const m = data.monsters.get('mochi_strawberry');
    expect(Object.isFrozen(m)).toBe(true);
    expect(Object.isFrozen(m?.palette)).toBe(true);
    expect(Object.isFrozen(data.loot.refine.successPct)).toBe(true);
    expect(Object.isFrozen(data)).toBe(true);
    expect(() => (data.monsters as Map<string, unknown>).set('x', {})).toThrow(TypeError);
    expect(() => (data.monsters as Map<string, unknown>).delete('mochi_strawberry')).toThrow(
      TypeError,
    );
  });
});

describe('reference checks', () => {
  it('reports which map references a removed monster (M1 acceptance)', () => {
    const files = loadFiles();
    files['monsters.json'] = records(files, 'monsters.json').filter(
      (m) => m['id'] !== 'mochi_strawberry',
    );
    const { data, errors } = parseGameData(files);
    expect(data).toBeNull();
    expect(errors).toContain(
      "maps.json: wheatfield_1.spawns[0].monsterId -> unknown monster 'mochi_strawberry' (map 'wheatfield_1')",
    );
    expect(errors).toContain(
      "cards.json: mochi_strawberry_card.monsterId -> unknown monster 'mochi_strawberry' (card 'mochi_strawberry_card')",
    );
  });

  it('reports boss / mvp tier mismatches and unknown regions', () => {
    const files = loadFiles();
    const map = records(files, 'maps.json').find((m) => m['bossId'] !== undefined);
    if (map === undefined) throw new Error('need a map with a boss');
    const id = String(map['id']);
    map['bossId'] = 'mochi_strawberry';
    map['regionId'] = 'nowhere';
    const { errors } = parseGameData(files);
    expect(errors).toContain(
      `maps.json: ${id}.bossId -> monster 'mochi_strawberry' is not tier boss (map '${id}')`,
    );
    expect(errors).toContain(`maps.json: ${id}.regionId -> unknown region 'nowhere' (map '${id}')`);
  });

  it('requires the starter class to be tier starter', () => {
    const files = loadFiles();
    (files['progression.json'] as Rec)['starterClassId'] = 'blade_guard';
    expect(parseGameData(files).errors).toContain(
      "progression.json: starterClassId -> class 'blade_guard' is not tier starter (progression)",
    );
  });

  it('rejects two passives on the same attribute threshold', () => {
    const files = loadFiles();
    const list = records(files, 'attribute_passives.json');
    const first = list[0];
    if (first === undefined) throw new Error('need a passive');
    list.push({ ...first, id: 'copy_passive' });
    expect(parseGameData(files).errors).toContain(
      `attribute_passives.json: copy_passive -> same attribute and threshold as '${String(first['id'])}'`,
    );
  });

  it('still reports later dangling ids when earlier records are malformed', () => {
    const files = loadFiles();
    records(files, 'maps.json').push({
      ...records(files, 'maps.json')[0],
      id: 'bad_map',
      spawns: 'oops',
    });
    records(files, 'monsters.json').push(monster('m2', { variantOf: 'oops' }));
    records(files, 'monsters.json').push(monster('m3'));
    const { errors } = parseGameData(files);
    expect(errors.some((e) => e.startsWith('maps.json: [16] bad_map.spawns:'))).toBe(true);
    expect(errors.some((e) => e.includes('m2.variantOf:'))).toBe(true);
    expect(errors).toContain("monsters.json: m3.cardId -> unknown card 'm3_card' (monster 'm3')");
  });

  it('checkReferences works on partial tables', () => {
    const empty = new Map();
    const errs = checkReferences({
      regions: empty,
      classes: empty,
      skills: empty,
      runes: empty,
      monsters: empty,
      maps: empty,
      cards: empty,
      dropTables: empty,
      attributePassives: empty,
      items: empty,
      affixes: empty,
      legendaries: empty,
    });
    expect(errs).toEqual([]);
  });

  it('market materials must be known material ids', () => {
    const files = loadFiles();
    const market = (files['online.json'] as { market: { materials: Record<string, number> } })
      .market;
    market.materials['moon_dust'] = 10;
    expect(parseGameData(files).errors).toContain(
      "online.json: market.materials.moon_dust -> unknown material 'moon_dust' (online)",
    );
  });

  it('class starter items must name a known class and gear that class can equip', () => {
    const files = loadFiles();
    const acct = (
      files['online.json'] as {
        account: {
          classStarterItems: Record<string, { baseId: string; rarity?: string; ilvl?: number }[]>;
        };
      }
    ).account;
    expect(acct.classStarterItems['arcanist']?.[0]?.baseId).toBe('staff_1');
    acct.classStarterItems['ranger'] = [{ baseId: 'staff_1', rarity: 'common', ilvl: 1 }];
    acct.classStarterItems['ghost'] = [];
    const errors = parseGameData(files).errors;
    expect(errors).toContain(
      "online.json: account.classStarterItems.ranger[0].baseId -> class 'ranger' cannot equip 'staff_1' (online)",
    );
    expect(errors).toContain(
      "online.json: account.classStarterItems.ghost -> unknown class 'ghost' (online)",
    );
  });
});

describe('record shapes', () => {
  it('names file, index, id and path for shape errors', () => {
    const errors = errorsWithMonster({ tier: 'legend', level: 2.5, oops: 1 });
    expect(errors.some((e) => /^monsters\.json: \[0\] mochi_strawberry\.tier: /.test(e))).toBe(
      true,
    );
    expect(
      errors.some((e) => /^monsters\.json: \[0\] mochi_strawberry\.level: .*int/.test(e)),
    ).toBe(true);
    expect(
      errors.some(
        (e) => e.startsWith('monsters.json: [0] mochi_strawberry') && e.includes('"oops"'),
      ),
    ).toBe(true);
  });

  it('rejects unknown keys', () => {
    expect(Monster.safeParse(monster('m1', { oops: 1 })).success).toBe(false);
  });

  it('rejects a bad enum value', () => {
    expect(Monster.safeParse(monster('m1', { race: 'dragon' })).success).toBe(false);
    expect(Monster.safeParse(monster('m1', { tier: 'legend' })).success).toBe(false);
  });

  it('rejects non-integers where an integer is required', () => {
    expect(Monster.safeParse(monster('m1', { level: 2.5 })).success).toBe(false);
    expect(Monster.safeParse(monster('m1', { level: 3 })).success).toBe(true);
  });

  it('rejects bad palettes', () => {
    expect(Monster.safeParse(monster('m1', { palette: ['#ffffff', '#000000'] })).success).toBe(
      false,
    );
    expect(
      Monster.safeParse(monster('m1', { palette: ['white', '#000000', '#ff0000'] })).success,
    ).toBe(false);
  });

  it('rejects duplicate ids', () => {
    const files = loadFiles();
    const list = records(files, 'monsters.json');
    list.push({ ...list[0] });
    expect(parseGameData(files).errors).toContain(
      `monsters.json: [${list.length - 1}] mochi_strawberry.id: duplicate id "mochi_strawberry"`,
    );
  });

  it('enforces skill kind rules', () => {
    const files = loadFiles();
    const skill = records(files, 'skills.json').find((s) => s['kind'] === 'active');
    if (skill === undefined) throw new Error('need an active skill');
    skill['kind'] = 'passive';
    const errors = parseGameData(files).errors;
    expect(errors.some((e) => e.endsWith('.cooldownSec: not allowed on a passive skill'))).toBe(
      true,
    );
  });

  it('enforces the card id convention', () => {
    const files = loadFiles();
    const card = records(files, 'cards.json')[0];
    if (card === undefined) throw new Error('need a card');
    card['id'] = 'something_else';
    expect(
      parseGameData(files).errors.some((e) => e.includes('card id must be "<monsterId>_card"')),
    ).toBe(true);
  });

  it('reports missing required files and unknown files', () => {
    const files = loadFiles();
    delete files['maps.json'];
    files['mystery.json'] = [];
    const { errors } = parseGameData(files);
    expect(errors).toContain('maps.json: missing required data file');
    expect(errors).toContain('mystery.json: unknown data file');
  });

  it('optional files may be absent', () => {
    const files = loadFiles();
    delete files['legendaries.json'];
    const { data, errors } = parseGameData(files);
    expect(errors).toEqual([]);
    expect(data?.legendaries.size).toBe(0);
  });
});

describe('effect DSL', () => {
  it('accepts valid effects', () => {
    const ok: unknown[] = [
      { kind: 'stat', stat: 'atk', op: 'mul', value: { base: 0.02, perLevel: 0.02 } },
      {
        kind: 'trigger',
        on: 'hit',
        chance: 0.1,
        action: { do: 'applyStatus', status: 'poison', stacks: 1 },
      },
      { kind: 'damageVs', filter: { race: ['undead'], element: 'dark' }, value: 0.2 },
      { kind: 'economy', stat: 'goldFind', value: 0.15 },
      { kind: 'modifySkill', skillId: 'heavy_slash', patch: { cooldownSec: 2 } },
      {
        kind: 'trigger',
        on: 'kill',
        chance: 1,
        action: {
          do: 'buff',
          id: 'stack',
          maxStacks: 5,
          durationSec: 3,
          target: 'self',
          effect: { kind: 'stat', stat: 'aps', op: 'mul', value: 0.05 },
        },
      },
    ];
    for (const e of ok) expect(Effect.safeParse(e).error).toBeUndefined();
  });

  it('rejects malformed effects', () => {
    const bad: unknown[] = [
      { kind: 'stat', stat: 'power', op: 'add', value: 1 },
      { kind: 'trigger', on: 'hit', chance: 1, action: { do: 'explode' } },
      { kind: 'damageVs', filter: {}, value: 0.1 },
      { kind: 'nope', value: 1 },
      { kind: 'stat', stat: 'atk', op: 'add', value: 1, extra: true },
      { kind: 'trigger', on: 'hpBelow', chance: 1, action: { do: 'extraLootRoll' } },
      {
        kind: 'trigger',
        on: 'hit',
        chance: 1,
        action: { do: 'damage', element: 'fire', multiplier: 1, target: 'aoe' },
      },
      {
        kind: 'trigger',
        on: 'hit',
        chance: 1,
        action: {
          do: 'buff',
          maxStacks: 3,
          durationSec: 1,
          target: 'self',
          effect: { kind: 'economy', stat: 'xpGain', value: 1 },
        },
      },
      { kind: 'modifySkill', patch: { notASkillField: 1 } },
      { kind: 'stat', stat: 'atk', op: 'add', value: 1, when: { hpBelow: 2 } },
    ];
    for (const e of bad) expect(Effect.safeParse(e).success, JSON.stringify(e)).toBe(false);
  });

  it('bad effects inside records are reported with their path', () => {
    const errors = errorsWithMonster({
      abilities: [{ kind: 'trigger', on: 'hit', chance: 1, action: { do: 'explode' } }],
    });
    expect(
      errors.some((e) =>
        e.startsWith('monsters.json: [0] mochi_strawberry.abilities[0].action.do:'),
      ),
    ).toBe(true);
  });
});

describe('M2 rules ported from schema_test.gd', () => {
  it('threshold passives may not change attributes; hpBelow must be in 0..1', () => {
    const r = AttributePassive.safeParse({
      id: 'bad',
      name: 'x',
      name_en: 'x',
      attribute: 'str',
      threshold: 100,
      effects: [{ kind: 'stat', stat: 'agi', op: 'add', value: 5 }],
    });
    expect(r.error?.issues.some((i) => i.message.includes('may not change attributes'))).toBe(true);
    const r2 = AttributePassive.safeParse({
      id: 'bad',
      name: 'x',
      name_en: 'x',
      attribute: 'str',
      threshold: 100,
      effects: [{ kind: 'stat', stat: 'atk', op: 'add', value: 5, when: { hpBelow: 2 } }],
    });
    expect(r2.error?.issues.some((i) => i.path.join('.') === 'effects.0.when.hpBelow')).toBe(true);
  });

  it('progression derived formulas reject bad classMod and attribute keys', () => {
    const base = loadFiles()['progression.json'] as Rec;
    const r = Progression.safeParse({
      ...base,
      derived: { maxHp: { vit: 12, classMod: 'nope' }, str: { base: 1 } },
    });
    const paths = r.error?.issues.map((i) => i.path.join('.')) ?? [];
    expect(paths).toContain('derived.maxHp.classMod');
    expect(r.error?.issues.some((i) => i.message.includes('"str"'))).toBe(true);
    expect(Progression.safeParse({ ...base, levelCap: 99.5 }).success).toBe(false);
  });

  it('loot rarities must be listed in order', () => {
    const files = loadFiles();
    const loot = files['loot.json'] as { rarities: unknown[] };
    loot.rarities.reverse();
    expect(
      parseGameData(files).errors.some((e) => e.startsWith('loot.json: $.rarities: must list')),
    ).toBe(true);
  });
});

function first(list: Rec[]): Rec {
  const r = list[0];
  if (r === undefined) throw new Error('empty list');
  return r;
}

describe('M1 verification follow-ups', () => {
  const errorsWith = (edit: (files: Record<string, unknown>) => void): string[] => {
    const files = loadFiles();
    edit(files);
    return parseGameData(files).errors;
  };

  it('rejects trigger chance outside [0, 1]', () => {
    expect(
      Effect.safeParse({ kind: 'trigger', on: 'hit', chance: 5, action: { do: 'extraLootRoll' } })
        .success,
    ).toBe(false);
    expect(
      Effect.safeParse({ kind: 'trigger', on: 'hit', chance: -1, action: { do: 'extraLootRoll' } })
        .success,
    ).toBe(false);
  });

  it('rejects an empty or untargeted modifySkill', () => {
    const errs = errorsWith((f) => {
      const c = first(records(f, 'cards.json'));
      c['effects'] = [
        { kind: 'modifySkill', patch: { cooldownSec: 1 } },
        { kind: 'modifySkill', tag: 'fire', patch: {} },
      ];
    }).join('\n');
    expect(errs).toContain('modifySkill needs skillId or tag');
    expect(errs).toContain('modifySkill patch is empty');
  });

  it('checks summon targets inside card effects', () => {
    const errs = errorsWith((f) => {
      const c = records(f, 'cards.json').find((x) => x['id'] === 'great_mochi_card') as Rec;
      (first(c['effects'] as Rec[])['action'] as Rec)['summonId'] = 'nobody';
    });
    expect(errs.join('\n')).toContain("unknown monster 'nobody'");
  });

  it('checks modifySkill skill ids', () => {
    const errs = errorsWith((f) => {
      const c = first(records(f, 'cards.json'));
      c['effects'] = [{ kind: 'modifySkill', skillId: 'no_skill', patch: { cooldownSec: 1 } }];
    });
    expect(errs.join('\n')).toContain("unknown skill 'no_skill'");
  });

  it('rejects a monster pointing at another monster card', () => {
    const errs = errorsWith((f) => {
      const m = records(f, 'monsters.json').find((x) => x['id'] === 'mochi_matcha') as Rec;
      m['cardId'] = 'mochi_strawberry_card';
    });
    expect(errs.join('\n')).toContain("belongs to 'mochi_strawberry'");
  });

  it('rejects shell spawns, all-zero weights and self prerequisites', () => {
    const errs = errorsWith((f) => {
      const shell = records(f, 'monsters.json').find((x) => x['shell'] === true) as Rec;
      const map = first(records(f, 'maps.json'));
      const spawns = map['spawns'] as Rec[];
      spawns.forEach((s) => (s['weight'] = 0));
      spawns.push({ monsterId: shell['id'], weight: 0 });
      const sk = first(records(f, 'skills.json'));
      sk['requires'] = [{ skillId: sk['id'], level: 1 }];
    }).join('\n');
    expect(errs).toContain('is a shell');
    expect(errs).toContain('all spawn weights are 0');
    expect(errs).toContain('skill requires itself');
  });
});
