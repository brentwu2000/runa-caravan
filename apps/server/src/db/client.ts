// Prisma client over the pg driver adapter (Prisma 7).
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/client.js';

export type { Prisma } from './generated/client.js';
export { PrismaClient };
export type Db = InstanceType<typeof PrismaClient>;

export function createPrisma(databaseUrl: string, poolMax = 20): Db {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl, max: poolMax }),
  });
}
