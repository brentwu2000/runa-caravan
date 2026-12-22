// Once per run: recreate the test database schema from the migrations and empty test Redis.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Redis } from 'ioredis';
import pg from 'pg';
import { testEnv } from './env.js';

const serverDir = fileURLToPath(new URL('../..', import.meta.url));

export default async function setup(): Promise<void> {
  const env = testEnv();
  const client = new pg.Client({ connectionString: env.databaseUrl });
  await client.connect();
  try {
    await client.query('DROP SCHEMA IF EXISTS public CASCADE');
    await client.query('CREATE SCHEMA public');
  } finally {
    await client.end();
  }
  const r = spawnSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    cwd: serverDir,
    env: { ...process.env, DATABASE_URL: env.databaseUrl },
    encoding: 'utf8',
  });
  if (r.status !== 0) throw new Error(`prisma migrate deploy failed:\n${r.stdout}\n${r.stderr}`);
  const redis = new Redis(env.redisUrl);
  await redis.flushdb();
  redis.disconnect();
}
