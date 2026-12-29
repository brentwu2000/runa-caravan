// Hand-calculated checks of GDD 2.2 derived stats, add-then-mul ordering, threshold
// passives (GDD 2.3), gear refine rules, gold cards and effect collection.
import { describe, expect, it } from 'vitest';
import {
  type Character,
  type Effect,
  collectEffects,
  computeStats,
  createCharacter,
  displayStats,
  gearBase,
  itemDisplayStats,
  itemStats,
  promote,
  scaleEffect,
  setRunes,
  valueAt,
} from '../src/index.js';
import { loadGameData } from './gameData.js';

const data = loadGameData();

/**
 * blade_guard Lv 10 (hpMod 1.4, mpMod 0.7, baseAps 1.0):
 * str 25, agi 15, vit 20, int 5, dex 5, luk 5.
 * Weapon atk 50 refine +2; body def 20 mdef 4 refine +1.
 */
function guard(): Character {
  const ch = createCharacter(data);
  ch.level = 10;
  expect(promote(ch, data, 'blade_guard')).toBeNull();
  ch.allocated.str = 20;
  ch.allocated.agi = 10;
  ch.allocated.vit = 15;
  ch.equipment.weapon = { slot: 'weapon', atk: 50, matk: 0, refine: 2 };
  ch.equipment.body = { slot: 'body', def: 20, mdef: 4, refine: 1 };
  return ch;
}

const stat = (s: Record<string, number>, k: string): number => s[k] ?? NaN;

describe('derived formulas (GDD 2.2)', () => {
  it('match hand calculation', () => {
    const s = computeStats(guard(), data).stats;
    // (100 + 20*12 + 10*20) * 1.4 = 540 * 1.4 = 756
    expect(stat(s, 'maxHp')).toBeCloseTo(756, 6);
    // (30 + 5*6 + 10*4) * 0.7 = 100 * 0.7 = 70
    expect(stat(s, 'maxMp')).toBeCloseTo(70, 6);
    // 50 * (1 + 2*0.04) + 25*2 + 5*0.5 = 54 + 50 + 2.5 = 106.5
    expect(stat(s, 'atk')).toBeCloseTo(106.5, 6);
    // 0 + 5*3 + 5*0.3 = 16.5
    expect(stat(s, 'matk')).toBeCloseTo(16.5, 6);
    // 20 * (1 + 1*0.03) + 20*1 = 20.6 + 20 = 40.6
    expect(stat(s, 'def')).toBeCloseTo(40.6, 6);
    // 4 (mdef not refined) + 5*0.5 = 6.5
    expect(stat(s, 'mdef')).toBeCloseTo(6.5, 6);
    // (1 + 15*0.01) * 1.0 = 1.15
    expect(stat(s, 'aps')).toBeCloseTo(1.15, 6);
    // 80 + 5 + 10 = 95
    expect(stat(s, 'hit')).toBeCloseTo(95, 6);
    // 50 + 15 + 10 = 75
    expect(stat(s, 'flee')).toBeCloseTo(75, 6);
    // 5*0.003 + 5*0.001 = 0.02
    expect(stat(s, 'critChance')).toBeCloseTo(0.02, 6);
    // base 1.5
    expect(stat(s, 'critDmg')).toBeCloseTo(1.5, 6);
    // 1 + 5*0.05 = 1.25
    expect(stat(s, 'mpRegen')).toBeCloseTo(1.25, 6);
    // no formula -> 0
    expect(stat(s, 'damageBonus')).toBe(0);
    expect(stat(s, 'res_fire')).toBe(0);
  });

  it('applies bonus terms, aps mul and matk refine', () => {
    const ch = createCharacter(data);
    ch.level = 10;
    expect(promote(ch, data, 'arcanist')).toBeNull();
    ch.equipment.weapon = {
      slot: 'weapon',
      atk: 0,
      matk: 100,
      refine: 5,
      effects: [
        { kind: 'stat', stat: 'aps', op: 'mul', value: 0.2 },
        { kind: 'stat', stat: 'critChance', op: 'add', value: 0.05 },
        { kind: 'stat', stat: 'critDmg', op: 'add', value: 0.3 },
      ],
    };
    const s = computeStats(ch, data).stats;
    // (1 + 5*0.01) * 0.7 * (1 + 0.2) = 0.735 * 1.2 = 0.882
    expect(stat(s, 'aps')).toBeCloseTo(0.882, 6);
    // 5*0.003 + 5*0.001 + 0.05 = 0.07
    expect(stat(s, 'critChance')).toBeCloseTo(0.07, 6);
    // 1.5 + 0.3 = 1.8
    expect(stat(s, 'critDmg')).toBeCloseTo(1.8, 6);
    // 100 * (1 + 5*0.04) + 5*3 + 5*0.3 = 120 + 15 + 1.5 = 136.5
    expect(stat(s, 'matk')).toBeCloseTo(136.5, 6);
    // (100 + 5*12 + 10*20) * 0.8 = 360 * 0.8 = 288
    expect(stat(s, 'maxHp')).toBeCloseTo(288, 6);
    // (30 + 5*6 + 10*4) * 1.5 = 150
    expect(stat(s, 'maxMp')).toBeCloseTo(150, 6);
  });

  it('caps critChance at 0.75', () => {
    const ch = createCharacter(data);
    ch.level = 100;
    ch.allocated.luk = 295; // luk 300: 300*0.003 + 5*0.001 = 0.905 -> 0.75
    expect(stat(computeStats(ch, data).stats, 'critChance')).toBeCloseTo(0.75, 6);
  });

  it('caps aps at 5 and converts overflow to flee via agi_100', () => {
    const ch = createCharacter(data);
    ch.level = 100;
    ch.classId = 'ranger';
    ch.allocated.agi = 495; // agi 500
    const r = computeStats(ch, data);
    expect(r.passives).toContain('agi_100');
    // raw (1 + 500*0.01) * 1.2 = 7.2 -> capped 5
    expect(stat(r.stats, 'aps')).toBeCloseTo(5, 6);
    // 50 + 500 + 100 = 650, plus (7.2 - 5) * 10 = 22 -> 672
    expect(stat(r.stats, 'flee')).toBeCloseTo(672, 6);
  });
});

