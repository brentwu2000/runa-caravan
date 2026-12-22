// Headless balance simulator (GDD 14): runs packages/core runSim and prints a summary.
//   pnpm sim -- --party=blade_guard,arcanist,ranger --map=wheatfield_1 --hours=1 --seed=42
//               --level=1 --gear=white --seeds=1
// --seeds=N runs seeds seed .. seed+N-1 and reports medians. --gear names a preset in
// tools/sim_gear.json (white | blue | yellow). JSON output goes to tools/out/ (gitignored).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GearPresets,
  levelCap,
  parseGameData,
  runSim,
  type SimResult,
} from '../packages/core/src/index.js';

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

const started = performance.now();
const runs: SimResult[] = [];
for (let i = 0; i < seeds; i++) {
  runs.push(
    runSim(
      data,
      { party, map: arg('map'), hours, seed: seed + i, level, gear: arg('gear') },
      presets,
    ),
  );
}
const elapsed = (performance.now() - started) / 1000;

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
  `${JSON.stringify({ args, runs, median, wallSeconds: elapsed }, null, 2)}\n`,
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
console.log(`json: ${outPath}`);
