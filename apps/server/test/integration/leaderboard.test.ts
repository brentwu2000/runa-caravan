// GDD 15.2 leaderboards: ordering (value, then earlier achiever), own rank, the settle hook,
// weekly MVP boards that reset on Monday 00:00 Asia/Taipei.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, createTestApp, errorCode, guest, type TestApp } from './helpers.js';

interface Board {
  board: string;
  week: string | null;
  entries: { rank: number; accountId: string; value: number; achievedAt: number }[];
  me: { rank: number; value: number } | null;
}

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t.close();
});

describe('leaderboards (GDD 15.2)', () => {
  it('level board: higher level first, ties by who got there first; own rank', async () => {
    const [p, q, r, s] = await Promise.all([guest(t), guest(t), guest(t), guest(t)]);
    const lb = t.app.rune.leaderboards;
    const t0 = t.clock.t;
    await lb.recordLevel(q.accountId, 20, t0);
    await lb.recordLevel(p.accountId, 20, t0 - 60_000); // earlier: ranks above q
    await lb.recordLevel(r.accountId, 25, t0);
    // a later record of the same level does not move the achievement time
    await lb.recordLevel(p.accountId, 20, t0 + 3600_000);
    // nor does a lower one
    await lb.recordLevel(r.accountId, 5, t0);

    const res = await call(t, q, 'GET', '/v1/leaderboards/level');
    expect(res.statusCode, res.body).toBe(200);
    const b = res.json<Board>();
    expect(b.week).toBeNull();
    expect(b.entries.map((e) => [e.accountId, e.value])).toEqual([
      [r.accountId, 25],
      [p.accountId, 20],
      [q.accountId, 20],
    ]);
    expect(b.entries[1]?.achievedAt).toBe(t0 - 60_000);
    expect(b.me).toMatchObject({ rank: 3, value: 20 });

    // the settle hook adds the caller
    t.clock.advance(60);
    const settled = await call(t, s, 'POST', '/v1/idle/settle', {});
    expect(settled.statusCode).toBe(200);
    const level = settled.json<{ state: { level: number } }>().state.level;
    const after = (await call(t, s, 'GET', '/v1/leaderboards/level')).json<Board>();
    expect(after.me).toMatchObject({ value: level, achievedAt: t.clock.t });
    expect(after.entries.find((e) => e.accountId === s.accountId)?.value).toBe(level);

    const list = (await call(t, s, 'GET', '/v1/leaderboards')).json<{ boards: string[] }>();
    expect(list.boards).toEqual([
      'level',
      'cards',
      'mvp/great_mochi',
      'mvp/ancient_mossking',
      'mvp/sand_whale_saha',
      'mvp/abyssal_angler',
      'mvp/nameless_codex',
      'mvp/hrimthurs_king',
    ]);
    expect(errorCode(await call(t, s, 'GET', '/v1/leaderboards/gold'))).toBe(
      'LEADERBOARD_NOT_FOUND',
    );
    expect(errorCode(await call(t, s, 'GET', '/v1/leaderboards/mvp/mochi_strawberry'))).toBe(
      'LEADERBOARD_NOT_FOUND',
    );
  });

  it('MVP fastest kill: faster first, keeps the best time, resets Monday 00:00 Taipei', async () => {
    const [p, q] = await Promise.all([guest(t), guest(t)]);
    const lb = t.app.rune.leaderboards;
    // 2027-01-01 (Fri) 00:00 UTC + earlier advances: ISO week 2026-W53 in Taipei
    const now = t.clock.t;
    await lb.recordMvpKill(p.accountId, 'great_mochi', 80.5, now);
    await lb.recordMvpKill(q.accountId, 'great_mochi', 60.25, now);
    await lb.recordMvpKill(q.accountId, 'great_mochi', 90, now); // slower: ignored
    const b = (await call(t, p, 'GET', '/v1/leaderboards/mvp/great_mochi')).json<Board>();
    expect(b.week).toBe('2026-W53');
    expect(b.entries.map((e) => [e.accountId, e.value])).toEqual([
      [q.accountId, 60.25],
      [p.accountId, 80.5],
    ]);
    expect(b.me).toMatchObject({ rank: 2, value: 80.5 });

    // Monday 2027-01-04 00:00 Asia/Taipei = 2027-01-03 16:00 UTC
    t.clock.t = Date.UTC(2027, 0, 3, 16, 0, 0);
    const fresh = (await call(t, p, 'GET', '/v1/leaderboards/mvp/great_mochi')).json<Board>();
    expect(fresh).toMatchObject({ week: '2027-W01', entries: [], me: null });
    const old = (
      await call(t, p, 'GET', '/v1/leaderboards/mvp/great_mochi?week=2026-W53')
    ).json<Board>();
    expect(old.entries).toHaveLength(2);
    // weekly keys expire
    const ttl = await t.redis.ttl(lb.key({ kind: 'mvp', mvpId: 'great_mochi' }, '2026-W53'));
    expect(ttl).toBeGreaterThan(4 * 7 * 86400);
  });
});
