import { ATTRIBUTES, SLOTS } from '@rune/core';
import { z } from 'zod';
import { CharacterDto, ItemDto, Uuid } from './common.schema.js';
import { RespecDto } from './me.schema.js';

const Id = z.string().min(1).max(64);

export const MemberDto = CharacterDto.extend({ equipment: z.array(ItemDto) });

/** Responses of the party writes: the changed member and the player's gold. */
export const PartyResponse = z.strictObject({
  stateVersion: z.number().int(),
  gold: z.number().int().min(0),
  character: MemberDto,
});
export type PartyResponse = z.infer<typeof PartyResponse>;

/** itemId null unequips the slot into the bag. */
export const EquipBody = z.strictObject({
  characterId: Uuid,
  slot: z.enum(SLOTS),
  itemId: Uuid.nullable(),
});

export const StatsBody = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('allocate'),
    characterId: Uuid,
    points: z
      .partialRecord(z.enum(ATTRIBUTES), z.number().int().min(1).max(1000))
      .refine((p) => Object.keys(p).length > 0, 'no points given'),
  }),
  z.strictObject({ action: z.literal('auto'), characterId: Uuid }),
  /** Respec (GDD 2.4): daily free, then gold. */
  z.strictObject({ action: z.literal('reset'), characterId: Uuid }),
  /** Level-ups auto-allocate attributes and auto-learn skills. */
  z.strictObject({ action: z.literal('autoBuild'), enabled: z.boolean() }),
]);

export const StatsResponse = z.strictObject({
  stateVersion: z.number().int(),
  gold: z.number().int().min(0),
  character: MemberDto.optional(),
  /** Gold paid for a reset (0 = the daily free one). */
  feeGold: z.number().int().min(0).optional(),
  autoBuild: z.boolean().optional(),
  /** Respec status after the write (not on autoBuild). */
  respec: RespecDto.optional(),
});
export type StatsResponse = z.infer<typeof StatsResponse>;

export const SkillsBody = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('learn'),
    characterId: Uuid,
    skillId: Id,
    levels: z.number().int().min(1).max(20).default(1),
  }),
  z.strictObject({ action: z.literal('auto'), characterId: Uuid }),
  z.strictObject({ action: z.literal('reset'), characterId: Uuid }),
  /** Replaces the runes slotted into a learned active skill ([] clears them). */
  z.strictObject({
    action: z.literal('runes'),
    characterId: Uuid,
    skillId: Id,
    runeIds: z.array(Id).max(4),
  }),
  /** Auto-cast order (GDD 4.2): learned active skills, at most combat.autoCast.maxSkills; [] = default. */
  z.strictObject({
    action: z.literal('order'),
    characterId: Uuid,
    skillIds: z.array(Id).max(16),
  }),
]);

export const SkillsResponse = PartyResponse.extend({
  feeGold: z.number().int().min(0),
  respec: RespecDto,
});
export type SkillsResponse = z.infer<typeof SkillsResponse>;

export const ClassChangeBody = z.strictObject({ characterId: Uuid, classId: Id });
export const ClassChangeResponse = PartyResponse.extend({
  unequippedItemIds: z.array(Uuid),
  /** Class starter gear created by this change (online.account.classStarterItems). */
  grantedItemIds: z.array(Uuid),
  /** The class change returned the member's attribute and skill points (free respec; with
   *  auto build on they are already re-spread for the new class). */
  pointsReset: z.boolean(),
});
export type ClassChangeResponse = z.infer<typeof ClassChangeResponse>;
