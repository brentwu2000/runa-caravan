// Dev clock (DEV_CLOCK_OFFSET_MS / POST /v1/admin/dev/clock): moving the server clock crosses
// a Taipei midnight (shop daily limit) and a Monday week rollover (guild boss settlement,
// reward notice, fresh pool, empty weekly board) end to end; refused in production.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { DevClock } from '../../src/devClock.js';
import { boostParty, grant } from './fixtures.js';
import { call, createTestApp, errorCode, guest, type Session, type TestApp } from './helpers.js';

const ADMIN = 'a'.repeat(32);
let t: TestApp;

beforeAll(async () => {
  t = await createTestApp({ devClock: true, adminToken: ADMIN });
});
afterAll(async () => {
  await t.close();
});

async function advance(sec: number, runJobs = false) {
  const res = await t.app.inject({
    method: 'POST',
    url: '/v1/admin/dev/clock',
    headers: { 'x-admin-token': ADMIN },
    payload: { advanceSec: sec, runJobs },
  });
  expect(res.statusCode, res.body).toBe(200);
  return res.json<{
    offsetMs: number;
    serverTime: number;
    jobs: { guildBossWeekly: { settled: { guildId: string; paid: string[] }[] } } | null;
  }>();
}

async function ok<T>(s: Session, method: 'GET' | 'POST', url: string, body?: unknown): Promise<T> {
  const r = await call(t, s, method, url, body);
  expect(r.statusCode, `${url} ${r.body}`).toBe(200);
  return r.json<T>();
}

describe('dev clock', () => {
  it('moves forward only and needs the admin token', async () => {
    const before = await advance(0);
    const after = await advance(60);
    expect(after.offsetMs - before.offsetMs).toBe(60_000);
    expect(after.serverTime - before.serverTime).toBe(60_000);
    const back = await t.app.inject({
      method: 'POST',
      url: '/v1/admin/dev/clock',
      headers: { 'x-admin-token': ADMIN },
      payload: { advanceSec: -1 },
    });
    expect(back.statusCode).toBe(400);
    const anon = await t.app.inject({ method: 'POST', url: '/v1/admin/dev/clock', payload: {} });
    expect(anon.statusCode).toBe(401);
  });

  it('crosses a Taipei midnight: the shop daily limit resets', async () => {
    const s = await guest(t);
    const o = t.game.data.online.shop.items.find((i) => i.id === 'cardTongs');
    if (o === undefined) throw new Error('no offer');
    await grant(t, s.accountId, { gold: o.price * (o.dailyLimit + 1) });
    await ok(s, 'POST', '/v1/shop/buy', { itemId: 'cardTongs', quantity: o.dailyLimit });
    const over = await call(t, s, 'POST', '/v1/shop/buy', { itemId: 'cardTongs', quantity: 1 });
    expect(errorCode(over)).toBe('SHOP_DAILY_LIMIT');
    const day0 = (await ok<{ day: string }>(s, 'GET', '/v1/shop')).day;
    await advance(24 * 3600);
    expect((await ok<{ day: string }>(s, 'GET', '/v1/shop')).day).not.toBe(day0);
    await ok(s, 'POST', '/v1/shop/buy', { itemId: 'cardTongs', quantity: 1 });
  });

  it('crosses a Monday: the guild boss week settles, notifies and starts fresh', async () => {
    const leader = await guest(t);
    await boostParty(t, leader.accountId, 40);
    await grant(t, leader.accountId, { gold: 50_000 });
    const g = await ok<{ guild: { id: string } }>(leader, 'POST', '/v1/guilds', {
      name: `D${randomUUID().slice(0, 6)}`,
    });
    const url = `/v1/guilds/${g.guild.id}/boss`;
    const hit = await ok<{ pool: { week: string } }>(leader, 'POST', `${url}/attack`);
    const week = hit.pool.week;
    const st = await ok<{ weekResetsAt: number }>(leader, 'GET', url);
    const now = (await advance(0)).serverTime;
    const r = await advance(Math.ceil((st.weekResetsAt - now) / 1000) + 60, true);
    expect(r.jobs?.guildBossWeekly.settled.find((x) => x.guildId === g.guild.id)?.paid).toEqual([
      leader.accountId,
    ]);
    const after = await ok<{ pool: { week: string; totalDamage: number }; lastReward: unknown }>(
      leader,
      'GET',
      url,
    );
    expect(after.pool.week).not.toBe(week);
    expect(after.pool.totalDamage).toBe(0);
    expect(after.lastReward).toMatchObject({ week });
    const me = await ok<{ notices: { kind: string; data: { week: string; rank: number } }[] }>(
      leader,
      'GET',
      '/v1/me',
    );
    expect(me.notices.find((n) => n.kind === 'guild_boss_weekly')?.data).toMatchObject({
      week,
      rank: 1,
    });
    const board = await ok<{ week: string; entries: { guildId: string }[] }>(
      leader,
      'GET',
      '/v1/leaderboards/guildboss',
    );
    expect(board.week).toBe(after.pool.week);
    expect(board.entries.map((e) => e.guildId)).not.toContain(g.guild.id);
    const old = await ok<{ entries: { guildId: string }[] }>(
      leader,
      'GET',
      `/v1/leaderboards/guildboss?week=${week}`,
    );
    expect(old.entries.map((e) => e.guildId)).toContain(g.guild.id);
  });

  it('is refused in production', async () => {
    await expect(
      buildApp({
        nodeEnv: 'production',
        jwtSecret: 's'.repeat(32),
        db: t.db,
        redis: t.redis,
        game: t.game,
        devClock: new DevClock(0),
      }),
    ).rejects.toThrow(/not allowed in production/);
  });
});
