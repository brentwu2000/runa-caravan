// Guilds (GDD 15.3): create, list / search, apply, approve / reject, leave, kick, promote /
// demote, transfer, donate, level-up and techs.
//
// Lock order (every guild write; deadlock-free because every path takes locks in the same
// order and never the reverse):
//   1. players rows of every account the write touches (actor, target / applicant), in
//      ascending account id (db/tx.ts lockPlayers sorts them),
//   2. the guilds row (SELECT ... FOR UPDATE),
//   3. (guild boss only) the guild_boss_weeks row.
// Invariant: a guild_members row of account X is only inserted, changed or deleted while
// X's players row and the guild row are both locked, so holding X's players row makes X's
// membership stable, and holding the guild row makes the member list (cap, officer count,
// leader) stable. Writes that change player resources (create, donate) bump stateVersion.
// Bonus timing (DECISIONS M11): approve / leave / kick / disband settle the joining or
// leaving player first in the same transaction (their players row is already locked), and
// a settlement uses the tech levels reached by the start of its period (guild_tech_upgrades),
// so neither membership nor tech changes re-rate time before them.
import { addNotice } from './notices.js';
import { recordGold } from './economy.js';
import { randomUUID } from 'node:crypto';
import {
  filterChatText,
  guildLevelUpCost,
  guildMemberCap,
  guildTechCost,
  guildTechEffects,
  maxGuildLevel,
  sanitizeChatText,
  type GameData,
  type GuildRole,
} from '@rune/core';
import type { Db } from '../db/client.js';
import { withPlayersLocked, type LockedTx, type PlayerRow, type TxClient } from '../db/tx.js';
import { AppError } from '../errors.js';
import type { IdempotencyHandle } from '../middleware/idempotency.js';
import type {
  GuildActionResponse,
  GuildDetailDto,
  GuildSummaryDto,
  GuildUpdateReason,
} from '../routes/guilds.schema.js';
import type { WsHub } from '../ws/hub.js';
import { settleIfDue, type IdleDeps, type SettleOutcome } from './idle.js';
import { jsonCounts } from './player.js';
import { spendGold, spendMaterials } from './resources.js';

export interface GuildDeps {
  db: Db;
  data: GameData;
  now: () => number;
  hub: WsHub;
  log: { error: (o: object, m: string) => void };
  idle: IdleDeps;
  /**
   * After commit, for each account whose guild bonus changed (joined / left / kicked):
   * the settlement it got first (null when it had settled moments ago). Best effort.
   */
  afterMembership?: (accountId: string, settled: SettleOutcome | null) => Promise<void>;
}

/** Unique key of a guild name: NFKC + lower-case (full-width "Ａ" equals "a"). */
export function guildNameKey(name: string): string {
  return name.normalize('NFKC').toLowerCase();
}

export interface GuildRow {
  id: string;
  name: string;
  level: number;
  funds: bigint;
  createdAt: Date;
  disbandedAt: Date | null;
}

export interface GuildNotice {
  guildId: string;
  reason: GuildUpdateReason;
  /** Subject of the change (joined / kicked / promoted ...), or null. */
  accountId: string | null;
  /** Actor (null for the weekly settlement). */
  by: string | null;
  /** Who gets the message: members (officers+ for applications) plus extra accounts. */
  to: string[];
}

type NoticeDraft = Omit<GuildNotice, 'to'> & { extra?: string[]; officersOnly?: boolean };

const RANK: Record<GuildRole, number> = { member: 0, officer: 1, leader: 2 };

/** Locks the guilds row (after the players rows). 404 when missing or disbanded. */
export async function lockGuild(tx: TxClient, guildId: string): Promise<GuildRow> {
  const rows = await tx.$queryRaw<GuildRow[]>`
    SELECT id::text AS id, name, level, funds, created_at AS "createdAt",
           disbanded_at AS "disbandedAt"
    FROM guilds WHERE id = ${guildId}::uuid FOR UPDATE`;
  const g = rows[0];
  if (g === undefined || g.disbandedAt !== null) {
    throw new AppError(404, 'GUILD_NOT_FOUND', 'guild not found');
  }
  return g;
}

/** Tech levels of a guild as a record. */
export async function guildTechLevels(
  tx: TxClient | Db,
  guildId: string,
): Promise<Record<string, number>> {
  const rows = await tx.guildTech.findMany({ where: { guildId } });
  return Object.fromEntries(rows.map((r) => [r.techId, r.level]));
}

