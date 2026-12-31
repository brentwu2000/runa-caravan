// Headless balance simulator (GDD 14): runs packages/core runSim and prints a summary.
//   pnpm sim -- --party=blade_guard,arcanist,ranger --map=wheatfield_1 --hours=1 --seed=42
//               --level=1 --gear=white --seeds=1 --settle=1
// --mvp=<monster id> challenges that boss / MVP once per seed with the fixed party at --level
// in --gear (no map run) and prints kills, wipes, deaths and kill seconds.
// --seeds=N runs seeds seed .. seed+N-1 and reports medians. --gear names a preset in
// tools/sim_gear.json (white | blue | yellow). JSON output goes to tools/out/ (gitignored).
// --settle=1 (default) also settles the same hours with core settle() from the starting
// loadout's Efficiency (CLAUDE.md: the statistical settlement must agree with the tick
// run). The sim levels up and re-gears while settle keeps the starting loadout, so expect
// settle to fall behind on runs that gain many levels; --freeze=1 holds the tick run's
// loadout fixed too (XP counted, not applied) for a like-for-like check.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildMember,
  computeEfficiency,
  GearPresets,
  guildBossAttempt,
  levelCap,
  parseGameData,
  runSim,
  settle,
  type SettleSummary,
  type SimResult,
} from '../packages/core/src/index.js';
import {
  fixedDeathsPerHour,
  gdd14Rows,
  median as med,
  mvpTrials,
  mvpTrialsOf,
  runProgress,
} from './simProgress.js';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DATA = join(ROOT, 'packages/core/data');
const GEAR_FILE = join(ROOT, 'tools/sim_gear.json');
const OUT = join(ROOT, 'tools/out');

const args: Record<string, string> = {
  party: 'blade_guard,arcanist,ranger',
  map: 'wheatfield_1',
  hours: '1',
  seed: '42',
  level: '1',
  gear: 'white',
  seeds: '1',
  settle: '1',
  progress: '0',
  freeze: '0',
  mvp: '',
};

function fail(msg: string, code = 2): never {
  console.error(`sim: ${msg}`);
  process.exit(code);
}

for (const a of process.argv.slice(2)) {
  if (a === '--') continue;
  const m = /^--([^=]+)=(.*)$/.exec(a);
  if (m === null) fail(`bad argument '${a}' (use --key=value)`);
  const [, key = '', value = ''] = m;
  if (!(key in args)) fail(`unknown option --${key} (${Object.keys(args).join(', ')})`);
  args[key] = value;
}

const files: Record<string, unknown> = {};
for (const name of readdirSync(DATA).filter((n) => n.endsWith('.json'))) {
  files[name] = JSON.parse(readFileSync(join(DATA, name), 'utf8'));
}
const { data, errors } = parseGameData(files);
if (data === null) fail(`invalid data:\n  ${errors.join('\n  ')}`, 1);

const presetsParsed = GearPresets.safeParse(JSON.parse(readFileSync(GEAR_FILE, 'utf8')));
if (!presetsParsed.success) fail(`invalid ${GEAR_FILE}: ${presetsParsed.error.message}`, 1);
const presets = presetsParsed.data;

const arg = (k: string): string => args[k] ?? '';
if (!data.maps.has(arg('map'))) fail(`unknown map '${arg('map')}'`);
const party = arg('party')
  .split(',')
  .filter((s) => s !== '');
if (party.length === 0) fail('--party needs at least one class id');
for (const id of party) if (!data.classes.has(id)) fail(`unknown class '${id}'`);
if (!(arg('gear') in presets)) {
  fail(`unknown gear '${arg('gear')}' (${Object.keys(presets).join('|')})`);
}
const hours = Number(arg('hours'));
if (!Number.isFinite(hours) || hours <= 0) fail('--hours must be a number > 0');
const ints: Record<string, number> = {};
for (const k of ['seed', 'level', 'seeds']) {
  const v = arg(k);
  if (!/^-?\d+$/.test(v)) fail(`--${k} must be an integer`);
  ints[k] = Number(v);
}
const seed = ints['seed'] ?? 42;
const level = ints['level'] ?? 1;
const seeds = ints['seeds'] ?? 1;
const cap = levelCap(data);
if (level < 1 || level > cap) fail(`--level must be 1..${cap}`);
if (seeds < 1) fail('--seeds must be >= 1');

