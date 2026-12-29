// M4 items: affix rolls, identify / reroll / sockets, refine, account binding, pickup
// filter and full bag, quick compare. Ported from archive/godot-m5 tests/loot_test.gd
// plus TS-only binding cases.
import { describe, expect, it } from 'vitest';
import {
  addCard,
  addSocket,
  attemptRefine,
  computeStats,
  createItem,
  evaluateFilter,
  fullBagVictim,
  identifyCost,
  identifyItem,
  pickupItem,
  compareTargetId,
  quickCompare,
  rarityDef,
  refineCost,
  refineSuccessPct,
  rerollAffix,
  Rng,
  sellGold,
  salvageOre,
  socketCard,
  type FilterRule,
  type GearItem,
  type ItemInstance,
  type RarityId,
} from '../src/index.js';
import { member } from './combatHelpers.js';
import { loadGameData } from './gameData.js';

const data = loadGameData();
const cfg = data.loot;

function unwrap<T>(r: { ok: true; value: T } | { ok: false; error: string }): T {
  if (!r.ok) throw new Error(`unexpected error ${r.error}`);
  return r.value;
}

describe('items', () => {
  it('affix count, unique groups and ilvl tiers follow rarity', () => {
    const rng = new Rng(9);
    const rarities: RarityId[] = ['common', 'magic', 'rare', 'epic'];
    for (let i = 0; i < 300; i++) {
      const rarity = rarities[i % 4] ?? 'common';
      const it = createItem(data, rng, 'sword_20', rarity, 22);
      const [lo, hi] = rarityDef(cfg, rarity).affixes;
      expect(it.affixes.length).toBeGreaterThanOrEqual(lo);
      expect(it.affixes.length).toBeLessThanOrEqual(hi);
      const groups = new Set<string>();
      for (const a of it.affixes) {
        const def = data.affixes.get(a.id);
        expect(def).toBeDefined();
        expect(groups.has(def?.group ?? '')).toBe(false);
        groups.add(def?.group ?? '');
        expect(a.tier).toBe(2); // ilvl 22 -> the tier with minIlvl 20
        const tier = def?.tiers[2];
        expect(a.value).toBeGreaterThanOrEqual((tier?.min ?? 0) - 0.5);
        expect(a.value).toBeLessThanOrEqual((tier?.max ?? 0) + 0.5);
      }
      expect(it.identified).toBe(rarity !== 'epic');
      expect(it.sockets).toBe(rarity === 'epic' ? 1 : 0);
      expect(it.effects).toHaveLength(it.affixes.length);
      expect(it.uid).toBeUndefined();
    }
  });

  it('identify, reroll lock and sockets', () => {
    const rng = new Rng(3);
    const it = createItem(data, rng, 'body_24', 'epic', 25);
    expect(identifyCost(cfg, it)).toBe(1250);
    expect(rerollAffix(data, rng, it, 0)).toEqual({ ok: false, error: 'UNIDENTIFIED' });
    const id = identifyItem(cfg, it);
    expect(it.identified).toBe(false); // input untouched
    const r1 = unwrap(rerollAffix(data, rng, id, 1));
    expect(r1.rerollLock).toBe(1);
    const r2 = unwrap(rerollAffix(data, rng, r1, 1));
    expect(rerollAffix(data, rng, r2, 0)).toEqual({ ok: false, error: 'LOCKED_TO_OTHER' });
    expect(rerollAffix(data, rng, r2, 99)).toEqual({ ok: false, error: 'BAD_INDEX' });
    const groups = r2.affixes.map((a) => data.affixes.get(a.id)?.group);
    expect(new Set(groups).size).toBe(groups.length);
    const s1 = unwrap(addSocket(cfg, r2));
    const s2 = unwrap(addSocket(cfg, s1));
    expect(s2.sockets).toBe(3);
    expect(addSocket(cfg, s2)).toEqual({ ok: false, error: 'MAX_SOCKETS' });
    const rare = createItem(data, rng, 'body_24', 'rare', 25);
    expect(addSocket(cfg, rare)).toEqual({ ok: false, error: 'RARITY_TOO_LOW' });
  });

  it('rolled items feed computeStats (base values via baseId, affix effects)', () => {
    const ch = member('blade_guard', 20);
    const before = computeStats(ch, data).stats['atk'] ?? 0;
    ch.equipment.weapon = createItem(data, new Rng(1), 'sword_20', 'common', 20);
    expect(computeStats(ch, data).stats['atk'] ?? 0).toBeGreaterThan(before);
  });
});

