// Drop rolls per kill (GDD 9.2, 10). Pure: the legendary pity counter is an explicit input
// and output (players.legendaryPity), items come back without ids (the server assigns
// uuids), and every roll uses the caller's Rng. Ported from archive/godot-m5 loot.gd.
import type { GameData } from './data.js';
import { createItem, rarityIndex, type GearItem, type RarityId } from './item.js';
import type { Rng } from './rng.js';
import type { Monster } from './schemas.js';

type Tier = Monster['tier'];

export type Drop =
  | { kind: 'item'; item: GearItem }
  | { kind: 'rune'; id: string }
  | { kind: 'material'; id: string; count: number }
  | { kind: 'card'; id: string };

/** Where a drop comes from: legendary sources match the map, its region, monster or tier. */
export interface DropSource {
  mapId: string;
  monsterId: string;
  /** Effective tier (an elite stand-in of a normal monster is 'elite'). */
  tier: Tier;
}

export interface KillContext extends DropSource {
  /** Monster level = item level. */
  level: number;
  /** Party magicFind (scales rare-and-up weights). */
  magicFind: number;
  /** Party cardFind (scales the card chance). */
  cardFind: number;
}

export interface LootRoll {
  drops: Drop[];
  /** New legendary pity counter. */
  pity: number;
}

/**
 * Rarity weights after the tier multiplier and magic find; both scale only rarities from
 * boostFromRarity up. Disabled rarities weigh 0.
 */
export function rarityWeights(data: GameData, rareMult: number, magicFind: number): number[] {
  const cfg = data.loot;
  const from = rarityIndex(cfg, cfg.boostFromRarity);
  return cfg.rarities.map((r, i) => {
    if (!r.enabled) return 0;
    return i >= from ? r.weight * rareMult * (1 + magicFind) : r.weight;
  });
}

export function rollRarity(
  data: GameData,
  rng: Rng,
  rareMult: number,
  magicFind: number,
): RarityId {
  const i = rng.weightedIndex(rarityWeights(data, rareMult, magicFind));
  return data.loot.rarities[i]?.id ?? 'common';
}

/** Legendary ids whose sources include the map, its region, the monster or the tier. */
export function legendaryCandidates(data: GameData, src: DropSource): string[] {
  const region = data.maps.get(src.mapId)?.regionId;
  const out: string[] = [];
  for (const [id, l] of data.legendaries) {
    const s = l.sources;
    if (
      (s.maps ?? []).includes(src.mapId) ||
      (region !== undefined && (s.regions ?? []).includes(region)) ||
      (s.monsters ?? []).includes(src.monsterId) ||
      (s.tiers ?? []).includes(src.tier)
    ) {
      out.push(id);
    }
  }
  return out;
}

/**
 * Base for a random drop: minIlvl <= ilvl, preferring bases within baseIlvlWindow levels
 * of ilvl; the lowest base when nothing qualifies.
 */
export function pickBase(data: GameData, rng: Rng, ilvl: number): string {
  const window = data.loot.baseIlvlWindow;
  const near: string[] = [];
  const any: string[] = [];
  let lowest = '';
  let lowestLv = Infinity;
  for (const [id, b] of data.items) {
    if (b.minIlvl < lowestLv) {
      lowestLv = b.minIlvl;
      lowest = id;
    }
    if (b.minIlvl <= ilvl) {
      any.push(id);
      if (b.minIlvl >= ilvl - window) near.push(id);
    }
  }
  return rng.pick(near.length > 0 ? near : any) ?? lowest;
}

/**
 * One item of `rarity`. A legendary picks among its candidates (fixed base; ilvl raised to
 * the base's minIlvl); with no candidate it stays epic. `legendary` tells the caller to
 * reset pity.
 */
export function makeItem(
  data: GameData,
  rng: Rng,
  rarity: RarityId,
  ilvl: number,
  src: DropSource,
): GearItem {
  if (rarity === 'legendary') {
    const lid = rng.pick(legendaryCandidates(data, src));
    const leg = lid === undefined ? undefined : data.legendaries.get(lid);
    if (lid !== undefined && leg !== undefined) {
      const lv = Math.max(ilvl, data.items.get(leg.baseId)?.minIlvl ?? ilvl);
      return createItem(data, rng, leg.baseId, 'legendary', lv, lid);
    }
    return createItem(data, rng, pickBase(data, rng, ilvl), 'epic', ilvl);
  }
  return createItem(data, rng, pickBase(data, rng, ilvl), rarity, ilvl);
}

