// Progression run and GDD 14 report for tools/sim.ts (`--progress=1`).
//
// A progression run models realistic idle play from a fresh account: Lv 1 starter-class
// members holding the account's starter items (online.json account.starterItems, white),
// promotion to the planned class at its unlock level (plus account.classStarterItems), auto allocation and auto skills on
// level-up (Combat autoBuild), and gear only from drops: every item that drops is kept
// (identified for free) and each member wears, per slot, the best item it may equip
// (same rule as the server's canEquip) by a simple score (main stat of the class's damage
// type, half of def + mdef, +25% per rarity step). The party moves to the best map it can
// clear: every time the party's level changes, each unlocked map (unlockAfter chain +
// levelRange[0], like the server's unlockedMapsFor) gets a core computeEfficiency run
// with the current loadout, and the party goes to the clearable one with the most XP per
// minute (settle uses the same canClear flag). A wipe retreats along unlockAfter (GDD
// 5.5). Drops roll through core lootHooks with one pity counter. The run uses the tick
// Combat (settle agrees with it within 15%, checked by the fixed-map mode).
import {
  buildMember,
  challengeMvp,
  cloneCharacter,
  classChain,
  Combat,
  computeEfficiency,
  createItem,
  emptyDropSummary,
  identifyItem,
  lootHooks,
  rarityIndex,
  Rng,
  tallyDrops,
  usableBy,
  type Character,
  type DropSummary,
  type GameData,
  type GearItem,
  type GearPresets,
  type SlotId,
  unlockedMaps as coreUnlockedMaps,
} from '../packages/core/src/index.js';

export interface ProgressOptions {
  party: readonly string[];
  hours: number;
  seed: number;
}

export interface MapStint {
  map: string;
  /** Combat seconds when the party moved there. */
  atSec: number;
  level: number;
}

export interface ProgressResult {
  seed: number;
  hours: number;
  /** Party level (lowest member) -> combat seconds it was first reached. */
  levelAtSec: Record<number, number>;
  endLevels: number[];
  endClasses: string[];
  /** Per member: slot -> "baseId:rarity" worn at the end. */
  endGear: Record<string, string>[];
  /** Combat seconds of each member's promotion, -1 if none. */
  promotedAtSec: number[];
  maps: MapStint[];
  kills: number;
  deaths: number;
  /** M23: deaths per party member (party order). */
  deathsByMember: number[];
  /** M23: dives started / stopped on the way / pulled back. */
  dives: number;
  intercepts: number;
  peels: number;
  wipes: number;
  /**
   * map id -> deaths and minutes while the party's (lowest) level was inside that map's
   * levelRange and the party was on it: GDD 14 "deaths per hour on a same-level map".
   */
  inRange: Record<string, { minutes: number; deaths: number }>;
  /**
   * map id -> the party (deep copies, gear included) at the first minute its lowest level
   * reached the map's levelRange[0]: the "typical gear" for the entry-level fixed run.
   */
  entryParty: Record<string, Character[]>;
  /** map id -> minutes spent, deaths, kills and party gold there. */
  byMap: Record<string, { minutes: number; deaths: number; kills: number; gold: number }>;
  /**
   * region id -> combat seconds the party first stood on one of its maps, and the first
   * legendary / soul card dropped after that (-1 = none): "first legendary after entering
   * the region" (ROADMAP M19).
   */
  regions: Record<string, { entrySec: number; firstLegendarySec: number; firstCardSec: number }>;
  /** Party (deep copies) when its lowest level first reached each of SNAPSHOT_LEVELS. */
  levelParty: Record<number, Character[]>;
  loot: DropSummary;
  endPity: number;
}

/** Maps open at `level` (server rule, core unlockedMaps: chain + levelRange[0], gating). */
export function unlockedMaps(data: GameData, level: number): string[] {
  return coreUnlockedMaps(data, [], level);
}

