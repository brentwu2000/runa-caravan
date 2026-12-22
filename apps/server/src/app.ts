// Fastify app factory. Tests call buildApp with their own database, Redis and clock.
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import Fastify, { type FastifyHttpOptions, type FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import { TokenSigner } from './auth/jwt.js';
import type { SteamTicketVerifier } from './auth/steam.js';
import type { AppContext } from './context.js';
import type { Db } from './db/client.js';
import type { LoadedGameData } from './gameData.js';
import { errorResponse } from './http.js';
import { Idempotency } from './middleware/idempotency.js';
import { RateLimiter } from './middleware/rateLimit.js';
import { authRoutes } from './routes/auth.js';
import { cardRoutes } from './routes/cards.js';
import { idleRoutes } from './routes/idle.js';
import { itemRoutes } from './routes/items.js';
import { meRoutes } from './routes/me.js';
import { partyRoutes } from './routes/party.js';
import { simRoutes } from './routes/sim.js';
import { EfficiencyService } from './services/efficiency.js';

export interface AppDeps {
  nodeEnv: 'development' | 'test' | 'production';
  jwtSecret: string;
  db: Db;
  redis: Redis;
  game: LoadedGameData;
  /** Server clock (ms). Default Date.now. */
  now?: () => number;
  steam?: SteamTicketVerifier;
  /** Fastify logger option: false (off), or pino options such as { level: 'info' }. */
  logger?: boolean | { level: string };
  /** Reverse-proxy hops to trust for req.ip (default 0 = trust none). */
  trustProxyHops?: number;
  /** Efficiency recompute merge window (default 3000 ms). */
  efficiencyMergeMs?: number;
  /** Redis key prefix of the rate limiter (tests isolate runs). */
  rateLimitPrefix?: string;
}

declare module 'fastify' {
  interface FastifyInstance {
    rune: AppContext;
  }
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const now = deps.now ?? ((): number => Date.now());
  const options: FastifyHttpOptions<Server> = {
    logger: deps.logger ?? false,
    genReqId: () => randomUUID(),
    requestIdHeader: false,
    // trust only the nearest N proxies (0 = none), so req.ip is the real client
    trustProxy: (_addr: string, hop: number): boolean => hop < (deps.trustProxyHops ?? 0),
  };
  const app = Fastify(options);
  const ctx: AppContext = {
    nodeEnv: deps.nodeEnv,
    db: deps.db,
    redis: deps.redis,
    data: deps.game.data,
    dataVersion: deps.game.version,
    now,
    signer: new TokenSigner(deps.jwtSecret, now),
    rateLimiter: new RateLimiter(deps.redis, now, deps.rateLimitPrefix),
    idempotency: new Idempotency(deps.db, now),
    efficiency: new EfficiencyService(
      deps.redis,
      deps.game.data,
      deps.game.version,
      now,
      deps.efficiencyMergeMs,
      (e) => app.log.error({ err: e }, 'efficiency recompute failed'),
    ),
    steam: deps.steam,
  };
  app.decorate('rune', ctx);

  app.addHook('onSend', async (req, reply) => {
    reply.header('x-request-id', req.id);
  });
  app.setErrorHandler((err, req, reply) => {
    const r = errorResponse(err, req);
    return reply.code(r.status).headers(r.headers).send(r.body);
  });
  app.setNotFoundHandler((_req, reply) =>
    reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'route not found' } }),
  );
  app.addHook('onClose', async () => {
    await ctx.efficiency.close();
  });

  authRoutes(app, ctx);
  meRoutes(app, ctx);
  idleRoutes(app, ctx);
  itemRoutes(app, ctx);
  partyRoutes(app, ctx);
  cardRoutes(app, ctx);
  simRoutes(app, ctx);
  await app.ready();
  return app;
}
