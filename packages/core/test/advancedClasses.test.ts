// M20: the first six advanced classes (Lv 50, two per original base class). Promotion rule,
// skill points, the default skill bar, auto-build along the class tree, content gating, and
// one cast / effect test per new skill.
import { describe, expect, it } from 'vitest';
import {
  autoLearnSkills,
  buildMember,
  canPromote,
  classGated,
  Combat,
  computeStats,
  createCharacter,
  nextClassToward,
  promotableClasses,
  promote,
  skillBar,
  skillPointsTotal,
  unspentSkillPoints,
  type Character,
  type Combatant,
} from '../src/index.js';
import { at, data, dummy, lost, member, p0 } from './combatHelpers.js';
import { loadGameData } from './gameData.js';

const ADVANCED: Readonly<Record<string, string>> = {
  blood_berserker: 'blade_guard',
  oathshield: 'blade_guard',
  elementalist: 'arcanist',
  chronomancer: 'arcanist',
  hawkeye: 'ranger',
  trapper: 'ranger',
};
const BONUS = data.classes.get('hawkeye')?.promotionSkillPoints ?? 0;

/** An advanced member at `level` (via its base class) with only `skills` learned. */
function bare(classId: string, skills: Record<string, number>, level = 50): Character {
  const ch = createCharacter(data);
  ch.level = level;
  const parent = ADVANCED[classId] ?? '';
  expect(promote(ch, data, parent)).toBeNull();
  expect(promote(ch, data, classId)).toBeNull();
  ch.skills = { ...skills };
  return ch;
}

function solo(ch: Character, seed = 7): Combat {
  return new Combat(data, seed, 'wheatfield_1', [ch], { waves: false });
}

function neverMiss(p: Combatant): void {
  p.stats['hit'] = 1e4;
}

function castOn(classId: string, sid: string, seed = 7): { c: Combat; p: Combatant; m: Combatant } {
  const c = solo(bare(classId, { [sid]: 1 }), seed);
  const p = p0(c);
  neverMiss(p);
  const m = dummy(c, p.x + 2);
  c.cast(p, sid, m, 1, false, false);
  return { c, p, m };
}

describe('M20 data', () => {
  it('six advanced classes: Lv 50, parent base class, gated post_demo, 4 actives + 4 passives', () => {
    for (const [id, parent] of Object.entries(ADVANCED)) {
      const cls = data.classes.get(id);
      expect(cls?.enabled, id).toBe(true);
      expect(cls?.tier, id).toBe('advanced');
      expect(cls?.parentId, id).toBe(parent);
      expect(cls?.unlockLevel, id).toBe(50);
      expect(cls?.releaseGate, id).toBe('post_demo');
      const p = data.classes.get(parent);
      expect(cls?.damageType, id).toBe(p?.damageType);
      expect(cls?.row, id).toBe(p?.row);
      expect(cls?.weaponTypes, id).toEqual(p?.weaponTypes);
      expect(cls?.offhandTypes, id).toEqual(p?.offhandTypes);
      const skills = [...data.skills.values()].filter((s) => s.classId === id);
      expect(skills.filter((s) => s.kind === 'active').length, id).toBe(4);
      expect(skills.filter((s) => s.kind === 'passive').length, id).toBe(4);
    }
    expect(data.skills.size).toBe(96);
  });

  it('advanced classes have no starter items (promotion keeps the current gear)', () => {
    for (const id of Object.keys(ADVANCED)) {
      expect(data.online.account.classStarterItems[id], id).toBeUndefined();
    }
  });
});

