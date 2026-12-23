// Item operations (GDD 9.5-9.7, 10): salvage, identify, refine, reforge, sockets and cards,
// gold-card fusion, the pickup filter and the quick compare. Writes run inside a LockedTx
// holding the players row, change items only through services/inventory.ts and bump
// stateVersion. Changing an equipped item changes the loadout, so it needs a recent
// settlement (DECISIONS) and the caller re-warms the efficiency cache.
import { recordGold } from './economy.js';
import {
  addSocket,
  attemptRefine,
  extractCards,
  fnv1a32,
  fuseGoldCard,
  identifyCost,
  identifyItem,
  loadoutHash,
  quickCompare,
  refineCost,
  rerollAffix,
  salvageOre,
  socketCard,
  type CardCollection,
  type CompareResult,
  type FilterRule,
  type GameData,
  type GearItem,
  type ItemInstance,
} from '@rune/core';
import type { Db, Prisma } from '../db/client.js';
import type { LockedTx, PlayerRow } from '../db/tx.js';
import { AppError } from '../errors.js';
import { assertRecentlySettled } from './idle.js';
import { destroyItems, getOwnedItems, modifyItem, toRecord, type ItemRecord } from './inventory.js';
import { canEquip } from './party.js';
import { jsonCounts, loadIdleState } from './player.js';
import {
  hasMaterials,
  memberIndex,
  playerRng,
  rngColumn,
  spendGold,
  spendMaterials,
} from './resources.js';

/** Result of a single-item write. */
export interface ItemWrite {
  item: ItemRecord;
  stateVersion: number;
  gold: number;
  materials: Record<string, number>;
  /** An equipped item changed: re-warm the efficiency cache. */
  loadoutChanged: boolean;
}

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

/** A bag or equipped item of the player, locked; equipped ones need a recent settlement. */
async function workItem(
  tx: LockedTx,
  accountId: string,
  player: PlayerRow,
  itemId: string,
  now: number,
): Promise<ItemRecord> {
  const [rec] = await getOwnedItems(tx, accountId, [itemId]);
  if (rec === undefined) throw new AppError(404, 'ITEM_NOT_FOUND', 'item not found');
  if (rec.location === 'equipped') assertRecentlySettled(player, now);
  else if (rec.location !== 'inventory') {
    throw new AppError(409, 'ITEM_NOT_IN_INVENTORY', 'the item is not in the bag');
  }
  return rec;
}

function requireIdentified(rec: ItemRecord): void {
  if (rec.item.identified === false) {
    throw new AppError(409, 'ITEM_UNIDENTIFIED', 'identify the item first');
  }
}

/** Stored items always come from createItem; fill defaults defensively for core's GearItem. */
function asGear(item: ItemInstance): GearItem {
  return {
    ...item,
    baseId: item.baseId ?? '',
    rarity: item.rarity ?? 'common',
    ilvl: item.ilvl ?? 1,
    affixes: item.affixes ?? [],
    effects: item.effects ?? [],
    cards: item.cards ?? [],
    sockets: item.sockets ?? 0,
    refine: item.refine ?? 0,
    identified: item.identified ?? true,
    bound: item.bound ?? false,
    rerollLock: item.rerollLock ?? -1,
  };
}

async function saveWrite(
  tx: LockedTx,
  now: number,
  accountId: string,
  player: PlayerRow,
  rec: ItemRecord,
  item: ItemInstance,
  reason: string,
  res: { gold: bigint; materials: Record<string, number>; rng?: bigint },
): Promise<ItemWrite> {
  const updated = await modifyItem(tx, accountId, rec.id, { item }, reason);
  const stateVersion = player.stateVersion + 1;
  if (res.gold !== player.gold) {
    if (reason !== 'identify' && reason !== 'refine') throw new Error(`untracked gold: ${reason}`);
    await recordGold(tx, now, accountId, reason, res.gold - player.gold);
  }
  await tx.player.update({
    where: { accountId },
    data: {
      gold: res.gold,
      materials: res.materials as Prisma.InputJsonValue,
      ...(res.rng === undefined ? {} : { rngState: res.rng }),
      stateVersion,
    },
  });
  return {
    item: updated,
    stateVersion,
    gold: Number(res.gold),
    materials: res.materials,
    loadoutChanged: rec.location === 'equipped',
  };
}

// ------------------------------------------------------------------ identify

