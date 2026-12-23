// MVP scheduler (GDD 6.5, ARCHITECTURE 7): every checkIntervalSec one server instance
// (Redis lock) checks each map that has an MVP:
//   - no open event and the next spawn time (Redis mvp:next:<mapId>) has passed -> spawn:
//     insert mvp_events (partial unique index: one open event per map), broadcast mvp.spawn,
//     announce on the system channel, auto-challenge every mvp_auto_go player;
//   - open event past closesAt -> close: decide first kill (earliest in-world kill time =
//     attempt time + fight seconds) and top damage, broadcast mvp.firstKill / mvp.end,
//     announce, credit both bonuses, schedule the next spawn.
// Every step is guarded in the database (unique index, closed_at / reward flags, attempt
// primary key), so a tick that outlives its lock or runs twice cannot double anything.
// Tests drive it with tick() / spawn() and the app's injectable clock.
import { randomUUID } from 'node:crypto';
import { fnv1a32, Rng, type GameData } from '@rune/core';
import type { Redis } from 'ioredis';
import type { Db } from '../db/client.js';
import { AppError } from '../errors.js';
import type { MvpEndDto } from '../routes/mvp.schema.js';
import type { ChatService } from '../services/chat.js';
import { displayNames, eventDto, mapName, monsterName, type MvpService } from '../services/mvp.js';
import { jsonStrings } from '../services/player.js';
import type { WsHub } from '../ws/hub.js';