describe('add before mul', () => {
  it('derived stat: (base + Σadd) × (1 + Σmul)', () => {
    const ch = guard();
    ch.equipment.head = {
      slot: 'head',
      def: 0,
      effects: [
        { kind: 'stat', stat: 'maxHp', op: 'mul', value: 0.1 },
        { kind: 'stat', stat: 'maxHp', op: 'add', value: 44 },
      ],
      cards: [{ id: 'mochi_strawberry_card' }], // maxHp mul 0.08, luk add 2
    };
    const r = computeStats(ch, data);
    // (756 + 44) * (1 + 0.1 + 0.08) = 800 * 1.18 = 944, not 756 * 1.18 + 44 = 936.08
    expect(stat(r.stats, 'maxHp')).toBeCloseTo(944, 6);
    // 5 + 2 = 7
    expect(r.attributes.luk).toBe(7);
  });

  it('attribute: floor((base + Σadd) × (1 + Σmul))', () => {
    const ch = guard();
    ch.equipment.ring = {
      slot: 'ring',
      effects: [
        { kind: 'stat', stat: 'str', op: 'mul', value: 0.1 },
        { kind: 'stat', stat: 'str', op: 'add', value: 5 },
      ],
    };
    const r = computeStats(ch, data);
    // floor((25 + 5) * 1.1) = floor(33.000000000000004) = 33, not floor(25 * 1.1 + 5) = 32
    expect(r.attributes.str).toBe(33);
    // 54 + 33*2 + 5*0.5 = 122.5
    expect(stat(r.stats, 'atk')).toBeCloseTo(122.5, 6);
  });

  it('floors attributes after the multiplier', () => {
    const ch = guard();
    ch.equipment.ring = {
      slot: 'ring',
      effects: [{ kind: 'stat', stat: 'dex', op: 'mul', value: 0.5 }],
    };
    // floor(5 * 1.5) = floor(7.5) = 7
    expect(computeStats(ch, data).attributes.dex).toBe(7);
  });
});