export async function identify(
  data: GameData,
  tx: LockedTx,
  accountId: string,
  player: PlayerRow,
  input: { itemId: string; payWith: 'gold' | 'scroll' },
  now: number,
): Promise<ItemWrite & { costGold: number }> {
  const rec = await workItem(tx, accountId, player, input.itemId, now);
  if (rec.item.identified !== false) {
    throw new AppError(409, 'ALREADY_IDENTIFIED', 'the item is already identified');
  }
  let gold = player.gold;
  let materials = jsonCounts(player.materials);
  let costGold = 0;
  if (input.payWith === 'gold') {
    costGold = identifyCost(data.loot, rec.item);
    gold = spendGold(gold, costGold);
  } else {
    materials = spendMaterials(materials, data.loot.identifyScrollCost);
  }
  const item = identifyItem(data.loot, rec.item);
  const w = await saveWrite(tx, now, accountId, player, rec, item, 'identify', { gold, materials });
  return { ...w, costGold };
}

// ------------------------------------------------------------------ refine

export interface RefineWrite extends ItemWrite {
  success: boolean;
  from: number;
  to: number;
  guardUsed: boolean;
  cost: { ore: number; gold: number };
}

export async function refine(
  data: GameData,
  tx: LockedTx,
  accountId: string,
  player: PlayerRow,
  input: { itemId: string; guard: boolean },
  now: number,
): Promise<RefineWrite> {
  const cfg = data.loot;
  const rec = await workItem(tx, accountId, player, input.itemId, now);
  requireIdentified(rec);
  const target = (rec.item.refine ?? 0) + 1;
  if (target > cfg.refine.maxLevel) {
    throw new AppError(409, 'REFINE_MAX_LEVEL', 'the item is at the maximum refine level');
  }
  // charge before rolling: both are checked up front so a failure costs nothing
  const cost = refineCost(cfg, rec.item, target);
  const gold = spendGold(player.gold, cost.gold);
  let materials = spendMaterials(jsonCounts(player.materials), { [cfg.materialId]: cost.ore });
  // a guard stone only matters where a failure would downgrade (GDD 9.5)
  if (
    input.guard &&
    target >= cfg.refine.downgradeFrom &&
    !hasMaterials(materials, cfg.guardCost)
  ) {
    throw new AppError(409, 'NOT_ENOUGH_MATERIALS', 'no guard stone');
  }
  const rng = playerRng(player);
  // smithy level: the camp (GDD 9.5) does not exist yet -> 0
  const r = attemptRefine(cfg, rng, rec.item, { guard: input.guard, smithLevel: 0 });
  if (!r.ok) throw new AppError(409, 'REFINE_MAX_LEVEL', 'the item is at the maximum refine level');
  if (r.value.guardUsed) materials = spendMaterials(materials, cfg.guardCost);
  const w = await saveWrite(tx, now, accountId, player, rec, r.value.item, 'refine', {
    gold,
    materials,
    rng: rngColumn(rng),
  });
  const { success, from, to, guardUsed } = r.value;
  return { ...w, success, from, to, guardUsed, cost };
}

// ------------------------------------------------------------------ reforge

const REROLL_ERRORS = {
  BAD_INDEX: [400, 'BAD_AFFIX_INDEX', 'no affix at that index'],
  UNIDENTIFIED: [409, 'ITEM_UNIDENTIFIED', 'identify the item first'],
  LOCKED_TO_OTHER: [409, 'REFORGE_LOCKED', 'only the previously reforged affix can be rerolled'],
  NO_AFFIX: [409, 'NO_AFFIX_AVAILABLE', 'no other affix can roll here'],
} as const;

export async function reforge(
  data: GameData,
  tx: LockedTx,
  accountId: string,
  player: PlayerRow,
  input: { itemId: string; affixIndex: number },
  now: number,
): Promise<ItemWrite> {
  const rec = await workItem(tx, accountId, player, input.itemId, now);
  requireIdentified(rec);
  const rng = playerRng(player);
  const r = rerollAffix(data, rng, asGear(rec.item), input.affixIndex);
  if (!r.ok) {
    const [status, code, msg] = REROLL_ERRORS[r.error];
    throw new AppError(status, code, msg);
  }
  const materials = spendMaterials(jsonCounts(player.materials), data.loot.rerollCost);
  return saveWrite(tx, now, accountId, player, rec, r.value, 'reforge', {
    gold: player.gold,
    materials,
    rng: rngColumn(rng),
  });
}

// ------------------------------------------------------------------ sockets and cards

export type SocketInput =
  | { action: 'addSocket'; itemId: string }
  | { action: 'insertCard'; itemId: string; cardId: string; gold: boolean };