if (arg('mvp') !== '') {
  // fixed-party MVP / boss challenge (M20: sand_whale_saha with promoted parties)
  const id = arg('mvp');
  if (!data.monsters.has(id)) fail(`unknown monster '${id}'`);
  const trials = mvpTrials(data, party, id, level, arg('gear'), presets, seed, seeds);
  const kills = trials.filter((t) => t.killed);
  console.log(
    `sim mvp=${id} party=${party.join(',')} level=${level} gear=${arg('gear')} seeds=${seeds}`,
  );
  console.log(
    `killed ${kills.length}/${trials.length}, wipes ${trials.filter((t) => t.wiped).length}, deaths median ${med(trials.map((t) => t.deaths)).toFixed(1)}, kill s median ${med(kills.map((t) => t.seconds)).toFixed(1)}, all-attempt s ${trials.map((t) => (t.killed ? t.seconds.toFixed(0) : 'x')).join(' ')}`,
  );
  process.exit(0);
}

if (arg('progress') === '1') {
  const pHours = process.argv.some((a) => a.startsWith('--hours=')) ? hours : 8;
  const t0 = performance.now();
  const progress: ReturnType<typeof runProgress>[] = [];
  for (let i = 0; i < seeds; i++) {
    progress.push(runProgress(data, { party, hours: pHours, seed: seed + i }));
  }
  const wheat = [];
  for (let i = 0; i < seeds; i++) {
    wheat.push(
      runSim(
        data,
        { party, map: 'wheatfield_1', hours: 1, seed: seed + i, level: 1, gear: 'white' },
        presets,
      ),
    );
  }
  const mochi = {
    blue: mvpTrials(data, party, 'great_mochi', 15, 'blue', presets, seed, seeds),
    yellow: mvpTrials(data, party, 'great_mochi', 15, 'yellow', presets, seed, seeds),
  };
  const entryDeaths: Record<string, number[]> = {};
  for (const id of data.maps.keys()) {
    const list: number[] = [];
    progress.forEach((r, i) => {
      const party0 = r.entryParty[id];
      if (party0 !== undefined) list.push(fixedDeathsPerHour(data, party0, id, seed + i));
    });
    entryDeaths[id] = list;
  }
  // M19: sand_whale_saha with each run's Lv 45 party in the gear it found (drops only)
  const whaleParties = progress
    .map((r) => r.levelParty[45])
    .filter((x): x is NonNullable<typeof x> => x !== undefined);
  const whale =
    whaleParties.length > 0 ? mvpTrialsOf(data, whaleParties, 'sand_whale_saha', seed) : undefined;
  // M21: abyssal_angler with each run's Lv 60 party in the gear it found
  const anglerParties = progress
    .map((r) => r.levelParty[60])
    .filter((x): x is NonNullable<typeof x> => x !== undefined);
  const angler =
    anglerParties.length > 0 ? mvpTrialsOf(data, anglerParties, 'abyssal_angler', seed) : undefined;
  // M22: nameless_codex with each run's Lv 75 party in the gear it found
  const codexParties = progress
    .map((r) => r.levelParty[75])
    .filter((x): x is NonNullable<typeof x> => x !== undefined);
  const codex =
    codexParties.length > 0 ? mvpTrialsOf(data, codexParties, 'nameless_codex', seed) : undefined;
  // M25: hrimthurs_king with each run's Lv 90 party in the gear it found
  const kingParties = progress
    .map((r) => r.levelParty[90])
    .filter((x): x is NonNullable<typeof x> => x !== undefined);
  const king =
    kingParties.length > 0 ? mvpTrialsOf(data, kingParties, 'hrimthurs_king', seed) : undefined;
  const rows = gdd14Rows({
    progress,
    wheatKillsPerHour: wheat.map((r) => r.perHour.kills),
    mochi,
    entryDeaths,
    ...(whale === undefined ? {} : { whale }),
    ...(angler === undefined ? {} : { angler }),
    ...(codex === undefined ? {} : { codex }),
    ...(king === undefined ? {} : { king }),
  });
  const secs = (performance.now() - t0) / 1000;
  const h = (s: number | undefined): string =>
    s === undefined || s < 0 ? '-' : (s / 3600).toFixed(2);
  console.log(
    `sim progress party=${party.join(',')} hours=${pHours} seeds=${seeds} (${secs.toFixed(1)}s)`,
  );
  console.log(
    'seed    lv15h  lv30h  promo-h          endLv        deaths/h  legend-h  card-h  maps',
  );
  for (const r of progress) {
    const route = r.maps.map((m) => `${m.map}@${m.level}`).join(' > ');
    console.log(
      `${String(r.seed).padEnd(8)}${h(r.levelAtSec[15]).padStart(5)}  ${h(r.levelAtSec[30]).padStart(5)}  ${r.promotedAtSec.map(h).join('/').padEnd(16)} ${JSON.stringify(r.endLevels).padEnd(12)} ${(r.deaths / r.hours).toFixed(2).padStart(8)}  ${h(r.loot.firstLegendarySec).padStart(8)}  ${h(r.loot.firstCardSec).padStart(6)}  ${route}`,
    );
  }
  const mapIds = [...data.maps.keys()];
  console.log('per map (medians of runs that visited): minutes, deaths/h, kills/h, gold/h');
  for (const id of mapIds) {
    const v = progress
      .map((r) => r.byMap[id])
      .filter((x): x is NonNullable<typeof x> => x !== undefined && x.minutes > 0);
    if (v.length === 0) continue;
    console.log(
      `  ${id.padEnd(18)} runs ${String(v.length).padStart(2)}  min ${med(v.map((x) => x.minutes))
        .toFixed(0)
        .padStart(4)}  deaths/h ${med(v.map((x) => (x.deaths * 60) / x.minutes))
        .toFixed(1)
        .padStart(6)}  kills/h ${med(v.map((x) => (x.kills * 60) / x.minutes))
        .toFixed(0)
        .padStart(5)}  gold/h ${med(v.map((x) => (x.gold * 60) / x.minutes))
        .toFixed(0)
        .padStart(7)}`,
    );
  }
  for (const [gear, trials] of Object.entries(mochi)) {
    const kills = trials.filter((t) => t.killed);
    console.log(
      `great_mochi Lv15 ${gear}: killed ${kills.length}/${trials.length}, wipes ${trials.filter((t) => t.wiped).length}, kill s median ${med(kills.map((t) => t.seconds)).toFixed(1)}, all-attempt s ${trials.map((t) => (t.killed ? t.seconds.toFixed(0) : 'x')).join(' ')}`,
    );
  }
  if (whale !== undefined) {
    const kills = whale.filter((t) => t.killed);
    console.log(
      `sand_whale_saha Lv45 drop gear: killed ${kills.length}/${whale.length}, wipes ${whale.filter((t) => t.wiped).length}, deaths median ${med(whale.map((t) => t.deaths)).toFixed(1)}, kill s median ${med(kills.map((t) => t.seconds)).toFixed(1)}, all-attempt s ${whale.map((t) => (t.killed ? t.seconds.toFixed(0) : 'x')).join(' ')}`,
    );
  }
  if (angler !== undefined) {
    const kills = angler.filter((t) => t.killed);
    console.log(
      `abyssal_angler Lv60 drop gear: killed ${kills.length}/${angler.length}, wipes ${angler.filter((t) => t.wiped).length}, deaths median ${med(angler.map((t) => t.deaths)).toFixed(1)}, kill s median ${med(kills.map((t) => t.seconds)).toFixed(1)}, all-attempt s ${angler.map((t) => (t.killed ? t.seconds.toFixed(0) : 'x')).join(' ')}`,
    );
  }
  if (codex !== undefined) {
    const kills = codex.filter((t) => t.killed);
    console.log(
      `nameless_codex Lv75 drop gear: killed ${kills.length}/${codex.length}, wipes ${codex.filter((t) => t.wiped).length}, deaths median ${med(codex.map((t) => t.deaths)).toFixed(1)}, kill s median ${med(kills.map((t) => t.seconds)).toFixed(1)}, all-attempt s ${codex.map((t) => (t.killed ? t.seconds.toFixed(0) : 'x')).join(' ')}`,
    );
  }
  if (king !== undefined) {
    const kills = king.filter((t) => t.killed);
    console.log(
      `hrimthurs_king Lv90 drop gear: killed ${kills.length}/${king.length}, wipes ${king.filter((t) => t.wiped).length}, deaths median ${med(king.map((t) => t.deaths)).toFixed(1)}, kill s median ${med(kills.map((t) => t.seconds)).toFixed(1)}, all-attempt s ${king.map((t) => (t.killed ? t.seconds.toFixed(0) : 'x')).join(' ')}`,
    );
  }
  const regionLines = progress.map((r) => {
    const g = r.regions['redsand'];
    const hh = (x: number | undefined): string =>
      x === undefined || x < 0 ? '-' : (x / 3600).toFixed(2);
    return g === undefined
      ? `  ${r.seed}: not reached`
      : `  ${r.seed}: entry ${hh(g.entrySec)} h, lv30 ${h(r.levelAtSec[30])} lv35 ${h(r.levelAtSec[35])} lv40 ${h(r.levelAtSec[40])} lv45 ${h(r.levelAtSec[45])}, first legendary +${g.firstLegendarySec < 0 ? '-' : ((g.firstLegendarySec - g.entrySec) / 3600).toFixed(2)} h, first card +${g.firstCardSec < 0 ? '-' : ((g.firstCardSec - g.entrySec) / 3600).toFixed(2)} h`;
  });
  if (progress.some((r) => r.regions['redsand'] !== undefined)) {
    console.log('redsand (region 3) per seed:');
    for (const l of regionLines) console.log(l);
  }
  if (progress.some((r) => r.regions['fogharbor'] !== undefined)) {
    console.log('fogharbor (region 4) per seed:');
    for (const r of progress) {
      const g = r.regions['fogharbor'];
      const after = (x: number): string =>
        x < 0 ? '-' : ((x - (g?.entrySec ?? 0)) / 3600).toFixed(2);
      console.log(
        g === undefined
          ? `  ${r.seed}: not reached`
          : `  ${r.seed}: entry ${h(g.entrySec)} h, lv45 ${h(r.levelAtSec[45])} lv50 ${h(r.levelAtSec[50])} lv55 ${h(r.levelAtSec[55])} lv60 ${h(r.levelAtSec[60])}, first legendary +${after(g.firstLegendarySec)} h, first card +${after(g.firstCardSec)} h`,
      );
    }
  }
  if (progress.some((r) => r.regions['skylibrary'] !== undefined)) {
    console.log('skylibrary (region 5) per seed:');
    for (const r of progress) {
      const g = r.regions['skylibrary'];
      const after = (x: number): string =>
        x < 0 ? '-' : ((x - (g?.entrySec ?? 0)) / 3600).toFixed(2);
      console.log(
        g === undefined
          ? `  ${r.seed}: not reached`
          : `  ${r.seed}: entry ${h(g.entrySec)} h, lv60 ${h(r.levelAtSec[60])} lv65 ${h(r.levelAtSec[65])} lv70 ${h(r.levelAtSec[70])} lv75 ${h(r.levelAtSec[75])}, first legendary +${after(g.firstLegendarySec)} h, first card +${after(g.firstCardSec)} h`,
      );
    }
  }
  if (progress.some((r) => r.regions['frostfang'] !== undefined)) {
    console.log('frostfang (region 6) per seed:');
    for (const r of progress) {
      const g = r.regions['frostfang'];
      const after = (x: number): string =>
        x < 0 ? '-' : ((x - (g?.entrySec ?? 0)) / 3600).toFixed(2);
      console.log(
        g === undefined
          ? `  ${r.seed}: not reached`
          : `  ${r.seed}: entry ${h(g.entrySec)} h, lv75 ${h(r.levelAtSec[75])} lv80 ${h(r.levelAtSec[80])} lv85 ${h(r.levelAtSec[85])} lv90 ${h(r.levelAtSec[90])}, first legendary +${after(g.firstLegendarySec)} h, first card +${after(g.firstCardSec)} h`,
      );
    }
  }
  // guild boss (GDD 15.3): one 60 s attempt with the drop-geared party at map entry levels
  const gbMaps = ['mossgrove_2', 'mossgrove_hollow'];
  const gbLines: string[] = [];
  for (const id of gbMaps) {
    const dmg: number[] = [];
    let lv = 0;
    progress.forEach((r, i) => {
      const p0 = r.entryParty[id];
      if (p0 === undefined) return;
      lv = Math.min(...p0.map((c) => c.level));
      for (let k = 0; k < 3; k++) {
        dmg.push(
          guildBossAttempt(data, {
            party: p0,
            seed: seed + i * 7 + k,
            guildLevel: 1,
            poolMax: 1e12,
          }).damage,
        );
      }
    });
    if (dmg.length === 0) continue;
    const sorted = [...dmg].sort((a, b) => a - b);
    const q = (f: number): number => sorted[Math.floor(f * (sorted.length - 1))] ?? 0;
    gbLines.push(
      `  ${id} entry Lv${lv}: attempts ${dmg.length}, damage p25 ${q(0.25).toFixed(0)}  median ${med(dmg).toFixed(0)}  p75 ${q(0.75).toFixed(0)}`,
    );
  }
  if (gbLines.length > 0) {
    const cfg = data.online.guildBoss;
    console.log(
      `guild boss 60 s attempt (pool = ${cfg.hpPerMemberLevel} x members x guild level; ${cfg.attemptsPerDay}/day):`,
    );
    for (const l of gbLines) console.log(l);
  }
  console.log(
    `M23 deaths/h by member (median): ${party.map((id, i) => `${id} ${med(progress.map((r) => (r.deathsByMember[i] ?? 0) / r.hours)).toFixed(3)}`).join(', ')}; dives/h ${med(progress.map((r) => r.dives / r.hours)).toFixed(1)}, intercepted ${(med(progress.map((r) => (r.dives > 0 ? r.intercepts / r.dives : 0))) * 100).toFixed(0)}%, peels/h ${med(progress.map((r) => r.peels / r.hours)).toFixed(2)}, wipes ${progress.reduce((a, r) => a + r.wipes, 0)}`,
  );
  console.log('GDD 14 (medians over seeds)');
  for (const r of rows) {
    console.log(
      `  ${r.ok ? 'OK  ' : 'MISS'} ${r.metric.padEnd(28)} ${r.median.toFixed(2).padStart(9)} ${r.unit.padEnd(4)} target ${r.band}`,
    );
  }
  mkdirSync(OUT, { recursive: true });
  const pOut = join(OUT, `progress_s${seed}_n${seeds}_h${pHours}_${party.join('-')}.json`);
  writeFileSync(
    pOut,
    `${JSON.stringify({ args, progress: progress.map((r) => ({ ...r, entryParty: undefined, levelParty: undefined })), wheat: wheat.map((r) => r.perHour), mochi, mvp: { whale, angler, codex, king }, rows }, null, 2)}\n`,
    'utf8',
  );
  console.log(`json: ${pOut}`);
  process.exit(rows.every((r) => r.ok) ? 0 : 3);
}

