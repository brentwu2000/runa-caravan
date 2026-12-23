import { z } from 'zod';
import { NOTICE_KINDS } from '../services/notices.js';
import { CardsDto, CharacterDto, ItemDto, Uuid } from './common.schema.js';

export const RespecDto = z.strictObject({
  freeLeft: z.number().int().min(0),
  /** characterId -> gold of that member's next respec (0 while a free one is left). */
  nextCost: z.record(z.string(), z.number().int().min(0)),
});

export const MeResponse = z.strictObject({
  serverTime: z.number().int(),
  dataVersion: z.string(),
  account: z.strictObject({
    id: Uuid,
    displayName: z.string(),
    /** Last rename (ms); null = still the auto-generated name (first rename is free). */
    nameChangedAt: z.number().int().nullable(),
    /** Earliest next rename via PATCH /v1/me/name (ms); 0 = allowed now. */
    nextNameChangeAt: z.number().int(),
    /** Chat mute in force (until ms; 253402214400000 = permanent), or null. */
    chatMute: z
      .strictObject({ until: z.number().int(), reason: z.enum(['auto', 'admin']) })
      .nullable(),
  }),
  player: z.strictObject({
    level: z.number().int(),
    gold: z.number().int().min(0),
    mapId: z.string(),
    unlockedMaps: z.array(z.string()),
    lastSettledAt: z.number().int(),
    stateVersion: z.number().int(),
    legendaryPity: z.number().int(),
    bagCapacity: z.number().int(),
    filterRules: z.array(z.unknown()),
    materials: z.record(z.string(), z.number().int()),
    runes: z.record(z.string(), z.number().int()),
    autoBuild: z.boolean(),
    /** GDD 6.5 "go to the MVP when it appears" (POST /v1/idle/mvp-auto). */
    mvpAutoGo: z.boolean(),
    /** GDD 2.4 respec: free resets left today and each member's next reset cost (gold). */
    respec: RespecDto,
  }),
  party: z.array(CharacterDto.extend({ equipment: z.array(ItemDto) })),
  bag: z.array(ItemDto),
  cards: CardsDto,
  /** Unacknowledged notices, oldest first (at most 20); ack with POST /v1/notices/ack. */
  notices: z.array(
    z.strictObject({
      id: Uuid,
      kind: z.enum(NOTICE_KINDS),
      at: z.number().int(),
      data: z.record(z.string(), z.unknown()),
    }),
  ),
});
export type MeResponse = z.infer<typeof MeResponse>;
