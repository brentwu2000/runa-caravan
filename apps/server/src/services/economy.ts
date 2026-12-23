// Economy ledger and the economy_daily report (ARCHITECTURE 5, 7; ROADMAP M13).
//
// Gold is not otherwise recorded per source, so every write that changes players.gold also
// adds its delta to economy_gold_ledger, keyed by (Asia/Taipei day, account, source), inside
// the same transaction that holds the player's row lock. The key includes the account, so the
// upsert never waits on another player's transaction (no hot row) and costs one statement.
// The daily report sums the ledger, item_audit (created / destroyed by rarity) and sold
// market listings of one day into economy_daily; recomputing a day overwrites it with the
// same numbers.
import type { Db } from '../db/client.js';
import type { TxClient } from '../db/tx.js';
import { taipeiDay } from './party.js';

/** Where gold came from or went to. */
export type GoldSource =
  | 'settle'
  | 'mvp_drop'
  | 'mvp_top_damage'
  | 'identify'
  | 'refine'
  | 'respec_stats'
  | 'respec_skills'
  | 'guild_create'
  | 'guild_donate'
  | 'market_buy'
  | 'market_sale'
  | 'market_fee'
  | 'shop'
  | 'dev_grant';

/** Gold moved between players (buyer -> seller): neither created nor destroyed. */
export const TRANSFER_SOURCES: ReadonlySet<string> = new Set(['market_buy', 'market_sale']);

const DAY_MS = 86_400_000;

/** 00:00 Asia/Taipei of a YYYY-MM-DD day (ms). */
export function taipeiDayStartOf(day: string): number {
  return Date.parse(`${day}T00:00:00+08:00`);
}

/** The Taipei day `n` days after `day` (n may be negative). */
export function addDays(day: string, n: number): string {
  return taipeiDay(taipeiDayStartOf(day) + n * DAY_MS);
}

/**
 * Adds a gold change to the ledger (inside the caller's transaction, after the players row
 * is locked). A zero delta is skipped unless `always` (settle records every settlement, which
 * also makes the ledger the active-player list of the day).
 */
export async function recordGold(
  tx: TxClient,
  now: number,
  accountId: string,
  source: GoldSource,
  delta: bigint | number,
  always = false,
): Promise<void> {
  const d = typeof delta === 'bigint' ? delta : BigInt(Math.round(delta));
  if (d === 0n && !always) return;
  const goldIn = d > 0n ? d : 0n;
  const goldOut = d < 0n ? -d : 0n;
  await tx.$executeRaw`
    INSERT INTO economy_gold_ledger (day, account_id, source, gold_in, gold_out, events)
    VALUES (${taipeiDay(now)}::date, ${accountId}::uuid, ${source}, ${goldIn}, ${goldOut}, 1)
    ON CONFLICT (day, account_id, source) DO UPDATE SET
      gold_in = economy_gold_ledger.gold_in + EXCLUDED.gold_in,
      gold_out = economy_gold_ledger.gold_out + EXCLUDED.gold_out,
      events = economy_gold_ledger.events + 1`;
}

export interface EconomyDay {
  day: string;
  /** Gold that entered the game (all sources except player-to-player transfers). */
  goldCreated: number;
  /** Gold that left the game (fees and costs, transfers excluded). */
  goldDestroyed: number;
  goldBySource: Record<string, { in: number; out: number; events: number }>;
  itemsCreated: Record<string, number>;
  itemsDestroyed: Record<string, number>;
  marketSales: number;
  marketVolume: number;
  marketFees: number;
  /** Accounts that settled at least once that day. */
  activePlayers: number;
  newAccounts: number;
  computedAt: number;
}

interface DailyRow {
  day: string;
  gold_created: bigint;
  gold_destroyed: bigint;
  gold_by_source: EconomyDay['goldBySource'];
  items_created: Record<string, number>;
  items_destroyed: Record<string, number>;
  market_sales: number;
  market_volume: bigint;
  market_fees: bigint;
  active_players: number;
  new_accounts: number;
  computed_at: Date;
}

function toDay(r: DailyRow): EconomyDay {
  return {
    day: r.day,
    goldCreated: Number(r.gold_created),
    goldDestroyed: Number(r.gold_destroyed),
    goldBySource: r.gold_by_source,
    itemsCreated: r.items_created,
    itemsDestroyed: r.items_destroyed,
    marketSales: r.market_sales,
    marketVolume: Number(r.market_volume),
    marketFees: Number(r.market_fees),
    activePlayers: r.active_players,
    newAccounts: r.new_accounts,
    computedAt: r.computed_at.getTime(),
  };
}

