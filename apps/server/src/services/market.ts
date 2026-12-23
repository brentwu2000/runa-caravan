// Marketplace (GDD 15.4): list, cancel / claim, buy, search, expiry.
//
// Escrow: listing an item moves its row to location 'market' (still owned by the seller,
// item_audit modify 'market_list'); stackables (materials, runes) leave the seller's
// players.materials / runes. A sale transfers the item to the buyer (item_audit transfer
// 'market_buy') or credits the stackables; the buyer pays `price`, the seller receives
// `price - fee` and the fee is burned (gold sink). Cancel and expiry give the goods back
// (item_audit modify 'market_cancel' / 'market_expire'). An expired item whose seller's bag
// is full stays escrowed (status 'expired', closed_at NULL) and counts as an open listing;
// the expiry job retries it every expiryRetrySec (retry_at) and POST /v1/market/cancel claims
// it once there is room. Every sale also checks the seller/buyer pair for the review list
// (market_flags, GDD 15.6).
//
// Lock order (consistent with DECISIONS M11): players rows of every account the write
// touches in ascending account id (db/tx.ts), then the market_listings row (FOR UPDATE).
// The seller of a listing never changes, so it is read before locking; status and escrow
// are re-checked under the listing lock. Two buyers of one listing both lock the seller's
// players row, so they run one after the other and the second sees status 'sold'. The
// daily purchase count is read while the buyer's players row is locked, so concurrent
// purchases of one buyer cannot pass the cap together.
import { recordGold } from './economy.js';
import { addNotice } from './notices.js';
import { randomUUID } from 'node:crypto';
import {
  itemDisplayStats,
  itemListRefusal,
  marketFee,
  marketPriceRange,
  marketTrustedMedian,
  marketUnitFloor,
  stackListRefusal,
  type GameData,
  type MarketRefusal,
} from '@rune/core';
import type { Db, Prisma } from '../db/client.js';
import type { MarketListing } from '../db/generated/client.js';
import {
  withPlayerLocked,
  withPlayersLocked,
  type LockedTx,
  type PlayerRow,
  type TxClient,
} from '../db/tx.js';
import { AppError } from '../errors.js';
import type { IdempotencyHandle } from '../middleware/idempotency.js';
import { toItemDto, type ItemDto } from '../routes/common.schema.js';
import type {
  ListBody,
  ListingDto,
  MarketSoldMessage,
  QuoteQuery,
  SearchQuery,
} from '../routes/market.schema.js';
import type { WsHub } from '../ws/hub.js';
import { getOwnedItems, modifyItem, transferItem, type ItemRecord } from './inventory.js';
import { taipeiDay } from './party.js';
import { jsonCounts } from './player.js';
import { spendMaterials } from './resources.js';

export interface MarketDeps {
  db: Db;
  data: GameData;
  now: () => number;
  hub: WsHub;
  log: { info: (o: object, m: string) => void; error: (o: object, m: string) => void };
}

type Kind = 'item' | 'material' | 'rune';

type ListingWithSeller = MarketListing & { seller: { account: { displayName: string } } };

const WITH_SELLER = { seller: { select: { account: { select: { displayName: true } } } } };

const DAY_MS = 86_400_000;

/** 00:00 Asia/Taipei of the day containing `ms`. */
export function taipeiDayStart(ms: number): number {
  return Date.parse(`${taipeiDay(ms)}T00:00:00+08:00`);
}

const REFUSAL: Record<MarketRefusal, [number, string, string]> = {
  equipped: [409, 'MARKET_ITEM_EQUIPPED', 'unequip the item first'],
  bound: [409, 'MARKET_ITEM_BOUND', 'account-bound items cannot be traded'],
  has_cards: [409, 'MARKET_ITEM_BOUND', 'items with soul cards cannot be traded'],
  rarity: [409, 'MARKET_ITEM_RARITY', 'only magic and rare equipment can be traded'],
  unidentified: [409, 'ITEM_UNIDENTIFIED', 'identify the item first'],
  not_tradable: [409, 'MARKET_GOODS_NOT_TRADABLE', 'these goods cannot be traded'],
  unknown_goods: [404, 'MARKET_GOODS_NOT_TRADABLE', 'unknown goods'],
};

function refusal(r: MarketRefusal): AppError {
  const [status, code, msg] = REFUSAL[r];
  return new AppError(status, code, msg);
}

