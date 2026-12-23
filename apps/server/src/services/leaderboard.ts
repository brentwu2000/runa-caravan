// Leaderboards (GDD 15.2, ARCHITECTURE 6): Redis sorted sets.
//   lb:level             level, ties: earlier achiever first        (never reset)
//   lb:cards             registered cards, ties: earlier first      (never reset)
//   lb:mvp:<id>:<week>   fastest kill per MVP, lower first          (weekly)
// Weekly boards key on the ISO week in the reset time zone (Asia/Taipei, Monday 00:00), so
// the reset is the key rollover; old weeks expire after leaderboards.weeklyRetainWeeks.
// Updates are best effort after the write transaction commits (a 60 s stale board is fine).
import type { GameData } from '@rune/core';
import type { Redis } from 'ioredis';
import type { Db } from '../db/client.js';
import { AppError } from '../errors.js';

/** value × VALUE_SCALE + (TIME_SCALE − achieved second): higher value, then earlier, wins. */
const VALUE_SCALE = 1e13;
/** MVP: kill ms × MS_SCALE + achieved second: faster, then earlier, wins. */
const MS_SCALE = 1e10;

export type BoardRef = { kind: 'level' } | { kind: 'cards' } | { kind: 'mvp'; mvpId: string };

export interface BoardEntry {
  rank: number;
  accountId: string;
  displayName: string;
  /** level, card count, or kill seconds. */
  value: number;
  achievedAt: number;
}

export interface BoardView {
  board: string;
  /** ISO week of a weekly board ("2027-W01"), else null. */
  week: string | null;
  entries: BoardEntry[];
  me: { rank: number; value: number; achievedAt: number } | null;
}

/** ISO 8601 week id ("YYYY-Www") of `ms` in a fixed UTC offset. */
export function isoWeek(ms: number, offsetHours: number): string {
  const d = new Date(ms + offsetHours * 3600_000);
  const day = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
  // Thursday of this week decides the year
  const thu = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 4 - day);
  const year = new Date(thu).getUTCFullYear();
  const week = Math.floor((thu - Date.UTC(year, 0, 1)) / (7 * 86400_000)) + 1;
  return `${year}-W${String(week).padStart(2, '0')}`;
}

function decode(ref: BoardRef, score: number): { value: number; achievedAt: number } {
  if (ref.kind === 'mvp') {
    const ms = Math.floor(score / MS_SCALE);
    return { value: ms / 1000, achievedAt: (score - ms * MS_SCALE) * 1000 };
  }
  const value = Math.floor(score / VALUE_SCALE);
  return { value, achievedAt: (VALUE_SCALE - (score - value * VALUE_SCALE)) * 1000 };
}

export class LeaderboardService {
  constructor(
    private readonly redis: Redis,
    private readonly db: Db,
    private readonly data: GameData,
    private readonly now: () => number,
    private readonly prefix: string,
  ) {}

  week(ms: number = this.now()): string {
    return isoWeek(ms, this.data.online.leaderboards.timeZoneOffsetHours);
  }

  /** Board id as the API names it: "level", "cards", "mvp/<mvpId>". */
  static boardId(ref: BoardRef): string {
    return ref.kind === 'mvp' ? `mvp/${ref.mvpId}` : ref.kind;
  }

  key(ref: BoardRef, week: string = this.week()): string {
    return ref.kind === 'mvp'
      ? `${this.prefix}lb:mvp:${ref.mvpId}:${week}`
      : `${this.prefix}lb:${ref.kind}`;
  }

  /** Boards that exist: level, cards and one per MVP monster on a map. */
  boards(): string[] {
    const mvps = [...this.data.maps.values()]
      .map((m) => m.mvpId)
      .filter((id): id is string => id !== undefined);
    return ['level', 'cards', ...[...new Set(mvps)].map((id) => `mvp/${id}`)];
  }

