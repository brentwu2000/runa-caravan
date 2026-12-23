// Guild boss (GDD 15.3): asynchronous group fight against a weekly shared hp pool.
//
// Attempt (POST /v1/guilds/:id/boss/attack): one transaction that locks the attacker's
// players row, checks membership (stable under that lock, see services/guild.ts) and the
// daily limit (attempts per account per Asia/Taipei day; also unique (account, day, seq) in
// the database), then creates / locks the guild_boss_weeks row FOR UPDATE (lock order:
// players -> guild_boss_weeks), runs core guildBossAttempt with the stored party and a seed
// from the player's RNG against the pool remaining under the lock, subtracts the damage and
// records the attempt. Concurrent attempts of one guild serialize on the week row, so the
// pool, total_damage and the attempt rows always agree exactly. A defeat moves the week to
// the next stage: the enhanced boss (hp × enhancedHpMult) at the guild's current level.
//
// Weekly settlement (jobs/guildBossWeekly.ts): see settleWeek below.
import { addNotice } from './notices.js';
import { randomUUID } from 'node:crypto';
import {
  guildBossAttempt,
  guildBossHp,
  guildBossRewardPool,
  openRuneBoxes,
  splitByContribution,
  type GameData,
} from '@rune/core';
import type { Redis } from 'ioredis';
import type { Db, Prisma } from '../db/client.js';
import { withPlayerLocked, type TxClient } from '../db/tx.js';
import { AppError } from '../errors.js';
import type { IdempotencyHandle } from '../middleware/idempotency.js';
import type {
  GuildBossAttackResponse,
  GuildBossLeaderboardResponse,
  GuildBossStatusResponse,
} from '../routes/guilds.schema.js';
import type { WsHub } from '../ws/hub.js';
import { memberIds, type GuildService } from './guild.js';
import { isoWeek } from './leaderboard.js';
import { taipeiDay } from './party.js';
import { jsonCounts, loadIdleState } from './player.js';
import { playerRng, rngColumn } from './resources.js';

/** Reward key of the rune boxes in the split pool (never a material id). */
const RUNE_BOX = '@runeBox';
const DAY_MS = 86_400_000;

export interface GuildBossDeps {
  db: Db;
  redis: Redis;
  data: GameData;
  now: () => number;
  prefix: string;
  hub: WsHub;
  guilds: GuildService;
  log: { error: (o: object, m: string) => void };
}

type WeekRow = Prisma.GuildBossWeekGetPayload<object>;

export interface SettleReport {
  guildId: string;
  week: string;
  /** Accounts credited by this run (0 on a rerun). */
  paid: string[];
  skipped: number;
}

export class GuildBossService {
  constructor(private readonly deps: GuildBossDeps) {}

  private get tz(): number {
    return this.deps.data.online.leaderboards.timeZoneOffsetHours;
  }

  week(ms: number = this.deps.now()): string {
    return isoWeek(ms, this.tz);
  }

  /** Next local midnight and next local Monday 00:00 after `ms` (UTC ms). */
  resets(ms: number): { day: number; week: number } {
    const off = this.tz * 3600_000;
    const local = ms + off;
    const dayStart = Math.floor(local / DAY_MS) * DAY_MS;
    const dow = (new Date(dayStart).getUTCDay() + 6) % 7; // Monday = 0
    return { day: dayStart + DAY_MS - off, week: dayStart + (7 - dow) * DAY_MS - off };
  }

  leaderboardKey(week: string): string {
    return `${this.deps.prefix}lb:guildboss:${week}`;
  }

  private static poolDto(w: WeekRow) {
    return {
      week: w.week,
      stage: w.stage,
      enhanced: w.stage > 0,
      poolMax: w.poolMax,
      poolRemaining: w.poolRemaining,
      totalDamage: Number(w.totalDamage),
    };
  }

  /**
   * Headcount the week's pool is sized by: max(current members, distinct accounts that
   * attacked this week, `attacker` included). Counting past attackers means members who
   * left (rotating accounts through free slots) keep their share in the pool.
   */
  private static async headcount(
    db: TxClient,
    guildId: string,
    week: string,
    attacker?: string,
  ): Promise<number> {
    const [members, attackers] = await Promise.all([
      db.guildMember.count({ where: { guildId } }),
      db.guildBossAttempt.groupBy({ by: ['accountId'], where: { guildId, week } }),
    ]);
    const ids = new Set(attackers.map((a) => a.accountId));
    if (attacker !== undefined) ids.add(attacker);
    return Math.max(members, ids.size);
  }

