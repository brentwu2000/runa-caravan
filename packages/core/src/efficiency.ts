// Efficiency cache entry (GDD 11.1): a fixed 6000-tick (10 game minutes) battle on one map,
// seeded by hash(loadoutHash + mapId), so the same loadout on the same map always gives the
// same numbers. The loadout is frozen during the run: characters are cloned, no XP, no
// level-ups, no auto build. computedAt comes from the caller (core cannot read the clock).
import type { Character } from './character.js';
import { Combat, type StuckReason } from './combat.js';
import type { GameData } from './data.js';
import { canonicalJson, fnv1a32, fnv1a64Hex } from './hash.js';
import type { ItemInstance, SlotId } from './item.js';
import { ATTRIBUTES } from './schemas.js';
import { computeStats } from './stats.js';

export const EFFICIENCY_TICKS = 6000;

export interface Efficiency {
  loadoutHash: string;
  mapId: string;
  /** Caller-supplied timestamp (ms); core never reads the clock. */
  computedAt: number;
  /** monster id -> rewarded kills per minute (summons excluded). */
  killsPerMin: Record<string, number>;
  /**
   * monster id -> effective tier -> kills per minute (sums to killsPerMin[id]); tells
   * settle which kills were elite stand-ins (their drop table differs). Optional so an
   * older cache entry still settles (all kills then use the record's tier).
   */
  killsPerMinByTier?: Record<string, Record<string, number>>;
  /** luk-passive extra loot rolls per minute (settle rolls them like the combat does). */
  extraLootRollsPerMin?: number;
  /** XP per minute per party member (each member gets every kill's XP × own xpGain). */
  xpPerMin: number;
  /** Party gold per minute. */
  goldPerMin: number;
  /** Member deaths per hour (all members together). */
  deathsPerHour: number;
  /** False when the run had a wipe, a boss timeout or no kills at all. */
  canClear: boolean;
  /** Mean boss kill time when the map's boss was reached and killed. */
  bossKillSec?: number;
  /** The last stuck reason seen in the run, if any. */
  stuckReason?: StuckReason;
  /**
   * M23 display only (settle `charge` cues): monster id -> dives started per kill of it in
   * the run, and the share of dives a front-row member stopped. Absent without dives.
   */
  divesPerKill?: Record<string, number>;
  interceptRate?: number;
}

export interface EfficiencyOptions {
  /** Stored as Efficiency.computedAt (default 0). */
  computedAt?: number;
  /** Precomputed loadoutHash(party); computed when omitted. */
  loadoutHash?: string;
  /** Override of the run length (tests); default EFFICIENCY_TICKS. */
  ticks?: number;
  /** Keep the sampled per-monster kill mix instead of the expected spawn composition. */
  sampledComposition?: boolean;
}

function sortedByJson<T>(list: readonly T[] | undefined): T[] {
  return [...(list ?? [])]
    .map((x) => [canonicalJson(x), x] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([, x]) => x);
}

function canonicalItem(item: ItemInstance): ItemInstance {
  const out: ItemInstance = { slot: item.slot };
  if (item.baseId !== undefined) out.baseId = item.baseId;
  if (item.atk !== undefined) out.atk = item.atk;
  if (item.matk !== undefined) out.matk = item.matk;
  if (item.def !== undefined) out.def = item.def;
  if (item.mdef !== undefined) out.mdef = item.mdef;
  if ((item.refine ?? 0) !== 0) out.refine = item.refine ?? 0;
  if ((item.effects ?? []).length > 0) out.effects = sortedByJson(item.effects);
  if ((item.cards ?? []).length > 0) {
    out.cards = sortedByJson(item.cards).map((c) =>
      c.gold === true ? { id: c.id, gold: true } : { id: c.id },
    );
  }
  return JSON.parse(JSON.stringify(out)) as ItemInstance;
}

/**
 * The combat-relevant part of a character as a fresh deep copy: class, level, attribute
 * points, learned skills (level > 0), rune slots (order kept: element conversion is
 * last-wins), equipment combat fields (baseId, atk/matk/def/mdef, refine, effects, cards),
 * buffs, account bonus effects and the auto-cast order. Dropped: xp, item uid / sockets and anything else.
 * Unordered lists (item effects, cards, buffs, bonus effects) are sorted, so equivalent
 * loadouts hash and simulate identically.
 */
