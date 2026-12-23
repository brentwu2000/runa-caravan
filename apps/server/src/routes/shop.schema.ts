import { z } from 'zod';

const ShopEntry = z.strictObject({
  id: z.string(),
  price: z.number().int().min(1),
  dailyLimit: z.number().int().min(1),
  boughtToday: z.number().int().min(0),
  remaining: z.number().int().min(0),
});

export const ShopResponse = z.strictObject({
  /** Asia/Taipei day of the counts (YYYY-MM-DD). */
  day: z.string(),
  items: z.array(ShopEntry),
});
export type ShopResponse = z.infer<typeof ShopResponse>;

export const ShopBuyBody = z.strictObject({
  itemId: z.string().min(1).max(64),
  quantity: z.number().int().min(1).max(100),
});

export const ShopBuyResponse = z.strictObject({
  stateVersion: z.number().int(),
  gold: z.number().int().min(0),
  materials: z.record(z.string(), z.number().int()),
  itemId: z.string(),
  quantity: z.number().int(),
  costGold: z.number().int().min(0),
  /** What is left of today's limit for this item. */
  remaining: z.number().int().min(0),
});
export type ShopBuyResponse = z.infer<typeof ShopBuyResponse>;