  /** The pool the headcount calls for: grown by the difference, never shrunk. */
  private static grown(data: GameData, w: WeekRow, headcount: number): WeekRow {
    const want = guildBossHp(data, w.guildLevel, headcount, w.stage > 0);
    if (want <= w.poolMax || w.closedAt !== null) return w;
    return { ...w, poolMax: want, poolRemaining: w.poolRemaining + (want - w.poolMax) };
  }

  /**
   * Creates the week row if missing (sized at the guild's current level and headcount), then
   * locks it. A pool smaller than the headcount calls for grows by the difference (poolMax
   * and poolRemaining alike), so inviting or rotating members after the pool was created
   * cannot make the boss cheaper; members leaving never shrink it.
   */
  private async lockWeek(
    tx: TxClient,
    guildId: string,
    week: string,
    attacker: string,
  ): Promise<{ w: WeekRow; members: number }> {
    const g = await tx.guild.findUnique({ where: { id: guildId }, select: { level: true } });
    const level = g?.level ?? 1;
    const hp = guildBossHp(
      this.deps.data,
      level,
      await GuildBossService.headcount(tx, guildId, week, attacker),
    );
    await tx.guildBossWeek.createMany({
      data: [{ guildId, week, stage: 0, guildLevel: level, poolMax: hp, poolRemaining: hp }],
      skipDuplicates: true,
    });
    await tx.$queryRaw`SELECT 1 FROM guild_boss_weeks
      WHERE guild_id = ${guildId}::uuid AND week = ${week} FOR UPDATE`;
    let w = await tx.guildBossWeek.findUnique({ where: { guildId_week: { guildId, week } } });
    if (w === null) throw new Error('guild boss week row vanished');
    // recounted under the week lock (concurrent attackers are serialized here)
    const members = await GuildBossService.headcount(tx, guildId, week, attacker);
    const g2 = GuildBossService.grown(this.deps.data, w, members);
    if (g2 !== w) {
      w = await tx.guildBossWeek.update({
        where: { guildId_week: { guildId, week } },
        data: { poolMax: g2.poolMax, poolRemaining: g2.poolRemaining },
      });
    }
    return { w, members };
  }

  async attack(
    accountId: string,
    guildId: string,
    idem: IdempotencyHandle | undefined,
  ): Promise<GuildBossAttackResponse> {
    const { db, data } = this.deps;
    const cfg = data.online.guildBoss;
    const out = await withPlayerLocked(db, accountId, async (tx, player) => {
      const now = this.deps.now();
      const m = await tx.guildMember.findUnique({ where: { accountId } });
      if (m === null || m.guildId !== guildId) {
        throw new AppError(403, 'GUILD_NOT_MEMBER', 'not a member of this guild');
      }
      const day = taipeiDay(now);
      const used = await tx.guildBossAttempt.count({ where: { accountId, day } });
      if (used >= cfg.attemptsPerDay) {
        throw new AppError(409, 'GUILD_BOSS_NO_ATTEMPTS', 'no guild boss attempts left today');
      }
      const week = this.week(now);
      const { w, members } = await this.lockWeek(tx, guildId, week, accountId);
      if (w.closedAt !== null) {
        throw new AppError(409, 'GUILD_BOSS_WEEK_CLOSED', 'this week is being settled');
      }
      const st = await loadIdleState(tx, data, accountId);
      const rng = playerRng(player);
      const seed = rng.int(0, 0x7fffffff);
      const enhanced = w.stage > 0;
      const fight = guildBossAttempt(data, {
        party: st.party,
        seed,
        guildLevel: w.guildLevel,
        enhanced,
        poolMax: w.poolMax,
        remainingHp: w.poolRemaining,
      });
      let next: Prisma.GuildBossWeekUpdateInput;
      if (fight.defeated) {
        // the enhanced boss follows, sized at the guild's level now
        const g = await tx.guild.findUnique({ where: { id: guildId }, select: { level: true } });
        const level = g?.level ?? w.guildLevel;
        const hp = guildBossHp(data, level, members, true);
        next = {
          stage: w.stage + 1,
          guildLevel: level,
          poolMax: hp,
          poolRemaining: hp,
          totalDamage: w.totalDamage + BigInt(fight.damage),
        };
      } else {
        next = {
          poolRemaining: w.poolRemaining - fight.damage,
          totalDamage: w.totalDamage + BigInt(fight.damage),
        };
      }
      const after = await tx.guildBossWeek.update({
        where: { guildId_week: { guildId, week } },
        data: next,
      });
      const attemptId = randomUUID();
      await tx.guildBossAttempt.create({
        data: {
          id: attemptId,
          guildId,
          week,
          accountId,
          day,
          seq: used + 1,
          stage: w.stage,
          damage: fight.damage,
          seconds: fight.seconds,
          defeated: fight.defeated,
          seed,
          at: new Date(now),
          script: fight.script as unknown as Prisma.InputJsonValue,
        },
      });
      const stateVersion = player.stateVersion + 1;
      await tx.player.update({
        where: { accountId },
        data: { rngState: rngColumn(rng), stateVersion },
      });
      const body: GuildBossAttackResponse = {
        attemptId,
        guildId,
        day,
        attemptsLeft: cfg.attemptsPerDay - used - 1,
        stage: w.stage,
        enhanced,
        damage: fight.damage,
        seconds: fight.seconds,
        defeated: fight.defeated,
        deaths: fight.deaths,
        wiped: fight.wiped,
        pool: GuildBossService.poolDto(after),
        script: fight.script,
        state: { stateVersion },
      };
      await idem?.storeInTx(tx, 200, body);
      return { body, week, now, members: await memberIds(tx, guildId) };
    });
    await this.afterAttack(accountId, out.body, out.week, out.now, out.members);
    return out.body;
  }

