// Public demo guest login (DEMO_GUEST_LOGIN=1): off by default in production, per-IP
// creation limit, total cap (DEMO_FULL), is_demo marking, returning players, admin purge.
import { randomUUID } from 'node:crypto';
import type { LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestApp, errorCode, type TestApp } from './helpers.js';

const ADMIN = 'admin-token-for-demo-tests-0123456789';

const apps: TestApp[] = [];
afterEach(async () => {
  while (apps.length > 0) await apps.pop()?.close();
});

async function app(opts: Parameters<typeof createTestApp>[0]): Promise<TestApp> {
  const t = await createTestApp(opts);
  apps.push(t);
  return t;
}

let ipSeq = 1;
/** A fresh client IP per test (the rate limiter keys on req.ip). */
function newIp(): string {
  ipSeq++;
  return `203.0.113.${ipSeq % 250}`;
}

function demoLogin(t: TestApp, ip: string, guestId?: string): Promise<LightMyRequestResponse> {
  return t.app.inject({
    method: 'POST',
    url: '/v1/auth/guest',
    remoteAddress: ip,
    payload: guestId === undefined ? {} : { guestId },
  });
}

interface Tokens {
  accountId: string;
  refreshToken: string;
  guestId: string;
}

describe('demo guest login', () => {
  it('is off by default in production (404)', async () => {
    const t = await app({ nodeEnv: 'production' });
    expect((await demoLogin(t, newIp())).statusCode).toBe(404);
  });

  it('creates demo accounts in production, lets them return, limits creation per IP', async () => {
    const t = await app({ nodeEnv: 'production', demoGuest: { perIpHour: 5, max: 1_000_000 } });
    const ip = newIp();
    const made: Tokens[] = [];
    for (let i = 0; i < 5; i++) {
      const r = await demoLogin(t, ip);
      expect(r.statusCode).toBe(200);
      made.push(r.json<Tokens>());
    }
    const first = made[0] as Tokens;
    const acc = await t.db.account.findUnique({ where: { id: first.accountId } });
    expect(acc?.isDemo).toBe(true);

    // the 6th new account from the same IP within the hour
    const sixth = await demoLogin(t, ip);
    expect(sixth.statusCode).toBe(429);
    expect(errorCode(sixth)).toBe('RATE_LIMITED');
    expect(Number(sixth.headers['retry-after'])).toBeGreaterThan(0);

    // returning players are not new accounts: guestId login and refresh still work
    const again = await demoLogin(t, ip, first.guestId);
    expect(again.statusCode).toBe(200);
    expect(again.json<Tokens>().accountId).toBe(first.accountId);
    const ref = await t.app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      remoteAddress: ip,
      payload: { refreshToken: first.refreshToken },
    });
    expect(ref.statusCode).toBe(200);
    expect(ref.json<Tokens>().accountId).toBe(first.accountId);

    // another IP is not affected; an hour later the first IP may create again
    expect((await demoLogin(t, newIp())).statusCode).toBe(200);
    t.clock.advance(3601);
    expect((await demoLogin(t, ip)).statusCode).toBe(200);
  });

  it('refuses the guest id of a non-demo account', async () => {
    const plain = await app({});
    const guestId = randomUUID();
    const r = await plain.app.inject({
      method: 'POST',
      url: '/v1/auth/guest',
      payload: { guestId },
    });
    expect(r.statusCode).toBe(200);
    const t = await app({ demoGuest: { perIpHour: 5, max: 1_000_000 } });
    const d = await demoLogin(t, newIp(), guestId);
    expect(d.statusCode).toBe(401);
    expect(errorCode(d)).toBe('UNAUTHORIZED');
  });

  it('answers DEMO_FULL at the cap, also for concurrent requests', async () => {
    const probe = await app({});
    const n = await probe.db.account.count({ where: { isDemo: true } });
    const t = await app({ nodeEnv: 'production', demoGuest: { perIpHour: 100, max: n + 2 } });
    const ip = newIp();
    const rs = await Promise.all([0, 1, 2, 3, 4].map(() => demoLogin(t, ip)));
    const codes = rs.map((r) => r.statusCode).sort();
    expect(codes).toEqual([200, 200, 503, 503, 503]);
    const full = rs.find((r) => r.statusCode === 503) as LightMyRequestResponse;
    expect(errorCode(full)).toBe('DEMO_FULL');
    expect(await t.db.account.count({ where: { isDemo: true } })).toBe(n + 2);
    // a known demo player still logs in when the demo is full
    const ok = rs.find((r) => r.statusCode === 200) as LightMyRequestResponse;
    expect((await demoLogin(t, ip, ok.json<Tokens>().guestId)).statusCode).toBe(200);
  });

  it('does not spend the IP quota on DEMO_FULL; counts IPv6 per /64', async () => {
    const probe = await app({});
    const n = await probe.db.account.count({ where: { isDemo: true } });
    expect(n).toBeGreaterThan(0);
    const full = await app({ nodeEnv: 'production', demoGuest: { perIpHour: 1, max: n } });
    const ip = newIp();
    for (let i = 0; i < 3; i++) expect(errorCode(await demoLogin(full, ip))).toBe('DEMO_FULL');

    const t = await app({ nodeEnv: 'production', demoGuest: { perIpHour: 1, max: 1_000_000 } });
    expect((await demoLogin(t, '2001:db8:1:2::1')).statusCode).toBe(200);
    const rotated = await demoLogin(t, '2001:db8:1:2:abcd::99');
    expect(rotated.statusCode).toBe(429);
    expect((await demoLogin(t, '2001:db8:1:3::1')).statusCode).toBe(200);
  });
});