const SOCKET_ERRORS = {
  RARITY_TOO_LOW: [409, 'RARITY_TOO_LOW', 'only epic or better items take sockets'],
  MAX_SOCKETS: [409, 'MAX_SOCKETS', 'the item has the maximum number of sockets'],
  UNKNOWN_CARD: [400, 'UNKNOWN_CARD', 'unknown card'],
  NO_CARD: [409, 'CARD_NOT_OWNED', 'no loose card of that kind'],
  UNIDENTIFIED: [409, 'ITEM_UNIDENTIFIED', 'identify the item first'],
  NO_FREE_SOCKET: [409, 'NO_FREE_SOCKET', 'the item has no free socket'],
  WRONG_SLOT: [409, 'CARD_WRONG_SLOT', 'the card does not fit this item slot'],
} as const;

async function loadCards(tx: LockedTx, accountId: string): Promise<CardCollection> {
  const rows = await tx.cardCollection.findMany({ where: { playerId: accountId } });
  const out: CardCollection = {};
  for (const c of rows) out[c.cardId] = { count: c.count, gold: c.gold };
  return out;
}

async function saveCard(
  tx: LockedTx,
  accountId: string,
  cardId: string,
  rec: { count: number; gold: number },
): Promise<void> {
  await tx.cardCollection.update({
    where: { playerId_cardId: { playerId: accountId, cardId } },
    data: { count: rec.count, gold: rec.gold },
  });
}

export async function socket(
  data: GameData,
  tx: LockedTx,
  accountId: string,
  player: PlayerRow,
  input: SocketInput,
  now: number,
): Promise<ItemWrite & { cards: CardCollection }> {
  const rec = await workItem(tx, accountId, player, input.itemId, now);
  if (input.action === 'addSocket') {
    const r = addSocket(data.loot, rec.item);
    if (!r.ok) {
      const [status, code, msg] = SOCKET_ERRORS[r.error];
      throw new AppError(status, code, msg);
    }
    const materials = spendMaterials(jsonCounts(player.materials), data.loot.socketCost);
    const w = await saveWrite(tx, now, accountId, player, rec, r.value, 'add_socket', {
      gold: player.gold,
      materials,
    });
    return { ...w, cards: {} };
  }
  const col = await loadCards(tx, accountId);
  const r = socketCard(data, col, rec.item, input.cardId, input.gold);
  if (!r.ok) {
    const [status, code, msg] = SOCKET_ERRORS[r.error];
    throw new AppError(status, code, msg);
  }
  const card = r.value.collection[input.cardId] ?? { count: 0, gold: 0 };
  await saveCard(tx, accountId, input.cardId, card);
  const w = await saveWrite(tx, now, accountId, player, rec, r.value.item, 'insert_card', {
    gold: player.gold,
    materials: jsonCounts(player.materials),
  });
  return { ...w, cards: { [input.cardId]: card } };
}

export async function fuseCard(
  data: GameData,
  tx: LockedTx,
  accountId: string,
  player: PlayerRow,
  cardId: string,
): Promise<{ cards: CardCollection; stateVersion: number }> {
  if (!data.cards.has(cardId)) throw new AppError(400, 'UNKNOWN_CARD', 'unknown card');
  const r = fuseGoldCard(data, await loadCards(tx, accountId), cardId);
  if (!r.ok) throw new AppError(409, 'NOT_ENOUGH_CARDS', 'not enough loose cards to fuse');
  const card = r.value[cardId] ?? { count: 0, gold: 0 };
  await saveCard(tx, accountId, cardId, card);
  const stateVersion = player.stateVersion + 1;
  await tx.player.update({ where: { accountId }, data: { stateVersion } });
  return { cards: { [cardId]: card }, stateVersion };
}

/**
 * Soul pliers (抽魂鉗, GDD 10): every card socketed in a bag item goes back to the loose card
 * pool (gold cards stay gold) and the item is destroyed (item_audit destroy, reason
 * 'extract_cards'); loot.extractCost is spent. Equipped items must be unequipped first.
 */