describe('binding', () => {
  it('epic+ bind on identify; rare and below never do', () => {
    const rng = new Rng(21);
    const epic = createItem(data, rng, 'ring_15', 'epic', 20);
    expect(epic.bound).toBe(false);
    expect(identifyItem(cfg, epic).bound).toBe(true);
    const rare = createItem(data, rng, 'ring_15', 'rare', 20);
    expect(rare.bound).toBe(false);
    expect(identifyItem(cfg, rare).bound).toBe(false);
  });

  it('refining to +7 binds; +6 does not', () => {
    const rng = new Rng(1);
    let it: GearItem = { ...createItem(data, rng, 'sword_20', 'rare', 20), refine: 5 };
    while (it.refine < 6) it = unwrap(attemptRefine(cfg, rng, it)).item;
    expect(it.bound).toBe(false);
    while (it.refine < 7) it = unwrap(attemptRefine(cfg, rng, it)).item;
    expect(it.bound).toBe(true);
    // a failed refine of a bound item keeps it bound
    const r = unwrap(attemptRefine(cfg, rng, { ...it, refine: 9 }, {}));
    expect(r.item.bound).toBe(true);
  });

  it('socketing a card binds the item', () => {
    const rng = new Rng(2);
    const it = identifyItem(cfg, { ...createItem(data, rng, 'body_12', 'rare', 12), sockets: 1 });
    expect(it.bound).toBe(false);
    const col = addCard({}, 'mochi_strawberry_card').collection;
    const r = unwrap(socketCard(data, col, it, 'mochi_strawberry_card'));
    expect(r.item.bound).toBe(true);
    expect(it.bound).toBe(false);
  });
});

describe('refine', () => {
  it('100k attempts per level: success rate within 1%', () => {
    const rng = new Rng(99);
    const table = cfg.refine.successPct;
    for (let target = 1; target <= cfg.refine.maxLevel; target++) {
      const n = 100_000;
      let ok = 0;
      const it: ItemInstance = { slot: 'weapon', refine: target - 1, ilvl: 10 };
      for (let i = 0; i < n; i++) {
        if (unwrap(attemptRefine(cfg, rng, it, { guard: true })).success) ok += 1;
      }
      const expectP = (table[target - 1] ?? 0) / 100;
      expect(Math.abs(ok / n - expectP), `+${target}: ${ok / n} vs ${expectP}`).toBeLessThan(0.01);
    }
  });

  it('+5..+9 failures keep the level; +10 failure drops one; guard stone prevents it', () => {
    const rng = new Rng(5);
    for (let i = 0; i < 200; i++) {
      const r = unwrap(attemptRefine(cfg, rng, { slot: 'weapon', refine: 6, ilvl: 10 }));
      expect(r.item.refine).toBe(r.success ? 7 : 6);
      expect(r.guardUsed).toBe(false);
    }
    let dropped = 0;
    let guarded = 0;
    for (let i = 0; i < 400; i++) {
      const a = unwrap(attemptRefine(cfg, rng, { slot: 'weapon', refine: 9, ilvl: 10 }));
      if (!a.success) {
        expect(a.item.refine).toBe(8);
        expect(a.to).toBe(8);
        dropped += 1;
      }
      const b = unwrap(
        attemptRefine(cfg, rng, { slot: 'weapon', refine: 9, ilvl: 10 }, { guard: true }),
      );
      if (!b.success) {
        expect(b.item.refine).toBe(9);
        expect(b.guardUsed).toBe(true);
        guarded += 1;
      }
    }
    expect(dropped).toBeGreaterThan(0);
    expect(guarded).toBeGreaterThan(0);
    expect(attemptRefine(cfg, rng, { slot: 'weapon', refine: 10, ilvl: 10 })).toEqual({
      ok: false,
      error: 'MAX_LEVEL',
    });
  });

  it('cost and smithy bonus', () => {
    // 200 × 7² × (20 / 10 + 1)
    expect(refineCost(cfg, { ilvl: 20 }, 7)).toEqual({ ore: 7, gold: 29400 });
    // M19 goldByIlvl band: ilvl 30 unchanged, ilvl 31+ × 1.5 (200 × 7² × 4.1 × 1.5)
    expect(refineCost(cfg, { ilvl: 30 }, 7)).toEqual({ ore: 7, gold: 39200 });
    expect(refineCost(cfg, { ilvl: 31 }, 7)).toEqual({ ore: 7, gold: 60270 });
    expect(refineCost(cfg, { ilvl: 45 }, 1)).toEqual({ ore: 1, gold: 1650 });
    // the highest band whose minIlvl <= ilvl applies; no bands = × 1
    const banded = {
      ...cfg,
      refine: {
        ...cfg.refine,
        goldByIlvl: [
          { minIlvl: 31, mult: 1.5 },
          { minIlvl: 41, mult: 2 },
        ],
      },
    };
    expect(refineCost(banded, { ilvl: 41 }, 1).gold).toBe(Math.round(200 * 5.1 * 2));
    expect(
      refineCost({ ...cfg, refine: { ...cfg.refine, goldByIlvl: [] } }, { ilvl: 45 }, 1).gold,
    ).toBe(1100);
    expect(refineSuccessPct(cfg, 10, 3)).toBe(43);
    expect(refineSuccessPct(cfg, 10, 9)).toBe(45);
    expect(refineSuccessPct(cfg, 1, 5)).toBe(100);
  });

  it('does not modify its input', () => {
    const it: ItemInstance = { slot: 'weapon', refine: 3, ilvl: 10 };
    unwrap(attemptRefine(cfg, new Rng(1), it));
    expect(it.refine).toBe(3);
  });
});

