// Idle settlement (GDD 11.2-11.3): online and offline use the same function. Pure: the
// player's state, the cached Efficiency of the map (and of fallback maps), the server time
// `now` and the player's RNG state come in; the summary, the items to create, the new
// state and the client's event script come out. Nothing here touches a clock or storage.
//
// Rules and interpretations (see docs/DECISIONS.md):
// - dt = now − lastSettledAt clamped to [0, settle.maxOfflineHours]; the excess is lost.
// - Map: the first map along current -> unlockAfter -> ... whose Efficiency exists and has
//   canClear (GDD 5.5 retreat); the new state's mapId becomes that map. None -> no kills.
// - Kills per (monster, effective tier) ~ Poisson(killsPerMin × minutes); the tier split
//   comes from Efficiency.killsPerMinByTier (elite stand-ins use the elite drop table).
// - XP / gold use the per-kill formulas of Combat with the kill counts: each member gets
//   round(monster xp × (1 + own xpGain)) per kill; gold is the expected roll
//   gold × mean variance × (1 + monster goldFind + party goldFind). Economy stats come from
//   the characters with the card-book page bonus and input.extraBonus (guild techs) applied.
// - Loot: up to settle.perKillRollMaxKills kills, every kill runs rollKill in a random
//   kill order (full flow, pity, magic / card find). Above it, low rarities (below
//   loot.boostFromRarity: common, magic) are binomial counts and every rare-or-better item
//   is rolled individually at a uniform kill index so the pity counter stays exact.
// - Pickup filter, sell / salvage and the full-bag rule run here (server side, GDD 9.7).
import {
  addXp,
  autoAllocateAttributes,
  autoLearnSkills,
  cloneCharacter,
  skillBar,
} from './character.js';
import type { Character } from './character.js';
import { addCard, cardBookBonus, type CardCollection } from './cards.js';
import type { GameData } from './data.js';
import type { Efficiency } from './efficiency.js';
import { cloneJson, rarityIndex, type GearItem, type ItemInstance, type RarityId } from './item.js';
import {
  dropTableFor,
  legendaryCandidates,
  makeItem,
  rarityWeights,
  rollExtraLoot,
  rollKill,
  type Drop,
  type KillContext,
} from './loot.js';
import { computeMonsterStats } from './monsterStats.js';
import { fullBagVictim, pickupItem, salvageOre, sellGold, type FilterAction } from './pickup.js';
import { Rng } from './rng.js';
import { binomial, poisson } from './sampling.js';
import { fnv1a32 } from './hash.js';
import {
  insertAtFreeTimes,
  normalizeScript,
  type ScriptAttack,
  type ScriptEvent,
} from './script.js';
import { TIERS, type DropTable, type Effect, type FilterRule, type Monster } from './schemas.js';
import { computeStats } from './stats.js';

type Tier = Monster['tier'];

/** The idle part of a player's state (players row + characters + bag + card_collection). */
export interface SettleState {
  party: Character[];
  mapId: string;
  gold: number;
  /** Inventory items (stored ones carry their uid). */
  bag: ItemInstance[];
  bagCapacity: number;
  filterRules: FilterRule[];
  legendaryPity: number;
  cards: CardCollection;
  rngState: number;
  /** Server time (ms) of the last settlement. */
  lastSettledAt: number;
}

export interface SettleInput {
  state: SettleState;
  /** Server time (ms). */
  now: number;
  /**
   * Cached Efficiency of a map for the party's current loadout, or undefined when the
   * caller has none. Called for the current map and, while not clearable, the maps along
   * its unlockAfter chain (settleMapChain).
   */
  efficiencyFor: (mapId: string) => Efficiency | undefined;
  /** Login settlement (shown as the caravan log). Default false. */
  offline?: boolean;
  /** Level-ups auto-allocate attributes and auto-learn skills (no promotion). Default false. */
  autoBuild?: boolean;
  /**
   * Party-wide bonus effects besides the card book (guild techs, GDD 15.3). They join the
   * card-book bonus in Character.bonusEffects of the economy stats and of the new state.
   */
  extraBonus?: Effect[];
}

export interface RarityCounts {
  dropped: number;
  kept: number;
  salvaged: number;
  sold: number;
}

