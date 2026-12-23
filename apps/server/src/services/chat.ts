// Chat (GDD 15.5, ARCHITECTURE 4-6). Channels: world (Lv gate), guild (members only: stored
// with guild_id, history per guild, delivered to the guild's members only), system (server
// announcements only). Every message is stored in chat_messages (moderation log, retainDays)
// and the last historySize per channel (per guild for the guild channel) in a Redis list;
// delivery goes through the WS hub (Redis pub/sub across instances).
import { randomUUID } from 'node:crypto';
import { filterChatText, sanitizeChatText, type GameData } from '@rune/core';
import type { Redis } from 'ioredis';
import type { Db } from '../db/client.js';
import type { TxClient } from '../db/tx.js';
import { AppError } from '../errors.js';
import type { RateLimiter } from '../middleware/rateLimit.js';
import type { WsHub } from '../ws/hub.js';

export const CHANNELS = ['world', 'guild', 'system'] as const;
export type Channel = (typeof CHANNELS)[number];

/** Far-future mute end used for "permanent". */
export const PERMANENT_UNTIL = Date.UTC(9999, 11, 31);

/** Who muted: report threshold ('auto') or a moderator ('admin'). */
export type MuteReason = 'auto' | 'admin';

/** Current chat mute: end (ms; PERMANENT_UNTIL = permanent) and who set it. */
export interface MuteState {
  until: number;
  reason: MuteReason;
}

/**
 * The mute in force at `t`, or null. The reason is the source of the latest mute action
 * (an account muted without a logged action counts as 'admin').
 */
export async function muteState(
  db: Db | TxClient,
  accountId: string,
  mutedUntil: Date | null,
  t: number,
): Promise<MuteState | null> {
  if (mutedUntil === null || mutedUntil.getTime() <= t) return null;
  const last = await db.moderationAction.findFirst({
    where: { accountId, action: 'mute' },
    orderBy: { at: 'desc' },
    select: { source: true },
  });
  return { until: mutedUntil.getTime(), reason: last?.source === 'auto' ? 'auto' : 'admin' };
}

export interface ChatMessageDto {
  id: string;
  channel: Channel;
  /** null for system messages. */
  senderId: string | null;
  senderName: string | null;
  text: string;
  /** Server time (ms). */
  at: number;
  /** System messages: what it announces (e.g. "mvp.spawn"). */
  kind?: string;
}

export class ChatService {
  constructor(
    private readonly db: Db,
    private readonly redis: Redis,
    private readonly data: GameData,
    private readonly now: () => number,
    private readonly prefix: string,
    private readonly hub: WsHub,
    private readonly rateLimiter: RateLimiter,
  ) {}

  private recentKey(channel: Channel, guildId?: string): string {
    return guildId === undefined
      ? `${this.prefix}chat:recent:${channel}`
      : `${this.prefix}chat:recent:${channel}:${guildId}`;
  }

  /** Stores and broadcasts (guild channel: to `guild.members` only). */
  private async store(
    msg: ChatMessageDto,
    guild?: { id: string; members: string[] },
  ): Promise<void> {
    await this.db.chatMessage.create({
      data: {
        id: msg.id,
        channel: msg.channel,
        guildId: guild?.id ?? null,
        senderId: msg.senderId,
        text: msg.text,
        at: new Date(msg.at),
      },
    });
    const key = this.recentKey(msg.channel, guild?.id);
    const size = this.data.online.chat.historySize;
    await this.redis
      .multi()
      .lpush(key, JSON.stringify(msg))
      .ltrim(key, 0, size - 1)
      .exec();
    await this.hub.publish(
      guild === undefined ? { to: 'all' } : { to: 'accounts', ids: guild.members },
      { type: 'chat.message', data: msg },
    );
  }

  private async guildOf(accountId: string): Promise<string | null> {
    const m = await this.db.guildMember.findUnique({
      where: { accountId },
      select: { guildId: true },
    });
    return m?.guildId ?? null;
  }