describe('passive skills and buffs', () => {
  it('passive skill Scaling uses its learned level', () => {
    const ch = guard();
    ch.skills['sword_mastery'] = 3; // atk mul 0.02 + 0.02 * (3 - 1) = 0.06
    // 106.5 * 1.06 = 112.89
    expect(stat(computeStats(ch, data).stats, 'atk')).toBeCloseTo(112.89, 6);
  });

  it('buff effects stack with passives in the mul term', () => {
    const ch = guard();
    ch.skills['sword_mastery'] = 1; // atk mul 0.02
    ch.buffs.push({
      effect: { kind: 'stat', stat: 'atk', op: 'mul', value: { base: 0.2, perLevel: 0.02 } },
      level: 6, // 0.2 + 0.02 * 5 = 0.3
      source: 'war_cry',
      remainingSec: 5,
    });
    // 106.5 * (1 + 0.02 + 0.3) = 106.5 * 1.32 = 140.58
    expect(stat(computeStats(ch, data).stats, 'atk')).toBeCloseTo(140.58, 6);
  });
});

describe('threshold passives (GDD 2.3)', () => {
  it('unlock at exactly 100, not 99', () => {
    const ch = guard();
    ch.level = 100;
    ch.allocated.str = 94; // str 99
    let r = computeStats(ch, data);
    expect(r.passives).not.toContain('str_100');
    expect(stat(r.stats, 'basicDoubleChance')).toBe(0);
    ch.allocated.str = 95; // str 100
    r = computeStats(ch, data);
    expect(r.passives).toContain('str_100');
    expect(stat(r.stats, 'basicDoubleChance')).toBeCloseTo(0.15, 6);
  });

  it('count equipment attribute bonuses', () => {
    const ch = guard();
    ch.level = 100;
    ch.allocated.str = 90; // str 95
    expect(computeStats(ch, data).passives).not.toContain('str_100');
    ch.equipment.ring = {
      slot: 'ring',
      effects: [{ kind: 'stat', stat: 'str', op: 'add', value: 5 }],
    };
    expect(computeStats(ch, data).passives).toContain('str_100');
  });

  it('are included in the returned effect set', () => {
    const ch = createCharacter(data);
    ch.level = 100;
    ch.allocated.int = 95;
    const r = computeStats(ch, data);
    expect(r.passives).toEqual(['int_100']);
    expect(r.effects.stats.map((e) => e.source)).toContain('threshold:int_100');
    expect(stat(r.stats, 'cooldownReduction')).toBeCloseTo(0.1, 6);
  });

  it('when.hpBelow applies only while hpFrac < threshold', () => {
    const ch = createCharacter(data);
    ch.level = 100;
    ch.allocated.vit = 95; // vit 100 -> vit_100 (hpRegenPct +0.03 when hpBelow 0.3)
    expect(stat(computeStats(ch, data, { hpFrac: 0.2 }).stats, 'hpRegenPct')).toBeCloseTo(0.03, 6);
    expect(stat(computeStats(ch, data, { hpFrac: 0.3 }).stats, 'hpRegenPct')).toBe(0);
    expect(stat(computeStats(ch, data, { hpFrac: 0.5 }).stats, 'hpRegenPct')).toBe(0);
    expect(stat(computeStats(ch, data).stats, 'hpRegenPct')).toBe(0); // default hpFrac 1
  });
});