export function canonicalCharacter(ch: Character): Character {
  const allocated = { str: 0, agi: 0, vit: 0, int: 0, dex: 0, luk: 0 };
  for (const a of ATTRIBUTES) allocated[a] = ch.allocated[a] ?? 0;
  const skills: Record<string, number> = {};
  for (const [id, lv] of Object.entries(ch.skills)) if (lv > 0) skills[id] = lv;
  const skillRunes: Record<string, string[]> = {};
  for (const [id, runes] of Object.entries(ch.skillRunes)) {
    if (runes.length > 0) skillRunes[id] = [...runes];
  }
  const equipment: Partial<Record<SlotId, ItemInstance>> = {};
  for (const [slot, item] of Object.entries(ch.equipment) as [SlotId, ItemInstance][]) {
    equipment[slot] = canonicalItem(item);
  }
  const out: Character = {
    level: ch.level,
    xp: 0,
    classId: ch.classId,
    allocated,
    skills,
    skillRunes,
    equipment,
    // Character buffs are not read by Combat (it starts every fight with none) and their
    // remainingSec counts down, so they must not change the hash.
    buffs: [],
    bonusEffects: sortedByJson(ch.bonusEffects),
  };
  // the player's auto-cast order changes the fight; left out when unset (default bar) so
  // the hash of a loadout without one stays the same
  if (ch.autoCast !== undefined && ch.autoCast.length > 0) out.autoCast = [...ch.autoCast];
  return JSON.parse(JSON.stringify(out)) as Character;
}

/**
 * Stable 16-hex-digit hash of the party's combat loadout. Object key order never matters;
 * member order does (it decides positions in each row, threat order and action order).
 */
export function loadoutHash(party: readonly Character[]): string {
  return fnv1a64Hex(canonicalJson(party.map(canonicalCharacter)));
}

/** Rng seed of an efficiency run: FNV-1a 32 of loadoutHash + mapId. */
export function efficiencySeed(hash: string, mapId: string): number {
  return fnv1a32(hash + mapId);
}

/**
 * The window ended before the boss appeared (e.g. progressToBoss 150 at ~14 kills/min):
 * fight the boss alone, then fold "progressToBoss normal kills + one boss kill" into the
 * per-minute rates as a repeating cycle. A boss the party cannot kill makes canClear false.
 */
function addBossCycle(
  data: GameData,
  party: readonly Character[],
  bossId: string,
  progressToBoss: number,
  hash: string,
  mapId: string,
  out: Efficiency,
  normalKillsPerMin: number,
): void {
  const boss = new Combat(
    data,
    efficiencySeed(hash, `${mapId}#boss`),
    mapId,
    party.map(canonicalCharacter),
    { recordEvents: false, retreatOnWipe: false, grantXp: false, autoBuild: false, waves: false },
  );
  boss.spawnBoss(bossId);
  const limit = Math.ceil((data.combat.death.bossTimeoutSec + 5) * data.combat.tickRate);
  for (let i = 0; i < limit && boss.totals.bossKillSeconds.length === 0; i++) {
    boss.step();
    if (boss.totals.wipes > 0 || boss.lastStuckReason !== '') break;
  }
  const bt = boss.totals;
  const sec = bt.bossKillSeconds[0];
  if (sec === undefined || normalKillsPerMin <= 0) {
    out.canClear = false;
    out.stuckReason = boss.lastStuckReason !== '' ? boss.lastStuckReason : 'low_damage';
    return;
  }
  const normalMin = progressToBoss / normalKillsPerMin;
  const cycleMin = normalMin + sec / 60;
  const share = normalMin / cycleMin;
  const bossPerMin = 1 / cycleMin;
  for (const id of Object.keys(out.killsPerMin)) {
    out.killsPerMin[id] = (out.killsPerMin[id] ?? 0) * share;
  }
  out.killsPerMin[bossId] = bossPerMin;
  const byTier = out.killsPerMinByTier ?? {};
  for (const tiers of Object.values(byTier)) {
    for (const tier of Object.keys(tiers)) tiers[tier] = (tiers[tier] ?? 0) * share;
  }
  byTier[bossId] = { [data.monsters.get(bossId)?.tier ?? 'boss']: bossPerMin };
  out.killsPerMinByTier = sortedRecord(byTier);
  out.extraLootRollsPerMin =
    (out.extraLootRollsPerMin ?? 0) * share + bt.extraLootRolls * bossPerMin;
  const members = Math.max(1, party.length);
  out.xpPerMin = out.xpPerMin * share + (bt.xp / members) * bossPerMin;
  out.goldPerMin = out.goldPerMin * share + bt.gold * bossPerMin;
  out.deathsPerHour = out.deathsPerHour * share + bt.deaths * bossPerMin * 60;
  out.bossKillSec = Math.round(sec * 10) / 10;
  out.killsPerMin = sortedRecord(out.killsPerMin);
}

