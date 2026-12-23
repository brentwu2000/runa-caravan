// Player notices (ARCHITECTURE 3): things that happened while the player may have been
// offline (a listing sold or expired, kicked from the guild, an MVP bonus decided at window
// close). Written in the same transaction as the event, listed unacknowledged in GET /v1/me
// (oldest first, at most NOTICE_LIST_MAX) and acknowledged by id (POST /v1/notices/ack;
// acknowledging twice or someone else's id changes nothing). Live WS events still fire as
// before; the client acknowledges a notice once it has shown it, whichever way it learned.
import { randomUUID } from 'node:crypto';
import type { Prisma } from '../db/client.js';
import type { TxClient } from '../db/tx.js';

export const NOTICE_LIST_MAX = 20;
/** Retention (jobs/idempotencyCleanup.ts daily pass): acknowledged 30 days, unread 90 days. */
export const NOTICE_ACKED_RETAIN_MS = 30 * 24 * 3600 * 1000;
export const NOTICE_UNREAD_RETAIN_MS = 90 * 24 * 3600 * 1000;

export const NOTICE_KINDS = [
  'market_sold',
  'market_expired',
  'guild_kicked',
  'mvp_first_kill',
  'mvp_top_damage',
  'guild_boss_weekly',
] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];

export interface NoticeDto {
  id: string;
  kind: NoticeKind;
  at: number;
  data: Record<string, unknown>;
}

export async function addNotice(
  tx: TxClient,
  playerId: string,
  kind: NoticeKind,
  data: Record<string, unknown>,
  now: number,
): Promise<void> {
  await tx.notice.create({
    data: {
      id: randomUUID(),
      playerId,
      kind,
      data: data as Prisma.InputJsonValue,
      createdAt: new Date(now),
    },
  });
}

export async function pendingNotices(tx: TxClient, playerId: string): Promise<NoticeDto[]> {
  const rows = await tx.notice.findMany({
    where: { playerId, ackedAt: null },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: NOTICE_LIST_MAX,
  });
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind as NoticeKind,
    at: r.createdAt.getTime(),
    data: (r.data ?? {}) as Record<string, unknown>,
  }));
}

/** Marks the player's own unacknowledged notices among `ids` as seen; returns how many. */
export async function ackNotices(
  tx: TxClient,
  playerId: string,
  ids: readonly string[],
  now: number,
): Promise<number> {
  if (ids.length === 0) return 0;
  const { count } = await tx.notice.updateMany({
    where: { playerId, id: { in: [...ids] }, ackedAt: null },
    data: { ackedAt: new Date(now) },
  });
  return count;
}

/** Deletes acknowledged notices older than 30 days and unread ones older than 90 days. */
export async function cleanupNotices(db: TxClient, now: number): Promise<number> {
  const { count } = await db.notice.deleteMany({
    where: {
      OR: [
        { ackedAt: { not: null }, createdAt: { lt: new Date(now - NOTICE_ACKED_RETAIN_MS) } },
        { ackedAt: null, createdAt: { lt: new Date(now - NOTICE_UNREAD_RETAIN_MS) } },
      ],
    },
  });
  return count;
}
