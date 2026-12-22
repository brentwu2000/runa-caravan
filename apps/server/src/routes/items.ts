// POST /v1/items/salvage (batch). Other item operations: ROADMAP M7.
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.js';
import { withPlayerLocked } from '../db/tx.js';
import { route } from '../http.js';
import { salvageItems } from '../services/items.js';
import { SalvageBody, SalvageResponse } from './items.schema.js';

export function itemRoutes(app: FastifyInstance, ctx: AppContext): void {
  route(app, ctx, {
    method: 'POST',
    url: '/v1/items/salvage',
    auth: true,
    rateLimit: { max: 60, windowSec: 60 },
    body: SalvageBody,
    response: SalvageResponse,
    handler: ({ accountId, body, idem }) =>
      withPlayerLocked(ctx.db, accountId, async (tx, player) => {
        const r = await salvageItems(ctx.data, tx, accountId, player, body.itemIds);
        const res = SalvageResponse.parse({ salvagedItemIds: body.itemIds, ...r });
        await idem?.storeInTx(tx, 200, res);
        return res;
      }),
  });
}
