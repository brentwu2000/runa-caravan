import { z } from 'zod';
import { Uuid } from './common.schema.js';

export const GuestBody = z.strictObject({ guestId: Uuid.optional() }).optional();
export const SteamBody = z.strictObject({ ticket: z.string().regex(/^[0-9a-fA-F]{2,4096}$/) });
export const RefreshBody = z.strictObject({ refreshToken: z.string().min(16).max(256) });

export const TokenResponse = z.strictObject({
  accountId: Uuid,
  accessToken: z.string(),
  accessExpiresInSec: z.number().int(),
  refreshToken: z.string(),
  refreshExpiresInSec: z.number().int(),
  /** Guest login only: keep it to log in to the same guest account again. */
  guestId: Uuid.optional(),
});
export type TokenResponse = z.infer<typeof TokenResponse>;
