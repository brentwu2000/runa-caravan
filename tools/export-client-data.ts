// pnpm export-client-data: writes display-only data to client/data/*.json
// (CLAUDE.md rules 1 and 5). The client never sees drop rates, weights,
// effect values or formulas: every exported field is on an allowlist.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DATA = join(ROOT, 'packages', 'core', 'data');
const OUT = join(ROOT, 'client', 'data');

/** Display fields per record file. Files not listed are not exported. */
export const DISPLAY_FIELDS: Readonly<Record<string, readonly string[]>> = {
  'classes.json': [
    'id',
    'name',
    'name_en',
    'tier',
    'parentId',
    'unlockLevel',
    'role',
    'row',
    'enabled',
    'weaponTypes',
    'offhandTypes',
  ],
  'skills.json': [
    'id',
    'name',
    'name_en',
    'description',
    'classId',
    'kind',
    'element',
    'target',
    'maxLevel',
    'runeSlots',
  ],
  'runes.json': ['id', 'name', 'name_en', 'text', 'appliesTo', 'exclusiveWith'],
  'monsters.json': [
    'id',
    'name',
    'name_en',
    'level',
    'tier',
    'race',
    'element',
    'size',
    'shape',
    'palette',
    'cardId',
    'shell',
  ],
  'maps.json': [
    'id',
    'name',
    'name_en',
    'regionId',
    'levelRange',
    'background',
    'unlockAfter',
    'bossId',
    'mvpId',
  ],
  'regions.json': [
    'id',
    'name',
    'name_en',
    'order',
    'town',
    'town_en',
    'levelRange',
    'theme',
    'mvp',
  ],
  'cards.json': ['id', 'name', 'name_en', 'monsterId', 'slot'],
  'items.json': ['id', 'name', 'name_en', 'slot', 'weaponType', 'classIds', 'minIlvl'],
  'affixes.json': ['id', 'slots', 'group', 'text'],
  'legendaries.json': ['id', 'name', 'name_en', 'slot', 'weaponType', 'baseId', 'text'],
  'attribute_passives.json': ['id', 'name', 'name_en', 'attribute', 'threshold', 'description'],
};

/** Nested display data taken from config files (field path -> picked keys). */
export function exportConfigs(files: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const loot = files['loot.json'] as { rarities?: { id: string }[] } | undefined;
  if (loot?.rarities !== undefined) {
    out['rarities.json'] = loot.rarities.map((r) => ({ id: r.id }));
  }
  // UI limits the panel lays out (not rules: the server validates them again)
  const combat = files['combat.json'] as { autoCast?: { maxSkills?: number } } | undefined;
  if (combat?.autoCast?.maxSkills !== undefined) {
    out['ui.json'] = [{ id: 'autoCast', maxSkills: Math.floor(combat.autoCast.maxSkills) }];
  }
  return out;
}

/** Keys that must never reach the client, at any depth (checked by the test). */
export const FORBIDDEN_KEYS: readonly string[] = [
  'dropTable',
  'dropTableId',
  'dropTables',
  'weight',
  'chance',
  'cardChance',
  'equipChance',
  'runeChance',
  'materialChance',
  'rareWeightMult',
  'effects',
  'effect',
  'tiers',
  'mods',
  'multiplier',
  'formula',
  'derived',
  'spawns',
  'density',
  'eliteRate',
  'abilities',
  'sources',
  'atk',
  'matk',
  'def',
  'mdef',
  'implicit',
  'hpMod',
  'mpMod',
  'baseAps',
];

function pick(rec: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (k in rec) out[k] = rec[k];
  return out;
}

export function buildClientData(files: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [file, keys] of Object.entries(DISPLAY_FIELDS)) {
    const records = files[file];
    if (!Array.isArray(records)) continue;
    out[file] = records.map((r) => pick(r as Record<string, unknown>, keys));
  }
  return { ...out, ...exportConfigs(files) };
}

/** Paths of forbidden keys found anywhere in value. */
export function findForbidden(value: unknown, path = ''): string[] {
  const hits: string[] = [];
  if (Array.isArray(value)) {
    value.forEach((v, i) => hits.push(...findForbidden(v, `${path}[${i}]`)));
  } else if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.includes(k)) hits.push(`${path}.${k}`);
      hits.push(...findForbidden(v, `${path}.${k}`));
    }
  }
  return hits;
}

export function readDataFiles(dir = DATA): Record<string, unknown> {
  const files: Record<string, unknown> = {};
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.json'))) {
    files[name] = JSON.parse(readFileSync(join(dir, name), 'utf8'));
  }
  return files;
}

function main(): void {
  const out = buildClientData(readDataFiles());
  const bad = findForbidden(out);
  if (bad.length > 0) {
    console.error(`export-client-data: forbidden keys in output:\n  ${bad.join('\n  ')}`);
    process.exit(1);
  }
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  const names = Object.keys(out).sort();
  for (const name of names) {
    writeFileSync(join(OUT, name), `${JSON.stringify(out[name], null, 2)}\n`);
  }
  console.log(`export-client-data: wrote ${names.length} files to client/data/`);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
