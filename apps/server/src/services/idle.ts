// Idle settlement and map choice (GDD 11.2, ARCHITECTURE 5). Each runs inside one
// transaction holding the players row (FOR UPDATE); stateVersion += 1 on every write.
import { recordGold } from './economy.js';
import {
  type Effect,
  canEnterMap,
  valueAt,
  displayStats,
  levelCap,
  skillBar,
  settle,
  unspentAttributePoints,
  promotableClasses,
  unspentSkillPoints,
  xpToNext,
  type CardCollection,
  type Character,
  type GameData,
  type SettleResult,
  type StuckReason,
} from '@rune/core';
import type { Prisma } from '../db/client.js';
import type { LockedTx, PlayerRow } from '../db/tx.js';
import { AppError } from '../errors.js';
import type { CharacterDto } from '../routes/common.schema.js';
import type { EfficiencyService } from './efficiency.js';
import { createItems, destroyItems, type ItemRecord } from './inventory.js';
import {
  filterRulesOf,
  jsonCounts,
  jsonStrings,
  loadIdleState,
  unlockedMapsFor,
} from './player.js';

/** dt above this counts as an offline (login) settlement for the caravan log (DECISIONS). */
export const OFFLINE_THRESHOLD_SEC = 120;
/**
 * Loadout changes (map, party, equipped items) need a settlement at most this old, so the
 * time since the last settlement is not re-rated with the new loadout (DECISIONS).
 */
export const MAX_UNSETTLED_SEC = 60;

/** 409 SETTLE_REQUIRED unless the player settled within MAX_UNSETTLED_SEC. */
export function assertRecentlySettled(player: PlayerRow, now: number): void {
  if (now - player.lastSettledAt.getTime() > MAX_UNSETTLED_SEC * 1000) {
    throw new AppError(409, 'SETTLE_REQUIRED', 'settle before changing the loadout');
  }
}

export interface IdleDeps {
  data: GameData;
  dataVersion: string;
  efficiency: EfficiencyService;
}

export interface SettleOutcome {
  result: SettleResult;
  player: {
    stateVersion: number;
    lastSettledAt: number;
    level: number;
    gold: number;
    mapId: string;
    unlockedMaps: string[];
    legendaryPity: number;
    materials: Record<string, number>;
    runes: Record<string, number>;
  };
  party: CharacterDto[];
  created: ItemRecord[];
  destroyedIds: string[];
  changedCards: CardCollection;
  bagCount: number;
  /** A member levelled or the map fell back: the loadout cache should be warmed. */
  loadoutChanged: boolean;
  /** The requested map's efficiency verdict (GDD 5.5 panel hint). */
  canClear: boolean;
  stuckReason?: StuckReason;
  /** Guild tech bonus applied to this settlement (guildBonusPct of the effects). */
  guildBonus: Record<string, number>;
}

/**
 * Guild tech effects as display percents by stat (economy stats like xpGain / goldFind, and
 * `mul` stat effects like maxHp), summed and rounded to 0.1; other effect kinds are left
 * out (none exist in the data today).
 */
export function guildBonusPct(effects: readonly Effect[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of effects) {
    if (e.kind !== 'economy' && !(e.kind === 'stat' && e.op === 'mul')) continue;
    // bonus effects apply at level 1 (core collectEffects)
    const pct = valueAt(e.value, 1) * 100;
    out[e.stat] = Math.round(((out[e.stat] ?? 0) + pct) * 10) / 10;
  }
  return out;
}

function addCounts(into: Record<string, number>, add: Record<string, number>): void {
  for (const [k, n] of Object.entries(add)) into[k] = (into[k] ?? 0) + n;
}

