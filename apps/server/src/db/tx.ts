// Transaction helpers (CLAUDE.md rule 6): every write to a player's resources runs in one
// transaction that first locks the players row(s) with SELECT ... FOR UPDATE.
// `LockedTx` can only be obtained here; services/inventory.ts requires it, so items can
// only be touched inside such a transaction.
import { AppError } from '../errors.js';
import type { Db, Prisma } from './client.js';

export type TxClient = Prisma.TransactionClient;

declare const lockedBrand: unique symbol;
export type LockedTx = TxClient & { readonly [lockedBrand]: true };

/** Account ids whose players rows each live LockedTx holds. */
const locks = new WeakMap<object, ReadonlySet<string>>();

export interface PlayerRow {
  accountId: string;
  level: number;
  gold: bigint;
  mapId: string;
  unlockedMaps: Prisma.JsonValue;
  lastSettledAt: Date;
  rngState: bigint;
  legendaryPity: number;
  filterRules: Prisma.JsonValue;
  bagCapacity: number;
  materials: Prisma.JsonValue;
  runes: Prisma.JsonValue;
  autoBuild: boolean;
  mvpAutoGo: boolean;
  respecDay: string | null;
  freeRespecsUsed: number;
  stateVersion: number;
  gameDataVersion: string;
}

const TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 } as const;

/**
 * Runs `fn` in a transaction holding the players rows of `accountIds` (locked in sorted
 * order to avoid deadlocks). Throws PLAYER_NOT_FOUND when one is missing.
 */
export async function withPlayersLocked<T>(
  db: Db,
  accountIds: readonly string[],
  fn: (tx: LockedTx, players: ReadonlyMap<string, PlayerRow>) => Promise<T>,
): Promise<T> {
  return db.$transaction(async (tx) => {
    const { locked, players } = await lockPlayers(tx, accountIds);
    return fn(locked, players);
  }, TX_OPTIONS);
}

/** Locks players rows inside an open transaction (sorted order). */
export async function lockPlayers(
  tx: TxClient,
  accountIds: readonly string[],
): Promise<{ locked: LockedTx; players: Map<string, PlayerRow> }> {
  const ids = [...new Set(accountIds)].sort();
  const players = new Map<string, PlayerRow>();
  for (const id of ids) {
    const rows = await tx.$queryRaw<PlayerRow[]>`
      SELECT account_id::text AS "accountId", level, gold, map_id AS "mapId",
             unlocked_maps AS "unlockedMaps", last_settled_at AS "lastSettledAt",
             rng_state AS "rngState", legendary_pity AS "legendaryPity",
             filter_rules AS "filterRules", bag_capacity AS "bagCapacity", materials, runes,
             auto_build AS "autoBuild", mvp_auto_go AS "mvpAutoGo", respec_day AS "respecDay",
             free_respecs_used AS "freeRespecsUsed", state_version AS "stateVersion",
             game_data_version AS "gameDataVersion"
      FROM players WHERE account_id = ${id}::uuid FOR UPDATE`;
    const row = rows[0];
    if (row === undefined) throw new AppError(404, 'PLAYER_NOT_FOUND', 'player not found');
    players.set(id, row);
  }
  const prev = locks.get(tx) ?? new Set<string>();
  locks.set(tx, new Set([...prev, ...ids]));
  return { locked: tx as LockedTx, players };
}

/** Runs `fn` in a plain transaction (use lockPlayers inside before touching resources). */
export async function inTransaction<T>(db: Db, fn: (tx: TxClient) => Promise<T>): Promise<T> {
  return db.$transaction(fn, TX_OPTIONS);
}

/** Single-player form of withPlayersLocked. */
export async function withPlayerLocked<T>(
  db: Db,
  accountId: string,
  fn: (tx: LockedTx, player: PlayerRow) => Promise<T>,
): Promise<T> {
  return withPlayersLocked(db, [accountId], (tx, players) => {
    const p = players.get(accountId);
    if (p === undefined) throw new AppError(404, 'PLAYER_NOT_FOUND', 'player not found');
    return fn(tx, p);
  });
}

/** Throws unless `tx` holds the lock of `accountId` (guards services/inventory.ts). */
export function assertLocked(tx: LockedTx, accountId: string): void {
  if (locks.get(tx)?.has(accountId) !== true) {
    throw new Error(`inventory: players row ${accountId} is not locked by this transaction`);
  }
}
