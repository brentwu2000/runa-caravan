// Party progression (ARCHITECTURE /party/*): equip, attribute points, skills and runes,
// class change. Every function runs inside a LockedTx holding the players row, needs a
// recent settlement (the new loadout must not be applied to unsettled time, DECISIONS) and
// bumps stateVersion. Items move only through services/inventory.ts.
import { recordGold } from './economy.js';
import {
  allocateAttribute,
  autoAllocateAttributes,
  autoLearnSkills,
  attributePointsSpent,
  classChain,
  createItem,
  learnSkill,
  promote,
  resetAttributes,
  resetSkills,
  setAutoCast,
  setRunes,
  skillPointsSpent,
  usableBy,
  type AttributeId,
  type Character,
  type GameData,
  type ItemInstance,
  type SlotId,
} from '@rune/core';
import type { Prisma } from '../db/client.js';
import type { LockedTx, PlayerRow } from '../db/tx.js';
import { AppError } from '../errors.js';
import { assertRecentlySettled } from './idle.js';
import { createItems, getOwnedItems, modifyItem } from './inventory.js';
import { jsonCounts, loadIdleState, type IdleState } from './player.js';
import {
  characterError,
  memberDto,
  memberIndex,
  playerRng,
  rngColumn,
  spendGold,
  type MemberDto,
} from './resources.js';

export interface PartyWrite {
  stateVersion: number;
  gold: number;
  character: MemberDto;
}

/**
 * Whether `ch` may equip `item`: the base's classIds include the class chain (core usableBy),
 * or the class lists the base's weapon type (weaponTypes / offhandTypes). The second rule
 * lets the starter class (recruit: sword / staff / bow) use the class weapons it starts with.
 */
export function canEquip(data: GameData, ch: Character, item: ItemInstance): boolean {
  if (usableBy(data, item, classChain(ch, data))) return true;
  const base = item.baseId === undefined ? undefined : data.items.get(item.baseId);
  const cls = data.classes.get(ch.classId);
  if (base?.weaponType === undefined || cls === undefined) return false;
  const types = base.slot === 'weapon' ? cls.weaponTypes : (cls.offhandTypes ?? []);
  return types.includes(base.weaponType);
}