function priceKey(kind: Kind, goodsId: string, rarity?: string): string {
  return kind === 'item' ? `item:${goodsId}:${rarity ?? 'common'}` : `${kind}:${goodsId}`;
}

export interface WriteState {
  stateVersion: number;
  gold: number;
  materials: Record<string, number>;
  runes: Record<string, number>;
}

export type PriceError = 'MARKET_PRICE_TOO_LOW' | 'MARKET_PRICE_TOO_HIGH';

function priceError(price: number, r: { min: number; max: number }): PriceError | null {
  if (price < r.min) return 'MARKET_PRICE_TOO_LOW';
  if (price > r.max) return 'MARKET_PRICE_TOO_HIGH';
  return null;
}

export class MarketService {
  constructor(private readonly deps: MarketDeps) {}

  private get cfg(): GameData['online']['market'] {
    return this.deps.data.online.market;
  }

  /** Listing snapshot as an ItemDto; stats recomputed from the current data (older
   *  snapshots have none). */
  private snapshotItem(snapshot: unknown): ItemDto {
    const dto = snapshot as ItemDto;
    const it = { baseId: dto.baseId, slot: dto.slot, refine: dto.refine };
    return { ...dto, stats: itemDisplayStats(this.deps.data, it) };
  }

  toDto(row: ListingWithSeller, viewerId: string): ListingDto {
    const price = Number(row.price);
    const fee = Number(row.fee);
    return {
      id: row.id,
      kind: row.kind,
      goodsId: row.goodsId,
      quantity: row.quantity,
      item: row.kind === 'item' ? this.snapshotItem(row.snapshot) : null,
      price,
      fee,
      net: price - fee,
      status: row.status,
      sellerName: row.seller.account.displayName,
      mine: row.sellerId === viewerId,
      createdAt: row.createdAt.getTime(),
      expiresAt: row.expiresAt.getTime(),
      soldAt: row.soldAt?.getTime() ?? null,
      escrowed: row.closedAt === null,
    };
  }

  // ------------------------------------------------------------------ reads

  async search(
    viewerId: string,
    q: SearchQuery,
  ): Promise<{
    serverTime: number;
    page: number;
    pageSize: number;
    total: number;
    listings: ListingDto[];
  }> {
    const { db, now } = this.deps;
    const t = now();
    const pageSize = this.cfg.pageSize;
    const where: Prisma.MarketListingWhereInput = {
      status: 'active',
      expiresAt: { gt: new Date(t) },
      ...(q.kind === undefined ? {} : { kind: q.kind }),
      ...(q.slot === undefined ? {} : { slot: q.slot }),
      ...(q.rarity === undefined ? {} : { rarity: q.rarity }),
      ...(q.goodsId === undefined ? {} : { goodsId: q.goodsId }),
    };
    if (q.minIlvl !== undefined || q.maxIlvl !== undefined) {
      where.ilvl = {
        ...(q.minIlvl === undefined ? {} : { gte: q.minIlvl }),
        ...(q.maxIlvl === undefined ? {} : { lte: q.maxIlvl }),
      };
    }
    if (q.minPrice !== undefined || q.maxPrice !== undefined) {
      where.price = {
        ...(q.minPrice === undefined ? {} : { gte: BigInt(q.minPrice) }),
        ...(q.maxPrice === undefined ? {} : { lte: BigInt(q.maxPrice) }),
      };
    }
    const orderBy: Prisma.MarketListingOrderByWithRelationInput[] =
      q.sort === 'price_asc'
        ? [{ price: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }]
        : q.sort === 'price_desc'
          ? [{ price: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }]
          : [{ createdAt: 'desc' }, { id: 'asc' }];
    const [total, rows] = await Promise.all([
      db.marketListing.count({ where }),
      db.marketListing.findMany({
        where,
        orderBy,
        skip: (q.page - 1) * pageSize,
        take: pageSize,
        include: WITH_SELLER,
      }),
    ]);
    return {
      serverTime: t,
      page: q.page,
      pageSize,
      total,
      listings: rows.map((r) => this.toDto(r, viewerId)),
    };
  }

