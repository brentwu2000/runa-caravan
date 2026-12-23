// System-channel announcements of player feats (GDD 15.5): +10 refine success. Posted after
// the write committed; a failed post is logged and never fails the player's request.
import type { GameData, ItemInstance } from '@rune/core';
import type { FastifyBaseLogger } from 'fastify';
import type { Db } from '../db/client.js';
import type { ChatService } from './chat.js';

/** Display name of an item: its legendary name, otherwise its base name. */
export function itemName(data: GameData, item: ItemInstance): string {
  const leg = item.legendaryId === undefined ? undefined : data.legendaries.get(item.legendaryId);
  const base = item.baseId === undefined ? undefined : data.items.get(item.baseId);
  return leg?.name ?? base?.name ?? item.baseId ?? '';
}

/** The refine reached online.chat.refineAnnounceLevel this time (a success crossing it). */
export function refineAnnounced(
  data: GameData,
  from: number,
  to: number,
  success: boolean,
): boolean {
  const at = data.online.chat.refineAnnounceLevel;
  return at !== undefined && success && to >= at && from < at;
}

export async function announceRefine(
  deps: { db: Db; data: GameData; chat: ChatService; log: FastifyBaseLogger },
  accountId: string,
  item: ItemInstance,
  to: number,
): Promise<void> {
  try {
    const acc = await deps.db.account.findUnique({
      where: { id: accountId },
      select: { displayName: true },
    });
    await deps.chat.postSystem(
      `${acc?.displayName ?? ''} 將「${itemName(deps.data, item)}」精煉到 +${to}！`,
      'refine.success',
    );
  } catch (e) {
    deps.log.warn({ err: e, accountId }, 'refine announcement failed');
  }
}
