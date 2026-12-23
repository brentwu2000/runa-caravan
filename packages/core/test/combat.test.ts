// M3 combat: damage formula, element chart, hit chance, reactions (GDD 5.4), statuses,
// runes, triggers, threat, death / revive and stuck reasons (GDD 5.5), events, hooks.
// Ported from archive/godot-m5 tests/combat_test.gd plus TS-only cases.
import { describe, expect, it } from 'vitest';
import {
  Combat,
  computeMonsterStats,
  elementMod,
  hitChance,
  MAX_EVENTS,
  mergeRuneMods,
  mitigation,
  setRunes,
  skillLevel,
  type Combatant,
  type Effect,
  type Rune,
} from '../src/index.js';
import {
  arena,
  at,
  cfg,
  data,
  dummy,
  eventTypes,
  hit,
  lost,
  member,
  p0,
  reactions,
} from './combatHelpers.js';

function monster(id: string) {
  const m = data.monsters.get(id);
  if (m === undefined) throw new Error(`no monster ${id}`);
  return m;
}

function rune(id: string): Rune {
  const r = data.runes.get(id);
  if (r === undefined) throw new Error(`no rune ${id}`);
  return r;
}

// ---------------------------------------------------------------- formula

describe('damage formula (GDD 5.2, 5.3, 6.2)', () => {
  it('follows the element chart', () => {
    expect(elementMod(cfg, 'fire', 'ice')).toBe(1.5);
    expect(elementMod(cfg, 'fire', 'water')).toBe(0.5);
    expect(elementMod(cfg, 'fire', 'fire')).toBe(0.75);
    expect(elementMod(cfg, 'fire', 'wind')).toBe(1);
    expect(elementMod(cfg, 'holy', 'holy')).toBe(0.25);
    expect(elementMod(cfg, 'poison', 'poison')).toBe(0);
    expect(elementMod(cfg, 'none', 'none')).toBe(1);
    expect(elementMod(cfg, 'holy', 'dark', 'undead')).toBe(2.25);
  });

  it('mitigates by def / (def + 500) and clamps hit chance', () => {
    expect(mitigation(cfg, 0)).toBe(1);
    expect(mitigation(cfg, 500)).toBeCloseTo(0.5, 6);
    expect(mitigation(cfg, -50)).toBe(1);
    expect(hitChance(cfg, 100, 100)).toBeCloseTo(0.8, 6);
    expect(hitChance(cfg, 100, 110)).toBeCloseTo(0.7, 6);
    expect(hitChance(cfg, 0, 500)).toBeCloseTo(0.3, 6);
    expect(hitChance(cfg, 500, 0)).toBeCloseTo(0.99, 6);
  });

  it('computes monster stats as GDD 6.2', () => {
    const s = computeMonsterStats(monster('great_mochi'), cfg, 'normal').stats;
    // M13 balance (combat.json monster: hp.coef 40 -> 25, atk 6 + 2.2/lv -> 3 + 1.2/lv,
    // tierMult.mvp.hp 25 -> 40): Lv 15 normal round(25 × 15^1.35) = 968 HP; atk
    // round(3 + 18) = 21; def 23 (22.5)
    expect(s['maxHp']).toBe(968);
    expect(s['atk']).toBe(21);
    expect(s['def']).toBe(23);
    expect(s['mdef']).toBe(15);
    expect(s['flee']).toBe(55);
    const mvp = computeMonsterStats(monster('great_mochi'), cfg).stats;
    expect(mvp['maxHp']).toBeGreaterThan(38695);
    expect(mvp['maxHp']).toBeLessThan(38705);
    expect(mvp['atk']).toBe(52.5);
    // def round(26 × 1.5) = 39, ability def +50%
    expect(computeMonsterStats(monster('bark_beetle'), cfg).stats['def']).toBeCloseTo(58.5, 6);
  });

  it('deals atk × multiplier × mitigation × (1 + damageBonus) within ±5%', () => {
    const c = arena('blade_guard');
    const src = p0(c);
    src.stats['hit'] = 1000;
    src.stats['critChance'] = 0;
    const m = dummy(c, 9);
    m.stats['def'] = 500;
    const dealt = c.deal(src, m, { mult: 2, dtype: 'physical', element: 'none' });
    const expected = src.stat('atk') * 2 * 0.5 * (1 + src.stat('damageBonus'));
    expect(dealt).toBeGreaterThanOrEqual(expected * 0.95 - 0.001);
    expect(dealt).toBeLessThanOrEqual(expected * 1.05 + 0.001);
  });

  it('misses physical attacks by hit chance, never magic ones', () => {
    const c = arena('blade_guard');
    const src = p0(c);
    src.stats['hit'] = -1000; // 30% floor
    const m = dummy(c, 9);
    let misses = 0;
    for (let i = 0; i < 400; i++) {
      if (c.deal(src, m, { mult: 1, dtype: 'physical', element: 'none' }) === 0) misses += 1;
    }
    expect(misses).toBeGreaterThan(240); // expected 280
    expect(misses).toBeLessThan(320);
    for (let i = 0; i < 50; i++) expect(hit(c, m, 'none')).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------- reactions

describe('reactions (GDD 5.4)', () => {
  it('steam_burst: burn + ice explodes in radius 2 for 1.5× this hit', () => {
    const c = arena();
    const a = dummy(c, 10);
    const near = dummy(c, 11.5);
    const far = dummy(c, 13);
    c.applyStatus(p0(c), a, 'burn', 1, -1, 0);
    const dealt = hit(c, a, 'ice');
    expect(reactions(c, 'steam_burst')).toBe(1);
    expect(a.hasStatus('burn')).toBe(false);
    expect(lost(near)).toBeCloseTo(dealt * 1.5, 2);
    expect(lost(a)).toBeCloseTo(dealt * 2.5, 2);
    expect(lost(far)).toBe(0);
  });

  it('shatter: freeze + lightning forces a crit', () => {
    const c = arena();
    p0(c).stats['critChance'] = 0;
    p0(c).stats['magicCrit'] = 0;
    const a = dummy(c, 10);
    c.applyStatus(p0(c), a, 'freeze', 1, -1, 0);
    c.drainEvents();
    hit(c, a, 'lightning');
    expect(reactions(c, 'shatter')).toBe(1);
    expect(a.hasStatus('freeze')).toBe(false);
    const types = eventTypes(c);
    expect(types).toContain('crit');
    expect(types).toContain('reaction');
    // without freeze: no reaction, no crit
    hit(c, a, 'lightning');
    expect(reactions(c, 'shatter')).toBe(1);
    expect(eventTypes(c)).not.toContain('crit');
  });

  it('toxic_ignite: poison + fire deals 8% of this hit per stack and clears poison', () => {
    const c = arena();
    const a = dummy(c, 10);
    c.applyStatus(p0(c), a, 'poison', 5, -1, 0);
    const dealt = hit(c, a, 'fire');
    expect(reactions(c, 'toxic_ignite')).toBe(1);
    expect(a.hasStatus('poison')).toBe(false);
    expect(lost(a)).toBeCloseTo(dealt * 1.4, 2);
  });

  it('conduct: shock + water jumps 50% of this hit to the 4 nearest others', () => {
    const c = arena();
    const a = dummy(c, 10);
    const others = [0, 1, 2, 3, 4].map((i) => dummy(c, 10.5 + 0.5 * i));
    c.applyStatus(p0(c), a, 'shock', 1, -1, 0);
    const dealt = hit(c, a, 'water');
    expect(reactions(c, 'conduct')).toBe(1);
    expect(a.hasStatus('shock')).toBe(false);
    for (let i = 0; i < 4; i++) expect(lost(at(others, i))).toBeCloseTo(dealt * 0.5, 2);
    expect(lost(at(others, 4))).toBe(0);
  });

  it('purify: curse + holy adds one more hit of the same damage', () => {
    const c = arena();
    const a = dummy(c, 10);
    c.applyStatus(p0(c), a, 'curse', 1, -1, 0);
    const dealt = hit(c, a, 'holy');
    expect(reactions(c, 'purify')).toBe(1);
    expect(a.hasStatus('curse')).toBe(false);
    expect(lost(a)).toBeCloseTo(dealt * 2, 2);
  });

  it('gale: bind + wind pulses 30% per second for 3 s and knocks back', () => {
    const c = arena();
    p0(c).disabledFor = 1e9;
    const a = dummy(c, 10);
    c.applyStatus(p0(c), a, 'bind', 1, -1, 0);
    const dealt = hit(c, a, 'wind');
    expect(reactions(c, 'gale')).toBe(1);
    expect(a.hasStatus('bind')).toBe(false);
    const afterHit = lost(a);
    c.runSeconds(3.05);
    const pulses = Math.round((lost(a) - afterHit) / (dealt * 0.3));
    expect(pulses).toBeGreaterThanOrEqual(2);
    expect(pulses).toBeLessThanOrEqual(3);
    expect(a.x).toBeGreaterThan(10);
  });

  it('needs the matching status', () => {
    const c = arena();
    const a = dummy(c, 10);
    c.applyStatus(p0(c), a, 'wet', 1, -1, 0);
    hit(c, a, 'fire');
    expect(c.totals.reactions).toEqual({});
    expect(a.hasStatus('wet')).toBe(true);
  });

  it('reactionEcho 1 fires the reaction twice', () => {
    const c = arena();
    p0(c).stats['reactionEcho'] = 1;
    const a = dummy(c, 10);
    c.applyStatus(p0(c), a, 'curse', 1, -1, 0);
    const dealt = hit(c, a, 'holy');
    expect(reactions(c, 'purify')).toBe(2);
    expect(lost(a)).toBeCloseTo(dealt * 3, 2);
  });
});

// ---------------------------------------------------------------- statuses

describe('statuses', () => {
  it('freeze: 3 stacks freeze for 1 s and reset the stacks', () => {
    const c = arena();
    const a = dummy(c, 10);
    a.disabledFor = 0;
    c.applyStatus(p0(c), a, 'freeze', 2, -1, 0);
    expect(a.disabledFor).toBe(0);
    c.applyStatus(p0(c), a, 'freeze', 1, -1, 0);
    expect(a.disabledFor).toBe(1);
    expect(a.statuses.get('freeze')?.stacks).toBe(0);
  });

  it('poison caps at 20 stacks and ticks 2% of the applier’s power per stack', () => {
    const c = arena();
    p0(c).disabledFor = 1e9;
    const a = dummy(c, 10);
    c.applyStatus(p0(c), a, 'poison', 25, -1, 0, 'magic');
    expect(a.statuses.get('poison')?.stacks).toBe(20);
    c.runSeconds(1);
    expect(lost(a)).toBeCloseTo(p0(c).stat('matk') * 0.4, 2);
  });

  it('burn ticks 10% and shock adds 10% damage taken', () => {
    const c = arena();
    p0(c).disabledFor = 1e9;
    const a = dummy(c, 10);
    c.applyStatus(p0(c), a, 'burn', 1, -1, 0, 'magic');
    c.applyStatus(p0(c), a, 'shock', 1, -1, 0);
    c.runSeconds(1);
    expect(lost(a)).toBeCloseTo(p0(c).stat('matk') * 0.1 * 1.1, 2);
  });

  it('expires after its duration', () => {
    const c = arena();
    p0(c).disabledFor = 1e9;
    const a = dummy(c, 10);
    c.applyStatus(p0(c), a, 'wet', 1, -1, 0);
    c.runSeconds(3.9);
    expect(a.hasStatus('wet')).toBe(true);
    c.runSeconds(0.2);
    expect(a.hasStatus('wet')).toBe(false);
  });

  it('curse halves healing', () => {
    const c = arena('blade_guard');
    const p = p0(c);
    p.hp = 1;
    c.heal(p, 100);
    expect(p.hp).toBeCloseTo(101, 6);
    c.applyStatus(null, p, 'curse', 1, -1, 0);
    c.heal(p, 100);
    expect(p.hp).toBeCloseTo(151, 6);
  });
});

// ---------------------------------------------------------------- death / stuck

describe('death, revive and stuck reasons (GDD 5.5)', () => {
  it('revives a member after 10 s at full hp', () => {
    const c = new Combat(
      data,
      3,
      'wheatfield_1',
      [member('blade_guard', 20), member('ranger', 20)],
      {
        waves: false,
      },
    );
    const m = dummy(c, 9);
    const r = at(c.party, 1);
    c.applyDamage(m, r, 1e6, 'none');
    expect(r.alive).toBe(false);
    expect(c.totals.deaths).toBe(1);
    c.runSeconds(9.9);
    expect(r.alive).toBe(false);
    c.runSeconds(0.2);
    expect(r.alive).toBe(true);
    expect(r.hp).toBe(r.maxHp());
  });

  it('wipe from full hp is burst_death and retreats to unlockAfter', () => {
    const c = new Combat(data, 3, 'wheatfield_2', [member('blade_guard', 20)]);
    const m = c.spawn('mochi_strawberry', 9);
    c.applyDamage(m, p0(c), 1e6, 'none');
    c.step();
    expect(c.lastStuckReason).toBe('burst_death');
    expect(c.totals.wipes).toBe(1);
    expect(c.mapId).toBe('wheatfield_1');
    expect(p0(c).alive).toBe(true);
  });

  it('wipe mostly from one element is resist_gap', () => {
    const c = new Combat(data, 3, 'wheatfield_1', [member('blade_guard', 20)], {
      retreatOnWipe: false,
    });
    const m = c.spawn('mochi_strawberry', 9);
    const p = p0(c);
    c.runSeconds(3);
    const chunk = p.maxHp() * 0.3;
    for (let i = 0; i < 3; i++) {
      c.applyDamage(m, p, chunk, 'earth');
      c.runSeconds(1);
    }
    c.applyDamage(m, p, 1e6, 'earth');
    c.step();
    expect(c.lastStuckReason).toBe('resist_gap');
    expect(c.mapId).toBe('wheatfield_1');
  });

  it('wipe without burst or element gap is low_damage', () => {
    const c = new Combat(data, 3, 'wheatfield_1', [member('blade_guard', 20)], {
      retreatOnWipe: false,
      waves: false,
    });
    const m = dummy(c, 30);
    const p = p0(c);
    c.runSeconds(3);
    c.applyDamage(m, p, p.maxHp() * 0.5, 'none');
    c.runSeconds(3);
    c.applyDamage(m, p, 1e6, 'none');
    c.step();
    expect(c.lastStuckReason).toBe('low_damage');
  });

  it('a boss alive past 120 s is low_damage', () => {
    const c = new Combat(data, 3, 'wheatfield_3', [member('blade_guard', 10)], {
      retreatOnWipe: false,
    });
    const boss = c.spawnBoss('windmill_keeper');
    boss.disabledFor = 1e9;
    boss.stats['maxHp'] = 1e9;
    boss.hp = 1e9;
    c.runSeconds(121);
    expect(c.lastStuckReason).toBe('low_damage');
    expect(c.totals.stuck['low_damage']).toBe(1);
  });

  it('clears the burst flag on revive', () => {
    const c = new Combat(data, 3, 'wheatfield_1', [member('blade_guard', 20)], {
      retreatOnWipe: false,
      waves: false,
    });
    const m = dummy(c, 30);
    const p = p0(c);
    c.applyDamage(m, p, 1e7, 'none');
    expect(p.burstDeath).toBe(true);
    c.runSeconds(10.5);
    expect(p.alive).toBe(true);
    expect(p.burstDeath).toBe(false);
  });

  it('summon kills do not advance boss progress or give rewards', () => {
    const c = new Combat(data, 3, 'wheatfield_cellar', [member('blade_guard', 20)], {
      waves: false,
    });
    const s = c.spawn('mini_mochi', 9);
    s.isSummon = true;
    c.applyDamage(p0(c), s, 1e7, 'none', 1);
    expect(c.progress).toBe(0);
    expect(c.totals.kills).toBe(0);
    expect(c.totals.lootRolls).toBe(0);
    expect(c.totals.summonKills).toBe(1);
  });
});

// ---------------------------------------------------------------- skills / runes

describe('skills and runes (GDD 4.2, 4.4)', () => {
  it('split hits 3 different targets', () => {
    const c = arena();
    const p = p0(c);
    const ch = p.character;
    if (ch === null) throw new Error('no character');
    expect(setRunes(ch, data, 'ice_spike', ['split'])).toBeNull();
    c.refreshMember(p);
    const ms = [10, 11, 12, 13].map((x) => dummy(c, x));
    c.cast(p, 'ice_spike', at(ms, 0), 1, false, true);
    expect(ms.filter((m) => lost(m) > 0)).toHaveLength(3);
  });

  it('split and spread are exclusive', () => {
    const ch = member('arcanist', 20);
    expect(setRunes(ch, data, 'ice_spike', ['split', 'spread'])).toBe('runes_exclusive');
    // a stored loadout that slipped past setRunes: the later rune is ignored
    const mods = mergeRuneMods([rune('split'), rune('spread')], 'single');
    expect(mods.projectiles).toBe(3);
    expect(mods.aoeRadiusAdd).toBe(0);
    expect(mods.multiplierScale).toBe(0.5);
    // not applicable to the skill's target: ignored
    expect(mergeRuneMods([rune('split')], 'aoe').projectiles).toBe(1);
  });

  it('a trigger rune stops auto-cast of that skill only', () => {
    const c = arena();
    const p = p0(c);
    const ch = p.character;
    if (ch === null) throw new Error('no character');
    expect(setRunes(ch, data, 'fireball', ['trigger'])).toBeNull();
    c.refreshMember(p);
    const m = dummy(c, 10);
    expect(c.canCast(p, 'fireball', m)).toBe(false);
    expect(c.canCast(p, 'ice_spike', m)).toBe(true);
  });

  it('a cast costs MP and starts the cooldown', () => {
    const c = arena();
    const p = p0(c);
    const m = dummy(c, 10);
    const mp = p.mp;
    const lv = skillLevel(p.character ?? member('arcanist', 1), 'fireball');
    c.cast(p, 'fireball', m, 1, false, false);
    expect(p.mp).toBeCloseTo(mp - (12 + (lv - 1)), 6);
    expect(p.cooldowns.get('fireball') ?? 0).toBeGreaterThan(0);
    expect(c.canCast(p, 'fireball', m)).toBe(false);
  });

  it('war_cry buffs party atk for 8 s', () => {
    const c = arena('blade_guard');
    const p = p0(c);
    const ch = p.character;
    if (ch === null) throw new Error('no character');
    const before = p.stat('atk');
    const m = dummy(c, 9);
    c.cast(p, 'war_cry', m, 1, false, true);
    const lv = skillLevel(ch, 'war_cry');
    const sm = skillLevel(ch, 'sword_mastery');
    const m0 = sm > 0 ? 0.02 * sm : 0;
    const buff = 0.2 + 0.02 * (lv - 1);
    expect(p.stat('atk')).toBeCloseTo((before / (1 + m0)) * (1 + m0 + buff), 2);
    p.disabledFor = 1e9; // no auto re-cast while waiting for expiry
    c.runSeconds(8.1);
    expect(p.stat('atk')).toBeCloseTo(before, 2);
  });

  it('delay, convert, spread and leech runes', () => {
    const c = arena();
    const p = p0(c);
    p.disabledFor = 1e9;
    const ch = p.character;
    if (ch === null) throw new Error('no character');
    expect(setRunes(ch, data, 'ice_spike', ['delay', 'convert_fire'])).toBeNull();
    expect(setRunes(ch, data, 'fireball', ['spread', 'leech'])).toBeNull();
    c.refreshMember(p);
    const a = dummy(c, 10);
    const b = dummy(c, 11.8); // outside fireball radius 1, inside 1 + 1
    c.drainEvents();
    c.cast(p, 'ice_spike', a, 1, false, true);
    const first = lost(a);
    const elements = c
      .drainEvents()
      .filter((e) => e.type === 'hit' || e.type === 'crit')
      .map((e) => e['element']);
    expect(elements).toEqual(['fire']);
    c.runSeconds(2.05);
    expect(lost(a)).toBeGreaterThan(first); // delayed second hit
    p.hp = p.maxHp() * 0.5;
    const hpBefore = p.hp;
    c.cast(p, 'fireball', a, 1, false, true);
    expect(lost(b)).toBeGreaterThan(0);
    expect(p.hp).toBeGreaterThan(hpBefore);
  });

  it('echo recasts for free about 15% of the time', () => {
    const c = arena();
    const p = p0(c);
    const ch = p.character;
    if (ch === null) throw new Error('no character');
    setRunes(ch, data, 'ice_spike', ['echo']);
    c.refreshMember(p);
    const a = dummy(c, 10);
    let casts = 0;
    for (let i = 0; i < 200; i++) {
      c.drainEvents();
      p.mp = p.maxMp();
      c.cast(p, 'ice_spike', a, 1, false, false);
      casts += c.drainEvents().filter((e) => e.type === 'skill_cast').length;
    }
    expect(casts).toBeGreaterThanOrEqual(210); // about 230
    expect(casts).toBeLessThanOrEqual(260);
  });

  it('a trigger rune casts when struck (20%)', () => {
    const c = arena();
    const p = p0(c);
    const ch = p.character;
    if (ch === null) throw new Error('no character');
    setRunes(ch, data, 'fireball', ['trigger']);
    c.refreshMember(p);
    const m = dummy(c, 9);
    let casts = 0;
    for (let i = 0; i < 100; i++) {
      c.drainEvents();
      p.mp = p.maxMp();
      p.cooldowns.set('fireball', 0);
      p.hp = p.maxHp();
      c.applyDamage(m, p, 1, 'none');
      casts += c
        .drainEvents()
        .filter((e) => e.type === 'skill_cast' && e['skill'] === 'fireball').length;
    }
    expect(casts).toBeGreaterThanOrEqual(8);
    expect(casts).toBeLessThanOrEqual(35);
  });
});

// ---------------------------------------------------------------- triggers

function withBonus(classId: string, effects: Effect[], opts = {}): Combat {
  const ch = member(classId, 20);
  ch.bonusEffects = effects;
  return new Combat(data, 7, 'wheatfield_1', [ch], { waves: false, ...opts });
}

function statusEvents(c: Combat, status: string): number {
  return c.drainEvents().filter((e) => e.type === 'status' && e['status'] === status).length;
}

describe('triggers (GDD 8)', () => {
  it('respects cooldownSec', () => {
    const c = withBonus('arcanist', [
      {
        kind: 'trigger',
        on: 'hit',
        chance: 1,
        cooldownSec: 5,
        action: { do: 'applyStatus', status: 'mark', value: 0.1, target: 'self_target' },
      },
    ]);
    p0(c).disabledFor = 1e9;
    const a = dummy(c, 10);
    c.drainEvents();
    hit(c, a, 'none');
    hit(c, a, 'none');
    expect(statusEvents(c, 'mark')).toBe(1);
    c.runSeconds(5.1);
    hit(c, a, 'none');
    expect(statusEvents(c, 'mark')).toBe(1);
  });

  it('respects everyN', () => {
    const c = withBonus('arcanist', [
      {
        kind: 'trigger',
        on: 'hit',
        chance: 1,
        everyN: 3,
        action: { do: 'applyStatus', status: 'mark', value: 0.1, target: 'self_target' },
      },
    ]);
    const a = dummy(c, 10);
    c.drainEvents();
    for (let i = 0; i < 7; i++) hit(c, a, 'none');
    expect(statusEvents(c, 'mark')).toBe(2);
  });

  it('checks when.attackKind / attackElement / targetStatus', () => {
    const c = withBonus('arcanist', [
      {
        kind: 'trigger',
        on: 'hit',
        chance: 1,
        when: { attackElement: 'ice', targetStatus: 'wet' },
        action: { do: 'applyStatus', status: 'mark', value: 0.1, target: 'self_target' },
      },
    ]);
    const a = dummy(c, 10);
    c.drainEvents();
    hit(c, a, 'ice'); // no wet yet
    expect(statusEvents(c, 'mark')).toBe(0);
    c.applyStatus(null, a, 'wet', 1, -1, 0);
    hit(c, a, 'fire');
    expect(statusEvents(c, 'mark')).toBe(0);
    hit(c, a, 'ice');
    expect(statusEvents(c, 'mark')).toBe(1);
  });

  it('stops nested trigger chains at MAX_TRIGGER_DEPTH', () => {
    // every kill blasts radius 1.1 around the victim: a row of 1-hp monsters would chain
    // forever; the chain stops after the 2nd nested action.
    const c = withBonus('arcanist', [
      {
        kind: 'trigger',
        on: 'kill',
        chance: 1,
        action: {
          do: 'damage',
          element: 'none',
          multiplier: 1,
          target: 'aoe',
          radius: 1.1,
          damageType: 'magic',
        },
      },
    ]);
    const row = [10, 11, 12, 13, 14, 15].map((x) => {
      const m = dummy(c, x);
      m.hp = 1;
      return m;
    });
    hit(c, at(row, 0), 'none');
    // direct kill + 2 nested trigger actions = 3 kills
    expect(row.map((m) => m.alive)).toEqual([false, false, false, true, true, true]);
    expect(c.totals.kills).toBe(3);
  });

  it('hpBelow summons once until hp recovers (great_mochi)', () => {
    const c = new Combat(data, 3, 'wheatfield_cellar', [member('blade_guard', 20)], {
      waves: false,
    });
    const boss = c.spawn('great_mochi', 30);
    c.applyDamage(p0(c), boss, boss.maxHp() * 0.6, 'none', 1);
    expect(c.monsters).toHaveLength(9);
    c.applyDamage(p0(c), boss, 1, 'none', 1);
    expect(c.monsters).toHaveLength(9);
  });

  it('hpBelow honours cooldownSec (hel_queen_card heal)', () => {
    const effects = data.cards.get('hel_queen_card')?.effects ?? [];
    expect(effects.some((e) => e.kind === 'trigger' && e.cooldownSec === 30)).toBe(true);
    const c = withBonus('blade_guard', [...effects]);
    const me = p0(c);
    // drop hp to 30% and return how much was healed back
    const healed = (): number => {
      c.applyDamage(null, me, me.hp - me.maxHp() * 0.3, 'none', 1);
      return me.hp - me.maxHp() * 0.3;
    };
    // first crossing heals 25% max hp
    expect(healed()).toBeCloseTo(me.maxHp() * 0.25, 0);
    me.hp = me.maxHp();
    c.applyDamage(null, me, 1, 'none', 1); // back above: re-armed
    // second crossing inside the cooldown does not heal
    expect(healed()).toBeCloseTo(0, 0);
    c.runSeconds(31);
    me.hp = me.maxHp() * 0.9;
    expect(healed()).toBeCloseTo(me.maxHp() * 0.25, 0);
  });

  it('a hel_queen_card holder still dies to sustained damage', () => {
    const c = withBonus('blade_guard', [...(data.cards.get('hel_queen_card')?.effects ?? [])]);
    const me = p0(c);
    dummy(c, 40); // an enemy on the field: no out-of-combat rest regen
    let heals = 0;
    let died = false;
    // 15% max hp per second (checked right after each hit: the party revives later)
    for (let s = 0; s < 60 && !died; s++) {
      const before = me.hp;
      c.applyDamage(null, me, me.maxHp() * 0.15, 'none', 1);
      if (me.hp > before) heals += 1;
      died = !me.alive;
      c.runSeconds(1);
    }
    expect(died).toBe(true);
    expect(heals).toBeLessThanOrEqual(1);
  });

  it('enemyDeath with targetStatus (frost_bloom shape) blasts around a frozen victim', () => {
    const c = withBonus('arcanist', [
      {
        kind: 'trigger',
        on: 'enemyDeath',
        chance: 1,
        when: { targetStatus: 'freeze' },
        action: {
          do: 'damage',
          element: 'ice',
          multiplier: 1,
          target: 'aoe',
          radius: 2,
          damageType: 'magic',
        },
      },
    ]);
    const a = dummy(c, 10);
    const b = dummy(c, 11);
    c.applyStatus(null, a, 'freeze', 1, -1, 0);
    c.applyDamage(null, a, 1e8, 'none', 1);
    expect(a.alive).toBe(false);
    expect(lost(b)).toBeGreaterThan(0);
  });

  it('stacking buffs (windmill_heart shape) stack to maxStacks and removeBuff clears', () => {
    const c = withBonus('blade_guard', [
      {
        kind: 'trigger',
        on: 'tick',
        chance: 1,
        action: {
          do: 'buff',
          id: 'spin',
          maxStacks: 3,
          effect: { kind: 'stat', stat: 'aps', op: 'mul', value: 0.1 },
          durationSec: 3600,
          target: 'self',
        },
      },
      { kind: 'trigger', on: 'struck', chance: 1, action: { do: 'removeBuff', id: 'spin' } },
    ]);
    const p = p0(c);
    p.disabledFor = 1e9;
    const base = p.stat('aps');
    c.runSeconds(5);
    expect(p.buffs).toHaveLength(1);
    expect(p.buffs[0]?.stacks).toBe(3);
    expect(p.stat('aps')).toBeGreaterThan(base);
    const m = dummy(c, 30);
    c.applyDamage(m, p, 1, 'none');
    expect(p.buffs).toHaveLength(0);
    expect(p.stat('aps')).toBeCloseTo(base, 6);
  });

  it('a party summon (crown_of_mochi shape) joins the allies, not the monsters', () => {
    const c = withBonus('arcanist', [
      {
        kind: 'trigger',
        on: 'kill',
        chance: 1,
        action: { do: 'summon', summonId: 'mini_mochi', durationSec: 10, count: 1 },
      },
    ]);
    const a = dummy(c, 10);
    a.hp = 1;
    hit(c, a, 'none');
    expect(c.allies).toHaveLength(1);
    expect(c.allies[0]?.side).toBe('party');
    expect(c.monsters.filter((m) => m.alive)).toHaveLength(0);
    c.runSeconds(10.2);
    expect(c.allies).toHaveLength(0);
  });

  it('critVsLowHp always crits below the threshold', () => {
    const c = arena();
    const p = p0(c);
    p.stats['critChance'] = 0;
    p.stats['magicCrit'] = 0;
    p.stats['critVsLowHp'] = 0.2;
    const a = dummy(c, 10);
    c.drainEvents();
    hit(c, a, 'none');
    expect(eventTypes(c)).not.toContain('crit');
    a.hp = a.maxHp() * 0.1;
    hit(c, a, 'none');
    expect(eventTypes(c)).toContain('crit');
  });
});

// ---------------------------------------------------------------- threat / waves / events

describe('threat, waves, events, hooks', () => {
  function threatShares(threat: number): number[] {
    const party = [member('blade_guard', 20), member('arcanist', 20), member('ranger', 20)];
    const c = new Combat(data, 11, 'wheatfield_1', party, { waves: false });
    at(c.party, 1).stats['threat'] = threat;
    const counts = [0, 0, 0];
    const n = 4000;
    for (let i = 0; i < n; i++) {
      const m: Combatant = c.spawn('mochi_strawberry', 20);
      const t = c.monsterTarget(m);
      const idx = c.party.findIndex((x) => x === t);
      counts[idx] = (counts[idx] ?? 0) + 1;
    }
    return counts.map((k) => k / n);
  }

  it('front row draws 70% of threat, the back row splits the rest', () => {
    const [front, b1, b2] = threatShares(0);
    expect(front).toBeGreaterThan(0.66);
    expect(front).toBeLessThan(0.74);
    expect(b1).toBeGreaterThan(0.12);
    expect(b2).toBeGreaterThan(0.12);
  });

  it('threat stat scales a member’s weight', () => {
    // weights 0.7, 0.15 × 2, 0.15 -> 0.3 / 1.15
    const [, b1] = threatShares(1);
    expect(b1).toBeGreaterThan(0.23);
    expect(b1).toBeLessThan(0.29);
  });

  it('places the front row ahead of the back row', () => {
    const c = new Combat(data, 1, 'wheatfield_1', [
      member('arcanist', 20),
      member('blade_guard', 20),
    ]);
    expect(at(c.party, 1).x).toBe(8);
    expect(at(c.party, 0).x).toBe(6);
    expect(c.frontX).toBe(8);
  });

  it('spawns waves of 3–6 monsters', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const c = new Combat(data, seed, 'wheatfield_1', [member('blade_guard', 10)]);
      c.step();
      expect(c.monsters.length).toBeGreaterThanOrEqual(3);
      expect(c.monsters.length).toBeLessThanOrEqual(6);
    }
  });

  it('queues and drains events', () => {
    const c = new Combat(data, 5, 'wheatfield_1', [member('blade_guard', 10)]);
    c.runSeconds(20);
    const ev = c.drainEvents();
    expect(ev.length).toBeGreaterThan(0);
    expect(c.drainEvents()).toHaveLength(0);
    const types = new Set(ev.map((e) => e.type));
    expect(types.has('wave')).toBe(true);
    expect(types.has('hit') || types.has('crit')).toBe(true);
    expect(types.has('loot_roll')).toBe(true);
  });

  it('keeps at most MAX_EVENTS undrained events (newest)', () => {
    const c = new Combat(data, 5, 'wheatfield_1', [member('blade_guard', 10)]);
    c.runSeconds(2400);
    const ev = c.drainEvents();
    expect(ev).toHaveLength(MAX_EVENTS);
    expect(ev[ev.length - 1]?.t).toBeCloseTo(c.time, 6);
  });

  it('calls onKill per loot roll and onExtraLootRoll for extraLootRoll actions', () => {
    const ch = member('blade_guard', 20);
    ch.bonusEffects = [{ kind: 'trigger', on: 'kill', chance: 1, action: { do: 'extraLootRoll' } }];
    const killed: string[] = [];
    let extra = 0;
    const c = new Combat(data, 5, 'wheatfield_1', [ch], {
      hooks: {
        onKill: (m) => killed.push(m.recordId),
        onExtraLootRoll: () => (extra += 1),
      },
    });
    c.runSeconds(120);
    expect(killed.length).toBeGreaterThan(0);
    expect(killed).toHaveLength(c.totals.lootRolls);
    expect(c.totals.lootRolls).toBe(c.totals.kills);
    expect(extra).toBe(c.totals.extraLootRolls);
    expect(extra).toBe(c.totals.kills);
  });

  it('spawns a boss after progressToBoss kills', () => {
    const c = new Combat(data, 5, 'wheatfield_3', [
      member('blade_guard', 25),
      member('arcanist', 25),
      member('ranger', 25),
    ]);
    let sawBoss = false;
    for (let i = 0; i < 20 * 60 * 10 && c.totals.bossKills === 0; i++) {
      c.step();
      if (c.monsters.some((m) => m.recordId === 'windmill_keeper')) sawBoss = true;
    }
    expect(sawBoss).toBe(true);
    expect(c.totals.bossKills).toBe(1);
    expect(c.totals.bossKillSeconds).toHaveLength(1);
  });

  it('spawnBoss runs an MVP fight on demand (no MVP timer inside combat)', () => {
    const party = [member('blade_guard', 30), member('arcanist', 30), member('ranger', 30)];
    const c = new Combat(data, 9, 'wheatfield_cellar', party, { waves: false });
    c.spawnBoss('great_mochi', 180);
    for (let i = 0; i < 1800 && c.totals.mvpKills === 0; i++) c.step();
    expect(c.totals.mvpKills).toBe(1);
    expect(c.totals.bossKillSeconds[0]).toBeGreaterThan(0);
    // waves are off and no MVP respawns
    c.runSeconds(60);
    expect(c.monsters.filter((m) => m.tier === 'mvp')).toHaveLength(0);
  });

  it('grants XP and auto-builds on level-up unless disabled', () => {
    const run = (grantXp: boolean): number => {
      const ch = member('blade_guard', 1); // stays a level-1 recruit until level 10
      const c = new Combat(data, 5, 'wheatfield_1', [ch], { grantXp, plans: ['blade_guard'] });
      c.runSeconds(300);
      expect(c.totals.xp).toBeGreaterThan(0);
      return ch.level;
    };
    expect(run(true)).toBeGreaterThan(1);
    expect(run(false)).toBe(1);
  });
});
