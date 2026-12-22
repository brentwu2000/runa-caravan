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
  /** Behind a reverse proxy set this to the hop count (e.g. 1) so req.ip is the client. */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
});

export interface Config {
  nodeEnv: 'development' | 'test' | 'production';
  host: string;
  port: number;
  logLevel: string;
  trustProxyHops: number;
  databaseUrl: string;
  redisUrl: string;
  jwtSecret: string;
  steam: { apiKey: string; appId: string } | undefined;
}

/** Parses the environment; throws with every problem listed (values are never echoed). */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    throw new Error(`invalid environment:\n  ${problems.join('\n  ')}`);
  }
  const e = parsed.data;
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
    steam: apiKey !== '' && appId !== '' ? { apiKey, appId } : undefined,
  };
}
