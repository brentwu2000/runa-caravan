// M11: guild rules (GDD 15.3): member cap, level-up / tech costs, tech effects in settle,
// weekly guild boss reward split.
import { describe, expect, it } from 'vitest';
import {
  buildMember,
  guildBossRewardPool,
  guildLevelUpCost,
  guildMemberCap,
  guildTechCost,
  guildTechEffects,
  maxGuildLevel,
  openRuneBoxes,
  Rng,
  settle,
  splitByContribution,
  type Efficiency,
} from '../src/index.js';
import { data } from './combatHelpers.js';

describe('guild rules', () => {
  it('member cap grows one per level up to 30, max level 3', () => {
    expect(maxGuildLevel(data)).toBe(3);
    expect([1, 2, 3].map((l) => guildMemberCap(data, l))).toEqual([28, 29, 30]);
    expect(guildMemberCap(data, 10)).toBe(30);
    expect(guildLevelUpCost(data, 1)).toBe(3000);
    expect(guildLevelUpCost(data, 3)).toBeNull();
  });

  it('tech costs follow unlock level and max level', () => {
    expect(guildTechCost(data, 'caravan_lore', 0, 1)).toEqual({ cost: 1000 });
    expect(guildTechCost(data, 'coin_sense', 0, 1)).toEqual({ error: 'tech_locked' });
    expect(guildTechCost(data, 'caravan_lore', 3, 3)).toEqual({ error: 'tech_max_level' });
    expect(guildTechCost(data, 'nope', 0, 3)).toEqual({ error: 'unknown_tech' });
  });

  it('tech effects are the full list of each tech current level', () => {
    expect(guildTechEffects(data, {})).toEqual([]);
    expect(guildTechEffects(data, { caravan_lore: 2, sturdy_wagons: 1 })).toEqual([
      { kind: 'economy', stat: 'xpGain', value: 0.04 },
      { kind: 'stat', stat: 'maxHp', op: 'mul', value: 0.03 },
    ]);
  });

  it('settle applies extraBonus to xp', () => {
    const party = ['blade_guard', 'arcanist', 'ranger'].map((id) => buildMember(data, id, 5));
    const eff: Efficiency = {
      loadoutHash: 't',
      mapId: 'wheatfield_1',
      computedAt: 0,
      killsPerMin: { mochi_strawberry: 10 },
      killsPerMinByTier: { mochi_strawberry: { normal: 10 } },
      extraLootRollsPerMin: 0,
      xpPerMin: 0,
      goldPerMin: 0,
      deathsPerHour: 0,
      canClear: true,
    };
    const run = (extra: boolean) =>
      settle(data, {
        state: {
          party,
          mapId: 'wheatfield_1',
          gold: 0,
          bag: [],
          bagCapacity: 1000,
          filterRules: [],
          legendaryPity: 0,
          cards: {},
          rngState: 7,
          lastSettledAt: 0,
        },
        now: 600_000,
        efficiencyFor: (id) => (id === 'wheatfield_1' ? eff : undefined),
        ...(extra ? { extraBonus: [{ kind: 'economy', stat: 'xpGain', value: 0.5 }] } : {}),
      }).summary;
    const base = run(false);
    const boosted = run(true);
    expect(boosted.kills).toBe(base.kills);
    expect(boosted.xp).toBeGreaterThan(base.xp);
  });
});

describe('weekly reward split', () => {
  it('pays every amount exactly, each share within 1 of its exact proportion', () => {
    const cs = [
      { id: 'a', damage: 700 },
      { id: 'b', damage: 200 },
      { id: 'c', damage: 100 },
      { id: 'd', damage: 0 },
    ];
    const out = splitByContribution({ coin: 1000, crystal: 7, none: 0 }, cs);
    expect([...out.keys()]).toEqual(['a', 'b', 'c']);
    expect(out.get('a')).toEqual({ coin: 700, crystal: 5, none: 0 });
    expect(out.get('b')).toEqual({ coin: 200, crystal: 1, none: 0 });
    expect(out.get('c')).toEqual({ coin: 100, crystal: 1, none: 0 });
    const odd = splitByContribution({ x: 10 }, [
      { id: 'p', damage: 1 },
      { id: 'q', damage: 1 },
      { id: 'r', damage: 1 },
    ]);
    // 3.33 each: the leftover unit goes to the smaller id
    expect([...odd.values()].map((r) => r['x'])).toEqual([4, 3, 3]);
    expect(splitByContribution({ x: 5 }, []).size).toBe(0);
  });

  it('pool tier follows defeats and is capped at the last entry', () => {
    expect(guildBossRewardPool(data, 0).runeBoxes).toBe(3);
    expect(guildBossRewardPool(data, 1).materials['guildCoin']).toBe(1200);
    expect(guildBossRewardPool(data, 99)).toEqual(guildBossRewardPool(data, 3));
  });

  it('rune boxes roll known runes deterministically', () => {
    const a = openRuneBoxes(data, new Rng(5), 6);
    expect(a).toHaveLength(6);
    expect(a.every((id) => data.runes.has(id))).toBe(true);
    expect(openRuneBoxes(data, new Rng(5), 6)).toEqual(a);
  });
});