function sortedRecord<T>(rec: Record<string, T>): Record<string, T> {
  const out: Record<string, T> = {};
  for (const id of Object.keys(rec).sort()) {
    const v = rec[id];
    if (v !== undefined) out[id] = v;
  }
  return out;
}

/**
 * Expected share of regular (non-boss) kills per monster id and effective tier, computed
 * from the map data exactly as Combat spawns waves: wave size, one elite slot with
 * probability eliteRate (an elite spawn, or a normal monster as elite stand-in), the other
 * slots by normal weights with variant substitution. Every spawned monster is eventually
 * killed, so kill composition = spawn composition; using it removes the sampling noise of
 * rare spawns (e.g. a 0.5% gold variant) from a 10-minute window.
 */
export function spawnComposition(
  data: GameData,
  mapId: string,
  variantFind = 0,
): Record<string, Record<string, number>> {
  const map = data.maps.get(mapId);
  const out: Record<string, Record<string, number>> = {};
  if (map === undefined) return out;
  const add = (id: string, tier: string, n: number): void => {
    if (n <= 0) return;
    const tiers = out[id] ?? (out[id] = {});
    tiers[tier] = (tiers[tier] ?? 0) + n;
  };
  const wc = data.combat.wave;
  const jitter = Math.round(wc.sizeJitter);
  let size = 0;
  for (let j = -jitter; j <= jitter; j++) {
    const s = Math.min(
      Math.round(wc.maxSize),
      Math.max(Math.round(wc.minSize), Math.round(map.density) + j),
    );
    size += s / (2 * jitter + 1);
  }
  const normals = map.spawns.filter(
    (s) => data.monsters.get(s.monsterId)?.tier !== 'elite' && s.weight > 0,
  );
  const elites = map.spawns.filter(
    (s) => data.monsters.get(s.monsterId)?.tier === 'elite' && s.weight > 0,
  );
  const nW = normals.reduce((a, s) => a + s.weight, 0);
  const eW = elites.reduce((a, s) => a + s.weight, 0);
  const variants = new Map<string, string[]>();
  for (const [vid, mo] of data.monsters) {
    for (const base of mo.variantOf?.monsterIds ?? []) {
      variants.set(base, [...(variants.get(base) ?? []), vid]);
    }
  }
  const elite = map.eliteRate;
  if (eW > 0) for (const s of elites) add(s.monsterId, 'elite', (elite * s.weight) / eW);
  else if (nW > 0) for (const s of normals) add(s.monsterId, 'elite', (elite * s.weight) / nW);
  const normalSlots = Math.max(0, size - elite);
  if (nW > 0) {
    for (const s of normals) {
      let remaining = (normalSlots * s.weight) / nW;
      for (const vid of variants.get(s.monsterId) ?? []) {
        const c = Math.min(1, (data.monsters.get(vid)?.variantOf?.chance ?? 0) * (1 + variantFind));
        const vTier = data.monsters.get(vid)?.tier ?? 'normal';
        add(vid, vTier, remaining * c);
        remaining *= 1 - c;
      }
      add(s.monsterId, data.monsters.get(s.monsterId)?.tier ?? 'normal', remaining);
    }
  }
  const total = Object.values(out).reduce(
    (a, tiers) => a + Object.values(tiers).reduce((b, x) => b + x, 0),
    0,
  );
  if (total > 0) {
    for (const tiers of Object.values(out)) {
      for (const k of Object.keys(tiers)) tiers[k] = (tiers[k] ?? 0) / total;
    }
  }
  return out;
}

