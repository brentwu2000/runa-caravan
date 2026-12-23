// Admin routes (ROADMAP M10 moderation tool): /v1/admin/*. Enabled only when ADMIN_TOKEN is
// set (otherwise not registered: 404). Header `x-admin-token`, compared in constant time.
import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import type { DevClock } from '../devClock.js';
import { AppError, validationError } from '../errors.js';
import { errorResponse } from '../http.js';
import { purgeDemoAccounts } from '../services/demo.js';
import { addDays, computeEconomyDay, listEconomyDays } from '../services/economy.js';
import { taipeiDay } from '../services/party.js';

const MuteBody = z.strictObject({
  accountId: z.uuid(),
  /** A name from online.chat.adminMuteMinutes (e.g. hour, day) or "permanent". */
  duration: z.string().min(1).max(32),
  note: z.string().max(500).optional(),
});
const UnmuteBody = z.strictObject({ accountId: z.uuid(), note: z.string().max(500).optional() });
const SpawnBody = z.strictObject({ mapId: z.string().min(1).max(64) });
const ReviewBody = z.strictObject({ actionId: z.coerce.number().int().min(1) });
const Day = z.iso.date();
const EconomyQuery = z.strictObject({ from: Day.optional(), to: Day.optional() });
const EconomyRunBody = z.strictObject({ day: Day });
const DemoPurgeBody = z
  .strictObject({
    /** Purge demo accounts with no activity for this many days. */
    inactiveDays: z.number().int().min(1).max(3650).default(14),
    /** Default true: report what would be purged. Pass false to delete. */
    dryRun: z.boolean().default(true),
    /** Most accounts deleted per call. */
    limit: z.number().int().min(1).max(5000).default(500),
  })
  .default({ inactiveDays: 14, dryRun: true, limit: 500 });
const DevClockBody = z
  .strictObject({
    /** Seconds to move the clock forward (0 = just report / run jobs). */
    advanceSec: z
      .number()
      .min(0)
      .max(366 * 86400)
      .default(0),
    /** Run the MVP, guild boss weekly and market expiry jobs once after moving. */
    runJobs: z.boolean().default(false),
  })
  .default({ advanceSec: 0, runJobs: false });
/** Longest economy report range per request (days). */
const ECONOMY_MAX_DAYS = 366;

function digest(s: string): Buffer {
  return createHash('sha256').update(s).digest();
}

/** Constant-time token check (hashes first so lengths never leak). */
export function adminTokenMatches(expected: string, given: unknown): boolean {
  if (typeof given !== 'string' || given === '') return false;
  return timingSafeEqual(digest(expected), digest(given));
}

function parse<T>(schema: z.ZodType<T>, v: unknown): T {
  const r = schema.safeParse(v);
  if (!r.success) throw validationError(r.error.issues);
  return r.data;
}

