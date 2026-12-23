// M12 marketplace (GDD 15.4): listing conditions and refused goods, escrow through
// services/inventory.ts with item_audit, concurrent buyers (one success), daily purchase
// cap under concurrency, gold conservation (total after = before - fees), expiry with the
// bag-full hold and its retry schedule (held listings never starve new expiries), idempotent
// buy replay, WS market.sold, wash trading (ceiling unchanged, pair on the review list).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withPlayerLocked } from '../../src/db/tx.js';
import { getOwnedItems, modifyItem } from '../../src/services/inventory.js';
import { boostParty, grant } from './fixtures.js';
import {
  call,
  createTestApp,
  errorCode,
  guest,
  WsClient,
  type Session,
  type TestApp,
} from './helpers.js';

let t: TestApp;
const clients: WsClient[] = [];
const ADMIN = 'market-admin-token';

interface Listing {
  id: string;
  kind: string;
  goodsId: string;
  quantity: number;
  price: number;
  fee: number;
  net: number;
  status: string;
  escrowed: boolean;
  mine: boolean;
  item: { id: string; location: string; stats: Record<string, number> } | null;
}

/** A guest that meets the listing conditions (Lv 20, 10 h played). */
async function trader(gold = 0): Promise<Session> {
  const s = await guest(t);
  await boostParty(t, s.accountId, 20);
  await t.db.account.update({ where: { id: s.accountId }, data: { playSeconds: 10 * 3600 } });
  if (gold > 0) await grant(t, s.accountId, { gold });
  return s;
}

async function post<T = Record<string, unknown>>(
  s: Session,
  url: string,
  body: unknown,
  key?: string,
): Promise<T> {
  const r = await call(t, s, 'POST', url, body, key);
  expect(r.statusCode, r.body).toBe(200);
  return r.json<T>();
}

async function get<T = Record<string, unknown>>(s: Session, url: string): Promise<T> {
  const r = await call(t, s, 'GET', url);
  expect(r.statusCode, r.body).toBe(200);
  return r.json<T>();
}

async function sword(
  s: Session,
  rarity: 'magic' | 'rare' | 'epic' | 'common' = 'rare',
  baseId = 'sword_20',
): Promise<string> {
  const [id] = await grant(t, s.accountId, { items: [{ baseId, rarity, ilvl: 20 }] });
  return id ?? '';
}

async function listItem(s: Session, itemId: string, price: number): Promise<Listing> {
  return (await post<{ listing: Listing }>(s, '/v1/market/list', { kind: 'item', itemId, price }))
    .listing;
}

/** A quote's refusal: the error code, the in-range priceError, or '' when quotable. */
async function quoteCode(s: Session, qs: string): Promise<string> {
  const r = await call(t, s, 'GET', `/v1/market/quote?${qs}`);
  if (r.statusCode !== 200) return errorCode(r);
  return r.json<{ priceError: string | null }>().priceError ?? '';
}

async function gold(id: string): Promise<number> {
  const p = await t.db.player.findUniqueOrThrow({ where: { accountId: id } });
  return Number(p.gold);
}

async function totalGold(ids: readonly string[]): Promise<number> {
  const r = await t.db.player.aggregate({
    where: { accountId: { in: [...ids] } },
    _sum: { gold: true },
  });
  return Number(r._sum.gold ?? 0n);
}

async function auditReasons(itemId: string): Promise<string[]> {
  const rows = await t.db.itemAudit.findMany({ where: { itemId }, orderBy: { id: 'asc' } });
  return rows.map((r) => `${r.action}:${r.reason}`);
}

async function setBagCapacity(accountId: string, cap: number): Promise<void> {
  await withPlayerLocked(t.db, accountId, async (tx, p) => {
    await tx.player.update({
      where: { accountId },
      data: { bagCapacity: cap, stateVersion: p.stateVersion + 1 },
    });
  });
}

async function bagCount(accountId: string): Promise<number> {
  return t.db.item.count({ where: { ownerPlayerId: accountId, location: 'inventory' } });
}

/** Makes the bag exactly full (adds one filler item to an empty bag). */
async function fillBag(accountId: string): Promise<void> {
  if ((await bagCount(accountId)) === 0) {
    await grant(t, accountId, { items: [{ baseId: 'sword_1', rarity: 'common', ilvl: 1 }] });
  }
  await setBagCapacity(accountId, await bagCount(accountId));
}

beforeAll(async () => {
  t = await createTestApp({ adminToken: ADMIN });
  await t.app.listen({ host: '127.0.0.1', port: 0 });
});
afterAll(async () => {
  for (const c of clients) await c.close();
  await t.close();
});

