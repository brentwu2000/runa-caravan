// Builds the real app (real Postgres / Redis) with a controllable clock.
import { DevClock } from '../../src/devClock.js';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { Redis } from 'ioredis';
import { WebSocket } from 'ws';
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
  opts: {
    steam?: SteamTicketVerifier;
    nodeEnv?: 'test' | 'production';
    mergeMs?: number;
    /** Share with another app to simulate two instances (default: unique per app). */
    keyPrefix?: string;
    adminToken?: string;
    /** Public demo guest login (DEMO_GUEST_LOGIN=1). */
    demoGuest?: { perIpHour: number; max: number };
    /** Share a clock between two app instances. */
    clock?: Clock;
    /** Fastify logger (default off). */
    logger?: { level: string; stream?: { write(msg: string): void } };
    /** Run the app on a DevClock over the test clock (POST /v1/admin/dev/clock). */
    devClock?: boolean;
    /** Game data other than the shared real data (e.g. the demo content flag on). */
    game?: LoadedGameData;
  } = {},
): Promise<TestApp> {
  const env = testEnv();
  game ??= loadGameData();
  const gameData = opts.game ?? game;
  const db = createPrisma(env.databaseUrl, 30);
  const redis = new Redis(env.redisUrl);
  const clock: Clock = opts.clock ?? {
    t: Date.UTC(2027, 0, 1),
    advance(sec: number) {
      this.t += Math.round(sec * 1000);
    },
  };
  const devClock = opts.devClock === true ? new DevClock(0, () => clock.t) : undefined;
  const app = await buildApp({
    nodeEnv: opts.nodeEnv ?? 'test',
    jwtSecret: JWT_SECRET,
    db,
    redis,
    game: gameData,
    now: devClock?.now ?? (() => clock.t),
    ...(devClock === undefined ? {} : { devClock }),
    rateLimitPrefix: `rl-${randomUUID()}`,
    keyPrefix: opts.keyPrefix ?? `t-${randomUUID()}:`,
    ...(opts.adminToken === undefined ? {} : { adminToken: opts.adminToken }),
    ...(opts.demoGuest === undefined ? {} : { demoGuest: opts.demoGuest }),
    ...(opts.logger === undefined ? {} : { logger: opts.logger }),
    ...(opts.steam === undefined ? {} : { steam: opts.steam }),
    ...(opts.mergeMs === undefined ? {} : { efficiencyMergeMs: opts.mergeMs }),
  });
  return {
    app,
    db,
    redis,
    game: gameData,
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
  method: 'GET' | 'POST' | 'PUT' | 'PATCH',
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

export interface WsMessage {
  type: string;
  data: Record<string, unknown>;
}

/** Real WebSocket client against a listening app (tests call app.listen on port 0). */
export class WsClient {
  readonly messages: WsMessage[] = [];
  private waiters: (() => void)[] = [];

  private constructor(readonly ws: WebSocket) {
    ws.on('message', (raw: Buffer) => {
      this.messages.push(JSON.parse(raw.toString('utf8')) as WsMessage);
      for (const w of this.waiters.splice(0)) w();
    });
  }

  static async connect(t: TestApp, s: Session, token?: string): Promise<WsClient> {
    const addr = t.app.server.address();
    if (addr === null || typeof addr === 'string') throw new Error('app is not listening');
    const tok = token ?? (await t.app.rune.signer.signAccess(s.accountId));
    const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/v1/ws?access_token=${tok}`);
    const c = new WsClient(ws);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    await c.waitFor('hello');
    return c;
  }

  send(type: string, data?: unknown): void {
    this.ws.send(JSON.stringify(data === undefined ? { type } : { type, data }));
  }

  /** First message of `type` (matching `pred`) received so far or within timeoutMs. */
  async waitFor(
    type: string,
    pred: (d: Record<string, unknown>) => boolean = () => true,
    timeoutMs = 5000,
  ): Promise<WsMessage> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const m = this.messages.find((x) => x.type === type && pred(x.data));
      if (m !== undefined) return m;
      const left = deadline - Date.now();
      if (left <= 0) {
        throw new Error(`no ${type} message; got ${this.messages.map((x) => x.type).join(', ')}`);
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left);
        this.waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }

  all(type: string): WsMessage[] {
    return this.messages.filter((m) => m.type === type);
  }

  async close(): Promise<void> {
    if (this.ws.readyState === WebSocket.CLOSED) return;
    await new Promise<void>((resolve) => {
      this.ws.once('close', () => resolve());
      this.ws.close();
    });
  }
}

/** Gives pub/sub deliveries time to arrive (for "nothing else arrived" checks). */
export function settleBus(ms = 150): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
