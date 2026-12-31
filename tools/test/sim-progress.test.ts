import { describe, expect, it } from 'vitest';
import {
  buildMember,
  createItem,
  GearPresets,
  Rng,
  runSim,
} from '../../packages/core/src/index.js';
import { readFileSync } from 'node:fs';
import { loadGameData } from '../../packages/core/test/gameData.js';
import {
  autoEquip,
  gdd14Rows,
  hoursOr,
  median,
  REGION4_MIN_HOURS,
  REGION5_MIN_HOURS,
  REGION6_MIN_HOURS,
  runProgress,
  unlockedMaps,
  type ProgressResult,
} from '../simProgress.js';

const data = loadGameData();

describe('sim progression mode', () => {
  it('unlocks maps along unlockAfter by level like the server', () => {
    expect(unlockedMaps(data, 1)).toEqual(['wheatfield_1']);
    expect(unlockedMaps(data, 15)).toContain('mossgrove_1');
    expect(unlockedMaps(data, 15)).not.toContain('mossgrove_2');
  });

  it('auto-equips the best usable item and leaves unusable ones', () => {
    const party = ['blade_guard', 'arcanist'].map((id) => buildMember(data, id, 12));
    const rng = new Rng(1);
    const sword = createItem(data, rng, 'sword_10', 'common', 10);
    const better = createItem(data, rng, 'sword_10', 'rare', 10);
    const staff = createItem(data, rng, 'staff_10', 'common', 10);
    const changed = autoEquip(data, party, [sword, better, staff]);
    expect([...changed].sort()).toEqual([0, 1]);
    expect(party[0]?.equipment.weapon).toBe(better);
    expect(party[1]?.equipment.weapon).toBe(staff);
    expect(autoEquip(data, party, [sword, better, staff]).size).toBe(0);
  });

  it('is deterministic per seed and levels the party up from Lv 1', () => {
    const opts = { party: ['blade_guard', 'arcanist', 'ranger'], hours: 0.25, seed: 7 };
    const a = runProgress(data, opts);
    const b = runProgress(data, opts);
    expect(a).toEqual(b);
    expect(a.maps[0]).toEqual({ map: 'wheatfield_1', atSec: 0, level: 1 });
    expect(Math.min(...a.endLevels)).toBeGreaterThan(1);
    expect(a.kills).toBeGreaterThan(0);
    const reached = Object.keys(a.levelAtSec).map(Number);
    for (const lv of reached) expect(a.levelAtSec[lv]).toBeLessThanOrEqual(opts.hours * 3600);
    // every member holds a weapon from the starter items or drops
    expect(a.endGear.every((g) => g['weapon'] !== undefined)).toBe(true);
    // entry snapshot of the first map is the Lv 1 party
    expect(a.entryParty['wheatfield_1']?.map((c) => c.level)).toEqual([1, 1, 1]);
  });

  it('freezeLevel holds the tick run at its level and still counts XP', () => {
    const presets = GearPresets.parse(
      JSON.parse(readFileSync(new URL('../sim_gear.json', import.meta.url), 'utf8')),
    );
    const opts = {
      party: ['blade_guard', 'arcanist', 'ranger'],
      map: 'wheatfield_1',
      hours: 0.25,
      seed: 3,
      level: 1,
      gear: 'white',
    };
    expect(Math.min(...runSim(data, opts, presets).endLevels)).toBeGreaterThan(1);
    const frozen = runSim(data, { ...opts, freezeLevel: true }, presets);
    expect(frozen.endLevels).toEqual([1, 1, 1]);
    expect(frozen.totals.xp).toBeGreaterThan(0);
  });

  it('reports GDD 14 medians, counting a missing event as not reached', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(hoursOr(-1)).toBe(Number.POSITIVE_INFINITY);
    const run = (lv15: number, lv30: number, card: number): ProgressResult => ({
      seed: 0,
      hours: 8,
      levelAtSec: { 1: 0, 15: lv15, 30: lv30 },
      endLevels: [30, 30, 30],
      endClasses: [],
      endGear: [],
      promotedAtSec: [],
      maps: [],
      kills: 0,
      deaths: 0,
      wipes: 0,
      deathsByMember: [],
      dives: 0,
      intercepts: 0,
      peels: 0,
      inRange: { mossgrove_1: { minutes: 60, deaths: 1 }, wheatfield_2: { minutes: 5, deaths: 9 } },
      entryParty: {},
      byMap: {},
      regions: {},
      levelParty: {},
      loot: {
        byRarity: {},
        items: 0,
        cards: 0,
        runes: 0,
        materials: 0,
        legendaries: [],
        cardIds: {},
        firstLegendarySec: 3 * 3600,
        firstCardSec: card,
      },
      endPity: 0,
    });
    const rows = gdd14Rows({
      progress: [run(3600, 3600 * 5, 7200), run(3600, 3600 * 5, -1), run(3600, 3600 * 5, 7200)],
      wheatKillsPerHour: [700, 800, 900],
      mochi: { blue: [{ seed: 0, killed: false, seconds: 50, deaths: 3, wiped: true }] },
      entryDeaths: { mossgrove_1: [2, 4, 5] },
    });
    const by = Object.fromEntries(rows.map((r) => [r.metric, r]));
    expect(by['Lv 1 -> 15']).toMatchObject({ median: 60, ok: true });
    expect(by['Lv 15 -> 30']).toMatchObject({ median: 4, ok: true });
    expect(by['first soul card']).toMatchObject({ median: 2, ok: true });
    expect(by['great_mochi kill Lv15 blue']?.ok).toBe(false);
    expect(by['deaths/h in-range mossgrove_1 (n=3)']).toMatchObject({ median: 1, ok: true });
    // under IN_RANGE_MIN_MINUTES in-range minutes: no in-range row for wheatfield_2
    expect(rows.some((r) => r.metric.includes('in-range wheatfield_2'))).toBe(false);
    expect(by['deaths/h entry mossgrove_1']).toMatchObject({ median: 4, ok: false });
  });

  it('adds the region 3 rows (M19) for long runs and the whale row when given', () => {
    const run = (lv30: number, lv45: number, entry: number, leg: number): ProgressResult => ({
      seed: 0,
      hours: 18,
      levelAtSec: { 1: 0, 15: 3600, 30: lv30, 45: lv45 },
      endLevels: [45, 45, 45],
      endClasses: [],
      endGear: [],
      promotedAtSec: [],
      maps: [],
      kills: 0,
      deaths: 0,
      wipes: 0,
      deathsByMember: [],
      dives: 0,
      intercepts: 0,
      peels: 0,
      inRange: {},
      entryParty: {},
      byMap: {},
      regions: { redsand: { entrySec: entry, firstLegendarySec: leg, firstCardSec: entry + 7200 } },
      levelParty: {},
      loot: {
        byRarity: {},
        items: 0,
        cards: 0,
        runes: 0,
        materials: 0,
        legendaries: [],
        cardIds: {},
        firstLegendarySec: 3600,
        firstCardSec: 3600,
      },
      endPity: 0,
    });
    const h = 3600;
    const rows = gdd14Rows({
      progress: [run(5 * h, 14 * h, 5 * h, 8 * h), run(5 * h, 13 * h, 5 * h, -1)],
      wheatKillsPerHour: [800],
      mochi: {},
      entryDeaths: {},
      whale: [
        { seed: 0, killed: true, seconds: 90, deaths: 0, wiped: false },
        { seed: 1, killed: true, seconds: 100, deaths: 0, wiped: false },
        { seed: 2, killed: false, seconds: 180, deaths: 3, wiped: true },
      ],
    });
    const by = Object.fromEntries(rows.map((r) => [r.metric, r]));
    expect(by['Lv 30 -> 45']).toMatchObject({ median: 8.5, ok: true });
    // one run never found a legendary there: median of 3 h and +Infinity
    expect(by['redsand first legendary']?.median).toBe(Number.POSITIVE_INFINITY);
    expect(by['redsand first soul card']).toMatchObject({ median: 2, ok: true });
    expect(by['sand_whale_saha Lv45 drops']).toMatchObject({ median: 100, ok: true });
    // short runs leave the region 3 rows out
    const short = gdd14Rows({
      progress: [{ ...run(5 * h, 14 * h, 5 * h, 8 * h), hours: 8 }],
      wheatKillsPerHour: [800],
      mochi: {},
      entryDeaths: {},
    });
    expect(short.some((r) => r.metric === 'Lv 30 -> 45')).toBe(false);
  });
  it('adds the region 4 rows (M21) for runs of REGION4_MIN_HOURS and the angler row', () => {
    const h = 3600;
    const run = (lv45: number, lv60: number, entry: number, leg: number): ProgressResult => ({
      seed: 0,
      hours: REGION4_MIN_HOURS,
      levelAtSec: { 1: 0, 15: h, 30: 5 * h, 45: lv45, 60: lv60 },
      endLevels: [60, 60, 60],
      endClasses: [],
      endGear: [],
      promotedAtSec: [],
      maps: [],
      kills: 0,
      deaths: 0,
      wipes: 0,
      deathsByMember: [],
      dives: 0,
      intercepts: 0,
      peels: 0,
      inRange: {},
      entryParty: {},
      byMap: {},
      regions: {
        redsand: { entrySec: 5 * h, firstLegendarySec: 8 * h, firstCardSec: 7 * h },
        fogharbor: { entrySec: entry, firstLegendarySec: leg, firstCardSec: entry + 3 * h },
      },
      levelParty: {},
      loot: {
        byRarity: {},
        items: 0,
        cards: 0,
        runes: 0,
        materials: 0,
        legendaries: [],
        cardIds: {},
        firstLegendarySec: h,
        firstCardSec: h,
      },
      endPity: 0,
    });
    const rows = gdd14Rows({
      progress: [run(14 * h, 28 * h, 14 * h, 18 * h), run(13 * h, 29 * h, 13 * h, 16 * h)],
      wheatKillsPerHour: [800],
      mochi: {},
      entryDeaths: {},
      angler: [
        { seed: 0, killed: true, seconds: 80, deaths: 0, wiped: false },
        { seed: 1, killed: false, seconds: 180, deaths: 3, wiped: true },
        { seed: 2, killed: true, seconds: 90, deaths: 0, wiped: false },
      ],
    });
    const by = Object.fromEntries(rows.map((r) => [r.metric, r]));
    expect(by['Lv 45 -> 60']).toMatchObject({ median: 15, ok: true });
    expect(by['fogharbor first legendary']).toMatchObject({ median: 3.5, ok: true });
    expect(by['fogharbor first soul card']).toMatchObject({ median: 3, ok: true });
    expect(by['abyssal_angler Lv60 drops']).toMatchObject({ median: 90, ok: true });
    // the region 3 rows are still there
    expect(by['Lv 30 -> 45']).toBeDefined();
    // shorter runs (region 3 length) leave the region 4 rows out
    const mid = gdd14Rows({
      progress: [{ ...run(14 * h, 28 * h, 14 * h, 18 * h), hours: 18 }],
      wheatKillsPerHour: [800],
      mochi: {},
      entryDeaths: {},
    });
    expect(mid.some((r) => r.metric === 'Lv 30 -> 45')).toBe(true);
    expect(mid.some((r) => r.metric === 'Lv 45 -> 60')).toBe(false);
  });
  it('adds the region 5 rows (M22) for runs of REGION5_MIN_HOURS and the codex row', () => {
    const h = 3600;
    const run = (lv60: number, lv75: number, entry: number, leg: number): ProgressResult => ({
      seed: 0,
      hours: REGION5_MIN_HOURS,
      levelAtSec: { 1: 0, 15: h, 30: 5 * h, 45: 13 * h, 60: lv60, 75: lv75 },
      endLevels: [75, 75, 75],
      endClasses: [],
      endGear: [],
      promotedAtSec: [],
      maps: [],
      kills: 0,
      deaths: 0,
      wipes: 0,
      deathsByMember: [],
      dives: 0,
      intercepts: 0,
      peels: 0,
      inRange: {},
      entryParty: {},
      byMap: {},
      regions: {
        redsand: { entrySec: 5 * h, firstLegendarySec: 8 * h, firstCardSec: 7 * h },
        fogharbor: { entrySec: 13 * h, firstLegendarySec: 16 * h, firstCardSec: 15 * h },
        skylibrary: { entrySec: entry, firstLegendarySec: leg, firstCardSec: entry + 2 * h },
      },
      levelParty: {},
      loot: {
        byRarity: {},
        items: 0,
        cards: 0,
        runes: 0,
        materials: 0,
        legendaries: [],
        cardIds: {},
        firstLegendarySec: h,
        firstCardSec: h,
      },
      endPity: 0,
    });
    const rows = gdd14Rows({
      progress: [run(27 * h, 47 * h, 27 * h, 30 * h), run(26 * h, 48 * h, 26 * h, 30 * h)],
      wheatKillsPerHour: [800],
      mochi: {},
      entryDeaths: {},
      codex: [
        { seed: 0, killed: true, seconds: 70, deaths: 0, wiped: false },
        { seed: 1, killed: true, seconds: 100, deaths: 1, wiped: false },
        { seed: 2, killed: false, seconds: 180, deaths: 3, wiped: true },
      ],
    });
    const by = Object.fromEntries(rows.map((r) => [r.metric, r]));
    expect(by['Lv 60 -> 75']).toMatchObject({ median: 21, ok: true });
    expect(by['skylibrary first legendary']).toMatchObject({ median: 3.5, ok: true });
    expect(by['skylibrary first soul card']).toMatchObject({ median: 2, ok: true });
    expect(by['nameless_codex Lv75 drops']).toMatchObject({ median: 100, ok: true });
    // the region 4 rows are still there
    expect(by['Lv 45 -> 60']).toBeDefined();
    // region 4 length runs leave the region 5 rows out
    const mid = gdd14Rows({
      progress: [{ ...run(27 * h, 47 * h, 27 * h, 30 * h), hours: REGION4_MIN_HOURS }],
      wheatKillsPerHour: [800],
      mochi: {},
      entryDeaths: {},
    });
    expect(mid.some((r) => r.metric === 'Lv 45 -> 60')).toBe(true);
    expect(mid.some((r) => r.metric === 'Lv 60 -> 75')).toBe(false);
  });
  it('adds the region 6 rows (M25) for runs of REGION6_MIN_HOURS and the king row', () => {
    const h = 3600;
    const run = (lv75: number, lv90: number, entry: number, leg: number): ProgressResult => ({
      seed: 0,
      hours: REGION6_MIN_HOURS,
      levelAtSec: { 1: 0, 15: h, 30: 5 * h, 45: 13 * h, 60: 27 * h, 75: lv75, 90: lv90 },
      endLevels: [90, 90, 90],
      endClasses: [],
      endGear: [],
      promotedAtSec: [],
      maps: [],
      kills: 0,
      deaths: 0,
      wipes: 0,
      deathsByMember: [],
      dives: 0,
      intercepts: 0,
      peels: 0,
      inRange: {},
      entryParty: {},
      byMap: {},
      regions: {
        redsand: { entrySec: 5 * h, firstLegendarySec: 8 * h, firstCardSec: 7 * h },
        fogharbor: { entrySec: 13 * h, firstLegendarySec: 16 * h, firstCardSec: 15 * h },
        skylibrary: { entrySec: 27 * h, firstLegendarySec: 30 * h, firstCardSec: 29 * h },
        frostfang: { entrySec: entry, firstLegendarySec: leg, firstCardSec: entry + 2 * h },
      },
      levelParty: {},
      loot: {
        byRarity: {},
        items: 0,
        cards: 0,
        runes: 0,
        materials: 0,
        legendaries: [],
        cardIds: {},
        firstLegendarySec: h,
        firstCardSec: h,
      },
      endPity: 0,
    });
    const rows = gdd14Rows({
      progress: [run(47 * h, 74 * h, 47 * h, 50 * h), run(46 * h, 73 * h, 46 * h, 50 * h)],
      wheatKillsPerHour: [800],
      mochi: {},
      entryDeaths: {},
      king: [
        { seed: 0, killed: true, seconds: 80, deaths: 0, wiped: false },
        { seed: 1, killed: true, seconds: 110, deaths: 1, wiped: false },
        { seed: 2, killed: false, seconds: 180, deaths: 3, wiped: true },
      ],
    });
    const by = Object.fromEntries(rows.map((r) => [r.metric, r]));
    expect(by['Lv 75 -> 90']).toMatchObject({ median: 27, ok: true });
    expect(by['frostfang first legendary']).toMatchObject({ median: 3.5, ok: true });
    expect(by['frostfang first soul card']).toMatchObject({ median: 2, ok: true });
    expect(by['hrimthurs_king Lv90 drops']).toMatchObject({ median: 110, ok: true });
    expect(by['Lv 60 -> 75']).toBeDefined();
    // region 5 length runs leave the region 6 rows out
    const mid = gdd14Rows({
      progress: [{ ...run(47 * h, 74 * h, 47 * h, 50 * h), hours: REGION5_MIN_HOURS }],
      wheatKillsPerHour: [800],
      mochi: {},
      entryDeaths: {},
    });
    expect(mid.some((r) => r.metric === 'Lv 60 -> 75')).toBe(true);
    expect(mid.some((r) => r.metric === 'Lv 75 -> 90')).toBe(false);
  });
});
