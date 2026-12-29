// Leveling, attribute allocation, auto-allocation, promotion, skill points and
// prerequisites, runes and resets (GDD 2.1, 2.4, 3.1, 4.1, 4.4).
import { describe, expect, it } from 'vitest';
import {
  addXp,
  allocateAttribute,
  autoAllocateAttributes,
  autoLearnSkills,
  baseAttribute,
  classChain,
  cloneCharacter,
  Combat,
  computeStats,
  createCharacter,
  learnSkill,
  promote,
  resetAttributes,
  resetSkills,
  setAutoCast,
  setRunes,
  skillBar,
  skillLevel,
  unspentAttributePoints,
  unspentSkillPoints,
  xpToNext,
} from '../src/index.js';
import { loadGameData } from './gameData.js';

const data = loadGameData();

describe('new character', () => {
  it('starts as the starter class at level 1', () => {
    const ch = createCharacter(data);
    expect(ch.classId).toBe('recruit');
    expect(ch.level).toBe(1);
    expect(ch.xp).toBe(0);
    expect(baseAttribute(ch, data, 'str')).toBe(5);
    expect(unspentAttributePoints(ch, data)).toBe(0);
    expect(unspentSkillPoints(ch, data)).toBe(0);
  });

  it('is JSON-serializable and clones deeply', () => {
    const ch = createCharacter(data);
    ch.equipment.weapon = { slot: 'weapon', atk: 5, cards: [{ id: 'mochi_strawberry_card' }] };
    expect(JSON.parse(JSON.stringify(ch))).toEqual(ch);
    const copy = cloneCharacter(ch);
    copy.allocated.str = 3;
    copy.equipment.weapon?.cards?.push({ id: 'x' });
    expect(ch.allocated.str).toBe(0);
    expect(ch.equipment.weapon.cards).toHaveLength(1);
  });
});

describe('xp curve and leveling (GDD 2.4)', () => {
  // M13 balance: progression.json xpCurve 50 × lv^2.2 -> 11 × lv^3.0 (DECISIONS)
  it('xpToNext = floor(11 × lv^3.0)', () => {
    expect(xpToNext(data, 1)).toBe(11); // 11 * 1
    expect(xpToNext(data, 2)).toBe(88); // 11 * 8
    expect(xpToNext(data, 10)).toBe(11000); // 11 * 1000
  });

  it('levels up as many times as the xp covers', () => {
    const ch = createCharacter(data);
    expect(addXp(ch, data, 10)).toBe(0);
    expect(ch.xp).toBe(10);
    // 10 + 94 = 104 -> -11 (Lv 2) = 93 -> -88 (Lv 3) = 5
    expect(addXp(ch, data, 1 + 88 + 5)).toBe(2);
    expect(ch.level).toBe(3);
    expect(ch.xp).toBe(5);
    expect(unspentAttributePoints(ch, data)).toBe(10); // (3 - 1) * 5
    expect(unspentSkillPoints(ch, data)).toBe(2); // max(0, 3 - 2 + 1) * 1
  });

  it('ignores non-positive xp', () => {
    const ch = createCharacter(data);
    expect(addXp(ch, data, 0)).toBe(0);
    expect(addXp(ch, data, -10)).toBe(0);
    expect(ch.xp).toBe(0);
  });

  it('stops at the level cap with xp 0', () => {
    const ch = createCharacter(data);
    ch.level = 99;
    expect(addXp(ch, data, 999_999_999)).toBe(1);
    expect(ch.level).toBe(100);
    expect(ch.xp).toBe(0);
    expect(addXp(ch, data, 1000)).toBe(0);
    expect(ch.xp).toBe(0);
  });
});

