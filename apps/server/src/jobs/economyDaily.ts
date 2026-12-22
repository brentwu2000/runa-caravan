// economy_daily report (ARCHITECTURE 7: daily at 00:05 Asia/Taipei). Every CHECK_INTERVAL
// one server instance (Redis lock) looks at the last BACKFILL_DAYS finished Taipei days and
// computes the ones without a report, once 00:05 of the following day has passed (late
// settlements and expiries of the day are in by then). A report is an upsert of the day's
// aggregate, so a rerun (lock expiry, two servers, admin recompute) gives the same row.
// Ledger rows older than LEDGER_RETAIN_DAYS are pruned afterwards. Tests drive tick() with
// the app clock.
import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import type { Db } from '../db/client.js';
import {
  addDays,
  computeEconomyDay,
  hasEconomyDay,
  pruneGoldLedger,
  taipeiDayStartOf,
} from '../services/economy.js';
import { taipeiDay } from '../services/party.js';
import { Periodic } from './periodic.js';

const RELEASE = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0`;

/** Ops schedule (not game balance): check every 5 minutes, report after 00:05. */
export const ECONOMY_CHECK_INTERVAL_SEC = 300;
export const ECONOMY_REPORT_DELAY_MS = 5 * 60_000;
export const ECONOMY_BACKFILL_DAYS = 7;
export const LEDGER_RETAIN_DAYS = 90;

export interface EconomyDailyDeps {
  db: Db;
  redis: Redis;
  prefix: string;
  now: () => number;
  log: { info: (o: object, m: string) => void; error: (o: object, m: string) => void };
}

export interface EconomyTickReport {
  ran: boolean;
  computed: string[];
}

export class EconomyDaily {
  private readonly periodic: Periodic;

  constructor(private readonly deps: EconomyDailyDeps) {
    this.periodic = new Periodic(
      ECONOMY_CHECK_INTERVAL_SEC * 1000,
      () => this.tick(),
      (err) => deps.log.error({ err }, 'economy daily tick failed'),
    );
  }

  /** The finished Taipei days whose report is due at `now` (oldest first). */
  static dueDays(now: number): string[] {
    const today = taipeiDay(now);
    const latest = now - taipeiDayStartOf(today) >= ECONOMY_REPORT_DELAY_MS ? 1 : 2;
    const out: string[] = [];
    for (let back = ECONOMY_BACKFILL_DAYS + latest - 1; back >= latest; back--) {
      out.push(addDays(today, -back));
    }
    return out;
  }

  /** One pass; ran = false when another instance holds the lock. */
  async tick(): Promise<EconomyTickReport> {
    const { db, redis, prefix, now, log } = this.deps;
    const key = `${prefix}job:economy-daily`;
    const token = randomUUID();
    if ((await redis.set(key, token, 'PX', 10 * 60_000, 'NX')) !== 'OK') {
      return { ran: false, computed: [] };
    }
    const report: EconomyTickReport = { ran: true, computed: [] };
    try {
      for (const day of EconomyDaily.dueDays(now())) {
        if (await hasEconomyDay(db, day)) continue;
        const r = await computeEconomyDay(db, day, now());
        report.computed.push(day);
        log.info(
          {
            day,
            goldCreated: r.goldCreated,
            goldDestroyed: r.goldDestroyed,
            activePlayers: r.activePlayers,
          },
          'economy daily report',
        );
      }
      if (report.computed.length > 0) {
        await pruneGoldLedger(db, addDays(taipeiDay(now()), -LEDGER_RETAIN_DAYS));
      }
    } finally {
      await redis.eval(RELEASE, 1, key, token);
    }
    return report;
  }

  start(): void {
    this.periodic.start();
  }

  stop(): void {
    this.periodic.stop();
  }

  /** Resolves when the running pass (if any) has finished. */
  drain(): Promise<void> {
    return this.periodic.drain();
  }
}
