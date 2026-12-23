// Everything a route needs, built once by buildApp.
import type { GameData } from '@rune/core';
import type { Redis } from 'ioredis';
import type { TokenSigner } from './auth/jwt.js';
import type { SteamTicketVerifier } from './auth/steam.js';
import type { Db } from './db/client.js';
import type { Idempotency } from './middleware/idempotency.js';
import type { DemoGuestConfig } from './config.js';
import type { RateLimiter } from './middleware/rateLimit.js';
import type { MvpScheduler } from './jobs/mvpScheduler.js';
import type { GuildBossWeekly } from './jobs/guildBossWeekly.js';
import type { MarketExpiry } from './jobs/marketExpiry.js';
import type { EconomyDaily } from './jobs/economyDaily.js';
import type { ChatService } from './services/chat.js';
import type { EfficiencyService } from './services/efficiency.js';
import type { GuildService } from './services/guild.js';
import type { GuildBossService } from './services/guildBoss.js';
import type { LeaderboardService } from './services/leaderboard.js';
import type { MarketService } from './services/market.js';
import type { MvpService } from './services/mvp.js';
import type { WsHub } from './ws/hub.js';

export interface AppContext {
  nodeEnv: 'development' | 'test' | 'production';
  /** Guest login even in production (load tests only; ALLOW_GUEST_LOGIN=1). */
  allowGuestLogin: boolean;
  /** Public demo guest login with limits (DEMO_GUEST_LOGIN=1); undefined = off. */
  demoGuest: DemoGuestConfig | undefined;
  db: Db;
  redis: Redis;
  data: GameData;
  dataVersion: string;
  now: () => number;
  signer: TokenSigner;
  rateLimiter: RateLimiter;
  idempotency: Idempotency;
  efficiency: EfficiencyService;
  steam: SteamTicketVerifier | undefined;
  /** Prefix of the M10 Redis keys and the WS broadcast channel ('' in production). */
  keyPrefix: string;
  hub: WsHub;
  chat: ChatService;
  leaderboards: LeaderboardService;
  mvp: MvpService;
  mvpScheduler: MvpScheduler;
  guilds: GuildService;
  guildBoss: GuildBossService;
  guildBossWeekly: GuildBossWeekly;
  market: MarketService;
  marketExpiry: MarketExpiry;
  economyDaily: EconomyDaily;
  /** draining = shutting down: /readyz answers 503 (main.ts sets it on SIGTERM). */
  lifecycle: { draining: boolean };
}