export function characterDto(
  data: GameData,
  id: string,
  slot: number,
  ch: Character,
): CharacterDto {
  return {
    id,
    slot,
    classId: ch.classId,
    level: ch.level,
    xp: ch.xp,
    xpToNext: ch.level >= levelCap(data) ? 0 : xpToNext(data, ch.level),
    allocated: { ...ch.allocated },
    skills: { ...ch.skills },
    skillRunes: Object.fromEntries(Object.entries(ch.skillRunes).map(([k, v]) => [k, [...v]])),
    autoCast: [...(ch.autoCast ?? [])],
    skillBar: skillBar(ch, data, Math.floor(data.combat.autoCast.maxSkills)),
    attributePoints: unspentAttributePoints(ch, data),
    skillPoints: unspentSkillPoints(ch, data),
    promotable: promotableClasses(ch, data),
    derived: displayStats(ch, data),
  };
}

export async function settleIdle(
  deps: IdleDeps,
  tx: LockedTx,
  accountId: string,
  player: PlayerRow,
  now: number,
): Promise<SettleOutcome> {
  const { data } = deps;
  const last = player.lastSettledAt.getTime();
  const minMs = data.online.settle.minIntervalSec * 1000;
  if (now - last < minMs) {
    const wait = Math.max(1, Math.ceil((last + minMs - now) / 1000));
    throw new AppError(429, 'SETTLE_TOO_SOON', `settle again in ${wait}s`, {
      'retry-after': String(wait),
    });
  }

  const st = await loadIdleState(tx, data, accountId, last);
  const effs = await deps.efficiency.forSettle(st.party, player.mapId);
  const requested = effs.get(player.mapId);
  const result = settle(data, {
    state: {
      party: st.party,
      mapId: player.mapId,
      gold: Number(player.gold),
      bag: st.bag.map((r) => r.item),
      bagCapacity: player.bagCapacity,
      filterRules: filterRulesOf(player),
      legendaryPity: player.legendaryPity,
      cards: st.cards,
      rngState: Number(player.rngState),
      lastSettledAt: last,
    },
    now,
    efficiencyFor: (id) => effs.get(id),
    offline: (now - last) / 1000 > OFFLINE_THRESHOLD_SEC,
    autoBuild: player.autoBuild,
    extraBonus: st.guildEffects,
  });
  const ns = result.state;

  // characters (settle never changes equipment)
  for (const [i, ch] of ns.party.entries()) {
    const id = st.characterIds[i];
    if (id === undefined) continue;
    await tx.character.update({
      where: { id },
      data: {
        classId: ch.classId,
        level: ch.level,
        xp: ch.xp,
        stats: ch.allocated,
        skills: ch.skills,
        skillRunes: ch.skillRunes,
      },
    });
  }

  // items: full-bag salvage first, then the kept drops
  const destroyedIds = result.destroyed.map((it) => it.uid ?? '').filter((id) => id !== '');
  await destroyItems(tx, accountId, destroyedIds, 'settle_full_bag');
  const created = await createItems(
    tx,
    accountId,
    result.newItems.map((item) => ({ item, location: 'inventory' as const })),
    'settle_drop',
  );

  // card collection: upsert changed records
  const changedCards: CardCollection = {};
  for (const [cardId, rec] of Object.entries(ns.cards)) {
    const prev = st.cards[cardId];
    if (prev !== undefined && prev.count === rec.count && prev.gold === rec.gold) continue;
    changedCards[cardId] = { count: rec.count, gold: rec.gold };
    await tx.cardCollection.upsert({
      where: { playerId_cardId: { playerId: accountId, cardId } },
      create: {
        playerId: accountId,
        cardId,
        count: rec.count,
        gold: rec.gold,
        firstAt: new Date(now),
      },
      update: { count: rec.count, gold: rec.gold },
    });
  }

  const materials = jsonCounts(player.materials);
  addCounts(materials, result.grants.materials);
  const runes = jsonCounts(player.runes);
  for (const r of result.grants.runes) runes[r] = (runes[r] ?? 0) + 1;
  const level = Math.max(player.level, ...ns.party.map((c) => c.level));
  const unlockedMaps = unlockedMapsFor(data, jsonStrings(player.unlockedMaps), level);
  const stateVersion = player.stateVersion + 1;

  await tx.player.update({
    where: { accountId },
    data: {
      level,
      gold: BigInt(Math.round(ns.gold)),
      mapId: ns.mapId,
      unlockedMaps,
      lastSettledAt: new Date(now),
      rngState: BigInt(ns.rngState >>> 0),
      legendaryPity: ns.legendaryPity,
      materials: materials as Prisma.InputJsonValue,
      runes: runes as Prisma.InputJsonValue,
      stateVersion,
      gameDataVersion: deps.dataVersion,
    },
  });
  // M13 economy ledger (also the day's active-player list, hence always)
  await recordGold(tx, now, accountId, 'settle', BigInt(Math.round(ns.gold)) - player.gold, true);
  // play time (GDD 15.4 market condition): the settled span, capped like the settlement
  const playedSec = Math.floor(
    Math.min(now - last, data.online.settle.maxOfflineHours * 3600_000) / 1000,
  );
  if (playedSec > 0) {
    await tx.account.update({
      where: { id: accountId },
      data: { playSeconds: { increment: playedSec } },
    });
  }

  return {
    result,
    player: {
      stateVersion,
      lastSettledAt: now,
      level,
      gold: Math.round(ns.gold),
      mapId: ns.mapId,
      unlockedMaps,
      legendaryPity: ns.legendaryPity,
      materials,
      runes,
    },
    party: ns.party.map((ch, i) => characterDto(data, st.characterIds[i] ?? '', i, ch)),
    created,
    destroyedIds,
    changedCards,
    bagCount: st.bag.length - destroyedIds.length + created.length,
    loadoutChanged: result.summary.levelUps > 0 || ns.mapId !== player.mapId,
    canClear: requested?.canClear ?? false,
    ...(requested?.stuckReason === undefined ? {} : { stuckReason: requested.stuckReason }),
    guildBonus: guildBonusPct(st.guildEffects),
  };
}