export function adminRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  token: string | undefined,
  devClock?: DevClock,
): void {
  if (token === undefined) return;
  const handle =
    (fn: (req: FastifyRequest) => Promise<unknown>) =>
    async (req: FastifyRequest, reply: FastifyReply) => {
      try {
        await ctx.rateLimiter.hit({ name: 'admin', max: 120, windowSec: 60 }, req.ip);
        if (!adminTokenMatches(token, req.headers['x-admin-token'])) {
          throw new AppError(401, 'ADMIN_UNAUTHORIZED', 'admin token required');
        }
        return reply.send(await fn(req));
      } catch (e) {
        const r = errorResponse(e, req);
        return reply.code(r.status).headers(r.headers).send(r.body);
      }
    };

  app.post(
    '/v1/admin/chat/mute',
    handle(async (req) => {
      const b = parse(MuteBody, req.body);
      const minutes =
        b.duration === 'permanent' ? null : ctx.data.online.chat.adminMuteMinutes[b.duration];
      if (minutes === undefined)
        throw new AppError(400, 'MUTE_DURATION_INVALID', 'unknown duration');
      const until = await ctx.chat.mute(b.accountId, minutes, b.note);
      return { accountId: b.accountId, mutedUntil: until };
    }),
  );

  app.post(
    '/v1/admin/chat/unmute',
    handle(async (req) => {
      const b = parse(UnmuteBody, req.body);
      await ctx.chat.unmute(b.accountId, b.note);
      return { accountId: b.accountId, mutedUntil: null };
    }),
  );

  // reports of the last 7 days grouped by reported account + auto-mutes awaiting review
  app.get(
    '/v1/admin/chat/reports',
    handle(async () => {
      const since = new Date(ctx.now() - 7 * 86400_000);
      const reports = await ctx.db.chatReport.findMany({
        where: { at: { gte: since } },
        orderBy: { at: 'desc' },
        take: 500,
        include: { message: { select: { text: true, channel: true, at: true } } },
      });
      const review = await ctx.db.moderationAction.findMany({
        where: { source: 'auto', reviewedAt: null },
        orderBy: { at: 'desc' },
        take: 200,
      });
      const ids = [
        ...new Set([...reports.map((r) => r.targetId), ...review.map((r) => r.accountId)]),
      ];
      const accounts = await ctx.db.account.findMany({
        where: { id: { in: ids } },
        select: { id: true, displayName: true, chatMutedUntil: true },
      });
      const acc = new Map(accounts.map((a) => [a.id, a]));
      const byTarget = new Map<string, typeof reports>();
      for (const r of reports) byTarget.set(r.targetId, [...(byTarget.get(r.targetId) ?? []), r]);
      return {
        targets: [...byTarget.entries()].map(([id, rs]) => ({
          accountId: id,
          displayName: acc.get(id)?.displayName ?? '',
          mutedUntil: acc.get(id)?.chatMutedUntil?.getTime() ?? null,
          distinctReporters: new Set(rs.map((r) => r.reporterId)).size,
          reports: rs.map((r) => ({
            messageId: r.messageId,
            reporterId: r.reporterId,
            reason: r.reason,
            at: r.at.getTime(),
            text: r.message.text,
            channel: r.message.channel,
          })),
        })),
        reviewQueue: review.map((a) => ({
          actionId: Number(a.id),
          accountId: a.accountId,
          displayName: acc.get(a.accountId)?.displayName ?? '',
          until: a.until?.getTime() ?? null,
          note: a.note,
          at: a.at.getTime(),
        })),
      };
    }),
  );

  app.post(
    '/v1/admin/chat/review',
    handle(async (req) => {
      const b = parse(ReviewBody, req.body);
      const { count } = await ctx.db.moderationAction.updateMany({
        where: { id: BigInt(b.actionId), reviewedAt: null },
        data: { reviewedAt: new Date(ctx.now()) },
      });
      return { reviewed: count === 1 };
    }),
  );

  // market review list (GDD 15.6): account pairs that trade with each other repeatedly
  app.get(
    '/v1/admin/market/flags',
    handle(async () => ({ flags: await ctx.market.flags() })),
  );

  // dev clock (never in production; buildApp refuses one there): move the server clock
  // forward and run the periodic jobs once, to test day / week rollovers end to end
  if (devClock !== undefined) {
    app.post(
      '/v1/admin/dev/clock',
      handle(async (req) => {
        const b = parse(DevClockBody, req.body);
        devClock.advance(b.advanceSec * 1000);
        const jobs = b.runJobs
          ? {
              mvp: await ctx.mvpScheduler.tick(),
              guildBossWeekly: await ctx.guildBossWeekly.tick(),
              marketExpiry: await ctx.marketExpiry.tick(),
            }
          : null;
        return { offsetMs: devClock.offsetMs, serverTime: ctx.now(), jobs };
      }),
    );
  }

  // spawn an MVP now (testing / live events)
  app.post(
    '/v1/admin/mvp/spawn',
    handle(async (req) => {
      const b = parse(SpawnBody, req.body);
      const eventId = await ctx.mvpScheduler.spawn(b.mapId);
      if (eventId === null) throw new AppError(409, 'MVP_ALREADY_ACTIVE', 'an MVP is already up');
      return { eventId };
    }),
  );

  // economy_daily reports (ARCHITECTURE 7), newest first; default: the last 30 Taipei days
  app.get(
    '/v1/admin/economy/daily',
    handle(async (req) => {
      const q = parse(EconomyQuery, req.query);
      const to = q.to ?? taipeiDay(ctx.now());
      const from = q.from ?? addDays(to, -29);
      if (from > to || addDays(from, ECONOMY_MAX_DAYS - 1) < to) {
        throw new AppError(400, 'VALIDATION_ERROR', `from..to must be 1-${ECONOMY_MAX_DAYS} days`);
      }
      return { from, to, days: await listEconomyDays(ctx.db, from, to) };
    }),
  );

  // (re)compute one day now, e.g. after a late fix; idempotent (overwrites the day's row)
  app.post(
    '/v1/admin/economy/daily/run',
    handle(async (req) => {
      const b = parse(EconomyRunBody, req.body);
      // only finished days: a partial report would never be recomputed by the job
      if (b.day >= taipeiDay(ctx.now())) {
        throw new AppError(400, 'VALIDATION_ERROR', 'day is not finished yet');
      }
      return { day: await computeEconomyDay(ctx.db, b.day, ctx.now()) };
    }),
  );

  // demo accounts (DEMO_GUEST_LOGIN): delete the inactive ones; dry run unless dryRun=false
  app.post(
    '/v1/admin/demo/purge',
    handle(async (req) => {
      const b = parse(DemoPurgeBody, req.body ?? undefined);
      return purgeDemoAccounts(ctx.db, ctx.leaderboards, ctx.now(), b);
    }),
  );
}
