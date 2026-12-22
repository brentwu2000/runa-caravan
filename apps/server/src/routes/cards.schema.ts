import { z } from 'zod';
import { CardsDto } from './common.schema.js';

export const FuseBody = z.strictObject({ cardId: z.string().min(1).max(64) });
export const FuseResponse = z.strictObject({
  stateVersion: z.number().int(),
  /** The changed card record. */
  cards: CardsDto,
});
export type FuseResponse = z.infer<typeof FuseResponse>;