/**
 * Settles before a change to the guild bonus (join, leave, kick, disband), so the time
 * since the last settlement is rated with the bonus it actually had. Null when the player
 * settled less than settle.minIntervalSec ago (nothing to settle yet).
 */
export async function settleIfDue(
  deps: IdleDeps,
  tx: LockedTx,
  accountId: string,
  player: PlayerRow,
  now: number,
): Promise<SettleOutcome | null> {
  if (now - player.lastSettledAt.getTime() < deps.data.online.settle.minIntervalSec * 1000) {
    return null;
  }
  return settleIdle(deps, tx, accountId, player, now);
}

/**
 * GDD 6.5 "go to the MVP when it appears" switch. A preference only (the MVP event and its
 * auto-entry land in M10): no settle gate, it does not change the loadout.
 */
export async function setMvpAutoGo(
  tx: LockedTx,
  accountId: string,
  player: PlayerRow,
  enabled: boolean,
): Promise<{ stateVersion: number; mvpAutoGo: boolean }> {
  if (player.mvpAutoGo === enabled) {
    return { stateVersion: player.stateVersion, mvpAutoGo: enabled };
  }
  const stateVersion = player.stateVersion + 1;
  await tx.player.update({ where: { accountId }, data: { mvpAutoGo: enabled, stateVersion } });
  return { stateVersion, mvpAutoGo: enabled };
}

export async function changeMap(
  deps: IdleDeps,
  tx: LockedTx,
  accountId: string,
  player: PlayerRow,
  mapId: string,
  now: number,
): Promise<{ mapId: string; stateVersion: number; changed: boolean }> {
  const refused = canEnterMap(deps.data, jsonStrings(player.unlockedMaps), mapId);
  if (refused === 'unknown_map') throw new AppError(400, 'UNKNOWN_MAP', 'unknown map');
  // content gating (M19): the demo build keeps region 3 closed
  if (refused === 'map_gated') {
    throw new AppError(409, 'MAP_GATED', 'this map is not in the demo build');
  }
  if (refused === 'map_locked') throw new AppError(403, 'MAP_LOCKED', 'map is not unlocked');
  if (mapId === player.mapId) {
    return { mapId, stateVersion: player.stateVersion, changed: false };
  }
  assertRecentlySettled(player, now);
  const stateVersion = player.stateVersion + 1;
  await tx.player.update({ where: { accountId }, data: { mapId, stateVersion } });
  return { mapId, stateVersion, changed: true };
}