  /** Player message (WS chat.send). Throws AppError with the reason it is refused. */
  async send(accountId: string, channel: string, rawText: string): Promise<ChatMessageDto> {
    const cfg = this.data.online.chat;
    if (channel === 'system') {
      throw new AppError(403, 'CHAT_CHANNEL_READ_ONLY', 'the system channel is read-only');
    }
    let guildId: string | null = null;
    if (channel === 'guild') {
      guildId = await this.guildOf(accountId);
      if (guildId === null) {
        throw new AppError(403, 'GUILD_REQUIRED', 'join a guild to use the guild channel');
      }
    } else if (channel !== 'world')
      throw new AppError(400, 'CHAT_CHANNEL_INVALID', 'unknown channel');
    // control / format characters removed (NUL would also make Postgres reject the row)
    // the length limit applies to the text that is stored and broadcast (the filter never
    // makes it longer, but checking the final text keeps that true by construction)
    const text = filterChatText(cfg.blocklist, sanitizeChatText(rawText)).text;
    const len = [...text].length;
    if (len === 0 || len > cfg.maxLength) {
      throw new AppError(400, 'CHAT_TEXT_INVALID', `message must be 1-${cfg.maxLength} characters`);
    }
    const account = await this.db.account.findUnique({
      where: { id: accountId },
      select: { displayName: true, chatMutedUntil: true, player: { select: { level: true } } },
    });
    if (account === null) throw new AppError(401, 'UNAUTHORIZED', 'unknown account');
    const t = this.now();
    const mute = await muteState(this.db, accountId, account.chatMutedUntil, t);
    if (mute !== null) {
      throw new AppError(
        403,
        'CHAT_MUTED',
        `muted until ${new Date(mute.until).toISOString()}`,
        {},
        { ...mute },
      );
    }
    if (channel === 'world' && (account.player?.level ?? 1) < cfg.worldMinLevel) {
      throw new AppError(
        403,
        'CHAT_LEVEL_TOO_LOW',
        `the world channel needs party level ${cfg.worldMinLevel}`,
      );
    }
    await this.rateLimiter.hit(
      { name: 'chat.send', max: 1, windowSec: cfg.minIntervalSec },
      accountId,
    );
    const msg: ChatMessageDto = {
      id: randomUUID(),
      channel: guildId === null ? 'world' : 'guild',
      senderId: accountId,
      senderName: account.displayName,
      text,
      at: t,
    };
    if (guildId === null) await this.store(msg);
    else {
      const members = await this.db.guildMember.findMany({
        where: { guildId },
        select: { accountId: true },
      });
      await this.store(msg, { id: guildId, members: members.map((m) => m.accountId) });
    }
    return msg;
  }

  /** Server announcement on the system channel (MVP events, later mythic drops, +10). */
  async postSystem(text: string, kind: string): Promise<ChatMessageDto> {
    const msg: ChatMessageDto = {
      id: randomUUID(),
      channel: 'system',
      senderId: null,
      senderName: null,
      text,
      at: this.now(),
      kind,
    };
    await this.store(msg);
    return msg;
  }

  /** Recent messages of a channel, oldest first (guild: the caller's guild, [] if none). */
  async history(channel: Channel, accountId: string): Promise<ChatMessageDto[]> {
    let guildId: string | undefined;
    if (channel === 'guild') {
      guildId = (await this.guildOf(accountId)) ?? undefined;
      if (guildId === undefined) return [];
    }
    const raw = await this.redis.lrange(this.recentKey(channel, guildId), 0, -1);
    const msgs = raw.map((r) => JSON.parse(r) as ChatMessageDto).reverse();
    // senders are shown by their current name (renames, GDD 15.1); a deleted account keeps
    // the name stored with the message
    const ids = [...new Set(msgs.flatMap((m) => (m.senderId === null ? [] : [m.senderId])))];
    if (ids.length === 0) return msgs;
    const names = new Map(
      (
        await this.db.account.findMany({
          where: { id: { in: ids } },
          select: { id: true, displayName: true },
        })
      ).map((a) => [a.id, a.displayName]),
    );
    return msgs.map((m) =>
      m.senderId === null ? m : { ...m, senderName: names.get(m.senderId) ?? m.senderName },
    );
  }