/** The clearable unlocked map with the most XP / min for this loadout (fallback: `current`). */
export function bestMap(data: GameData, party: readonly Character[], current: string): string {
  const level = Math.max(...party.map((c) => c.level));
  let best = current;
  let bestXp = -1;
  for (const id of unlockedMaps(data, level)) {
    const e = computeEfficiency(data, party, id);
    if (!e.canClear) continue;
    if (e.xpPerMin > bestXp) {
      bestXp = e.xpPerMin;
      best = id;
    }
  }
  return best;
}

/** Server rule (apps/server services/party.ts canEquip): class chain or class weapon types. */
export function canEquip(data: GameData, ch: Character, item: GearItem): boolean {
  if (usableBy(data, item, classChain(ch, data))) return true;
  const base = data.items.get(item.baseId);
  const cls = data.classes.get(ch.classId);
  if (base?.weaponType === undefined || cls === undefined) return false;
  const types = base.slot === 'weapon' ? cls.weaponTypes : (cls.offhandTypes ?? []);
  return types.includes(base.weaponType);
}

/** Auto-equip score of `item` for `ch` (higher is better). */
export function gearScore(data: GameData, ch: Character, item: GearItem): number {
  const base = data.items.get(item.baseId);
  if (base === undefined) return 0;
  const magic = data.classes.get(ch.classId)?.damageType === 'magic';
  const main = magic ? (item.matk ?? base.matk ?? 0) : (item.atk ?? base.atk ?? 0);
  const guard = (item.def ?? base.def ?? 0) + (item.mdef ?? base.mdef ?? 0);
  const raw = main + 0.5 * guard + (base.slot === 'amulet' || base.slot === 'ring' ? 1 : 0);
  return raw * (1 + 0.25 * rarityIndex(data.loot, item.rarity));
}

/**
 * Re-dresses every member from `stash` (all items owned, worn or not): per member in party
 * order, per slot, the best-scoring item it may equip that nobody else wears. Returns the
 * members whose equipment changed.
 */
export function autoEquip(
  data: GameData,
  party: readonly Character[],
  stash: readonly GearItem[],
): Set<number> {
  const changed = new Set<number>();
  const taken = new Set<GearItem>();
  party.forEach((ch, i) => {
    const best = new Map<SlotId, { item: GearItem; score: number }>();
    for (const item of stash) {
      if (taken.has(item) || !canEquip(data, ch, item)) continue;
      const score = gearScore(data, ch, item);
      if (score <= 0) continue;
      const cur = best.get(item.slot);
      if (cur === undefined || score > cur.score) best.set(item.slot, { item, score });
    }
    const next: Character['equipment'] = {};
    for (const [slot, { item }] of best) {
      next[slot] = item;
      taken.add(item);
    }
    const before = ch.equipment;
    const same =
      Object.keys(before).length === best.size &&
      [...best].every(([slot, { item }]) => before[slot] === item);
    if (!same) {
      ch.equipment = next;
      changed.add(i);
    }
  });
  return changed;
}

/** Levels whose party runProgress keeps (M19 sand_whale_saha uses Lv 45, M21 abyssal_angler
 * Lv 60, M22 nameless_codex Lv 75, M25 hrimthurs_king Lv 90). */
export const SNAPSHOT_LEVELS = [45, 60, 75, 90] as const;