  async mine(accountId: string): Promise<{
    listings: ListingDto[];
    openCount: number;
    maxOpen: number;
    boughtToday: number;
    dailyPurchaseCap: number;
    feePct: number;
    listMinLevel: number;
    listMinPlayHours: number;
    playHours: number;
    canList: boolean;
    dayResetsAt: number;
    serverTime: number;
  }> {
    const { db, now } = this.deps;
    const t = now();
    const [open, closed, boughtToday, player, account] = await Promise.all([
      db.marketListing.findMany({
        where: { sellerId: accountId, closedAt: null },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        include: WITH_SELLER,
      }),
      db.marketListing.findMany({
        where: { sellerId: accountId, closedAt: { not: null } },
        orderBy: [{ closedAt: 'desc' }, { id: 'asc' }],
        take: 30,
        include: WITH_SELLER,
      }),
      this.boughtSince(db, accountId, taipeiDayStart(t)),
      db.player.findUnique({ where: { accountId }, select: { level: true } }),
      db.account.findUnique({ where: { id: accountId }, select: { playSeconds: true } }),
    ]);
    const playHours = Math.floor(((account?.playSeconds ?? 0) / 3600) * 10) / 10;
    return {
      listings: [...open, ...closed].map((r) => this.toDto(r, accountId)),
      openCount: open.length,
      maxOpen: this.cfg.maxOpenListings,
      boughtToday,
      dailyPurchaseCap: this.cfg.dailyPurchaseCap,
      feePct: this.cfg.feePct,
      listMinLevel: this.cfg.listMinLevel,
      listMinPlayHours: this.cfg.listMinPlayHours,
      playHours,
      canList:
        (player?.level ?? 0) >= this.cfg.listMinLevel &&
        (account?.playSeconds ?? 0) >= this.cfg.listMinPlayHours * 3600,
      dayResetsAt: taipeiDayStart(t) + DAY_MS,
      serverTime: t,
    };
  }

  /**
   * Allowed price range of some goods after the refusal checks POST /list runs (listing
   * conditions, open-listing limit, item rarity / bound / cards / equipped / escrowed,
   * tradable goods, price range, enough materials / unslotted runes; same error codes and
   * order), so the client can refuse before posting. With `price`, also the fee and net of a
   * sale at that price (core marketFee, the same the listing stores).
   */
  async quote(
    accountId: string,
    q: QuoteQuery,
  ): Promise<{
    minPrice: number;
    maxPrice: number;
    medianUnit: number | null;
    feePct: number;
    price: number | null;
    fee: number | null;
    net: number | null;
    priceError: PriceError | null;
  }> {
    const { db, data } = this.deps;
    const [player, account] = await Promise.all([
      db.player.findUnique({
        where: { accountId },
        select: { level: true, materials: true, runes: true },
      }),
      db.account.findUnique({ where: { id: accountId }, select: { playSeconds: true } }),
    ]);
    this.checkConditions(player?.level ?? 0, account?.playSeconds ?? 0);
    await this.checkOpenListings(db, accountId);
    let range: { min: number; max: number; median: number | null };
    if (q.kind === 'item') {
      const row = await db.item.findFirst({
        where: { id: q.itemId, ownerPlayerId: accountId },
      });
      if (row === null) throw new AppError(404, 'ITEM_NOT_FOUND', 'item not found');
      if (row.location === 'market' || row.location === 'mail') {
        throw new AppError(409, 'ITEM_IN_MARKET', 'the item is listed on the marketplace');
      }
      const item = row.data as unknown as ItemRecord['item'];
      const why = itemListRefusal(data, item, row.location === 'equipped');
      if (why !== null) throw refusal(why);
      range = await this.range(db, 'item', row.baseId, 1, item);
    } else {
      const r = stackListRefusal(data, q.kind, q.goodsId);
      if (r !== null) throw refusal(r);
      this.checkQuantity(q.quantity);
      range = await this.range(db, q.kind, q.goodsId, q.quantity);
      if (q.kind === 'material') {
        spendMaterials(jsonCounts(player?.materials ?? {}), { [q.goodsId]: q.quantity });
      } else {
        await this.checkFreeRunes(
          db,
          accountId,
          jsonCounts(player?.runes ?? {}),
          q.goodsId,
          q.quantity,
        );
      }
    }
    // an out-of-range price is reported, not refused, so the client can show the range
    const price = q.price ?? null;
    const fee = price === null ? null : marketFee(data, price);
    return {
      minPrice: range.min,
      maxPrice: range.max,
      medianUnit: range.median,
      feePct: this.cfg.feePct,
      price,
      fee,
      net: price === null || fee === null ? null : price - fee,
      priceError: price === null ? null : priceError(price, range),
    };
  }

