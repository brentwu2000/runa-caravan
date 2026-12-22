import { SLOTS } from '@rune/core';
import { z } from 'zod';
import { Uuid } from './common.schema.js';

export const PreviewBody = z.strictObject({ characterId: Uuid, itemId: Uuid });
export const PreviewResponse = z.strictObject({
  slot: z.enum(SLOTS),
  seconds: z.number(),
  /** Training dummy of the compare fight (core compareTargetId). */
  targetId: z.string(),
  /** The compared member's own numbers (per second); a change is null = not comparable. */
  dpsBefore: z.number(),
  dpsAfter: z.number(),
  dpsChangePct: z.number().nullable(),
  takenBefore: z.number(),
  takenAfter: z.number(),
  takenChangePct: z.number().nullable(),
});
export type PreviewResponse = z.infer<typeof PreviewResponse>;
