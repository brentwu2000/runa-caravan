// M12: marketplace rules (GDD 15.4): listable goods, price floor / ceiling, sale fee.
import { describe, expect, it } from 'vitest';
import {
  createItem,
  identifyItem,
  itemListRefusal,
  marketFee,
  marketPriceRange,
  marketTrustedMedian,
  type MarketSale,
  marketUnitFloor,
  Rng,
  sellGold,
  stackListRefusal,
} from '../src/index.js';
import { data } from './combatHelpers.js';

describe('market rules', () => {
  const rng = new Rng(7);

  it('lists magic / rare gear only, never bound, equipped, carded or epic+', () => {
    const magic = createItem(data, rng, 'sword_20', 'magic', 20);
    const rare = createItem(data, rng, 'sword_20', 'rare', 20);
    expect(itemListRefusal(data, magic, false)).toBeNull();
    expect(itemListRefusal(data, rare, false)).toBeNull();
    expect(itemListRefusal(data, magic, true)).toBe('equipped');
    expect(itemListRefusal(data, { ...magic, bound: true }, false)).toBe('bound');
    expect(itemListRefusal(data, { ...magic, cards: [{ id: 'x' }] }, false)).toBe('has_cards');
    expect(itemListRefusal(data, createItem(data, rng, 'sword_20', 'common', 20), false)).toBe(
      'rarity',
    );
    const epic = createItem(data, rng, 'sword_20', 'epic', 20);
    expect(epic.identified).toBe(false);
    expect(itemListRefusal(data, epic, false)).toBe('rarity');
    expect(itemListRefusal(data, identifyItem(data.loot, epic), false)).toBe('bound');
  });

  it('stackables: listed materials and every rune; guild coins and unknown ids refused', () => {
    expect(stackListRefusal(data, 'material', 'refine_ore')).toBeNull();
    expect(stackListRefusal(data, 'material', 'guildCoin')).toBe('not_tradable');
    const rune = [...data.runes.keys()][0] ?? '';
    expect(stackListRefusal(data, 'rune', rune)).toBeNull();
    expect(stackListRefusal(data, 'rune', 'nope')).toBe('unknown_goods');
  });

  it('floor is the sell price; ceiling clamp(10x median, 50x floor, 200x floor)', () => {
    const item = createItem(data, rng, 'sword_20', 'rare', 20);
    const floor = marketUnitFloor(data, 'item', 'sword_20', item);
    expect(floor).toBe(sellGold(data, item));
    expect(marketPriceRange(data, floor, 1, null)).toEqual({ min: floor, max: floor * 50 });
    expect(marketPriceRange(data, floor, 1, floor * 10)).toEqual({ min: floor, max: floor * 100 });
    // a median far under the floor never drops the ceiling below the no-history one
    expect(marketPriceRange(data, floor, 1, 1)).toEqual({ min: floor, max: floor * 50 });
    // whatever the history, the ceiling never exceeds 200x the floor
    expect(marketPriceRange(data, floor, 1, floor * 1000)).toEqual({
      min: floor,
      max: floor * 200,
    });
    const ore = marketUnitFloor(data, 'material', 'refine_ore');
    expect(marketPriceRange(data, ore, 5, null)).toEqual({ min: ore * 5, max: ore * 250 });
    expect(marketPriceRange(data, ore, 5, 1e9)).toEqual({ min: ore * 5, max: ore * 1000 });
  });

  const sale = (sellerId: string, buyerId: string, unit: number): MarketSale => ({
    sellerId,
    buyerId,
    unit,
  });

  it('the median needs 3 distinct buyers and sellers and 5 unordered pairs', () => {
    const m = data.online.market;
    expect(m.ceilingMinDistinctTraders).toBe(3);
    expect(m.ceilingMinDistinctPairs).toBe(5);
    expect(m.ceilingMaxFloorMult).toBe(200);
    expect(marketTrustedMedian(data, [])).toBeNull();
    // 5 independent pairs: median of the pairs' medians
    const five = [1, 2, 3, 4, 5].map((i) => sale(`s${i}`, `b${i}`, i * 100));
    expect(marketTrustedMedian(data, five)).toBe(300);
    expect(marketTrustedMedian(data, five.slice(0, 4))).toBeNull();
    // A->B and B->A are one pair; a busy pair still counts once
    const twoWay = [...five.slice(0, 4), sale('b1', 's1', 9000), sale('s1', 'b1', 9000)];
    expect(marketTrustedMedian(data, twoWay)).toBeNull();
    const busy = [...five, ...Array.from({ length: 50 }, () => sale('s5', 'b5', 1e6))];
    expect(marketTrustedMedian(data, busy)).toBe(300);
    // one seller selling to 9 buyers: 9 pairs but a single seller
    const oneSeller = Array.from({ length: 9 }, (_, i) => sale('s', `b${i}`, 500));
    expect(marketTrustedMedian(data, oneSeller)).toBeNull();
  });

  /** Every trade lists at the current ceiling (the most gold one listing may move). */
  function wash(floor: number, history: MarketSale[], trades: [string, string][]): number[] {
    const ceilings: number[] = [];
    for (const [seller, buyer] of trades) {
      const max = marketPriceRange(data, floor, 1, marketTrustedMedian(data, history)).max;
      ceilings.push(max);
      history.push(sale(seller, buyer, max));
    }
    return ceilings;
  }

  it('a 3-account ring (A->B, B->C, C->A) never raises the ceiling', () => {
    const floor = 80;
    const ring: [string, string][] = [];
    for (let round = 0; round < 20; round++) ring.push(['A', 'B'], ['B', 'C'], ['C', 'A']);
    const ceilings = wash(floor, [], ring);
    expect(new Set(ceilings)).toEqual(new Set([floor * 50]));
  });

  it('a pump by colluding accounts and 2 accounts continuing stay under 200x the floor', () => {
    const floor = 80;
    // 4 accounts trade every pair (6 pairs) at the ceiling, round after round
    const history: MarketSale[] = [];
    const ids = ['A', 'B', 'C', 'D'];
    const mesh: [string, string][] = [];
    for (let round = 0; round < 10; round++) {
      for (const x of ids) for (const y of ids) if (x < y) mesh.push(round % 2 ? [y, x] : [x, y]);
    }
    const pumped = wash(floor, history, mesh);
    expect(Math.max(...pumped)).toBe(floor * 200);
    // afterwards 2 of them keep trading at the ceiling: it stays at the cap
    const after = wash(
      floor,
      history,
      Array.from({ length: 30 }, (_, i) => (i % 2 ? ['A', 'B'] : ['B', 'A'])),
    );
    expect(Math.max(...after)).toBeLessThanOrEqual(floor * 200);
    // the 3-account ring on top of an honest history: capped too
    const honest = [1, 2, 3, 4, 5].map((i) => sale(`s${i}`, `b${i}`, floor * 60));
    const ring = wash(
      floor,
      honest,
      Array.from(
        { length: 30 },
        (_, i): [string, string] =>
          [
            ['A', 'B'],
            ['B', 'C'],
            ['C', 'A'],
          ][i % 3] as [string, string],
      ),
    );
    expect(Math.max(...ring)).toBeLessThanOrEqual(floor * 200);
  });

  it('fee is 5% rounded up and always leaves the seller something', () => {
    expect(marketFee(data, 1000)).toBe(50);
    expect(marketFee(data, 101)).toBe(6);
    expect(marketFee(data, 2)).toBe(1);
    expect(marketFee(data, 1)).toBe(0);
  });
});