export function runProgress(data: GameData, opts: ProgressOptions): ProgressResult {
  const members = opts.party.map((id) => buildMember(data, id, 1));
  const starterRng = new Rng(opts.seed);
  const stash: GearItem[] = [];
  for (let i = 0; i < members.length; i++) {
    for (const s of data.online.account.starterItems) {
      stash.push(createItem(data, starterRng, s.baseId, s.rarity, s.ilvl));
    }
  }
  autoEquip(data, members, stash);
  const startMap = data.online.account.startMapId;
  const loot = emptyDropSummary();
  const lootState = { pity: 0 };
  let newItems = 0;
  const regions: ProgressResult['regions'] = {};
  let regionNow = '';
  const combat = new Combat(data, opts.seed, startMap, members, {
    plans: opts.party,
    recordEvents: false,
    retreatOnWipe: true,
    hooks: lootHooks(data, lootState, (drops, c) => {
      tallyDrops(loot, drops, c.time);
      const reg = regions[regionNow];
      for (const d of drops) {
        if (reg !== undefined) {
          if (d.kind === 'item' && d.item.rarity === 'legendary' && reg.firstLegendarySec < 0) {
            reg.firstLegendarySec = c.time;
          }
          if (d.kind === 'card' && reg.firstCardSec < 0) reg.firstCardSec = c.time;
        }
        if (d.kind !== 'item') continue;
        stash.push(identifyItem(data.loot, d.item));
        newItems++;
      }
    }),
  });
  const tickRate = data.combat.tickRate;
  const totalTicks = Math.round(opts.hours * 3600 * tickRate);
  const levels = members.map((ch) => ch.level);
  const classes = members.map((ch) => ch.classId);
  const promotedAtSec = members.map(() => -1);
  const levelAtSec: Record<number, number> = { 1: 0 };
  const maps: MapStint[] = [];
  let partyLevel = 0;
  const inRange: ProgressResult['inRange'] = {};
  const entryParty: ProgressResult['entryParty'] = {};
  const snapshot = (lv: number): void => {
    for (const m of data.maps.values()) {
      if (entryParty[m.id] === undefined && lv >= m.levelRange[0]) {
        entryParty[m.id] = members.map(cloneCharacter);
      }
    }
  };
  snapshot(1);
  const levelParty: ProgressResult['levelParty'] = {};
  const enterRegion = (sec: number): void => {
    regionNow = data.maps.get(combat.mapId)?.regionId ?? '';
    regions[regionNow] ??= { entrySec: sec, firstLegendarySec: -1, firstCardSec: -1 };
  };
  enterRegion(0);
  let lastDeaths = 0;
  let lastKills = 0;
  let lastGold = 0;
  const byMap: ProgressResult['byMap'] = {};
  const pick = (sec: number): void => {
    const lv = Math.min(...members.map((c) => c.level));
    if (lv === partyLevel) return;
    partyLevel = lv;
    const id = bestMap(data, members, combat.mapId);
    if (id !== combat.mapId) combat.setMap(id);
    if (maps.at(-1)?.map !== id) maps.push({ map: id, atSec: sec, level: lv });
  };
  pick(0);
  for (let t = 1; t <= totalTicks; t++) {
    combat.step();
    if (t % (60 * tickRate) !== 0) continue;
    const sec = t / tickRate;
    let regear = newItems > 0;
    let levelled = false;
    newItems = 0;
    combat.party.forEach((c, i) => {
      const ch = c.character;
      if (ch === null) return;
      if (ch.classId !== classes[i]) {
        classes[i] = ch.classId;
        promotedAtSec[i] = sec;
        regear = true;
        // the server grants the class starter kit on class change (classStarterItems)
        for (const s of data.online.account.classStarterItems[ch.classId] ?? []) {
          stash.push(createItem(data, starterRng, s.baseId, s.rarity, s.ilvl));
        }
      }
      if (ch.level !== levels[i]) {
        levels[i] = ch.level;
        levelled = true;
      }
    });
    if (regear) {
      const changed = autoEquip(data, members, stash);
      combat.party.forEach((c, i) => {
        if (changed.has(i)) combat.refreshMember(c);
      });
    }
    const lv = Math.min(...members.map((c) => c.level));
    const range = data.maps.get(combat.mapId)?.levelRange ?? [0, 0];
    if (lv >= range[0] && lv <= range[1]) {
      const r = (inRange[combat.mapId] ??= { minutes: 0, deaths: 0 });
      r.deaths += combat.totals.deaths - lastDeaths;
      r.minutes += 1;
    }
    snapshot(lv);
    for (const l of SNAPSHOT_LEVELS) {
      if (lv >= l && levelParty[l] === undefined) levelParty[l] = members.map(cloneCharacter);
    }
    const stat = (byMap[combat.mapId] ??= { minutes: 0, deaths: 0, kills: 0, gold: 0 });
    stat.minutes += 1;
    stat.deaths += combat.totals.deaths - lastDeaths;
    stat.kills += combat.totals.kills - lastKills;
    stat.gold += combat.totals.gold - lastGold;
    lastDeaths = combat.totals.deaths;
    lastKills = combat.totals.kills;
    lastGold = combat.totals.gold;
    for (let l = 2; l <= lv; l++) if (levelAtSec[l] === undefined) levelAtSec[l] = sec;
    if (levelled) pick(sec);
    // A wipe retreats along unlockAfter; record it so the stints stay truthful.
    if (maps.at(-1)?.map !== combat.mapId) {
      maps.push({ map: combat.mapId, atSec: sec, level: lv });
    }
    enterRegion(sec);
  }
  const tot = combat.totals;
  return {
    seed: opts.seed,
    hours: opts.hours,
    levelAtSec,
    endLevels: members.map((c) => c.level),
    endClasses: members.map((c) => c.classId),
    endGear: members.map((c) =>
      Object.fromEntries(
        Object.entries(c.equipment).map(([slot, it]) => [
          slot,
          `${it?.baseId ?? ''}:${it?.rarity ?? ''}`,
        ]),
      ),
    ),
    promotedAtSec,
    maps,
    kills: tot.kills,
    deaths: tot.deaths,
    deathsByMember: combat.party.map((c) => c.deaths),
    dives: tot.dives,
    intercepts: tot.intercepts,
    peels: tot.peels,
    wipes: tot.wipes,
    inRange,
    entryParty,
    byMap,
    regions,
    levelParty,
    loot: JSON.parse(JSON.stringify(loot)) as DropSummary,
    endPity: lootState.pity,
  };
}

