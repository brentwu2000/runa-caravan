// Shared response shapes.
import {
  DISPLAY_STAT_KEYS,
  Effect,
  Rarity,
  SLOTS,
  itemDisplayStats,
  type GameData,
  type ItemInstance,
} from '@rune/core';
import { z } from 'zod';
import type { ItemRecord } from '../services/inventory.js';

export const Uuid = z.uuid();

export const ItemStatsDto = z.strictObject({
  atk: z.number().optional(),
  matk: z.number().optional(),
  def: z.number().optional(),
  mdef: z.number().optional(),
});

export const ItemDto = z.strictObject({
  id: Uuid,
  baseId: z.string(),
  slot: z.enum(SLOTS),
  rarity: Rarity,
  ilvl: z.number().int(),
  refine: z.number().int(),
  identified: z.boolean(),
  bound: z.boolean(),
  sockets: z.number().int(),
  cards: z.array(z.strictObject({ id: z.string(), gold: z.boolean().optional() })),
  location: z.enum(['inventory', 'equipped', 'market', 'mail']),
  characterId: Uuid.nullable(),
  /** Hidden until identified (GDD 9.6). */
  affixes: z
    .array(z.strictObject({ id: z.string(), value: z.number(), tier: z.number().int() }))
    .optional(),
  effects: z.array(Effect).optional(),
  legendaryId: z.string().optional(),
  /** Base stats after refine (core itemDisplayStats): non-zero keys only, 0.1 rounding.
   *  Affix / card bonuses are not included (see affixes / effects). */
  stats: ItemStatsDto,
});
export type ItemDto = z.infer<typeof ItemDto>;

export function toItemDto(data: GameData, r: ItemRecord): ItemDto {
  const it: ItemInstance = r.item;
  const identified = it.identified ?? true;
  const dto: ItemDto = {
    id: r.id,
    baseId: it.baseId ?? '',
    slot: it.slot,
    rarity: it.rarity ?? 'common',
    ilvl: it.ilvl ?? 1,
    refine: it.refine ?? 0,
    identified,
    bound: it.bound ?? false,
    sockets: it.sockets ?? 0,
    cards: (it.cards ?? []).map((c) => (c.gold === true ? { id: c.id, gold: true } : { id: c.id })),
    location: r.location,
    characterId: r.characterId,
    stats: itemDisplayStats(data, it),
  };
  if (identified) {
    dto.affixes = (it.affixes ?? []).map((a) => ({ id: a.id, value: a.value, tier: a.tier }));
    dto.effects = it.effects ?? [];
    if (it.legendaryId !== undefined) dto.legendaryId = it.legendaryId;
  }
  return dto;
}

export const CardsDto = z.record(
  z.string(),
  z.strictObject({ count: z.number().int().min(0), gold: z.number().int().min(0) }),
);

export const CharacterDto = z.strictObject({
  id: Uuid,
  slot: z.number().int(),
  classId: z.string(),
  level: z.number().int(),
  xp: z.number().int(),
  xpToNext: z.number().int(),
  allocated: z.record(z.string(), z.number()),
  skills: z.record(z.string(), z.number()),
  skillRunes: z.record(z.string(), z.array(z.string())),
  /** Player-chosen auto-cast order ([] = default). */
  autoCast: z.array(z.string()),
  /** Effective auto-cast bar the fight uses (core skillBar), in slot order. */
  skillBar: z.array(z.string()),
  /** Unspent attribute / skill points (the client shows them, never computes them). */
  attributePoints: z.number().int(),
  skillPoints: z.number().int(),
  /** Classes this member may change into right now (core promotableClasses; M20). */
  promotable: z.array(z.string()),
  /** Derived stats from core displayStats (gear, attributes, passives, card book; no
   *  buffs): maxHp, maxMp, atk, matk, def, mdef, hit, flee integers; aps, critChance,
   *  critDmg to 0.01. */
  derived: z.strictObject(
    Object.fromEntries(DISPLAY_STAT_KEYS.map((k) => [k, z.number()])) as Record<
      (typeof DISPLAY_STAT_KEYS)[number],
      z.ZodNumber
    >,
  ),
});
export type CharacterDto = z.infer<typeof CharacterDto>;

/** Empty JSON object or no body at all; unknown fields are rejected (strict). */
export const EmptyBody = z.strictObject({}).optional();
