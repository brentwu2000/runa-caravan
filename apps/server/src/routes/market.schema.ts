// Marketplace request / response shapes (GDD 15.4, ARCHITECTURE 3). Prices and gold are
// whole gold; times are ms since the epoch.
import { Rarity, SLOTS } from '@rune/core';
import { z } from 'zod';
import { ItemDto, Uuid } from './common.schema.js';

const Price = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const GoodsId = z.string().min(1).max(64);

/**
 * POST /v1/market/list. `card` exists only to answer with MARKET_GOODS_NOT_TRADABLE
 * (soul cards never trade); quantity is fixed at 1 for items.
 */
export const ListBody = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('item'), itemId: Uuid, price: Price }),
  z.strictObject({
    kind: z.enum(['material', 'rune', 'card']),
    goodsId: GoodsId,
    quantity: z.number().int().min(1),
    price: Price,
  }),
]);
export type ListBody = z.infer<typeof ListBody>;

export const ListingIdBody = z.strictObject({ listingId: Uuid });

export const ListingStatus = z.enum(['active', 'sold', 'cancelled', 'expired']);
export const GoodsKind = z.enum(['item', 'material', 'rune']);

export const ListingDto = z.strictObject({
  id: Uuid,
  kind: GoodsKind,
  /** Item baseId, material id or rune id. */
  goodsId: z.string(),
  quantity: z.number().int(),
  /** Item listings: the item as listed (location 'market'); null for stackables. */
  item: ItemDto.nullable(),
  price: z.number().int(),
  /** Burned on sale; the seller receives net = price - fee. */
  fee: z.number().int(),
  net: z.number().int(),
  status: ListingStatus,
  sellerName: z.string(),
  mine: z.boolean(),
  createdAt: z.number().int(),
  expiresAt: z.number().int(),
  soldAt: z.number().int().nullable(),
  /**
   * True while the goods are still escrowed: active listings, and expired item listings
   * waiting for bag room (POST /v1/market/cancel claims them).
   */
  escrowed: z.boolean(),
});
export type ListingDto = z.infer<typeof ListingDto>;

const optInt = z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional();

/** GET /v1/market/search query. */
export const SearchQuery = z.strictObject({
  kind: GoodsKind.optional(),
  slot: z.enum(SLOTS).optional(),
  rarity: Rarity.optional(),
  goodsId: GoodsId.optional(),
  minIlvl: optInt,
  maxIlvl: optInt,
  minPrice: optInt,
  maxPrice: optInt,
  sort: z.enum(['price_asc', 'price_desc', 'newest']).default('newest'),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});
export type SearchQuery = z.infer<typeof SearchQuery>;

export const SearchResponse = z.strictObject({
  /** Server clock (ms) when answered: lets a client without WS clock sync run countdowns. */
  serverTime: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
  listings: z.array(ListingDto),
});

/** GET /v1/market/mine: escrowed listings first, then the last closed ones. */
export const MineResponse = z.strictObject({
  listings: z.array(ListingDto),
  openCount: z.number().int(),
  maxOpen: z.number().int(),
  boughtToday: z.number().int(),
  dailyPurchaseCap: z.number().int(),
  feePct: z.number(),
  /** Listing conditions (GDD 15.4) and whether this account meets them. */
  listMinLevel: z.number().int(),
  listMinPlayHours: z.number(),
  playHours: z.number(),
  canList: z.boolean(),
  /** Next 00:00 Asia/Taipei (purchase count reset). */
  dayResetsAt: z.number().int(),
  /** Server clock (ms) when answered (countdowns without WS clock sync). */
  serverTime: z.number().int(),
});

/**
 * GET /v1/market/quote: allowed price range of some goods before listing, after the same
 * refusal checks POST /list runs (same error codes). With `price`, also the fee and net of
 * a sale at that price.
 */
const QuotePrice = z.coerce.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional();
export const QuoteQuery = z.union([
  z.strictObject({ kind: z.literal('item'), itemId: Uuid, price: QuotePrice }),
  z.strictObject({
    kind: z.enum(['material', 'rune']),
    goodsId: GoodsId,
    quantity: z.coerce.number().int().min(1).default(1),
    price: QuotePrice,
  }),
]);
export type QuoteQuery = z.infer<typeof QuoteQuery>;

export const QuoteResponse = z.strictObject({
  minPrice: z.number().int(),
  maxPrice: z.number().int(),
  /** Trusted median unit price of the recent sales (core marketTrustedMedian; null without one). */
  medianUnit: z.number().nullable(),
  feePct: z.number(),
  /** The queried price, its fee (burned at the sale) and net (to the seller); null without `price`. */
  price: z.number().int().nullable(),
  fee: z.number().int().nullable(),
  net: z.number().int().nullable(),
  /** Why POST /market/list would refuse `price` (the range above is always returned);
   *  null without `price` or when it is in range. */
  priceError: z.enum(['MARKET_PRICE_TOO_LOW', 'MARKET_PRICE_TOO_HIGH']).nullable(),
});

/** State after a write: the caller's gold / stackables and the changed listing. */
const WriteBase = {
  stateVersion: z.number().int(),
  listing: ListingDto,
  gold: z.number().int(),
  materials: z.record(z.string(), z.number()),
  runes: z.record(z.string(), z.number()),
};

export const ListResponse = z.strictObject(WriteBase);

/** Cancel / claim: `item` is the returned item (back in the bag) or null for stackables. */
export const CancelResponse = z.strictObject({ ...WriteBase, item: ItemDto.nullable() });

export const BuyResponse = z.strictObject({
  ...WriteBase,
  /** The bought item, now in the buyer's bag (null for stackables). */
  item: ItemDto.nullable(),
  boughtToday: z.number().int(),
});

/** WS market.sold (seller only). */
export interface MarketSoldMessage {
  listingId: string;
  kind: string;
  goodsId: string;
  quantity: number;
  price: number;
  fee: number;
  net: number;
}
