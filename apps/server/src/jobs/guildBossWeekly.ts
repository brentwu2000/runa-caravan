// Guild boss weekly settlement and reset (GDD 15.3, ARCHITECTURE 7): every
// guildBoss.settleCheckIntervalSec one server instance (Redis lock) settles every guild week
// before the current one (Monday 00:00 Asia/Taipei rolls the week key, which is the reset).
// Each week is settled by GuildBossService.settleWeek, which is idempotent in the database
// (closed_at, guild_boss_rewards primary key, settled_at), so a tick that outlives its lock,
// a crash halfway or a manual rerun never pays twice. Tests drive tick() with the app clock.
import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import type { GuildBossService, SettleReport } from '../services/guildBoss.js';

const RELEASE = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0`;

export interface GuildBossWeeklyDeps {
  redis: Redis;
  prefix: string;
  intervalSec: number;
  boss: GuildBossService;
  log: { info: (o: object, m: string) => void; error: (o: object, m: string) => void };
}

export class GuildBossWeekly {
  private timer: NodeJS.Timeout | undefined;
  private inflight: Promise<void> | undefined;

  constructor(private readonly deps: GuildBossWeeklyDeps) {}

  /** One pass (ran = false when another instance holds the lock). */
  async tick(): Promise<{ ran: boolean; settled: SettleReport[] }> {
    const { redis, prefix, boss } = this.deps;
    const key = `${prefix}job:guild-boss-weekly`;
    const token = randomUUID();
    const ttlMs = Math.max(60_000, this.deps.intervalSec * 3000);
    if ((await redis.set(key, token, 'PX', ttlMs, 'NX')) !== 'OK')
      return { ran: false, settled: [] };
    const settled: SettleReport[] = [];
    try {
      for (const w of await boss.dueWeeks()) {
        const r = await boss.settleWeek(w.guildId, w.week);
        settled.push(r);
        this.deps.log.info(
          { guildId: r.guildId, week: r.week, paid: r.paid.length, skipped: r.skipped },
          'guild boss week settled',
        );
      }
    } finally {
      await redis.eval(RELEASE, 1, key, token);
    }
    return { ran: true, settled };
  }

  start(): void {
    const run = (): void => {
      if (this.inflight !== undefined) return;
      this.inflight = this.tick()
        .then(() => undefined)
        .catch((err: unknown) => this.deps.log.error({ err }, 'guild boss weekly tick failed'))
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