/** Account ids of a guild's members (officers and the leader only with `officersOnly`). */
export async function memberIds(
  tx: TxClient | Db,
  guildId: string,
  officersOnly = false,
): Promise<string[]> {
  const rows = await tx.guildMember.findMany({
    where: officersOnly ? { guildId, role: { in: ['officer', 'leader'] } } : { guildId },
    select: { accountId: true },
  });
  return rows.map((r) => r.accountId);
}

export class GuildService {
  constructor(private readonly deps: GuildDeps) {}

  // ------------------------------------------------------------------ reads

  /** Detail of a live guild as `viewerId` sees it (applications only for officer+). */
  async detail(tx: TxClient | Db, guildId: string, viewerId: string): Promise<GuildDetailDto> {
    const { data } = this.deps;
    const g = await tx.guild.findUnique({ where: { id: guildId } });
    if (g === null || g.disbandedAt !== null) {
      throw new AppError(404, 'GUILD_NOT_FOUND', 'guild not found');
    }
    const [members, techs, apps] = await Promise.all([
      tx.guildMember.findMany({
        where: { guildId },
        include: {
          account: { select: { displayName: true, player: { select: { level: true } } } },
        },
      }),
      guildTechLevels(tx, guildId),
      tx.guildApplication.findMany({
        where: { guildId },
        orderBy: { at: 'asc' },
        include: {
          account: { select: { displayName: true, player: { select: { level: true } } } },
        },
      }),
    ]);
    members.sort(
      (a, b) =>
        RANK[b.role] - RANK[a.role] ||
        a.joinedAt.getTime() - b.joinedAt.getTime() ||
        (a.accountId < b.accountId ? -1 : 1),
    );
    const me = members.find((m) => m.accountId === viewerId);
    const leader = members.find((m) => m.role === 'leader');
    return {
      id: g.id,
      name: g.name,
      level: g.level,
      memberCount: members.length,
      memberCap: guildMemberCap(data, g.level),
      leaderName: leader?.account.displayName ?? '',
      createdAt: g.createdAt.getTime(),
      funds: Number(g.funds),
      maxLevel: maxGuildLevel(data),
      nextLevelCost: guildLevelUpCost(data, g.level),
      techs,
      members: members.map((m) => ({
        accountId: m.accountId,
        displayName: m.account.displayName,
        role: m.role,
        level: m.account.player?.level ?? 1,
        contribution: Number(m.contribution),
        joinedAt: m.joinedAt.getTime(),
      })),
      myRole: me?.role ?? null,
      applications:
        me !== undefined && RANK[me.role] >= RANK.officer
          ? apps.map((a) => ({
              accountId: a.accountId,
              displayName: a.account.displayName,
              level: a.account.player?.level ?? 1,
              at: a.at.getTime(),
            }))
          : [],
    };
  }