export interface SettleSummary {
  dtSec: number;
  /** Seconds beyond the offline cap that were discarded. */
  discardedSec: number;
  offline: boolean;
  /** Map the player was on, and the map actually settled ('' when none could be cleared). */
  requestedMapId: string;
  mapId: string;
  fallback: boolean;
  kills: number;
  killsByMonster: Record<string, number>;
  killsByTier: Record<string, number>;
  /** XP over all members, and per member. */
  xp: number;
  xpByMember: number[];
  /** All gold gained = killGold + sellGold. */
  gold: number;
  killGold: number;
  sellGold: number;
  levelUps: number;
  levelsGained: number[];
  /** rarity -> dropped / kept / salvaged / sold (kept items later pushed out count as salvaged). */
  items: Partial<Record<RarityId, RarityCounts>>;
  /** Card ids in drop order, and the ones newly registered in the collection. */
  cards: string[];
  newCards: string[];
  runes: string[];
  /** Material drops (loot.materialId) and ore from salvaging. */
  materials: number;
  salvageOre: number;
  /** Legendary ids that dropped. */
  legendaries: string[];
  extraLootRolls: number;
  /** True when the bulk (binomial) loot path was used. */
  bulk: boolean;
  /** Items salvaged by the full-bag rule (GDD 9.7), not by the filter: new drops that did
   *  not fit plus bag items / earlier drops pushed out to make room. */
  bagFullSalvaged: number;
}

export interface SettleResult {
  summary: SettleSummary;
  /** Items to create in the bag (no ids yet; the inventory service assigns them). */
  newItems: GearItem[];
  /** Stored bag items salvaged by the full-bag rule (destroy them). */
  destroyed: ItemInstance[];
  /** Stackables to credit: material id -> count (drops + salvage ore), rune ids. */
  grants: { materials: Record<string, number>; runes: string[] };
  state: SettleState;
  /** Last ≤ settle.scriptWindowSec seconds, strictly increasing times. */
  script: ScriptEvent[];
}

/** The current map and its unlockAfter chain (each map once). */
export function settleMapChain(data: GameData, mapId: string): string[] {
  const out: string[] = [];
  let id: string | undefined = mapId;
  while (id !== undefined && data.maps.has(id) && !out.includes(id)) {
    out.push(id);
    id = data.maps.get(id)?.unlockAfter;
  }
  return out;
}

interface Group {
  monsterId: string;
  tier: Tier;
  n: number;
  ctx: KillContext;
  table: DropTable | undefined;
}

interface Rolled {
  /** 1-based kill index (0 for bulk low-rarity items, which have no position). */
  idx: number;
  drop: Drop;
}

interface BagEntry {
  item: ItemInstance;
  /** Index in the input bag, or -1 for an item from this settlement. */
  origin: number;
  outcome?: ItemOutcome;
}

interface ItemOutcome {
  item: GearItem;
  action: FilterAction;
  idx: number;
}

function isTier(t: string): t is Tier {
  return (TIERS as readonly string[]).includes(t);
}

function sum(xs: readonly number[]): number {
  return xs.reduce((s, x) => s + x, 0);
}

