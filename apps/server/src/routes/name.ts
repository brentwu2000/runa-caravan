// PATCH /v1/me/name (GDD 15.1): choose a display name. Errors: NAME_INVALID (details.reason:
// length | chars | blocked | reserved), NAME_TAKEN, NAME_COOLDOWN (details.nextChangeAt).
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { route } from '../http.js';
import {
  changeDisplayName,
  loadIpBlocklist,
  type DisplayNameDeps,
} from '../services/displayName.js';

export const NameBody = z.strictObject({ displayName: z.string().max(100) });
export const NameResponse = z.strictObject({
  displayName: z.string(),
  nameChangedAt: z.number().int().nullable(),
  /** Earliest next rename (ms); 0 = allowed now. */
  nextChangeAt: z.number().int(),
});

export function nameRoutes(app: FastifyInstance, ctx: AppContext): void {
  const deps: DisplayNameDeps = {
    db: ctx.db,
    data: ctx.data,
    now: ctx.now,
    ipBlocklist: loadIpBlocklist(),
  };
  route(app, ctx, {
    method: 'PATCH',
    url: '/v1/me/name',
    auth: true,
    rateLimit: { max: 10, windowSec: 60 },
    body: NameBody,
    response: NameResponse,
    handler: ({ accountId, body, idem }) =>
      changeDisplayName(deps, accountId, body.displayName, idem),
  });
}
