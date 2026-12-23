// Pickup filter and full-bag rule (GDD 9.7). Pure: rules (players.filterRules) and the bag
// contents are inputs; the result says what to do and what the caller credits. Rules run
// top to bottom; the first match decides keep | salvage | sell; no match keeps.
// Salvage gives salvageOre[rarity] ore; sell gives sellGoldPerIlvl[rarity] × ilvl gold.
// Ported from archive/godot-m5 inventory.gd.
import type { GameData } from './data.js';
import { rarityIndex, usableBy, type ItemInstance } from './item.js';
import type { FilterRule } from './schemas.js';

export type FilterAction = FilterRule['action'];

type FilterItem = Pick<ItemInstance, 'rarity' | 'slot' | 'baseId' | 'sockets' | 'affixes' | 'ilvl'>;

function oneOf<T>(cond: T | readonly T[], v: T): boolean {
  return Array.isArray(cond) ? cond.includes(v) : cond === v;
}

/** Whether every condition of `when` holds for the item (an empty `when` matches all). */
export function filterMatches(data: GameData, when: FilterRule['when'], item: FilterItem): boolean {
  const cfg = data.loot;
  const rarity = item.rarity ?? 'common';
  const ri = rarityIndex(cfg, rarity);
  if (when.rarity !== undefined && !oneOf(when.rarity, rarity)) return false;
  if (when.minRarity !== undefined && ri < rarityIndex(cfg, when.minRarity)) return false;
  if (when.maxRarity !== undefined && ri > rarityIndex(cfg, when.maxRarity)) return false;
  if (when.slot !== undefined && !oneOf(when.slot, item.slot)) return false;
  if (when.classId !== undefined && !usableBy(data, item, classLineage(data, when.classId))) {
    return false;
  }
  const sockets = item.sockets ?? 0;
  if (when.minSockets !== undefined && sockets < when.minSockets) return false;
  if (when.maxSockets !== undefined && sockets > when.maxSockets) return false;
  if (when.affix !== undefined && !(item.affixes ?? []).some((a) => a.id === when.affix)) {
    return false;
  }
  return true;
}

/** First matching rule's action; 'keep' when nothing matches. */
export function evaluateFilter(
  rules: readonly FilterRule[],
  item: FilterItem,
  data: GameData,
): FilterAction {
  for (const r of rules) if (filterMatches(data, r.when, item)) return r.action;
  return 'keep';
}

export function salvageOre(data: GameData, item: Pick<ItemInstance, 'rarity'>): number {
  return data.loot.salvageOre[rarityIndex(data.loot, item.rarity ?? 'common')] ?? 0;
}

export function sellGold(data: GameData, item: Pick<ItemInstance, 'rarity' | 'ilvl'>): number {
  const per = data.loot.sellGoldPerIlvl[rarityIndex(data.loot, item.rarity ?? 'common')] ?? 0;
  return Math.round(per * (item.ilvl ?? 1));
}

/**
 * Full bag (GDD 9.7): which item to salvage to make room for `incoming`. Returns the bag
 * index of the first lowest-rarity item strictly below the incoming rarity, or -1 when the
 * incoming item is (tied for) the lowest and is salvaged itself.
 */
export function fullBagVictim(
  data: GameData,
  bag: readonly Pick<ItemInstance, 'rarity'>[],
  incoming: Pick<ItemInstance, 'rarity'>,
): number {
  const cfg = data.loot;
  let low = -1;
  let lowR = rarityIndex(cfg, incoming.rarity ?? 'common');
  bag.forEach((it, i) => {
    const r = rarityIndex(cfg, it.rarity ?? 'common');
    if (r < lowR) {
      lowR = r;
      low = i;
    }
  });
  return low;
}

export interface PickupResult {
  /** What happened to the incoming item. */
  action: FilterAction;
  /** Bag index salvaged to make room (remove it), or null. */
  displacedIndex: number | null;
  /** Ore and gold to credit (from the incoming item and / or the displaced one). */
  ore: number;
  gold: number;
  /** True when the full-bag rule salvaged an item (the incoming one or the displaced one),
   *  as opposed to the filter's own salvage. */
  fullBag: boolean;
}

/** Applies the filter, then the full-bag rule when the item is kept and the bag is full. */
export function pickupItem(
  data: GameData,
  rules: readonly FilterRule[],
  bag: readonly FilterItem[],
  capacity: number,
  item: FilterItem,
): PickupResult {
  const action = evaluateFilter(rules, item, data);
  if (action === 'salvage') {
    return { action, displacedIndex: null, ore: salvageOre(data, item), gold: 0, fullBag: false };
  }
  if (action === 'sell')
    return { action, displacedIndex: null, ore: 0, gold: sellGold(data, item), fullBag: false };
  if (bag.length < capacity)
    return { action, displacedIndex: null, ore: 0, gold: 0, fullBag: false };
  const victim = fullBagVictim(data, bag, item);
  const displaced = bag[victim];
  if (displaced === undefined) {
    return {
      action: 'salvage',
      displacedIndex: null,
      ore: salvageOre(data, item),
      gold: 0,
      fullBag: true,
    };
  }
  return {
    action: 'keep',
    displacedIndex: victim,
    ore: salvageOre(data, displaced),
    gold: 0,
    fullBag: true,
  };
}

/** The class and its ancestors (advanced classes use their base class's gear). */
function classLineage(data: GameData, classId: string): string[] {
  const out: string[] = [];
  let id: string | undefined = classId;
  while (id !== undefined && !out.includes(id)) {
    out.push(id);
    id = data.classes.get(id)?.parentId;
  }
  return out;
}