/** Settles one player (see the file header for the rules). */
export function settle(data: GameData, input: SettleInput): SettleResult {
  const cfg = data.online.settle;
  const st = input.state;
  const rng = new Rng(0);
  rng.setState(st.rngState >>> 0);

  const capMs = cfg.maxOfflineHours * 3_600_000;
  const rawMs = Math.max(0, input.now - st.lastSettledAt);
  const dtMs = Math.min(rawMs, capMs);
  const minutes = dtMs / 60_000;

  // ---- map (fallback along unlockAfter while not clearable)
  let eff: Efficiency | undefined;
  let mapId = '';
  for (const id of settleMapChain(data, st.mapId)) {
    const e = input.efficiencyFor(id);
    if (e !== undefined && e.canClear) {
      eff = e;
      mapId = id;
      break;
    }
  }

  // ---- party economy with the card-book bonus
  const extra = input.extraBonus ?? [];
  const bonus = [...cardBookBonus(data, st.cards), ...extra];
  const econ = st.party.map(
    (ch) => computeStats({ ...ch, buffs: [], bonusEffects: bonus }, data).economy,
  );
  const partyEcon = (k: string): number => sum(econ.map((e) => e[k] ?? 0));
  const magicFind = partyEcon('magicFind');
  const cardFind = partyEcon('cardFind');
  const goldFind = partyEcon('goldFind');

  // ---- kill counts, xp, kill gold
  const groups: Group[] = [];
  const xpByMember = st.party.map(() => 0);
  let killGoldExact = 0;
  const g = data.combat.monster.gold;
  const meanVariance = ((g['varianceMin'] ?? 1) + (g['varianceMax'] ?? 1)) / 2;
  if (eff !== undefined) {
    for (const monsterId of Object.keys(eff.killsPerMin).sort()) {
      const rec = data.monsters.get(monsterId);
      if (rec === undefined) continue;
      const rate = eff.killsPerMin[monsterId] ?? 0;
      const tiers = eff.killsPerMinByTier?.[monsterId] ?? { [rec.tier]: rate };
      for (const tierKey of Object.keys(tiers).sort()) {
        if (!isTier(tierKey)) continue;
        const n = poisson(rng, (tiers[tierKey] ?? 0) * minutes);
        if (n <= 0) continue;
        const ms = computeMonsterStats(rec, data.combat, tierKey);
        const xp = ms.stats['xp'] ?? 0;
        econ.forEach((e, i) => {
          xpByMember[i] = (xpByMember[i] ?? 0) + n * Math.round(xp * (1 + (e['xpGain'] ?? 0)));
        });
        const gf = (ms.economy['goldFind'] ?? 0) + goldFind;
        killGoldExact += n * (ms.stats['gold'] ?? 0) * meanVariance * (1 + gf);
        groups.push({
          monsterId,
          tier: tierKey,
          n,
          ctx: { mapId, monsterId, tier: tierKey, level: rec.level, magicFind, cardFind },
          table: data.dropTables.get(dropTableFor(data, monsterId, tierKey)),
        });
      }
    }
  }
  const K = sum(groups.map((x) => x.n));
  const extraRolls =
    eff !== undefined && K > 0 ? poisson(rng, (eff.extraLootRollsPerMin ?? 0) * minutes) : 0;
  const bulk = K > cfg.perKillRollMaxKills;

  // ---- loot rolls
  const rolled: Rolled[] = [];
  const bulkLow: { g: Group; rarity: RarityId; count: number }[] = [];
  /** Kill index -> group index (per-kill path: every kill; bulk: kills with a known monster). */
  const killGroup = new Map<number, number>();
  let pity = st.legendaryPity;
  const pushDrops = (idx: number, drops: readonly Drop[]): void => {
    for (const drop of drops) rolled.push({ idx, drop });
  };
  const extraGroups = (): number[] => {
    const out: number[] = [];
    for (let i = 0; i < extraRolls; i++) {
      out.push(rng.weightedIndex(groups.map((x) => x.n)));
    }
    return out;
  };

  if (!bulk) {
    const seq: number[] = [];
    groups.forEach((x, gi) => {
      for (let i = 0; i < x.n; i++) seq.push(gi);
    });
    for (let i = seq.length - 1; i > 0; i--) {
      const j = rng.int(0, i);
      const a = seq[i] ?? 0;
      seq[i] = seq[j] ?? 0;
      seq[j] = a;
    }
    const extrasAt = new Map<number, number[]>();
    for (const gi of extraGroups()) {
      const idx = rng.int(1, K);
      extrasAt.set(idx, [...(extrasAt.get(idx) ?? []), gi]);
    }
    seq.forEach((gi, i) => {
      const idx = i + 1;
      const grp = groups[gi];
      if (grp === undefined) return;
      killGroup.set(idx, gi);
      const r = rollKill(data, rng, grp.ctx, pity);
      pity = r.pity;
      pushDrops(idx, r.drops);
      for (const egi of extrasAt.get(idx) ?? []) {
        const eg = groups[egi];
        if (eg === undefined) continue;
        const x = rollExtraLoot(data, rng, eg.ctx, pity);
        pity = x.pity;
        pushDrops(idx, x.drops);
      }
    });
  } else {
    pity = bulkLoot(data, rng, groups, extraGroups(), K, st.legendaryPity, {
      rolled,
      bulkLow,
      killGroup,
    });
  }

  // ---- cards, runes, materials
  let cards = st.cards;
  const cardIds: string[] = [];
  const newCards: string[] = [];
  const runes: string[] = [];
  let materials = 0;
  const legendaries: string[] = [];
  const counts: Partial<Record<RarityId, RarityCounts>> = {};
  const countOf = (r: RarityId): RarityCounts => (counts[r] ??= emptyCounts());
  rolled.sort((a, b) => a.idx - b.idx);
  for (const { drop } of rolled) {
    if (drop.kind === 'card') {
      const r = addCard(cards, drop.id);
      cards = r.collection;
      cardIds.push(drop.id);
      if (r.isNew) newCards.push(drop.id);
    } else if (drop.kind === 'rune') {
      runes.push(drop.id);
    } else if (drop.kind === 'material') {
      materials += drop.count;
    }
  }

  // ---- pickup filter and bag
  const bag: BagEntry[] = st.bag.map((item, origin) => ({ item, origin }));
  const destroyed: ItemInstance[] = [];
  const outcomes: ItemOutcome[] = [];
  let ore = 0;
  let sellGoldTotal = 0;
  const rules = st.filterRules;
  const cap = st.bagCapacity;
  let bagFullSalvaged = 0;
  const displace = (index: number): void => {
    const [victim] = bag.splice(index, 1);
    if (victim === undefined) return;
    bagFullSalvaged += 1;
    if (victim.origin >= 0) destroyed.push(victim.item);
    else if (victim.outcome !== undefined) {
      const c = countOf(victim.outcome.item.rarity);
      c.kept -= 1;
      c.salvaged += 1;
      victim.outcome.action = 'salvage';
    }
  };
  const pickup = (item: GearItem, idx: number): void => {
    const c = countOf(item.rarity);
    c.dropped += 1;
    if (item.rarity === 'legendary') legendaries.push(item.legendaryId ?? '');
    const res = pickupItem(
      data,
      rules,
      bag.map((b) => b.item),
      cap,
      item,
    );
    ore += res.ore;
    sellGoldTotal += res.gold;
    const outcome: ItemOutcome = { item, action: res.action, idx };
    outcomes.push(outcome);
    if (res.action === 'keep') {
      if (res.displacedIndex !== null) displace(res.displacedIndex);
      bag.push({ item, origin: -1, outcome });
      c.kept += 1;
    } else if (res.action === 'salvage') {
      c.salvaged += 1;
      if (res.fullBag) bagFullSalvaged += 1;
    } else c.sold += 1;
  };
  for (const { idx, drop } of rolled) if (drop.kind === 'item') pickup(drop.item, idx);
  for (const low of bulkLow) {
    let left = low.count;
    const decided = decideByRarity(data, rules, low.rarity);
    const probe = { rarity: low.rarity, ilvl: low.g.ctx.level };
    const c = countOf(low.rarity);
    if (decided === 'salvage' || decided === 'sell') {
      c.dropped += left;
      if (decided === 'salvage') {
        c.salvaged += left;
        ore += left * salvageOre(data, probe);
      } else {
        c.sold += left;
        sellGoldTotal += left * sellGold(data, probe);
      }
      continue;
    }
    while (left > 0) {
      // undecidable rules need the real item; a kept item needs it for the bag
      if (decided === 'keep' && bag.length >= cap) {
        const victim = fullBagVictim(
          data,
          bag.map((b) => b.item),
          probe,
        );
        if (victim < 0) {
          c.dropped += left;
          c.salvaged += left;
          bagFullSalvaged += left;
          ore += left * salvageOre(data, probe);
          break;
        }
      }
      pickup(makeItem(data, rng, low.rarity, low.g.ctx.level, low.g.ctx), 0);
      left -= 1;
    }
  }

  // ---- xp, levels
  const party = st.party.map((ch) => cloneCharacter(ch));
  const newBonus = [...cardBookBonus(data, cards), ...extra];
  const levelsGained = party.map((ch, i) => {
    const gained = addXp(ch, data, xpByMember[i] ?? 0);
    if (gained > 0 && input.autoBuild === true) {
      autoAllocateAttributes(ch, data);
      autoLearnSkills(ch, data);
    }
    ch.bonusEffects = cloneJson(newBonus);
    return gained;
  });

  const killGold = Math.round(killGoldExact);
  const killsByMonster: Record<string, number> = {};
  const killsByTier: Record<string, number> = {};
  for (const x of groups) {
    killsByMonster[x.monsterId] = (killsByMonster[x.monsterId] ?? 0) + x.n;
    killsByTier[x.tier] = (killsByTier[x.tier] ?? 0) + x.n;
  }
  const dtSec = dtMs / 1000;
  const summary: SettleSummary = {
    dtSec,
    discardedSec: (rawMs - dtMs) / 1000,
    offline: input.offline ?? false,
    requestedMapId: st.mapId,
    mapId,
    fallback: mapId !== '' && mapId !== st.mapId,
    kills: K,
    killsByMonster,
    killsByTier,
    xp: sum(xpByMember),
    xpByMember,
    gold: killGold + sellGoldTotal,
    killGold,
    sellGold: sellGoldTotal,
    levelUps: sum(levelsGained),
    levelsGained,
    items: counts,
    cards: cardIds,
    newCards,
    runes,
    materials,
    salvageOre: ore,
    legendaries,
    extraLootRolls: extraRolls,
    bulk,
    bagFullSalvaged,
  };

  const kept = bag.flatMap((b) => (b.origin < 0 && b.outcome !== undefined ? [b.outcome] : []));
  const newItems = kept.map((o) => o.item);
  const script = buildScript(data, rng, {
    dtSec,
    groups,
    killGroup,
    outcomes,
    rolled,
    K,
    party,
    levelsGained,
    newIndex: new Map(kept.map((o, i) => [o, i])),
    eff,
    cueSeed: st.rngState >>> 0,
  });

  const grants: SettleResult['grants'] = { materials: {}, runes };
  const matTotal = materials + ore;
  if (matTotal > 0) grants.materials[data.loot.materialId] = matTotal;

  return {
    summary,
    newItems,
    destroyed,
    grants,
    state: {
      party,
      mapId: mapId === '' ? st.mapId : mapId,
      gold: st.gold + summary.gold,
      bag: bag.map((b) => b.item),
      bagCapacity: cap,
      filterRules: cloneJson(st.filterRules),
      legendaryPity: pity,
      cards,
      rngState: rng.getState(),
      lastSettledAt: input.now,
    },
    script,
  };
}