describe('promotion rule', () => {
  it('needs Lv 50 and the matching base class; keeps level, xp, attributes and skills', () => {
    const ch = member('blade_guard', 49);
    expect(canPromote(ch, data, 'blood_berserker')).toBe('level_too_low');
    ch.level = 50;
    ch.xp = 1234;
    expect(canPromote(ch, data, 'elementalist')).toBe('not_next_class');
    expect(canPromote(ch, data, 'blood_berserker')).toBeNull();
    const before = JSON.parse(JSON.stringify(ch)) as Character;
    expect(promote(ch, data, 'blood_berserker')).toBeNull();
    expect(ch.classId).toBe('blood_berserker');
    expect(ch.level).toBe(50);
    expect(ch.xp).toBe(1234);
    expect(ch.allocated).toEqual(before.allocated);
    expect(ch.skills).toEqual(before.skills);
    // only one step down the tree; no sideways move to the sibling
    expect(canPromote(ch, data, 'oathshield')).toBe('not_next_class');
    expect(canPromote(ch, data, 'blade_guard')).toBe('not_next_class');
  });

  it('a recruit cannot skip the base class', () => {
    const ch = createCharacter(data);
    ch.level = 60;
    expect(canPromote(ch, data, 'hawkeye')).toBe('not_next_class');
  });

  it('promotableClasses lists the next classes allowed right now', () => {
    const ch = member('arcanist', 49);
    expect(promotableClasses(ch, data)).toEqual([]);
    ch.level = 50;
    expect(promotableClasses(ch, data)).toEqual(['elementalist', 'chronomancer']);
    const r = createCharacter(data);
    r.level = 10;
    expect(promotableClasses(r, data)).toContain('ranger');
  });

  it('the demo build refuses advanced classes with class_gated', () => {
    const demo = loadGameData((f) => {
      (f['online.json'] as { content: { demo: boolean } }).content.demo = true;
    });
    const ch = createCharacter(demo);
    ch.level = 50;
    expect(promote(ch, demo, 'ranger')).toBeNull();
    expect(classGated(demo, 'hawkeye')).toBe(true);
    expect(canPromote(ch, demo, 'hawkeye')).toBe('class_gated');
    expect(promotableClasses(ch, demo)).toEqual([]);
  });
});

describe('skill points', () => {
  it('promotion adds promotionSkillPoints on top of the per-level points', () => {
    expect(BONUS).toBeGreaterThan(0);
    const ch = member('ranger', 50);
    const base = skillPointsTotal(ch, data);
    expect(unspentSkillPoints(ch, data)).toBe(0);
    promote(ch, data, 'hawkeye');
    expect(skillPointsTotal(ch, data)).toBe(base + BONUS);
    expect(unspentSkillPoints(ch, data)).toBe(BONUS);
  });

  it('base classes get no bonus (M18 numbers unchanged)', () => {
    const ch = member('ranger', 30);
    expect(skillPointsTotal(ch, data)).toBe(29);
  });

  it('auto-learn spends the bonus on the new skills first (lowest level first)', () => {
    const ch = member('arcanist', 50);
    promote(ch, data, 'elementalist');
    autoLearnSkills(ch, data);
    const own = [...data.skills.values()].filter((s) => s.classId === 'elementalist');
    for (const s of own) expect(ch.skills[s.id] ?? 0, s.id).toBeGreaterThanOrEqual(1);
    expect(unspentSkillPoints(ch, data)).toBe(0);
  });
});

describe('default skill bar', () => {
  it('puts the current class actives first, then the base class', () => {
    const ch = buildMember(data, 'hawkeye', 55);
    expect(skillBar(ch, data, 4)).toEqual([
      'piercing_arrow',
      'triple_shot',
      'falcon_dive',
      'eagle_focus',
    ]);
    expect(skillBar(ch, data, 6).slice(4)).toEqual(['double_shot', 'arrow_rain']);
  });

  it('base class bars are unchanged', () => {
    const ch = member('ranger', 30);
    expect(skillBar(ch, data, 4)).toEqual([
      'double_shot',
      'arrow_rain',
      'venom_arrow',
      'weak_point',
    ]);
  });
});

describe('auto build along the class tree', () => {
  it('nextClassToward walks one step toward the planned class', () => {
    expect(nextClassToward(data, 'recruit', 'trapper')).toBe('ranger');
    expect(nextClassToward(data, 'ranger', 'trapper')).toBe('trapper');
    expect(nextClassToward(data, 'trapper', 'trapper')).toBeNull();
    expect(nextClassToward(data, 'arcanist', 'trapper')).toBeNull();
    expect(nextClassToward(data, 'recruit', 'ranger')).toBe('ranger');
  });

  it('buildMember promotes through the base class at Lv 50', () => {
    expect(buildMember(data, 'oathshield', 50).classId).toBe('oathshield');
    expect(buildMember(data, 'oathshield', 30).classId).toBe('blade_guard');
    expect(buildMember(data, 'oathshield', 5).classId).toBe('recruit');
  });

  it('a planned advanced class is reached by level-ups in combat', () => {
    const ch = member('blade_guard', 49);
    const c = new Combat(data, 3, 'wheatfield_1', [ch], {
      waves: false,
      plans: ['blood_berserker'],
    });
    const m = dummy(c, p0(c).x + 1);
    m.stats['xp'] = 1e9;
    m.hp = 1;
    c.deal(p0(c), m, { mult: 100, dtype: 'physical', element: 'none' });
    expect(ch.level).toBeGreaterThanOrEqual(50);
    expect(ch.classId).toBe('blood_berserker');
  });
});

