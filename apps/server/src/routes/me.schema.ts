import { z } from 'zod';
import { CardsDto, CharacterDto, ItemDto, Uuid } from './common.schema.js';

export const MeResponse = z.strictObject({
  serverTime: z.number().int(),
  dataVersion: z.string(),
  account: z.strictObject({ id: Uuid, displayName: z.string() }),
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
  }),
  party: z.array(CharacterDto.extend({ equipment: z.array(ItemDto) })),
  bag: z.array(ItemDto),
  cards: CardsDto,
});
export type MeResponse = z.infer<typeof MeResponse>;