function emptyCounts(): RarityCounts {
  return { dropped: 0, kept: 0, salvaged: 0, sold: 0 };
}

/**
 * Bulk loot (> perKillRollMaxKills kills). Per group: dropping kills ~ Binomial(n,
 * equipChance), items per dropping kill from equipCount, low rarities split by sequential
 * binomials over their weights; each rare-or-better item gets its rarity from the rare+
 * weights and a uniform kill index in 1..K. Groups with guaranteeMinRarity (MVP tables)
 * and luk extra loot rolls run the per-kill functions at a uniform kill index. All indexed
 * events are walked in kill order so the pity counter (+1 per kill, reset by a legendary,
 * epic -> legendary at loot.legendaryPity) is the same as rolling kill by kill. Returns the
 * final pity.
 */
function bulkLoot(
  data: GameData,
  rng: Rng,
  groups: readonly Group[],
  extras: readonly number[],
  K: number,
  pity0: number,
  out: {
    rolled: Rolled[];
    bulkLow: { g: Group; rarity: RarityId; count: number }[];
    killGroup: Map<number, number>;
  },
): number {
  const cfg = data.loot;
  const boostFrom = rarityIndex(cfg, cfg.boostFromRarity);
  type Ev = { idx: number; kind: 'rare' | 'floor' | 'extra'; gi: number };
  const events: Ev[] = [];
  groups.forEach((grp, gi) => {
    const t = grp.table;
    if (t === undefined) return;
    if (t.guaranteeMinRarity !== undefined) {
      for (let i = 0; i < grp.n; i++) events.push({ idx: rng.int(1, K), kind: 'floor', gi });
      return;
    }
    const dropping = binomial(rng, grp.n, t.equipChance);
    const [lo, hi] = t.equipCount;
    let items = dropping * lo;
    if (hi - lo === 1) items += binomial(rng, dropping, 0.5);
    else if (hi > lo) for (let i = 0; i < dropping; i++) items += rng.int(0, hi - lo);
    const weights = rarityWeights(data, t.rareWeightMult, grp.ctx.magicFind);
    let left = items;
    let leftW = sum(weights);
    for (let r = 0; r < boostFrom; r++) {
      const w = weights[r] ?? 0;
      const c = leftW > 0 ? binomial(rng, left, w / leftW) : 0;
      left -= c;
      leftW -= w;
      const rarity = cfg.rarities[r]?.id;
      if (c > 0 && rarity !== undefined) out.bulkLow.push({ g: grp, rarity, count: c });
    }
    for (let i = 0; i < left; i++) events.push({ idx: rng.int(1, K), kind: 'rare', gi });
    const runeCount = binomial(rng, grp.n, t.runeChance);
    const runeIds = [...data.runes.keys()];
    for (let i = 0; i < runeCount; i++) {
      const id = rng.pick(runeIds);
      if (id !== undefined) out.rolled.push({ idx: rng.int(1, K), drop: { kind: 'rune', id } });
    }
    const mats = binomial(rng, grp.n, t.materialChance);
    if (mats > 0) {
      out.rolled.push({ idx: 0, drop: { kind: 'material', id: cfg.materialId, count: mats } });
    }
    const cardId = data.monsters.get(grp.monsterId)?.cardId;
    if (cardId !== undefined) {
      const cards = binomial(rng, grp.n, Math.min(1, t.cardChance * (1 + grp.ctx.cardFind)));
      for (let i = 0; i < cards; i++) {
        out.rolled.push({ idx: rng.int(1, K), drop: { kind: 'card', id: cardId } });
      }
    }
  });
  for (const gi of extras) events.push({ idx: rng.int(1, K), kind: 'extra', gi });
  events.sort((a, b) => a.idx - b.idx);

  let resetAt = -1;
  const pityAt = (idx: number): number => (resetAt < 0 ? pity0 + idx : idx - resetAt);
  for (const ev of events) {
    const grp = groups[ev.gi];
    if (grp === undefined) continue;
    if (ev.kind !== 'extra' && !out.killGroup.has(ev.idx)) out.killGroup.set(ev.idx, ev.gi);
    if (ev.kind === 'floor') {
      const r = rollKill(data, rng, grp.ctx, pityAt(ev.idx) - 1);
      if (r.pity === 0) resetAt = ev.idx;
      for (const drop of r.drops) out.rolled.push({ idx: ev.idx, drop });
      continue;
    }
    if (ev.kind === 'extra') {
      const r = rollExtraLoot(data, rng, grp.ctx, 1);
      if (r.pity === 0) resetAt = ev.idx;
      for (const drop of r.drops) out.rolled.push({ idx: ev.idx, drop });
      continue;
    }
    const t = grp.table;
    const weights = rarityWeights(data, t?.rareWeightMult ?? 1, grp.ctx.magicFind).map((w, i) =>
      i < boostFrom ? 0 : w,
    );
    let rarity = cfg.rarities[rng.weightedIndex(weights)]?.id ?? 'rare';
    if (
      rarity === 'epic' &&
      pityAt(ev.idx) >= cfg.legendaryPity &&
      legendaryCandidates(data, grp.ctx).length > 0
    ) {
      rarity = 'legendary';
    }
    const item = makeItem(data, rng, rarity, grp.ctx.level, grp.ctx);
    if (item.rarity === 'legendary') resetAt = ev.idx;
    out.rolled.push({ idx: ev.idx, drop: { kind: 'item', item } });
  }
  return pityAt(K);
}

