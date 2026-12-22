// Item operations on the player's bag. M6 has salvage (the smallest write API that takes item
// ids, used by the tampering tests); identify / refine / reforge / socket arrive in M7.
import { salvageOre, type GameData } from '@rune/core';
import type { Prisma } from '../db/client.js';
import type { LockedTx, PlayerRow } from '../db/tx.js';
import { AppError } from '../errors.js';
import { destroyItems, getOwnedItems } from './inventory.js';
import { jsonCounts } from './player.js';

export async function salvageItems(
  data: GameData,
  tx: LockedTx,
  accountId: string,
  player: PlayerRow,
  itemIds: readonly string[],
): Promise<{ ore: number; materials: Record<string, number>; stateVersion: number }> {
  // Unknown ids and other players' ids both fail here with ITEM_NOT_FOUND.
  const items = await getOwnedItems(tx, accountId, itemIds);
  for (const it of items) {
    if (it.location !== 'inventory') {
      throw new AppError(409, 'ITEM_NOT_IN_INVENTORY', 'only bag items can be salvaged');
    }
  }
  const ore = items.reduce((s, it) => s + salvageOre(data, it.item), 0);
  await destroyItems(tx, accountId, itemIds, 'salvage');
  const materials = jsonCounts(player.materials);
  materials[data.loot.materialId] = (materials[data.loot.materialId] ?? 0) + ore;
  const stateVersion = player.stateVersion + 1;
  await tx.player.update({
    where: { accountId },
    data: { materials: materials as Prisma.InputJsonValue, stateVersion },
  });
  return { ore, materials, stateVersion };
}
