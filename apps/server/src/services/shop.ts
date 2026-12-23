// NPC shop (旅團雜貨商, M13): GET the catalogue with today's remaining counts, buy materials
// for gold. A purchase runs inside the caller's LockedTx (players row locked): the per-day
// counter in shop_purchases (Asia/Taipei day) is read and bumped under that lock, so two
// concurrent purchases of the same account are serialized and can never pass the limit
// together. Gold goes to economy_gold_ledger source 'shop'; the units land in
// players.materials (materials are counters, not item rows: no item_audit).
import { shopOffer, shopPurchase, shopRemaining, type GameData } from '@rune/core';
import type { Prisma } from '../db/client.js';
import type { LockedTx, PlayerRow, TxClient } from '../db/tx.js';
import { AppError } from '../errors.js';
import { recordGold } from './economy.js';
import { taipeiDay } from './party.js';
import { jsonCounts } from './player.js';
import { spendGold } from './resources.js';

export interface ShopEntry {
  id: string;
  price: number;
  dailyLimit: number;
  boughtToday: number;
  remaining: number;
}

export interface ShopCatalogue {
  /** Asia/Taipei day the counts belong to (YYYY-MM-DD); the limit resets at 00:00 there. */
  day: string;
  items: ShopEntry[];
}

export interface ShopBuyResult {
  stateVersion: number;
  gold: number;
  materials: Record<string, number>;
  itemId: string;
  quantity: number;
  costGold: number;
  remaining: number;
}

const ERRORS = {
  UNKNOWN_ITEM: [400, 'UNKNOWN_SHOP_ITEM', 'the shop does not sell that'],
  INVALID_QUANTITY: [400, 'INVALID_QUANTITY', 'quantity must be a positive integer'],
  DAILY_LIMIT: [409, 'SHOP_DAILY_LIMIT', 'daily purchase limit reached'],
} as const;

function dayDate(day: string): Date {
  return new Date(`${day}T00:00:00Z`);
}

async function boughtToday(
  tx: TxClient,
  accountId: string,
  day: string,
): Promise<Map<string, number>> {
  const rows = await tx.shopPurchase.findMany({
    where: { playerId: accountId, day: dayDate(day) },
    select: { itemId: true, count: true },
  });
  return new Map(rows.map((r) => [r.itemId, r.count]));
}

export async function shopCatalogue(
  data: GameData,
  tx: TxClient,
  accountId: string,
  now: number,
): Promise<ShopCatalogue> {
  const day = taipeiDay(now);
  const bought = await boughtToday(tx, accountId, day);
  return {
    day,
    items: data.online.shop.items.map((o) => {
      const n = bought.get(o.id) ?? 0;
      return { ...o, boughtToday: n, remaining: shopRemaining(o, n) };
    }),
  };
}

export async function shopBuy(
  data: GameData,
  tx: LockedTx,
  accountId: string,
  player: PlayerRow,
  input: { itemId: string; quantity: number },
  now: number,
): Promise<ShopBuyResult> {
  if (shopOffer(data, input.itemId) === undefined) {
    const [status, code, msg] = ERRORS.UNKNOWN_ITEM;
    throw new AppError(status, code, msg);
  }
  const day = taipeiDay(now);
  const before = (await boughtToday(tx, accountId, day)).get(input.itemId) ?? 0;
  const r = shopPurchase(data, input.itemId, input.quantity, before);
  if (!r.ok) {
    const [status, code, msg] = ERRORS[r.error];
    throw new AppError(status, code, msg);
  }
  const gold = spendGold(player.gold, r.value.gold);
  const materials = jsonCounts(player.materials);
  materials[input.itemId] = (materials[input.itemId] ?? 0) + input.quantity;
  await tx.shopPurchase.upsert({
    where: {
      day_playerId_itemId: { day: dayDate(day), playerId: accountId, itemId: input.itemId },
    },
    create: {
      day: dayDate(day),
      playerId: accountId,
      itemId: input.itemId,
      count: input.quantity,
      gold: BigInt(r.value.gold),
    },
    update: {
      count: { increment: input.quantity },
      gold: { increment: BigInt(r.value.gold) },
    },
  });
  await recordGold(tx, now, accountId, 'shop', -r.value.gold);
  const stateVersion = player.stateVersion + 1;
  await tx.player.update({
    where: { accountId },
    data: { gold, materials: materials as Prisma.InputJsonValue, stateVersion },
  });
  return {
    stateVersion,
    gold: Number(gold),
    materials,
    itemId: input.itemId,
    quantity: input.quantity,
    costGold: r.value.gold,
    remaining: r.value.remaining,
  };
}