  /**
   * Drops a deleted account from every board: level, cards and each MVP board of every
   * week still kept in Redis (found with SCAN; boards are few, purges are rare).
   */
  async forget(accountId: string): Promise<void> {
    const keys = [this.key({ kind: 'level' }), this.key({ kind: 'cards' })];
    let cursor = '0';
    do {
      const [next, found] = await this.redis.scan(
        cursor,
        'MATCH',
        `${this.prefix}lb:mvp:*`,
        'COUNT',
        500,
      );
      cursor = next;
      keys.push(...found);
    } while (cursor !== '0');
    const m = this.redis.multi();
    for (const k of keys) m.zrem(k, accountId);
    await m.exec();
  }

  async recordLevel(accountId: string, level: number, at: number): Promise<void> {
    await this.recordHigh({ kind: 'level' }, accountId, level, at);
  }

  async recordCards(accountId: string, count: number, at: number): Promise<void> {
    if (count <= 0) return;
    await this.recordHigh({ kind: 'cards' }, accountId, count, at);
  }

  private async recordHigh(ref: BoardRef, accountId: string, value: number, at: number) {
    const score = value * VALUE_SCALE + (VALUE_SCALE - Math.floor(at / 1000));
    // GT: a higher value always wins; the same value later scores lower and is ignored
    await this.redis.zadd(this.key(ref), 'GT', score, accountId);
  }

  async recordMvpKill(accountId: string, mvpId: string, seconds: number, at: number) {
    const key = this.key({ kind: 'mvp', mvpId }, this.week(at));
    const score = Math.round(seconds * 1000) * MS_SCALE + Math.floor(at / 1000);
    const retainSec = this.data.online.leaderboards.weeklyRetainWeeks * 7 * 86400;
    await this.redis.multi().zadd(key, 'LT', score, accountId).expire(key, retainSec).exec();
  }

  /** Card collection size from the database (after a write committed). */
  async refreshCards(accountId: string, at: number): Promise<void> {
    const n = await this.db.cardCollection.count({ where: { playerId: accountId } });
    await this.recordCards(accountId, n, at);
  }

  parse(id: string): BoardRef {
    if (id === 'level' || id === 'cards') return { kind: id };
    if (id.startsWith('mvp/')) {
      const mvpId = id.slice(4);
      const m = this.data.monsters.get(mvpId);
      if (m !== undefined && m.tier === 'mvp') return { kind: 'mvp', mvpId };
    }
    throw new AppError(404, 'LEADERBOARD_NOT_FOUND', 'unknown leaderboard');
  }

  async view(ref: BoardRef, accountId: string, week?: string): Promise<BoardView> {
    const weekly = ref.kind === 'mvp';
    const w = weekly ? (week ?? this.week()) : undefined;
    const key = this.key(ref, w);
    const n = this.data.online.leaderboards.topN;
    const asc = ref.kind === 'mvp';
    const raw = asc
      ? await this.redis.zrange(key, 0, n - 1, 'WITHSCORES')
      : await this.redis.zrevrange(key, 0, n - 1, 'WITHSCORES');
    const rows: { accountId: string; score: number }[] = [];
    for (let i = 0; i + 1 < raw.length; i += 2) {
      rows.push({ accountId: raw[i] ?? '', score: Number(raw[i + 1]) });
    }
    const names = new Map(
      (
        await this.db.account.findMany({
          where: { id: { in: rows.map((r) => r.accountId) } },
          select: { id: true, displayName: true },
        })
      ).map((a) => [a.id, a.displayName]),
    );
    const entries = rows.map((r, i) => ({
      rank: i + 1,
      accountId: r.accountId,
      displayName: names.get(r.accountId) ?? '',
      ...decode(ref, r.score),
    }));
    const [rank, score] = await Promise.all([
      asc ? this.redis.zrank(key, accountId) : this.redis.zrevrank(key, accountId),
      this.redis.zscore(key, accountId),
    ]);
    const me =
      rank === null || score === null ? null : { rank: rank + 1, ...decode(ref, Number(score)) };
    return { board: LeaderboardService.boardId(ref), week: w ?? null, entries, me };
  }
}
