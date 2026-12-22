// M13 economy_daily (ARCHITECTURE 7): every gold change of settle, refine, respec, guild
// creation and a market sale lands in economy_gold_ledger (per account the ledger sum equals
// the change of players.gold); the job reports a finished Asia/Taipei day after 00:05 under
// a Redis lock, reruns do not duplicate, the admin routes list and recompute the same row.
// This file's clock runs in 2031 so other files' rows never share its report day.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EconomyDaily } from '../../src/jobs/economyDaily.js';
import {
  computeEconomyDay,
  taipeiDayStartOf,
  type EconomyDay,
} from '../../src/services/economy.js';
import { taipeiDay } from '../../src/services/party.js';
import { boostParty, grant } from './fixtures.js';
import { call, createTestApp, guest, type Session, type TestApp } from './helpers.js';

const ADMIN = 'economy-admin-token-0123456789';
const DAY = '2031-03-10';
let t: TestApp;

beforeAll(async () => {
  t = await createTestApp({ adminToken: ADMIN });
  t.clock.t = taipeiDayStartOf(DAY) + 9 * 3600_000; // 09:00 Taipei
});
afterAll(async () => {
  await t.close();
});

async function ok(s: Session, url: string, body?: unknown): Promise<Record<string, unknown>> {
  const r = await call(t, s, 'POST', url, body);
  expect(r.statusCode, r.body).toBe(200);
  return r.json<Record<string, unknown>>();
}
async function gold(id: string): Promise<bigint> {
  return (await t.db.player.findUniqueOrThrow({ where: { accountId: id } })).gold;
}
async function ledgerNet(id: string): Promise<bigint> {
  const rows = await t.db.economyGoldLedger.findMany({ where: { accountId: id } });
  return rows.reduce((s, r) => s + r.goldIn - r.goldOut, 0n);
}
async function trader(goldAmount: number): Promise<Session> {
  const s = await guest(t);
  await boostParty(t, s.accountId, 20);
  await t.db.account.update({ where: { id: s.accountId }, data: { playSeconds: 10 * 3600 } });
  await grant(t, s.accountId, { gold: goldAmount });
  return s;
}
function admin(method: 'GET' | 'POST', url: string, payload?: Record<string, unknown>) {
  return t.app.inject({
    method,
    url,
    headers: { 'x-admin-token': ADMIN },
    ...(payload === undefined ? {} : { payload }),
  });
}

