// Guild and guild boss shapes (GDD 15.3): /v1/guilds/*, /v1/leaderboards/guildboss and the
// WS `guild.update` message.
import { z } from 'zod';
import { EmptyBody, Uuid } from './common.schema.js';
import { ScriptEventDto } from './idle.schema.js';

export const GuildRoleDto = z.enum(['leader', 'officer', 'member']);

export const GuildIdParams = z.strictObject({ id: Uuid });

export const CreateGuildBody = z.strictObject({ name: z.string().max(64) });
export const TargetBody = z.strictObject({ accountId: Uuid });
export const DonateBody = z.strictObject({
  currency: z.enum(['guildCoin', 'gold']),
  amount: z.number().int().min(1).max(1_000_000_000),
});
export const TechBody = z.strictObject({ techId: z.string().min(1).max(64) });
export { EmptyBody };

export const GuildListQuery = z.strictObject({
  /** Case-insensitive name substring. */
  q: z.string().max(32).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});

export const GuildSummaryDto = z.strictObject({
  id: Uuid,
  name: z.string(),
  level: z.number().int(),
  memberCount: z.number().int(),
  memberCap: z.number().int(),
  leaderName: z.string(),
});
export type GuildSummaryDto = z.infer<typeof GuildSummaryDto>;

export const GuildListResponse = z.strictObject({
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
  guilds: z.array(GuildSummaryDto),
});

export const GuildMemberDto = z.strictObject({
  accountId: Uuid,
  displayName: z.string(),
  role: GuildRoleDto,
  /** Party max level. */
  level: z.number().int(),
  /** Funds donated in total. */
  contribution: z.number().int(),
  joinedAt: z.number().int(),
});

export const GuildDetailDto = GuildSummaryDto.extend({
  createdAt: z.number().int(),
  /** Unspent funds (level-ups, techs). */
  funds: z.number().int(),
  maxLevel: z.number().int(),
  /** Funds for the next level, null at the max level. */
  nextLevelCost: z.number().int().nullable(),
  /** Tech id -> level (techs at 0 omitted). Definitions: online.json guild.techs. */
  techs: z.record(z.string(), z.number().int()),
  members: z.array(GuildMemberDto),
  /** The caller's role, null when not a member. */
  myRole: GuildRoleDto.nullable(),
  /** Open applications (only shown to officers and the leader; [] otherwise). */
  applications: z.array(
    z.strictObject({
      accountId: Uuid,
      displayName: z.string(),
      level: z.number().int(),
      at: z.number().int(),
    }),
  ),
});
export type GuildDetailDto = z.infer<typeof GuildDetailDto>;

/** Player resources after a guild write that changed them (create, donate). */
export const GuildStateDto = z.strictObject({
  stateVersion: z.number().int(),
  gold: z.number().int().min(0),
  materials: z.record(z.string(), z.number().int()),
});

/** Every guild write: the guild as the caller now sees it (null once not a member). */
export const GuildActionResponse = z.strictObject({
  guild: GuildDetailDto.nullable(),
  state: GuildStateDto.nullable(),
});
export type GuildActionResponse = z.infer<typeof GuildActionResponse>;

export const MyGuildResponse = z.strictObject({
  guild: GuildDetailDto.nullable(),
  /** The caller's open applications. */
  applications: z.array(z.strictObject({ guildId: Uuid, name: z.string(), at: z.number().int() })),
});

export const GuildBossPoolDto = z.strictObject({
  week: z.string(),
  /** Defeats this week; stage > 0 is the enhanced boss. */
  stage: z.number().int(),
  enhanced: z.boolean(),
  poolMax: z.number().int(),
  poolRemaining: z.number().int(),
  /** All damage this week (every stage). */
  totalDamage: z.number().int(),
});

export const GuildBossAttackResponse = z.strictObject({
  attemptId: Uuid,
  guildId: Uuid,
  /** Asia/Taipei day the attempt counts on. */
  day: z.string(),
  attemptsLeft: z.number().int(),
  /** Stage fought (enhanced when > 0). */
  stage: z.number().int(),
  enhanced: z.boolean(),
  damage: z.number().int(),
  seconds: z.number(),
  /** This attempt emptied the pool (the next stage is the enhanced boss). */
  defeated: z.boolean(),
  deaths: z.number().int(),
  wiped: z.boolean(),
  /** Pool after this attempt. */
  pool: GuildBossPoolDto,
  script: z.array(ScriptEventDto),
  state: z.strictObject({ stateVersion: z.number().int() }),
});
export type GuildBossAttackResponse = z.infer<typeof GuildBossAttackResponse>;

export const GuildBossStatusResponse = z.strictObject({
  guildId: Uuid,
  serverTime: z.number().int(),
  /** Next Monday 00:00 Asia/Taipei (weekly reset and settlement). */
  weekResetsAt: z.number().int(),
  /** Next 00:00 Asia/Taipei (attempts reset). */
  dayResetsAt: z.number().int(),
  attemptsPerDay: z.number().int(),
  attemptsLeft: z.number().int(),
  pool: GuildBossPoolDto,
  /** Members' damage this week, highest first. */
  ranking: z.array(
    z.strictObject({
      rank: z.number().int(),
      accountId: Uuid,
      displayName: z.string(),
      damage: z.number().int(),
      attempts: z.number().int(),
    }),
  ),
  /** The caller's attempts today. */
  myAttempts: z.array(
    z.strictObject({
      attemptId: Uuid,
      at: z.number().int(),
      stage: z.number().int(),
      damage: z.number().int(),
      seconds: z.number(),
      defeated: z.boolean(),
    }),
  ),
  /** The caller's latest weekly reward (any guild), null when none. */
  lastReward: z
    .strictObject({
      guildId: Uuid,
      week: z.string(),
      defeats: z.number().int(),
      damage: z.number().int(),
      materials: z.record(z.string(), z.number().int()),
      runes: z.array(z.string()),
      at: z.number().int(),
    })
    .nullable(),
});
export type GuildBossStatusResponse = z.infer<typeof GuildBossStatusResponse>;

export const GuildBossLeaderboardResponse = z.strictObject({
  week: z.string(),
  entries: z.array(
    z.strictObject({
      rank: z.number().int(),
      guildId: Uuid,
      name: z.string(),
      level: z.number().int(),
      damage: z.number().int(),
    }),
  ),
  /** The caller's guild on this board, null when not a member or no damage. */
  mine: z.strictObject({ rank: z.number().int(), damage: z.number().int() }).nullable(),
});
export type GuildBossLeaderboardResponse = z.infer<typeof GuildBossLeaderboardResponse>;

/** WS `guild.update` reasons (data: { guildId, reason, accountId, by, boss? }). */
export const GUILD_UPDATE_REASONS = [
  'application',
  'application_withdrawn',
  'joined',
  'rejected',
  'left',
  'kicked',
  'role',
  'leader',
  'donation',
  'level',
  'tech',
  'disbanded',
  'boss',
  'boss_settled',
] as const;
export type GuildUpdateReason = (typeof GUILD_UPDATE_REASONS)[number];