describe('pickup filter', () => {
  it('default filter: only common salvaged unless socketed (new players keep early drops)', () => {
    const rng = new Rng(2);
    const rules = cfg.defaultFilter;
    const common = createItem(data, rng, 'ring_15', 'common', 20);
    const magic = createItem(data, rng, 'ring_15', 'magic', 20);
    const rare = createItem(data, rng, 'ring_15', 'rare', 20);
    const epic = createItem(data, rng, 'ring_15', 'epic', 20);
    const socketed = { ...common, sockets: 1 };
    expect(evaluateFilter(rules, common, data)).toBe('salvage');
    expect(evaluateFilter(rules, magic, data)).toBe('keep');
    expect(evaluateFilter(rules, rare, data)).toBe('keep');
    expect(evaluateFilter(rules, epic, data)).toBe('keep');
    expect(evaluateFilter(rules, socketed, data)).toBe('keep');
    expect(salvageOre(data, rare)).toBe(2);
  });

  it('first match wins; classId, slot, rarity, affix conditions; no match keeps', () => {
    const rng = new Rng(2);
    const rules: FilterRule[] = [
      { when: { slot: 'ring', classId: 'arcanist' }, action: 'sell' },
      { when: { minRarity: 'magic' }, action: 'keep' },
      { when: {}, action: 'salvage' },
    ];
    const ring = createItem(data, rng, 'ring_15', 'rare', 20);
    expect(evaluateFilter(rules, ring, data)).toBe('sell');
    expect(sellGold(data, ring)).toBe(160);
    expect(evaluateFilter(rules, createItem(data, rng, 'body_12', 'common', 12), data)).toBe(
      'salvage',
    );
    expect(evaluateFilter(rules, createItem(data, rng, 'body_12', 'magic', 12), data)).toBe('keep');
    // a sword is blade_guard-only, so classId arcanist does not match it
    const sword = createItem(data, rng, 'sword_20', 'rare', 20);
    expect(evaluateFilter([{ when: { classId: 'arcanist' }, action: 'sell' }], sword, data)).toBe(
      'keep',
    );
    expect(
      evaluateFilter([{ when: { rarity: ['rare', 'epic'] }, action: 'sell' }], sword, data),
    ).toBe('sell');
    const affixId = sword.affixes[0]?.id ?? '';
    expect(evaluateFilter([{ when: { affix: affixId }, action: 'sell' }], sword, data)).toBe(
      'sell',
    );
    expect(evaluateFilter([{ when: { affix: 'no_such' }, action: 'sell' }], sword, data)).toBe(
      'keep',
    );
    expect(evaluateFilter([], sword, data)).toBe('keep');
  });

  it('full bag: salvages the lowest-rarity bag item, or the new item when it is lowest', () => {
    const rng = new Rng(4);
    const keepAll: FilterRule[] = [];
    const bag = [
      createItem(data, rng, 'body_12', 'rare', 12),
      createItem(data, rng, 'body_12', 'magic', 12),
    ];
    const epic = createItem(data, rng, 'body_12', 'epic', 12);
    const r = pickupItem(data, keepAll, bag, 2, epic);
    expect(r).toEqual({
      action: 'keep',
      displacedIndex: 1,
      ore: salvageOre(data, bag[1] ?? epic),
      gold: 0,
      fullBag: true,
    });
    const common = createItem(data, rng, 'body_12', 'common', 12);
    expect(pickupItem(data, keepAll, bag, 2, common)).toEqual({
      action: 'salvage',
      displacedIndex: null,
      ore: 1,
      gold: 0,
      fullBag: true,
    });
    // a tie with the lowest bag item salvages the new item
    const magic = createItem(data, rng, 'body_12', 'magic', 12);
    expect(fullBagVictim(data, bag, magic)).toBe(-1);
    // room left: just keep
    expect(pickupItem(data, keepAll, bag, 3, common).displacedIndex).toBeNull();
    // filter salvage / sell never touch the bag
    expect(pickupItem(data, cfg.defaultFilter, bag, 2, common)).toMatchObject({
      action: 'salvage',
      fullBag: false,
    });
  });
});

