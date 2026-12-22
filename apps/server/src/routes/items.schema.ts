import { z } from 'zod';
import { Uuid } from './common.schema.js';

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
  materials: z.record(z.string(), z.number().int()),
  stateVersion: z.number().int(),
});
export type SalvageResponse = z.infer<typeof SalvageResponse>;
