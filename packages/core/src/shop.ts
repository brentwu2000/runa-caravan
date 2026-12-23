// NPC shop (旅團雜貨商, M13): online.shop lists materials sold for gold with a per-account
// daily limit. Pure quote rules; the server checks gold, keeps the per-day counter under the
// players row lock and writes the purchase.
import type { GameData } from './data.js';
import { err, ok, type Outcome } from './item.js';

export interface ShopOffer {
  id: string;
  price: number;
  dailyLimit: number;
}

export type ShopError = 'UNKNOWN_ITEM' | 'INVALID_QUANTITY' | 'DAILY_LIMIT';

export function shopOffer(data: GameData, itemId: string): ShopOffer | undefined {
  return data.online.shop.items.find((o) => o.id === itemId);
}

/** Units still purchasable today after `boughtToday`. */
export function shopRemaining(offer: ShopOffer, boughtToday: number): number {
  return Math.max(0, offer.dailyLimit - boughtToday);
}

/** Gold for `quantity` units and what remains of today's limit afterwards. */
export function shopPurchase(
  data: GameData,
  itemId: string,
  quantity: number,
  boughtToday: number,
): Outcome<{ gold: number; remaining: number }, ShopError> {
  const offer = shopOffer(data, itemId);
  if (offer === undefined) return err('UNKNOWN_ITEM');
  if (!Number.isInteger(quantity) || quantity < 1) return err('INVALID_QUANTITY');
  const left = shopRemaining(offer, boughtToday);
  if (quantity > left) return err('DAILY_LIMIT');
  return ok({ gold: offer.price * quantity, remaining: left - quantity });
}
