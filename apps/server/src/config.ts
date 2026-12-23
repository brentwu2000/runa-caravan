// Server configuration from environment variables only (CLAUDE.md rule 7), zod-validated.
import { z } from 'zod';

const Env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  STEAM_WEB_API_KEY: z.string().optional(),
  STEAM_APP_ID: z.string().optional(),
  /**
   * Load tests only: "1" registers POST /v1/auth/guest even with NODE_ENV=production. Any
   * other value (or unset) keeps it off; never set it on a server real players use.
   */
  ALLOW_GUEST_LOGIN: z.enum(['', '0', '1']).default(''),
  /**
   * Public demo: "1" opens POST /v1/auth/guest in production with limits (new accounts per
   * IP per hour, a total cap) and marks the accounts is_demo (purgeable). Off by default.
   */
  DEMO_GUEST_LOGIN: z.enum(['', '0', '1']).default(''),
  /** Demo accounts one client IP may create per hour. */
  DEMO_GUEST_PER_IP_HOUR: z.coerce.number().int().min(1).max(1000).default(5),
  /** Total demo accounts; past it new demo logins get 503 DEMO_FULL. */
  DEMO_GUEST_MAX: z.coerce.number().int().min(1).max(10_000_000).default(5000),
  /** Graceful shutdown: how long to wait for requests, sockets and jobs before exiting. */
  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(15_000),
  /** Graceful shutdown: /readyz answers 503 this long before the listener closes. */
  SHUTDOWN_DRAIN_DELAY_MS: z.coerce.number().int().min(0).max(60_000).default(0),
  /** Behind a reverse proxy set this to the hop count (e.g. 1) so req.ip is the client. */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
  /** Admin routes (/v1/admin/*) are enabled only when this is set (at least 24 characters). */
  ADMIN_TOKEN: z
    .string()
    .optional()
    .refine((v) => v === undefined || v === '' || v.length >= 24, {
      message: 'ADMIN_TOKEN must be empty or at least 24 characters',
    }),
  /**
   * Development / test only: shift the server clock forward by this many ms (and enable
   * POST /v1/admin/dev/clock to move it further). Refused at startup in production.
   */
  DEV_CLOCK_OFFSET_MS: z.coerce.number().int().min(0).optional(),
  /** MVP spawn interval in minutes, "min-max" or one number (default: combat.json mvp). */
  MVP_INTERVAL_MIN: z
    .string()
    .optional()
    .refine((v) => v === undefined || v === '' || parseInterval(v) !== null, {
      message: 'MVP_INTERVAL_MIN must look like "60-180" or "30"',
    }),
});

/** "a-b" or "a" (minutes, 0 < a <= b) -> [a, b], else null. */
export function parseInterval(v: string): [number, number] | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(?:-\s*(\d+(?:\.\d+)?)\s*)?$/.exec(v);
  if (m === null) return null;
  const a = Number(m[1]);
  const b = m[2] === undefined ? a : Number(m[2]);
  return a > 0 && b >= a ? [a, b] : null;
}

export interface DemoGuestConfig {
  /** New demo accounts per client IP per hour. */
  perIpHour: number;
  /** Total demo accounts allowed. */
  max: number;
}

export interface Config {
  nodeEnv: 'development' | 'test' | 'production';
  host: string;
  port: number;
  logLevel: string;
  trustProxyHops: number;
  allowGuestLogin: boolean;
  /** undefined = demo guest login off (DEMO_GUEST_LOGIN). */
  demoGuest: DemoGuestConfig | undefined;
  shutdownTimeoutMs: number;
  shutdownDrainDelayMs: number;
  databaseUrl: string;
  redisUrl: string;
  jwtSecret: string;
  steam: { apiKey: string; appId: string } | undefined;
  /** undefined = admin routes disabled. */
  adminToken: string | undefined;
  /** MVP spawn interval override [min, max] minutes. */
  mvpIntervalMin: [number, number] | undefined;
  /** Dev clock offset (ms); undefined = real clock. Never set in production. */
  devClockOffsetMs: number | undefined;
}

/** Parses the environment; throws with every problem listed (values are never echoed). */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    throw new Error(`invalid environment:\n  ${problems.join('\n  ')}`);
  }
  const e = parsed.data;
  if (e.NODE_ENV === 'production' && e.DEV_CLOCK_OFFSET_MS !== undefined) {
    throw new Error('invalid environment:\n  DEV_CLOCK_OFFSET_MS is not allowed in production');
  }
  const apiKey = e.STEAM_WEB_API_KEY ?? '';
  const appId = e.STEAM_APP_ID ?? '';
  return {
    nodeEnv: e.NODE_ENV,
    host: e.HOST,
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    databaseUrl: e.DATABASE_URL,
    redisUrl: e.REDIS_URL,
    jwtSecret: e.JWT_SECRET,
    trustProxyHops: e.TRUST_PROXY_HOPS,
    allowGuestLogin: e.ALLOW_GUEST_LOGIN === '1',
    demoGuest:
      e.DEMO_GUEST_LOGIN === '1'
        ? { perIpHour: e.DEMO_GUEST_PER_IP_HOUR, max: e.DEMO_GUEST_MAX }
        : undefined,
    shutdownTimeoutMs: e.SHUTDOWN_TIMEOUT_MS,
    shutdownDrainDelayMs: e.SHUTDOWN_DRAIN_DELAY_MS,
    steam: apiKey !== '' && appId !== '' ? { apiKey, appId } : undefined,
    adminToken: e.ADMIN_TOKEN === undefined || e.ADMIN_TOKEN === '' ? undefined : e.ADMIN_TOKEN,
    mvpIntervalMin:
      e.MVP_INTERVAL_MIN === undefined || e.MVP_INTERVAL_MIN === ''
        ? undefined
        : (parseInterval(e.MVP_INTERVAL_MIN) ?? undefined),
    devClockOffsetMs: e.DEV_CLOCK_OFFSET_MS,
  };
}