describe('attribute allocation (GDD 2.1)', () => {
  it('validates and spends points', () => {
    const ch = createCharacter(data);
    ch.level = 3; // 10 points
    expect(allocateAttribute(ch, data, 'str', 11)).toBe('not_enough_points');
    expect(allocateAttribute(ch, data, 'foo', 1)).toBe('unknown_attribute');
    expect(allocateAttribute(ch, data, 'str', 0)).toBe('invalid_amount');
    expect(allocateAttribute(ch, data, 'str', 1.5)).toBe('invalid_amount');
    expect(allocateAttribute(ch, data, 'str', 4)).toBeNull();
    expect(allocateAttribute(ch, data, 'luk')).toBeNull();
    expect(baseAttribute(ch, data, 'str')).toBe(9);
    expect(baseAttribute(ch, data, 'luk')).toBe(6);
    expect(unspentAttributePoints(ch, data)).toBe(5);
    resetAttributes(ch);
    expect(unspentAttributePoints(ch, data)).toBe(10);
    expect(baseAttribute(ch, data, 'str')).toBe(5);
  });

  it('auto-allocates by class ratios', () => {
    const ch = createCharacter(data);
    ch.classId = 'blade_guard'; // str .5, vit .3, agi .1, dex .1
    ch.level = 3;
    expect(autoAllocateAttributes(ch, data)).toBe(10);
    expect(ch.allocated).toEqual({ str: 5, agi: 1, vit: 3, int: 0, dex: 1, luk: 0 });
    ch.level = 21; // 100 points in total
    expect(autoAllocateAttributes(ch, data)).toBe(90);
    expect(ch.allocated).toEqual({ str: 50, agi: 10, vit: 30, int: 0, dex: 10, luk: 0 });
    expect(unspentAttributePoints(ch, data)).toBe(0);
    expect(autoAllocateAttributes(ch, data)).toBe(0);
  });

  it('auto-allocation keeps manual points and tops up the rest', () => {
    const ch = createCharacter(data);
    ch.classId = 'arcanist'; // int .6, dex .25, vit .15
    ch.level = 5; // 20 points
    expect(allocateAttribute(ch, data, 'int', 12)).toBeNull();
    expect(autoAllocateAttributes(ch, data)).toBe(8);
    expect(ch.allocated.int).toBe(12);
    expect(ch.allocated.dex + ch.allocated.vit).toBe(8);
    expect(ch.allocated.dex).toBe(5); // target 0.25 * 20 = 5
    expect(ch.allocated.vit).toBe(3); // target 0.15 * 20 = 3
  });
});

describe('promotion (GDD 3.1)', () => {
  it('requires the next class, unlock level and an enabled class', () => {
    const ch = createCharacter(data);
    ch.level = 9;
    expect(promote(ch, data, 'blade_guard')).toBe('level_too_low');
    ch.level = 10;
    const closed = loadGameData((f) => {
      const cls = f['classes.json'] as { id: string; enabled: boolean }[];
      for (const c of cls) if (c.id === 'cleric') c.enabled = false;
    });
    expect(promote(ch, closed, 'cleric')).toBe('class_disabled');
    expect(promote(ch, data, 'no_such')).toBe('unknown_class');
    expect(promote(ch, data, 'recruit')).toBe('not_next_class');
    expect(promote(ch, data, 'blade_guard')).toBeNull();
    expect(ch.classId).toBe('blade_guard');
    expect(promote(ch, data, 'arcanist')).toBe('not_next_class');
    expect(classChain(ch, data)).toEqual(['blade_guard', 'recruit']);
  });
});