  /** Listing conditions (GDD 15.4): party level and account play time. */
  private checkConditions(level: number, playSeconds: number): void {
    const cfg = this.cfg;
    if (level < cfg.listMinLevel) {
      throw new AppError(403, 'MARKET_LEVEL_TOO_LOW', `listing needs level ${cfg.listMinLevel}`);
    }
    if (playSeconds < cfg.listMinPlayHours * 3600) {
      throw new AppError(
        403,
        'MARKET_PLAYTIME_TOO_LOW',
        `listing needs ${cfg.listMinPlayHours} hours of play`,
      );
    }
  }

  private async checkOpenListings(db: TxClient | Db, accountId: string): Promise<void> {
    const open = await db.marketListing.count({ where: { sellerId: accountId, closedAt: null } });
    if (open >= this.cfg.maxOpenListings) {
      throw new AppError(
        409,
        'MARKET_LISTING_LIMIT',
        `at most ${this.cfg.maxOpenListings} open listings`,
      );
    }
  }

  /** Owned runes minus the ones slotted on the party must cover `quantity`. */
  private async checkFreeRunes(
    db: TxClient | Db,
    accountId: string,
    runes: Readonly<Record<string, number>>,
    goodsId: string,
    quantity: number,
  ): Promise<void> {
    const slotted = (await this.slottedRunes(db, accountId))[goodsId] ?? 0;
    const free = (runes[goodsId] ?? 0) - slotted;
    if (free < quantity) {
      throw new AppError(409, 'NOT_ENOUGH_RUNES', `has ${free} unslotted '${goodsId}' runes`);
    }
  }

  private checkQuantity(quantity: number): void {
    if (quantity > this.cfg.maxQuantity) {
      throw new AppError(400, 'VALIDATION_ERROR', `quantity: at most ${this.cfg.maxQuantity}`);
    }
  }

  private async range(
    db: TxClient | Db,
    kind: Kind,
    goodsId: string,
    quantity: number,
    item?: ItemRecord['item'],
  ): Promise<{ min: number; max: number; median: number | null; key: string }> {
    const { data, now } = this.deps;
    const key = priceKey(kind, goodsId, item?.rarity);
    const since = new Date(now() - this.cfg.priceHistoryDays * DAY_MS);
    // core marketTrustedMedian groups the sales by unordered account pair and needs enough
    // distinct traders and pairs: own accounts trading cannot move it
    const sales = await db.$queryRaw<{ sellerId: string; buyerId: string; unit: number }[]>`
      SELECT seller_id::text AS "sellerId", buyer_id::text AS "buyerId",
        price::float8 / quantity AS unit
      FROM market_listings
      WHERE price_key = ${key} AND status = 'sold' AND sold_at > ${since}
        AND buyer_id IS NOT NULL`;
    const median = marketTrustedMedian(data, sales);
    const floor = marketUnitFloor(data, kind, goodsId, item);
    return { ...marketPriceRange(data, floor, quantity, median), median, key };
  }

  private async boughtSince(db: TxClient | Db, buyerId: string, since: number): Promise<number> {
    return db.marketListing.count({
      where: { buyerId, status: 'sold', soldAt: { gte: new Date(since) } },
    });
  }

  // ------------------------------------------------------------------ writes

  private async lockListing(tx: LockedTx, id: string): Promise<ListingWithSeller> {
    await tx.$queryRaw`SELECT id FROM market_listings WHERE id = ${id}::uuid FOR UPDATE`;
    const row = await tx.marketListing.findUnique({ where: { id }, include: WITH_SELLER });
    if (row === null) throw new AppError(404, 'MARKET_LISTING_NOT_FOUND', 'listing not found');
    return row;
  }

  private async bagFull(tx: LockedTx, player: PlayerRow): Promise<boolean> {
    const n = await tx.item.count({
      where: { ownerPlayerId: player.accountId, location: 'inventory' },
    });
    return n >= player.bagCapacity;
  }

