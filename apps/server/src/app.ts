// Fastify app factory. Tests call buildApp with their own database, Redis and clock.
import type { DevClock } from './devClock.js';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import websocket from '@fastify/websocket';
import Fastify, {
  type FastifyHttpOptions,
  type FastifyInstance,
  type FastifyRequest,
} from 'fastify';
import type { Redis } from 'ioredis';
import { TokenSigner } from './auth/jwt.js';
import type { SteamTicketVerifier } from './auth/steam.js';
import type { DemoGuestConfig } from './config.js';
import type { AppContext } from './context.js';
import type { Db } from './db/client.js';
import type { LoadedGameData } from './gameData.js';
import { errorResponse } from './http.js';
import { GuildBossWeekly } from './jobs/guildBossWeekly.js';
import { EconomyDaily } from './jobs/economyDaily.js';
import { MarketExpiry } from './jobs/marketExpiry.js';
import { MvpScheduler } from './jobs/mvpScheduler.js';
import { Idempotency } from './middleware/idempotency.js';
import { RateLimiter } from './middleware/rateLimit.js';
import { adminRoutes } from './routes/admin.js';
import { authRoutes } from './routes/auth.js';
import { cardRoutes } from './routes/cards.js';
import { chatRoutes } from './routes/chat.js';
import { guildRoutes } from './routes/guilds.js';
import { healthRoutes } from './routes/health.js';
import { marketRoutes } from './routes/market.js';
import { noticeRoutes } from './routes/notices.js';
import { idleRoutes } from './routes/idle.js';
import { itemRoutes } from './routes/items.js';
import { leaderboardRoutes } from './routes/leaderboards.js';
import { meRoutes } from './routes/me.js';
import { mvpRoutes } from './routes/mvp.js';
import { nameRoutes } from './routes/name.js';
import { warmLoadout } from './routes/warm.js';
import { partyRoutes } from './routes/party.js';
import { shopRoutes } from './routes/shop.js';
import { simRoutes } from './routes/sim.js';
import { wsRoutes } from './routes/ws.js';
import { ChatService } from './services/chat.js';
import { EfficiencyService } from './services/efficiency.js';
import { GuildService } from './services/guild.js';
import { GuildBossService } from './services/guildBoss.js';
import { MarketService } from './services/market.js';
import { LeaderboardService } from './services/leaderboard.js';
import { MvpService } from './services/mvp.js';
import { WsHub } from './ws/hub.js';

export interface AppDeps {
  nodeEnv: 'development' | 'test' | 'production';
  /** Register POST /v1/auth/guest in production too (load tests only). Default false. */
  allowGuestLogin?: boolean;
  /** Public demo guest login (DEMO_GUEST_LOGIN=1): limited, accounts marked is_demo. */
  demoGuest?: DemoGuestConfig;
  jwtSecret: string;
  db: Db;
  redis: Redis;
  game: LoadedGameData;
  /** Server clock (ms). Default Date.now (or devClock.now). */
  now?: () => number;
  /** Dev-only movable clock (DEV_CLOCK_OFFSET_MS): drives `now` and enables
   *  POST /v1/admin/dev/clock. Refused in production. */
  devClock?: DevClock;
  steam?: SteamTicketVerifier;
  /**
   * Fastify logger: false (off), true, or pino options such as { level: 'info' } (tests may
   * pass a destination stream). Request URLs are always logged with secrets redacted.
   */
  logger?: boolean | { level: string; stream?: { write(msg: string): void } };
  /** Reverse-proxy hops to trust for req.ip (default 0 = trust none). */
  trustProxyHops?: number;
  /** Efficiency recompute merge window (default 3000 ms). */
  efficiencyMergeMs?: number;
  /** Redis key prefix of the rate limiter (tests isolate runs). */
  rateLimitPrefix?: string;
  /** Prefix of the M10 Redis keys and WS pub/sub channel (tests isolate runs; default ''). */
  keyPrefix?: string;
  /** Admin routes token; undefined disables /v1/admin/*. */
  adminToken?: string;
  /** MVP spawn interval override [min, max] minutes (MVP_INTERVAL_MIN). */
  mvpIntervalMin?: [number, number];
  /** WS heartbeat interval (ms, wall clock). Default 30000. */
  wsHeartbeatMs?: number;
}