const started = performance.now();
const runs: SimResult[] = [];
for (let i = 0; i < seeds; i++) {
  runs.push(
    runSim(
      data,
      {
        party,
        map: arg('map'),
        hours,
        seed: seed + i,
        level,
        gear: arg('gear'),
        freezeLevel: arg('freeze') === '1',
      },
      presets,
    ),
  );
}
const elapsed = (performance.now() - started) / 1000;

// Statistical settlement of the same window from the starting loadout (GDD 11.2).
const settles: SettleSummary[] = [];
if (arg('settle') !== '0') {
  const start = party.map((id) => buildMember(data, id, level, presets[arg('gear')]));
  const eff = computeEfficiency(data, start, arg('map'));
  for (let i = 0; i < seeds; i++) {
    const r = settle(data, {
      state: {
        party: start,
        mapId: arg('map'),
        gold: 0,
        bag: [],
        bagCapacity: Number.MAX_SAFE_INTEGER,
        filterRules: [],
        legendaryPity: 0,
        cards: {},
        rngState: (seed + i) >>> 0,
        lastSettledAt: 0,
      },
      now: Math.round(hours * 3_600_000),
      efficiencyFor: (id) => (id === eff.mapId ? eff : undefined),
    });
    settles.push(r.summary);
  }
}