/** Replaces sampled regular-monster kill rates by total rate × expected composition. */
function applyComposition(
  data: GameData,
  party: readonly Character[],
  mapId: string,
  killsPerMin: Record<string, number>,
  killsPerMinByTier: Record<string, Record<string, number>>,
): void {
  const bossId = data.maps.get(mapId)?.bossId;
  const variantFind = party.reduce(
    (a, ch) => a + (computeStats(ch, data).economy['variantFind'] ?? 0),
    0,
  );
  const comp = spawnComposition(data, mapId, variantFind);
  let regular = 0;
  for (const id of Object.keys(comp)) {
    if (id === bossId) continue;
    regular += killsPerMin[id] ?? 0;
    killsPerMin[id] = 0;
    killsPerMinByTier[id] = {};
  }
  if (regular <= 0) return; // zeroed entries are dropped when the result is built
  for (const [id, tiers] of Object.entries(comp)) {
    if (id === bossId) continue;
    const byTier: Record<string, number> = {};
    let sum = 0;
    for (const [tier, share] of Object.entries(tiers)) {
      byTier[tier] = regular * share;
      sum += regular * share;
    }
    killsPerMin[id] = sum;
    killsPerMinByTier[id] = byTier;
  }
}

export function computeEfficiency(
  data: GameData,
  party: readonly Character[],
  mapId: string,
  opts: EfficiencyOptions = {},
): Efficiency {
  const hash = opts.loadoutHash ?? loadoutHash(party);
  const ticks = opts.ticks ?? EFFICIENCY_TICKS;
  const combat = new Combat(
    data,
    efficiencySeed(hash, mapId),
    mapId,
    party.map(canonicalCharacter),
    { recordEvents: false, retreatOnWipe: false, grantXp: false, autoBuild: false },
  );
  for (let i = 0; i < ticks; i++) combat.step();
  const t = combat.totals;
  const minutes = ticks / data.combat.tickRate / 60;
  const perMin = (n: number): number => (minutes > 0 ? n / minutes : 0);
  const killsPerMin: Record<string, number> = {};
  for (const id of Object.keys(t.killsByMonster).sort()) {
    killsPerMin[id] = perMin(t.killsByMonster[id] ?? 0);
  }
  const killsPerMinByTier: Record<string, Record<string, number>> = {};
  for (const id of Object.keys(t.killsByMonsterTier).sort()) {
    const tiers: Record<string, number> = {};
    for (const [tier, n] of Object.entries(t.killsByMonsterTier[id] ?? {}).sort()) {
      tiers[tier] = perMin(n);
    }
    killsPerMinByTier[id] = tiers;
  }
  if (opts.sampledComposition !== true) {
    applyComposition(data, party, mapId, killsPerMin, killsPerMinByTier);
  }
  const sortedKills = sortedRecord(
    Object.fromEntries(Object.entries(killsPerMin).filter(([, v]) => v > 0)),
  );
  const sortedByTier = sortedRecord(
    Object.fromEntries(
      Object.entries(killsPerMinByTier).filter(([, t]) => Object.keys(t).length > 0),
    ),
  );
  const out: Efficiency = {
    loadoutHash: hash,
    mapId,
    computedAt: opts.computedAt ?? 0,
    killsPerMin: sortedKills,
    killsPerMinByTier: sortedByTier,
    extraLootRollsPerMin: perMin(t.extraLootRolls),
    xpPerMin: perMin(t.xp / Math.max(1, party.length)),
    goldPerMin: perMin(t.gold),
    deathsPerHour: perMin(t.deaths) * 60,
    canClear: t.wipes === 0 && (t.stuck['low_damage'] ?? 0) === 0 && t.kills > 0,
  };
  if (t.bossKillSeconds.length > 0) {
    const mean = t.bossKillSeconds.reduce((s, x) => s + x, 0) / t.bossKillSeconds.length;
    out.bossKillSec = Math.round(mean * 10) / 10;
  }
  if (combat.lastStuckReason !== '') out.stuckReason = combat.lastStuckReason;
  if (t.dives > 0) {
    const perKill: Record<string, number> = {};
    for (const id of Object.keys(t.divesByMonster).sort()) {
      const kills = t.killsByMonster[id] ?? 0;
      if (kills > 0) perKill[id] = Math.min(1, (t.divesByMonster[id] ?? 0) / kills);
    }
    out.divesPerKill = perKill;
    out.interceptRate = t.intercepts / t.dives;
  }
  const map = data.maps.get(mapId);
  if (map?.bossId !== undefined && t.bossKillSeconds.length === 0 && out.canClear) {
    addBossCycle(data, party, map.bossId, map.progressToBoss, hash, mapId, out, t.kills / minutes);
  }
  return out;
}