  /** Rune counts slotted on the party (owned runes, GDD 4.4, cannot drop below these). */
  private async slottedRunes(
    tx: TxClient | Db,
    accountId: string,
  ): Promise<Record<string, number>> {
    const chars = await tx.character.findMany({
      where: { playerId: accountId },
      select: { skillRunes: true },
    });
    const out: Record<string, number> = {};
    for (const c of chars) {
      const v = c.skillRunes;
      if (v === null || typeof v !== 'object' || Array.isArray(v)) continue;
      for (const ids of Object.values(v)) {
        if (!Array.isArray(ids)) continue;
        for (const id of ids) if (typeof id === 'string') out[id] = (out[id] ?? 0) + 1;
      }
    }
    return out;
  }

  /** Writes the player's new gold / stackables with stateVersion + 1. */
  private async savePlayer(
    tx: LockedTx,
    p: PlayerRow,
    change: { gold?: bigint; materials?: Record<string, number>; runes?: Record<string, number> },
  ): Promise<WriteState> {
    const stateVersion = p.stateVersion + 1;
    const gold = change.gold ?? p.gold;
    const materials = change.materials ?? jsonCounts(p.materials);
    const runes = change.runes ?? jsonCounts(p.runes);
    await tx.player.update({
      where: { accountId: p.accountId },
      data: {
        gold,
        materials: materials as Prisma.InputJsonValue,
        runes: runes as Prisma.InputJsonValue,
        stateVersion,
      },
    });
    return { stateVersion, gold: Number(gold), materials, runes };
  }

  /** Gives escrowed goods back to the seller (bag room already checked for items). */
  private async giveBack(
    tx: LockedTx,
    seller: PlayerRow,
    row: MarketListing,
    reason: 'market_cancel' | 'market_expire',
  ): Promise<{ state: WriteState; item: ItemRecord | null }> {
    if (row.kind === 'item') {
      const item = await modifyItem(
        tx,
        seller.accountId,
        row.itemId ?? '',
        { location: 'inventory' },
        reason,
        { escrow: true },
      );
      return { state: await this.savePlayer(tx, seller, {}), item };
    }
    const field = row.kind === 'material' ? 'materials' : 'runes';
    const counts = jsonCounts(seller[field]);
    counts[row.goodsId] = (counts[row.goodsId] ?? 0) + row.quantity;
    return { state: await this.savePlayer(tx, seller, { [field]: counts }), item: null };
  }

  async list(
    accountId: string,
    body: ListBody,
    idem: IdempotencyHandle | undefined,
  ): Promise<WriteState & { listing: ListingDto }> {
    const { db, data, now } = this.deps;
    const cfg = this.cfg;
    if (body.kind === 'card') {
      throw new AppError(409, 'MARKET_GOODS_NOT_TRADABLE', 'soul cards cannot be traded');
    }
    return withPlayerLocked(db, accountId, async (tx, p) => {
      const t = now();
      const account = await tx.account.findUnique({
        where: { id: accountId },
        select: { playSeconds: true },
      });
      this.checkConditions(p.level, account?.playSeconds ?? 0);
      await this.checkOpenListings(tx, accountId);

      let state: WriteState;
      let rowData: Omit<
        Prisma.MarketListingUncheckedCreateInput,
        'id' | 'sellerId' | 'price' | 'fee' | 'createdAt' | 'expiresAt'
      >;
      if (body.kind === 'item') {
        const [rec] = await getOwnedItems(tx, accountId, [body.itemId]);
        if (rec === undefined) throw new AppError(404, 'ITEM_NOT_FOUND', 'item not found');
        const why = itemListRefusal(data, rec.item, rec.location === 'equipped');
        if (why !== null) throw refusal(why);
        const r = await this.range(tx, 'item', rec.item.baseId ?? '', 1, rec.item);
        this.checkPrice(body.price, r);
        const moved = await modifyItem(
          tx,
          accountId,
          rec.id,
          { location: 'market' },
          'market_list',
        );
        state = await this.savePlayer(tx, p, {});
        rowData = {
          kind: 'item',
          itemId: rec.id,
          goodsId: rec.item.baseId ?? '',
          quantity: 1,
          slot: rec.item.slot,
          rarity: rec.item.rarity ?? 'common',
          ilvl: rec.item.ilvl ?? 1,
          snapshot: toItemDto(this.deps.data, moved) as unknown as Prisma.InputJsonValue,
          priceKey: r.key,
        };
      } else {
        const kind = body.kind === 'rune' ? 'rune' : 'material';
        const why = stackListRefusal(data, kind, body.goodsId);
        if (why !== null) throw refusal(why);
        this.checkQuantity(body.quantity);
        const r = await this.range(tx, kind, body.goodsId, body.quantity);
        this.checkPrice(body.price, r);
        if (kind === 'material') {
          const materials = spendMaterials(jsonCounts(p.materials), {
            [body.goodsId]: body.quantity,
          });
          state = await this.savePlayer(tx, p, { materials });
        } else {
          const runes = jsonCounts(p.runes);
          await this.checkFreeRunes(tx, accountId, runes, body.goodsId, body.quantity);
          runes[body.goodsId] = (runes[body.goodsId] ?? 0) - body.quantity;
          state = await this.savePlayer(tx, p, { runes });
        }
        rowData = {
          kind,
          itemId: null,
          goodsId: body.goodsId,
          quantity: body.quantity,
          snapshot: { goodsId: body.goodsId, quantity: body.quantity },
          priceKey: r.key,
        };
      }
      const created = await tx.marketListing.create({
        data: {
          ...rowData,
          id: randomUUID(),
          sellerId: accountId,
          price: BigInt(body.price),
          fee: BigInt(marketFee(data, body.price)),
          createdAt: new Date(t),
          expiresAt: new Date(t + cfg.listingHours * 3600_000),
        },
        include: WITH_SELLER,
      });
      const res = { ...state, listing: this.toDto(created, accountId) };
      await idem?.storeInTx(tx, 200, res);
      return res;
    });
  }

