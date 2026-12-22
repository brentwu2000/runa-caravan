// M4 loot: rarity rolls, magic find, legendary sources, pity, drop tables, extra loot roll,
// combat hooks. Ported from archive/godot-m5 tests/loot_test.gd plus TS-only cases.
import { describe, expect, it } from 'vitest';
import {
  Combat,
  emptyDropSummary,
  legendaryCandidates,
  lootHooks,
  makeItem,
  rarityIndex,
  rarityWeights,
  rollExtraLoot,
  rollKill,
  rollRarity,
  Rng,
  runSim,
  tallyDrops,
  type Drop,
  type GearItem,
  type KillContext,
} from '../src/index.js';
import { member } from './combatHelpers.js';
import { loadGameData } from './gameData.js';

const data = loadGameData();
const cfg = data.loot;

function ctx(
  monsterId: string,
  tier: KillContext['tier'],
  mapId: string,
  level?: number,
): KillContext {
  const lv = level ?? data.monsters.get(monsterId)?.level ?? 1;
  return { monsterId, tier, mapId, level: lv, magicFind: 0, cardFind: 0 };
}

function itemsOf(drops: readonly Drop[]): GearItem[] {
  return drops.flatMap((d) => (d.kind === 'item' ? [d.item] : []));
}

describe('rarity', () => {
  it('1M samples match the weights (2% relative; ~4 sigma for the rare tail)', () => {
    const rng = new Rng(2024);
    const w = rarityWeights(data, 1, 0);
    const total = w.reduce((a, b) => a + b, 0);
    const n = 1_000_000;
    const counts: Record<string, number> = {};
    for (let i = 0; i < n; i++) {
      const r = rollRarity(data, rng, 1, 0);
      counts[r] = (counts[r] ?? 0) + 1;
    }
    cfg.rarities.forEach((r, i) => {
      const expectP = (w[i] ?? 0) / total;
      const got = (counts[r.id] ?? 0) / n;
      if (expectP === 0) {
        expect(got, r.id).toBe(0);
        return;
      }
      const rel = Math.abs(got - expectP) / expectP;
      // DECISIONS 2026-12-22: < 2% where >= 10k samples are expected (common / magic /
      // rare); epic (~1.5k) and legendary (~175) use 4 / sqrt(expected count).
      const bound = expectP * n >= 10_000 ? 0.02 : 4 / Math.sqrt(expectP * n);
      expect(rel, `${r.id}: ${got} vs ${expectP}`).toBeLessThan(bound);
    });
  });

  it('magic find and the tier multiplier scale only rare and up; mythic is disabled', () => {
    const a = rarityWeights(data, 1, 0);
    const b = rarityWeights(data, 3, 1);
    expect(b[0]).toBe(a[0]);
    expect(b[1]).toBe(a[1]);
    expect(b[2]).toBeCloseTo((a[2] ?? 0) * 6, 6);
    expect(b[4]).toBeCloseTo((a[4] ?? 0) * 6, 6);
    expect(b[5]).toBe(0);
    expect(b[6]).toBe(0);
  });
});

describe('legendaries', () => {
  it('candidates follow sources (map, region, monster, tier)', () => {
    expect(legendaryCandidates(data, ctx('mochi_strawberry', 'normal', 'wheatfield_1'))).toEqual([
      'frost_bloom',
    ]);
    expect(
      legendaryCandidates(data, ctx('great_mochi', 'mvp', 'wheatfield_cellar')).sort(),
    ).toEqual(['crown_of_mochi', 'frost_bloom']);
    expect(
      legendaryCandidates(data, ctx('hollow_warden', 'boss', 'mossgrove_hollow')).sort(),
    ).toEqual(['edge_of_the_cliff', 'last_glance', 'twin_sparks']);
    expect(legendaryCandidates(data, ctx('nobody', 'normal', 'nowhere'))).toEqual([]);
  });

  it('legendaries only come from their sources; none -> epic', () => {
    const rng = new Rng(5);
    const cases: KillContext[] = [
      ctx('mochi_strawberry', 'normal', 'wheatfield_1', 20),
      ctx('scarecrow_captain', 'elite', 'wheatfield_3', 20),
      ctx('vine_snapper', 'normal', 'mossgrove_2', 20),
      ctx('ancient_mossking', 'mvp', 'mossgrove_hollow', 20),
    ];
    for (const c of cases) {
      const allowed = legendaryCandidates(data, c);
      for (let i = 0; i < 200; i++) {
        const it = makeItem(data, rng, 'legendary', 20, c);
        expect(it.rarity).toBe('legendary');
        expect(allowed).toContain(it.legendaryId);
      }
    }
    const none = makeItem(data, rng, 'legendary', 20, ctx('nobody', 'normal', 'nowhere', 20));
    expect(none.rarity).toBe('epic');
    expect(none.legendaryId).toBeUndefined();
  });

  it('a legendary item carries its base, implicit, affixes and special effects', () => {
    const it = makeItem(
      data,
      new Rng(4),
      'legendary',
      15,
      ctx('great_mochi', 'mvp', 'wheatfield_cellar'),
    );
    const leg = data.legendaries.get(it.legendaryId ?? '');
    expect(leg).toBeDefined();
    expect(it.baseId).toBe(leg?.baseId);
    const implicit = data.items.get(it.baseId)?.implicit ?? [];
    expect(it.effects).toHaveLength(
      it.affixes.length + (leg?.effects.length ?? 0) + implicit.length,
    );
  });

  it('legendary ilvl is at least the base minIlvl', () => {
    const rng = new Rng(6);
    for (let i = 0; i < 50; i++) {
      const it = makeItem(
        data,
        rng,
        'legendary',
        12,
        ctx('scarecrow_captain', 'elite', 'wheatfield_3', 12),
      );
      expect(it.ilvl).toBeGreaterThanOrEqual(data.items.get(it.baseId)?.minIlvl ?? 0);
    }
  });
});

