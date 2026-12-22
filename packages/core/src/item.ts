// Minimal item instance (M2): just the fields stats / effects read. M4 extends it with
// rarity, ilvl, affix rolls, identification and binding. Plain JSON-serializable data.
import type { ATTRIBUTES, Effect, SLOTS } from './schemas.js';

export type SlotId = (typeof SLOTS)[number];
export type AttributeId = (typeof ATTRIBUTES)[number];

/** A soul card socketed into an item; gold cards scale positive values by loot.cards.goldMultiplier. */
export interface CardEntry {
  id: string;
  gold?: boolean;
}

export interface ItemInstance {
  /** Server-assigned instance id (M4). */
  uid?: string;
  /** items.json base id; base atk / matk / def / mdef are used when the instance has none. */
  baseId?: string;
  slot: SlotId;
  /** Rolled base values. Undefined -> the base item's value (or 0 without a base). */
  atk?: number;
  matk?: number;
  def?: number;
  mdef?: number;
  /** Refine level (GDD 9.5); weapons scale atk / matk, other slots scale def. */
  refine?: number;
  /** Affix / implicit / legendary effects, already rolled to concrete values. */
  effects?: Effect[];
  cards?: CardEntry[];
  sockets?: number;
}
