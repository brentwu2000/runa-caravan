// POST /v1/mvp/challenge and GET /v1/mvp/current (GDD 6.5).
import type { FastifyInstance } from 'fastify';
import { mapGated } from '@rune/core';
import type { AppContext } from '../context.js';
import { route } from '../http.js';
import { eventDto, isOpen } from '../services/mvp.js';
import { jsonStrings } from '../services/player.js';
import { MvpChallengeBody, MvpChallengeResponse, MvpCurrentResponse } from './mvp.schema.js';

export function mvpRoutes(app: FastifyInstance, ctx: AppContext): void {
  route(app, ctx, {
    method: 'POST',
    url: '/v1/mvp/challenge',
    auth: true,
    // one attempt per appearance is enforced in the database; this caps floods
    rateLimit: { max: 10, windowSec: 60 },
    body: MvpChallengeBody,
    response: MvpChallengeResponse,
    handler: ({ accountId, body, idem }) => ctx.mvp.challenge(accountId, body.eventId, false, idem),
  });

  route(app, ctx, {
    method: 'GET',
    url: '/v1/mvp/current',
    auth: true,
    rateLimit: { max: 60, windowSec: 60 },
    response: MvpCurrentResponse,
    handler: async ({ accountId }) => {
      const now = ctx.now();
      const [events, player] = await Promise.all([
        ctx.db.mvpEvent.findMany({ where: { closedAt: null }, orderBy: { spawnedAt: 'asc' } }),
        ctx.db.player.findUnique({ where: { accountId }, select: { unlockedMaps: true } }),
      ]);
      const open = events.filter((e) => isOpen(e, now));
      const attempts = await ctx.db.mvpAttempt.findMany({
        where: { accountId, eventId: { in: open.map((e) => e.id) } },
      });
      const unlocked = jsonStrings(player?.unlockedMaps ?? []);
      const out = [];
      for (const e of open) {
        const mine = attempts.find((a) => a.eventId === e.id);
        out.push({
          ...(await eventDto(ctx.db, e)),
          canChallenge:
            mine === undefined &&
            !mapGated(ctx.data, e.mapId) &&
            (!ctx.data.online.mvp.requireMapUnlocked || unlocked.includes(e.mapId)),
          myAttempt: mine === undefined ? null : MvpChallengeResponse.parse(mine.result),
        });
      }
      return { serverTime: now, events: out, next: await ctx.mvpScheduler.nextSpawns() };
    },
  });
}