  private async afterAttack(
    accountId: string,
    r: GuildBossAttackResponse,
    week: string,
    now: number,
    members: string[],
  ): Promise<void> {
    try {
      const key = this.leaderboardKey(week);
      const retainSec = this.deps.data.online.leaderboards.weeklyRetainWeeks * 7 * 86400;
      if (r.damage > 0) {
        await this.deps.redis
          .multi()
          .zincrby(key, r.damage, r.guildId)
          .expire(key, retainSec)
          .exec();
      }
      const name =
        (
          await this.deps.db.account.findUnique({
            where: { id: accountId },
            select: { displayName: true },
          })
        )?.displayName ?? '';
      await this.deps.guilds.publish(
        { guildId: r.guildId, reason: 'boss', accountId, by: accountId, to: members },
        {
          ...r.pool,
          attemptId: r.attemptId,
          displayName: name,
          damage: r.damage,
          defeated: r.defeated,
          at: now,
        },
      );
    } catch (err) {
      this.deps.log.error({ err }, 'guild boss after-attack work failed');
    }
  }

  async status(accountId: string, guildId: string): Promise<GuildBossStatusResponse> {
    const { db, data } = this.deps;
    const cfg = data.online.guildBoss;
    const m = await db.guildMember.findUnique({ where: { accountId } });
    if (m === null || m.guildId !== guildId) {
      throw new AppError(403, 'GUILD_NOT_MEMBER', 'not a member of this guild');
    }
    const now = this.deps.now();
    const week = this.week(now);
    const day = taipeiDay(now);
    const g = await db.guild.findUnique({ where: { id: guildId }, select: { level: true } });
    const w = await db.guildBossWeek.findUnique({ where: { guildId_week: { guildId, week } } });
    // same headcount rule as an attack, so the shown pool matches what the next attack uses
    const members = await GuildBossService.headcount(db, guildId, week);
    const hp = guildBossHp(data, g?.level ?? 1, members);
    const pool =
      w === null
        ? { week, stage: 0, enhanced: false, poolMax: hp, poolRemaining: hp, totalDamage: 0 }
        : GuildBossService.poolDto(GuildBossService.grown(data, w, members));
    const [groups, mine, reward] = await Promise.all([
      db.guildBossAttempt.groupBy({
        by: ['accountId'],
        where: { guildId, week },
        _sum: { damage: true },
        _count: { _all: true },
      }),
      db.guildBossAttempt.findMany({ where: { accountId, day }, orderBy: { seq: 'asc' } }),
      db.guildBossReward.findFirst({ where: { accountId }, orderBy: { at: 'desc' } }),
    ]);
    const names = new Map(
      (
        await db.account.findMany({
          where: { id: { in: groups.map((x) => x.accountId) } },
          select: { id: true, displayName: true },
        })
      ).map((a) => [a.id, a.displayName]),
    );
    const ranking = groups
      .map((x) => ({
        accountId: x.accountId,
        displayName: names.get(x.accountId) ?? '',
        damage: x._sum.damage ?? 0,
        attempts: x._count._all,
      }))
      .sort((a, b) => b.damage - a.damage || (a.accountId < b.accountId ? -1 : 1))
      .map((x, i) => ({ rank: i + 1, ...x }));
    const resets = this.resets(now);
    return {
      guildId,
      serverTime: now,
      weekResetsAt: resets.week,
      dayResetsAt: resets.day,
      attemptsPerDay: cfg.attemptsPerDay,
      attemptsLeft: Math.max(0, cfg.attemptsPerDay - mine.length),
      pool,
      ranking,
      myAttempts: mine.map((a) => ({
        attemptId: a.id,
        at: a.at.getTime(),
        stage: a.stage,
        damage: a.damage,
        seconds: a.seconds,
        defeated: a.defeated,
      })),
      lastReward:
        reward === null
          ? null
          : {
              guildId: reward.guildId,
              week: reward.week,
              defeats: reward.defeats,
              damage: Number(reward.damage),
              materials: jsonCounts(reward.materials),
              runes: Array.isArray(reward.runes)
                ? reward.runes.filter((x): x is string => typeof x === 'string')
                : [],
              at: reward.at.getTime(),
            },
    };
  }

