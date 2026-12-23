// jobs/idempotencyCleanup.ts: keys older than 24 h are deleted, newer ones stay; the Redis
// lock lets one server run it per period.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cleanupIdempotencyKeys,
  runIdempotencyCleanup,
} from '../../src/jobs/idempotencyCleanup.js';
import { cleanupNotices } from '../../src/services/notices.js';
import { call, createTestApp, guest, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
  // a clock far before the other test files' (2027) so only this file's keys are old
  t.clock.t = Date.UTC(2020, 0, 1);
});
afterAll(async () => {
  await t.close();
});

const count = (accountId: string): Promise<number> =>
  t.db.idempotencyKey.count({ where: { accountId } });

describe('idempotency key cleanup', () => {
  it('deletes keys older than 24 h and keeps newer ones', async () => {
    const s = await guest(t);
    const oldKey = randomUUID();
    t.clock.advance(60);
    expect((await call(t, s, 'POST', '/v1/idle/settle', undefined, oldKey)).statusCode).toBe(200);
    t.clock.advance(23 * 3600);
    expect((await call(t, s, 'POST', '/v1/idle/settle')).statusCode).toBe(200);
    expect(await count(s.accountId)).toBe(2);

    // exactly 24 h old is still kept (strictly older is deleted)
    t.clock.advance(3600);
    expect(await cleanupIdempotencyKeys(t.db, t.clock.t)).toBe(0);
    t.clock.advance(1);
    expect(await cleanupIdempotencyKeys(t.db, t.clock.t)).toBe(1);
    expect(await count(s.accountId)).toBe(1);
    const left = await t.db.idempotencyKey.findMany({ where: { accountId: s.accountId } });
    expect(left.map((k) => k.key)).not.toContain(oldKey);
  });

  it('runs once per period across servers (Redis lock)', async () => {
    await t.redis.del('job:idempotency-cleanup');
    t.clock.advance(48 * 3600);
    expect(await runIdempotencyCleanup(t.db, t.redis, t.clock.t)).toBeGreaterThanOrEqual(0);
    expect(await runIdempotencyCleanup(t.db, t.redis, t.clock.t)).toBeNull();
    await t.redis.del('job:idempotency-cleanup');
  });
});

describe('notice retention', () => {
  it('drops acknowledged notices after 30 days and unread ones after 90', async () => {
    const s = await guest(t);
    const now = t.clock.t;
    const day = 24 * 3600 * 1000;
    const make = (ageDays: number, acked: boolean) => ({
      id: randomUUID(),
      playerId: s.accountId,
      kind: 'market_sold',
      data: {},
      createdAt: new Date(now - ageDays * day),
      ackedAt: acked ? new Date(now - ageDays * day) : null,
    });
    const rows = [make(31, true), make(29, true), make(91, false), make(89, false)];
    await t.db.notice.createMany({ data: rows });
    expect(await cleanupNotices(t.db, now)).toBe(2);
    const left = await t.db.notice.findMany({ where: { playerId: s.accountId } });
    expect(left.map((n) => n.id).sort()).toEqual([rows[1]?.id, rows[3]?.id].sort());
  });
});