  /** 409 MARKET_PRICE_TOO_LOW / _HIGH with details {minPrice, maxPrice}. */
  private checkPrice(price: number, r: { min: number; max: number }): void {
    const code = priceError(price, r);
    if (code === null) return;
    const msg = code === 'MARKET_PRICE_TOO_LOW' ? `at least ${r.min}` : `at most ${r.max}`;
    throw new AppError(409, code, `price must be ${msg}`, {}, { minPrice: r.min, maxPrice: r.max });
  }

  /** Cancels an active listing, or claims an expired item that waited for bag room. */
  async cancel(
    accountId: string,
    listingId: string,
    idem: IdempotencyHandle | undefined,
  ): Promise<WriteState & { listing: ListingDto; item: ItemDto | null }> {
    const { db, now } = this.deps;
    const pre = await db.marketListing.findUnique({
      where: { id: listingId },
      select: { sellerId: true },
    });
    if (pre?.sellerId !== accountId) {
      throw new AppError(404, 'MARKET_LISTING_NOT_FOUND', 'listing not found');
    }
    return withPlayerLocked(db, accountId, async (tx, p) => {
      const t = now();
      const row = await this.lockListing(tx, listingId);
      if (row.closedAt !== null) {
        throw new AppError(409, 'MARKET_LISTING_UNAVAILABLE', `listing is ${row.status}`);
      }
      if (row.kind === 'item' && (await this.bagFull(tx, p))) {
        throw new AppError(409, 'INVENTORY_FULL', 'bag is full');
      }
      const status =
        row.status === 'active' && row.expiresAt.getTime() > t ? 'cancelled' : 'expired';
      const back = await this.giveBack(
        tx,
        p,
        row,
        status === 'cancelled' ? 'market_cancel' : 'market_expire',
      );
      const updated = await tx.marketListing.update({
        where: { id: listingId },
        data: { status, closedAt: new Date(t) },
        include: WITH_SELLER,
      });
      const res = {
        ...back.state,
        listing: this.toDto(updated, accountId),
        item: back.item === null ? null : toItemDto(this.deps.data, back.item),
      };
      await idem?.storeInTx(tx, 200, res);
      return res;
    });
  }

