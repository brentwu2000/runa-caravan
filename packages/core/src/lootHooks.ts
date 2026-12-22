// Connects loot rolls to Combat (hooks.onKill / onExtraLootRoll) and tallies drops for the
// sim and settle. The pity counter lives in the caller's LootState (start from
// players.legendaryPity, store it back afterwards); rolls share the combat's Rng.
import type { Combat, CombatHooks } from './combat.js';
import type { Combatant } from './combatant.js';
import type { GameData } from './data.js';
import { rollExtraLoot, rollKill, type Drop, type KillContext } from './loot.js';

export interface LootState {
  pity: number;
}

export interface DropSummary {
  /** rarity -> item count. */
  byRarity: Record<string, number>;
  items: number;
  cards: number;
  runes: number;
  materials: number;
  /** Legendary ids in drop order. */
  legendaries: string[];
  /** card id -> count. */
  cardIds: Record<string, number>;
  /** Combat time of the first legendary / card, -1 when none. */
  firstLegendarySec: number;
  firstCardSec: number;
}

export function emptyDropSummary(): DropSummary {
  return {
    byRarity: {},
    items: 0,
    cards: 0,
    runes: 0,
    materials: 0,
    legendaries: [],
    cardIds: {},
    firstLegendarySec: -1,
    firstCardSec: -1,
  };
}

/** Adds drops to `sum` (mutates it); `time` = combat seconds of the kill. */
export function tallyDrops(sum: DropSummary, drops: readonly Drop[], time: number): void {
  for (const d of drops) {
    switch (d.kind) {
      case 'item': {
        const r = d.item.rarity;
        sum.byRarity[r] = (sum.byRarity[r] ?? 0) + 1;
        sum.items += 1;
        if (r === 'legendary') {
          sum.legendaries.push(d.item.legendaryId ?? '');
          if (sum.firstLegendarySec < 0) sum.firstLegendarySec = time;
        }
        break;
      }
      case 'card':
        sum.cards += 1;
        sum.cardIds[d.id] = (sum.cardIds[d.id] ?? 0) + 1;
        if (sum.firstCardSec < 0) sum.firstCardSec = time;
        break;
      case 'rune':
        sum.runes += 1;
        break;
      case 'material':
        sum.materials += d.count;
        break;
    }
  }
}

/** Kill context of a monster combatant: effective tier, level, party magic / card find. */
export function killContext(combat: Combat, m: Combatant): KillContext {
  return {
    mapId: combat.mapId,
    monsterId: m.recordId,
    tier: m.tier,
    level: m.level,
    magicFind: combat.partyEconomy('magicFind'),
    cardFind: combat.partyEconomy('cardFind'),
  };
}

/**
 * Combat hooks that roll loot on every rewarded kill and extra loot roll, update
 * `state.pity`, and pass each non-empty drop list to `onDrops`.
 */
export function lootHooks(
  data: GameData,
  state: LootState,
  onDrops: (drops: Drop[], combat: Combat, monster: Combatant) => void,
): CombatHooks {
  return {
    onKill: (m, combat) => {
      const r = rollKill(data, combat.rng, killContext(combat, m), state.pity);
      state.pity = r.pity;
      if (r.drops.length > 0) onDrops(r.drops, combat, m);
    },
    onExtraLootRoll: (m, combat) => {
      const r = rollExtraLoot(data, combat.rng, killContext(combat, m), state.pity);
      state.pity = r.pity;
      onDrops(r.drops, combat, m);
    },
  };
}