  /** Weekly board (GDD 15.2): guilds by this week's total damage (Redis sorted set). */
  async leaderboard(accountId: string, week?: string): Promise<GuildBossLeaderboardResponse> {
    const { db, redis, data } = this.deps;
    const w = week ?? this.week();
    const key = this.leaderboardKey(w);
    const raw = await redis.zrevrange(key, 0, data.online.leaderboards.topN - 1, 'WITHSCORES');
    const rows: { guildId: string; damage: number }[] = [];
    for (let i = 0; i + 1 < raw.length; i += 2) {
      rows.push({ guildId: raw[i] ?? '', damage: Number(raw[i + 1]) });
    }
    const guilds = new Map(
      (
        await db.guild.findMany({
          where: { id: { in: rows.map((r) => r.guildId) } },
          select: { id: true, name: true, level: true },
        })
      ).map((g) => [g.id, g]),
    );
    const m = await db.guildMember.findUnique({ where: { accountId } });
    let mine: GuildBossLeaderboardResponse['mine'] = null;
    if (m !== null) {
      const [rank, score] = await Promise.all([
        redis.zrevrank(key, m.guildId),
        redis.zscore(key, m.guildId),
      ]);
      if (rank !== null && score !== null) mine = { rank: rank + 1, damage: Number(score) };
    }
    return {
      week: w,
      entries: rows.map((r, i) => ({
        rank: i + 1,
        guildId: r.guildId,
        name: guilds.get(r.guildId)?.name ?? '',
        level: guilds.get(r.guildId)?.level ?? 1,
        damage: r.damage,
      })),
      mine,
    };
  }

