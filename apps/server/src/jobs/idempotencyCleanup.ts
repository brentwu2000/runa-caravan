// Daily job (ARCHITECTURE 7): delete Idempotency-Key results older than the 24 h replay
// window, and old player notices (services/notices.ts retention). With several servers a Redis lock (SET NX EX) lets one of them run it per period.
import type { Redis } from 'ioredis';
import type { Db } from '../db/client.js';
import { IDEMPOTENCY_RETAIN_MS } from '../middleware/idempotency.js';
import { cleanupNotices } from '../services/notices.js';

export const IDEMPOTENCY_CLEANUP_INTERVAL_MS = 24 * 3600 * 1000;
const LOCK_KEY = 'job:idempotency-cleanup';

/** Deletes keys created before now − 24 h; returns how many were removed. */
export async function cleanupIdempotencyKeys(db: Db, now: number): Promise<number> {
  const { count } = await db.idempotencyKey.deleteMany({
    where: { createdAt: { lt: new Date(now - IDEMPOTENCY_RETAIN_MS) } },
  });
  return count;
}

/** Runs the cleanup unless another server already ran it in this period; returns the
 *  number of idempotency keys removed (notices are pruned in the same pass). */
export async function runIdempotencyCleanup(
  db: Db,
  redis: Redis,
  now: number,
): Promise<number | null> {
  const ttlSec = Math.floor(IDEMPOTENCY_CLEANUP_INTERVAL_MS / 1000) - 60;
  const got = await redis.set(LOCK_KEY, String(now), 'EX', ttlSec, 'NX');
  if (got !== 'OK') return null;
  const keys = await cleanupIdempotencyKeys(db, now);
  await cleanupNotices(db, now);
  return keys;
}

/** Starts the daily schedule (first run right away); returns a stop function. */
export function scheduleIdempotencyCleanup(
  db: Db,
  redis: Redis,
  log: { info: (o: object, m: string) => void; error: (o: object, m: string) => void },
  now: () => number = () => Date.now(),
): () => void {
  const run = (): void => {
    runIdempotencyCleanup(db, redis, now())
      .then((n) => {
        if (n !== null) log.info({ deleted: n }, 'idempotency keys cleaned');
      })
      .catch((err: unknown) => log.error({ err }, 'idempotency cleanup failed'));
  };
  run();
  const timer = setInterval(run, IDEMPOTENCY_CLEANUP_INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
}