describe('skills (GDD 2.4, 4.1)', () => {
  it('checks class, points and max level; points earned before promotion carry over', () => {
    const ch = createCharacter(data);
    ch.level = 10;
    expect(learnSkill(ch, data, 'heavy_slash')).toBe('wrong_class');
    expect(promote(ch, data, 'blade_guard')).toBeNull();
    expect(unspentSkillPoints(ch, data)).toBe(9); // max(0, 10 - 2 + 1)
    expect(learnSkill(ch, data, 'fireball')).toBe('wrong_class');
    expect(learnSkill(ch, data, 'nope')).toBe('unknown_skill');
    for (let i = 0; i < 9; i++) expect(learnSkill(ch, data, 'heavy_slash')).toBeNull();
    expect(learnSkill(ch, data, 'heavy_slash')).toBe('not_enough_points');
    ch.level = 11;
    expect(learnSkill(ch, data, 'heavy_slash')).toBeNull();
    ch.level = 12;
    expect(learnSkill(ch, data, 'heavy_slash')).toBe('max_level');
    expect(skillLevel(ch, 'heavy_slash')).toBe(10);
    expect(unspentSkillPoints(ch, data)).toBe(1);
  });

  it('checks prerequisites', () => {
    // Real data has no prerequisites yet: whirlwind requires heavy_slash Lv 3 here.
    const fixture = loadGameData((files) => {
      const skills = files['skills.json'] as Record<string, unknown>[];
      const ww = skills.find((s) => s['id'] === 'whirlwind');
      if (ww === undefined) throw new Error('whirlwind missing');
      ww['requires'] = [{ skillId: 'heavy_slash', level: 3 }];
    });
    const ch = createCharacter(fixture);
    ch.level = 20;
    expect(promote(ch, fixture, 'blade_guard')).toBeNull();
    expect(learnSkill(ch, fixture, 'whirlwind')).toBe('requires_not_met');
    learnSkill(ch, fixture, 'heavy_slash');
    learnSkill(ch, fixture, 'heavy_slash');
    expect(learnSkill(ch, fixture, 'whirlwind')).toBe('requires_not_met');
    learnSkill(ch, fixture, 'heavy_slash');
    expect(learnSkill(ch, fixture, 'whirlwind')).toBeNull();
  });

  it('auto-learns the lowest-level learnable skill and builds the skill bar', () => {
    const ch = createCharacter(data);
    ch.level = 18; // 17 points, 8 blade_guard skills
    expect(promote(ch, data, 'blade_guard')).toBeNull();
    expect(autoLearnSkills(ch, data)).toBe(17);
    expect(unspentSkillPoints(ch, data)).toBe(0);
    // 17 = 8 × 2 + 1: every skill Lv 2, the first in data order Lv 3
    expect(skillLevel(ch, 'heavy_slash')).toBe(3);
    expect(skillLevel(ch, 'counter_stance')).toBe(2);
    expect(skillBar(ch, data, 4)).toEqual(['heavy_slash', 'whirlwind', 'war_cry', 'shield_bash']);
    expect(skillBar(ch, data, 2)).toEqual(['heavy_slash', 'whirlwind']);
  });

  it('honours a player auto-cast order and validates it (GDD 4.2)', () => {
    const ch = createCharacter(data);
    ch.level = 18;
    expect(promote(ch, data, 'blade_guard')).toBeNull();
    expect(learnSkill(ch, data, 'heavy_slash')).toBeNull();
    expect(learnSkill(ch, data, 'whirlwind')).toBeNull();
    expect(learnSkill(ch, data, 'war_cry')).toBeNull();
    expect(learnSkill(ch, data, 'sword_mastery')).toBeNull();
    expect(skillBar(ch, data, 4)).toEqual(['heavy_slash', 'whirlwind', 'war_cry']);
    expect(setAutoCast(ch, data, ['war_cry', 'heavy_slash'], 4)).toBeNull();
    expect(ch.autoCast).toEqual(['war_cry', 'heavy_slash']);
    // only the listed skills, in that order (whirlwind left off the bar)
    expect(skillBar(ch, data, 4)).toEqual(['war_cry', 'heavy_slash']);
    expect(skillBar(ch, data, 1)).toEqual(['war_cry']);
    // rejected orders leave the current one untouched
    expect(setAutoCast(ch, data, ['nope'], 4)).toBe('unknown_skill');
    expect(setAutoCast(ch, data, ['fireball'], 4)).toBe('wrong_class');
    expect(setAutoCast(ch, data, ['sword_mastery'], 4)).toBe('not_active_skill');
    expect(setAutoCast(ch, data, ['shield_bash'], 4)).toBe('skill_not_learned');
    expect(setAutoCast(ch, data, ['war_cry', 'war_cry'], 4)).toBe('duplicate_skill');
    expect(setAutoCast(ch, data, ['war_cry', 'heavy_slash', 'whirlwind'], 2)).toBe(
      'too_many_skills',
    );
    expect(ch.autoCast).toEqual(['war_cry', 'heavy_slash']);
    // a skill that is no longer learned drops off the bar; [] restores the default
    ch.skills['war_cry'] = 0;
    expect(skillBar(ch, data, 4)).toEqual(['heavy_slash']);
    expect(setAutoCast(ch, data, [], 4)).toBeNull();
    expect(ch.autoCast).toBeUndefined();
    expect(skillBar(ch, data, 4)).toEqual(['heavy_slash', 'whirlwind']);
    expect(setAutoCast(ch, data, ['whirlwind'], 4)).toBeNull();
    resetSkills(ch);
    expect(ch.autoCast).toBeUndefined();
  });

  it('combat uses the player auto-cast order for the skill bar', () => {
    const ch = createCharacter(data);
    ch.level = 18;
    promote(ch, data, 'blade_guard');
    autoLearnSkills(ch, data);
    expect(setAutoCast(ch, data, ['shield_bash', 'heavy_slash'], 4)).toBeNull();
    const c = new Combat(data, 1, 'wheatfield_1', [ch], { waves: false });
    expect(c.party[0]?.skillBar).toEqual(['shield_bash', 'heavy_slash']);
  });

  it('validates runes', () => {
    const ch = createCharacter(data);
    ch.level = 20;
    expect(promote(ch, data, 'arcanist')).toBeNull();
    expect(setRunes(ch, data, 'fireball', ['split'])).toBe('skill_not_learned');
    learnSkill(ch, data, 'fireball'); // aoe
    learnSkill(ch, data, 'ice_spike'); // single
    learnSkill(ch, data, 'meditation');
    expect(setRunes(ch, data, 'meditation', ['split'])).toBe('not_active_skill');
    expect(setRunes(ch, data, 'nope', [])).toBe('unknown_skill');
    expect(setRunes(ch, data, 'fireball', ['nope'])).toBe('unknown_rune');
    expect(setRunes(ch, data, 'fireball', ['split'])).toBe('rune_not_applicable');
    expect(setRunes(ch, data, 'fireball', ['spread', 'split'])).toBe('runes_exclusive');
    expect(setRunes(ch, data, 'fireball', ['delay', 'echo', 'leech'])).toBe('too_many_runes');
    expect(setRunes(ch, data, 'fireball', ['echo', 'echo'])).toBe('duplicate_rune');
    expect(setRunes(ch, data, 'fireball', ['spread', 'convert_ice'])).toBeNull();
    expect(setRunes(ch, data, 'ice_spike', ['split'])).toBeNull();
    expect(ch.skillRunes['fireball']).toEqual(['spread', 'convert_ice']);
  });

  it('reset returns every point and unslots runes', () => {
    const ch = createCharacter(data);
    ch.level = 12;
    expect(promote(ch, data, 'ranger')).toBeNull();
    expect(autoLearnSkills(ch, data)).toBe(11);
    expect(setRunes(ch, data, 'double_shot', ['echo'])).toBeNull();
    resetSkills(ch);
    expect(unspentSkillPoints(ch, data)).toBe(11);
    expect(ch.skills).toEqual({});
    expect(ch.skillRunes).toEqual({});
  });
});

describe('M2 verification follow-ups (character)', () => {
  it('ignores NaN / infinite xp and floors fractions', () => {
    const data = loadGameData();
    const ch = createCharacter(data);
    expect(addXp(ch, data, Number.NaN)).toBe(0);
    expect(addXp(ch, data, Infinity)).toBe(0);
    addXp(ch, data, 8.9); // below xpToNext(1) = 11
    expect(ch.xp).toBe(8);
  });

  it('treats a missing allocated attribute as 0 and a negative bar limit as empty', () => {
    const data = loadGameData();
    const ch = createCharacter(data);
    delete (ch.allocated as Partial<Record<string, number>>)['vit'];
    expect(Number.isNaN(computeStats(ch, data).stats['maxHp'])).toBe(false);
    expect(skillBar(ch, data, -1)).toEqual([]);
  });
});