type PerHourKey = keyof SimResult['perHour'];
const KEYS: PerHourKey[] = ['kills', 'xp', 'gold', 'deaths', 'wipes'];
const median = {} as Record<PerHourKey, number>;
for (const k of KEYS) {
  const vals = runs.map((r) => r.perHour[k]).sort((a, b) => a - b);
  const mid = Math.floor(vals.length / 2);
  median[k] =
    vals.length % 2 === 1 ? (vals[mid] ?? 0) : ((vals[mid - 1] ?? 0) + (vals[mid] ?? 0)) / 2;
}

function allFinite(v: unknown): boolean {
  if (typeof v === 'number') return Number.isFinite(v);
  if (Array.isArray(v)) return v.every(allFinite);
  if (typeof v === 'object' && v !== null) return Object.values(v).every(allFinite);
  return true;
}
if (!allFinite(runs)) fail('output contains NaN or Infinity', 1);

mkdirSync(OUT, { recursive: true });
const name = `sim_${arg('map')}_${arg('gear')}_lv${level}_h${arg('hours')}_s${seed}_n${seeds}_${party.join('-')}.json`;
const outPath = join(OUT, name);
writeFileSync(
  outPath,
  `${JSON.stringify({ args, runs, median, settles, wallSeconds: elapsed }, null, 2)}\n`,
  'utf8',
);

