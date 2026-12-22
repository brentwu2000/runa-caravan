// Timestamps are UTC instants whatever the server's / database's time zone: the pg adapter
// assumes a UTC session (db/client.ts pins it), so Prisma-written values, @default(now())
// and raw now() agree, and lastSettledAt round-trips exactly.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, createTestApp, guest, type TestApp } from './helpers.js';

let t: TestApp;

beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t.close();
});

async function epochMs(sql: string, id: string): Promise<number> {
  const rows = await t.db.$queryRawUnsafe<{ ms: number }[]>(sql, id);
  return Number(rows[0]?.ms);
}

describe('timestamps', () => {
  it('runs every session in UTC and agrees with the database clock', async () => {
    const tz = await t.db.$queryRaw<{ TimeZone: string }[]>`show timezone`;
    expect(tz[0]?.TimeZone).toBe('UTC');
    const rows = await t.db.$queryRaw<{ now: Date }[]>`select now() as now`;
    expect(Math.abs((rows[0]?.now.getTime() ?? 0) - Date.now())).toBeLessThan(5000);
  });

  it('stores Prisma-written instants as the same instant raw SQL sees', async () => {
    const at = new Date();
    const msg = await t.db.chatMessage.create({
      data: { id: randomUUID(), channel: 'system', senderId: null, text: 'tz probe', at },
    });
    const ms = await epochMs(
      'select (extract(epoch from at) * 1000)::float8 as ms from chat_messages where id = $1::uuid',
      msg.id,
    );
    expect(ms).toBe(at.getTime());
    // and it lies within seconds of the database's now()
    const lag = await epochMs(
      'select (extract(epoch from now() - at) * 1000)::float8 as ms from chat_messages where id = $1::uuid',
      msg.id,
    );
    expect(Math.abs(lag)).toBeLessThan(5000);
    await t.db.chatMessage.delete({ where: { id: msg.id } });
  });

  it('@default(now()) from Prisma and from the database column default agree', async () => {
    const viaPrisma = await t.db.account.create({ data: { displayName: 'tz probe a' } });
    const id = randomUUID();
    await t.db
      .$executeRaw`insert into accounts (id, display_name) values (${id}::uuid, 'tz probe b')`;
    const viaDb = await t.db.account.findUniqueOrThrow({ where: { id } });
    expect(Math.abs(viaPrisma.createdAt.getTime() - Date.now())).toBeLessThan(5000);
    expect(Math.abs(viaDb.createdAt.getTime() - Date.now())).toBeLessThan(5000);
    await t.db.account.deleteMany({ where: { id: { in: [viaPrisma.id, id] } } });
  });

  it('lastSettledAt round-trips exactly', async () => {
    const s = await guest(t);
    // lastSettledAt is written from the (test) clock and read back unchanged
    const p = await t.db.player.findUniqueOrThrow({ where: { accountId: s.accountId } });
    expect(p.lastSettledAt.getTime()).toBe(t.clock.t);
    const raw = await epochMs(
      'select (extract(epoch from last_settled_at) * 1000)::float8 as ms from players where account_id = $1::uuid',
      s.accountId,
    );
    expect(raw).toBe(t.clock.t);
    t.clock.advance(60);
    const res = await call(t, s, 'POST', '/v1/idle/settle', {});
    expect(res.statusCode, res.body).toBe(200);
    const after = await t.db.player.findUniqueOrThrow({ where: { accountId: s.accountId } });
    expect(after.lastSettledAt.getTime()).toBe(t.clock.t);
  });
});