  async buy(
    accountId: string,
    listingId: string,
    idem: IdempotencyHandle | undefined,
  ): Promise<WriteState & { listing: ListingDto; item: ItemDto | null; boughtToday: number }> {
    const { db, now } = this.deps;
    const cfg = this.cfg;
    const pre = await db.marketListing.findUnique({
      where: { id: listingId },
      select: { sellerId: true },
    });
    if (pre === null) throw new AppError(404, 'MARKET_LISTING_NOT_FOUND', 'listing not found');
    const sellerId = pre.sellerId;
    if (sellerId === accountId) {
      throw new AppError(409, 'MARKET_OWN_LISTING', 'cannot buy your own listing');
    }
    const out = await withPlayersLocked(db, [accountId, sellerId], async (tx, players) => {
      const buyer = players.get(accountId);
      const seller = players.get(sellerId);
      if (buyer === undefined || seller === undefined) {
        throw new AppError(404, 'PLAYER_NOT_FOUND', 'player not found');
      }
      const t = now();
      const row = await this.lockListing(tx, listingId);
      if (row.status !== 'active' || row.expiresAt.getTime() <= t) {
        throw new AppError(409, 'MARKET_LISTING_UNAVAILABLE', 'listing is no longer for sale');
      }
      const bought = await this.boughtSince(tx, accountId, taipeiDayStart(t));
      if (bought >= cfg.dailyPurchaseCap) {
        throw new AppError(
          409,
          'MARKET_DAILY_LIMIT',
          `at most ${cfg.dailyPurchaseCap} purchases per day`,
        );
      }
      if (row.kind === 'item' && (await this.bagFull(tx, buyer))) {
        throw new AppError(409, 'INVENTORY_FULL', 'bag is full');
      }
      if (buyer.gold < row.price) throw new AppError(409, 'NOT_ENOUGH_GOLD', 'not enough gold');

      let item: ItemRecord | null = null;
      let buyerState: WriteState;
      if (row.kind === 'item') {
        item = await transferItem(
          tx,
          row.itemId ?? '',
          sellerId,
          accountId,
          'inventory',
          'market_buy',
          { escrow: true },
        );
        buyerState = await this.savePlayer(tx, buyer, { gold: buyer.gold - row.price });
      } else {
        const field = row.kind === 'material' ? 'materials' : 'runes';
        const counts = jsonCounts(buyer[field]);
        counts[row.goodsId] = (counts[row.goodsId] ?? 0) + row.quantity;
        buyerState = await this.savePlayer(tx, buyer, {
          gold: buyer.gold - row.price,
          [field]: counts,
        });
      }
      await this.savePlayer(tx, seller, { gold: seller.gold + row.price - row.fee });
      // ledger: price moves buyer -> seller, the fee is burned on the seller's side
      await recordGold(tx, t, accountId, 'market_buy', -row.price);
      await recordGold(tx, t, sellerId, 'market_sale', row.price);
      await recordGold(tx, t, sellerId, 'market_fee', -row.fee);
      const updated = await tx.marketListing.update({
        where: { id: listingId },
        data: { status: 'sold', buyerId: accountId, soldAt: new Date(t), closedAt: new Date(t) },
        include: WITH_SELLER,
      });
      await this.flagPair(tx, sellerId, accountId, t);
      const res = {
        ...buyerState,
        listing: this.toDto(updated, accountId),
        item: item === null ? null : toItemDto(this.deps.data, item),
        boughtToday: bought + 1,
      };
      await idem?.storeInTx(tx, 200, res);
      const sold: MarketSoldMessage = {
        listingId,
        kind: row.kind,
        goodsId: row.goodsId,
        quantity: row.quantity,
        price: Number(row.price),
        fee: Number(row.fee),
        net: Number(row.price - row.fee),
      };
      await addNotice(tx, sellerId, 'market_sold', { ...sold }, t);
      return { res, sold };
    });
    await this.notify(sellerId, 'market.sold', out.sold, 'market.sold');
    return out.res;
  }

  /**
   * Review list (GDD 15.6): records the pair when it has traded reviewPairTrades times within
   * reviewPairDays (either direction, this sale included). Runs under both players' locks.
   */
  private async flagPair(
    tx: LockedTx,
    sellerId: string,
    buyerId: string,
    t: number,
  ): Promise<void> {
    const cfg = this.cfg;
    const since = new Date(t - cfg.reviewPairDays * DAY_MS);
    const agg = await tx.marketListing.aggregate({
      where: {
        status: 'sold',
        soldAt: { gt: since },
        OR: [
          { sellerId, buyerId },
          { sellerId: buyerId, buyerId: sellerId },
        ],
      },
      _count: { _all: true },
      _sum: { price: true },
    });
    const trades = agg._count._all;
    if (trades < cfg.reviewPairTrades) return;
    const [accountA, accountB] = sellerId < buyerId ? [sellerId, buyerId] : [buyerId, sellerId];
    const gold = agg._sum.price ?? 0n;
    const at = new Date(t);
    await tx.marketFlag.upsert({
      where: { accountA_accountB: { accountA, accountB } },
      create: { accountA, accountB, trades, gold, firstAt: at, lastAt: at },
      update: { trades, gold, lastAt: at },
    });
  }

