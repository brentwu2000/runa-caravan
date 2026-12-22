// GET /v1/leaderboards, /v1/leaderboards/:id (level, cards), /v1/leaderboards/mvp/:mvpId
// (GDD 15.2): top N and the caller's own rank.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { route } from '../http.js';

const Entry = z.strictObject({
  rank: z.number().int(),
  accountId: z.uuid(),
  displayName: z.string(),
  value: z.number(),
  achievedAt: z.number().int(),
});

export const LeaderboardResponse = z.strictObject({
  board: z.string(),
  week: z.string().nullable(),
  entries: z.array(Entry),
  me: z
    .strictObject({ rank: z.number().int(), value: z.number(), achievedAt: z.number().int() })
    .nullable(),
});

const WeekQuery = z.strictObject({
  week: z
    .string()
    .regex(/^\d{4}-W\d{2}$/)
    .optional(),
});

export function leaderboardRoutes(app: FastifyInstance, ctx: AppContext): void {
  const lb = ctx.leaderboards;
  route(app, ctx, {
    method: 'GET',
    url: '/v1/leaderboards',
    auth: true,
    rateLimit: { max: 30, windowSec: 60 },
    response: z.strictObject({ boards: z.array(z.string()), week: z.string() }),
    handler: async () => ({ boards: lb.boards(), week: lb.week() }),
  });

  route(app, ctx, {
    method: 'GET',
    url: '/v1/leaderboards/:id',
    auth: true,
    rateLimit: { max: 30, windowSec: 60 },
    params: z.strictObject({ id: z.string().max(64) }),
    response: LeaderboardResponse,
    handler: ({ accountId, params }) => lb.view(lb.parse(params.id), accountId),
  });

  route(app, ctx, {
    method: 'GET',
    url: '/v1/leaderboards/mvp/:mvpId',
    auth: true,
    rateLimit: { max: 30, windowSec: 60 },
    params: z.strictObject({ mvpId: z.string().max(64) }),
    response: LeaderboardResponse,
    handler: ({ accountId, params, req }) => {
      const q = WeekQuery.safeParse(req.query);
      const week = q.success ? q.data.week : undefined;
      return lb.view(lb.parse(`mvp/${params.mvpId}`), accountId, week);
    },
  });
}
