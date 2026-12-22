// Marketplace routes (GDD 15.4, ARCHITECTURE 3). Writes need Idempotency-Key; the seller
// of a sold listing gets WS market.sold + state.invalidate, the buyer's state comes back in
// the response.
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.js';
import { validationError } from '../errors.js';
import { route } from '../http.js';
import {
  BuyResponse,
  CancelResponse,
  ListBody,
  ListingIdBody,
  ListResponse,
  MineResponse,
  QuoteQuery,
  QuoteResponse,
  SearchQuery,
  SearchResponse,
} from './market.schema.js';

export function marketRoutes(app: FastifyInstance, ctx: AppContext): void {
  const m = ctx.market;

  route(app, ctx, {
    method: 'GET',
    url: '/v1/market/search',
    auth: true,
    rateLimit: { max: 60, windowSec: 60 },
    response: SearchResponse,
    handler: async ({ req, accountId }) => {
      const q = SearchQuery.safeParse(req.query ?? {});
      if (!q.success) throw validationError(q.error.issues);
      return m.search(accountId, q.data);
    },
  });

  route(app, ctx, {
    method: 'GET',
    url: '/v1/market/mine',
    auth: true,
    rateLimit: { max: 60, windowSec: 60 },
    response: MineResponse,
    handler: ({ accountId }) => m.mine(accountId),
  });

  route(app, ctx, {
    method: 'GET',
    url: '/v1/market/quote',
    auth: true,
    rateLimit: { max: 60, windowSec: 60 },
    response: QuoteResponse,
    handler: async ({ req, accountId }) => {
      const q = QuoteQuery.safeParse(req.query ?? {});
      if (!q.success) throw validationError(q.error.issues);
      return m.quote(accountId, q.data);
    },
  });

  route(app, ctx, {
    method: 'POST',
    url: '/v1/market/list',
    auth: true,
    rateLimit: { max: 20, windowSec: 3600 },
    body: ListBody,
    response: ListResponse,
    handler: ({ accountId, body, idem }) => m.list(accountId, body, idem),
  });

  route(app, ctx, {
    method: 'POST',
    url: '/v1/market/cancel',
    auth: true,
    rateLimit: { max: 30, windowSec: 3600 },
    body: ListingIdBody,
    response: CancelResponse,
    handler: ({ accountId, body, idem }) => m.cancel(accountId, body.listingId, idem),
  });

  route(app, ctx, {
    method: 'POST',
    url: '/v1/market/buy',
    auth: true,
    // the daily purchase cap itself is enforced in the database (MARKET_DAILY_LIMIT)
    rateLimit: { max: 30, windowSec: 60 },
    body: ListingIdBody,
    response: BuyResponse,
    handler: ({ accountId, body, idem }) => m.buy(accountId, body.listingId, idem),
  });
}