describe('pity', () => {
  it('the 3000th kill turns the next epic into a legendary and resets pity', () => {
    const rng = new Rng(77);
    const c = ctx('scarecrow_captain', 'elite', 'wheatfield_3');
    let pity = cfg.legendaryPity - 1; // the next kill makes it 3000
    let found: GearItem | undefined;
    let kills = 0;
    while (found === undefined && kills < 100_000) {
      kills += 1;
      const r = rollKill(data, rng, c, pity);
      pity = r.pity;
      found = itemsOf(r.drops).find(
        (it) => rarityIndex(cfg, it.rarity) >= rarityIndex(cfg, 'epic'),
      );
    }
    expect(found?.rarity).toBe('legendary');
    expect(pity).toBe(0);
  });

  it('exactly at the threshold: pity 2999 + this kill = 3000 upgrades', () => {
    // Same seed with pity one lower: wherever that kill rolls an epic, this one upgrades it.
    const c = ctx('scarecrow_captain', 'elite', 'wheatfield_3');
    let checked = 0;
    for (let s = 0; s < 20_000 && checked < 5; s++) {
      const below = rollKill(data, new Rng(s), c, cfg.legendaryPity - 2); // -> 2999
      const at = rollKill(data, new Rng(s), c, cfg.legendaryPity - 1); // -> 3000
      const eb = itemsOf(below.drops).map((it) => it.rarity);
      if (!eb.includes('epic') || eb.includes('legendary')) continue;
      checked += 1;
      expect(itemsOf(at.drops).map((it) => it.rarity)).toContain('legendary');
      expect(at.pity).toBe(0);
      expect(below.pity).toBe(cfg.legendaryPity - 1);
    }
    expect(checked).toBe(5);
  });

  it('without legendary candidates an epic stays epic and pity is kept', () => {
    const rng = new Rng(8);
    const c = ctx('scarecrow_captain', 'elite', 'wheatfield_3');
    // Every legendary only drops on wheatfield_1, so wheatfield_3 has no candidates.
    const lonely = loadGameData((files) => {
      const legs = files['legendaries.json'] as { sources: Record<string, unknown> }[];
      for (const l of legs) l.sources = { maps: ['wheatfield_1'] };
    });
    let pity = 5000;
    let epics = 0;
    expect(legendaryCandidates(lonely, c)).toEqual([]);
    for (let i = 0; i < 20_000 && epics === 0; i++) {
      const r = rollKill(lonely, rng, c, pity);
      expect(itemsOf(r.drops).some((it) => it.rarity === 'legendary')).toBe(false);
      epics += itemsOf(r.drops).filter((it) => it.rarity === 'epic').length;
      pity = r.pity;
    }
    expect(epics).toBeGreaterThan(0);
    expect(pity).toBeGreaterThan(5000);
  });

  it('pity +1 per kill; below the threshold epics outnumber legendaries', () => {
    const rng = new Rng(78);
    const c = ctx('scarecrow_captain', 'elite', 'wheatfield_3');
    expect(rollKill(data, rng, c, 10).pity).toBeLessThanOrEqual(11);
    let epics = 0;
    let legends = 0;
    for (let k = 0; k < 20_000; k++) {
      for (const it of itemsOf(rollKill(data, rng, c, 0).drops)) {
        if (it.rarity === 'epic') epics += 1;
        if (it.rarity === 'legendary') legends += 1;
      }
    }
    expect(epics).toBeGreaterThan(legends);
  });
});