export async function extractItemCards(
  data: GameData,
  tx: LockedTx,
  accountId: string,
  player: PlayerRow,
  itemId: string,
): Promise<{
  stateVersion: number;
  destroyedItemId: string;
  extracted: string[];
  cards: CardCollection;
  materials: Record<string, number>;
}> {
  const [rec] = await getOwnedItems(tx, accountId, [itemId]);
  if (rec === undefined) throw new AppError(404, 'ITEM_NOT_FOUND', 'item not found');
  if (rec.location !== 'inventory') {
    throw new AppError(409, 'ITEM_NOT_IN_INVENTORY', 'unequip the item first');
  }
  if ((rec.item.cards ?? []).length === 0) {
    throw new AppError(409, 'NO_CARDS_SOCKETED', 'the item has no socketed cards');
  }
  const materials = spendMaterials(jsonCounts(player.materials), data.loot.extractCost);
  const col = await loadCards(tx, accountId);
  const r = extractCards(col, rec.item);
  const changed: CardCollection = {};
  for (const id of new Set(r.cards)) {
    const card = r.collection[id] ?? { count: 0, gold: 0 };
    changed[id] = card;
    await tx.cardCollection.upsert({
      where: { playerId_cardId: { playerId: accountId, cardId: id } },
      create: { playerId: accountId, cardId: id, count: card.count, gold: card.gold },
      update: { count: card.count, gold: card.gold },
    });
  }
  await destroyItems(tx, accountId, [rec.id], 'extract_cards');
  const stateVersion = player.stateVersion + 1;
  await tx.player.update({
    where: { accountId },
    data: { materials: materials as Prisma.InputJsonValue, stateVersion },
  });
  return { stateVersion, destroyedItemId: rec.id, extracted: r.cards, cards: changed, materials };
}

// ------------------------------------------------------------------ pickup filter

/**
 * Replaces the pickup filter (GDD 9.7); settlement reads it from players.filter_rules.
 * Shape is checked by the route's zod schema; ids are checked against game data here.
 * No settlement is required: the filter does not change what drops, only what is kept.
 */
export async function setFilter(
  data: GameData,
  tx: LockedTx,
  accountId: string,
  player: PlayerRow,
  rules: readonly FilterRule[],
): Promise<{ rules: FilterRule[]; stateVersion: number }> {
  for (const [i, r] of rules.entries()) {
    if (r.when.classId !== undefined && !data.classes.has(r.when.classId)) {
      throw new AppError(400, 'UNKNOWN_CLASS', `rules.${i}.when.classId: unknown class`);
    }
    if (r.when.affix !== undefined && !data.affixes.has(r.when.affix)) {
      throw new AppError(400, 'UNKNOWN_AFFIX', `rules.${i}.when.affix: unknown affix`);
    }
  }
  const stateVersion = player.stateVersion + 1;
  await tx.player.update({
    where: { accountId },
    data: { filterRules: rules as unknown as Prisma.InputJsonValue, stateVersion },
  });
  return { rules: [...rules], stateVersion };
}

// ------------------------------------------------------------------ quick compare

/** Seconds of the quick compare fight (GDD 9.6). */
export const PREVIEW_SECONDS = 30;

/**
 * GDD 9.6 quick compare, read-only: the current party on the current map with and without
 * the bag item on `characterId`, same seed (FNV-1a 32 of loadoutHash + item id), 30 s each.
 */
export async function preview(
  data: GameData,
  db: Db,
  accountId: string,
  input: { characterId: string; itemId: string },
): Promise<CompareResult & { slot: string; seconds: number }> {
  return db.$transaction(
    async (tx) => {
      const player = await tx.player.findUnique({ where: { accountId } });
      if (player === null) throw new AppError(404, 'PLAYER_NOT_FOUND', 'player not found');
      const row = await tx.item.findFirst({
        where: {
          id: input.itemId,
          ownerPlayerId: accountId,
          location: 'inventory',
        },
      });
      if (row === null) throw new AppError(404, 'ITEM_NOT_FOUND', 'item not found');
      const rec = toRecord(row);
      // hidden affixes must not leak through the compare numbers
      requireIdentified(rec);
      const st = await loadIdleState(tx, data, accountId);
      const index = memberIndex(st, input.characterId);
      const ch = st.party[index];
      if (ch === undefined || !canEquip(data, ch, rec.item)) {
        throw new AppError(409, 'CLASS_CANNOT_USE', 'this class cannot use the item');
      }
      const seed = fnv1a32(`${loadoutHash(st.party)}:${rec.id}`);
      const r = quickCompare(
        data,
        st.party,
        index,
        rec.item,
        rec.item.slot,
        player.mapId,
        seed,
        PREVIEW_SECONDS,
      );
      return { ...r, slot: rec.item.slot, seconds: PREVIEW_SECONDS };
    },
    { isolationLevel: 'RepeatableRead' },
  );
}