const RELEASE = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0`;

export interface MvpSchedulerDeps {
  db: Db;
  redis: Redis;
  data: GameData;
  now: () => number;
  prefix: string;
  hub: WsHub;
  chat: ChatService;
  mvp: MvpService;
  log: { info: (o: object, m: string) => void; error: (o: object, m: string) => void };
  /** Spawn interval [min, max] minutes (default combat.json mvp.respawn*). */
  intervalMin?: [number, number];
}

export interface TickReport {
  ran: boolean;
  spawned: string[];
  closed: string[];
}

function isUniqueViolation(e: unknown): boolean {
  return (e as { code?: unknown }).code === 'P2002';
}

export class MvpScheduler {
  private timer: NodeJS.Timeout | undefined;
  private inflight: Promise<void> | undefined;

  constructor(private readonly deps: MvpSchedulerDeps) {}

  /** Maps that have an MVP: mapId -> mvpId. */
  mvpMaps(): Map<string, string> {
    const out = new Map<string, string>();
    for (const [id, m] of this.deps.data.maps) if (m.mvpId !== undefined) out.set(id, m.mvpId);
    return out;
  }

  nextKey(mapId: string): string {
    return `${this.deps.prefix}mvp:next:${mapId}`;
  }

  /** Next spawn time per MVP map (null when not scheduled yet). */
  async nextSpawns(): Promise<{ mapId: string; mvpId: string; at: number }[]> {
    const out: { mapId: string; mvpId: string; at: number }[] = [];
    for (const [mapId, mvpId] of this.mvpMaps()) {
      const v = await this.deps.redis.get(this.nextKey(mapId));
      if (v !== null) out.push({ mapId, mvpId, at: Number(v) });
    }
    return out;
  }

  private interval(mapId: string, from: number): number {
    const [lo, hi] = this.deps.intervalMin ?? [
      this.deps.data.combat.mvp.respawnMinMinutes,
      this.deps.data.combat.mvp.respawnMaxMinutes,
    ];
    const rng = new Rng(fnv1a32(`mvp:${mapId}:${from}`));
    return Math.round(rng.floatRange(lo, hi) * 60_000);
  }

  private async scheduleNext(mapId: string, from: number): Promise<number> {
    const at = from + this.interval(mapId, from);
    await this.deps.redis.set(this.nextKey(mapId), String(at));
    return at;
  }

  /** One scheduler pass (skipped when another instance holds the lock). */
  async tick(): Promise<TickReport> {
    const { redis, db } = this.deps;
    const lockKey = `${this.deps.prefix}job:mvp-scheduler`;
    const token = randomUUID();
    const ttlMs = Math.max(30_000, this.deps.data.online.mvp.checkIntervalSec * 3000);
    const got = await redis.set(lockKey, token, 'PX', ttlMs, 'NX');
    const report: TickReport = { ran: got === 'OK', spawned: [], closed: [] };
    if (got !== 'OK') return report;
    try {
      const now = this.deps.now();
      for (const [mapId] of this.mvpMaps()) {
        const open = await db.mvpEvent.findFirst({ where: { mapId, closedAt: null } });
        if (open !== null) {
          if (now >= open.closesAt.getTime() && (await this.close(open.id))) {
            report.closed.push(open.id);
          }
          continue;
        }
        const next = await redis.get(this.nextKey(mapId));
        if (next === null) await this.scheduleNext(mapId, now);
        else if (now >= Number(next)) {
          const id = await this.spawn(mapId);
          if (id !== null) report.spawned.push(id);
        }
      }
      // retry first-kill / top-damage rewards a crash may have left unpaid
      const unpaid = await db.mvpEvent.findMany({
        where: {
          closedAt: { not: null },
          OR: [
            { topDamageAccountId: { not: null }, topDamageRewarded: false },
            { firstKillAccountId: { not: null }, firstKillRewarded: false },
          ],
        },
        select: { id: true },
        // rows in backoff are skipped cheaply (one Redis read), so a wide oldest-first
        // window keeps a few persistently failing rows from starving newer ones
        orderBy: { closedAt: 'asc' },
        take: 100,
      });
      for (const e of unpaid) {
        await this.payWithBackoff(e.id, 'first', () => this.deps.mvp.awardFirstKill(e.id));
        await this.payWithBackoff(e.id, 'top', () => this.deps.mvp.awardTopDamage(e.id));
      }
    } finally {
      await redis.eval(RELEASE, 1, lockKey, token);
    }
    return report;
  }

  /**
   * One bonus payout of the catch-up loop: a failure is logged and backs off (Redis marker,
   * 2^n minutes up to an hour, n = failures in the last 7 days) so one bad row neither
   * blocks the others nor retries every pass.
   */
  private async payWithBackoff(
    eventId: string,
    which: 'first' | 'top',
    pay: () => Promise<boolean>,
  ): Promise<void> {
    const { redis, prefix, log } = this.deps;
    const base = `${prefix}mvp:payfail:${eventId}:${which}`;
    if ((await redis.exists(`${base}:wait`)) === 1) return;
    try {
      await pay();
      await redis.del(base);
    } catch (err) {
      const n = await redis.incr(base);
      await redis.expire(base, 7 * 24 * 3600);
      const waitSec = Math.min(3600, 60 * 2 ** Math.min(n - 1, 6));
      await redis.set(`${base}:wait`, '1', 'EX', waitSec);
      log.error(
        { err, eventId, which, failures: n, retryInSec: waitSec },
        'mvp bonus payout failed',
      );
    }
  }

  /** Spawns the map's MVP now (scheduler, admin); null when one is already open. */
  async spawn(mapId: string): Promise<string | null> {
    const { db, data, hub, chat } = this.deps;
    const mvpId = this.mvpMaps().get(mapId);
    if (mvpId === undefined) throw new AppError(400, 'NOT_AN_MVP_MAP', 'this map has no MVP');
    const now = this.deps.now();
    const id = randomUUID();
    try {
      await db.mvpEvent.create({
        data: {
          id,
          mvpId,
          mapId,
          spawnedAt: new Date(now),
          closesAt: new Date(now + data.online.mvp.windowSec * 1000),
        },
      });
    } catch (e) {
      if (isUniqueViolation(e)) return null;
      throw e;
    }
    await this.deps.redis.del(this.nextKey(mapId));
    const ev = await db.mvpEvent.findUniqueOrThrow({ where: { id } });
    await hub.publish(
      { to: 'all' },
      { type: 'mvp.spawn', data: { ...(await eventDto(db, ev)), serverTime: now } },
    );
    await chat.postSystem(
      `「${monsterName(data, mvpId)}」出現在「${mapName(data, mapId)}」！挑戰窗口 ${Math.round(data.online.mvp.windowSec / 60)} 分鐘。`,
      'mvp.spawn',
    );
    this.deps.log.info({ eventId: id, mvpId, mapId }, 'mvp spawned');
    await this.autoGo(id, mapId);
    return id;
  }

  /** Auto-challenges every mvp_auto_go player (attempt PK stops any double attempt). */
  async autoGo(eventId: string, mapId: string): Promise<number> {
    const players = await this.deps.db.player.findMany({
      where: { mvpAutoGo: true },
      select: { accountId: true, unlockedMaps: true },
      orderBy: { accountId: 'asc' },
    });
    let n = 0;
    for (const p of players) {
      if (
        this.deps.data.online.mvp.requireMapUnlocked &&
        !jsonStrings(p.unlockedMaps).includes(mapId)
      ) {
        continue;
      }
      try {
        await this.deps.mvp.challenge(p.accountId, eventId, true);
        n += 1;
      } catch (e) {
        if (e instanceof AppError) continue; // already challenged by hand, window closed...
        this.deps.log.error({ err: e, accountId: p.accountId }, 'mvp auto-go failed');
      }
    }
    return n;
  }

  /** Closes an event whose window ended; false when someone else already did. */
  async close(eventId: string): Promise<boolean> {
    const { db, data, hub, chat } = this.deps;
    const now = this.deps.now();
    // FOR UPDATE on the event row first: waits for in-flight challenges (they hold FOR KEY
    // SHARE on it, see services/mvp.ts) and blocks new ones until closed_at is committed, so
    // top damage below sees every attempt of the window. No players row is locked here.
    const top = await db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ closed: boolean }[]>`
        SELECT closed_at IS NOT NULL AS closed FROM mvp_events WHERE id = ${eventId}::uuid FOR UPDATE`;
      if (rows[0] === undefined || rows[0].closed) return undefined;
      // top damage: damage on the MVP, then the faster fight, then the earlier attempt
      const best = await tx.mvpAttempt.findFirst({
        where: { eventId },
        orderBy: [{ damage: 'desc' }, { seconds: 'asc' }, { at: 'asc' }],
      });
      const winner = best !== null && best.damage > 0 ? best : null;
      // first kill: earliest kill in world time, then the faster fight, then the account id
      const first = await tx.$queryRaw<{ accountId: string; seconds: number }[]>`
        SELECT account_id AS "accountId", seconds FROM mvp_attempts
        WHERE event_id = ${eventId}::uuid AND killed
        ORDER BY at + seconds * interval '1 second', seconds, account_id
        LIMIT 1`;
      const fk = first[0];
      await tx.mvpEvent.update({
        where: { id: eventId },
        data: {
          closedAt: new Date(now),
          topDamageAccountId: winner?.accountId ?? null,
          topDamage: winner?.damage ?? null,
          firstKillAccountId: fk?.accountId ?? null,
          firstKillSeconds: fk?.seconds ?? null,
        },
      });
      return best;
    });
    if (top === undefined) return false;
    const ev = await db.mvpEvent.findUniqueOrThrow({ where: { id: eventId } });
    await this.scheduleNext(ev.mapId, now);
    const attempts = await db.mvpAttempt.count({ where: { eventId } });
    const names = await displayNames(
      db,
      [ev.firstKillAccountId, ev.topDamageAccountId].filter((x): x is string => x !== null),
    );
    const end: MvpEndDto = {
      eventId,
      mvpId: ev.mvpId,
      mapId: ev.mapId,
      closedAt: now,
      attempts,
      firstKill:
        ev.firstKillAccountId === null
          ? null
          : {
              accountId: ev.firstKillAccountId,
              displayName: names.get(ev.firstKillAccountId) ?? '',
              seconds: ev.firstKillSeconds ?? 0,
            },
      topDamage:
        ev.topDamageAccountId === null || top === null
          ? null
          : {
              accountId: ev.topDamageAccountId,
              displayName: names.get(ev.topDamageAccountId) ?? '',
              damage: ev.topDamage ?? 0,
              seconds: top.seconds,
            },
    };
    if (end.firstKill !== null) {
      await hub.publish(
        { to: 'all' },
        {
          type: 'mvp.firstKill',
          data: { eventId, mvpId: ev.mvpId, mapId: ev.mapId, ...end.firstKill },
        },
      );
      await chat.postSystem(
        `${end.firstKill.displayName} 全服首殺「${monsterName(data, ev.mvpId)}」（${end.firstKill.seconds.toFixed(1)} 秒）！`,
        'mvp.firstKill',
      );
    }
    await hub.publish({ to: 'all' }, { type: 'mvp.end', data: end });
    if (end.topDamage !== null) {
      await chat.postSystem(
        `${end.topDamage.displayName} 是本次「${monsterName(data, ev.mvpId)}」的最高傷害（${end.topDamage.damage}）！`,
        'mvp.topDamage',
      );
    }
    await this.payWithBackoff(eventId, 'first', () => this.deps.mvp.awardFirstKill(eventId));
    await this.payWithBackoff(eventId, 'top', () => this.deps.mvp.awardTopDamage(eventId));
    return true;
  }

  start(): void {
    const run = (): void => {
      if (this.inflight !== undefined) return;
      this.inflight = this.tick()
        .then(() => undefined)
        .catch((err: unknown) => this.deps.log.error({ err }, 'mvp scheduler tick failed'))
        .finally(() => {
          this.inflight = undefined;
        });
    };
    this.timer = setInterval(run, this.deps.data.online.mvp.checkIntervalSec * 1000);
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
