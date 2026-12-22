// Marketplace expiry (GDD 15.4, ARCHITECTURE 7): every market.expiryCheckIntervalSec one
// server instance (Redis lock) expires listings past expires_at and returns the goods to the
// sellers, at most market.expiryBatchSize listings per run (new expiries first). An expired
// item whose seller's bag is full stays escrowed and is retried every market.expiryRetrySec
// (or claimed with POST /v1/market/cancel). MarketService.expire re-checks each listing
// under its locks, so a run that outlives its lock or a rerun never returns goods twice.
// Tests drive tick() with the app clock.
import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import type { MarketService } from '../services/market.js';

const RELEASE = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0`;

export interface MarketExpiryDeps {
  redis: Redis;
  prefix: string;
  intervalSec: number;
  market: MarketService;
  log: { info: (o: object, m: string) => void; error: (o: object, m: string) => void };
}

export interface ExpiryReport {
  ran: boolean;
  expired: number;
  returned: number;
}

export class MarketExpiry {
  private timer: NodeJS.Timeout | undefined;
  private inflight: Promise<void> | undefined;

  constructor(private readonly deps: MarketExpiryDeps) {}

  /** One pass (ran = false when another instance holds the lock); `limit` for tests. */
  async tick(limit?: number): Promise<ExpiryReport> {
    const { redis, prefix, market, log } = this.deps;
    const key = `${prefix}job:market-expiry`;
    const token = randomUUID();
    const ttlMs = Math.max(60_000, this.deps.intervalSec * 3000);
    if ((await redis.set(key, token, 'PX', ttlMs, 'NX')) !== 'OK') {
      return { ran: false, expired: 0, returned: 0 };
    }
    const report: ExpiryReport = { ran: true, expired: 0, returned: 0 };
    try {
      for (const l of await market.dueListings(limit)) {
        try {
          const r = await market.expire(l.id, l.sellerId);
          if (r.expired) report.expired += 1;
          if (r.returned) report.returned += 1;
        } catch (err) {
          log.error({ err, listingId: l.id }, 'market listing expiry failed');
        }
      }
      if (report.expired > 0 || report.returned > 0) {
        log.info({ expired: report.expired, returned: report.returned }, 'market expiry');
      }
    } finally {
      await redis.eval(RELEASE, 1, key, token);
    }
    return report;
  }

  start(): void {
    const run = (): void => {
      if (this.inflight !== undefined) return;
      this.inflight = this.tick()
        .then(() => undefined)
        .catch((err: unknown) => this.deps.log.error({ err }, 'market expiry tick failed'))
        .finally(() => {
          this.inflight = undefined;
        });
    };
    this.timer = setInterval(run, this.deps.intervalSec * 1000);
    this.timer.unref();
    run();
  }

  stop(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Resolves when the running pass (if any) has finished (graceful shutdown). */
  async drain(): Promise<void> {
    await this.inflight;
  }
}
