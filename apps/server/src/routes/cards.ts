// POST /v1/cards/fuse: fuseCount loose cards -> one gold card (GDD 10).
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.js';
import { withPlayerLocked } from '../db/tx.js';
import { route } from '../http.js';
import { fuseCard } from '../services/items.js';
import { FuseBody, FuseResponse } from './cards.schema.js';

export function cardRoutes(app: FastifyInstance, ctx: AppContext): void {
  route(app, ctx, {
    method: 'POST',
    url: '/v1/cards/fuse',
    auth: true,
    rateLimit: { max: 60, windowSec: 60 },
    body: FuseBody,
    response: FuseResponse,
    handler: ({ accountId, body, idem }) =>
      withPlayerLocked(ctx.db, accountId, async (tx, player) => {
        const r = FuseResponse.parse(await fuseCard(ctx.data, tx, accountId, player, body.cardId));
        await idem?.storeInTx(tx, 200, r);
        return r;
      }),
  });
}