describe('quick compare', () => {
  it('a better weapon raises DPS; deterministic; inputs untouched', () => {
    const rng = new Rng(1);
    const party = [member('blade_guard', 12), member('ranger', 12)];
    const p0 = party[0];
    if (p0 === undefined) throw new Error('no member');
    p0.equipment.weapon = createItem(data, rng, 'sword_1', 'common', 12);
    const snapshot = JSON.stringify(party);
    const better = createItem(data, rng, 'sword_30', 'common', 30);
    const r = quickCompare(data, party, 0, better, 'weapon', 'wheatfield_2', 42);
    expect(r.targetId).toBe('scarecrow_imp');
    expect(r.dpsChangePct).toBeGreaterThan(0);
    expect(r.dpsAfter).toBeGreaterThan(r.dpsBefore);
    expect(quickCompare(data, party, 0, better, 'weapon', 'wheatfield_2', 42)).toEqual(r);
    expect(JSON.stringify(party)).toBe(snapshot);
    expect(() => quickCompare(data, party, 5, better, 'weapon', 'wheatfield_2', 42)).toThrow(
      RangeError,
    );
  });

  it('measures the member against a training dummy, not the spawn rate of a low map', () => {
    // a Lv 30 party on wheatfield_1 kills every wave instantly: with the old party-total
    // measurement the melee member never landed a hit and the change was +0.0%
    const rng = new Rng(1);
    const party = [member('blade_guard', 30), member('ranger', 30)];
    const [guard, ranger] = party;
    if (guard === undefined || ranger === undefined) throw new Error('no member');
    guard.equipment.weapon = createItem(data, rng, 'sword_1', 'common', 12);
    ranger.equipment.weapon = createItem(data, rng, 'bow_1', 'common', 5);
    const sword = createItem(data, rng, 'sword_30', 'common', 30);
    const r = quickCompare(data, party, 0, sword, 'weapon', 'wheatfield_1', 7);
    expect(r.targetId).toBe(compareTargetId(data, 'wheatfield_1'));
    expect(r.dpsBefore).toBeGreaterThan(0);
    expect(r.dpsChangePct).toBeGreaterThan(10);
    // the ranger's number is its own output, not the party's
    const bow = createItem(data, rng, 'bow_30', 'common', 30);
    const rr = quickCompare(data, party, 1, bow, 'weapon', 'wheatfield_1', 7);
    expect(rr.dpsBefore).toBeGreaterThan(0);
    expect(rr.dpsBefore).not.toBeCloseTo(r.dpsBefore, 0);
    expect(rr.dpsChangePct).toBeGreaterThan(10);
  });

  it('reports null (not 0 %) when there is nothing to compare against', () => {
    const rng = new Rng(1);
    const party = [member('blade_guard', 30), member('ranger', 30)];
    const bow = createItem(data, rng, 'bow_30', 'common', 30);
    // the back-row ranger is never reached by the dummy on wheatfield_3
    const r = quickCompare(data, party, 1, bow, 'weapon', 'wheatfield_3', 42);
    expect(r.takenBefore).toBe(0);
    expect(r.takenChangePct).toBeNull();
    expect(r.dpsChangePct).not.toBeNull();
  });

  it('uses the map boss as the target, else its highest-level spawn', () => {
    expect(compareTargetId(data, 'wheatfield_3')).toBe('windmill_keeper');
    expect(compareTargetId(data, 'wheatfield_2')).toBe('scarecrow_imp');
    expect(() => compareTargetId(data, 'nowhere')).toThrow(RangeError);
  });
});