/**
 * The filter action every item of `rarity` gets regardless of its other fields, or null
 * when a rule before the deciding one depends on slot / class / affixes (then each item is
 * generated and filtered for real). Items of a low rarity have rarityDef.sockets sockets.
 */
function decideByRarity(
  data: GameData,
  rules: readonly FilterRule[],
  rarity: RarityId,
): FilterAction | null {
  const cfg = data.loot;
  const ri = rarityIndex(cfg, rarity);
  const def = cfg.rarities[ri];
  const sockets = def?.sockets ?? 0;
  const maxAffixes = def?.affixes[1] ?? 0;
  for (const r of rules) {
    const w = r.when;
    if (w.rarity !== undefined) {
      const list: readonly string[] = Array.isArray(w.rarity) ? w.rarity : [w.rarity];
      if (!list.includes(rarity)) continue;
    }
    if (w.minRarity !== undefined && ri < rarityIndex(cfg, w.minRarity)) continue;
    if (w.maxRarity !== undefined && ri > rarityIndex(cfg, w.maxRarity)) continue;
    if (w.minSockets !== undefined && sockets < w.minSockets) continue;
    if (w.maxSockets !== undefined && sockets > w.maxSockets) continue;
    if (w.affix !== undefined && maxAffixes === 0) continue;
    if (w.slot !== undefined || w.classId !== undefined || w.affix !== undefined) return null;
    return r.action;
  }
  return 'keep';
}