describe('listing', () => {
  it('needs Lv 20 and 10 h of play; settlements accumulate play time', async () => {
    const s = await guest(t);
    const item = await sword(s);
    const quoteUrl = `/v1/market/quote?kind=item&itemId=${item}&price=500`;
    let r = await call(t, s, 'POST', '/v1/market/list', { kind: 'item', itemId: item, price: 500 });
    expect(errorCode(r)).toBe('MARKET_LEVEL_TOO_LOW');
    expect(errorCode(await call(t, s, 'GET', quoteUrl))).toBe('MARKET_LEVEL_TOO_LOW');
    await boostParty(t, s.accountId, 20);
    r = await call(t, s, 'POST', '/v1/market/list', { kind: 'item', itemId: item, price: 500 });
    expect(errorCode(r)).toBe('MARKET_PLAYTIME_TOO_LOW');
    expect(errorCode(await call(t, s, 'GET', quoteUrl))).toBe('MARKET_PLAYTIME_TOO_LOW');
    t.clock.advance(3600);
    expect((await call(t, s, 'POST', '/v1/idle/settle', {})).statusCode).toBe(200);
    const acct = await t.db.account.findUniqueOrThrow({ where: { id: s.accountId } });
    expect(acct.playSeconds).toBe(3600);
    const mine = await get<{ canList: boolean; playHours: number }>(s, '/v1/market/mine');
    expect(mine).toMatchObject({ canList: false, playHours: 1 });
  });

  it('refuses soul cards, epic+, bound, equipped, common gear and guild coins', async () => {
    const s = await trader();
    await grant(t, s.accountId, {
      materials: { guildCoin: 5 },
      cards: { [[...t.game.data.cards.keys()][0] ?? '']: 1 },
    });
    const cardId = [...t.game.data.cards.keys()][0] ?? '';
    // GET /quote runs the same refusal checks with the same codes as POST /list
    const tryList = async (body: Record<string, unknown>): Promise<string> => {
      const code = errorCode(await call(t, s, 'POST', '/v1/market/list', body));
      if (body['kind'] !== 'card') {
        const { price, ...rest } = body;
        const qs = new URLSearchParams({ ...rest, price } as Record<string, string>).toString();
        expect(await quoteCode(s, qs), `quote ${qs}`).toBe(code);
      }
      return code;
    };

    expect(await tryList({ kind: 'card', goodsId: cardId, quantity: 1, price: 1000 })).toBe(
      'MARKET_GOODS_NOT_TRADABLE',
    );
    expect(await tryList({ kind: 'material', goodsId: cardId, quantity: 1, price: 1000 })).toBe(
      'MARKET_GOODS_NOT_TRADABLE',
    );
    expect(
      await tryList({ kind: 'material', goodsId: 'guildCoin', quantity: 1, price: 1000 }),
    ).toBe('MARKET_GOODS_NOT_TRADABLE');
    const epic = await sword(s, 'epic');
    expect(await tryList({ kind: 'item', itemId: epic, price: 5000 })).toBe('MARKET_ITEM_RARITY');
    const common = await sword(s, 'common');
    expect(await tryList({ kind: 'item', itemId: common, price: 5000 })).toBe('MARKET_ITEM_RARITY');
    const bound = await sword(s, 'rare');
    await withPlayerLocked(t.db, s.accountId, async (tx) => {
      const [rec] = await getOwnedItems(tx, s.accountId, [bound]);
      if (rec === undefined) throw new Error('no item');
      await modifyItem(
        tx,
        s.accountId,
        bound,
        { item: { ...rec.item, bound: true } },
        'test_fixture',
      );
    });
    expect(await tryList({ kind: 'item', itemId: bound, price: 5000 })).toBe('MARKET_ITEM_BOUND');
    const equipped = await t.db.item.findFirstOrThrow({
      where: { ownerPlayerId: s.accountId, location: 'equipped' },
    });
    expect(await tryList({ kind: 'item', itemId: equipped.id, price: 5000 })).toBe(
      'MARKET_ITEM_EQUIPPED',
    );
    const other = await trader();
    const foreign = await sword(other);
    expect(await tryList({ kind: 'item', itemId: foreign, price: 5000 })).toBe('ITEM_NOT_FOUND');
    // nothing moved: every refused item is where it was, no listing exists
    expect(await t.db.marketListing.count({ where: { sellerId: s.accountId } })).toBe(0);
    const reasons = (await t.db.itemAudit.findMany({ where: { fromPlayer: s.accountId } })).map(
      (r) => r.reason,
    );
    expect(reasons.filter((r) => r.startsWith('market'))).toEqual([]);
  });

  it('price floor (sell price) and ceiling (50x floor without sales); fee 5%', async () => {
    const s = await trader();
    const item = await sword(s, 'magic', 'bow_20');
    const q = await get<{ minPrice: number; maxPrice: number; medianUnit: number | null }>(
      s,
      `/v1/market/quote?kind=item&itemId=${item}`,
    );
    expect(q.minPrice).toBe(4 * 20);
    expect(q.maxPrice).toBe(q.minPrice * t.game.data.online.market.ceilingNoHistoryMult);
    expect(q.medianUnit).toBeNull();
    const tryPrice = async (price: number): Promise<string> =>
      errorCode(await call(t, s, 'POST', '/v1/market/list', { kind: 'item', itemId: item, price }));
    expect(await tryPrice(q.minPrice - 1)).toBe('MARKET_PRICE_TOO_LOW');
    expect(await tryPrice(q.maxPrice + 1)).toBe('MARKET_PRICE_TOO_HIGH');
    const priced = await get<{ price: number; fee: number; net: number; minPrice: number }>(
      s,
      `/v1/market/quote?kind=item&itemId=${item}&price=1001`,
    );
    expect(priced.minPrice).toBe(q.minPrice);
    const l = await listItem(s, item, 1001);
    expect(l).toMatchObject({ price: 1001, fee: 51, net: 950, status: 'active', escrowed: true });
    expect(priced).toMatchObject({ price: l.price, fee: l.fee, net: l.net });
    expect((q as Record<string, unknown>)['fee']).toBeNull();
    expect(l.item?.location).toBe('market');
    // display stats come from core (bow_20 base atk 60, unrefined)
    expect(l.item?.stats).toEqual({ atk: 60 });
    // a listed item is refused by the quote too
    const again = await call(t, s, 'GET', `/v1/market/quote?kind=item&itemId=${item}`);
    expect(errorCode(again)).toBe('ITEM_IN_MARKET');
    // stackables: fee / net for the whole lot's price
    await grant(t, s.accountId, { materials: { refine_ore: 10 } });
    const ore = await get<{ fee: number; net: number }>(
      s,
      '/v1/market/quote?kind=material&goodsId=refine_ore&quantity=10&price=333',
    );
    const ol = await post<{ listing: Listing }>(s, '/v1/market/list', {
      kind: 'material',
      goodsId: 'refine_ore',
      quantity: 10,
      price: 333,
    });
    expect(ore).toMatchObject({ fee: ol.listing.fee, net: ol.listing.net });
    const bad = await call(t, s, 'GET', `/v1/market/quote?kind=item&itemId=${item}&price=0`);
    expect(errorCode(bad)).toBe('VALIDATION_ERROR');
  });

  it('quote mirrors the price range, materials and unslotted-rune refusals of list', async () => {
    const s = await trader();
    const rune = [...t.game.data.runes.keys()][0] ?? '';
    await grant(t, s.accountId, { materials: { refine_ore: 3 }, runes: { [rune]: 2 } });
    const chars = await t.db.character.findMany({ where: { playerId: s.accountId } });
    const c0 = chars[0];
    if (c0 === undefined) throw new Error('no character');
    await t.db.character.update({ where: { id: c0.id }, data: { skillRunes: { x: [rune] } } });
    const both = async (body: Record<string, unknown>): Promise<string> => {
      const code = errorCode(await call(t, s, 'POST', '/v1/market/list', body));
      const qs = new URLSearchParams(body as Record<string, string>).toString();
      expect(await quoteCode(s, qs), qs).toBe(code);
      return code;
    };
    const ore = { kind: 'material', goodsId: 'refine_ore' };
    expect(await both({ ...ore, quantity: 4, price: 100 })).toBe('NOT_ENOUGH_MATERIALS');
    expect(await both({ kind: 'rune', goodsId: rune, quantity: 2, price: 5000 })).toBe(
      'NOT_ENOUGH_RUNES',
    );
    const floor = t.game.data.online.market.materials['refine_ore'] ?? 1;
    expect(await both({ ...ore, quantity: 3, price: 3 * floor - 1 })).toBe('MARKET_PRICE_TOO_LOW');
    const max = 3 * floor * t.game.data.online.market.ceilingNoHistoryMult;
    expect(await both({ ...ore, quantity: 3, price: max + 1 })).toBe('MARKET_PRICE_TOO_HIGH');
    const item = await sword(s, 'magic', 'bow_20');
    const q = await get<{ minPrice: number; maxPrice: number }>(
      s,
      `/v1/market/quote?kind=item&itemId=${item}`,
    );
    const itemQuote = (price: number) =>
      call(t, s, 'GET', `/v1/market/quote?kind=item&itemId=${item}&price=${price}`);
    // out of range: still 200 with the range, fee / net and the refusal code
    const low = await itemQuote(q.minPrice - 1);
    expect(low.statusCode).toBe(200);
    expect(low.json()).toMatchObject({
      minPrice: q.minPrice,
      maxPrice: q.maxPrice,
      price: q.minPrice - 1,
      priceError: 'MARKET_PRICE_TOO_LOW',
    });
    expect(low.json<{ net: number }>().net).toBeGreaterThan(0);
    expect((await itemQuote(q.maxPrice + 1)).json()).toMatchObject({
      priceError: 'MARKET_PRICE_TOO_HIGH',
    });
    expect((await itemQuote(q.minPrice)).json()).toMatchObject({ priceError: null });
    // list refuses with the range in error.details
    const refused = await call(t, s, 'POST', '/v1/market/list', {
      kind: 'item',
      itemId: item,
      price: q.maxPrice + 1,
    });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({
      error: {
        code: 'MARKET_PRICE_TOO_HIGH',
        details: { minPrice: q.minPrice, maxPrice: q.maxPrice },
      },
    });
    // one unslotted rune and the lot within range are fine
    const ok = await get<{ fee: number }>(
      s,
      `/v1/market/quote?kind=rune&goodsId=${rune}&quantity=1&price=${t.game.data.online.market.runeFloor}`,
    );
    expect(ok.fee).toBeGreaterThan(0);
    expect(await t.db.marketListing.count({ where: { sellerId: s.accountId } })).toBe(0);
  });

  it('escrowed items cannot be salvaged, refined or equipped; open listings are capped', async () => {
    const s = await trader();
    const item = await sword(s);
    await listItem(s, item, 1000);
    const r = await call(t, s, 'POST', '/v1/items/salvage', { itemIds: [item] });
    expect(errorCode(r)).toBe('ITEM_IN_MARKET');
    const relist = await call(t, s, 'POST', '/v1/market/list', {
      kind: 'item',
      itemId: item,
      price: 1000,
    });
    expect(errorCode(relist)).toBe('ITEM_IN_MARKET');
    const me = await get<{ bag: { id: string }[] }>(s, '/v1/me');
    expect(me.bag.map((b) => b.id)).not.toContain(item);

    await grant(t, s.accountId, { materials: { refine_ore: 100 } });
    for (let i = 0; i < 9; i++) {
      await post(s, '/v1/market/list', {
        kind: 'material',
        goodsId: 'refine_ore',
        quantity: 1,
        price: 10,
      });
    }
    const over = await call(t, s, 'POST', '/v1/market/list', {
      kind: 'material',
      goodsId: 'refine_ore',
      quantity: 1,
      price: 10,
    });
    expect(errorCode(over)).toBe('MARKET_LISTING_LIMIT');
    const overQuote = '/v1/market/quote?kind=material&goodsId=refine_ore&quantity=1&price=10';
    expect(errorCode(await call(t, s, 'GET', overQuote))).toBe('MARKET_LISTING_LIMIT');
    const p = await t.db.player.findUniqueOrThrow({ where: { accountId: s.accountId } });
    expect((p.materials as Record<string, number>)['refine_ore']).toBe(91);
  });
});