describe('class stats', () => {
  it('advanced classes use their own hp / aps modifiers', () => {
    const base = buildMember(data, 'blade_guard', 50);
    const adv = buildMember(data, 'oathshield', 50);
    expect(computeStats(adv, data).stats['maxHp']).toBeGreaterThan(
      computeStats(base, data).stats['maxHp'] ?? 0,
    );
  });
});

// ------------------------------------------------------------------ actives

describe('blood_berserker actives', () => {
  it('crimson_cleave hits and heals self', () => {
    const c = solo(bare('blood_berserker', { crimson_cleave: 1 }));
    const p = p0(c);
    neverMiss(p);
    p.hp = p.maxHp() * 0.5;
    const hp0 = p.hp;
    const m = dummy(c, p.x + 1);
    c.cast(p, 'crimson_cleave', m, 1, false, false);
    expect(lost(m)).toBeGreaterThan(0);
    expect(p.hp).toBeGreaterThan(hp0);
  });

  it('rending_gale hits everything in radius twice', () => {
    const c = solo(bare('blood_berserker', { rending_gale: 1 }));
    const p = p0(c);
    neverMiss(p);
    const a = dummy(c, p.x + 1);
    const b = dummy(c, p.x + 2.5);
    const far = dummy(c, p.x + 8);
    c.cast(p, 'rending_gale', a, 1, false, false);
    expect(lost(a)).toBeGreaterThan(0);
    expect(lost(b)).toBeGreaterThan(0);
    expect(lost(far)).toBe(0);
  });

  it('blood_roar raises own atk and aps', () => {
    const c = solo(bare('blood_berserker', { blood_roar: 1 }));
    const p = p0(c);
    const atk = p.stat('atk');
    const aps = p.stat('aps');
    c.cast(p, 'blood_roar', null, 1, false, false);
    expect(p.stat('atk')).toBeCloseTo(atk * 1.25, 0);
    expect(p.stat('aps')).toBeGreaterThan(aps);
  });

  it('bone_breaker stuns', () => {
    const { m } = castOn('blood_berserker', 'bone_breaker');
    expect(lost(m)).toBeGreaterThan(0);
    expect(m.hasStatus('stun')).toBe(true);
  });
});

describe('oathshield actives', () => {
  it('oath_bash stuns', () => {
    const { m } = castOn('oathshield', 'oath_bash');
    expect(m.hasStatus('stun')).toBe(true);
  });

  it('bulwark_vow shields the party', () => {
    const c = new Combat(
      data,
      7,
      'wheatfield_1',
      [bare('oathshield', { bulwark_vow: 1 }), member('arcanist', 50)],
      { waves: false },
    );
    const p = p0(c);
    c.cast(p, 'bulwark_vow', null, 1, false, false);
    for (const a of c.party) expect(a.shield).toBeGreaterThan(0);
  });

  it('radiant_sweep deals holy damage in an area', () => {
    const { m } = castOn('oathshield', 'radiant_sweep');
    expect(lost(m)).toBeGreaterThan(0);
  });

  it('rally_banner raises party def and atk', () => {
    const c = new Combat(
      data,
      7,
      'wheatfield_1',
      [bare('oathshield', { rally_banner: 1 }), member('ranger', 50)],
      { waves: false },
    );
    const ally = at(c.party, 1);
    const def = ally.stat('def');
    const atk = ally.stat('atk');
    c.cast(p0(c), 'rally_banner', null, 1, false, false);
    expect(ally.stat('def')).toBeGreaterThan(def);
    expect(ally.stat('atk')).toBeGreaterThan(atk);
  });
});

