import { MONSTER_FX, Rarity } from '@rune/core';
import { z } from 'zod';
import { CardsDto, CharacterDto, EmptyBody, ItemDto, Uuid } from './common.schema.js';

/** Settlement takes no parameters: the server clock decides dt (GDD 11.2). */
export const SettleBody = EmptyBody;

const Counts = z.strictObject({
  dropped: z.number().int(),
  kept: z.number().int(),
  salvaged: z.number().int(),
  sold: z.number().int(),
});

export const SettleSummaryDto = z.strictObject({
  dtSec: z.number(),
  discardedSec: z.number(),
  offline: z.boolean(),
  requestedMapId: z.string(),
  mapId: z.string(),
  fallback: z.boolean(),
  kills: z.number().int(),
  killsByMonster: z.record(z.string(), z.number().int()),
  killsByTier: z.record(z.string(), z.number().int()),
  xp: z.number(),
  xpByMember: z.array(z.number()),
  gold: z.number(),
  killGold: z.number(),
  sellGold: z.number(),
  levelUps: z.number().int(),
  levelsGained: z.array(z.number().int()),
  items: z.partialRecord(Rarity, Counts),
  cards: z.array(z.string()),
  newCards: z.array(z.string()),
  runes: z.array(z.string()),
  materials: z.number(),
  salvageOre: z.number(),
  legendaries: z.array(z.string()),
  extraLootRolls: z.number(),
  bulk: z.boolean(),
  /** Items the full-bag rule salvaged (GDD 9.7), apart from filter salvage: new drops that
   *  did not fit plus bag items pushed out (those ids are in state.destroyedItemIds). */
  bagFullSalvaged: z.number().int(),
  /** Guild tech bonus in effect for this settlement, percent by stat (e.g. {xpGain: 4,
   *  goldFind: 3, maxHp: 3}); {} without a guild. Already included in xp / gold. */
  guildBonus: z.record(z.string(), z.number()),
  /** The kept new items (stored with ids). */
  drops: z.array(ItemDto),
  /** Whether the requested map is clearable with the current loadout (GDD 5.5 hint). */
  canClear: z.boolean(),
  /** Why it is not (last stuck cause of the efficiency run). */
  stuckReason: z.enum(['low_damage', 'burst_death', 'resist_gap']).optional(),
  /** Per member (party order): level before and after this settlement. levelUps is the
   *  party total (sum of levelsGained). */
  memberLevels: z.array(z.strictObject({ from: z.number().int(), to: z.number().int() })),
  /** Present when the server retreated from the requested map (GDD 5.5): the player's map is
   *  now toMapId (state.mapId). reason = the requested map's stuck cause, when known. */
  retreat: z
    .strictObject({
      fromMapId: z.string(),
      toMapId: z.string(),
      reason: z.enum(['low_damage', 'burst_death', 'resist_gap']).optional(),
    })
    .optional(),
});

export const ScriptEventDto = z.strictObject({
  tMs: z.number().int(),
  kind: z.enum([
    'spawn',
    'kill',
    'drop',
    'card',
    'reaction',
    'levelUp',
    'death',
    'bossHp',
    'cast',
    'summon',
    'ability',
    'hit',
    'charge',
    'peel',
  ]),
  monsterId: z.string().optional(),
  /** Drops: legendary id or base id (display); cards: card id. */
  itemId: z.string().optional(),
  /** Kept drops: uuid of the stored item (summary.drops / state.newItems). */
  itemUid: Uuid.optional(),
  rarity: Rarity.optional(),
  action: z.enum(['keep', 'salvage', 'sell']).optional(),
  reaction: z.string().optional(),
  member: z.number().int().optional(),
  level: z.number().int().optional(),
  hpPct: z.number().optional(),
  /** cast: skill id (skills.json fx says which cue). */
  skillId: z.string().optional(),
  /** summon: combat.summons id and how long it stays. */
  summonId: z.string().optional(),
  durationMs: z.number().int().optional(),
  /** ability: how many monsters a summoning cue brings (summonId, for durationMs). */
  count: z.number().int().optional(),
  /** ability: the monster trigger's display cue (MVP fights). */
  fx: z.enum(MONSTER_FX).optional(),
  /** M25 ability (frost_stomp): the party status and the stacks it now holds. */
  status: z.string().optional(),
  stacks: z.number().int().optional(),
  /** M23 monster instance in this script (settle: 1, 2, ...; MVP / guild boss: combat uid). */
  uid: z.number().int().optional(),
  /** hit: the monster attacks `member` (default: `member` attacks monster `uid`). */
  incoming: z.boolean().optional(),
  attack: z.enum(['melee', 'ranged', 'cast']).optional(),
  /** hit (MVP / guild boss): crit or miss; absent = a normal hit. */
  result: z.enum(['crit', 'miss']).optional(),
  /** charge: arrival (or interception) time; intercepted = the front-row member who stopped it. */
  endMs: z.number().int().optional(),
  intercepted: z.number().int().optional(),
});

export const SettleResponse = z.strictObject({
  summary: SettleSummaryDto,
  script: z.array(ScriptEventDto),
  state: z.strictObject({
    stateVersion: z.number().int(),
    lastSettledAt: z.number().int(),
    level: z.number().int(),
    gold: z.number().int().min(0),
    mapId: z.string(),
    unlockedMaps: z.array(z.string()),
    legendaryPity: z.number().int(),
    party: z.array(CharacterDto),
    newItems: z.array(ItemDto),
    destroyedItemIds: z.array(Uuid),
    /** Only the changed card records. */
    cards: CardsDto,
    materials: z.record(z.string(), z.number().int()),
    runes: z.record(z.string(), z.number().int()),
    bagCount: z.number().int(),
  }),
});
export type SettleResponse = z.infer<typeof SettleResponse>;

/** GDD 6.5 "go to the MVP when it appears" switch. */
export const MvpAutoBody = z.strictObject({ enabled: z.boolean() });
export const MvpAutoResponse = z.strictObject({
  stateVersion: z.number().int(),
  mvpAutoGo: z.boolean(),
});
export type MvpAutoResponse = z.infer<typeof MvpAutoResponse>;

export const MapBody = z.strictObject({ mapId: z.string().min(1).max(64) });
export const MapResponse = z.strictObject({
  mapId: z.string(),
  stateVersion: z.number().int(),
});
export type MapResponse = z.infer<typeof MapResponse>;