/**
 * Skill cues of a settle script (no RNG, so the settlement's rolls stay the same): each
 * skill on a member's auto-cast bar that has a display `fx` gives a `cast`, one that sets up
 * a party summon (combat.summons) gives a `summon` with its duration, every
 * max(cooldownSec, scriptCueMinGapSec) seconds, staggered per member and bar slot.
 */
function skillCues(data: GameData, party: readonly Character[], windowMs: number): ScriptEvent[] {
  const cfg = data.online.settle;
  const out: ScriptEvent[] = [];
  const slots = Math.floor(data.combat.autoCast.maxSkills);
  party.forEach((ch, member) => {
    skillBar(ch, data, slots).forEach((skillId, k) => {
      const sk = data.skills.get(skillId);
      if (sk === undefined) return;
      let summonId: string | undefined;
      let durationSec = 0;
      for (const e of sk.effects ?? []) {
        if (e.kind !== 'trigger' || e.action.do !== 'summon') continue;
        if (!(e.action.summonId in data.combat.summons)) continue;
        summonId = e.action.summonId;
        durationSec = e.action.durationSec;
      }
      if (summonId === undefined && sk.fx === undefined) return;
      const gapMs = Math.max(sk.cooldownSec ?? 0, cfg.scriptCueMinGapSec) * 1000;
      // members and slots start apart, so cues of one settle do not land on the same beat
      const first =
        cfg.scriptSpawnLeadMs + ((member * slots + k) * gapMs) / (party.length * slots + 1);
      for (let t = first; t <= windowMs; t += gapMs) {
        const tMs = Math.floor(t);
        if (summonId !== undefined) {
          out.push({
            tMs,
            kind: 'summon',
            member,
            summonId,
            durationMs: Math.round(durationSec * 1000),
          });
        } else {
          out.push({ tMs, kind: 'cast', member, skillId });
        }
      }
    });
  });
  return out;
}

/**
 * Event script of the last W = min(scriptWindowSec, dt) seconds: the number of kills in the
 * window ~ Binomial(K, W / dt) (capped at scriptMaxKills), taken as the last kills of the
 * settled sequence, so every scripted kill is one of the summary's kills (per monster too).
 * Kill times are spread over the window with jitter; each kill has a spawn before it and
 * its drops / cards right after it. Bulk settlements show only the rare-or-better drops.
 * Level-ups come last. Times are integers in [0, W·1000], strictly increasing.
 */
