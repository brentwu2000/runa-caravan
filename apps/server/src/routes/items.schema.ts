import { FilterRule } from '@rune/core';
import { z } from 'zod';
import { CardsDto, ItemDto, Uuid } from './common.schema.js';

const Id = z.string().min(1).max(64);
const Materials = z.record(z.string(), z.number().int());

export const SalvageBody = z.strictObject({
  itemIds: z
    .array(Uuid)
    .min(1)
    .max(100)
    .refine((ids) => new Set(ids).size === ids.length, 'duplicate item ids'),
});

export const SalvageResponse = z.strictObject({
  salvagedItemIds: z.array(Uuid),
  ore: z.number().int().min(0),
  materials: Materials,
  stateVersion: z.number().int(),
});
export type SalvageResponse = z.infer<typeof SalvageResponse>;

/** Every single-item write answers with the new item and the player's resources. */
export const ItemWriteResponse = z.strictObject({
  stateVersion: z.number().int(),
  item: ItemDto,
  gold: z.number().int().min(0),
  materials: Materials,
});

export const IdentifyBody = z.strictObject({
  itemId: Uuid,
  /** gold: 50 × ilvl; scroll: loot.identifyScrollCost materials (GDD 9.6). */
  payWith: z.enum(['gold', 'scroll']).default('gold'),
});
export const IdentifyResponse = ItemWriteResponse.extend({ costGold: z.number().int().min(0) });
export type IdentifyResponse = z.infer<typeof IdentifyResponse>;

export const RefineBody = z.strictObject({
  itemId: Uuid,
  /** Spend loot.guardCost if a failure would downgrade the item (GDD 9.5). */
  guard: z.boolean().default(false),
});
export const RefineResponse = ItemWriteResponse.extend({
  success: z.boolean(),
  from: z.number().int(),
  to: z.number().int(),
  guardUsed: z.boolean(),
  cost: z.strictObject({ ore: z.number().int(), gold: z.number().int() }),
});
export type RefineResponse = z.infer<typeof RefineResponse>;

export const ReforgeBody = z.strictObject({
  itemId: Uuid,
  affixIndex: z.number().int().min(0).max(15),
});
export type ReforgeResponse = z.infer<typeof ItemWriteResponse>;

export const SocketBody = z.discriminatedUnion('action', [
  /** Diamond chisel: +1 socket on an epic or better item. */
  z.strictObject({ action: z.literal('addSocket'), itemId: Uuid }),
  /** Socket a loose card (gold: a gold card) into a free socket. */
  z.strictObject({
    action: z.literal('insertCard'),
    itemId: Uuid,
    cardId: Id,
    gold: z.boolean().default(false),
  }),
]);
export const SocketResponse = ItemWriteResponse.extend({ cards: CardsDto });
export type SocketResponse = z.infer<typeof SocketResponse>;

/** Soul pliers (GDD 10): the bag item is destroyed, its cards return to the loose pool. */
export const ExtractCardsBody = z.strictObject({ itemId: Uuid });
export const ExtractCardsResponse = z.strictObject({
  stateVersion: z.number().int(),
  destroyedItemId: Uuid,
  /** Card ids taken out (a gold card appears once per card). */
  extracted: z.array(z.string()),
  /** The changed card records. */
  cards: CardsDto,
  materials: Materials,
});
export type ExtractCardsResponse = z.infer<typeof ExtractCardsResponse>;

/** At most this many pickup filter rules (first match wins, GDD 9.7). */
export const MAX_FILTER_RULES = 32;

export const FilterBody = z.strictObject({
  rules: z.array(FilterRule).max(MAX_FILTER_RULES),
});
export const FilterResponse = z.strictObject({
  stateVersion: z.number().int(),
  rules: z.array(FilterRule),
});
export type FilterResponse = z.infer<typeof FilterResponse>;
