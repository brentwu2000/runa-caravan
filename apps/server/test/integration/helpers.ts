// Builds the real app (real Postgres / Redis) with a controllable clock.
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { Redis } from 'ioredis';
import { buildApp } from '../../src/app.js';
import type { SteamTicketVerifier } from '../../src/auth/steam.js';
import { createPrisma, type Db } from '../../src/db/client.js';
import { loadGameData, type LoadedGameData } from '../../src/gameData.js';
import { testEnv } from './env.js';

export const JWT_SECRET = 'test-secret-test-secret-test-secret-0123456789';

export interface Clock {
  t: number;
  advance(sec: number): void;
}

export interface TestApp {
  app: FastifyInstance;
  db: Db;
  redis: Redis;
  game: LoadedGameData;
  clock: Clock;
  close(): Promise<void>;
}

let game: LoadedGameData | undefined;

export async function createTestApp(
  opts: { steam?: SteamTicketVerifier; nodeEnv?: 'test' | 'production'; mergeMs?: number } = {},
): Promise<TestApp> {
  const env = testEnv();
  game ??= loadGameData();
  const db = createPrisma(env.databaseUrl, 30);
  const redis = new Redis(env.redisUrl);
  const clock: Clock = {
    t: Date.UTC(2027, 0, 1),
    advance(sec: number) {
      this.t += Math.round(sec * 1000);
    },
  };
  const app = await buildApp({
    nodeEnv: opts.nodeEnv ?? 'test',
    jwtSecret: JWT_SECRET,
    db,
    redis,
    game,
    now: () => clock.t,
    rateLimitPrefix: `rl-${randomUUID()}`,
    ...(opts.steam === undefined ? {} : { steam: opts.steam }),
    ...(opts.mergeMs === undefined ? {} : { efficiencyMergeMs: opts.mergeMs }),
  });
  return {
    app,
    db,
    redis,
    game,
    clock,
    async close() {
      await app.close();
      await db.$disconnect();
      redis.disconnect();
    },
  };
}

export interface Session {
  accountId: string;
  accessToken: string;
  refreshToken: string;
  /** Use accessToken as is (token tests); otherwise call() signs a fresh one at clock time. */
  pin?: boolean;
}

export async function guest(t: TestApp): Promise<Session> {
  const res = await t.app.inject({ method: 'POST', url: '/v1/auth/guest', payload: {} });
  if (res.statusCode !== 200) throw new Error(`guest login failed: ${res.body}`);
  const b = res.json<{ accountId: string; accessToken: string; refreshToken: string }>();
  return { accountId: b.accountId, accessToken: b.accessToken, refreshToken: b.refreshToken };
}

export async function call(
  t: TestApp,
  s: Session,
  method: 'GET' | 'POST' | 'PUT',
  url: string,
  payload?: unknown,
  key: string | null = randomUUID(),
): Promise<LightMyRequestResponse> {
  const token = s.pin === true ? s.accessToken : await t.app.rune.signer.signAccess(s.accountId);
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  if (key !== null && method !== 'GET') headers['idempotency-key'] = key;
  return t.app.inject({
    method,
    url,
    headers,
    ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
  });
}

export function errorCode(res: LightMyRequestResponse): string {
  return res.json<{ error: { code: string } }>().error.code;
}