/**
 * Deaths per hour of a frozen party (no XP, no auto build, no retreat) on `mapId`: the
 * entry-level fixed run of GDD 14's same-level death rule.
 */
export function fixedDeathsPerHour(
  data: GameData,
  party: readonly Character[],
  mapId: string,
  seed: number,
  hours = 1,
): number {
  const combat = new Combat(data, seed, mapId, party.map(cloneCharacter), {
    recordEvents: false,
    retreatOnWipe: false,
    grantXp: false,
    autoBuild: false,
  });
  const ticks = Math.round(hours * 3600 * data.combat.tickRate);
  for (let t = 0; t < ticks; t++) combat.step();
  return combat.totals.deaths / hours;
}

/** Runs with fewer in-range minutes on a map are left out of its in-range median. */
export const IN_RANGE_MIN_MINUTES = 10;

export interface MvpTrial {
  seed: number;
  killed: boolean;
  seconds: number;
  deaths: number;
  wiped: boolean;
}

/** One MVP challenge per seed with a fresh party at `level` in preset `gear`. */
export function mvpTrials(
  data: GameData,
  party: readonly string[],
  mvpId: string,
  level: number,
  gear: string,
  presets: GearPresets,
  seed: number,
  seeds: number,
): MvpTrial[] {
  const members = party.map((id) => buildMember(data, id, level, presets[gear]));
  const out: MvpTrial[] = [];
  for (let i = 0; i < seeds; i++) {
    const r = challengeMvp(data, { party: members, mvpId, seed: seed + i, pity: 0 });
    out.push({
      seed: seed + i,
      killed: r.killed,
      seconds: r.seconds,
      deaths: r.deaths,
      wiped: r.wiped,
    });
  }
  return out;
}

/** One MVP challenge per party (party i uses seed + i): drop-geared parties of a run. */
export function mvpTrialsOf(
  data: GameData,
  parties: readonly (readonly Character[])[],
  mvpId: string,
  seed: number,
): MvpTrial[] {
  return parties.map((party, i) => {
    const r = challengeMvp(data, { party, mvpId, seed: seed + i, pity: 0 });
    return {
      seed: seed + i,
      killed: r.killed,
      seconds: r.seconds,
      deaths: r.deaths,
      wiped: r.wiped,
    };
  });
}

