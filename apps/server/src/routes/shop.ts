// GET /v1/shop (catalogue + today's remaining counts), POST /v1/shop/buy (M13 NPC shop,
// services/shop.ts). A purchase locks the players row; replays come from Idempotency-Key.
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.js';
import { withPlayerLocked } from '../db/tx.js';
import { route } from '../http.js';
import { shopBuy, shopCatalogue } from '../services/shop.js';
import { ShopBuyBody, ShopBuyResponse, ShopResponse } from './shop.schema.js';

export function shopRoutes(app: FastifyInstance, ctx: AppContext): void {
  route(app, ctx, {
    method: 'GET',
    url: '/v1/shop',
    auth: true,
    rateLimit: { max: 60, windowSec: 60 },
    response: ShopResponse,
    handler: async ({ accountId }) =>
      ShopResponse.parse(await shopCatalogue(ctx.data, ctx.db, accountId, ctx.now())),
  });

  route(app, ctx, {
    method: 'POST',
    url: '/v1/shop/buy',
    auth: true,
    rateLimit: { max: 60, windowSec: 60 },
    body: ShopBuyBody,
    response: ShopBuyResponse,
    handler: ({ accountId, body, idem }) =>
      withPlayerLocked(ctx.db, accountId, async (tx, player) => {
        const r = ShopBuyResponse.parse(
          await shopBuy(ctx.data, tx, accountId, player, body, ctx.now()),
        );
        await idem?.storeInTx(tx, 200, r);
        return r;
      }),
  });
}