function buildScript(
  data: GameData,
  rng: Rng,
  s: {
    dtSec: number;
    groups: readonly Group[];
    killGroup: ReadonlyMap<number, number>;
    outcomes: readonly ItemOutcome[];
    rolled: readonly Rolled[];
    K: number;
    party: readonly Character[];
    levelsGained: readonly number[];
    /** Kept outcome -> index in newItems. */
    newIndex: ReadonlyMap<ItemOutcome, number>;
    eff: Efficiency | undefined;
    /** Seed of the separate display rng (M23 cues): the input rngState. */
    cueSeed: number;
  },
): ScriptEvent[] {
  const cfg = data.online.settle;
  const windowSec = Math.min(cfg.scriptWindowSec, s.dtSec);
  if (windowSec <= 0) return [];
  const windowMs = Math.floor(windowSec * 1000);
  const nW = Math.min(cfg.scriptMaxKills, binomial(rng, s.K, windowSec / s.dtSec));
  const first = s.K - nW + 1;
  // monsters of the window's kills: known ones, the rest drawn from what is left per group
  const left = s.groups.map((g) => g.n);
  for (let idx = first; idx <= s.K; idx++) {
    const gi = s.killGroup.get(idx);
    if (gi !== undefined) left[gi] = (left[gi] ?? 0) - 1;
  }
  const outcomesAt = new Map<number, ItemOutcome[]>();
  for (const o of s.outcomes) {
    if (o.idx >= first) outcomesAt.set(o.idx, [...(outcomesAt.get(o.idx) ?? []), o]);
  }
  const cardsAt = new Map<number, string[]>();
  for (const r of s.rolled) {
    if (r.drop.kind === 'card' && r.idx >= first) {
      cardsAt.set(r.idx, [...(cardsAt.get(r.idx) ?? []), r.drop.id]);
    }
  }
  const events: ScriptEvent[] = [];
  const slot = nW > 0 ? windowMs / nW : windowMs;
  const lead = Math.min(cfg.scriptSpawnLeadMs, Math.floor(slot * 0.3));
  let last = 0;
  for (let j = 0; j < nW; j++) {
    const idx = first + j;
    let gi = s.killGroup.get(idx);
    if (gi === undefined) {
      gi = rng.weightedIndex(left);
      if (gi >= 0) left[gi] = (left[gi] ?? 0) - 1;
    }
    const grp = s.groups[gi];
    if (grp === undefined) continue;
    const t = Math.floor(slot * (j + 0.5 + 0.3 * (rng.float() - 0.5)));
    const uid = j + 1;
    events.push({ tMs: t - lead, kind: 'spawn', monsterId: grp.monsterId, uid });
    events.push({ tMs: t, kind: 'kill', monsterId: grp.monsterId, uid });
    for (const o of outcomesAt.get(idx) ?? []) {
      const ev: ScriptEvent = {
        tMs: t + 1,
        kind: 'drop',
        monsterId: grp.monsterId,
        uid,
        itemId: o.item.legendaryId ?? o.item.baseId,
        rarity: o.item.rarity,
        action: o.action,
      };
      const ni = s.newIndex.get(o);
      if (ni !== undefined) ev.newItemIndex = ni;
      events.push(ev);
    }
    for (const id of cardsAt.get(idx) ?? []) {
      events.push({ tMs: t + 1, kind: 'card', monsterId: grp.monsterId, itemId: id, uid });
    }
    last = t;
  }
  // cues only decorate fighting: a window without kills shows none
  if (nW > 0) events.push(...skillCues(data, s.party, windowMs));
  s.levelsGained.forEach((n, member) => {
    if (n > 0) {
      events.push({
        tMs: last + 1,
        kind: 'levelUp',
        member,
        level: s.party[member]?.level ?? 0,
      });
    }
  });
  const out = normalizeScript(events);
  // never past the window (only possible when kills are packed tighter than 1 ms)
  const base = out.filter((e) => e.tMs <= windowMs);
  return settleCues(data, base, { party: s.party, eff: s.eff, seed: s.cueSeed, windowMs });
}

/**
 * M23 display cues of a settle script, drawn from their own Rng (seeded by the input
 * rngState), so the settlement's rolls and every existing event time stay the same: per
 * scripted kill up to online.settle.scriptHits.maxPerKill cues, a `charge` included (a
 * charge with the map's dive rate, Efficiency.divesPerKill, ending inside the window; an
 * incoming hit with incomingChance; the killing blow, then earlier hits at the attacker's
 * cadence), so the script holds at most scriptHits.max cues; the kill event names the
 * member of the killing blow. Cues take free ms (insertAtFreeTimes).
 */
