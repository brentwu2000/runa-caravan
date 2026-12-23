// M13 NPC shop (旅團雜貨商): GET /v1/shop and POST /v1/shop/buy. Gold sink with a per-account
// daily limit (Asia/Taipei day) kept under the players row lock; gold ledger source 'shop'.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { grant } from './fixtures.js';
import { call, createTestApp, errorCode, guest, type Session, type TestApp } from './helpers.js';

interface Entry {
  id: string;
  price: number;
  dailyLimit: number;
  boughtToday: number;
  remaining: number;
}
interface Catalogue {
  day: string;
  items: Entry[];
}
interface Buy {
  stateVersion: number;
  gold: number;
  materials: Record<string, number>;
  itemId: string;
  quantity: number;
  costGold: number;
  remaining: number;
}

let t: TestApp;

beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t.close();
});

async function catalogue(s: Session): Promise<Catalogue> {
  const res = await call(t, s, 'GET', '/v1/shop');
  expect(res.statusCode, res.body).toBe(200);
  return res.json<Catalogue>();
}

function offer(id: string): { price: number; dailyLimit: number } {
  const o = t.game.data.online.shop.items.find((i) => i.id === id);
  if (o === undefined) throw new Error(`no offer ${id}`);
  return o;
}

async function gold(s: Session): Promise<number> {
  const res = await call(t, s, 'GET', '/v1/me');
  return res.json<{ player: { gold: number } }>().player.gold;
}

describe('GET /v1/shop', () => {
  it("lists every offer with today's remaining count", async () => {
    const s = await guest(t);
    const c = await catalogue(s);
    expect(c.day).toBe('2027-01-01');
    expect(c.items.map((i) => i.id)).toEqual(t.game.data.online.shop.items.map((i) => i.id));
    for (const e of c.items) {
      expect(e.boughtToday).toBe(0);
      expect(e.remaining).toBe(e.dailyLimit);
    }
  });
});

