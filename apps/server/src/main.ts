// Server entry point: `pnpm dev:server` (watch) or `node --import tsx src/main.ts`.
import { Redis } from 'ioredis';
import { buildApp } from './app.js';
import { DevClock } from './devClock.js';
import { WebApiSteamVerifier } from './auth/steam.js';
import { loadConfig } from './config.js';
import { createPrisma } from './db/client.js';
import { loadGameData } from './gameData.js';
import { scheduleChatCleanup } from './jobs/chatCleanup.js';
import { scheduleIdempotencyCleanup } from './jobs/idempotencyCleanup.js';
import { gracefulShutdown } from './shutdown.js';

const config = loadConfig();
const game = loadGameData();
const db = createPrisma(config.databaseUrl);
const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 3 });
const devClock =
  config.devClockOffsetMs === undefined ? undefined : new DevClock(config.devClockOffsetMs);
const now = devClock?.now ?? ((): number => Date.now());
const app = await buildApp({
  ...(devClock === undefined ? {} : { devClock }),
  nodeEnv: config.nodeEnv,
  allowGuestLogin: config.allowGuestLogin,
  ...(config.demoGuest === undefined ? {} : { demoGuest: config.demoGuest }),
  jwtSecret: config.jwtSecret,
  db,
  redis,
  game,
  logger: { level: config.logLevel },
  trustProxyHops: config.trustProxyHops,
  ...(config.adminToken === undefined ? {} : { adminToken: config.adminToken }),
  ...(config.mvpIntervalMin === undefined ? {} : { mvpIntervalMin: config.mvpIntervalMin }),
  ...(config.steam === undefined
    ? {}
    : { steam: new WebApiSteamVerifier(config.steam.apiKey, config.steam.appId) }),
});
if (config.nodeEnv === 'production' && config.allowGuestLogin) {
  app.log.warn('ALLOW_GUEST_LOGIN=1: guest login is open in production (load tests only)');
}
if (devClock !== undefined) {
  app.log.warn({ offsetMs: devClock.offsetMs }, 'DEV_CLOCK_OFFSET_MS: the server clock is shifted');
}
if (config.demoGuest !== undefined) {
  app.log.info(config.demoGuest, 'DEMO_GUEST_LOGIN=1: demo guest login is open (limited)');
}

app.rune.mvpScheduler.start();
app.rune.guildBossWeekly.start();
app.rune.marketExpiry.start();
app.rune.economyDaily.start();
const stopTimers = [
  scheduleIdempotencyCleanup(db, redis, app.log, now),
  scheduleChatCleanup(app.rune.chat, redis, app.rune.keyPrefix, app.log),
];

let closing = false;
async function shutdown(signal: string): Promise<void> {
  if (closing) return;
  closing = true;
  app.log.info({ signal }, 'shutting down');
  const r = await gracefulShutdown({
    app,
    stopTimers,
    closeResources: async () => {
      await db.$disconnect();
      await redis.quit();
    },
    drainDelayMs: config.shutdownDrainDelayMs,
    timeoutMs: config.shutdownTimeoutMs,
    log: app.log,
  });
  process.exit(r === 'clean' ? 0 : 1);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ host: config.host, port: config.port });
app.log.info({ dataVersion: game.version }, 'rune-caravan server ready');
