// Prisma client over the pg driver adapter (Prisma 7).
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/client.js';

export type { Prisma } from './generated/client.js';
export { PrismaClient };
export type Db = InstanceType<typeof PrismaClient>;

/**
 * The pg adapter sends DateTime parameters as UTC wall-clock text without an offset and
 * reads timestamptz results by replacing the session's offset with +00:00, i.e. it assumes
 * the session time zone is UTC. A server / database whose time zone is anything else
 * (e.g. Asia/Taipei) would store every Prisma-written instant shifted and disagree with
 * now() / @default(now()). Every pooled session is therefore pinned to UTC.
 */
export const SESSION_OPTIONS = '-c TimeZone=UTC';

export function createPrisma(databaseUrl: string, poolMax = 20): Db {
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString: databaseUrl,
      max: poolMax,
      options: SESSION_OPTIONS,
    }),
  });
}
