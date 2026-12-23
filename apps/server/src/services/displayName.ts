// Player display names (GDD 15.1, DECISIONS M13): 2-12 characters, chat + IP blocklists,
// unique by folded key (case / width / whitespace insensitive), one rename per
// changeCooldownDays (the first rename away from the auto-generated `旅人xxxx` is free).
// Names are not copied anywhere else: leaderboards, guild lists, market listings, MVP
// results and chat history all look the current name up when they are read.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { checkDisplayName, parseWordList, type GameData } from '@rune/core';
import type { Db } from '../db/client.js';
import { AppError } from '../errors.js';
import type { IdempotencyHandle } from '../middleware/idempotency.js';

export const IP_BLOCKLIST_PATH = fileURLToPath(
  new URL('../../../../tools/ip_blocklist.txt', import.meta.url),
);

/** The IP blocklist (tools/ip_blocklist.txt): names may not contain these terms either. */
export function loadIpBlocklist(path: string = IP_BLOCKLIST_PATH): string[] {
  return parseWordList(readFileSync(path, 'utf8'));
}

export interface DisplayNameDeps {
  db: Db;
  data: GameData;
  now: () => number;
  ipBlocklist: readonly string[];
}

export interface DisplayNameState {
  displayName: string;
  /** Last rename (ms), null = never renamed (the next rename is free). */
  nameChangedAt: number | null;
  /** Earliest time of the next rename (ms); 0 = now. */
  nextChangeAt: number;
}

export function nameState(
  data: GameData,
  displayName: string,
  changedAt: Date | null,
): DisplayNameState {
  const cooldownMs = data.online.displayName.changeCooldownDays * 86_400_000;
  return {
    displayName,
    nameChangedAt: changedAt?.getTime() ?? null,
    nextChangeAt: changedAt === null ? 0 : changedAt.getTime() + cooldownMs,
  };
}

function isUniqueViolation(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'P2002';
}

const REASONS = {
  length: 'name must be {min}-{max} characters',
  chars: 'name may contain Han, kana, Hangul, ASCII letters, digits, spaces and _ - . · only',
  blocked: 'name contains a blocked word',
  reserved: 'automatic names cannot be chosen',
} as const;

/**
 * Renames the account. Locks the account row (concurrent renames of one account queue),
 * then an advisory lock on the name key (two accounts asking for the same name queue, so
 * the loser sees the winner); the unique index on name_key backs both.
 */
export async function changeDisplayName(
  deps: DisplayNameDeps,
  accountId: string,
  raw: string,
  idem: IdempotencyHandle | undefined,
): Promise<DisplayNameState> {
  const cfg = deps.data.online.displayName;
  const now = deps.now();
  try {
    return await deps.db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ displayName: string; changedAt: Date | null }[]>`
        SELECT display_name AS "displayName", name_changed_at AS "changedAt"
        FROM accounts WHERE id = ${accountId}::uuid FOR UPDATE`;
      const acc = rows[0];
      if (acc === undefined) throw new AppError(401, 'UNAUTHORIZED', 'unknown account');
      const before = nameState(deps.data, acc.displayName, acc.changedAt);
      if (before.nextChangeAt > now) {
        throw new AppError(
          409,
          'NAME_COOLDOWN',
          `the name can be changed again at ${new Date(before.nextChangeAt).toISOString()}`,
          {},
          { nextChangeAt: before.nextChangeAt },
        );
      }
      const check = checkDisplayName(raw, cfg, [deps.data.online.chat.blocklist, deps.ipBlocklist]);
      if (!check.ok) {
        const msg = REASONS[check.reason]
          .replace('{min}', String(cfg.minLength))
          .replace('{max}', String(cfg.maxLength));
        throw new AppError(400, 'NAME_INVALID', msg, {}, { reason: check.reason });
      }
      let res: DisplayNameState;
      if (check.name === acc.displayName) {
        res = before; // nothing to change: the cooldown is not spent
      } else {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`account-name:${check.key}`}))`;
        const taken = await tx.$queryRaw<{ id: string }[]>`
          SELECT id::text FROM accounts WHERE name_key = ${check.key} AND id <> ${accountId}::uuid`;
        if (taken.length > 0) throw new AppError(409, 'NAME_TAKEN', 'the name is taken');
        const at = new Date(now);
        await tx.account.update({
          where: { id: accountId },
          data: { displayName: check.name, nameKey: check.key, nameChangedAt: at },
        });
        res = nameState(deps.data, check.name, at);
      }
      await idem?.storeInTx(tx, 200, res);
      return res;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError(409, 'NAME_TAKEN', 'the name is taken');
    throw e;
  }
}
