// Marketplace rules (GDD 15.4): what may be listed, price floor / ceiling and the sale fee.
// Pure functions over online.market; the server owns escrow, locking and the sales history
// (it passes the recent median unit price in).
import type { GameData } from './data.js';
import type { ItemInstance } from './item.js';
import { sellGold } from './pickup.js';

export type MarketGoodsKind = 'item' | 'material' | 'rune';

export type MarketRefusal =
  'equipped' | 'bound' | 'has_cards' | 'rarity' | 'unidentified' | 'not_tradable' | 'unknown_goods';

/**
 * Why an item may not be listed, or null. `equipped` comes from the caller (the item row's
 * location). Epic and better, bound items (identified epic+, refined to the bind level, a
 * card socketed) and anything outside online.market.equipmentRarities are refused.
 */
export function itemListRefusal(
  data: GameData,
  item: ItemInstance,
  equipped: boolean,
): MarketRefusal | null {
  if (equipped) return 'equipped';
  if (item.bound === true) return 'bound';
  if ((item.cards ?? []).length > 0) return 'has_cards';
  if (!data.online.market.equipmentRarities.includes(item.rarity ?? 'common')) return 'rarity';
  // only rarities that drop identified are tradable; a hidden-affix item is never listed
  if (item.identified === false) return 'unidentified';
  return null;
}

/** Why a stackable (material / rune) may not be listed, or null. */
export function stackListRefusal(
  data: GameData,
  kind: 'material' | 'rune',
  goodsId: string,
): MarketRefusal | null {
  if (kind === 'rune') return data.runes.has(goodsId) ? null : 'unknown_goods';
  return Object.hasOwn(data.online.market.materials, goodsId) ? null : 'not_tradable';
}

/** Lowest allowed price of one unit: the system sell price (at least 1). */
export function marketUnitFloor(
  data: GameData,
  kind: MarketGoodsKind,
  goodsId: string,
  item?: ItemInstance,
): number {
  const m = data.online.market;
  if (kind === 'item') {
    if (item === undefined) throw new Error('marketUnitFloor: item kind needs the item');
    return Math.max(1, sellGold(data, item));
  }
  if (kind === 'rune') return m.runeFloor;
  return m.materials[goodsId] ?? 1;
}

/** One recent sale of some goods: the two accounts and the unit price (price / quantity). */
export interface MarketSale {
  sellerId: string;
  buyerId: string;
  unit: number;
}

function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? (s[mid] ?? 0) : ((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2;
}

/**
 * The median unit price the ceiling may follow, or null (no-sales ceiling). Wash trading
 * between a few own accounts must not move it (GDD 15.6): sales are grouped by UNORDERED
 * account pair (A->B and B->A are one pair) and each pair counts once (median of the pairs'
 * medians); the sales need >= ceilingMinDistinctTraders distinct buyers and as many distinct
 * sellers, and >= ceilingMinDistinctPairs distinct pairs. A ring of 3 accounts (A->B, B->C,
 * C->A) has 3 sellers and 3 buyers but only 3 pairs, so it never counts.
 */
export function marketTrustedMedian(data: GameData, sales: readonly MarketSale[]): number | null {
  const m = data.online.market;
  const sellers = new Set<string>();
  const buyers = new Set<string>();
  const pairs = new Map<string, number[]>();
  for (const s of sales) {
    if (!(s.unit > 0)) continue;
    sellers.add(s.sellerId);
    buyers.add(s.buyerId);
    const key =
      s.sellerId < s.buyerId ? `${s.sellerId}|${s.buyerId}` : `${s.buyerId}|${s.sellerId}`;
    const list = pairs.get(key);
    if (list === undefined) pairs.set(key, [s.unit]);
    else list.push(s.unit);
  }
  if (
    sellers.size < m.ceilingMinDistinctTraders ||
    buyers.size < m.ceilingMinDistinctTraders ||
    pairs.size < m.ceilingMinDistinctPairs
  ) {
    return null;
  }
  return median([...pairs.values()].map(median));
}

/**
 * Allowed price range of `quantity` units. `medianUnit` = trusted median unit price of the
 * recent sales of the same goods (marketTrustedMedian, null without one). The unit ceiling is
 * clamp(ceilingMedianMult x median, floor x ceilingNoHistoryMult, floor x ceilingMaxFloorMult):
 * history can raise it, never above ceilingMaxFloorMult x the floor. That absolute cap bounds
 * the gold one listing can move between colluding accounts (at most floor x
 * ceilingMaxFloorMult per unit, minus the fee) whatever the sales history looks like.
 */
export function marketPriceRange(
  data: GameData,
  unitFloor: number,
  quantity: number,
  medianUnit: number | null,
): { min: number; max: number } {
  const m = data.online.market;
  const low = unitFloor * m.ceilingNoHistoryMult;
  const high = Math.max(low, unitFloor * m.ceilingMaxFloorMult);
  const unitMax =
    medianUnit === null || !(medianUnit > 0)
      ? low
      : Math.min(high, Math.max(low, Math.floor(medianUnit * m.ceilingMedianMult)));
  return { min: unitFloor * quantity, max: Math.max(unitFloor, unitMax) * quantity };
}

/** Fee burned on a sale of `price` (feePct, rounded up, always below the price). */
export function marketFee(data: GameData, price: number): number {
  const fee = Math.ceil((price * data.online.market.feePct) / 100);
  return Math.min(fee, Math.max(0, price - 1));
}