describe('buying', () => {
  it('moves item and gold, burns the fee, audits every move, tells the seller', async () => {
    const seller = await trader();
    const buyer = await trader(10_000);
    const ws = await WsClient.connect(t, seller);
    clients.push(ws);
    const item = await sword(seller);
    const l = await listItem(seller, item, 2000);
    const sellerGold = await gold(seller.accountId);
    const key = randomUUID();
    const res = await post<{
      gold: number;
      item: { id: string; location: string };
      listing: Listing;
      boughtToday: number;
    }>(buyer, '/v1/market/buy', { listingId: l.id }, key);
    expect(res.gold).toBe(8000);
    expect(res.item).toMatchObject({ id: item, location: 'inventory' });
    expect(res.listing).toMatchObject({ status: 'sold', escrowed: false, fee: 100 });
    expect(res.boughtToday).toBe(1);
    expect(await gold(seller.accountId)).toBe(sellerGold + 1900);
    const row = await t.db.item.findUniqueOrThrow({ where: { id: item } });
    expect(row).toMatchObject({ ownerPlayerId: buyer.accountId, location: 'inventory' });
    expect(await auditReasons(item)).toEqual([
      'create:test_fixture',
      'modify:market_list',
      'transfer:market_buy',
    ]);
    const sold = await ws.waitFor('market.sold', (d) => d['listingId'] === l.id);
    expect(sold.data).toMatchObject({ price: 2000, fee: 100, net: 1900, goodsId: 'sword_20' });
    await ws.waitFor('state.invalidate', (d) => d['reason'] === 'market.sold');
    // the same sale waits in /me as a notice until acknowledged (offline sellers)
    type Notices = { notices: { id: string; kind: string; data: Record<string, unknown> }[] };
    const n1 = (await get<Notices>(seller, '/v1/me')).notices;
    const soldNotice = n1.find((n) => n.kind === 'market_sold');
    expect(soldNotice?.data).toMatchObject({ listingId: l.id, price: 2000, net: 1900 });
    const ack = await post<{ acked: number }>(seller, '/v1/notices/ack', {
      ids: [soldNotice?.id],
    });
    expect(ack.acked).toBe(1);
    // acknowledging again, or someone else's notice, changes nothing
    expect(
      (await post<{ acked: number }>(seller, '/v1/notices/ack', { ids: [soldNotice?.id] })).acked,
    ).toBe(0);
    expect(
      (await post<{ acked: number }>(buyer, '/v1/notices/ack', { ids: [soldNotice?.id] })).acked,
    ).toBe(0);
    expect((await get<Notices>(seller, '/v1/me')).notices.map((n) => n.id)).not.toContain(
      soldNotice?.id,
    );

    // idempotent replay: same body, no second purchase or charge
    const again = await call(t, buyer, 'POST', '/v1/market/buy', { listingId: l.id }, key);
    expect(again.statusCode).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.json()).toEqual(res);
    expect(await gold(buyer.accountId)).toBe(8000);
    expect(errorCode(await call(t, buyer, 'POST', '/v1/market/buy', { listingId: l.id }))).toBe(
      'MARKET_LISTING_UNAVAILABLE',
    );
  });

  it('refuses own listing, a full bag (before paying) and not enough gold', async () => {
    const seller = await trader();
    const l = await listItem(seller, await sword(seller), 3000);
    expect(errorCode(await call(t, seller, 'POST', '/v1/market/buy', { listingId: l.id }))).toBe(
      'MARKET_OWN_LISTING',
    );
    const poor = await trader(100);
    expect(errorCode(await call(t, poor, 'POST', '/v1/market/buy', { listingId: l.id }))).toBe(
      'NOT_ENOUGH_GOLD',
    );
    const full = await trader(10_000);
    await fillBag(full.accountId);
    expect(errorCode(await call(t, full, 'POST', '/v1/market/buy', { listingId: l.id }))).toBe(
      'INVENTORY_FULL',
    );
    expect(await gold(full.accountId)).toBe(10_000);
    expect(
      errorCode(await call(t, full, 'POST', '/v1/market/buy', { listingId: randomUUID() })),
    ).toBe('MARKET_LISTING_NOT_FOUND');
    const stranger = await trader();
    expect(
      errorCode(await call(t, stranger, 'POST', '/v1/market/cancel', { listingId: l.id })),
    ).toBe('MARKET_LISTING_NOT_FOUND');
  });

  it('two buyers at once: exactly one gets it', async () => {
    const seller = await trader();
    const l = await listItem(seller, await sword(seller), 1500);
    const [a, b] = [await trader(5000), await trader(5000)];
    const res = await Promise.all(
      [a, b].map((s) => call(t, s, 'POST', '/v1/market/buy', { listingId: l.id })),
    );
    expect(res.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(errorCode(res.find((r) => r.statusCode === 409) ?? res[0] ?? ({} as never))).toBe(
      'MARKET_LISTING_UNAVAILABLE',
    );
    expect((await gold(a.accountId)) + (await gold(b.accountId))).toBe(10_000 - 1500);
  });

  it('ten buyers at once: exactly one success, gold conserved minus the fee', async () => {
    const seller = await trader();
    const l = await listItem(seller, await sword(seller), 1000);
    const buyers = await Promise.all(Array.from({ length: 10 }, () => trader(5000)));
    const ids = [seller.accountId, ...buyers.map((b) => b.accountId)];
    const before = await totalGold(ids);
    const res = await Promise.all(
      buyers.map((s) => call(t, s, 'POST', '/v1/market/buy', { listingId: l.id })),
    );
    expect(res.filter((r) => r.statusCode === 200)).toHaveLength(1);
    expect(res.filter((r) => r.statusCode === 409)).toHaveLength(9);
    expect(await totalGold(ids)).toBe(before - l.fee);
    const transfers = await t.db.itemAudit.count({
      where: { itemId: l.item?.id ?? '', reason: 'market_buy' },
    });
    expect(transfers).toBe(1);
  });

  it('daily purchase cap holds under concurrent buys', async () => {
    const seller = await trader();
    const buyer = await trader(10_000);
    const cap = t.game.data.online.market.dailyPurchaseCap;
    const now = new Date(t.clock.t);
    // earlier purchases today (fixture rows outside the price history of real goods)
    await t.db.marketListing.createMany({
      data: Array.from({ length: cap - 1 }, () => ({
        id: randomUUID(),
        sellerId: seller.accountId,
        kind: 'material' as const,
        goodsId: 'refine_ore',
        quantity: 1,
        snapshot: {},
        priceKey: 'fixture',
        price: 10n,
        fee: 1n,
        status: 'sold' as const,
        createdAt: now,
        expiresAt: now,
        closedAt: now,
        soldAt: now,
        buyerId: buyer.accountId,
      })),
    });
    await grant(t, seller.accountId, { materials: { refine_ore: 10 } });
    const listings = [];
    for (let i = 0; i < 3; i++) {
      listings.push(
        (
          await post<{ listing: Listing }>(seller, '/v1/market/list', {
            kind: 'material',
            goodsId: 'refine_ore',
            quantity: 2,
            price: 50,
          })
        ).listing,
      );
    }
    const res = await Promise.all(
      listings.map((l) => call(t, buyer, 'POST', '/v1/market/buy', { listingId: l.id })),
    );
    expect(res.filter((r) => r.statusCode === 200)).toHaveLength(1);
    expect(res.filter((r) => r.statusCode === 409).map(errorCode)).toEqual([
      'MARKET_DAILY_LIMIT',
      'MARKET_DAILY_LIMIT',
    ]);
    const mine = await get<{ boughtToday: number; dayResetsAt: number }>(buyer, '/v1/market/mine');
    expect(mine.boughtToday).toBe(cap);
    // the count resets at 00:00 Asia/Taipei
    const keep = t.clock.t;
    t.clock.t = mine.dayResetsAt;
    expect((await get<{ boughtToday: number }>(buyer, '/v1/market/mine')).boughtToday).toBe(0);
    t.clock.t = keep;
    const p = await t.db.player.findUniqueOrThrow({ where: { accountId: buyer.accountId } });
    expect((p.materials as Record<string, number>)['refine_ore']).toBe(2);
  });

  it('price ceiling follows 10x the median once 5 independent pairs traded', async () => {
    const m = t.game.data.online.market;
    const quote = async (s: Session) =>
      get<{ minPrice: number; maxPrice: number; medianUnit: number | null }>(
        s,
        `/v1/market/quote?kind=item&itemId=${await sword(s, 'rare', 'staff_20')}`,
      );
    for (let i = 0; i < m.ceilingMinDistinctPairs; i++) {
      const seller = await trader();
      const buyer = await trader(100_000);
      const floor = (await quote(seller)).minPrice;
      const l = await listItem(seller, await sword(seller, 'rare', 'staff_20'), floor * 6);
      await post(buyer, '/v1/market/buy', { listingId: l.id });
      const q = await quote(seller);
      if (i < m.ceilingMinDistinctPairs - 1) {
        expect(q.medianUnit).toBeNull();
        expect(q.maxPrice).toBe(q.minPrice * m.ceilingNoHistoryMult);
      } else {
        expect(q).toMatchObject({ medianUnit: floor * 6, maxPrice: floor * 60 });
      }
    }
  });

  it('a 3-account ring (A->B, B->C, C->A) leaves the ceiling at the no-history one', async () => {
    const accts = [await trader(1_000_000), await trader(1_000_000), await trader(1_000_000)];
    let first = 0;
    for (let i = 0; i < 6; i++) {
      const seller = accts[i % 3] as Session;
      const buyer = accts[(i + 1) % 3] as Session;
      const item = await sword(seller, 'rare', 'bow_20');
      const q = await get<{ minPrice: number; maxPrice: number; medianUnit: number | null }>(
        seller,
        `/v1/market/quote?kind=item&itemId=${item}`,
      );
      if (i === 0) first = q.maxPrice;
      expect(q.maxPrice).toBe(first);
      expect(q.maxPrice).toBe(q.minPrice * t.game.data.online.market.ceilingNoHistoryMult);
      expect(q.medianUnit).toBeNull();
      const l = await listItem(seller, item, q.maxPrice);
      await post(buyer, '/v1/market/buy', { listingId: l.id });
    }
  });

  it('wash trading between two accounts neither raises the ceiling nor goes unrecorded', async () => {
    const a = await trader(1_000_000);
    const b = await trader(1_000_000);
    const quote = async (s: Session, itemId: string) =>
      get<{ minPrice: number; maxPrice: number; medianUnit: number | null }>(
        s,
        `/v1/market/quote?kind=item&itemId=${itemId}`,
      );
    let first = 0;
    const flagsOf = async () => {
      const r = await t.app.inject({
        method: 'GET',
        url: '/v1/admin/market/flags',
        headers: { 'x-admin-token': ADMIN },
      });
      expect(r.statusCode, r.body).toBe(200);
      const all = r.json<{
        flags: { accounts: { accountId: string }[]; trades: number; gold: number }[];
      }>().flags;
      return all.filter((f) => f.accounts.some((x) => x.accountId === a.accountId));
    };
    for (let round = 0; round < 4; round++) {
      const [seller, buyer] = round % 2 === 0 ? [a, b] : [b, a];
      const item = await sword(seller, 'magic', 'staff_20');
      const q = await quote(seller, item);
      if (round === 0) first = q.maxPrice;
      // every round lists at the ceiling; the ceiling never moves
      expect(q.maxPrice).toBe(first);
      expect(q.medianUnit).toBeNull();
      const l = await listItem(seller, item, q.maxPrice);
      await post(buyer, '/v1/market/buy', { listingId: l.id });
      const flags = await flagsOf();
      if (round < 2) expect(flags).toEqual([]);
      else {
        expect(flags).toHaveLength(1);
        expect(flags[0]).toMatchObject({ trades: round + 1, gold: (round + 1) * first });
        expect(flags[0]?.accounts.map((x) => x.accountId).sort()).toEqual(
          [a.accountId, b.accountId].sort(),
        );
      }
    }
    expect(first).toBe(
      (await quote(a, await sword(a, 'magic', 'staff_20'))).minPrice *
        t.game.data.online.market.ceilingNoHistoryMult,
    );
    const denied = await t.app.inject({ method: 'GET', url: '/v1/admin/market/flags' });
    expect(errorCode(denied)).toBe('ADMIN_UNAUTHORIZED');
  });
});

