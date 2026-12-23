// POST /v1/auth/guest (non-production, ALLOW_GUEST_LOGIN=1 for load tests, or the limited
// public demo DEMO_GUEST_LOGIN=1), /v1/auth/steam, /v1/auth/refresh.
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.js';
import { hashToken } from '../auth/jwt.js';
import { AppError } from '../errors.js';
import { route } from '../http.js';
import { demoGuestLogin, guestLogin, refresh, steamLogin } from '../services/auth.js';
import { GuestBody, RefreshBody, SteamBody, TokenResponse } from './auth.schema.js';

/** /auth/refresh limits per hour: per client IP (ceiling) and per account. */
export const REFRESH_PER_IP_HOUR = 600;
export const REFRESH_PER_ACCOUNT_HOUR = 30;

export function authRoutes(app: FastifyInstance, ctx: AppContext): void {
  const deps = {
    db: ctx.db,
    data: ctx.data,
    dataVersion: ctx.dataVersion,
    signer: ctx.signer,
    now: ctx.now,
  };

  // DEMO_GUEST_LOGIN=1 (any environment): limited demo accounts; it wins over the
  // unlimited modes (non-production, ALLOW_GUEST_LOGIN=1 load-test switch; config.ts)
  const demo = ctx.demoGuest;
  if (demo !== undefined) {
    route(app, ctx, {
      method: 'POST',
      url: '/v1/auth/guest',
      auth: false,
      rateLimit: { max: 60, windowSec: 3600, by: 'ip' },
      body: GuestBody,
      response: TokenResponse,
      handler: ({ req, body }) =>
        demoGuestLogin(
          deps,
          { config: demo, rateLimiter: ctx.rateLimiter, ip: req.ip },
          body?.guestId,
        ),
    });
  } else if (ctx.nodeEnv !== 'production' || ctx.allowGuestLogin) {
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
    // a high per-IP ceiling (shared IPs: dorms, cafes, mobile NAT) plus the real limit per
    // account, keyed by the account the presented token belongs to
    rateLimit: { max: REFRESH_PER_IP_HOUR, windowSec: 3600, by: 'ip' },
    body: RefreshBody,
    response: TokenResponse,
    handler: async ({ body }) => {
      const row = await ctx.db.refreshToken.findUnique({
        where: { tokenHash: hashToken(body.refreshToken) },
        select: { accountId: true },
      });
      if (row !== null) {
        await ctx.rateLimiter.hit(
          { name: 'auth.refresh.account', max: REFRESH_PER_ACCOUNT_HOUR, windowSec: 3600 },
          row.accountId,
        );
      }
      return refresh(deps, body.refreshToken);
    },
  });
}
