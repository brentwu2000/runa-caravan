// Demo account purge (POST /v1/admin/demo/purge): deletes demo accounts (is_demo) with no
// activity for `inactiveDays`. Activity = the newest of account creation, last settlement
// and refresh-token issue (every login / token refresh). Accounts that touched shared state
// are kept: guild members (leadership, donations) and anyone with a marketplace listing as
// seller or buyer (escrow, other players' history). Items are destroyed through
// services/inventory.ts (item_audit 'destroy', reason demo_purge) before the account row
// is deleted; the rest of the account's rows go with it (ON DELETE CASCADE / SET NULL).
import type { Db } from '../db/client.js';
import { inTransaction, lockPlayers } from '../db/tx.js';
import { destroyItems } from './inventory.js';
import type { LeaderboardService } from './leaderboard.js';

export interface DemoPurgeOptions {
  inactiveDays: number;
  /** true: report only. */
  dryRun: boolean;
  /** Most accounts handled per call (oldest activity first). */
  limit: number;
}

export interface DemoPurgeResult {
  dryRun: boolean;
  /** Inactive since before this (ms). */
  cutoff: number;
  /** Inactive demo accounts that qualify (up to `limit`). */
  candidates: number;
  /** Accounts deleted (0 on a dry run). */
  purged: number;
  /** Inactive demo accounts kept because they are in a guild or used the marketplace. */
  kept: number;
  /** Up to 100 candidate account ids. */
  accountIds: string[];
}

export const DEMO_PURGE_REASON = 'demo_purge';

/**
 * Inactive demo accounts (oldest activity first) whose "kept" flag (guild member or
 * marketplace user) equals `kept`; `onlyId` restricts the check to one account.
 */
async function inactiveDemoAccounts(
  db: Pick<Db, '$queryRaw'>,
  cutoff: Date,
  kept: boolean,
  limit: number,
  onlyId: string | null = null,
): Promise<string[]> {
  const rows = await db.$queryRaw<{ id: string }[]>`
    WITH demo AS (
      SELECT a.id,
             GREATEST(a.created_at, p.last_settled_at,
                      (SELECT max(r.created_at) FROM refresh_tokens r
                       WHERE r.account_id = a.id)) AS active_at,
             (EXISTS (SELECT 1 FROM guild_members g WHERE g.account_id = a.id)
              OR EXISTS (SELECT 1 FROM market_listings m
                         WHERE m.seller_id = a.id OR m.buyer_id = a.id)) AS kept
      FROM accounts a
      LEFT JOIN players p ON p.account_id = a.id
      WHERE a.is_demo AND (${onlyId}::uuid IS NULL OR a.id = ${onlyId}::uuid)
    )
    SELECT id::text AS id FROM demo
    WHERE active_at < ${cutoff} AND kept = ${kept}
    ORDER BY active_at, id
    LIMIT ${limit}`;
  return rows.map((r) => r.id);
}

/** Deletes one demo account if it still qualifies (re-checked under the players lock). */
async function purgeOne(db: Db, id: string, cutoff: Date): Promise<boolean> {
  return inTransaction(db, async (tx) => {
    const hasPlayer = await tx.player.findUnique({
      where: { accountId: id },
      select: { accountId: true },
    });
    if (hasPlayer !== null) {
      const { locked } = await lockPlayers(tx, [id]);
      if ((await inactiveDemoAccounts(tx, cutoff, false, 1, id)).length === 0) return false;
      const items = await locked.item.findMany({
        where: { ownerPlayerId: id },
        select: { id: true, location: true },
      });
      // escrowed items mean marketplace use: keep (the query above should already have)
      if (items.some((i) => i.location !== 'inventory' && i.location !== 'equipped')) {
        return false;
      }
      await destroyItems(
        locked,
        id,
        items.map((i) => i.id),
        DEMO_PURGE_REASON,
      );
    } else {
      if ((await inactiveDemoAccounts(tx, cutoff, false, 1, id)).length === 0) return false;
    }
    await tx.account.delete({ where: { id } });
    return true;
  });
}

export async function purgeDemoAccounts(
  db: Db,
  leaderboards: LeaderboardService,
  now: number,
  opts: DemoPurgeOptions,
): Promise<DemoPurgeResult> {
  const cutoff = new Date(now - opts.inactiveDays * 86_400_000);
  const candidates = await inactiveDemoAccounts(db, cutoff, false, opts.limit);
  const kept = (await inactiveDemoAccounts(db, cutoff, true, 1_000_000)).length;
  let purged = 0;
  if (!opts.dryRun) {
    for (const id of candidates) {
      if (await purgeOne(db, id, cutoff)) {
        purged++;
        await leaderboards.forget(id);
      }
    }
  }
  return {
    dryRun: opts.dryRun,
    cutoff: cutoff.getTime(),
    candidates: candidates.length,
    purged,
    kept,
    accountIds: candidates.slice(0, 100),
  };
}