/** Median; NaN for an empty list. */
export function median(xs: readonly number[]): number {
  const v = [...xs].sort((a, b) => a - b);
  if (v.length === 0) return Number.NaN;
  const m = Math.floor(v.length / 2);
  return v.length % 2 === 1 ? (v[m] ?? 0) : ((v[m - 1] ?? 0) + (v[m] ?? 0)) / 2;
}

/** Time to an event in hours; a run that never got there counts as +Infinity (median-safe). */
export function hoursOr(sec: number | undefined): number {
  return sec === undefined || sec < 0 ? Number.POSITIVE_INFINITY : sec / 3600;
}

export interface Gdd14Row {
  metric: string;
  band: string;
  median: number;
  unit: string;
  ok: boolean;
}

export interface Gdd14Input {
  progress: readonly ProgressResult[];
  /** Fixed-map runs: wheatfield_1, Lv 1, white, 1 h, per-hour kills / deaths. */
  wheatKillsPerHour: readonly number[];
  mochi: Record<string, readonly MvpTrial[]>;
  /** map id -> entry-level fixed-run deaths/h, one per seed (fixedDeathsPerHour). */
  entryDeaths: Record<string, readonly number[]>;
  /** M19: sand_whale_saha with each run's Lv 45 drop-geared party (omitted: no row). */
  whale?: readonly MvpTrial[];
  /** M21: abyssal_angler with each run's Lv 60 drop-geared party (omitted: no row). */
  angler?: readonly MvpTrial[];
  /** M22: nameless_codex with each run's Lv 75 drop-geared party (omitted: no row). */
  codex?: readonly MvpTrial[];
  /** M25: hrimthurs_king with each run's Lv 90 drop-geared party (omitted: no row). */
  king?: readonly MvpTrial[];
}

/** Progress runs at least this long also report the region 3 (M19) rows. */
export const REGION3_MIN_HOURS = 16;
/** Progress runs at least this long also report the region 4 (M21) rows. */
export const REGION4_MIN_HOURS = 36;
/** Progress runs at least this long also report the region 5 (M22) rows. */
export const REGION5_MIN_HOURS = 52;
/** Progress runs at least this long also report the region 6 (M25) rows. */
export const REGION6_MIN_HOURS = 76;

/** Median hours from entering `region` to its first legendary / soul card (+Infinity: none). */
function afterEntry(
  p: readonly ProgressResult[],
  region: string,
  pick: 'firstLegendarySec' | 'firstCardSec',
): number {
  return median(
    p.map((r) => {
      const reg = r.regions[region];
      return reg === undefined
        ? Number.POSITIVE_INFINITY
        : hoursOr(reg[pick]) - reg.entrySec / 3600;
    }),
  );
}

/** Median kill seconds of MVP trials (a failed attempt counts as +Infinity). */
function killSeconds(trials: readonly MvpTrial[]): number {
  return median(trials.map((t) => (t.killed ? t.seconds : Number.POSITIVE_INFINITY)));
}