describe('admin demo purge', () => {
  function purge(t: TestApp, payload?: object): Promise<LightMyRequestResponse> {
    return t.app.inject({
      method: 'POST',
      url: '/v1/admin/demo/purge',
      headers: { 'x-admin-token': ADMIN },
      ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
    });
  }

  it('needs the admin token, dry-runs by default, then deletes inactive demo accounts', async () => {
    const t = await app({ adminToken: ADMIN, demoGuest: { perIpHour: 100, max: 1_000_000 } });
    const ip = newIp();
    const idle = (await demoLogin(t, ip)).json<Tokens>();
    const active = (await demoLogin(t, ip)).json<Tokens>();
    const plain = await t.db.account.create({
      data: { displayName: 'plain', guestId: randomUUID() },
    });
    const items = await t.db.item.findMany({ where: { ownerPlayerId: idle.accountId } });
    const lb = t.app.rune.leaderboards;
    await lb.recordLevel(idle.accountId, 1, t.clock.t);
    await lb.recordMvpKill(idle.accountId, 'demo_test_mvp', 30, t.clock.t);
    const mvpKey = lb.key({ kind: 'mvp', mvpId: 'demo_test_mvp' }, lb.week(t.clock.t));
    expect(await t.redis.zscore(mvpKey, idle.accountId)).not.toBeNull();
    expect(items.length).toBeGreaterThan(0);

    const noToken = await t.app.inject({ method: 'POST', url: '/v1/admin/demo/purge' });
    expect(noToken.statusCode).toBe(401);

    t.clock.advance(15 * 86400);
    // the active player refreshed its tokens today
    const ref = await t.app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      remoteAddress: ip,
      payload: { refreshToken: active.refreshToken },
    });
    expect(ref.statusCode).toBe(200);

    const dry = await purge(t);
    expect(dry.statusCode).toBe(200);
    const d = dry.json<{ dryRun: boolean; candidates: number; purged: number }>();
    expect(d.dryRun).toBe(true);
    expect(d.candidates).toBeGreaterThanOrEqual(1);
    expect(d.purged).toBe(0);
    expect(await t.db.account.count({ where: { id: idle.accountId } })).toBe(1);

    // nothing is inactive for 30 days yet
    const strict = await purge(t, { inactiveDays: 30, dryRun: false });
    expect(strict.json<{ purged: number }>().purged).toBe(0);

    const real = await purge(t, { inactiveDays: 14, dryRun: false, limit: 5000 });
    expect(real.statusCode, real.body).toBe(200);
    expect(real.json<{ purged: number }>().purged).toBeGreaterThanOrEqual(1);
    expect(await t.db.account.count({ where: { id: idle.accountId } })).toBe(0);
    expect(await t.db.player.count({ where: { accountId: idle.accountId } })).toBe(0);
    expect(await t.db.account.count({ where: { id: active.accountId } })).toBe(1);
    expect(await t.db.account.count({ where: { id: plain.id } })).toBe(1);
    // gone from the boards, past MVP weeks included
    expect(await t.redis.zscore(mvpKey, idle.accountId)).toBeNull();
    expect(await t.redis.zscore(lb.key({ kind: 'level' }), idle.accountId)).toBeNull();

    // items destroyed through the inventory service: one audit row each
    const audit = await t.db.itemAudit.findMany({
      where: { fromPlayer: idle.accountId, action: 'destroy', reason: 'demo_purge' },
    });
    expect(audit.map((a) => a.itemId).sort()).toEqual(items.map((i) => i.id).sort());

    // the purged player's refresh token is gone with the account
    const dead = await t.app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      remoteAddress: ip,
      payload: { refreshToken: idle.refreshToken },
    });
    expect(dead.statusCode).toBe(401);

    const bad = await purge(t, { inactiveDays: 0 });
    expect(bad.statusCode).toBe(400);
    await t.db.account.delete({ where: { id: plain.id } });
  });
});
