// Test environment: TEST_DATABASE_URL / TEST_REDIS_URL (repo-root .env when present).
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const rootEnv = fileURLToPath(new URL('../../../../.env', import.meta.url));

export interface TestEnv {
  databaseUrl: string;
  redisUrl: string;
}

export function testEnv(): TestEnv {
  if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);
  const databaseUrl = process.env['TEST_DATABASE_URL'] ?? '';
  const redisUrl = process.env['TEST_REDIS_URL'] ?? '';
  if (databaseUrl === '' || redisUrl === '') {
    throw new Error(
      'integration tests need TEST_DATABASE_URL and TEST_REDIS_URL (see .env.example)',
    );
  }
  if (databaseUrl === process.env['DATABASE_URL'] || redisUrl === process.env['REDIS_URL']) {
    throw new Error(
      'TEST_DATABASE_URL / TEST_REDIS_URL must differ from the dev database and Redis',
    );
  }
  return { databaseUrl, redisUrl };
}