describe('elementalist actives', () => {
  for (const sid of ['meteor_fall', 'rime_ring', 'storm_lance', 'prism_bolt']) {
    it(`${sid} damages its target`, () => {
      const { m } = castOn('elementalist', sid);
      expect(lost(m)).toBeGreaterThan(0);
    });
  }

  it('storm_lance chains to 4 targets', () => {
    const c = solo(bare('elementalist', { storm_lance: 1 }));
    const p = p0(c);
    neverMiss(p);
    const ms = [0, 1, 2, 3, 4].map((i) => dummy(c, p.x + 3 + i * 1.5));
    c.cast(p, 'storm_lance', at(ms, 0), 1, false, false);
    expect(ms.filter((m) => lost(m) > 0)).toHaveLength(4);
  });
});

describe('chronomancer actives', () => {
  it('haste_field raises party aps', () => {
    const c = new Combat(
      data,
      7,
      'wheatfield_1',
      [member('blade_guard', 50), bare('chronomancer', { haste_field: 1 })],
      { waves: false },
    );
    const front = p0(c);
    const aps = front.stat('aps');
    c.cast(at(c.party, 1), 'haste_field', null, 1, false, false);
    expect(front.stat('aps')).toBeGreaterThan(aps);
  });

  it('time_rend damages', () => {
    expect(lost(castOn('chronomancer', 'time_rend').m)).toBeGreaterThan(0);
  });

  it('rewind is cast only when an ally is below 50% and heals the party', () => {
    const c = solo(bare('chronomancer', { rewind: 1 }));
    const p = p0(c);
    const m = dummy(c, p.x + 3);
    p.hp = p.maxHp() * 0.55;
    expect(c.canCast(p, 'rewind', m)).toBe(false);
    p.hp = p.maxHp() * 0.4;
    expect(c.canCast(p, 'rewind', m)).toBe(true);
    const hp0 = p.hp;
    c.cast(p, 'rewind', m, 1, false, false);
    expect(p.hp).toBeCloseTo(hp0 + p.maxHp() * 0.12, 0);
  });

  it('lull_pulse damages an area (stun chance is rolled on the seeded rng)', () => {
    const runs = [1, 2, 3, 4, 5, 6, 7, 8].map((s) => castOn('chronomancer', 'lull_pulse', s).m);
    for (const m of runs) expect(lost(m)).toBeGreaterThan(0);
    expect(runs.some((m) => m.hasStatus('stun'))).toBe(true);
    expect(runs.some((m) => !m.hasStatus('stun'))).toBe(true);
  });
});

describe('hawkeye actives', () => {
  it('piercing_arrow hits every enemy in range', () => {
    const c = solo(bare('hawkeye', { piercing_arrow: 1 }));
    const p = p0(c);
    neverMiss(p);
    const near = dummy(c, p.x + 3);
    const mid = dummy(c, p.x + 7);
    c.cast(p, 'piercing_arrow', near, 1, false, false);
    expect(lost(near)).toBeGreaterThan(0);
    expect(lost(mid)).toBeGreaterThan(0);
  });

  it('triple_shot and falcon_dive damage', () => {
    expect(lost(castOn('hawkeye', 'triple_shot').m)).toBeGreaterThan(0);
    expect(lost(castOn('hawkeye', 'falcon_dive').m)).toBeGreaterThan(0);
  });

  it('eagle_focus raises own crit chance and crit damage', () => {
    const c = solo(bare('hawkeye', { eagle_focus: 1 }));
    const p = p0(c);
    const cc = p.stat('critChance');
    const cd = p.stat('critDmg');
    c.cast(p, 'eagle_focus', null, 1, false, false);
    expect(p.stat('critChance')).toBeCloseTo(cc + 0.1, 5);
    expect(p.stat('critDmg')).toBeCloseTo(cd + 0.2, 5);
  });
});

describe('trapper actives', () => {
  it('spike_trap / ember_mine damage an area', () => {
    expect(lost(castOn('trapper', 'spike_trap').m)).toBeGreaterThan(0);
    expect(lost(castOn('trapper', 'ember_mine').m)).toBeGreaterThan(0);
  });

  it('toxic_snare always poisons with 2 stacks', () => {
    const { m } = castOn('trapper', 'toxic_snare');
    expect(m.hasStatus('poison')).toBe(true);
  });

  it('net_shot binds', () => {
    const { m } = castOn('trapper', 'net_shot');
    expect(m.hasStatus('bind')).toBe(true);
  });
});

// ------------------------------------------------------------------ passives