describe('item and member display stats', () => {
  it('itemStats = one item of gearBase; display copy drops zeros and rounds to 0.1', () => {
    const staff = { slot: 'weapon' as const, baseId: 'staff_10', refine: 1 };
    expect(itemStats(data, staff).matk).toBeCloseTo(35.36, 6);
    expect(itemDisplayStats(data, staff)).toEqual({ atk: 10.4, matk: 35.4 });
    const body = { slot: 'body' as const, def: 20, mdef: 4, refine: 1 };
    const ch = createCharacter(data);
    ch.equipment.body = body;
    expect(itemStats(data, body)).toEqual(gearBase(ch, data));
  });

  it('displayStats rounds computeStats (ints; aps / crit to 0.01)', () => {
    const ch = guard();
    const full = computeStats(ch, data).stats;
    const d = displayStats(ch, data);
    expect(d.maxHp).toBe(Math.round(stat(full, 'maxHp')));
    expect(d.atk).toBe(Math.round(stat(full, 'atk')));
    expect(d.aps).toBe(Math.round(stat(full, 'aps') * 100) / 100);
    expect(Object.keys(d)).toEqual([
      'maxHp',
      'maxMp',
      'atk',
      'matk',
      'def',
      'mdef',
      'aps',
      'hit',
      'flee',
      'critChance',
      'critDmg',
      'healPower',
      'poisonDamage',
      'summonDamage',
    ]);
  });
});

describe('gearBase refine rules', () => {
  it('weapon refines atk/matk; other slots refine def only; mdef never', () => {
    const ch = createCharacter(data);
    ch.equipment.weapon = { slot: 'weapon', atk: 100, matk: 50, def: 10, mdef: 10, refine: 5 };
    ch.equipment.offhand = { slot: 'offhand', atk: 20, matk: 30, def: 40, mdef: 6, refine: 10 };
    ch.equipment.head = { slot: 'head', def: 10, mdef: 5, refine: 4 };
    const g = gearBase(ch, data);
    // atk: 100 * (1 + 5*0.04) + 20 = 120 + 20 = 140
    expect(g.atk).toBeCloseTo(140, 6);
    // matk: 50 * 1.2 + 30 = 60 + 30 = 90
    expect(g.matk).toBeCloseTo(90, 6);
    // def: 10 (weapon, unrefined) + 40 * (1 + 10*0.03) + 10 * (1 + 4*0.03) = 10 + 52 + 11.2 = 73.2
    expect(g.def).toBeCloseTo(73.2, 6);
    // mdef: 10 + 6 + 5 = 21
    expect(g.mdef).toBeCloseTo(21, 6);
  });

  it('falls back to the base item values', () => {
    const ch = createCharacter(data);
    ch.equipment.weapon = { slot: 'weapon', baseId: 'staff_10', refine: 1 }; // atk 10, matk 34
    ch.equipment.body = { slot: 'body', baseId: 'body_12', def: 20 }; // own def wins; mdef 8.2
    const g = gearBase(ch, data);
    // 10 * 1.04 = 10.4; 34 * 1.04 = 35.36
    expect(g.atk).toBeCloseTo(10.4, 6);
    expect(g.matk).toBeCloseTo(35.36, 6);
    expect(g.def).toBeCloseTo(20, 6);
    expect(g.mdef).toBeCloseTo(8.2, 6);
  });
});

describe('soul cards', () => {
  it('gold card scales positive values by goldMultiplier 1.5', () => {
    const ch = guard();
    ch.equipment.head = { slot: 'head', cards: [{ id: 'mochi_strawberry_card', gold: true }] };
    const r = computeStats(ch, data);
    // maxHp mul 0.08 * 1.5 = 0.12: 756 * 1.12 = 846.72
    expect(stat(r.stats, 'maxHp')).toBeCloseTo(846.72, 6);
    // luk add 2 * 1.5 = 3: 5 + 3 = 8
    expect(r.attributes.luk).toBe(8);
  });

  it('scaleEffect leaves penalties alone and caps chance at 1', () => {
    const m = 1.5;
    const penalty: Effect = { kind: 'stat', stat: 'flee', op: 'add', value: -5 };
    expect(scaleEffect(penalty, m)).toEqual(penalty);
    const scaled: Effect = {
      kind: 'stat',
      stat: 'atk',
      op: 'mul',
      value: { base: 0.02, perLevel: 0.02 },
    };
    const s = scaleEffect(scaled, m);
    expect(s.kind === 'stat' && typeof s.value === 'object' ? s.value.base : NaN).toBeCloseTo(
      0.03,
      9,
    );
    const trig: Effect = {
      kind: 'trigger',
      on: 'hit',
      chance: 0.8,
      action: { do: 'damage', element: 'fire', multiplier: 2, target: 'self_target' },
    };
    expect(scaleEffect(trig, m)).toEqual({
      kind: 'trigger',
      on: 'hit',
      chance: 1, // min(1, 0.8 * 1.5)
      action: { do: 'damage', element: 'fire', multiplier: 3, target: 'self_target' },
    });
    // the source data is not mutated
    expect(trig.chance).toBe(0.8);
  });
});