const pad = (s: string, n: number): string => s.padStart(n);
const fix = (v: number, d: number): string => v.toFixed(d);
console.log(
  `sim map=${arg('map')} party=${arg('party')} level=${level} gear=${arg('gear')} hours=${hours} seeds=${seeds} (${elapsed.toFixed(1)}s)`,
);
console.log(
  `${'seed'.padEnd(8)}${pad('kills/h', 10)}${pad('xp/h', 11)}${pad('gold/h', 10)}${pad('death/h', 9)}${pad('wipes', 7)}  ${'endLv'.padEnd(14)}stuck`,
);
for (const r of runs) {
  console.log(
    `${String(r.seed).padEnd(8)}${pad(fix(r.perHour.kills, 0), 10)}${pad(fix(r.perHour.xp, 0), 11)}${pad(fix(r.perHour.gold, 0), 10)}${pad(fix(r.perHour.deaths, 2), 9)}${pad(String(r.totals.wipes), 7)}  ${JSON.stringify(r.endLevels).padEnd(14)}${JSON.stringify(r.totals.stuck)}`,
  );
}
console.log(
  `${'median'.padEnd(8)}${pad(fix(median.kills, 0), 10)}${pad(fix(median.xp, 0), 11)}${pad(fix(median.gold, 0), 10)}${pad(fix(median.deaths, 2), 9)}${pad(fix(median.wipes, 2), 7)}`,
);
// M23: per-member deaths (back-row dives) and the dive counters
console.log(
  `deaths/h by member (median): ${party.map((id, i) => `${id} ${med(runs.map((r) => r.deathsByMember[i] ?? 0)).toFixed(2)}`).join(', ')}; dives/h ${med(runs.map((r) => r.totals.dives / hours)).toFixed(1)}, intercepted ${(med(runs.map((r) => (r.totals.dives > 0 ? r.totals.intercepts / r.totals.dives : 0))) * 100).toFixed(0)}%, peels/h ${med(runs.map((r) => r.totals.peels / hours)).toFixed(1)}`,
);
const RARITY_ORDER = data.loot.rarities.map((r) => r.id);
for (const r of runs) {
  const l = r.loot;
  const by = RARITY_ORDER.filter((id) => (l.byRarity[id] ?? 0) > 0)
    .map((id) => `${id} ${l.byRarity[id] ?? 0}`)
    .join(', ');
  const sec = (s: number): string => (s < 0 ? '-' : `${s.toFixed(0)}s`);
  console.log(
    `seed ${r.seed} drops {${by}} cards ${l.cards} runes ${l.runes} ore ${l.materials} legendaries ${JSON.stringify(l.legendaries)} first-legendary ${sec(l.firstLegendarySec)} first-card ${sec(l.firstCardSec)} pity ${r.endPity}`,
  );
}
if (settles.length > 0) {
  const med = (xs: number[]): number => {
    const v = [...xs].sort((a, b) => a - b);
    const m = Math.floor(v.length / 2);
    return v.length % 2 === 1 ? (v[m] ?? 0) : ((v[m - 1] ?? 0) + (v[m] ?? 0)) / 2;
  };
  const items = (s: SettleSummary): number =>
    Object.values(s.items).reduce((n, c) => n + (c?.dropped ?? 0), 0);
  const rows: [string, number, number][] = [
    ['kills/h', median.kills, med(settles.map((s) => s.kills)) / hours],
    ['xp/h', median.xp, med(settles.map((s) => s.xp)) / hours],
    ['gold/h', median.gold, med(settles.map((s) => s.killGold)) / hours],
    ['items/h', med(runs.map((r) => r.loot.items)) / hours, med(settles.map(items)) / hours],
  ];
  console.log(
    `settle vs sim (medians; settle uses the level-${level} loadout throughout${arg('freeze') === '1' ? ', sim frozen too' : ''}):`,
  );
  for (const [name, a, b] of rows) {
    const d = a !== 0 ? `${(((b - a) / a) * 100).toFixed(1)}%` : '-';
    console.log(
      `  ${name.padEnd(9)} sim ${fix(a, 0).padStart(9)}  settle ${fix(b, 0).padStart(9)}  ${d}`,
    );
  }
}
console.log(`json: ${outPath}`);
