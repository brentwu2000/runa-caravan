// Login flows: guest (non-production / load tests), demo guest (DEMO_GUEST_LOGIN: limited,
// marked is_demo), Steam ticket, refresh-token rotation.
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
import type { DemoGuestConfig } from '../config.js';
import type { Db } from '../db/client.js';
import type { TxClient } from '../db/tx.js';
import { AppError } from '../errors.js';
import { ipSubject, type RateLimiter } from '../middleware/rateLimit.js';
import type { TokenResponse } from '../routes/auth.schema.js';
import { createAccount, type NewAccount } from './player.js';

export interface AuthDeps {
  db: Db;
  data: GameData;
  dataVersion: string;
  signer: TokenSigner;
  now: () => number;
}

async function issueTokens(deps: AuthDeps, accountId: string): Promise<TokenResponse> {
  const refreshToken = newRefreshToken();
  try {
    await deps.db.refreshToken.create({
      data: {
        accountId,
        tokenHash: hashToken(refreshToken),
        createdAt: new Date(deps.now()),
        expiresAt: new Date(deps.now() + REFRESH_TTL_SEC * 1000),
      },
    });
  } catch (e) {
    // the account was deleted meanwhile (e.g. a demo purge): a login failure, not a 500
    if (isForeignKeyViolation(e)) throw new AppError(401, 'UNAUTHORIZED', 'account not found');
    throw e;
  }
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

function isForeignKeyViolation(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'P2003';
}

async function findOrCreate(
  deps: AuthDeps,
  where: { guestId: string } | { steamId: string },
  displayName: string,
  create: Pick<NewAccount, 'isDemo' | 'guard'> = {},
): Promise<{ id: string; created: boolean }> {
  const existing = await deps.db.account.findUnique({ where });
  if (existing !== null) return { id: existing.id, created: false };
  try {
    const id = await createAccount(
      deps.db,
      deps.data,
      deps.dataVersion,
      { ...where, displayName, ...create },
      deps.now(),
    );
    return { id, created: true };
  } catch (e) {
    // concurrent first login with the same id: the other request created it
    if (!isUniqueViolation(e)) throw e;
    const again = await deps.db.account.findUnique({ where });
    if (again === null) throw e;
    return { id: again.id, created: false };
  }
}

export async function guestLogin(
  deps: AuthDeps,
  guestId: string | undefined,
): Promise<TokenResponse> {
  const gid = guestId ?? randomUUID();
  const { id: accountId } = await findOrCreate(deps, { guestId: gid }, `旅人${gid.slice(0, 4)}`);
  await assertNotBanned(deps, accountId);
  return { ...(await issueTokens(deps, accountId)), guestId: gid };
}

/** Advisory lock key serializing demo account creation (the cap check + insert). */
const DEMO_CREATE_LOCK = 0x52434430; // "RCD0"

export interface DemoGuestDeps {
  config: DemoGuestConfig;
  rateLimiter: RateLimiter;
  /** Client IP (req.ip, honours TRUST_PROXY_HOPS). */
  ip: string;
}

/**
 * Demo guest login (DEMO_GUEST_LOGIN=1). A known demo guestId logs in again (no limit
 * beyond the route's); a new account costs one of the IP's hourly creations (429
 * RATE_LIMITED; IPv6 counted per /64) and must fit under the total cap (503 DEMO_FULL),
 * checked under a transaction-scoped advisory lock so concurrent creations cannot overshoot
 * it. The IP slot is taken atomically before the attempt and handed back when no account
 * was created (DEMO_FULL or any other failure), so only real creations count.
 * Guest ids of non-demo accounts are refused (401) so the demo cannot reach them.
 */
export async function demoGuestLogin(
  deps: AuthDeps,
  demo: DemoGuestDeps,
  guestId: string | undefined,
): Promise<TokenResponse> {
  if (guestId !== undefined) {
    const existing = await deps.db.account.findUnique({
      where: { guestId },
      select: { id: true, isDemo: true },
    });
    if (existing !== null) {
      if (!existing.isDemo) throw new AppError(401, 'UNAUTHORIZED', 'not a demo account');
      await assertNotBanned(deps, existing.id);
      return { ...(await issueTokens(deps, existing.id)), guestId };
    }
  }
  const refund = await demo.rateLimiter.hitRefundable(
    { name: 'demo_guest_create', max: demo.config.perIpHour, windowSec: 3600 },
    ipSubject(demo.ip),
  );
  const gid = guestId ?? randomUUID();
  const guard = async (tx: TxClient): Promise<void> => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${DEMO_CREATE_LOCK}::bigint)`;
    const n = await tx.account.count({ where: { isDemo: true } });
    if (n >= demo.config.max) {
      throw new AppError(503, 'DEMO_FULL', 'the demo is full', { 'retry-after': '3600' });
    }
  };
  let res: { id: string; created: boolean };
  try {
    res = await findOrCreate(deps, { guestId: gid }, `旅人${gid.slice(0, 4)}`, {
      isDemo: true,
      guard,
    });
  } catch (e) {
    await refund();
    throw e;
  }
  // the same guestId was created by a concurrent request: not this request's creation
  if (!res.created) await refund();
  const accountId = res.id;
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
  const { id: accountId } = await findOrCreate(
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