function pityAfter(pity: number, items: readonly GearItem[]): number {
  return items.some((it) => it.rarity === 'legendary') ? 0 : pity;
}

/** Drop table for a kill: an elite / boss stand-in uses tier_<tier> when it exists. */
export function dropTableFor(data: GameData, monsterId: string, tier: Tier): string {
  const mo = data.monsters.get(monsterId);
  const own = mo?.dropTableId ?? `tier_${tier}`;
  if (mo !== undefined && mo.tier !== tier && data.dropTables.has(`tier_${tier}`)) {
    return `tier_${tier}`;
  }
  return own;
}

/**
 * All drops for one kill (GDD 9.2): pity +1, equipment (count, rarity with tier multiplier
 * and magic find, pity upgrade of an epic, MVP minimum rarity), then rune, material and
 * soul card rolls. Any legendary resets pity to 0.
 */
export function rollKill(data: GameData, rng: Rng, ctx: KillContext, pity: number): LootRoll {
  let p = pity + 1;
  const table = data.dropTables.get(dropTableFor(data, ctx.monsterId, ctx.tier));
  const drops: Drop[] = [];
  if (table === undefined) return { drops, pity: p };
  const cfg = data.loot;
  const ilvl = ctx.level;
  if (rng.chance(table.equipChance)) {
    const [lo, hi] = table.equipCount;
    const n = rng.int(lo, hi);
    const items: GearItem[] = [];
    for (let i = 0; i < n; i++) {
      let rarity = rollRarity(data, rng, table.rareWeightMult, ctx.magicFind);
      if (
        rarity === 'epic' &&
        p >= cfg.legendaryPity &&
        legendaryCandidates(data, ctx).length > 0
      ) {
        rarity = 'legendary';
      }
      const item = makeItem(data, rng, rarity, ilvl, ctx);
      p = pityAfter(p, [item]);
      items.push(item);
    }
    const floor = table.guaranteeMinRarity;
    if (floor !== undefined && items.length > 0) {
      const need = rarityIndex(cfg, floor);
      const best = Math.max(...items.map((it) => rarityIndex(cfg, it.rarity)));
      if (best < need) {
        // the forced floor item is "the next epic" too: pity upgrades it (GDD 9.2 step 6)
        const forced =
          floor === 'epic' && p >= cfg.legendaryPity && legendaryCandidates(data, ctx).length > 0
            ? 'legendary'
            : floor;
        const item = makeItem(data, rng, forced, ilvl, ctx);
        p = pityAfter(p, [item]);
        items[items.length - 1] = item;
      }
    }
    for (const item of items) drops.push({ kind: 'item', item });
  }
  if (rng.chance(table.runeChance)) {
    const id = rng.pick([...data.runes.keys()]);
    if (id !== undefined) drops.push({ kind: 'rune', id });
  }
  if (rng.chance(table.materialChance)) {
    drops.push({ kind: 'material', id: cfg.materialId, count: 1 });
  }
  const cardId = data.monsters.get(ctx.monsterId)?.cardId;
  if (cardId !== undefined && rng.chance(table.cardChance * (1 + ctx.cardFind))) {
    drops.push({ kind: 'card', id: cardId });
  }
  return { drops, pity: p };
}

/**
 * The luk 100 passive's extra loot roll: one item with the normal rarity weights (no tier
 * multiplier, no pity increment or upgrade, no rune / card / material). A legendary from
 * it still resets pity.
 */
export function rollExtraLoot(
  data: GameData,
  rng: Rng,
  ctx: Omit<KillContext, 'cardFind'>,
  pity: number,
): LootRoll {
  const rarity = rollRarity(data, rng, 1, ctx.magicFind);
  const item = makeItem(data, rng, rarity, ctx.level, ctx);
  return { drops: [{ kind: 'item', item }], pity: pityAfter(pity, [item]) };
}