  /**
   * Report a message (reporter needs party level reportMinLevel, default worldMinLevel).
   * A sender reported by autoMute.distinctReporters different players
   * within autoMute.windowHours (counting only reports after their last auto-mute) is muted
   * for autoMute.minutes and lands on the admin review list.
   */
  async report(
    reporterId: string,
    messageId: string,
    reason: string | undefined,
  ): Promise<{ reported: boolean; alreadyReported: boolean }> {
    const msg = await this.db.chatMessage.findUnique({ where: { id: messageId } });
    if (msg === null) throw new AppError(404, 'CHAT_MESSAGE_NOT_FOUND', 'message not found');
    if (msg.senderId === null || msg.senderId === reporterId) {
      throw new AppError(400, 'CHAT_REPORT_INVALID', 'this message cannot be reported');
    }
    // only players past the level gate may report, so fresh alt accounts cannot mute anyone
    const cfg = this.data.online.chat;
    const minLevel = cfg.reportMinLevel ?? cfg.worldMinLevel;
    const reporter = await this.db.player.findUnique({
      where: { accountId: reporterId },
      select: { level: true },
    });
    if ((reporter?.level ?? 1) < minLevel) {
      throw new AppError(
        403,
        'CHAT_REPORT_LEVEL_TOO_LOW',
        `reporting needs party level ${minLevel}`,
      );
    }
    const t = this.now();
    const { count } = await this.db.chatReport.createMany({
      data: [
        {
          messageId,
          reporterId,
          targetId: msg.senderId,
          reason: reason ?? null,
          at: new Date(t),
        },
      ],
      skipDuplicates: true,
    });
    if (count === 0) return { reported: true, alreadyReported: true };
    await this.maybeAutoMute(msg.senderId, t);
    return { reported: true, alreadyReported: false };
  }

  private async maybeAutoMute(targetId: string, t: number): Promise<void> {
    const cfg = this.data.online.chat.autoMute;
    const lastAuto = await this.db.moderationAction.findFirst({
      where: { accountId: targetId, source: 'auto', action: 'mute' },
      orderBy: { at: 'desc' },
      select: { at: true },
    });
    const since = Math.max(t - cfg.windowHours * 3600_000, lastAuto?.at.getTime() ?? 0);
    const reporters = await this.db.chatReport.findMany({
      where: { targetId, at: { gt: new Date(since) } },
      distinct: ['reporterId'],
      select: { reporterId: true },
    });
    if (reporters.length < cfg.distinctReporters) return;
    const until = t + cfg.minutes * 60_000;
    // only extends a mute; concurrent reports may both get here: the mute is the same
    const { count } = await this.db.account.updateMany({
      where: {
        id: targetId,
        OR: [{ chatMutedUntil: null }, { chatMutedUntil: { lt: new Date(t) } }],
      },
      data: { chatMutedUntil: new Date(until) },
    });
    if (count === 0) return;
    await this.db.moderationAction.create({
      data: {
        accountId: targetId,
        action: 'mute',
        source: 'auto',
        until: new Date(until),
        note: `${reporters.length} distinct reporters`,
        at: new Date(t),
      },
    });
    await this.hub.publish(
      { to: 'accounts', ids: [targetId] },
      { type: 'chat.muted', data: { until, reason: 'auto' } },
    );
  }

  /** Admin mute (minutes, or null = permanent). Returns the end time (ms). */
  async mute(accountId: string, minutes: number | null, note: string | undefined): Promise<number> {
    const t = this.now();
    const until = minutes === null ? PERMANENT_UNTIL : t + minutes * 60_000;
    await this.setMute(accountId, new Date(until));
    await this.db.moderationAction.create({
      data: {
        accountId,
        action: 'mute',
        source: 'admin',
        until: new Date(until),
        note: note ?? null,
        at: new Date(t),
      },
    });
    await this.hub.publish(
      { to: 'accounts', ids: [accountId] },
      { type: 'chat.muted', data: { until, reason: 'admin' } },
    );
    return until;
  }

  async unmute(accountId: string, note: string | undefined): Promise<void> {
    const t = this.now();
    await this.setMute(accountId, null);
    await this.db.moderationAction.create({
      data: { accountId, action: 'unmute', source: 'admin', note: note ?? null, at: new Date(t) },
    });
    // auto actions of this account count as reviewed
    await this.db.moderationAction.updateMany({
      where: { accountId, source: 'auto', reviewedAt: null },
      data: { reviewedAt: new Date(t) },
    });
    // the client blocks sending while it believes it is muted: tell it the mute is over
    await this.hub.publish(
      { to: 'accounts', ids: [accountId] },
      { type: 'chat.muted', data: { until: null, reason: null } },
    );
  }

  private async setMute(accountId: string, until: Date | null): Promise<void> {
    const { count } = await this.db.account.updateMany({
      where: { id: accountId },
      data: { chatMutedUntil: until },
    });
    if (count === 0) throw new AppError(404, 'ACCOUNT_NOT_FOUND', 'account not found');
  }

  /** Deletes the moderation log older than chat.retainDays. */
  async cleanup(): Promise<number> {
    const before = new Date(this.now() - this.data.online.chat.retainDays * 86400_000);
    const { count } = await this.db.chatMessage.deleteMany({ where: { at: { lt: before } } });
    return count;
  }
}