describe('collectEffects', () => {
  it('groups effects by kind and source', () => {
    const ch = guard();
    ch.level = 20;
    ch.skills['counter_stance'] = 2;
    ch.skills['heavy_slash'] = 1;
    ch.equipment.head = {
      slot: 'head',
      cards: [{ id: 'mochi_strawberry_card' }],
      effects: [{ kind: 'economy', stat: 'goldFind', value: 0.2 }],
    };
    ch.buffs.push({
      effect: { kind: 'stat', stat: 'atk', op: 'mul', value: 0.2 },
      level: 1,
      source: 'war_cry',
      remainingSec: 5,
    });
    ch.bonusEffects.push({ kind: 'economy', stat: 'cardFind', value: 0.05 });
    expect(setRunes(ch, data, 'heavy_slash', ['split'])).toBeNull();
    const e = collectEffects(ch, data);
    expect(e.triggers.map((x) => x.source)).toEqual(['skill:counter_stance']); // actives excluded
    expect(e.triggers[0]?.level).toBe(2);
    expect(e.stats.map((x) => x.source)).toEqual([
      'card:mochi_strawberry_card',
      'card:mochi_strawberry_card',
      'buff:war_cry',
    ]);
    expect(e.economy.map((x) => x.source)).toEqual(['item:head', 'book']);
    expect(e.skillRunes['heavy_slash']?.map((r) => r.id)).toEqual(['split']);
    expect(computeStats(ch, data).economy).toEqual({ goldFind: 0.2, cardFind: 0.05 });
  });

  it('valueAt resolves Scaling as base + perLevel × (lv − 1)', () => {
    expect(valueAt(0.5, 7)).toBe(0.5);
    expect(valueAt({ base: 0.02, perLevel: 0.02 }, 1)).toBeCloseTo(0.02, 9);
    // 0.02 + 0.02 * 9 = 0.2
    expect(valueAt({ base: 0.02, perLevel: 0.02 }, 10)).toBeCloseTo(0.2, 9);
    expect(valueAt({ base: 3 }, 10)).toBe(3);
  });
});

describe('M2 verification follow-ups', () => {
  it('floors attributes without floating-point loss (100 × 1.15 = 115)', () => {
    const data = loadGameData();
    const ch = createCharacter(data);
    ch.level = 100;
    ch.allocated.str = 95; // 5 + 95 = 100
    ch.equipment.amulet = {
      slot: 'amulet',
      effects: [{ kind: 'stat', stat: 'str', op: 'mul', value: 0.15 }],
    };
    expect(computeStats(ch, data).attributes.str).toBe(115);
  });

  it('clamps negative stats and attributes to 0', () => {
    const data = loadGameData();
    const ch = createCharacter(data);
    ch.equipment.amulet = {
      slot: 'amulet',
      effects: [
        { kind: 'stat', stat: 'maxHp', op: 'mul', value: -2 },
        { kind: 'stat', stat: 'str', op: 'mul', value: -2 },
      ],
    };
    const r = computeStats(ch, data);
    expect(r.stats['maxHp']).toBe(0);
    expect(r.attributes.str).toBe(0);
  });
});
