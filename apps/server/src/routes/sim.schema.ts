import { SLOTS } from '@rune/core';
import { z } from 'zod';
import { Uuid } from './common.schema.js';

export const PreviewBody = z.strictObject({ characterId: Uuid, itemId: Uuid });
export const PreviewResponse = z.strictObject({
  slot: z.enum(SLOTS),
  seconds: z.number(),
  dpsBefore: z.number(),
  dpsAfter: z.number(),
  dpsChangePct: z.number(),
  takenBefore: z.number(),
  takenAfter: z.number(),
  takenChangePct: z.number(),
});
export type PreviewResponse = z.infer<typeof PreviewResponse>;
