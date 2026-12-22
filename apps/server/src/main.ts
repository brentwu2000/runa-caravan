// Server entry point: `pnpm dev:server` (watch) or `node --import tsx src/main.ts`.
import { Redis } from 'ioredis';
import { buildApp } from './app.js';
import { WebApiSteamVerifier } from './auth/steam.js';
import { loadConfig } from './config.js';
import { createPrisma } from './db/client.js';
import { loadGameData } from './gameData.js';
import { scheduleIdempotencyCleanup } from './jobs/idempotencyCleanup.js';

const config = loadConfig();
const game = loadGameData();
const db = createPrisma(config.databaseUrl);
const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 3 });
const app = await buildApp({
  nodeEnv: config.nodeEnv,
  jwtSecret: config.jwtSecret,
  db,
  redis,
  game,
  logger: { level: config.logLevel },
  trustProxyHops: config.trustProxyHops,
  ...(config.steam === undefined
    ? {}
    : { steam: new WebApiSteamVerifier(config.steam.apiKey, config.steam.appId) }),
});

const stopJobs = [scheduleIdempotencyCleanup(db, redis, app.log)];

let closing = false;
async function shutdown(signal: string): Promise<void> {
  if (closing) return;
  closing = true;
  app.log.info({ signal }, 'shutting down');
  for (const stop of stopJobs) stop();
  await app.close();
  await db.$disconnect();
  redis.disconnect();
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ host: config.host, port: config.port });
app.log.info({ dataVersion: game.version }, 'rune-caravan server ready');