function settleCues(
  data: GameData,
  base: ScriptEvent[],
  s: {
    party: readonly Character[];
    eff: Efficiency | undefined;
    seed: number;
    windowMs: number;
  },
): ScriptEvent[] {
  const hc = data.online.settle.scriptHits;
  const kills = base.filter((e) => e.kind === 'kill' && e.uid !== undefined);
  if (kills.length === 0 || s.party.length === 0) return base;
  const perKill = Math.min(hc.maxPerKill, Math.floor(hc.max / kills.length));
  if (perKill <= 0) return base;
  const rng = new Rng(fnv1a32(`script-cues:${s.seed}`));
  const members = s.party.map((ch) => {
    const cls = data.classes.get(ch.classId);
    const row = cls?.row ?? 'front';
    const attack: ScriptAttack =
      row === 'front' ? 'melee' : cls?.damageType === 'magic' ? 'cast' : 'ranged';
    return { row, attack };
  });
  const front = members.flatMap((m, i) => (m.row === 'front' ? [i] : []));
  const back = members.flatMap((m, i) => (m.row === 'front' ? [] : [i]));
  const share = data.combat.threat.frontShare;
  const threatPick = (): number => {
    if (front.length > 0 && (back.length === 0 || rng.chance(share))) return rng.pick(front) ?? 0;
    return rng.pick(back) ?? 0;
  };
  const spawnAt = new Map<number, number>();
  for (const e of base) if (e.kind === 'spawn' && e.uid !== undefined) spawnAt.set(e.uid, e.tMs);
  const extra: ScriptEvent[] = [];
  /** Latest time per extra event (hits stay before their kill). */
  const limits: (number | undefined)[] = [];
  const killer = new Map<number, number>();
  for (const k of kills) {
    const uid = k.uid ?? 0;
    const t1 = k.tMs;
    const t0 = spawnAt.get(uid) ?? t1 - 1000;
    const span = t1 - t0;
    if (span < 4) continue;
    const rec = data.monsters.get(k.monsterId ?? '');
    const earliest = t0 + Math.floor(span * 0.4);
    let budget = perKill;
    let hitTarget: number | undefined;
    let incomingFrom = earliest;
    const dp = s.eff?.divesPerKill?.[k.monsterId ?? ''] ?? 0;
    // (a charge counts against the cue budget; the killing blow always keeps one)
    if (rec?.dive !== undefined && dp > 0 && back.length > 0 && budget > 1 && rng.chance(dp)) {
      const want = rec.dive.target === 'ranged' ? 'ranged' : 'cast';
      const pool =
        rec.dive.target === 'ranged' || rec.dive.target === 'caster'
          ? back.filter((i) => members[i]?.attack === want)
          : [];
      const target = rng.pick(pool.length > 0 ? pool : back) ?? 0;
      const tMs = t0 + Math.floor(span * 0.3);
      const endMs = Math.min(s.windowMs, tMs + Math.floor(span * 0.25));
      const ev: ScriptEvent = { tMs, kind: 'charge', uid, member: target, endMs };
      if (front.length > 0 && rng.chance(s.eff?.interceptRate ?? 0)) {
        ev.intercepted = rng.pick(front) ?? 0;
      }
      extra.push(ev);
      hitTarget = ev.intercepted ?? target;
      incomingFrom = endMs;
      budget -= 1;
    }
    if (budget > 1 && rng.chance(hc.incomingChance)) {
      const member = hitTarget ?? threatPick();
      const tMs = incomingFrom + rng.int(0, Math.max(0, t1 - 2 - incomingFrom));
      const attack: ScriptAttack = rec?.behavior === 'ranged' ? 'ranged' : 'melee';
      extra.push({ tMs, kind: 'hit', uid, member, incoming: true, attack });
      limits[extra.length - 1] = t1 - 1;
      budget -= 1;
    }
    const n = 1 + rng.int(0, budget - 1);
    let t = t1 - 1;
    for (let i = 0; i < n && (i === 0 || t >= earliest); i++) {
      const member = rng.int(0, s.party.length - 1);
      const m = members[member];
      if (m === undefined) break;
      extra.push({ tMs: t, kind: 'hit', uid, member, attack: m.attack });
      limits[extra.length - 1] = t1 - 1;
      if (i === 0) killer.set(uid, member);
      t -= m.row === 'front' ? hc.frontCadenceMs : hc.backCadenceMs;
    }
  }
  const named = base.map((e) => {
    const m = e.kind === 'kill' && e.uid !== undefined ? killer.get(e.uid) : undefined;
    return m === undefined ? e : { ...e, member: m };
  });
  return insertAtFreeTimes(named, extra, s.windowMs, limits);
}
