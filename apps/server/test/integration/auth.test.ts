// Guest login, refresh rotation, Steam login through a fake verifier, rate limiting.
import { randomUUID } from 'node:crypto';
import { REFRESH_PER_ACCOUNT_HOUR } from '../../src/routes/auth.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SteamTicketVerifier } from '../../src/auth/steam.js';
import { AppError } from '../../src/errors.js';
import { call, createTestApp, errorCode, guest, type TestApp } from './helpers.js';

const fakeSteam: SteamTicketVerifier = {
  verify(ticket: string) {
    if (ticket === 'deadbeef') {
      return Promise.resolve({
        steamId: '76561197960287930',
        ownerSteamId: '76561197960287930',
        vacBanned: false,
        publisherBanned: false,
      });
    }
    return Promise.reject(new AppError(401, 'STEAM_TICKET_INVALID', 'steam rejected the ticket'));
  },
};

let t: TestApp;

beforeAll(async () => {
  t = await createTestApp({ steam: fakeSteam });
});
afterAll(async () => {
  await t.close();
});

describe('auth', () => {
  it('guest login with the same guestId returns the same account', async () => {
    const guestId = randomUUID();
    const r1 = await t.app.inject({ method: 'POST', url: '/v1/auth/guest', payload: { guestId } });
    const r2 = await t.app.inject({ method: 'POST', url: '/v1/auth/guest', payload: { guestId } });
    expect(r1.statusCode).toBe(200);
    expect(r1.json<{ accountId: string }>().accountId).toBe(
      r2.json<{ accountId: string }>().accountId,
    );
    expect(r1.json<{ accessExpiresInSec: number }>().accessExpiresInSec).toBe(900);
    expect(r1.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('rotates refresh tokens and revokes everything on reuse', async () => {
    const s = await guest(t);
    const r1 = await t.app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      payload: { refreshToken: s.refreshToken },
    });
    expect(r1.statusCode).toBe(200);
    const next = r1.json<{ refreshToken: string; accessToken: string; accountId: string }>();
    expect(next.accountId).toBe(s.accountId);
    expect(next.refreshToken).not.toBe(s.refreshToken);
    expect(
      (await call(t, { ...s, pin: true, accessToken: next.accessToken }, 'GET', '/v1/me'))
        .statusCode,
    ).toBe(200);

    const reuse = await t.app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      payload: { refreshToken: s.refreshToken },
    });
    expect(reuse.statusCode).toBe(401);
    expect(errorCode(reuse)).toBe('REFRESH_TOKEN_REUSED');
    const afterReuse = await t.app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      payload: { refreshToken: next.refreshToken },
    });
    expect(afterReuse.statusCode).toBe(401);

    const junk = await t.app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      payload: { refreshToken: 'x'.repeat(43) },
    });
    expect(errorCode(junk)).toBe('INVALID_REFRESH_TOKEN');
  });

  it('limits refresh per account, not per shared IP', async () => {
    // more players behind one IP than the old 30 / h IP limit, each refreshing once
    for (let i = 0; i < 32; i++) {
      const s = await guest(t);
      const r = await t.app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        payload: { refreshToken: s.refreshToken },
      });
      expect(r.statusCode, r.body).toBe(200);
    }
    // one account refreshing in a loop hits its own limit
    let token = (await guest(t)).refreshToken;
    let last = 0;
    for (let i = 0; i < REFRESH_PER_ACCOUNT_HOUR + 1; i++) {
      const r = await t.app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        payload: { refreshToken: token },
      });
      last = r.statusCode;
      if (r.statusCode !== 200) break;
      token = r.json<{ refreshToken: string }>().refreshToken;
    }
    expect(last).toBe(429);
  });

  it('logs in with a verified Steam ticket (fake Steam) and rejects bad tickets', async () => {
    const r1 = await t.app.inject({
      method: 'POST',
      url: '/v1/auth/steam',
      payload: { ticket: 'deadbeef' },
    });
    const r2 = await t.app.inject({
      method: 'POST',
      url: '/v1/auth/steam',
      payload: { ticket: 'deadbeef' },
    });
    expect(r1.statusCode).toBe(200);
    expect(r1.json<{ accountId: string }>().accountId).toBe(
      r2.json<{ accountId: string }>().accountId,
    );
    const acc = await t.db.account.findUnique({
      where: { id: r1.json<{ accountId: string }>().accountId },
    });
    expect(acc?.steamId).toBe('76561197960287930');
    const bad = await t.app.inject({
      method: 'POST',
      url: '/v1/auth/steam',
      payload: { ticket: 'abcd' },
    });
    expect(bad.statusCode).toBe(401);
    expect(errorCode(bad)).toBe('STEAM_TICKET_INVALID');
  });

  it('rate-limits Steam login per IP (10 / min) with Retry-After', async () => {
    const codes: number[] = [];
    let last;
    for (let i = 0; i < 9; i++) {
      last = await t.app.inject({
        method: 'POST',
        url: '/v1/auth/steam',
        payload: { ticket: 'abcd' },
      });
      codes.push(last.statusCode);
    }
    // 3 requests were made by the previous test in the same window
    expect(codes.slice(0, 7).every((c) => c === 401)).toBe(true);
    expect(codes.slice(7)).toEqual([429, 429]);
    expect(last?.headers['retry-after']).toBeDefined();
    expect(errorCode(last as never)).toBe('RATE_LIMITED');
    t.clock.advance(61);
    const again = await t.app.inject({
      method: 'POST',
      url: '/v1/auth/steam',
      payload: { ticket: 'abcd' },
    });
    expect(again.statusCode).toBe(401);
  });

  it('uses the unified error format for unknown routes and bad JSON', async () => {
    const nf = await t.app.inject({ method: 'GET', url: '/v1/nope' });
    expect(nf.statusCode).toBe(404);
    expect(nf.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'route not found' } });
    const badJson = await t.app.inject({
      method: 'POST',
      url: '/v1/auth/guest',
      headers: { 'content-type': 'application/json' },
      payload: '{nope',
    });
    expect(badJson.statusCode).toBe(400);
    expect(errorCode(badJson)).toBe('BAD_REQUEST');
  });
});

describe('production mode', () => {
  it('has no guest login', async () => {
    const prod = await createTestApp({ nodeEnv: 'production' });
    try {
      const r = await prod.app.inject({ method: 'POST', url: '/v1/auth/guest', payload: {} });
      expect(r.statusCode).toBe(404);
    } finally {
      await prod.close();
    }
  });
});