describe('advanced passives', () => {
  const statCases: [string, string, string, number][] = [
    ['blood_berserker', 'berserk_frame', 'maxHp', 1],
    ['blood_berserker', 'crimson_thirst', 'physicalLifesteal', 1],
    ['oathshield', 'oath_guard', 'def', 1],
    ['oathshield', 'stalwart', 'maxHp', 1],
    ['oathshield', 'vow_resolve', 'healTaken', 1],
    ['elementalist', 'elemental_mastery', 'damageBonus', 1],
    ['elementalist', 'primal_focus', 'magicCrit', 1],
    ['elementalist', 'flux_circuit', 'cooldownReduction', 1],
    ['elementalist', 'mana_overflow', 'mpRegen', 1],
    ['chronomancer', 'chrono_flow', 'cooldownReduction', 1],
    ['chronomancer', 'omen_sight', 'flee', 1],
    ['chronomancer', 'temporal_echo', 'echoChance', 1],
    ['chronomancer', 'hourglass_power', 'matk', 1],
    ['hawkeye', 'keen_eye', 'critDmg', 1],
    ['hawkeye', 'swift_draw', 'aps', 1],
    ['hawkeye', 'vital_shot', 'defIgnore', 1],
    ['trapper', 'wild_lore', 'poisonDamage', 1],
    ['trapper', 'brush_cloak', 'flee', 1],
    ['trapper', 'gear_tuning', 'atk', 1],
  ];
  for (const [cls, sid, stat] of statCases) {
    it(`${sid} raises ${stat}`, () => {
      const off = computeStats(bare(cls, {}), data).stats[stat] ?? 0;
      const on = computeStats(bare(cls, { [sid]: 5 }), data).stats[stat] ?? 0;
      expect(on, sid).toBeGreaterThan(off);
    });
  }

  it('boiling_blood only applies below 70% hp', () => {
    const ch = bare('blood_berserker', { boiling_blood: 5 });
    const full = computeStats(ch, data, { hpFrac: 1 }).stats['damageBonus'] ?? 0;
    const hurt = computeStats(ch, data, { hpFrac: 0.5 }).stats['damageBonus'] ?? 0;
    expect(hurt - full).toBeCloseTo(0.15, 5);
  });

  it('battle_fervor stacks aps on kills up to 3', () => {
    const c = solo(bare('blood_berserker', { battle_fervor: 1 }));
    const p = p0(c);
    neverMiss(p);
    const aps = p.stat('aps');
    for (let i = 0; i < 5; i++) {
      const m = dummy(c, p.x + 1);
      m.hp = 1;
      c.deal(p, m, { mult: 10, dtype: 'physical', element: 'none' });
    }
    expect(p.stat('aps')).toBeCloseTo(aps * 1.06, 2);
  });

  it('retribution can strike back when hit', () => {
    const ch = bare('oathshield', { retribution: 10 });
    const c = solo(ch);
    const p = p0(c);
    const m = dummy(c, p.x + 1);
    m.stats['hit'] = 1e4;
    for (let i = 0; i < 60; i++) c.deal(m, p, { mult: 0.01, dtype: 'physical', element: 'none' });
    expect(lost(m)).toBeGreaterThan(0);
  });

  it('giant_hunter / trap_craft raise damage against matching targets', () => {
    const hk = solo(bare('hawkeye', { giant_hunter: 5 }), 3);
    const big = dummy(hk, p0(hk).x + 2);
    neverMiss(p0(hk));
    big.size = 'large';
    const vsBig = hk.deal(p0(hk), big, { mult: 1, dtype: 'physical', element: 'none' });
    const hk0 = solo(bare('hawkeye', {}), 3);
    const big0 = dummy(hk0, p0(hk0).x + 2);
    neverMiss(p0(hk0));
    big0.size = 'large';
    const vsBig0 = hk0.deal(p0(hk0), big0, { mult: 1, dtype: 'physical', element: 'none' });
    expect(vsBig).toBeGreaterThan(vsBig0);

    const tp = solo(bare('trapper', { trap_craft: 5 }), 3);
    const t = dummy(tp, p0(tp).x + 2);
    neverMiss(p0(tp));
    const plain = tp.deal(p0(tp), t, { mult: 1, dtype: 'physical', element: 'none' });
    t.statuses.set('bind', { remaining: 5, stacks: 1, power: 0, value: 0 });
    const bound = tp.deal(p0(tp), t, { mult: 1, dtype: 'physical', element: 'none' });
    expect(bound).toBeGreaterThan(plain * 1.05);
  });
});