describe('POST /v1/shop/buy', () => {
  it('charges gold, adds the material, records ledger and purchase rows', async () => {
    const s = await guest(t);
    const scroll = offer('identifyScroll');
    await grant(t, s.accountId, { gold: scroll.price * 3 + 7 });
    const g0 = await gold(s);
    const res = await call(t, s, 'POST', '/v1/shop/buy', { itemId: 'identifyScroll', quantity: 3 });
    expect(res.statusCode, res.body).toBe(200);
    const b = res.json<Buy>();
    expect(b).toMatchObject({
      itemId: 'identifyScroll',
      quantity: 3,
      costGold: scroll.price * 3,
      gold: g0 - scroll.price * 3,
      remaining: scroll.dailyLimit - 3,
    });
    expect(b.materials['identifyScroll']).toBe(3);
    const me = await call(t, s, 'GET', '/v1/me');
    expect(
      me.json<{ player: { materials: Record<string, number> } }>().player.materials,
    ).toMatchObject({ identifyScroll: 3 });
    const ledger = await t.db.economyGoldLedger.findMany({
      where: { accountId: s.accountId, source: 'shop' },
    });
    expect(ledger.map((l) => [Number(l.goldIn), Number(l.goldOut), l.events])).toEqual([
      [0, scroll.price * 3, 1],
    ]);
    const rows = await t.db.shopPurchase.findMany({ where: { playerId: s.accountId } });
    expect(rows.map((r) => [r.itemId, r.count, Number(r.gold)])).toEqual([
      ['identifyScroll', 3, scroll.price * 3],
    ]);
    const c = await catalogue(s);
    expect(c.items.find((i) => i.id === 'identifyScroll')).toMatchObject({
      boughtToday: 3,
      remaining: scroll.dailyLimit - 3,
    });
  });

  it('refuses without enough gold, unknown items and bad quantities (nothing charged)', async () => {
    const s = await guest(t);
    const guard = offer('guardStone');
    await grant(t, s.accountId, { gold: guard.price - 1 });
    const g0 = await gold(s);
    const poor = await call(t, s, 'POST', '/v1/shop/buy', { itemId: 'guardStone', quantity: 1 });
    expect(poor.statusCode).toBe(409);
    expect(errorCode(poor)).toBe('NOT_ENOUGH_GOLD');
    const unknown = await call(t, s, 'POST', '/v1/shop/buy', { itemId: 'refine_ore', quantity: 1 });
    expect(unknown.statusCode).toBe(400);
    expect(errorCode(unknown)).toBe('UNKNOWN_SHOP_ITEM');
    const zero = await call(t, s, 'POST', '/v1/shop/buy', { itemId: 'guardStone', quantity: 0 });
    expect(zero.statusCode).toBe(400);
    expect(errorCode(zero)).toBe('VALIDATION_ERROR');
    expect(await gold(s)).toBe(g0);
    expect((await catalogue(s)).items.find((i) => i.id === 'guardStone')?.boughtToday).toBe(0);
  });

  it('enforces the daily limit, which resets at 00:00 Asia/Taipei', async () => {
    const s = await guest(t);
    const tongs = offer('cardTongs');
    await grant(t, s.accountId, { gold: tongs.price * (tongs.dailyLimit + 2) });
    const body = { itemId: 'cardTongs', quantity: tongs.dailyLimit };
    expect((await call(t, s, 'POST', '/v1/shop/buy', body)).statusCode).toBe(200);
    const over = await call(t, s, 'POST', '/v1/shop/buy', { itemId: 'cardTongs', quantity: 1 });
    expect(over.statusCode).toBe(409);
    expect(errorCode(over)).toBe('SHOP_DAILY_LIMIT');
    // 2027-01-01 08:00 Taipei + 16 h = next Taipei day
    t.clock.advance(16 * 3600);
    const c = await catalogue(s);
    expect(c.day).toBe('2027-01-02');
    expect(c.items.find((i) => i.id === 'cardTongs')?.remaining).toBe(tongs.dailyLimit);
    const next = await call(t, s, 'POST', '/v1/shop/buy', { itemId: 'cardTongs', quantity: 1 });
    expect(next.statusCode, next.body).toBe(200);
  });

  it('concurrent purchases never pass the daily limit', async () => {
    const s = await guest(t);
    const guard = offer('guardStone');
    const tries = guard.dailyLimit + 3;
    await grant(t, s.accountId, { gold: guard.price * tries });
    const g0 = await gold(s);
    const results = await Promise.all(
      Array.from({ length: tries }, () =>
        call(t, s, 'POST', '/v1/shop/buy', { itemId: 'guardStone', quantity: 1 }),
      ),
    );
    const ok = results.filter((r) => r.statusCode === 200);
    expect(ok).toHaveLength(guard.dailyLimit);
    for (const r of results.filter((x) => x.statusCode !== 200)) {
      expect(errorCode(r)).toBe('SHOP_DAILY_LIMIT');
    }
    expect(await gold(s)).toBe(g0 - guard.price * guard.dailyLimit);
    const me = await call(t, s, 'GET', '/v1/me');
    expect(
      me.json<{ player: { materials: Record<string, number> } }>().player.materials['guardStone'],
    ).toBe(guard.dailyLimit);
  });

  it('replays by Idempotency-Key without charging twice', async () => {
    const s = await guest(t);
    const crystal = offer('soulCrystal');
    await grant(t, s.accountId, { gold: crystal.price * 4 });
    const body = { itemId: 'soulCrystal', quantity: 2 };
    const a = await call(t, s, 'POST', '/v1/shop/buy', body, 'shop-key-0001');
    const b = await call(t, s, 'POST', '/v1/shop/buy', body, 'shop-key-0001');
    expect(a.statusCode).toBe(200);
    expect(b.statusCode).toBe(200);
    expect(b.json()).toEqual(a.json());
    expect(await gold(s)).toBe(crystal.price * 2);
    expect((await catalogue(s)).items.find((i) => i.id === 'soulCrystal')?.boughtToday).toBe(2);
  });
});
