// The only code that creates, destroys, transfers or modifies item rows (CLAUDE.md rule 6).
// Every function needs a LockedTx holding the owner's players row and writes item_audit
// in the same transaction. Item ids are server-assigned uuids (core never invents them).
import { randomUUID } from 'node:crypto';
import type { ItemInstance } from '@rune/core';
import type { Prisma } from '../db/client.js';
import type { ItemLocation } from '../db/generated/enums.js';
import { assertLocked, type LockedTx } from '../db/tx.js';
import { AppError } from '../errors.js';

export interface ItemRecord {
  id: string;
  ownerPlayerId: string;
  location: ItemLocation;
  characterId: string | null;
  equipSlot: string | null;
  /** Core item data with `uid` = id. */
  item: ItemInstance;
}

export interface NewItem {
  item: ItemInstance;
  location: ItemLocation;
  /** Required for location 'equipped' (the slot is item.slot). */
  characterId?: string;
}

interface ItemRow {
  id: string;
  ownerPlayerId: string;
  location: ItemLocation;
  characterId: string | null;
  equipSlot: string | null;
  data: Prisma.JsonValue;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function stripUid(item: ItemInstance): ItemInstance {
  const copy = JSON.parse(JSON.stringify(item)) as ItemInstance;
  delete copy.uid;
  return copy;
}

function columns(item: ItemInstance): {
  baseId: string;
  slot: string;
  rarity: string;
  ilvl: number;
  refine: number;
  identified: boolean;
  bound: boolean;
} {
  if (item.baseId === undefined) throw new Error('inventory: item without baseId');
  return {
    baseId: item.baseId,
    slot: item.slot,
    rarity: item.rarity ?? 'common',
    ilvl: item.ilvl ?? 1,
    refine: item.refine ?? 0,
    identified: item.identified ?? true,
    bound: item.bound ?? false,
  };
}

export function toRecord(row: ItemRow): ItemRecord {
  const item = { ...(row.data as unknown as ItemInstance), uid: row.id };
  return {
    id: row.id,
    ownerPlayerId: row.ownerPlayerId,
    location: row.location,
    characterId: row.characterId,
    equipSlot: row.equipSlot,
    item,
  };
}

function json(v: unknown): Prisma.InputJsonValue {
  return v as Prisma.InputJsonValue;
}

/** Inserts items owned by `ownerId` (audit: create). Returns them in input order with ids. */
export async function createItems(
  tx: LockedTx,
  ownerId: string,
  items: readonly NewItem[],
  reason: string,
): Promise<ItemRecord[]> {
  assertLocked(tx, ownerId);
  if (items.length === 0) return [];
  const rows = items.map((n) => {
    if (n.location === 'equipped' && n.characterId === undefined) {
      throw new Error('inventory: equipped item needs a characterId');
    }
    const data = stripUid(n.item);
    return {
      id: randomUUID(),
      ownerPlayerId: ownerId,
      location: n.location,
      characterId: n.location === 'equipped' ? (n.characterId ?? null) : null,
      equipSlot: n.location === 'equipped' ? n.item.slot : null,
      ...columns(data),
      data: json(data),
    };
  });
  await tx.item.createMany({ data: rows });
  await tx.itemAudit.createMany({
    data: rows.map((r) => ({
      itemId: r.id,
      action: 'create' as const,
      toPlayer: ownerId,
      reason,
      snapshot: r.data,
    })),
  });
  return rows.map((r) => toRecord({ ...r, data: r.data as Prisma.JsonValue }));
}

export interface EscrowOption {
  /** Allow items escrowed by the marketplace (location 'market' / 'mail'). Only
   *  services/market.ts passes true; every other caller gets 409 ITEM_IN_MARKET. */
  escrow?: boolean;
}

/**
 * Loads items by id that belong to `ownerId`, locking the rows. Any id that does not exist
 * or belongs to someone else -> ITEM_NOT_FOUND (both cases look the same to the caller).
 * Escrowed items -> ITEM_IN_MARKET unless `opts.escrow`.
 */
export async function getOwnedItems(
  tx: LockedTx,
  ownerId: string,
  ids: readonly string[],
  opts: EscrowOption = {},
): Promise<ItemRecord[]> {
  assertLocked(tx, ownerId);
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  if (!unique.every((id) => UUID.test(id))) {
    throw new AppError(404, 'ITEM_NOT_FOUND', 'item not found');
  }
  const rows = await tx.$queryRaw<ItemRow[]>`
    SELECT id::text AS id, owner_player_id::text AS "ownerPlayerId", location::text AS location,
           character_id::text AS "characterId", equip_slot AS "equipSlot", data
    FROM items WHERE id = ANY(${unique}::uuid[]) AND owner_player_id = ${ownerId}::uuid
    FOR UPDATE`;
  if (rows.length !== unique.length) {
    throw new AppError(404, 'ITEM_NOT_FOUND', 'item not found');
  }
  if (opts.escrow !== true && rows.some((r) => r.location === 'market' || r.location === 'mail')) {
    throw new AppError(409, 'ITEM_IN_MARKET', 'the item is listed on the marketplace');
  }
  const byId = new Map(rows.map((r) => [r.id, toRecord(r)]));
  return unique.map((id) => byId.get(id) as ItemRecord);
}

/** Deletes items of `ownerId` (audit: destroy, snapshot = the item before). */
export async function destroyItems(
  tx: LockedTx,
  ownerId: string,
  ids: readonly string[],
  reason: string,
): Promise<ItemRecord[]> {
  const records = await getOwnedItems(tx, ownerId, ids);
  if (records.length === 0) return [];
  await tx.item.deleteMany({ where: { id: { in: records.map((r) => r.id) } } });
  await tx.itemAudit.createMany({
    data: records.map((r) => ({
      itemId: r.id,
      action: 'destroy' as const,
      fromPlayer: ownerId,
      reason,
      snapshot: json(stripUid(r.item)),
    })),
  });
  return records;
}

/** Moves an item to another player (audit: transfer); both players must be locked. */
export async function transferItem(
  tx: LockedTx,
  itemId: string,
  fromId: string,
  toId: string,
  location: ItemLocation,
  reason: string,
  opts: EscrowOption = {},
): Promise<ItemRecord> {
  assertLocked(tx, toId);
  if (location === 'equipped') throw new Error('inventory: transfer cannot equip');
  const [rec] = await getOwnedItems(tx, fromId, [itemId], opts);
  if (rec === undefined) throw new AppError(404, 'ITEM_NOT_FOUND', 'item not found');
  await tx.item.update({
    where: { id: itemId },
    data: { ownerPlayerId: toId, location, characterId: null, equipSlot: null },
  });
  await tx.itemAudit.create({
    data: {
      itemId,
      action: 'transfer',
      fromPlayer: fromId,
      toPlayer: toId,
      reason,
      snapshot: json(stripUid(rec.item)),
    },
  });
  return { ...rec, ownerPlayerId: toId, location, characterId: null, equipSlot: null };
}

export interface ItemPatch {
  /** New item data (uid ignored). */
  item?: ItemInstance;
  location?: ItemLocation;
  /** For location 'equipped'. */
  characterId?: string;
}

/** Changes an item's data and / or location (audit: modify, snapshot = after). */
export async function modifyItem(
  tx: LockedTx,
  ownerId: string,
  itemId: string,
  patch: ItemPatch,
  reason: string,
  opts: EscrowOption = {},
): Promise<ItemRecord> {
  const [rec] = await getOwnedItems(tx, ownerId, [itemId], opts);
  if (rec === undefined) throw new AppError(404, 'ITEM_NOT_FOUND', 'item not found');
  const item = stripUid(patch.item ?? rec.item);
  const location = patch.location ?? rec.location;
  const equipped = location === 'equipped';
  const characterId = equipped ? (patch.characterId ?? rec.characterId) : null;
  if (equipped && characterId === null) throw new Error('inventory: equipped needs a character');
  const equipSlot = equipped ? item.slot : null;
  await tx.item.update({
    where: { id: itemId },
    data: { ...columns(item), data: json(item), location, characterId, equipSlot },
  });
  await tx.itemAudit.create({
    data: {
      itemId,
      action: 'modify',
      fromPlayer: ownerId,
      toPlayer: ownerId,
      reason,
      snapshot: json(item),
    },
  });
  return { ...rec, location, characterId, equipSlot, item: { ...item, uid: itemId } };
}
