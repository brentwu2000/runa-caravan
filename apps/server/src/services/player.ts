// Player state: account creation (party + starter gear), loading the idle state for core,
// and the read model of GET /me.
import {
  cardBookBonus,
  createCharacter,
  createItem,
  fnv1a32,
  Rng,
  type CardCollection,
  type Character,
  type Effect,
  type FilterRule,
  type GameData,
  type ItemInstance,
  type SlotId,
} from '@rune/core';
import type { Db, Prisma } from '../db/client.js';
import type { LockedTx, PlayerRow, TxClient } from '../db/tx.js';
import { inTransaction, lockPlayers } from '../db/tx.js';
import { guildEffectsOf } from './guild.js';
import { createItems, toRecord, type ItemRecord } from './inventory.js';

export interface CharacterRow {
  id: string;
  slot: number;
  classId: string;
  level: number;
  xp: number;
  stats: Prisma.JsonValue;
  skills: Prisma.JsonValue;
  skillRunes: Prisma.JsonValue;
  autoCast: Prisma.JsonValue;
}

export interface IdleState {
  characterIds: string[];
  /** Party for core (bonusEffects = card-book page bonus + guild tech effects). */
  party: Character[];
  /** Guild tech effects (GDD 15.3) included in bonusEffects; settle's extraBonus. */
  guildEffects: Effect[];
  bag: ItemRecord[];
  equipped: ItemRecord[];
  cards: CardCollection;
}

/** Map unlocking (DECISIONS): a map opens once its unlockAfter map is open and the party's
 * highest level reaches the map's minimum level. Returns the full unlocked list. */
export function unlockedMapsFor(
  data: GameData,
  current: readonly string[],
  level: number,
): string[] {
  const open = new Set(current);
  let changed = true;
  while (changed) {
    changed = false;
    for (const m of data.maps.values()) {
      if (open.has(m.id)) continue;
      const prevOpen = m.unlockAfter === undefined || open.has(m.unlockAfter);
      if (prevOpen && level >= m.levelRange[0]) {
        open.add(m.id);
        changed = true;
      }
    }
  }
  return [...data.maps.keys()].filter((id) => open.has(id));
}

export function jsonStrings(v: Prisma.JsonValue): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

export function jsonCounts(v: Prisma.JsonValue): Record<string, number> {
  const out: Record<string, number> = {};
  if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
    for (const [k, n] of Object.entries(v)) if (typeof n === 'number') out[k] = n;
  }
  return out;
}

export interface NewAccount {
  guestId?: string;
  steamId?: string;
  displayName: string;
  /** Demo guest account (DEMO_GUEST_LOGIN): limited and purgeable. */
  isDemo?: boolean;
  /**
   * Runs first inside the creating transaction (e.g. the demo cap check under an advisory
   * lock); throwing aborts the creation.
   */
  guard?: (tx: TxClient) => Promise<void>;
}

/**
 * Creates an account and its player in one transaction: party of online.account.partySize
 * starter characters, each with online.account.starterItems equipped (created through the
 * inventory service). The player's RNG seed is FNV-1a 32 of the account id (reproducible,
 * no other entropy source for game results).
 */
export async function createAccount(
  db: Db,
  data: GameData,
  dataVersion: string,
  input: NewAccount,
  now: number,
): Promise<string> {
  const acct = data.online.account;
  return inTransaction(db, async (tx) => {
    if (input.guard !== undefined) await input.guard(tx);
    const account = await tx.account.create({
      data: {
        displayName: input.displayName,
        guestId: input.guestId ?? null,
        steamId: input.steamId ?? null,
        isDemo: input.isDemo ?? false,
        createdAt: new Date(now),
      },
    });
    const accountId = account.id;
    const rng = new Rng(fnv1a32(accountId));
    await tx.player.create({
      data: {
        accountId,
        level: 1,
        gold: 0n,
        mapId: acct.startMapId,
        unlockedMaps: unlockedMapsFor(data, [acct.startMapId], 1),
        lastSettledAt: new Date(now),
        rngState: 0n,
        legendaryPity: 0,
        filterRules: data.loot.defaultFilter as unknown as Prisma.InputJsonValue,
        bagCapacity: data.loot.inventorySize,
        gameDataVersion: dataVersion,
      },
    });
    const { locked } = await lockPlayers(tx, [accountId]);
    for (let slot = 0; slot < acct.partySize; slot++) {
      const ch = createCharacter(data);
      const row = await locked.character.create({
        data: {
          playerId: accountId,
          slot,
          classId: ch.classId,
          level: ch.level,
          xp: ch.xp,
          stats: ch.allocated,
          skills: ch.skills,
          skillRunes: ch.skillRunes,
        },
      });
      const items = acct.starterItems.map((s) => ({
        item: createItem(data, rng, s.baseId, s.rarity, s.ilvl) as ItemInstance,
        location: 'equipped' as const,
        characterId: row.id,
      }));
      await createItems(locked, accountId, items, 'starter_kit');
    }
    await locked.player.update({
      where: { accountId },
      data: { rngState: BigInt(rng.getState() >>> 0) },
    });
    return accountId;
  });
}

export function toCharacter(row: CharacterRow, equipped: readonly ItemRecord[]): Character {
  const equipment: Partial<Record<SlotId, ItemInstance>> = {};
  for (const e of equipped) {
    if (e.characterId === row.id && e.equipSlot !== null) {
      equipment[e.equipSlot as SlotId] = e.item;
    }
  }
  const ch: Character = {
    level: row.level,
    xp: row.xp,
    classId: row.classId,
    allocated: row.stats as unknown as Character['allocated'],
    skills: row.skills as unknown as Character['skills'],
    skillRunes: row.skillRunes as unknown as Character['skillRunes'],
    equipment,
    buffs: [],
    bonusEffects: [],
  };
  const order = jsonStrings(row.autoCast);
  return order.length > 0 ? { ...ch, autoCast: order } : ch;
}

/** Reads characters, items and the card collection of a player. */
export async function loadIdleState(
  tx: TxClient | LockedTx,
  data: GameData,
  accountId: string,
  /**
   * Settlement: the guild bonus as it stood at this time (the period start), so joining a
   * guild or a tech upgrade never applies to time before it (DECISIONS M11).
   */
  guildAsOf?: number,
): Promise<IdleState> {
  const [chars, items, cardRows, guildEffects] = await Promise.all([
    tx.character.findMany({ where: { playerId: accountId }, orderBy: { slot: 'asc' } }),
    tx.item.findMany({
      where: { ownerPlayerId: accountId, location: { in: ['inventory', 'equipped'] } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
    tx.cardCollection.findMany({ where: { playerId: accountId }, orderBy: { cardId: 'asc' } }),
    guildEffectsOf(tx, data, accountId, guildAsOf),
  ]);
  const records = items.map(toRecord);
  const equipped = records.filter((r) => r.location === 'equipped');
  const bag = records.filter((r) => r.location === 'inventory');
  const cards: CardCollection = {};
  for (const c of cardRows) cards[c.cardId] = { count: c.count, gold: c.gold };
  // guild techs join the party bonus, so they reach combat stats and the loadoutHash
  const bonus = [...cardBookBonus(data, cards), ...guildEffects];
  const party = chars.map((c) => ({ ...toCharacter(c, equipped), bonusEffects: bonus }));
  return { characterIds: chars.map((c) => c.id), party, guildEffects, bag, equipped, cards };
}

export function filterRulesOf(p: PlayerRow): FilterRule[] {
  return Array.isArray(p.filterRules) ? (p.filterRules as unknown as FilterRule[]) : [];
}
