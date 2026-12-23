// MVP event shapes (GDD 6.5): POST /v1/mvp/challenge, GET /v1/mvp/current, WS mvp.*.
import { z } from 'zod';
import { CardsDto, ItemDto, Uuid } from './common.schema.js';
import { ScriptEventDto } from './idle.schema.js';

export const MvpChallengeBody = z.strictObject({ eventId: Uuid });

export const MvpChallengeResponse = z.strictObject({
  eventId: Uuid,
  mvpId: z.string(),
  mapId: z.string(),
  /** Run by the scheduler for an mvp_auto_go player. */
  auto: z.boolean(),
  killed: z.boolean(),
  /** Kill time (killed) or fight length. */
  seconds: z.number(),
  /** Damage on the MVP itself (top-damage ranking). */
  damage: z.number().int(),
  deaths: z.number().int(),
  wiped: z.boolean(),
  /** Always false since 2026-12-23: the first kill is decided when the window closes
   *  (earliest attempt time + fight seconds; mvp.firstKill / mvp.end and an
   *  `mvp_first_kill` notice); kept for older clients. bonusDrops is then always []. */
  firstKill: z.boolean(),
  /** Gold credited: fight gold + filter sales. */
  gold: z.number().int(),
  /** Kept items of the fight / of the first-kill bonus roll (stored, with ids). */
  drops: z.array(ItemDto),
  bonusDrops: z.array(ItemDto),
  cards: z.array(z.string()),
  newCards: z.array(z.string()),
  runes: z.array(z.string()),
  /** Materials credited (drops + salvage ore). */
  materials: z.record(z.string(), z.number().int()),
  script: z.array(ScriptEventDto),
  state: z.strictObject({
    stateVersion: z.number().int(),
    gold: z.number().int().min(0),
    legendaryPity: z.number().int(),
    newItems: z.array(ItemDto),
    destroyedItemIds: z.array(Uuid),
    cards: CardsDto,
    materials: z.record(z.string(), z.number().int()),
    runes: z.record(z.string(), z.number().int()),
    bagCount: z.number().int(),
  }),
});
export type MvpChallengeResponse = z.infer<typeof MvpChallengeResponse>;

const Who = z.strictObject({ accountId: Uuid, displayName: z.string() });

export const MvpEventDto = z.strictObject({
  eventId: Uuid,
  mvpId: z.string(),
  mapId: z.string(),
  spawnedAt: z.number().int(),
  closesAt: z.number().int(),
  firstKill: Who.extend({ seconds: z.number() }).nullable(),
});
export type MvpEventDto = z.infer<typeof MvpEventDto>;

export const MvpCurrentResponse = z.strictObject({
  serverTime: z.number().int(),
  events: z.array(
    MvpEventDto.extend({
      /** Map unlocked and no attempt yet. */
      canChallenge: z.boolean(),
      /** Own attempt (manual or auto-go), with its script for playback. */
      myAttempt: MvpChallengeResponse.nullable(),
    }),
  ),
  /** Seconds until the next spawn per MVP map (when scheduled). */
  next: z.array(z.strictObject({ mapId: z.string(), mvpId: z.string(), at: z.number().int() })),
});
export type MvpCurrentResponse = z.infer<typeof MvpCurrentResponse>;

export const MvpEndDto = z.strictObject({
  eventId: Uuid,
  mvpId: z.string(),
  mapId: z.string(),
  closedAt: z.number().int(),
  attempts: z.number().int(),
  firstKill: Who.extend({ seconds: z.number() }).nullable(),
  topDamage: Who.extend({ damage: z.number().int(), seconds: z.number() }).nullable(),
});
export type MvpEndDto = z.infer<typeof MvpEndDto>;