/** The GDD 14 table from progression runs, fixed-map runs and MVP trials. */
export function gdd14Rows(input: Gdd14Input): Gdd14Row[] {
  const p = input.progress;
  const lv15 = median(p.map((r) => hoursOr(r.levelAtSec[15]) * 60));
  const lv15to30 = median(p.map((r) => hoursOr(r.levelAtSec[30]) - hoursOr(r.levelAtSec[15])));
  const kills = median(input.wheatKillsPerHour);
  const leg = median(p.map((r) => hoursOr(r.loot.firstLegendarySec)));
  const card = median(p.map((r) => hoursOr(r.loot.firstCardSec)));
  const rows: Gdd14Row[] = [
    {
      metric: 'Lv 1 -> 15',
      band: '45-90',
      median: lv15,
      unit: 'min',
      ok: lv15 >= 45 && lv15 <= 90,
    },
    {
      metric: 'Lv 15 -> 30',
      band: '3-5',
      median: lv15to30,
      unit: 'h',
      ok: lv15to30 >= 3 && lv15to30 <= 5,
    },
    {
      metric: 'kills/h wheatfield_1',
      band: '600-1000',
      median: kills,
      unit: '/h',
      ok: kills >= 600 && kills <= 1000,
    },
    { metric: 'first legendary', band: '2-6', median: leg, unit: 'h', ok: leg >= 2 && leg <= 6 },
    { metric: 'first soul card', band: '1-4', median: card, unit: 'h', ok: card >= 1 && card <= 4 },
  ];
  if (p.length > 0 && p.every((r) => r.hours >= REGION3_MIN_HOURS)) {
    const lv30to45 = median(p.map((r) => hoursOr(r.levelAtSec[45]) - hoursOr(r.levelAtSec[30])));
    rows.push({
      metric: 'Lv 30 -> 45',
      band: '7-11',
      median: lv30to45,
      unit: 'h',
      ok: lv30to45 >= 7 && lv30to45 <= 11,
    });
    const leg3 = afterEntry(p, 'redsand', 'firstLegendarySec');
    const card3 = afterEntry(p, 'redsand', 'firstCardSec');
    rows.push(
      {
        metric: 'redsand first legendary',
        band: '2-6',
        median: leg3,
        unit: 'h',
        ok: leg3 >= 2 && leg3 <= 6,
      },
      {
        metric: 'redsand first soul card',
        band: '1-4',
        median: card3,
        unit: 'h',
        ok: card3 >= 1 && card3 <= 4,
      },
    );
  }
  if (input.whale !== undefined && input.whale.length > 0) {
    const s = killSeconds(input.whale);
    rows.push({
      metric: 'sand_whale_saha Lv45 drops',
      band: '60-120',
      median: s,
      unit: 's',
      ok: s >= 60 && s <= 120,
    });
  }
  if (p.length > 0 && p.every((r) => r.hours >= REGION4_MIN_HOURS)) {
    // M21 target (DECISIONS): the level curve puts Lv 45 -> 60 at about 1.8x Lv 30 -> 45
    const lv45to60 = median(p.map((r) => hoursOr(r.levelAtSec[60]) - hoursOr(r.levelAtSec[45])));
    const leg4 = afterEntry(p, 'fogharbor', 'firstLegendarySec');
    const card4 = afterEntry(p, 'fogharbor', 'firstCardSec');
    rows.push(
      {
        metric: 'Lv 45 -> 60',
        band: '12-18',
        median: lv45to60,
        unit: 'h',
        ok: lv45to60 >= 12 && lv45to60 <= 18,
      },
      {
        metric: 'fogharbor first legendary',
        band: '2-6',
        median: leg4,
        unit: 'h',
        ok: leg4 >= 2 && leg4 <= 6,
      },
      {
        metric: 'fogharbor first soul card',
        band: '1-4',
        median: card4,
        unit: 'h',
        ok: card4 >= 1 && card4 <= 4,
      },
    );
  }
  if (input.angler !== undefined && input.angler.length > 0) {
    const s = killSeconds(input.angler);
    rows.push({
      metric: 'abyssal_angler Lv60 drops',
      band: '60-120',
      median: s,
      unit: 's',
      ok: s >= 60 && s <= 120,
    });
  }
  if (p.length > 0 && p.every((r) => r.hours >= REGION5_MIN_HOURS)) {
    // M22 target (DECISIONS): the level curve puts Lv 60 -> 75 at about 1.54x the kills of
    // Lv 45 -> 60 (13.5 h measured in M21), about 21 h
    const lv60to75 = median(p.map((r) => hoursOr(r.levelAtSec[75]) - hoursOr(r.levelAtSec[60])));
    const leg5 = afterEntry(p, 'skylibrary', 'firstLegendarySec');
    const card5 = afterEntry(p, 'skylibrary', 'firstCardSec');
    rows.push(
      {
        metric: 'Lv 60 -> 75',
        band: '17-25',
        median: lv60to75,
        unit: 'h',
        ok: lv60to75 >= 17 && lv60to75 <= 25,
      },
      {
        metric: 'skylibrary first legendary',
        band: '2-6',
        median: leg5,
        unit: 'h',
        ok: leg5 >= 2 && leg5 <= 6,
      },
      {
        metric: 'skylibrary first soul card',
        band: '1-4',
        median: card5,
        unit: 'h',
        ok: card5 >= 1 && card5 <= 4,
      },
    );
  }
  if (input.codex !== undefined && input.codex.length > 0) {
    const s = killSeconds(input.codex);
    rows.push({
      metric: 'nameless_codex Lv75 drops',
      band: '60-120',
      median: s,
      unit: 's',
      ok: s >= 60 && s <= 120,
    });
  }
  if (p.length > 0 && p.every((r) => r.hours >= REGION6_MIN_HOURS)) {
    // M25 target (DECISIONS): the level curve puts Lv 75 -> 90 at about 1.41x the kills of
    // Lv 60 -> 75 (about 19 h measured in M22 / M23), about 27 h
    const lv75to90 = median(p.map((r) => hoursOr(r.levelAtSec[90]) - hoursOr(r.levelAtSec[75])));
    const leg6 = afterEntry(p, 'frostfang', 'firstLegendarySec');
    const card6 = afterEntry(p, 'frostfang', 'firstCardSec');
    rows.push(
      {
        metric: 'Lv 75 -> 90',
        band: '22-32',
        median: lv75to90,
        unit: 'h',
        ok: lv75to90 >= 22 && lv75to90 <= 32,
      },
      {
        metric: 'frostfang first legendary',
        band: '2-6',
        median: leg6,
        unit: 'h',
        ok: leg6 >= 2 && leg6 <= 6,
      },
      {
        metric: 'frostfang first soul card',
        band: '1-4',
        median: card6,
        unit: 'h',
        ok: card6 >= 1 && card6 <= 4,
      },
    );
  }
  if (input.king !== undefined && input.king.length > 0) {
    const s = killSeconds(input.king);
    rows.push({
      metric: 'hrimthurs_king Lv90 drops',
      band: '60-120',
      median: s,
      unit: 's',
      ok: s >= 60 && s <= 120,
    });
  }
  for (const [gear, trials] of Object.entries(input.mochi)) {
    // A failed attempt counts as the full challenge time (it did not kill in time).
    const s = median(trials.map((t) => (t.killed ? t.seconds : Number.POSITIVE_INFINITY)));
    rows.push({
      metric: `great_mochi kill Lv15 ${gear}`,
      band: '60-120',
      median: s,
      unit: 's',
      ok: s >= 60 && s <= 120,
    });
  }
  // Same-level deaths, per map (GDD 14): in the progress run while in the map's levelRange
  // (runs with at least IN_RANGE_MIN_MINUTES there), and in the entry-level fixed run.
  const mapIds = new Set([
    ...p.flatMap((r) => Object.keys(r.inRange)),
    ...Object.keys(input.entryDeaths),
  ]);
  for (const id of mapIds) {
    const rates = p
      .map((r) => r.inRange[id])
      .filter((x): x is NonNullable<typeof x> => x !== undefined)
      .filter((x) => x.minutes >= IN_RANGE_MIN_MINUTES)
      .map((x) => (x.deaths * 60) / x.minutes);
    if (rates.length > 0) {
      const d = median(rates);
      rows.push({
        metric: `deaths/h in-range ${id} (n=${rates.length})`,
        band: '< 3',
        median: d,
        unit: '/h',
        ok: d < 3,
      });
    }
    const entry = input.entryDeaths[id];
    if (entry !== undefined && entry.length > 0) {
      const d = median(entry);
      rows.push({ metric: `deaths/h entry ${id}`, band: '< 3', median: d, unit: '/h', ok: d < 3 });
    }
  }
  return rows;
}