  /** Flagged pairs for the admin review list, most recent first. */
  async flags(limit = 200): Promise<
    {
      accounts: { accountId: string; displayName: string }[];
      trades: number;
      gold: number;
      firstAt: number;
      lastAt: number;
    }[]
  > {
    const { db } = this.deps;
    const rows = await db.marketFlag.findMany({
      orderBy: [{ lastAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    const ids = [...new Set(rows.flatMap((r) => [r.accountA, r.accountB]))];
    const accounts = await db.account.findMany({
      where: { id: { in: ids } },
      select: { id: true, displayName: true },
    });
    const name = new Map(accounts.map((a) => [a.id, a.displayName]));
    return rows.map((r) => ({
      accounts: [r.accountA, r.accountB].map((id) => ({
        accountId: id,
        displayName: name.get(id) ?? '',
      })),
      trades: r.trades,
      gold: Number(r.gold),
      firstAt: r.firstAt.getTime(),
      lastAt: r.lastAt.getTime(),
    }));
  }

  private async notify(
    accountId: string,
    type: string,
    payload: unknown,
    reason: string,
  ): Promise<void> {
    try {
      const to = { to: 'accounts' as const, ids: [accountId] };
      await this.deps.hub.publish(to, { type, data: payload });
      await this.deps.hub.publish(to, { type: 'state.invalidate', data: { reason } });
    } catch (err) {
      this.deps.log.error({ err }, 'market notification failed');
    }
  }

  // ------------------------------------------------------------------ expiry

  /**
   * Listings the expiry job must look at, at most `limit`: active listings past expiry first,
   * then expired items held for a full bag whose retry time has come (expire() pushes it back
   * by expiryRetrySec), so held listings never starve new expiries.
   */
  async dueListings(limit = this.cfg.expiryBatchSize): Promise<{ id: string; sellerId: string }[]> {
    const { db } = this.deps;
    const t = new Date(this.deps.now());
    const select = { id: true, sellerId: true } as const;
    const fresh = await db.marketListing.findMany({
      where: { status: 'active', expiresAt: { lte: t } },
      orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
      take: limit,
      select,
    });
    if (fresh.length >= limit) return fresh;
    const held = await db.marketListing.findMany({
      where: {
        status: 'expired',
        closedAt: null,
        OR: [{ retryAt: null }, { retryAt: { lte: t } }],
      },
      orderBy: [{ retryAt: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }],
      take: limit - fresh.length,
      select,
    });
    return [...fresh, ...held];
  }

  /**
   * Expires one listing and returns the goods when possible (idempotent: re-checks the
   * listing under its lock). Notifies the seller on a change.
   */
  async expire(
    listingId: string,
    sellerId: string,
  ): Promise<{ expired: boolean; returned: boolean }> {
    const { db, now } = this.deps;
    const r = await withPlayerLocked(db, sellerId, async (tx, p) => {
      const t = now();
      const row = await this.lockListing(tx, listingId);
      if (row.closedAt !== null) return { expired: false, returned: false };
      const expiring = row.status === 'active';
      if (expiring && row.expiresAt.getTime() > t) return { expired: false, returned: false };
      if (row.status !== 'active' && row.status !== 'expired') {
        return { expired: false, returned: false };
      }
      const room = row.kind !== 'item' || !(await this.bagFull(tx, p));
      if (room) await this.giveBack(tx, p, row, 'market_expire');
      if (expiring || room) {
        await addNotice(
          tx,
          sellerId,
          'market_expired',
          {
            listingId,
            kind: row.kind,
            goodsId: row.goodsId,
            quantity: row.quantity,
            returned: room,
          },
          t,
        );
      }
      await tx.marketListing.update({
        where: { id: listingId },
        data: {
          status: 'expired',
          ...(room
            ? { closedAt: new Date(t), retryAt: null }
            : { retryAt: new Date(t + this.cfg.expiryRetrySec * 1000) }),
        },
      });
      return { expired: expiring, returned: room };
    });
    if (r.expired || r.returned) {
      await this.notify(
        sellerId,
        'market.expired',
        { listingId, returned: r.returned },
        'market.expired',
      );
    }
    return r;
  }
}
