// Login flows: guest (non-production), Steam ticket, refresh-token rotation.
import { randomUUID } from 'node:crypto';
import type { GameData } from '@rune/core';
import {
  ACCESS_TTL_SEC,
  hashToken,
  newRefreshToken,
  REFRESH_TTL_SEC,
  type TokenSigner,
} from '../auth/jwt.js';
import type { SteamTicketVerifier } from '../auth/steam.js';
import type { Db } from '../db/client.js';
import { AppError } from '../errors.js';
import type { TokenResponse } from '../routes/auth.schema.js';
import { createAccount } from './player.js';

export interface AuthDeps {
  db: Db;
  data: GameData;
  dataVersion: string;
  signer: TokenSigner;
  now: () => number;
}

async function issueTokens(deps: AuthDeps, accountId: string): Promise<TokenResponse> {
  const refreshToken = newRefreshToken();
  await deps.db.refreshToken.create({
    data: {
      accountId,
      tokenHash: hashToken(refreshToken),
      createdAt: new Date(deps.now()),
      expiresAt: new Date(deps.now() + REFRESH_TTL_SEC * 1000),
    },
  });
  return {
    accountId,
    accessToken: await deps.signer.signAccess(accountId),
    accessExpiresInSec: ACCESS_TTL_SEC,
    refreshToken,
    refreshExpiresInSec: REFRESH_TTL_SEC,
  };
}

async function assertNotBanned(deps: AuthDeps, accountId: string): Promise<void> {
  const acc = await deps.db.account.findUnique({ where: { id: accountId } });
  if (acc === null) throw new AppError(401, 'UNAUTHORIZED', 'account not found');
  if (acc.bannedUntil !== null && acc.bannedUntil.getTime() > deps.now()) {
    throw new AppError(403, 'ACCOUNT_BANNED', 'account is banned');
  }
}

function isUniqueViolation(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'P2002';
}

async function findOrCreate(
  deps: AuthDeps,
  where: { guestId: string } | { steamId: string },
  displayName: string,
): Promise<string> {
  const existing = await deps.db.account.findUnique({ where });
  if (existing !== null) return existing.id;
  try {
    return await createAccount(
      deps.db,
      deps.data,
      deps.dataVersion,
      { ...where, displayName },
      deps.now(),
    );
  } catch (e) {
    // concurrent first login with the same id: the other request created it
    if (!isUniqueViolation(e)) throw e;
    const again = await deps.db.account.findUnique({ where });
    if (again === null) throw e;
    return again.id;
  }
}

export async function guestLogin(
  deps: AuthDeps,
  guestId: string | undefined,
): Promise<TokenResponse> {
  const gid = guestId ?? randomUUID();
  const accountId = await findOrCreate(deps, { guestId: gid }, `旅人${gid.slice(0, 4)}`);
  await assertNotBanned(deps, accountId);
  return { ...(await issueTokens(deps, accountId)), guestId: gid };
}

export async function steamLogin(
  deps: AuthDeps,
  verifier: SteamTicketVerifier,
  ticket: string,
): Promise<TokenResponse> {
  const id = await verifier.verify(ticket);
  if (id.publisherBanned) throw new AppError(403, 'ACCOUNT_BANNED', 'account is banned');
  const accountId = await findOrCreate(
    deps,
    { steamId: id.steamId },
    `旅人${id.steamId.slice(-4)}`,
  );
  await assertNotBanned(deps, accountId);
  return issueTokens(deps, accountId);
}

/**
 * Rotates a refresh token: the presented token is revoked and a new pair issued. Presenting
 * an already revoked token (reuse after rotation = likely theft) revokes every refresh token
 * of the account.
 */
export async function refresh(deps: AuthDeps, token: string): Promise<TokenResponse> {
  const tokenHash = hashToken(token);
  const now = new Date(deps.now());
  const { count } = await deps.db.refreshToken.updateMany({
    where: { tokenHash, revokedAt: null, expiresAt: { gt: now } },
    data: { revokedAt: now },
  });
  if (count !== 1) {
    const row = await deps.db.refreshToken.findUnique({ where: { tokenHash } });
    if (row !== null && row.revokedAt !== null) {
      await deps.db.refreshToken.updateMany({
        where: { accountId: row.accountId, revokedAt: null },
        data: { revokedAt: now },
      });
      throw new AppError(401, 'REFRESH_TOKEN_REUSED', 'refresh token was already used');
    }
    throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'invalid or expired refresh token');
  }
  const row = await deps.db.refreshToken.findUnique({ where: { tokenHash } });
  if (row === null) throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'invalid refresh token');
  await assertNotBanned(deps, row.accountId);
  return issueTokens(deps, row.accountId);
}