describe('search', () => {
  it('filters, sorts and pages active listings', async () => {
    const s = await trader();
    const viewer = await trader();
    for (const price of [900, 300, 600])
      await listItem(s, await sword(s, 'magic', 'bow_20'), price);
    const r = await get<{ total: number; listings: Listing[] }>(
      viewer,
      '/v1/market/search?goodsId=bow_20&rarity=magic&slot=weapon&minIlvl=20&maxIlvl=20&sort=price_asc&maxPrice=950',
    );
    expect((r as { serverTime?: number }).serverTime).toBe(t.clock.t);
    const mine = await get<{ serverTime: number }>(s, '/v1/market/mine');
    expect(mine.serverTime).toBe(t.clock.t);
    const prices = r.listings.map((l) => l.price);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
    expect(prices).toEqual(expect.arrayContaining([300, 600, 900]));
    expect(r.listings.every((l) => !l.mine && l.goodsId === 'bow_20')).toBe(true);
    const bad = await call(t, viewer, 'GET', '/v1/market/search?sort=cheap');
    expect(errorCode(bad)).toBe('VALIDATION_ERROR');
  });
});

describe('cancel and expiry', () => {
  it('gold total after trades, cancels and expiries = before - fees', async () => {
    const [seller0, seller1] = [await trader(), await trader()];
    const [buyer0, buyer1] = [await trader(20_000), await trader(20_000)];
    const sellers = [seller0, seller1];
    const buyers = [buyer0, buyer1];
    const ids = [...sellers, ...buyers].map((s) => s.accountId);
    for (const s of sellers) await grant(t, s.accountId, { materials: { refine_ore: 20 } });
    const before = await totalGold(ids);
    const made: Listing[] = [];
    for (const [i, s] of sellers.entries()) {
      made.push(await listItem(s, await sword(s), 1200 + i));
      made.push(await listItem(s, await sword(s, 'magic'), 800 + i));
      made.push(
        (
          await post<{ listing: Listing }>(s, '/v1/market/list', {
            kind: 'material',
            goodsId: 'refine_ore',
            quantity: 5,
            price: 77 + i,
          })
        ).listing,
      );
    }
    const [l0, l1, l2, l3, l4, l5] = made as [Listing, Listing, Listing, Listing, Listing, Listing];
    await post(buyer0, '/v1/market/buy', { listingId: l0.id });
    await post(buyer1, '/v1/market/buy', { listingId: l3.id });
    await post(buyer1, '/v1/market/buy', { listingId: l2.id });
    const cancelled = await post<{ listing: Listing; item: { location: string } }>(
      seller1,
      '/v1/market/cancel',
      { listingId: l4.id },
    );
    expect(cancelled.listing).toMatchObject({ status: 'cancelled', escrowed: false });
    expect(cancelled.item.location).toBe('inventory');
    expect(await auditReasons(l4.item?.id ?? '')).toEqual([
      'create:test_fixture',
      'modify:market_list',
      'modify:market_cancel',
    ]);
    // l1 and l5 expire
    t.clock.advance(t.game.data.online.market.listingHours * 3600 + 1);
    expect(errorCode(await call(t, buyer0, 'POST', '/v1/market/buy', { listingId: l1.id }))).toBe(
      'MARKET_LISTING_UNAVAILABLE',
    );
    const rep = await t.app.rune.marketExpiry.tick();
    expect(rep.ran).toBe(true);
    const rows = await t.db.marketListing.findMany({
      where: { id: { in: made.map((m) => m.id) } },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(l1.id)).toMatchObject({ status: 'expired' });
    expect(byId.get(l1.id)?.closedAt).not.toBeNull();
    expect(byId.get(l5.id)).toMatchObject({ status: 'expired' });
    expect(await auditReasons(l1.item?.id ?? '')).toEqual([
      'create:test_fixture',
      'modify:market_list',
      'modify:market_expire',
    ]);
    const item1 = await t.db.item.findUniqueOrThrow({ where: { id: l1.item?.id ?? '' } });
    expect(item1).toMatchObject({ ownerPlayerId: seller0.accountId, location: 'inventory' });
    const expNotice = await t.db.notice.findFirst({
      where: { playerId: seller0.accountId, kind: 'market_expired' },
    });
    expect(expNotice?.data).toMatchObject({ listingId: l1.id, returned: true });
    const s1 = await t.db.player.findUniqueOrThrow({ where: { accountId: seller1.accountId } });
    expect((s1.materials as Record<string, number>)['refine_ore']).toBe(20);
    const s0 = await t.db.player.findUniqueOrThrow({ where: { accountId: seller0.accountId } });
    expect((s0.materials as Record<string, number>)['refine_ore']).toBe(15);
    const b1 = await t.db.player.findUniqueOrThrow({ where: { accountId: buyer1.accountId } });
    expect((b1.materials as Record<string, number>)['refine_ore']).toBe(5);

    const fees = rows.filter((r) => r.status === 'sold').reduce((a, r) => a + Number(r.fee), 0);
    expect(fees).toBe(l0.fee + l2.fee + l3.fee);
    expect(fees).toBeGreaterThan(0);
    expect(await totalGold(ids)).toBe(before - fees);
    // a second run changes nothing
    const again = await t.app.rune.marketExpiry.tick();
    expect(again.expired).toBe(0);
  });

  it('an expired item waits for bag room, then returns (job or claim)', async () => {
    const s = await trader();
    const ws = await WsClient.connect(t, s);
    clients.push(ws);
    const a = await listItem(s, await sword(s), 1000);
    const b = await listItem(s, await sword(s), 1000);
    await fillBag(s.accountId);
    t.clock.advance(t.game.data.online.market.listingHours * 3600 + 1);
    await t.app.rune.marketExpiry.tick();
    for (const l of [a, b]) {
      const row = await t.db.marketListing.findUniqueOrThrow({ where: { id: l.id } });
      expect(row.status).toBe('expired');
      expect(row.closedAt).toBeNull();
      const it = await t.db.item.findUniqueOrThrow({ where: { id: l.item?.id ?? '' } });
      expect(it.location).toBe('market');
    }
    await ws.waitFor('market.expired', (d) => d['listingId'] === a.id && d['returned'] === false);
    const mine = await get<{ openCount: number; listings: Listing[] }>(s, '/v1/market/mine');
    expect(mine.openCount).toBe(2);
    expect(errorCode(await call(t, s, 'POST', '/v1/market/cancel', { listingId: a.id }))).toBe(
      'INVENTORY_FULL',
    );
    await setBagCapacity(s.accountId, (await bagCount(s.accountId)) + 1);
    const claimed = await post<{ listing: Listing; item: { id: string; location: string } }>(
      s,
      '/v1/market/cancel',
      { listingId: a.id },
    );
    expect(claimed.listing).toMatchObject({ status: 'expired', escrowed: false });
    expect(claimed.item.location).toBe('inventory');
    await setBagCapacity(s.accountId, (await bagCount(s.accountId)) + 1);
    t.clock.advance(t.game.data.online.market.expiryRetrySec);
    const rep = await t.app.rune.marketExpiry.tick();
    expect(rep.returned).toBeGreaterThanOrEqual(1);
    const rowB = await t.db.marketListing.findUniqueOrThrow({ where: { id: b.id } });
    expect(rowB.closedAt).not.toBeNull();
    await ws.waitFor('market.expired', (d) => d['listingId'] === b.id && d['returned'] === true);
    for (const l of [a, b]) {
      expect((await auditReasons(l.item?.id ?? '')).at(-1)).toBe('modify:market_expire');
    }
  });

  it('held listings are retried on a schedule and never starve new expiries', async () => {
    const m = t.game.data.online.market;
    const s = await trader();
    const held = [];
    for (let i = 0; i < 3; i++) held.push(await listItem(s, await sword(s), 1000));
    await fillBag(s.accountId);
    t.clock.advance(m.listingHours * 3600 + 1);
    await t.app.rune.marketExpiry.tick(); // drains everything due; s's three are held
    for (const l of held) {
      const row = await t.db.marketListing.findUniqueOrThrow({ where: { id: l.id } });
      expect(row).toMatchObject({ status: 'expired', closedAt: null });
      expect(row.retryAt?.getTime()).toBe(t.clock.t + m.expiryRetrySec * 1000);
    }
    // a newer listing expires after the held ones' retry time has come
    const other = await trader();
    const fresh = await listItem(other, await sword(other), 1000);
    t.clock.advance(m.listingHours * 3600 + 1);
    // batch of 1: the new expiry goes first although the held ones expired earlier
    expect(await t.app.rune.marketExpiry.tick(1)).toMatchObject({ expired: 1, returned: 1 });
    const freshRow = await t.db.marketListing.findUniqueOrThrow({ where: { id: fresh.id } });
    expect(freshRow).toMatchObject({ status: 'expired' });
    expect(freshRow.closedAt).not.toBeNull();
    // the held ones are retried (still no room) and pushed back by expiryRetrySec
    expect(await t.app.rune.marketExpiry.tick(3)).toMatchObject({ expired: 0, returned: 0 });
    expect(await t.app.rune.market.dueListings(10)).toEqual([]);
    await setBagCapacity(s.accountId, (await bagCount(s.accountId)) + 3);
    expect(await t.app.rune.marketExpiry.tick()).toMatchObject({ returned: 0 });
    t.clock.advance(m.expiryRetrySec);
    expect(await t.app.rune.marketExpiry.tick()).toMatchObject({ expired: 0, returned: 3 });
    const rows = await t.db.marketListing.findMany({
      where: { id: { in: held.map((l) => l.id) } },
    });
    expect(rows.every((r) => r.closedAt !== null && r.retryAt === null)).toBe(true);
  });
});
