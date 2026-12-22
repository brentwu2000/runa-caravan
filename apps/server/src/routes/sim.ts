// POST /v1/sim/preview: one-click gear compare (GDD 9.6). Read-only (no Idempotency-Key),
// at most once per 3 s per player.
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.js';
import { route } from '../http.js';
import { preview } from '../services/items.js';
import { PreviewBody, PreviewResponse } from './sim.schema.js';

export function simRoutes(app: FastifyInstance, ctx: AppContext): void {
  route(app, ctx, {
    method: 'POST',
    url: '/v1/sim/preview',
    auth: true,
    idempotent: false,
    rateLimit: { max: 1, windowSec: 3 },
    body: PreviewBody,
    response: PreviewResponse,
    handler: async ({ accountId, body }) =>
      PreviewResponse.parse(await preview(ctx.data, ctx.db, accountId, body)),
  });
}