  async list(
    q: string | undefined,
    page: number,
  ): Promise<{ page: number; pageSize: number; total: number; guilds: GuildSummaryDto[] }> {
    const { db, data } = this.deps;
    const pageSize = data.online.guild.listPageSize;
    const where = {
      disbandedAt: null,
      ...(q === undefined || q.trim() === ''
        ? {}
        : { nameKey: { contains: guildNameKey(q.trim()) } }),
    };
    const [total, rows] = await Promise.all([
      db.guild.count({ where }),
      db.guild.findMany({
        where,
        orderBy: [{ level: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          _count: { select: { members: true } },
          members: {
            where: { role: 'leader' },
            include: { account: { select: { displayName: true } } },
          },
        },
      }),
    ]);
    return {
      page,
      pageSize,
      total,
      guilds: rows.map((g) => ({
        id: g.id,
        name: g.name,
        level: g.level,
        memberCount: g._count.members,
        memberCap: guildMemberCap(data, g.level),
        leaderName: g.members[0]?.account.displayName ?? '',
      })),
    };
  }

  async mine(accountId: string) {
    const { db } = this.deps;
    const m = await db.guildMember.findUnique({ where: { accountId } });
    const apps = await db.guildApplication.findMany({
      where: { accountId },
      orderBy: { at: 'asc' },
      include: { guild: { select: { name: true } } },
    });
    return {
      guild: m === null ? null : await this.detail(db, m.guildId, accountId),
      applications: apps.map((a) => ({
        guildId: a.guildId,
        name: a.guild.name,
        at: a.at.getTime(),
      })),
    };
  }

  // ------------------------------------------------------------------ helpers

  private validName(raw: string): string {
    const g = this.deps.data.online.guild;
    const name = sanitizeChatText(raw).trim();
    const len = [...name].length;
    if (len < g.nameMinLength || len > g.nameMaxLength) {
      throw new AppError(
        400,
        'GUILD_NAME_INVALID',
        `guild name must be ${g.nameMinLength}-${g.nameMaxLength} characters`,
      );
    }
    if (filterChatText(this.deps.data.online.chat.blocklist, name).hits > 0) {
      throw new AppError(400, 'GUILD_NAME_INVALID', 'guild name contains a blocked word');
    }
    return name;
  }

  /**
   * Runs a guild write: locks the players rows of `accountIds`, then the guild row; stores
   * the response for Idempotency-Key in the transaction; publishes guild.update after commit.
   */
  private async write(
    accountIds: string[],
    guildId: string,
    idem: IdempotencyHandle | undefined,
    viewerId: string,
    fn: (
      tx: LockedTx,
      players: ReadonlyMap<string, PlayerRow>,
      guild: GuildRow,
    ) => Promise<{
      notice: NoticeDraft;
      state?: GuildActionResponse['state'];
      /** Accounts whose guild bonus changed, with the settlement they got first. */
      membership?: [string, SettleOutcome | null][];
    }>,
  ): Promise<GuildActionResponse> {
    const { db } = this.deps;
    const out = await withPlayersLocked(db, accountIds, async (tx, players) => {
      const guild = await lockGuild(tx, guildId);
      const r = await fn(tx, players, guild);
      const live = await tx.guild.findUnique({
        where: { id: guildId },
        select: { disbandedAt: true },
      });
      const isMember =
        live?.disbandedAt === null &&
        (await tx.guildMember.findUnique({ where: { accountId: viewerId } }))?.guildId === guildId;
      const body: GuildActionResponse = {
        guild: isMember ? await this.detail(tx, guildId, viewerId) : null,
        state: r.state ?? null,
      };
      await idem?.storeInTx(tx, 200, body);
      const { extra, officersOnly, ...rest } = r.notice;
      const members = await memberIds(tx, guildId, officersOnly === true);
      const to = [...new Set([...members, ...(extra ?? [])])];
      return { body, notice: { ...rest, to }, membership: r.membership ?? [] };
    });
    await this.publish(out.notice);
    for (const [accountId, settled] of out.membership) {
      try {
        await this.deps.afterMembership?.(accountId, settled);
      } catch (err) {
        this.deps.log.error({ err }, 'guild membership follow-up failed');
      }
    }
    return out.body;
  }

  async publish(n: GuildNotice, boss?: unknown): Promise<void> {
    if (n.to.length === 0) return;
    try {
      await this.deps.hub.publish(
        { to: 'accounts', ids: n.to },
        {
          type: 'guild.update',
          data: {
            guildId: n.guildId,
            reason: n.reason,
            accountId: n.accountId,
            by: n.by,
            ...(boss === undefined ? {} : { boss }),
          },
        },
      );
    } catch (err) {
      this.deps.log.error({ err }, 'guild.update publish failed');
    }
  }

  private static async membership(tx: TxClient, accountId: string) {
    return tx.guildMember.findUnique({ where: { accountId } });
  }

  /** The actor's member row in `guildId` with at least `min` rank, else 403. */
  private static async actor(tx: TxClient, accountId: string, guildId: string, min: GuildRole) {
    const m = await GuildService.membership(tx, accountId);
    if (m === null || m.guildId !== guildId) {
      throw new AppError(403, 'GUILD_NOT_MEMBER', 'not a member of this guild');
    }
    if (RANK[m.role] < RANK[min]) {
      throw new AppError(403, 'GUILD_PERMISSION_DENIED', `needs the ${min} role`);
    }
    return m;
  }

  private static async target(tx: TxClient, accountId: string, guildId: string) {
    const m = await GuildService.membership(tx, accountId);
    if (m === null || m.guildId !== guildId) {
      throw new AppError(404, 'GUILD_MEMBER_NOT_FOUND', 'not a member of this guild');
    }
    return m;
  }

  /** Settles `accountId` (players row locked by write()) before its guild bonus changes. */
  private async settleFirst(
    tx: LockedTx,
    players: ReadonlyMap<string, PlayerRow>,
    accountId: string,
  ): Promise<[string, SettleOutcome | null]> {
    const p = players.get(accountId);
    if (p === undefined) throw new AppError(404, 'PLAYER_NOT_FOUND', 'player not found');
    return [accountId, await settleIfDue(this.deps.idle, tx, accountId, p, this.deps.now())];
  }

  private static notSelf(a: string, b: string): void {
    if (a === b) throw new AppError(400, 'GUILD_INVALID_TARGET', 'cannot target yourself');
  }

  // ------------------------------------------------------------------ writes

  /** GDD 15.3: party level >= createMinLevel, createCostGold gold; the founder leads. */
  async create(
    accountId: string,
    rawName: string,
    idem: IdempotencyHandle | undefined,
  ): Promise<GuildActionResponse> {
    const { db, data } = this.deps;
    const cfg = data.online.guild;
    const name = this.validName(rawName);
    const guildId = randomUUID();
    const out = await withPlayersLocked(db, [accountId], async (tx, players) => {
      const p = players.get(accountId);
      if (p === undefined) throw new AppError(404, 'PLAYER_NOT_FOUND', 'player not found');
      if ((await GuildService.membership(tx, accountId)) !== null) {
        throw new AppError(409, 'GUILD_ALREADY_MEMBER', 'already in a guild');
      }
      if (p.level < cfg.createMinLevel) {
        throw new AppError(
          403,
          'GUILD_LEVEL_TOO_LOW',
          `founding a guild needs party level ${cfg.createMinLevel}`,
        );
      }
      const gold = spendGold(p.gold, cfg.createCostGold);
      const nameKey = guildNameKey(name);
      // same-name creates queue on one advisory lock, so the check below sees the winner
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`guild-name:${nameKey}`}))`;
      const taken = await tx.$queryRaw<{ id: string }[]>`
        SELECT id::text FROM guilds WHERE name_key = ${nameKey} AND disbanded_at IS NULL`;
      if (taken.length > 0) throw new AppError(409, 'GUILD_NAME_TAKEN', 'guild name is taken');
      const now = new Date(this.deps.now());
      await tx.guild.create({ data: { id: guildId, name, nameKey, createdAt: now } });
      await tx.guildMember.create({
        data: { accountId, guildId, role: 'leader', joinedAt: now },
      });
      await tx.guildApplication.deleteMany({ where: { accountId } });
      const stateVersion = p.stateVersion + 1;
      await tx.player.update({ where: { accountId }, data: { gold, stateVersion } });
      await recordGold(tx, now.getTime(), accountId, 'guild_create', gold - p.gold);
      const body: GuildActionResponse = {
        guild: await this.detail(tx, guildId, accountId),
        state: { stateVersion, gold: Number(gold), materials: jsonCounts(p.materials) },
      };
      await idem?.storeInTx(tx, 200, body);
      return body;
    });
    return out;
  }

  async apply(
    accountId: string,
    guildId: string,
    idem: IdempotencyHandle | undefined,
  ): Promise<GuildActionResponse> {
    const cfg = this.deps.data.online.guild;
    return this.write([accountId], guildId, idem, accountId, async (tx) => {
      if ((await GuildService.membership(tx, accountId)) !== null) {
        throw new AppError(409, 'GUILD_ALREADY_MEMBER', 'already in a guild');
      }
      const exists = await tx.guildApplication.findUnique({
        where: { guildId_accountId: { guildId, accountId } },
      });
      if (exists !== null) {
        throw new AppError(409, 'GUILD_APPLICATION_EXISTS', 'already applied to this guild');
      }
      const open = await tx.guildApplication.count({ where: { accountId } });
      if (open >= cfg.maxPendingApplications) {
        throw new AppError(
          409,
          'GUILD_APPLICATIONS_LIMIT',
          `at most ${cfg.maxPendingApplications} open applications`,
        );
      }
      await tx.guildApplication.create({
        data: { guildId, accountId, at: new Date(this.deps.now()) },
      });
      return {
        notice: {
          guildId,
          reason: 'application',
          accountId,
          by: accountId,
          extra: [accountId],
          officersOnly: true,
        },
      };
    });
  }

  /** Withdraws the caller's own application. */
  async withdraw(
    accountId: string,
    guildId: string,
    idem: IdempotencyHandle | undefined,
  ): Promise<GuildActionResponse> {
    return this.write([accountId], guildId, idem, accountId, async (tx) => {
      const { count } = await tx.guildApplication.deleteMany({ where: { guildId, accountId } });
      if (count === 0) {
        throw new AppError(404, 'GUILD_APPLICATION_NOT_FOUND', 'no such application');
      }
      return {
        notice: {
          guildId,
          reason: 'application_withdrawn',
          accountId,
          by: accountId,
          extra: [accountId],
          officersOnly: true,
        },
      };
    });
  }

  /** Officer+: the applicant joins (cap checked under the guild lock). */
  async approve(
    actorId: string,
    guildId: string,
    applicantId: string,
    idem: IdempotencyHandle | undefined,
  ): Promise<GuildActionResponse> {
    const { data } = this.deps;
    return this.write([actorId, applicantId], guildId, idem, actorId, async (tx, ps, guild) => {
      await GuildService.actor(tx, actorId, guildId, 'officer');
      const app = await tx.guildApplication.findUnique({
        where: { guildId_accountId: { guildId, accountId: applicantId } },
      });
      if (app === null) {
        throw new AppError(404, 'GUILD_APPLICATION_NOT_FOUND', 'no such application');
      }
      if ((await GuildService.membership(tx, applicantId)) !== null) {
        // joined another guild meanwhile (its applications were cleared when it joined)
        throw new AppError(409, 'GUILD_ALREADY_MEMBER', 'the applicant is already in a guild');
      }
      const count = await tx.guildMember.count({ where: { guildId } });
      if (count >= guildMemberCap(data, guild.level)) {
        throw new AppError(409, 'GUILD_FULL', 'the guild is full');
      }
      const settled = await this.settleFirst(tx, ps, applicantId);
      await tx.guildMember.create({
        data: {
          accountId: applicantId,
          guildId,
          role: 'member',
          joinedAt: new Date(this.deps.now()),
        },
      });
      await tx.guildApplication.deleteMany({ where: { accountId: applicantId } });
      return {
        notice: { guildId, reason: 'joined', accountId: applicantId, by: actorId },
        membership: [settled],
      };
    });
  }

  async reject(
    actorId: string,
    guildId: string,
    applicantId: string,
    idem: IdempotencyHandle | undefined,
  ): Promise<GuildActionResponse> {
    return this.write([actorId, applicantId], guildId, idem, actorId, async (tx) => {
      await GuildService.actor(tx, actorId, guildId, 'officer');
      const { count } = await tx.guildApplication.deleteMany({
        where: { guildId, accountId: applicantId },
      });
      if (count === 0) {
        throw new AppError(404, 'GUILD_APPLICATION_NOT_FOUND', 'no such application');
      }
      return {
        notice: {
          guildId,
          reason: 'rejected',
          accountId: applicantId,
          by: actorId,
          extra: [applicantId],
          officersOnly: true,
        },
      };
    });
  }

  /** Members leave; the leader only when alone (the guild is disbanded). */
  async leave(
    accountId: string,
    guildId: string,
    idem: IdempotencyHandle | undefined,
  ): Promise<GuildActionResponse> {
    return this.write([accountId], guildId, idem, accountId, async (tx, ps) => {
      const me = await GuildService.actor(tx, accountId, guildId, 'member');
      const count = await tx.guildMember.count({ where: { guildId } });
      if (me.role === 'leader' && count > 1) {
        throw new AppError(
          409,
          'GUILD_LEADER_MUST_TRANSFER',
          'transfer the leadership before leaving',
        );
      }
      const settled = await this.settleFirst(tx, ps, accountId);
      await tx.guildMember.delete({ where: { accountId } });
      if (count === 1) {
        // last member: the guild is kept (weekly settlement) but frees its name
        await tx.guild.update({
          where: { id: guildId },
          data: { disbandedAt: new Date(this.deps.now()) },
        });
        await tx.guildApplication.deleteMany({ where: { guildId } });
        return {
          notice: { guildId, reason: 'disbanded', accountId, by: accountId, extra: [accountId] },
          membership: [settled],
        };
      }
      return {
        notice: { guildId, reason: 'left', accountId, by: accountId, extra: [accountId] },
        membership: [settled],
      };
    });
  }

  /** Leader only (GDD 15.3). */
  async kick(
    actorId: string,
    guildId: string,
    targetId: string,
    idem: IdempotencyHandle | undefined,
  ): Promise<GuildActionResponse> {
    GuildService.notSelf(actorId, targetId);
    return this.write([actorId, targetId], guildId, idem, actorId, async (tx, ps) => {
      await GuildService.actor(tx, actorId, guildId, 'leader');
      await GuildService.target(tx, targetId, guildId);
      const settled = await this.settleFirst(tx, ps, targetId);
      await tx.guildMember.delete({ where: { accountId: targetId } });
      const g = await tx.guild.findUnique({ where: { id: guildId }, select: { name: true } });
      await addNotice(
        tx,
        targetId,
        'guild_kicked',
        { guildId, guildName: g?.name ?? '' },
        this.deps.now(),
      );
      return {
        notice: { guildId, reason: 'kicked', accountId: targetId, by: actorId, extra: [targetId] },
        membership: [settled],
      };
    });
  }

  /** Leader only: member <-> officer (at most maxOfficers). Same role: no change. */
  async setRole(
    actorId: string,
    guildId: string,
    targetId: string,
    role: 'officer' | 'member',
    idem: IdempotencyHandle | undefined,
  ): Promise<GuildActionResponse> {
    GuildService.notSelf(actorId, targetId);
    const cfg = this.deps.data.online.guild;
    return this.write([actorId, targetId], guildId, idem, actorId, async (tx) => {
      await GuildService.actor(tx, actorId, guildId, 'leader');
      const t = await GuildService.target(tx, targetId, guildId);
      if (t.role !== role) {
        if (role === 'officer') {
          const officers = await tx.guildMember.count({ where: { guildId, role: 'officer' } });
          if (officers >= cfg.maxOfficers) {
            throw new AppError(409, 'GUILD_OFFICERS_FULL', `at most ${cfg.maxOfficers} officers`);
          }
        }
        await tx.guildMember.update({ where: { accountId: targetId }, data: { role } });
      }
      return { notice: { guildId, reason: 'role', accountId: targetId, by: actorId } };
    });
  }

  /** Leader only: the target leads, the old leader becomes a member. */
  async transfer(
    actorId: string,
    guildId: string,
    targetId: string,
    idem: IdempotencyHandle | undefined,
  ): Promise<GuildActionResponse> {
    GuildService.notSelf(actorId, targetId);
    return this.write([actorId, targetId], guildId, idem, actorId, async (tx) => {
      await GuildService.actor(tx, actorId, guildId, 'leader');
      await GuildService.target(tx, targetId, guildId);
      // one-leader partial unique index: step down first
      await tx.guildMember.update({ where: { accountId: actorId }, data: { role: 'member' } });
      await tx.guildMember.update({ where: { accountId: targetId }, data: { role: 'leader' } });
      return { notice: { guildId, reason: 'leader', accountId: targetId, by: actorId } };
    });
  }

  /**
   * Any member: gold or guild coins -> funds (online.guild.donation: units per fund point,
   * the amount must be a multiple). Funds also count as the member's contribution.
   */
  async donate(
    accountId: string,
    guildId: string,
    currency: 'guildCoin' | 'gold',
    amount: number,
    idem: IdempotencyHandle | undefined,
  ): Promise<GuildActionResponse> {
    const cfg = this.deps.data.online.guild;
    const per = cfg.donation[currency];
    if (amount % per !== 0) {
      throw new AppError(
        400,
        'DONATION_AMOUNT_INVALID',
        `${currency} donations must be a multiple of ${per}`,
      );
    }
    const funds = amount / per;
    return this.write([accountId], guildId, idem, accountId, async (tx, players, guild) => {
      const p = players.get(accountId);
      if (p === undefined) throw new AppError(404, 'PLAYER_NOT_FOUND', 'player not found');
      await GuildService.actor(tx, accountId, guildId, 'member');
      let gold = p.gold;
      let materials = jsonCounts(p.materials);
      if (currency === 'gold') gold = spendGold(p.gold, amount);
      else materials = spendMaterials(materials, { [cfg.coinMaterialId]: amount });
      const stateVersion = p.stateVersion + 1;
      await tx.player.update({ where: { accountId }, data: { gold, materials, stateVersion } });
      await recordGold(tx, this.deps.now(), accountId, 'guild_donate', gold - p.gold);
      await tx.guild.update({
        where: { id: guildId },
        data: { funds: guild.funds + BigInt(funds) },
      });
      await tx.guildMember.update({
        where: { accountId },
        data: { contribution: { increment: BigInt(funds) } },
      });
      await tx.guildDonation.create({
        data: { guildId, accountId, currency, amount, funds, at: new Date(this.deps.now()) },
      });
      return {
        notice: { guildId, reason: 'donation', accountId, by: accountId },
        state: { stateVersion, gold: Number(gold), materials },
      };
    });
  }

  /** Officer+: spends levelUpCost funds (max level = levelUpCost.length + 1). */
  async levelUp(
    actorId: string,
    guildId: string,
    idem: IdempotencyHandle | undefined,
  ): Promise<GuildActionResponse> {
    const { data } = this.deps;
    return this.write([actorId], guildId, idem, actorId, async (tx, _p, guild) => {
      await GuildService.actor(tx, actorId, guildId, 'officer');
      const cost = guildLevelUpCost(data, guild.level);
      if (cost === null) throw new AppError(409, 'GUILD_MAX_LEVEL', 'the guild is at max level');
      if (guild.funds < BigInt(cost)) {
        throw new AppError(409, 'GUILD_NOT_ENOUGH_FUNDS', `needs ${cost} funds`);
      }
      // the level changes the member cap and tech unlocks only, not the bonus
      await tx.guild.update({
        where: { id: guildId },
        data: { level: guild.level + 1, funds: guild.funds - BigInt(cost) },
      });
      return { notice: { guildId, reason: 'level', accountId: null, by: actorId } };
    });
  }

  /** Officer+: raises a tech one level (unlock level, max level, funds from data). */
  async upgradeTech(
    actorId: string,
    guildId: string,
    techId: string,
    idem: IdempotencyHandle | undefined,
  ): Promise<GuildActionResponse> {
    const { data } = this.deps;
    return this.write([actorId], guildId, idem, actorId, async (tx, _p, guild) => {
      await GuildService.actor(tx, actorId, guildId, 'officer');
      const levels = await guildTechLevels(tx, guildId);
      const current = levels[techId] ?? 0;
      const r = guildTechCost(data, techId, current, guild.level);
      if ('error' in r) {
        // literal codes: the client error-message coverage test scans for them
        if (r.error === 'unknown_tech') {
          throw new AppError(400, 'GUILD_TECH_UNKNOWN', 'unknown tech');
        }
        if (r.error === 'tech_locked') {
          throw new AppError(409, 'GUILD_TECH_LOCKED', 'the guild level is too low');
        }
        throw new AppError(409, 'GUILD_TECH_MAX_LEVEL', 'the tech is at max level');
      }
      if (guild.funds < BigInt(r.cost)) {
        throw new AppError(409, 'GUILD_NOT_ENOUGH_FUNDS', `needs ${r.cost} funds`);
      }
      await tx.guild.update({
        where: { id: guildId },
        data: { funds: guild.funds - BigInt(r.cost) },
      });
      await tx.guildTech.upsert({
        where: { guildId_techId: { guildId, techId } },
        create: { guildId, techId, level: 1 },
        update: { level: current + 1 },
      });
      // members' settlements use the new level only for periods starting after now
      await tx.guildTechUpgrade.create({
        data: { guildId, techId, level: current + 1, at: new Date(this.deps.now()) },
      });
      return { notice: { guildId, reason: 'tech', accountId: null, by: actorId } };
    });
  }
}

/**
 * Tech effects of `accountId`'s guild ([] when not in one): joins the party bonus. With
 * `asOf` (a settlement's period start): [] when the account joined after it, else the tech
 * levels reached at or before it, so later joins and upgrades never apply retroactively.
 */
export async function guildEffectsOf(
  tx: TxClient | Db,
  data: GameData,
  accountId: string,
  asOf?: number,
): Promise<ReturnType<typeof guildTechEffects>> {
  const m = await tx.guildMember.findUnique({
    where: { accountId },
    select: { guildId: true, joinedAt: true, guild: { select: { techs: true } } },
  });
  if (m === null) return [];
  if (asOf === undefined) {
    return guildTechEffects(
      data,
      Object.fromEntries(m.guild.techs.map((t) => [t.techId, t.level])),
    );
  }
  if (m.joinedAt.getTime() > asOf) return [];
  const rows = await tx.guildTechUpgrade.groupBy({
    by: ['techId'],
    where: { guildId: m.guildId, at: { lte: new Date(asOf) } },
    _max: { level: true },
  });
  return guildTechEffects(data, Object.fromEntries(rows.map((r) => [r.techId, r._max.level ?? 0])));
}