/** Asia/Taipei calendar day (daily resets, ARCHITECTURE 7). */
export function taipeiDay(ms: number): string {
  return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * GDD 2.4 respec fee: progression.respec.freePerDay free resets per account per Taipei day,
 * then goldPerLevel × the member's level.
 */
export function respecFee(
  data: GameData,
  player: Pick<PlayerRow, 'respecDay' | 'freeRespecsUsed'>,
  level: number,
  now: number,
): { gold: number; respecDay: string; freeRespecsUsed: number } {
  const cfg = data.progression.respec;
  const day = taipeiDay(now);
  const used = player.respecDay === day ? player.freeRespecsUsed : 0;
  if (used < cfg.freePerDay) return { gold: 0, respecDay: day, freeRespecsUsed: used + 1 };
  return { gold: cfg.goldPerLevel * level, respecDay: day, freeRespecsUsed: used };
}

/**
 * What the next respec costs (GDD 2.4), for the panel to show before the player confirms:
 * free resets left today (shared by attributes and skills, per account) and, per party member,
 * the gold the next reset of that member would cost (0 while a free one is left).
 */
export interface RespecStatus {
  freeLeft: number;
  /** characterId -> gold of that member's next respec. */
  nextCost: Record<string, number>;
}

export function respecStatus(
  data: GameData,
  player: Pick<PlayerRow, 'respecDay' | 'freeRespecsUsed'>,
  members: readonly { id: string; level: number }[],
  now: number,
): RespecStatus {
  const cfg = data.progression.respec;
  const used = player.respecDay === taipeiDay(now) ? player.freeRespecsUsed : 0;
  const freeLeft = Math.max(0, cfg.freePerDay - used);
  return {
    freeLeft,
    nextCost: Object.fromEntries(
      members.map((m) => [m.id, freeLeft > 0 ? 0 : cfg.goldPerLevel * m.level]),
    ),
  };
}

async function saveCharacter(tx: LockedTx, id: string, ch: Character): Promise<void> {
  await tx.character.update({
    where: { id },
    data: {
      classId: ch.classId,
      stats: ch.allocated,
      skills: ch.skills,
      skillRunes: ch.skillRunes,
      autoCast: ch.autoCast ?? [],
    },
  });
}

async function bump(
  tx: LockedTx,
  accountId: string,
  player: PlayerRow,
  extra: Prisma.PlayerUpdateInput = {},
): Promise<number> {
  const stateVersion = player.stateVersion + 1;
  await tx.player.update({ where: { accountId }, data: { ...extra, stateVersion } });
  return stateVersion;
}

async function finish(
  data: GameData,
  tx: LockedTx,
  accountId: string,
  index: number,
  stateVersion: number,
  gold: bigint,
): Promise<PartyWrite> {
  const st = await loadIdleState(tx, data, accountId);
  return { stateVersion, gold: Number(gold), character: memberDto(data, st, index) };
}

async function member(
  data: GameData,
  tx: LockedTx,
  accountId: string,
  characterId: string,
): Promise<{ st: IdleState; index: number; ch: Character }> {
  const st = await loadIdleState(tx, data, accountId);
  const index = memberIndex(st, characterId);
  const ch = st.party[index];
  if (ch === undefined) throw new AppError(404, 'CHARACTER_NOT_FOUND', 'character not found');
  return { st, index, ch };
}

// ------------------------------------------------------------------ equip

export interface EquipInput {
  characterId: string;
  slot: SlotId;
  /** null = unequip the slot into the bag. */
  itemId: string | null;
}

export async function equip(
  data: GameData,
  tx: LockedTx,
  accountId: string,
  player: PlayerRow,
  input: EquipInput,
  now: number,
): Promise<PartyWrite> {
  assertRecentlySettled(player, now);
  const { st, index, ch } = await member(data, tx, accountId, input.characterId);
  const current = st.equipped.find(
    (e) => e.characterId === input.characterId && e.equipSlot === input.slot,
  );
  if (input.itemId === null) {
    if (current === undefined) throw new AppError(409, 'SLOT_EMPTY', 'nothing equipped there');
    if (st.bag.length >= player.bagCapacity) {
      throw new AppError(409, 'INVENTORY_FULL', 'bag is full');
    }
    await modifyItem(tx, accountId, current.id, { location: 'inventory' }, 'unequip');
  } else {
    const [rec] = await getOwnedItems(tx, accountId, [input.itemId]);
    if (rec === undefined) throw new AppError(404, 'ITEM_NOT_FOUND', 'item not found');
    if (rec.location !== 'inventory') {
      throw new AppError(409, 'ITEM_NOT_IN_INVENTORY', 'only bag items can be equipped');
    }
    if (rec.item.slot !== input.slot) {
      throw new AppError(400, 'WRONG_SLOT', `item goes into '${rec.item.slot}'`);
    }
    if (rec.item.identified === false) {
      throw new AppError(409, 'ITEM_UNIDENTIFIED', 'identify the item first');
    }
    if (!canEquip(data, ch, rec.item)) {
      throw new AppError(409, 'CLASS_CANNOT_USE', 'this class cannot use the item');
    }
    // swap: the old item leaves the (characterId, slot) unique key first
    if (current !== undefined) {
      await modifyItem(tx, accountId, current.id, { location: 'inventory' }, 'unequip');
    }
    await modifyItem(
      tx,
      accountId,
      rec.id,
      { location: 'equipped', characterId: input.characterId },
      'equip',
    );
  }
  const stateVersion = await bump(tx, accountId, player);
  return finish(data, tx, accountId, index, stateVersion, player.gold);
}

// ------------------------------------------------------------------ attributes

export type StatsInput =
  | { action: 'allocate'; characterId: string; points: Partial<Record<AttributeId, number>> }
  | { action: 'auto'; characterId: string }
  | { action: 'reset'; characterId: string };

export async function changeStats(
  data: GameData,
  tx: LockedTx,
  accountId: string,
  player: PlayerRow,
  input: StatsInput,
  now: number,
): Promise<PartyWrite & { feeGold: number; respec: RespecStatus }> {
  assertRecentlySettled(player, now);
  const { st, index, ch } = await member(data, tx, accountId, input.characterId);
  let gold = player.gold;
  let feeGold = 0;
  let extra: Prisma.PlayerUpdateInput = {};
  if (input.action === 'allocate') {
    for (const [attr, n] of Object.entries(input.points)) {
      const e = allocateAttribute(ch, data, attr, n);
      if (e !== null) throw characterError(e);
    }
  } else if (input.action === 'auto') {
    if (autoAllocateAttributes(ch, data) === 0) {
      throw new AppError(409, 'NOT_ENOUGH_POINTS', 'no unspent attribute points');
    }
  } else {
    if (attributePointsSpent(ch) === 0) {
      throw new AppError(409, 'NOTHING_TO_RESET', 'no allocated attribute points');
    }
    const fee = respecFee(data, player, ch.level, now);
    gold = spendGold(gold, fee.gold);
    await recordGold(tx, now, accountId, 'respec_stats', -fee.gold);
    feeGold = fee.gold;
    extra = { gold, respecDay: fee.respecDay, freeRespecsUsed: fee.freeRespecsUsed };
    resetAttributes(ch);
  }
  await saveCharacter(tx, st.characterIds[index] ?? '', ch);
  const stateVersion = await bump(tx, accountId, player, extra);
  return {
    ...(await finish(data, tx, accountId, index, stateVersion, gold)),
    feeGold,
    respec: respecAfter(data, player, extra, st, now),
  };
}

export async function setAutoBuild(
  tx: LockedTx,
  accountId: string,
  player: PlayerRow,
  enabled: boolean,
  now: number,
): Promise<{ stateVersion: number; autoBuild: boolean }> {
  // level-ups of the unsettled time would follow the new setting: settle first
  assertRecentlySettled(player, now);
  const stateVersion = await bump(tx, accountId, player, { autoBuild: enabled });
  return { stateVersion, autoBuild: enabled };
}

// ------------------------------------------------------------------ skills and runes

export type SkillsInput =
  | { action: 'learn'; characterId: string; skillId: string; levels: number }
  | { action: 'auto'; characterId: string }
  | { action: 'reset'; characterId: string }
  | { action: 'runes'; characterId: string; skillId: string; runeIds: string[] }
  | { action: 'order'; characterId: string; skillIds: string[] };

/** Runes are owned, not consumed (GDD 4.4): each id can be slotted at most `owned` times. */
function checkRuneOwnership(st: IdleState, owned: Record<string, number>): void {
  const slotted: Record<string, number> = {};
  for (const ch of st.party) {
    for (const ids of Object.values(ch.skillRunes)) {
      for (const id of ids) slotted[id] = (slotted[id] ?? 0) + 1;
    }
  }
  for (const [id, n] of Object.entries(slotted)) {
    if (n > (owned[id] ?? 0)) {
      throw new AppError(409, 'RUNE_NOT_OWNED', `not enough '${id}' runes (${n} slotted)`);
    }
  }
}

export async function changeSkills(
  data: GameData,
  tx: LockedTx,
  accountId: string,
  player: PlayerRow,
  input: SkillsInput,
  now: number,
): Promise<PartyWrite & { feeGold: number; respec: RespecStatus }> {
  assertRecentlySettled(player, now);
  const { st, index, ch } = await member(data, tx, accountId, input.characterId);
  let gold = player.gold;
  let feeGold = 0;
  let extra: Prisma.PlayerUpdateInput = {};
  if (input.action === 'learn') {
    for (let i = 0; i < input.levels; i++) {
      const e = learnSkill(ch, data, input.skillId);
      if (e !== null) throw characterError(e);
    }
  } else if (input.action === 'auto') {
    if (autoLearnSkills(ch, data) === 0) {
      throw new AppError(409, 'NOT_ENOUGH_POINTS', 'no learnable skill points');
    }
  } else if (input.action === 'reset') {
    if (skillPointsSpent(ch) === 0) {
      throw new AppError(409, 'NOTHING_TO_RESET', 'no learned skills');
    }
    const fee = respecFee(data, player, ch.level, now);
    gold = spendGold(gold, fee.gold);
    await recordGold(tx, now, accountId, 'respec_skills', -fee.gold);
    feeGold = fee.gold;
    extra = { gold, respecDay: fee.respecDay, freeRespecsUsed: fee.freeRespecsUsed };
    resetSkills(ch);
  } else if (input.action === 'order') {
    // GDD 4.2 auto-cast order; [] restores the default bar
    const limit = Math.floor(data.combat.autoCast.maxSkills);
    const e = setAutoCast(ch, data, input.skillIds, limit);
    if (e !== null) throw characterError(e);
  } else {
    const e = setRunes(ch, data, input.skillId, input.runeIds);
    if (e !== null) throw characterError(e);
    if (input.runeIds.length === 0) {
      ch.skillRunes = Object.fromEntries(
        Object.entries(ch.skillRunes).filter(([id]) => id !== input.skillId),
      );
    }
    checkRuneOwnership(st, jsonCounts(player.runes));
  }
  await saveCharacter(tx, st.characterIds[index] ?? '', ch);
  const stateVersion = await bump(tx, accountId, player, extra);
  return {
    ...(await finish(data, tx, accountId, index, stateVersion, gold)),
    feeGold,
    respec: respecAfter(data, player, extra, st, now),
  };
}

/** Respec status after a party write (`extra` holds the new respec day / count, if any). */
function respecAfter(
  data: GameData,
  player: PlayerRow,
  extra: Prisma.PlayerUpdateInput,
  st: IdleState,
  now: number,
): RespecStatus {
  const day = typeof extra.respecDay === 'string' ? extra.respecDay : player.respecDay;
  const used =
    typeof extra.freeRespecsUsed === 'number' ? extra.freeRespecsUsed : player.freeRespecsUsed;
  const members = st.party.map((c, i) => ({ id: st.characterIds[i] ?? '', level: c.level }));
  return respecStatus(data, { respecDay: day, freeRespecsUsed: used }, members, now);
}

// ------------------------------------------------------------------ class change

export async function changeClass(
  data: GameData,
  tx: LockedTx,
  accountId: string,
  player: PlayerRow,
  input: { characterId: string; classId: string },
  now: number,
): Promise<
  PartyWrite & { unequippedItemIds: string[]; grantedItemIds: string[]; pointsReset: boolean }
> {
  assertRecentlySettled(player, now);
  const { st, index, ch } = await member(data, tx, accountId, input.characterId);
  const fromTier = data.classes.get(ch.classId)?.tier;
  const e = promote(ch, data, input.classId);
  if (e !== null) throw characterError(e);
  // leaving the starter class comes with one free respec of this member (DECISIONS): the
  // recruit-era attribute points and skills return unspent. An advanced promotion (M20)
  // keeps the base class build and only adds the new class's promotionSkillPoints. With auto
  // build on the unspent points are spread for the new class right away. promote only moves
  // down the class tree, so this happens at most once per tier and does not touch the daily
  // free respec.
  const reset = fromTier === 'starter';
  const pointsReset = reset && (attributePointsSpent(ch) > 0 || skillPointsSpent(ch) > 0);
  if (reset) {
    resetAttributes(ch);
    resetSkills(ch);
  }
  if (player.autoBuild) {
    autoAllocateAttributes(ch, data);
    autoLearnSkills(ch, data);
  }
  // gear the new class cannot use goes back to the bag
  const unusable = st.equipped.filter(
    (r) => r.characterId === input.characterId && !canEquip(data, ch, r.item),
  );
  // class starter gear (online.account.classStarterItems): promote only moves down the class
  // tree, so each member gets a class's kit at most once; equipped into a free slot, else bagged
  const occupied = new Set(
    st.equipped
      .filter((r) => r.characterId === input.characterId && !unusable.includes(r))
      .map((r) => r.equipSlot),
  );
  const rng = playerRng(player);
  const kit = (data.online.account.classStarterItems[input.classId] ?? []).map((s) => {
    const item = createItem(data, rng, s.baseId, s.rarity, s.ilvl) as ItemInstance;
    const free = !occupied.has(item.slot);
    occupied.add(item.slot);
    return free
      ? { item, location: 'equipped' as const, characterId: input.characterId }
      : { item, location: 'inventory' as const };
  });
  const toBag = unusable.length + kit.filter((k) => k.location === 'inventory').length;
  if (st.bag.length + toBag > player.bagCapacity) {
    throw new AppError(
      409,
      'INVENTORY_FULL',
      'no bag room for the unusable equipment and class starter items',
    );
  }
  for (const r of unusable) {
    await modifyItem(tx, accountId, r.id, { location: 'inventory' }, 'unequip_class_change');
  }
  const granted = await createItems(tx, accountId, kit, 'class_starter');
  await saveCharacter(tx, st.characterIds[index] ?? '', ch);
  const stateVersion = await bump(
    tx,
    accountId,
    player,
    kit.length > 0 ? { rngState: rngColumn(rng) } : {},
  );
  return {
    ...(await finish(data, tx, accountId, index, stateVersion, player.gold)),
    unequippedItemIds: unusable.map((r) => r.id),
    grantedItemIds: granted.map((r) => r.id),
    pointsReset,
  };
}