  /**
   * Weekly settlement of one finished guild week (idempotent, safe to rerun or race):
   *   1. close: lock the week row FOR UPDATE (no players row held, so this waits for every
   *      in-flight attempt to commit and never inverts the players -> week order) and set
   *      closed_at; later attempts on it get GUILD_BOSS_WEEK_CLOSED;
   *   2. split the reward pool of the week's progress (defeats = stage) by damage share
   *      (core splitByContribution) among everyone who attacked, members or not any more;
   *   3. per player (ascending account id), one transaction holding the players row inserts
   *      guild_boss_rewards (primary key guild + week + account; skipDuplicates) and only
   *      when that inserted a row credits the materials and opens the rune boxes with the
   *      player's RNG (stateVersion + 1);
   *   4. set settled_at.
   */
  async settleWeek(guildId: string, week: string): Promise<SettleReport> {
    const { db, data } = this.deps;
    const w = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM guild_boss_weeks
        WHERE guild_id = ${guildId}::uuid AND week = ${week} FOR UPDATE`;
      const row = await tx.guildBossWeek.findUnique({ where: { guildId_week: { guildId, week } } });
      if (row !== null && row.closedAt === null) {
        return tx.guildBossWeek.update({
          where: { guildId_week: { guildId, week } },
          data: { closedAt: new Date(this.deps.now()) },
        });
      }
      return row;
    });
    const report: SettleReport = { guildId, week, paid: [], skipped: 0 };
    if (w === null) return report;
    const groups = await db.guildBossAttempt.groupBy({
      by: ['accountId'],
      where: { guildId, week },
      _sum: { damage: true },
    });
    const contributions = groups
      .map((x) => ({ id: x.accountId, damage: x._sum.damage ?? 0 }))
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    // rank inside the guild by damage (ties: account id), for the weekly notice
    const rankOf = new Map(
      [...contributions]
        .sort((a, b) => b.damage - a.damage || (a.id < b.id ? -1 : 1))
        .map((c, i) => [c.id, i + 1]),
    );
    const pool = guildBossRewardPool(data, w.stage);
    const split = splitByContribution(
      { ...pool.materials, [RUNE_BOX]: pool.runeBoxes },
      contributions,
    );
    for (const c of contributions) {
      const share = split.get(c.id);
      if (share === undefined) continue;
      try {
        const paid = await withPlayerLocked(db, c.id, async (tx, player) => {
          const rng = playerRng(player);
          const runes = openRuneBoxes(data, rng, share[RUNE_BOX] ?? 0);
          const gained: Record<string, number> = {};
          for (const [k, n] of Object.entries(share)) if (k !== RUNE_BOX && n > 0) gained[k] = n;
          const { count } = await tx.guildBossReward.createMany({
            data: [
              {
                guildId,
                week,
                accountId: c.id,
                damage: BigInt(c.damage),
                defeats: w.stage,
                materials: gained,
                runes,
                at: new Date(this.deps.now()),
              },
            ],
            skipDuplicates: true,
          });
          if (count === 0) return false;
          const materials = jsonCounts(player.materials);
          for (const [k, n] of Object.entries(gained)) materials[k] = (materials[k] ?? 0) + n;
          const runeCounts = jsonCounts(player.runes);
          for (const r of runes) runeCounts[r] = (runeCounts[r] ?? 0) + 1;
          await tx.player.update({
            where: { accountId: c.id },
            data: {
              materials,
              runes: runeCounts,
              rngState: rngColumn(rng),
              stateVersion: player.stateVersion + 1,
            },
          });
          await addNotice(
            tx,
            c.id,
            'guild_boss_weekly',
            {
              week,
              guildId,
              defeats: w.stage,
              damage: c.damage,
              rank: rankOf.get(c.id) ?? null,
              attackers: contributions.length,
              rewards: { materials: gained, runes },
            },
            this.deps.now(),
          );
          return true;
        });
        if (paid) report.paid.push(c.id);
        else report.skipped += 1;
      } catch (err) {
        // a deleted account cannot be paid; everyone else still is
        if (err instanceof AppError && err.code === 'PLAYER_NOT_FOUND') report.skipped += 1;
        else throw err;
      }
    }
    await db.guildBossWeek.updateMany({
      where: { guildId, week, settledAt: null },
      data: { settledAt: new Date(this.deps.now()) },
    });
    if (report.paid.length > 0) {
      try {
        await this.deps.hub.publish(
          { to: 'accounts', ids: report.paid },
          { type: 'state.invalidate', data: { reason: 'guild.bossReward' } },
        );
        await this.deps.guilds.publish({
          guildId,
          reason: 'boss_settled',
          accountId: null,
          by: null,
          to: contributions.map((x) => x.id),
        });
      } catch (err) {
        this.deps.log.error({ err }, 'guild boss settlement notice failed');
      }
    }
    return report;
  }

  /** Unsettled weeks before the current one (oldest first). */
  async dueWeeks(limit = 100): Promise<{ guildId: string; week: string }[]> {
    return this.deps.db.guildBossWeek.findMany({
      where: { settledAt: null, week: { lt: this.week() } },
      orderBy: [{ week: 'asc' }, { guildId: 'asc' }],
      select: { guildId: true, week: true },
      take: limit,
    });
  }
}
