// POST /v1/auth/guest (non-production, or ALLOW_GUEST_LOGIN=1 for load tests), /v1/auth/steam, /v1/auth/refresh.
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.js';
import { AppError } from '../errors.js';
import { route } from '../http.js';
import { guestLogin, refresh, steamLogin } from '../services/auth.js';
import { GuestBody, RefreshBody, SteamBody, TokenResponse } from './auth.schema.js';

export function authRoutes(app: FastifyInstance, ctx: AppContext): void {
  const deps = {
    db: ctx.db,
    data: ctx.data,
    dataVersion: ctx.dataVersion,
    signer: ctx.signer,
    now: ctx.now,
  };

  // production: only with the load-test switch ALLOW_GUEST_LOGIN=1 (config.ts)
  if (ctx.nodeEnv !== 'production' || ctx.allowGuestLogin) {
    route(app, ctx, {
      method: 'POST',
      url: '/v1/auth/guest',
      auth: false,
      body: GuestBody,
      response: TokenResponse,
      handler: ({ body }) => guestLogin(deps, body?.guestId),
    });
  }

  route(app, ctx, {
    method: 'POST',
    url: '/v1/auth/steam',
    auth: false,
    rateLimit: { max: 10, windowSec: 60, by: 'ip' },
    body: SteamBody,
    response: TokenResponse,
    handler: ({ body }) => {
      if (ctx.steam === undefined) {
        throw new AppError(503, 'STEAM_UNAVAILABLE', 'steam login is not configured');
      }
      return steamLogin(deps, ctx.steam, body.ticket);
    },
  });

  route(app, ctx, {
    method: 'POST',
    url: '/v1/auth/refresh',
    auth: false,
    rateLimit: { max: 30, windowSec: 3600, by: 'ip' },
    body: RefreshBody,
    response: TokenResponse,
    handler: ({ body }) => refresh(deps, body.refreshToken),
  });
}