declare module 'fastify' {
  interface FastifyInstance {
    rune: AppContext;
  }
}

/** Query parameters whose values never reach the logs (WS `?access_token=<JWT>`). */
const SECRET_QUERY_KEY = /token|secret|ticket|password|key/i;

/** `url` with the values of secret query parameters replaced by "[redacted]". */
export function redactUrl(url: string): string {
  const q = url.indexOf('?');
  if (q < 0) return url;
  const hash = url.indexOf('#', q);
  const query = url.slice(q + 1, hash < 0 ? undefined : hash);
  // decoded keys, as the query parser sees them (access%5Ftoken is access_token)
  const parts = [...new URLSearchParams(query)].map(([k, v]) =>
    SECRET_QUERY_KEY.test(k)
      ? `${encodeURIComponent(k)}=[redacted]`
      : `${encodeURIComponent(k)}=${encodeURIComponent(v)}`,
  );
  return `${url.slice(0, q)}?${parts.join('&')}`;
}

/** Fastify's default request serializer, with the URL redacted. */
function serializeRequest(req: FastifyRequest): {
  method: string;
  url: string;
  version?: string;
  host: string;
  remoteAddress: string;
  remotePort?: number;
} {
  const port = req.socket.remotePort;
  return {
    method: req.method,
    url: redactUrl(req.url),
    host: req.host,
    remoteAddress: req.ip,
    ...(port === undefined ? {} : { remotePort: port }),
  };
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  if (deps.devClock !== undefined && deps.nodeEnv === 'production') {
    throw new Error('the dev clock is not allowed in production');
  }
  const now = deps.now ?? deps.devClock?.now ?? ((): number => Date.now());
  const logger = deps.logger ?? false;
  const options: FastifyHttpOptions<Server> = {
    logger:
      logger === false
        ? false
        : { ...(logger === true ? {} : logger), serializers: { req: serializeRequest } },
    genReqId: () => randomUUID(),
    requestIdHeader: false,
    // trust only the nearest N proxies (0 = none), so req.ip is the real client
    trustProxy: (_addr: string, hop: number): boolean => hop < (deps.trustProxyHops ?? 0),
  };
  const app = Fastify(options);
  const keyPrefix = deps.keyPrefix ?? '';
  const rateLimiter = new RateLimiter(deps.redis, now, deps.rateLimitPrefix);
  const hub = new WsHub(
    deps.redis,
    `${keyPrefix}ws:broadcast`,
    { error: (o, m) => app.log.error(o, m) },
    deps.wsHeartbeatMs,
  );
  await hub.start();
  const chat = new ChatService(
    deps.db,
    deps.redis,
    deps.game.data,
    now,
    keyPrefix,
    hub,
    rateLimiter,
  );
  const leaderboards = new LeaderboardService(deps.redis, deps.db, deps.game.data, now, keyPrefix);
  const log = {
    info: (o: object, m: string) => app.log.info(o, m),
    error: (o: object, m: string) => app.log.error(o, m),
  };
  const mvp = new MvpService({
    db: deps.db,
    data: deps.game.data,
    now,
    hub,
    chat,
    leaderboards,
    log,
  });
  const efficiency = new EfficiencyService(
    deps.redis,
    deps.game.data,
    deps.game.version,
    now,
    deps.efficiencyMergeMs,
    (e) => app.log.error({ err: e }, 'efficiency recompute failed'),
  );
  const guilds = new GuildService({
    db: deps.db,
    data: deps.game.data,
    now,
    hub,
    log,
    idle: { data: deps.game.data, dataVersion: deps.game.version, efficiency },
    // joined / left / kicked: the guild bonus is part of the loadout; the settlement taken
    // first feeds the leaderboards like POST /v1/idle/settle does
    afterMembership: async (accountId, settled) => {
      warmLoadout(ctx, accountId);
      if (settled === null) return;
      // the player was settled as a side effect: tell their client to reload /me
      await hub.publish(
        { to: 'accounts', ids: [accountId] },
        { type: 'state.invalidate', data: { reason: 'guild.membership' } },
      );
      await leaderboards.recordLevel(accountId, settled.player.level, settled.player.lastSettledAt);
      if (settled.result.summary.newCards.length > 0) {
        await leaderboards.refreshCards(accountId, settled.player.lastSettledAt);
      }
    },
  });
  const guildBoss = new GuildBossService({
    db: deps.db,
    redis: deps.redis,
    data: deps.game.data,
    now,
    prefix: keyPrefix,
    hub,
    guilds,
    log,
  });
  const guildBossWeekly = new GuildBossWeekly({
    redis: deps.redis,
    prefix: keyPrefix,
    intervalSec: deps.game.data.online.guildBoss.settleCheckIntervalSec,
    boss: guildBoss,
    log,
  });
  const market = new MarketService({ db: deps.db, data: deps.game.data, now, hub, log });
  const marketExpiry = new MarketExpiry({
    redis: deps.redis,
    prefix: keyPrefix,
    intervalSec: deps.game.data.online.market.expiryCheckIntervalSec,
    market,
    log,
  });
  const economyDaily = new EconomyDaily({
    db: deps.db,
    redis: deps.redis,
    prefix: keyPrefix,
    now,
    log,
  });
  const mvpScheduler = new MvpScheduler({
    db: deps.db,
    redis: deps.redis,
    data: deps.game.data,
    now,
    prefix: keyPrefix,
    hub,
    chat,
    mvp,
    log,
    ...(deps.mvpIntervalMin === undefined ? {} : { intervalMin: deps.mvpIntervalMin }),
  });
  const ctx: AppContext = {
    nodeEnv: deps.nodeEnv,
    allowGuestLogin: deps.allowGuestLogin ?? false,
    demoGuest: deps.demoGuest,
    db: deps.db,
    redis: deps.redis,
    data: deps.game.data,
    dataVersion: deps.game.version,
    now,
    signer: new TokenSigner(deps.jwtSecret, now),
    rateLimiter,
    idempotency: new Idempotency(deps.db, now),
    efficiency,
    steam: deps.steam,
    keyPrefix,
    hub,
    chat,
    leaderboards,
    mvp,
    mvpScheduler,
    guilds,
    guildBoss,
    guildBossWeekly,
    market,
    marketExpiry,
    economyDaily,
    lifecycle: { draining: false },
  };
  app.decorate('rune', ctx);

  app.addHook('onSend', async (req, reply) => {
    reply.header('x-request-id', req.id);
    // shutting down: end keep-alive connections after this response, so the listener can
    // close once the requests in flight have been answered
    if (ctx.lifecycle.draining) reply.header('connection', 'close');
  });
  app.setErrorHandler((err, req, reply) => {
    const r = errorResponse(err, req);
    return reply.code(r.status).headers(r.headers).send(r.body);
  });
  app.setNotFoundHandler((_req, reply) =>
    reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'route not found' } }),
  );
  app.addHook('onClose', async () => {
    mvpScheduler.stop();
    guildBossWeekly.stop();
    marketExpiry.stop();
    economyDaily.stop();
    await hub.close();
    await ctx.efficiency.close();
  });
  await app.register(websocket, {
    options: { maxPayload: 8 * 1024 },
    // on close, tell every client "going away" (1001) so it reconnects to another instance
    preClose: (done) => {
      ctx.lifecycle.draining = true;
      for (const c of app.websocketServer.clients) c.close(1001, 'server shutting down');
      done();
    },
  });

  healthRoutes(app, ctx);
  authRoutes(app, ctx);
  meRoutes(app, ctx);
  nameRoutes(app, ctx);
  idleRoutes(app, ctx);
  itemRoutes(app, ctx);
  partyRoutes(app, ctx);
  cardRoutes(app, ctx);
  simRoutes(app, ctx);
  mvpRoutes(app, ctx);
  leaderboardRoutes(app, ctx);
  chatRoutes(app, ctx);
  guildRoutes(app, ctx);
  marketRoutes(app, ctx);
  noticeRoutes(app, ctx);
  shopRoutes(app, ctx);
  adminRoutes(app, ctx, deps.adminToken, deps.devClock);
  wsRoutes(app, ctx);
  await app.ready();
  return app;
}