describe('economy ledger and economy_daily', () => {
  let a: Session;
  let b: Session;
  let start: { a: bigint; b: bigint };
  let price = 0;

  it('records every gold change per source (ledger sum = gold change)', async () => {
    a = await trader(200_000);
    b = await trader(200_000);
    start = { a: await gold(a.accountId), b: await gold(b.accountId) };

    // settle (faucet)
    t.clock.advance(3600);
    await ok(a, '/v1/idle/settle');
    await ok(b, '/v1/idle/settle');

    // refine (sink)
    const ore = t.game.data.loot.materialId;
    const [sword] = await grant(t, a.accountId, {
      items: [{ baseId: 'sword_20', rarity: 'rare', ilvl: 20 }],
      materials: { [ore]: 50 },
    });
    await ok(a, '/v1/items/refine', { itemId: sword, guard: false });

    // respec: the first of the day is free, the second costs gold
    const ch = await t.db.character.findFirstOrThrow({
      where: { playerId: a.accountId },
      orderBy: { slot: 'asc' },
    });
    await ok(a, '/v1/party/stats', { action: 'reset', characterId: ch.id });
    await ok(a, '/v1/party/stats', { action: 'auto', characterId: ch.id });
    const paid = await ok(a, '/v1/party/stats', { action: 'reset', characterId: ch.id });
    expect(paid['feeGold']).toBeGreaterThan(0);

    // guild creation (sink)
    await ok(b, '/v1/guilds', { name: `econ${String(Date.now() % 100000)}` });

    // market sale: transfer buyer -> seller, fee burned
    const [item] = await grant(t, a.accountId, {
      items: [{ baseId: 'sword_20', rarity: 'magic', ilvl: 20 }],
    });
    const quote = await call(t, a, 'GET', `/v1/market/quote?kind=item&itemId=${item ?? ''}`);
    expect(quote.statusCode, quote.body).toBe(200);
    price = quote.json<{ minPrice: number }>().minPrice + 100;
    const listed = await ok(a, '/v1/market/list', { kind: 'item', itemId: item, price });
    const listing = listed['listing'] as { id: string; fee: number };
    await ok(b, '/v1/market/buy', { listingId: listing.id });

    for (const s of [a, b]) {
      const before = s === a ? start.a : start.b;
      expect(await ledgerNet(s.accountId)).toBe((await gold(s.accountId)) - before);
    }
    const sources = await t.db.economyGoldLedger.findMany({ where: { accountId: a.accountId } });
    expect(sources.map((r) => r.source).sort()).toEqual(
      ['market_fee', 'market_sale', 'refine', 'respec_stats', 'settle'].sort(),
    );
  });

  it('reports the day after 00:05 Taipei, once, under a Redis lock', async () => {
    const job = t.app.rune.economyDaily;
    // 00:02 the next day: not yet due
    t.clock.t = taipeiDayStartOf(DAY) + 86_400_000 + 2 * 60_000;
    expect(EconomyDaily.dueDays(t.clock.t)).not.toContain(DAY);
    // another instance holds the lock
    const lockKey = `${t.app.rune.keyPrefix}job:economy-daily`;
    t.clock.advance(5 * 60);
    expect(EconomyDaily.dueDays(t.clock.t).at(-1)).toBe(DAY);
    await t.redis.set(lockKey, 'other', 'PX', 60_000);
    expect(await job.tick()).toEqual({ ran: false, computed: [] });
    await t.redis.del(lockKey);

    const first = await job.tick();
    expect(first.ran).toBe(true);
    expect(first.computed).toContain(DAY);
    expect(await t.redis.get(lockKey)).toBeNull();
    // rerun: nothing left to compute
    expect((await job.tick()).computed).toEqual([]);
    expect(await t.db.economyDaily.count({ where: { day: new Date(`${DAY}T00:00:00Z`) } })).toBe(1);

    const res = await admin('GET', `/v1/admin/economy/daily?from=${DAY}&to=${DAY}`);
    expect(res.statusCode, res.body).toBe(200);
    const [r] = res.json<{ days: EconomyDay[] }>().days;
    if (r === undefined) throw new Error('no report');
    const src = r.goldBySource;
    const fee = src['market_fee']?.out ?? 0;
    expect(fee).toBeGreaterThan(0);
    expect(src['market_buy']?.out).toBe(price);
    expect(src['market_sale']?.in).toBe(price);
    expect(r.marketSales).toBe(1);
    expect(r.marketVolume).toBe(price);
    expect(r.marketFees).toBe(fee);
    expect(src['guild_create']?.out).toBe(t.game.data.online.guild.createCostGold);
    expect(src['refine']?.out ?? 0).toBeGreaterThan(0);
    expect(src['settle']?.events).toBe(2);
    expect(r.activePlayers).toBe(2);
    expect(r.newAccounts).toBe(2);
    // transfers excluded: created = settle in, destroyed = every sink
    expect(r.goldCreated).toBe(src['settle']?.in ?? 0);
    expect(r.goldDestroyed).toBe(
      fee +
        (src['guild_create']?.out ?? 0) +
        (src['refine']?.out ?? 0) +
        (src['respec_stats']?.out ?? 0),
    );
    // item_audit.at is the database clock (real time), not this file's clock: the swords
    // granted above are creations of today's real Taipei day
    const real = await computeEconomyDay(t.db, taipeiDay(Date.now()), Date.now());
    expect(real.itemsCreated['rare'] ?? 0).toBeGreaterThanOrEqual(1);
    expect(real.itemsCreated['magic'] ?? 0).toBeGreaterThanOrEqual(1);

    // admin recompute gives the same numbers
    t.clock.advance(60);
    const again = await admin('POST', '/v1/admin/economy/daily/run', { day: DAY });
    expect(again.statusCode, again.body).toBe(200);
    const re = again.json<{ day: EconomyDay }>().day;
    expect({ ...re, computedAt: 0 }).toEqual({ ...r, computedAt: 0 });
    expect(re.computedAt).toBeGreaterThan(r.computedAt);
  });

  it('admin routes validate input and need the token', async () => {
    expect((await admin('GET', '/v1/admin/economy/daily?from=2031-13-01')).statusCode).toBe(400);
    expect(
      (await admin('GET', '/v1/admin/economy/daily?from=2029-01-01&to=2031-03-10')).statusCode,
    ).toBe(400);
    expect(
      (await admin('POST', '/v1/admin/economy/daily/run', { day: '2099-01-01' })).statusCode,
    ).toBe(400);
    // today is not finished: a partial report would never be recomputed
    expect(
      (await admin('POST', '/v1/admin/economy/daily/run', { day: taipeiDay(t.clock.t) }))
        .statusCode,
    ).toBe(400);
    const noToken = await t.app.inject({ method: 'GET', url: '/v1/admin/economy/daily' });
    expect(noToken.statusCode).toBe(401);
  });
});