/** Aggregates one Taipei day and stores it in economy_daily (overwrites: re-runs agree). */
export async function computeEconomyDay(db: Db, day: string, now: number): Promise<EconomyDay> {
  const start = new Date(taipeiDayStartOf(day));
  const end = new Date(start.getTime() + DAY_MS);

  const ledger = await db.$queryRaw<{ source: string; gin: bigint; gout: bigint; ev: bigint }[]>`
    SELECT source, SUM(gold_in)::bigint AS gin, SUM(gold_out)::bigint AS gout,
           SUM(events)::bigint AS ev
    FROM economy_gold_ledger WHERE day = ${day}::date GROUP BY source ORDER BY source`;
  const goldBySource: EconomyDay['goldBySource'] = {};
  let created = 0n;
  let destroyed = 0n;
  for (const r of ledger) {
    goldBySource[r.source] = { in: Number(r.gin), out: Number(r.gout), events: Number(r.ev) };
    if (TRANSFER_SOURCES.has(r.source)) continue;
    created += r.gin;
    destroyed += r.gout;
  }
  const [active] = await db.$queryRaw<{ n: bigint }[]>`
    SELECT COUNT(DISTINCT account_id)::bigint AS n FROM economy_gold_ledger
    WHERE day = ${day}::date AND source = 'settle'`;

  const items = await db.$queryRaw<{ action: string; rarity: string; n: bigint }[]>`
    SELECT action::text AS action, COALESCE(snapshot->>'rarity', 'none') AS rarity,
           COUNT(*)::bigint AS n
    FROM item_audit
    WHERE at >= ${start} AND at < ${end} AND action::text IN ('create', 'destroy')
    GROUP BY 1, 2`;
  const itemsCreated: Record<string, number> = {};
  const itemsDestroyed: Record<string, number> = {};
  for (const r of items) {
    (r.action === 'create' ? itemsCreated : itemsDestroyed)[r.rarity] = Number(r.n);
  }

  const [market] = await db.$queryRaw<{ n: bigint; volume: bigint; fees: bigint }[]>`
    SELECT COUNT(*)::bigint AS n, COALESCE(SUM(price), 0)::bigint AS volume,
           COALESCE(SUM(fee), 0)::bigint AS fees
    FROM market_listings
    WHERE status::text = 'sold' AND sold_at >= ${start} AND sold_at < ${end}`;
  const [accounts] = await db.$queryRaw<{ n: bigint }[]>`
    SELECT COUNT(*)::bigint AS n FROM accounts WHERE created_at >= ${start} AND created_at < ${end}`;

  const [row] = await db.$queryRaw<DailyRow[]>`
    INSERT INTO economy_daily (day, gold_created, gold_destroyed, gold_by_source, items_created,
      items_destroyed, market_sales, market_volume, market_fees, active_players, new_accounts,
      computed_at)
    VALUES (${day}::date, ${created}, ${destroyed}, ${JSON.stringify(goldBySource)}::jsonb,
      ${JSON.stringify(itemsCreated)}::jsonb, ${JSON.stringify(itemsDestroyed)}::jsonb,
      ${Number(market?.n ?? 0n)}, ${market?.volume ?? 0n}, ${market?.fees ?? 0n},
      ${Number(active?.n ?? 0n)}, ${Number(accounts?.n ?? 0n)}, ${new Date(now)})
    ON CONFLICT (day) DO UPDATE SET
      gold_created = EXCLUDED.gold_created, gold_destroyed = EXCLUDED.gold_destroyed,
      gold_by_source = EXCLUDED.gold_by_source, items_created = EXCLUDED.items_created,
      items_destroyed = EXCLUDED.items_destroyed, market_sales = EXCLUDED.market_sales,
      market_volume = EXCLUDED.market_volume, market_fees = EXCLUDED.market_fees,
      active_players = EXCLUDED.active_players, new_accounts = EXCLUDED.new_accounts,
      computed_at = EXCLUDED.computed_at
    RETURNING day::text AS day, gold_created, gold_destroyed, gold_by_source, items_created,
      items_destroyed, market_sales, market_volume, market_fees, active_players, new_accounts,
      computed_at`;
  if (row === undefined) throw new Error('economy_daily upsert returned no row');
  return toDay(row);
}

/** Stored reports from `from` to `to` (inclusive, YYYY-MM-DD), newest first. */
export async function listEconomyDays(db: Db, from: string, to: string): Promise<EconomyDay[]> {
  const rows = await db.$queryRaw<DailyRow[]>`
    SELECT day::text AS day, gold_created, gold_destroyed, gold_by_source, items_created,
      items_destroyed, market_sales, market_volume, market_fees, active_players, new_accounts,
      computed_at
    FROM economy_daily WHERE day >= ${from}::date AND day <= ${to}::date ORDER BY day DESC`;
  return rows.map(toDay);
}

/** Whether a report for `day` exists. */
export async function hasEconomyDay(db: Db, day: string): Promise<boolean> {
  const rows = await db.$queryRaw<{ one: number }[]>`
    SELECT 1 AS one FROM economy_daily WHERE day = ${day}::date`;
  return rows.length > 0;
}

/** Deletes ledger rows of days before `beforeDay` (they are summarized in economy_daily). */
export async function pruneGoldLedger(db: Db, beforeDay: string): Promise<number> {
  return db.$executeRaw`DELETE FROM economy_gold_ledger WHERE day < ${beforeDay}::date`;
}