describe('drop tables', () => {
  it('an MVP drops 6 items with at least one epic or better', () => {
    for (let s = 0; s < 30; s++) {
      const items = itemsOf(
        rollKill(data, new Rng(s), ctx('great_mochi', 'mvp', 'wheatfield_cellar'), 0).drops,
      );
      expect(items).toHaveLength(6);
      const best = Math.max(...items.map((it) => rarityIndex(cfg, it.rarity)));
      expect(best).toBeGreaterThanOrEqual(rarityIndex(cfg, 'epic'));
    }
  });

  it('card drop rate per tier (normal 0.05%)', () => {
    const rng = new Rng(11);
    const c = ctx('mochi_strawberry', 'normal', 'wheatfield_1');
    let got = 0;
    for (let i = 0; i < 200_000; i++) {
      for (const d of rollKill(data, rng, c, 0).drops) {
        if (d.kind === 'card') {
          expect(d.id).toBe('mochi_strawberry_card');
          got += 1;
        }
      }
    }
    // 100 expected; 4 sigma = 40
    expect(got).toBeGreaterThanOrEqual(60);
    expect(got).toBeLessThanOrEqual(140);
  });

  it('elite card rate 0.2% and cardFind scales it', () => {
    const rng = new Rng(12);
    const c = ctx('scarecrow_captain', 'elite', 'wheatfield_3');
    const count = (cardFind: number): number => {
      let got = 0;
      for (let i = 0; i < 50_000; i++) {
        for (const d of rollKill(data, rng, { ...c, cardFind }, 0).drops)
          if (d.kind === 'card') got += 1;
      }
      return got;
    };
    const base = count(0); // 100 expected
    const boosted = count(1); // 200 expected
    expect(base).toBeGreaterThan(60);
    expect(base).toBeLessThan(140);
    expect(boosted).toBeGreaterThan(150);
    expect(boosted).toBeLessThan(250);
  });

  it('an elite stand-in of a normal monster uses tier_elite (always drops gear)', () => {
    const rng = new Rng(13);
    for (let i = 0; i < 100; i++) {
      const items = itemsOf(
        rollKill(data, rng, ctx('mochi_strawberry', 'elite', 'wheatfield_1'), 0).drops,
      );
      expect(items.length).toBeGreaterThanOrEqual(1);
      expect(items.length).toBeLessThanOrEqual(2);
    }
  });

  it('dropped items have no id (the server assigns uuids) and item level = monster level', () => {
    const items = itemsOf(
      rollKill(data, new Rng(1), ctx('great_mochi', 'mvp', 'wheatfield_cellar'), 0).drops,
    );
    for (const it of items) {
      expect(it.uid).toBeUndefined();
      if (it.rarity !== 'legendary') expect(it.ilvl).toBe(data.monsters.get('great_mochi')?.level);
    }
  });

  it('same seed and pity give the same drops', () => {
    const c = ctx('great_mochi', 'mvp', 'wheatfield_cellar');
    expect(rollKill(data, new Rng(9), c, 42)).toEqual(rollKill(data, new Rng(9), c, 42));
  });

  it('the extra loot roll is exactly one item and does not advance pity', () => {
    const r = rollExtraLoot(data, new Rng(6), ctx('great_mochi', 'mvp', 'wheatfield_cellar'), 17);
    expect(r.drops).toHaveLength(1);
    expect(r.drops[0]?.kind).toBe('item');
    expect(r.pity).toBe(itemsOf(r.drops)[0]?.rarity === 'legendary' ? 0 : 17);
  });
});

describe('combat hooks', () => {
  it('lootHooks rolls drops on kills, tallies them and carries pity', () => {
    const state = { pity: 100 };
    const sum = emptyDropSummary();
    const seen: Drop[] = [];
    const c = new Combat(data, 8, 'wheatfield_1', [member('blade_guard', 10)], {
      recordEvents: false,
      hooks: lootHooks(data, state, (drops, combat) => {
        seen.push(...drops);
        tallyDrops(sum, drops, combat.time);
      }),
    });
    c.runSeconds(300);
    expect(c.totals.kills).toBeGreaterThan(0);
    expect(sum.items).toBeGreaterThan(0);
    expect(sum.items).toBe(itemsOf(seen).length);
    expect(Object.values(sum.byRarity).reduce((a, b) => a + b, 0)).toBe(sum.items);
    if (sum.legendaries.length === 0) expect(state.pity).toBe(100 + c.totals.lootRolls);
  });
});

describe('sim', () => {
  it('runSim tallies drops by rarity and carries pity', () => {
    const r = runSim(
      data,
      {
        party: ['blade_guard'],
        map: 'wheatfield_1',
        hours: 0.25,
        seed: 3,
        level: 10,
        gear: '',
        pity: 7,
      },
      {},
    );
    expect(r.loot.items).toBeGreaterThan(0);
    expect(r.hourly.reduce((a, h) => a + h.items, 0)).toBe(r.loot.items);
    expect(Object.values(r.loot.byRarity).reduce((a, b) => a + b, 0)).toBe(r.loot.items);
    if (r.loot.legendaries.length === 0) expect(r.endPity).toBe(7 + r.totals.lootRolls);
  });
});

describe('M4 verification follow-ups', () => {
  it('pity upgrades the MVP guaranteed epic too', () => {
    let legends = 0;
    const n = 300;
    for (let s = 0; s < n; s++) {
      const r = rollKill(data, new Rng(s), ctx('great_mochi', 'mvp', 'wheatfield_cellar'), 5000);
      if (itemsOf(r.drops).some((it) => it.rarity === 'legendary')) legends += 1;
    }
    expect(legends).toBe(n);
  });
});
