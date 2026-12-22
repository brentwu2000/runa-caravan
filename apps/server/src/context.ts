// Everything a route needs, built once by buildApp.
import type { GameData } from '@rune/core';
import type { Redis } from 'ioredis';
import type { TokenSigner } from './auth/jwt.js';
import type { SteamTicketVerifier } from './auth/steam.js';
import type { Db } from './db/client.js';
import type { Idempotency } from './middleware/idempotency.js';
import type { RateLimiter } from './middleware/rateLimit.js';
import type { MvpScheduler } from './jobs/mvpScheduler.js';
import type { ChatService } from './services/chat.js';
import type { EfficiencyService } from './services/efficiency.js';
import type { LeaderboardService } from './services/leaderboard.js';
import type { MvpService } from './services/mvp.js';
import type { WsHub } from './ws/hub.js';

export interface AppContext {
  nodeEnv: 'development' | 'test' | 'production';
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
}
