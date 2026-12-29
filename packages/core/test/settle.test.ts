// M5: idle settlement (GDD 11.2-11.3), samplers, MVP challenge (GDD 6.5) and guild boss
// attempt (GDD 15.3).
import { describe, expect, it } from 'vitest';
import gearJson from '../../../tools/sim_gear.json' with { type: 'json' };
import {
  binomial,
  buildMember,
  challengeMvp,
  cloneCharacter,
  Combat,
  computeEfficiency,
  emptyDropSummary,
  GearPresets,
  guildBossAttempt,
  guildBossHp,
  lootHooks,
  normal,
  poisson,
  Rng,
  settle,
  settleMapChain,
  tallyDrops,
  type Character,
  type Efficiency,
  type GameData,
  type ItemInstance,
  type SettleInput,
  type SettleResult,
  type SettleState,
} from '../src/index.js';
import { data } from './combatHelpers.js';
import { loadGameData } from './gameData.js';

declare const console: { log(...args: unknown[]): void };

const presets = GearPresets.parse(gearJson);
const TRIO = ['blade_guard', 'arcanist', 'ranger'];
const HOUR = 3_600_000;

function party(level: number, gear: string): Character[] {
  return TRIO.map((id) => buildMember(data, id, level, presets[gear]));
}

function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? (s[mid] ?? 0) : ((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2;
}

function meanVar(xs: readonly number[]): [number, number] {
  const m = xs.reduce((s, x) => s + x, 0) / xs.length;
  const v = xs.reduce((s, x) => s + (x - m) * (x - m), 0) / (xs.length - 1);
  return [m, v];
}

function state(p: Character[], mapId: string, over: Partial<SettleState> = {}): SettleState {
  return {
    party: p,
    mapId,
    gold: 0,
    bag: [],
    bagCapacity: 100_000,
    filterRules: [],
    legendaryPity: 0,
    cards: {},
    rngState: 1,
    lastSettledAt: 0,
    ...over,
  };
}

function effs(...list: Efficiency[]): SettleInput['efficiencyFor'] {
  return (id) => list.find((e) => e.mapId === id);
}

function itemsDropped(r: SettleResult): number {
  return Object.values(r.summary.items).reduce((s, c) => s + (c?.dropped ?? 0), 0);
}

/** A hand-made efficiency entry (only the fields settle reads matter). */
function fakeEff(mapId: string, byTier: Record<string, Record<string, number>>, canClear = true) {
  const killsPerMin: Record<string, number> = {};
  for (const [id, t] of Object.entries(byTier)) {
    killsPerMin[id] = Object.values(t).reduce((s, x) => s + x, 0);
  }
  const e: Efficiency = {
    loadoutHash: 'test',
    mapId,
    computedAt: 0,
    killsPerMin,
    killsPerMinByTier: byTier,
    extraLootRollsPerMin: 0,
    xpPerMin: 0,
    goldPerMin: 0,
    deathsPerHour: 0,
    canClear,
  };
  return e;
}

// ------------------------------------------------------------------ samplers

describe('samplers', () => {
  const N = 20_000;

  it.each([0.5, 4, 12, 75, 5000, 2_000_000])('poisson(%d) has mean and variance λ', (lam) => {
    const rng = new Rng(11);
    const xs = Array.from({ length: N }, () => poisson(rng, lam));
    const [m, v] = meanVar(xs);
    expect(xs.every((x) => Number.isInteger(x) && x >= 0)).toBe(true);
    expect(Math.abs(m - lam)).toBeLessThan(5 * Math.sqrt(lam / N));
    expect(Math.abs(v / lam - 1)).toBeLessThan(0.05);
  });

  it.each([
    [100, 0.1],
    [40, 0.9],
    [100_000, 0.18],
    [5_000_000, 0.0005],
  ])('binomial(%d, %d) has mean np and variance np(1-p)', (n, p) => {
    const rng = new Rng(12);
    const xs = Array.from({ length: N }, () => binomial(rng, n, p));
    const [m, v] = meanVar(xs);
    const mu = n * p;
    const sigma2 = n * p * (1 - p);
    expect(xs.every((x) => Number.isInteger(x) && x >= 0 && x <= n)).toBe(true);
    expect(Math.abs(m - mu)).toBeLessThan(5 * Math.sqrt(sigma2 / N));
    expect(Math.abs(v / sigma2 - 1)).toBeLessThan(0.05);
  });

  it('handles edge parameters without drawing', () => {
    const rng = new Rng(3);
    const s = rng.getState();
    expect(poisson(rng, 0)).toBe(0);
    expect(poisson(rng, -1)).toBe(0);
    expect(binomial(rng, 10, 0)).toBe(0);
    expect(binomial(rng, 10, 1)).toBe(10);
    expect(binomial(rng, 0, 0.5)).toBe(0);
    expect(rng.getState()).toBe(s);
  });

  it('normal is standard', () => {
    const rng = new Rng(5);
    const [m, v] = meanVar(Array.from({ length: N }, () => normal(rng)));
    expect(Math.abs(m)).toBeLessThan(0.04);
    expect(Math.abs(v - 1)).toBeLessThan(0.04);
  });
});

// ------------------------------------------------------------------ 8 h vs tick sim

interface Metrics {
  kills: number;
  xp: number;
  gold: number;
  items: number;
}

/** Tick-by-tick run with the same frozen loadout the efficiency measures. */
function tickSim(
  p: Character[],
  mapId: string,
  seed: number,
  hours: number,
): Metrics & {
  killsByMonsterTier: Record<string, Record<string, number>>;
  ticks: number;
} {
  const loot = emptyDropSummary();
  const c = new Combat(data, seed, mapId, p.map(cloneCharacter), {
    recordEvents: false,
    retreatOnWipe: false,
    grantXp: false,
    autoBuild: false,
    hooks: lootHooks(data, { pity: 0 }, (d, cc) => tallyDrops(loot, d, cc.time)),
  });
  const ticks = Math.round(hours * 3600 * data.combat.tickRate);
  for (let i = 0; i < ticks; i++) c.step();
  const t = c.totals;
  return {
    kills: t.kills,
    xp: t.xp,
    gold: t.gold,
    items: loot.items,
    killsByMonsterTier: t.killsByMonsterTier,
    ticks,
  };
}

function settleMetrics(p: Character[], eff: Efficiency, seed: number, hours: number): Metrics {
  const r = settle(data, {
    state: state(p, eff.mapId, { rngState: seed }),
    now: hours * HOUR,
    efficiencyFor: effs(eff),
  });
  return {
    kills: r.summary.kills,
    xp: r.summary.xp,
    gold: r.summary.killGold,
    items: itemsDropped(r),
  };
}

const KEYS: (keyof Metrics)[] = ['kills', 'xp', 'gold', 'items'];

function compare(sim: Metrics[], set: Metrics[]): Record<keyof Metrics, number> {
  const out = {} as Record<keyof Metrics, number>;
  for (const k of KEYS) {
    const a = median(sim.map((m) => m[k]));
    const b = median(set.map((m) => m[k]));
    out[k] = (b - a) / a;
  }
  return out;
}

// heavy (20 seeds × 8 h of ticks): generous timeout so a busy machine does not flake
describe('settle vs 8 h tick simulation (ROADMAP M5)', { timeout: 60_000 }, () => {
  it('8 h settle is within 15% of the 8 h tick sim (median of 20 seeds)', () => {
    // Lv 12 blue trio on wheatfield_3: clears it (boss included) with the GDD 11.1
    // efficiency (6000 ticks, fixed seed); both sides use that frozen loadout (no xp).
    const p = party(12, 'blue');
    const eff = computeEfficiency(data, p, 'wheatfield_3');
    expect(eff.canClear).toBe(true);
    const seeds = Array.from({ length: 20 }, (_, i) => 1000 + i);
    const sim = seeds.map((s) => tickSim(p, 'wheatfield_3', s, 8));
    const set = seeds.map((s) => settleMetrics(p, eff, s, 8));
    const diff = compare(sim, set);
    console.log('M5 8h wheatfield_3 Lv12 blue (settle − sim) / sim, medians:', diff);
    for (const k of KEYS) expect(Math.abs(diff[k])).toBeLessThan(0.15);
  });

  it('also holds on wheatfield_1 with its rare gold variant (composition from data)', () => {
    const p = party(5, 'white');
    const eff = computeEfficiency(data, p, 'wheatfield_1');
    expect(eff.canClear).toBe(true);
    const seeds = Array.from({ length: 20 }, (_, i) => 2000 + i);
    const sim = seeds.map((s) => tickSim(p, 'wheatfield_1', s, 8));
    const set = seeds.map((s) => settleMetrics(p, eff, s, 8));
    const diff = compare(sim, set);
    console.log('M5 8h wheatfield_1 Lv5 white (settle − sim) / sim, medians:', diff);
    for (const k of KEYS) expect(Math.abs(diff[k])).toBeLessThan(0.15);
  });

  it('given the sim’s own kill rates, settle reproduces its kills, xp, gold and drops (< 5%)', () => {
    // Isolates settle from the efficiency's 10-minute sampling noise: the per-minute rates
    // (per monster and tier) are measured over all the tick runs, then settle is compared.
    const p = party(5, 'white');
    const seeds = [1, 2, 3, 4, 5, 6, 7];
    const sim = seeds.map((s) => tickSim(p, 'wheatfield_1', s, 8));
    const minutes = sim.reduce((s, r) => s + r.ticks, 0) / data.combat.tickRate / 60;
    const byTier: Record<string, Record<string, number>> = {};
    for (const r of sim) {
      for (const [id, t] of Object.entries(r.killsByMonsterTier)) {
        const out = (byTier[id] ??= {});
        for (const [tier, n] of Object.entries(t)) out[tier] = (out[tier] ?? 0) + n / minutes;
      }
    }
    const eff = fakeEff('wheatfield_1', byTier);
    const set = seeds.map((s) => settleMetrics(p, eff, s, 8));
    const diff = compare(sim, set);
    console.log('M5 8h wheatfield_1 Lv5 white, sim-measured rates, medians:', diff);
    for (const k of KEYS) expect(Math.abs(diff[k])).toBeLessThan(0.05);
  });
});

// ------------------------------------------------------------------ rules

describe('settle rules', () => {
  const p = party(5, 'white');
  const eff1 = fakeEff('wheatfield_1', {
    mochi_strawberry: { normal: 6, elite: 0.1 },
    straw_chick: { normal: 4 },
  });

  it('caps dt at 12 hours and discards the rest', () => {
    const base = state(p, 'wheatfield_1', { lastSettledAt: 1000 });
    const r12 = settle(data, { state: base, now: 1000 + 12 * HOUR, efficiencyFor: effs(eff1) });
    const r20 = settle(data, { state: base, now: 1000 + 20 * HOUR, efficiencyFor: effs(eff1) });
    expect(r20.summary.dtSec).toBe(12 * 3600);
    expect(r20.summary.discardedSec).toBe(8 * 3600);
    expect(r12.summary.discardedSec).toBe(0);
    expect(r20.summary.kills).toBe(r12.summary.kills);
    expect(r20.summary.xp).toBe(r12.summary.xp);
    expect(r20.state.lastSettledAt).toBe(1000 + 20 * HOUR);
    // ~10.1 kills/min × 720 min
    expect(r12.summary.kills).toBeGreaterThan(7000);
    expect(r12.summary.kills).toBeLessThan(7600);
  });

  it('a clock going backwards settles nothing', () => {
    const r = settle(data, {
      state: state(p, 'wheatfield_1', { lastSettledAt: 5000 }),
      now: 1000,
      efficiencyFor: effs(eff1),
    });
    expect(r.summary.dtSec).toBe(0);
    expect(r.summary.kills).toBe(0);
    expect(r.script).toEqual([]);
  });

  it('canClear=false settles on the previous map (unlockAfter) and moves the player there', () => {
    expect(settleMapChain(data, 'wheatfield_3')).toEqual([
      'wheatfield_3',
      'wheatfield_2',
      'wheatfield_1',
    ]);
    const stuck2 = fakeEff('wheatfield_2', { wheat_beetle: { normal: 50 } }, false);
    const stuck3 = fakeEff('wheatfield_3', { scarecrow_imp: { normal: 50 } }, false);
    const r = settle(data, {
      state: state(p, 'wheatfield_3'),
      now: HOUR,
      efficiencyFor: effs(stuck3, stuck2, eff1),
    });
    expect(r.summary.mapId).toBe('wheatfield_1');
    expect(r.summary.requestedMapId).toBe('wheatfield_3');
    expect(r.summary.fallback).toBe(true);
    expect(r.state.mapId).toBe('wheatfield_1');
    expect(Object.keys(r.summary.killsByMonster).sort()).toEqual([
      'mochi_strawberry',
      'straw_chick',
    ]);
    expect(r.summary.kills).toBeGreaterThan(500);

    const none = settle(data, {
      state: state(p, 'wheatfield_3'),
      now: HOUR,
      efficiencyFor: effs(stuck3),
    });
    expect(none.summary.kills).toBe(0);
    expect(none.summary.mapId).toBe('');
    expect(none.state.mapId).toBe('wheatfield_3');
    expect(none.state.lastSettledAt).toBe(HOUR);
  });

  it('is deterministic for an rngState and advances it', () => {
    const input: SettleInput = {
      state: state(p, 'wheatfield_1', { rngState: 77 }),
      now: 2 * HOUR,
      efficiencyFor: effs(eff1),
    };
    const a = settle(data, input);
    const b = settle(data, input);
    expect(a).toEqual(b);
    expect(a.state.rngState).not.toBe(77);
    const c = settle(data, { ...input, state: { ...input.state, rngState: 78 } });
    expect(c.summary.kills === a.summary.kills && c.summary.xp === a.summary.xp).toBe(false);
    // the next settlement continues the sequence
    const next = settle(data, { ...input, state: a.state, now: 4 * HOUR });
    expect(next.state.rngState).not.toBe(a.state.rngState);
  });

  it('levels members up and does not mutate the input', () => {
    const input: SettleInput = {
      state: state(p, 'wheatfield_1'),
      now: 3 * HOUR,
      efficiencyFor: effs(eff1),
      autoBuild: true,
    };
    const before = JSON.stringify(input.state);
    const r = settle(data, input);
    expect(JSON.stringify(input.state)).toBe(before);
    expect(r.summary.levelUps).toBeGreaterThan(0);
    r.state.party.forEach((ch, i) => {
      expect(ch.level).toBe((p[i]?.level ?? 0) + (r.summary.levelsGained[i] ?? 0));
    });
    expect(r.summary.xpByMember).toHaveLength(3);
    expect(r.state.gold).toBe(r.summary.gold);
  });

  it('applies the card-book page bonus (wheatfield page: xp +5%)', () => {
    const page = data.regions.get('wheatfield')?.cardPage?.cards ?? [];
    expect(page.length).toBeGreaterThan(0);
    const cards = Object.fromEntries(page.map((id) => [id, { count: 1, gold: 0 }]));
    const input: SettleInput = {
      state: state(p, 'wheatfield_1'),
      now: HOUR,
      efficiencyFor: effs(eff1),
    };
    const plain = settle(data, input);
    const booked = settle(data, { ...input, state: { ...input.state, cards } });
    expect(booked.summary.kills).toBe(plain.summary.kills);
    // per-kill rounding as in Combat: round(8 × 1.05) = 8, round(20 × 1.05) = 21
    expect(booked.summary.xp / plain.summary.xp).toBeGreaterThan(1.02);
    expect(booked.state.party[0]?.bonusEffects.length).toBeGreaterThan(0);
  });

  it('event script: ≤ 30 s, strictly increasing, kills consistent with the summary', () => {
    for (const [dtMs, seed] of [
      [8 * HOUR, 1],
      [30_000, 2],
      [12_000, 3],
      [12 * HOUR, 4],
    ] as const) {
      const r = settle(data, {
        state: state(p, 'wheatfield_1', { rngState: seed }),
        now: dtMs,
        efficiencyFor: effs(eff1),
      });
      const s = r.script;
      const windowMs = Math.min(30_000, dtMs);
      for (let i = 1; i < s.length; i++) {
        expect(s[i]?.tMs ?? 0).toBeGreaterThan(s[i - 1]?.tMs ?? 0);
      }
      expect(s.every((e) => e.tMs >= 0 && e.tMs <= windowMs)).toBe(true);
      const kills = s.filter((e) => e.kind === 'kill');
      expect(kills.length).toBeLessThanOrEqual(r.summary.kills);
      const perMonster: Record<string, number> = {};
      for (const k of kills)
        perMonster[k.monsterId ?? ''] = (perMonster[k.monsterId ?? ''] ?? 0) + 1;
      for (const [id, n] of Object.entries(perMonster)) {
        expect(n).toBeLessThanOrEqual(r.summary.killsByMonster[id] ?? 0);
      }
      // the whole settlement fits in the window: every kill is scripted
      if (dtMs <= 30_000) expect(kills.length).toBe(r.summary.kills);
      else expect(kills.length).toBeGreaterThan(0);
      // each kill has a spawn before it
      expect(s.filter((e) => e.kind === 'spawn').length).toBe(kills.length);
      const drops = s.filter((e) => e.kind === 'drop');
      expect(drops.length).toBeLessThanOrEqual(itemsDropped(r));
      // kept drops point at their new item (the server swaps the index for the uuid)
      const seen = new Set<number>();
      for (const d of drops) {
        if (d.newItemIndex === undefined) {
          expect(d.action).not.toBe('keep');
          continue;
        }
        expect(d.action).toBe('keep');
        const item = r.newItems[d.newItemIndex];
        expect(item?.legendaryId ?? item?.baseId).toBe(d.itemId);
        expect(seen.has(d.newItemIndex)).toBe(false);
        seen.add(d.newItemIndex);
      }
    }
  });
});

describe('settle script skill cues (M18)', () => {
  const eff1 = fakeEff('wheatfield_1', { mochi_strawberry: { normal: 6 } });
  function m18Party(): Character[] {
    return ['shadowstep', 'cleric', 'artificer'].map((id) => {
      const ch = buildMember(data, id, 20, presets['white']);
      ch.skills = {};
      return ch;
    });
  }

  it('a turret on the bar gives summon cues with its duration; fx skills give casts', () => {
    const p = m18Party();
    const learned = [{ venom_edge: 1, shade_strike: 1 }, { mending_prayer: 1 }, { gear_turret: 1 }];
    p.forEach((ch, i) => (ch.skills = learned[i] ?? {}));
    const r = settle(data, {
      state: state(p, 'wheatfield_1'),
      now: HOUR,
      efficiencyFor: effs(eff1),
    });
    const summons = r.script.filter((e) => e.kind === 'summon');
    expect(summons.length).toBeGreaterThan(0);
    for (const e of summons) {
      expect(e).toMatchObject({ member: 2, summonId: 'gear_turret', durationMs: 12_000 });
    }
    const casts = r.script.filter((e) => e.kind === 'cast');
    expect(new Set(casts.map((e) => e.skillId))).toEqual(
      new Set(['venom_edge', 'shade_strike', 'mending_prayer']),
    );
    for (let i = 1; i < r.script.length; i++) {
      expect(r.script[i]?.tMs ?? 0).toBeGreaterThan(r.script[i - 1]?.tMs ?? 0);
    }
    // cues draw no rolls: the same settle without skills rolls the same summary
    const plain = settle(data, {
      state: state(m18Party(), 'wheatfield_1'),
      now: HOUR,
      efficiencyFor: effs(eff1),
    });
    expect(plain.summary.kills).toBe(r.summary.kills);
    expect(plain.state.rngState).toBe(r.state.rngState);
    expect(plain.script.some((e) => e.kind === 'cast' || e.kind === 'summon')).toBe(false);
  });
});

// ------------------------------------------------------------------ loot paths, bag, filter

describe('settle loot', () => {
  const p = party(5, 'white');

  it('bulk path keeps item counts and pity consistent with per-kill rolling', () => {
    // Same settlement rolled per kill and in bulk (bulk forced above 2,000 kills so the
    // per-kill reference stays fast). Legendary weight 0 and pity 300: every legendary is
    // a pity upgrade of an epic, so the legendary count checks that bulk counts pity kill
    // by kill.
    const mutate = (perKill: number) => (files: Record<string, unknown>) => {
      const loot = files['loot.json'] as {
        rarities: { id: string; enabled: boolean }[];
        legendaryPity: number;
      };
      for (const r of loot.rarities) if (r.id === 'legendary') r.enabled = false;
      loot.legendaryPity = 300;
      const online = files['online.json'] as { settle: { perKillRollMaxKills: number } };
      online.settle.perKillRollMaxKills = perKill;
    };
    const bulkData = loadGameData(mutate(2_000));
    const exactData = loadGameData(mutate(10_000_000));
    const eff = fakeEff('wheatfield_1', {
      mochi_strawberry: { normal: 8, elite: 2 },
      straw_chick: { normal: 3 },
    });
    const run = (d: GameData, seed: number): SettleResult =>
      settle(d, {
        state: state(p, 'wheatfield_1', { rngState: seed, legendaryPity: 250 }),
        now: 12 * HOUR,
        efficiencyFor: effs(eff),
      });
    const seeds = Array.from({ length: 16 }, (_, i) => i + 1);
    const bulk = seeds.map((s) => run(bulkData, s));
    const exact = seeds.map((s) => run(exactData, s));
    expect(bulk.every((r) => r.summary.bulk && r.summary.kills > 2_000)).toBe(true);
    expect(exact.every((r) => !r.summary.bulk)).toBe(true);
    const avg = (rs: SettleResult[], f: (r: SettleResult) => number): number =>
      rs.reduce((s, r) => s + f(r), 0) / rs.length;
    const stats: Record<string, [number, number]> = {};
    for (const rarity of ['common', 'magic', 'rare', 'epic', 'legendary'] as const) {
      const a = avg(bulk, (r) => r.summary.items[rarity]?.dropped ?? 0);
      const b = avg(exact, (r) => r.summary.items[rarity]?.dropped ?? 0);
      stats[rarity] = [a, b];
      // 4 standard errors of the difference of two means of ~Poisson counts
      expect(Math.abs(a - b)).toBeLessThanOrEqual(4 * Math.sqrt((2 * b) / seeds.length) + 0.5);
    }
    const pityA = avg(bulk, (r) => r.state.legendaryPity);
    const pityB = avg(exact, (r) => r.state.legendaryPity);
    console.log('bulk vs per-kill (mean dropped):', stats, 'end pity', pityA, pityB);
    expect(stats['legendary']?.[1]).toBeGreaterThan(3);
    for (const r of [...bulk, ...exact]) {
      expect(r.summary.legendaries).toHaveLength(r.summary.items.legendary?.dropped ?? 0);
      if ((r.summary.items.legendary?.dropped ?? 0) === 0) {
        expect(r.state.legendaryPity).toBe(250 + r.summary.kills);
      } else expect(r.state.legendaryPity).toBeLessThan(r.summary.kills);
    }
    for (const k of ['materials', 'cards'] as const) {
      const f = (r: SettleResult): number =>
        k === 'materials' ? r.summary.materials : r.summary.cards.length;
      const a = avg(bulk, f);
      const b = avg(exact, f);
      expect(Math.abs(a - b)).toBeLessThanOrEqual(4 * Math.sqrt((2 * b) / seeds.length) + 0.5);
    }
    // an empty filter keeps everything
    expect(bulk[0]?.newItems.length).toBe(itemsDropped(bulk[0] as SettleResult));
  });

  it('> 20,000 kills use the bulk path; the default filter only creates kept items', () => {
    const eff = fakeEff('wheatfield_1', { mochi_strawberry: { normal: 100, elite: 2 } });
    const r = settle(data, {
      state: state(p, 'wheatfield_1', {
        filterRules: [...data.loot.defaultFilter],
        bagCapacity: data.loot.inventorySize,
      }),
      now: 12 * HOUR,
      efficiencyFor: effs(eff),
    });
    expect(r.summary.bulk).toBe(true);
    expect(r.summary.kills).toBeGreaterThan(20_000);
    expect(r.state.legendaryPity).toBeLessThan(r.summary.kills + 1);
    const common = r.summary.items.common;
    expect(common?.dropped).toBeGreaterThan(5000);
    expect(common?.kept).toBe(0);
    expect(r.newItems.every((it) => it.rarity !== 'common')).toBe(true);
    // the full-bag rule caps what is kept (GDD 9.7)
    expect(r.newItems.length).toBeLessThanOrEqual(data.loot.inventorySize);
    // full-bag salvage is counted apart from the filter's salvage of commons
    const salvaged = Object.values(r.summary.items).reduce((n, c) => n + (c?.salvaged ?? 0), 0);
    expect(r.summary.bagFullSalvaged).toBeGreaterThan(0);
    expect(r.summary.bagFullSalvaged).toBeLessThan(salvaged);
    expect(r.grants.materials[data.loot.materialId]).toBe(
      r.summary.materials + r.summary.salvageOre,
    );
  });

  it('applies the pickup filter and the full-bag rule', () => {
    const eff = fakeEff('wheatfield_1', { mochi_strawberry: { normal: 10, elite: 1 } });
    const old: ItemInstance[] = Array.from({ length: 4 }, (_, i) => ({
      uid: `old-${i}`,
      slot: 'body',
      rarity: 'common',
      ilvl: 1,
    }));
    const r = settle(data, {
      state: state(p, 'wheatfield_1', {
        bag: old,
        bagCapacity: 5,
        filterRules: [{ when: { rarity: 'magic' }, action: 'sell' }],
      }),
      now: 2 * HOUR,
      efficiencyFor: effs(eff),
    });
    expect(r.state.bag.length).toBe(5);
    for (const c of Object.values(r.summary.items)) {
      if (c !== undefined) expect(c.kept + c.salvaged + c.sold).toBe(c.dropped);
    }
    expect(r.summary.items.magic?.sold).toBe(r.summary.items.magic?.dropped);
    expect(r.summary.sellGold).toBeGreaterThan(0);
    expect(r.summary.gold).toBe(r.summary.killGold + r.summary.sellGold);
    // rare drops push stored commons out (destroyed, with their uid)
    const rares = (r.summary.items.rare?.kept ?? 0) + (r.summary.items.epic?.kept ?? 0);
    expect(rares).toBeGreaterThan(0);
    expect(r.destroyed.length).toBeGreaterThan(0);
    expect(r.destroyed.every((it) => it.uid?.startsWith('old-'))).toBe(true);
    const kept = Object.values(r.summary.items).reduce((s, c) => s + (c?.kept ?? 0), 0);
    expect(r.newItems.length).toBe(kept);
    expect(r.state.bag.length).toBe(old.length - r.destroyed.length + r.newItems.length);
    expect(r.newItems.every((it) => it.uid === undefined)).toBe(true);
    // no salvage rule: every salvage here is the full-bag rule (new drops + stored items)
    const salvaged = Object.values(r.summary.items).reduce((n, c) => n + (c?.salvaged ?? 0), 0);
    expect(r.summary.bagFullSalvaged).toBe(salvaged + r.destroyed.length);
  });

  it('a bag with room salvages nothing for space', () => {
    const eff = fakeEff('wheatfield_1', { mochi_strawberry: { normal: 10, elite: 1 } });
    const r = settle(data, {
      state: state(p, 'wheatfield_1'),
      now: 2 * HOUR,
      efficiencyFor: effs(eff),
    });
    expect(r.summary.bagFullSalvaged).toBe(0);
  });
});

// ------------------------------------------------------------------ MVP and guild boss

describe('MVP challenge', () => {
  it('a strong party kills ancient_mossking within 180 s; drops follow the MVP table', () => {
    const p = party(30, 'yellow');
    const r = challengeMvp(data, { party: p, mvpId: 'ancient_mossking', seed: 42, pity: 10 });
    expect(r.killed).toBe(true);
    expect(r.seconds).toBeLessThanOrEqual(180);
    expect(r.damage).toBeGreaterThan(0);
    const items = r.drops.flatMap((d) => (d.kind === 'item' ? [d.item] : []));
    expect(items.length).toBeGreaterThanOrEqual(6);
    expect(items.some((it) => ['epic', 'legendary'].includes(it.rarity))).toBe(true);
    expect(r.pity === 0 || r.pity > 10).toBe(true);
    const s = r.script;
    for (let i = 1; i < s.length; i++) expect(s[i]?.tMs ?? 0).toBeGreaterThan(s[i - 1]?.tMs ?? 0);
    expect(s[0]?.kind).toBe('spawn');
    expect(s.some((e) => e.kind === 'kill' && e.monsterId === 'ancient_mossking')).toBe(true);
    expect(s.filter((e) => e.kind === 'drop').length).toBe(items.length);
    expect(challengeMvp(data, { party: p, mvpId: 'ancient_mossking', seed: 42, pity: 10 })).toEqual(
      r,
    );
  });

  it('stops at the 180 s cap with no drops when the party cannot kill it', () => {
    const p = party(3, 'white');
    const r = challengeMvp(data, { party: p, mvpId: 'ancient_mossking', seed: 1, pity: 0 });
    expect(r.killed).toBe(false);
    expect(r.seconds).toBeLessThanOrEqual(180);
    expect(r.drops.filter((d) => d.kind === 'item')).toHaveLength(0);
    expect(r.pity).toBe(0);
    expect((r.script.at(-1)?.tMs ?? 0) / 1000).toBeLessThanOrEqual(180);
  });
});

describe('guild boss', () => {
  const p = party(15, 'blue');

  it('pool hp = 105,000 × members × guild level, ×2 enhanced', () => {
    expect(guildBossHp(data, 1, 1)).toBe(105_000);
    expect(guildBossHp(data, 2, 5)).toBe(1_050_000);
    expect(guildBossHp(data, 3, 2)).toBe(630_000);
    expect(guildBossHp(data, 2, 10, true)).toBe(4_200_000);
    // at least one member; guild level clamped to maxGuildLevel
    expect(guildBossHp(data, 1, 0)).toBe(105_000);
    expect(guildBossHp(data, 9, 1)).toBe(guildBossHp(data, 3, 1));
  });

  it('a Lv 20 member can carry their share of a week: 21 attempts > one member of pool', () => {
    const lv20 = party(20, 'blue');
    const a = guildBossAttempt(data, { party: lv20, seed: 3, guildLevel: 1, poolMax: 1e12 });
    const week = a.damage * data.online.guildBoss.attemptsPerDay * 7;
    expect(week).toBeGreaterThan(guildBossHp(data, 1, 1));
  });

  it('a 60 s attempt returns deterministic damage', () => {
    const a = guildBossAttempt(data, { party: p, seed: 9, guildLevel: 1 });
    const b = guildBossAttempt(data, { party: p, seed: 9, guildLevel: 1 });
    expect(a).toEqual(b);
    expect(a.damage).toBeGreaterThan(0);
    expect(a.seconds).toBeLessThanOrEqual(60);
    expect(a.defeated).toBe(false);
    expect(a.remainingHp).toBe(guildBossHp(data, 1, 1) - a.damage);
    const c = guildBossAttempt(data, { party: p, seed: 10, guildLevel: 1 });
    expect(c.damage).not.toBe(a.damage);
    console.log('guild boss 60 s damage (Lv15 blue):', a.damage, 'wiped', a.wiped);
  });

  it('ends early when the remaining pool is emptied', () => {
    const r = guildBossAttempt(data, { party: p, seed: 9, guildLevel: 1, remainingHp: 500 });
    expect(r.defeated).toBe(true);
    expect(r.damage).toBe(500);
    expect(r.remainingHp).toBe(0);
    expect(r.seconds).toBeLessThan(60);
  });
});
