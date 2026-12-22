// Guild and guild boss routes (GDD 15.3, ARCHITECTURE 3). Writes need Idempotency-Key and
// return GuildActionResponse (guild boss attack: GuildBossAttackResponse).
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { validationError } from '../errors.js';
import { route } from '../http.js';
import {
  CreateGuildBody,
  DonateBody,
  EmptyBody,
  GuildActionResponse,
  GuildBossAttackResponse,
  GuildBossLeaderboardResponse,
  GuildBossStatusResponse,
  GuildDetailDto,
  GuildIdParams,
  GuildListQuery,
  GuildListResponse,
  MyGuildResponse,
  TargetBody,
  TechBody,
} from './guilds.schema.js';

const WeekQuery = z.strictObject({
  week: z
    .string()
    .regex(/^\d{4}-W\d{2}$/)
    .optional(),
});

/** Applications + withdrawals per account (shared window). */
export const APPLICATION_LIMIT = { max: 10, windowSec: 600 } as const;

export function guildRoutes(app: FastifyInstance, ctx: AppContext): void {
  const g = ctx.guilds;
  const manage = { max: 30, windowSec: 60 };

  route(app, ctx, {
    method: 'POST',
    url: '/v1/guilds',
    auth: true,
    rateLimit: { max: 5, windowSec: 3600 },
    body: CreateGuildBody,
    response: GuildActionResponse,
    handler: ({ accountId, body, idem }) => g.create(accountId, body.name, idem),
  });

  route(app, ctx, {
    method: 'GET',
    url: '/v1/guilds',
    auth: true,
    rateLimit: { max: 60, windowSec: 60 },
    response: GuildListResponse,
    handler: async ({ req }) => {
      const q = GuildListQuery.safeParse(req.query ?? {});
      if (!q.success) throw validationError(q.error.issues);
      return g.list(q.data.q, q.data.page);
    },
  });

  route(app, ctx, {
    method: 'GET',
    url: '/v1/guilds/mine',
    auth: true,
    rateLimit: { max: 60, windowSec: 60 },
    response: MyGuildResponse,
    handler: ({ accountId }) => g.mine(accountId),
  });

  route(app, ctx, {
    method: 'GET',
    url: '/v1/guilds/:id',
    auth: true,
    rateLimit: { max: 60, windowSec: 60 },
    params: GuildIdParams,
    response: GuildDetailDto,
    handler: ({ accountId, params }) => g.detail(ctx.db, params.id, accountId),
  });

  const simple = (
    path: string,
    run: (
      accountId: string,
      guildId: string,
      idem: Parameters<typeof g.apply>[2],
    ) => Promise<GuildActionResponse>,
  ): void =>
    route(app, ctx, {
      method: 'POST',
      url: `/v1/guilds/:id/${path}`,
      auth: true,
      rateLimit: manage,
      params: GuildIdParams,
      body: EmptyBody,
      response: GuildActionResponse,
      handler: ({ accountId, params, idem }) => run(accountId, params.id, idem),
    });
  const targeted = (
    path: string,
    run: (
      accountId: string,
      guildId: string,
      target: string,
      idem: Parameters<typeof g.apply>[2],
    ) => Promise<GuildActionResponse>,
  ): void =>
    route(app, ctx, {
      method: 'POST',
      url: `/v1/guilds/:id/${path}`,
      auth: true,
      rateLimit: manage,
      params: GuildIdParams,
      body: TargetBody,
      response: GuildActionResponse,
      handler: ({ accountId, params, body, idem }) =>
        run(accountId, params.id, body.accountId, idem),
    });

  // apply and withdraw share one per-account budget: each pushes guild.update to the
  // officers, so apply / withdraw cycles must not become a notification flood
  const applications = (accountId: string): Promise<void> =>
    ctx.rateLimiter.hit({ name: 'guild-applications', ...APPLICATION_LIMIT }, accountId);
  simple('apply', async (a, id, idem) => {
    await applications(a);
    return g.apply(a, id, idem);
  });
  simple('withdraw', async (a, id, idem) => {
    await applications(a);
    return g.withdraw(a, id, idem);
  });
  simple('leave', (a, id, idem) => g.leave(a, id, idem));
  simple('level-up', (a, id, idem) => g.levelUp(a, id, idem));
  targeted('approve', (a, id, t, idem) => g.approve(a, id, t, idem));
  targeted('reject', (a, id, t, idem) => g.reject(a, id, t, idem));
  targeted('kick', (a, id, t, idem) => g.kick(a, id, t, idem));
  targeted('promote', (a, id, t, idem) => g.setRole(a, id, t, 'officer', idem));
  targeted('demote', (a, id, t, idem) => g.setRole(a, id, t, 'member', idem));
  targeted('transfer', (a, id, t, idem) => g.transfer(a, id, t, idem));

  route(app, ctx, {
    method: 'POST',
    url: '/v1/guilds/:id/donate',
    auth: true,
    rateLimit: manage,
    params: GuildIdParams,
    body: DonateBody,
    response: GuildActionResponse,
    handler: ({ accountId, params, body, idem }) =>
      g.donate(accountId, params.id, body.currency, body.amount, idem),
  });

  route(app, ctx, {
    method: 'POST',
    url: '/v1/guilds/:id/tech',
    auth: true,
    rateLimit: manage,
    params: GuildIdParams,
    body: TechBody,
    response: GuildActionResponse,
    handler: ({ accountId, params, body, idem }) =>
      g.upgradeTech(accountId, params.id, body.techId, idem),
  });

  route(app, ctx, {
    method: 'POST',
    url: '/v1/guilds/:id/boss/attack',
    auth: true,
    // the daily limit (attemptsPerDay) is enforced in the database; this caps floods
    rateLimit: { max: 10, windowSec: 60 },
    params: GuildIdParams,
    body: EmptyBody,
    response: GuildBossAttackResponse,
    handler: ({ accountId, params, idem }) => ctx.guildBoss.attack(accountId, params.id, idem),
  });

  route(app, ctx, {
    method: 'GET',
    url: '/v1/guilds/:id/boss',
    auth: true,
    rateLimit: { max: 60, windowSec: 60 },
    params: GuildIdParams,
    response: GuildBossStatusResponse,
    handler: ({ accountId, params }) => ctx.guildBoss.status(accountId, params.id),
  });

  route(app, ctx, {
    method: 'GET',
    url: '/v1/leaderboards/guildboss',
    auth: true,
    rateLimit: { max: 30, windowSec: 60 },
    response: GuildBossLeaderboardResponse,
    handler: async ({ accountId, req }) => {
      const q = WeekQuery.safeParse(req.query ?? {});
      if (!q.success) throw validationError(q.error.issues);
      return ctx.guildBoss.leaderboard(accountId, q.data.week);
    },
  });
}
