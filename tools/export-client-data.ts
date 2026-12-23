// pnpm export-client-data: writes display-only data to client/data/*.json
// (CLAUDE.md rules 1 and 5). The client never sees drop rates, weights,
// effect values or formulas: every exported field is on an allowlist.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DISPLAY_STAT_KEYS, type DisplayStatKey } from '../packages/core/src/index.js';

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
  const loot = files['loot.json'] as
    { rarities?: { id: string }[]; legendaryPity?: number } | undefined;
  if (loot?.rarities !== undefined) {
    out['rarities.json'] = loot.rarities.map((r) => ({ id: r.id }));
  }
  // GDD 10: card book region pages (cards + completion bonus text)
  const regions = files['regions.json'] as
    { id: string; cardPage?: { cards: string[]; bonus?: GuildTechEffect[] } }[] | undefined;
  if (Array.isArray(regions)) {
    out['card_pages.json'] = regions
      .filter((r) => r.cardPage !== undefined)
      .map((r) => ({
        id: r.id,
        cards: r.cardPage?.cards ?? [],
        bonusText: techText(r.cardPage?.bonus ?? []),
      }));
  }
  // UI limits the panel lays out (not rules: the server validates them again)
  const ui: Record<string, unknown>[] = [];
  // GDD 9.2 step 6: the panel shows "傳說保底 x / y"
  if (loot?.legendaryPity !== undefined) ui.push({ id: 'loot', legendaryPity: loot.legendaryPity });
  const combat = files['combat.json'] as { autoCast?: { maxSkills?: number } } | undefined;
  if (combat?.autoCast?.maxSkills !== undefined) {
    ui.push({ id: 'autoCast', maxSkills: Math.floor(combat.autoCast.maxSkills) });
  }
  const online = files['online.json'] as
    | {
        guild?: GuildConfig;
        guildBoss?: { monsterId: string; attemptsPerDay: number };
        market?: MarketConfig;
        chat?: { worldMinLevel: number; reportMinLevel: number };
        displayName?: { minLength: number; maxLength: number; changeCooldownDays: number };
      }
    | undefined;
  const guild = online?.guild;
  if (guild !== undefined) {
    // hints the guild page shows next to its inputs (the server checks them again)
    ui.push({
      id: 'guild',
      createMinLevel: guild.createMinLevel,
      createCostGold: guild.createCostGold,
      nameMinLength: guild.nameMinLength,
      nameMaxLength: guild.nameMaxLength,
      donationGold: guild.donation.gold,
      donationGuildCoin: guild.donation.guildCoin,
      bossMonsterId: online?.guildBoss?.monsterId,
    });
    out['guild_techs.json'] = guild.techs.map((t) => ({
      id: t.id,
      name: t.name,
      name_en: t.name_en,
      unlockLevel: t.unlockLevel,
      maxLevel: t.levels.length,
      // per level: the funds it costs and a display line (never the effect records)
      levels: t.levels.map((l) => ({ cost: l.cost, text: techText(l.effects) })),
    }));
  }
  const market = online?.market;
  if (market !== undefined) {
    // what the market page offers in its pickers (ids only: floors, ceilings and the fee
    // come from the server's GET /market/quote and listing answers)
    ui.push({
      id: 'market',
      materials: Object.keys(market.materials),
      equipmentRarities: market.equipmentRarities,
      maxQuantity: market.maxQuantity,
      // shown before /market/mine answers (the server checks them on every listing)
      listMinLevel: market.listMinLevel,
      listMinPlayHours: market.listMinPlayHours,
    });
  }
  const chat = online?.chat;
  if (chat !== undefined) {
    // level gates the chat page disables its world send / report buttons with
    ui.push({ id: 'chat', worldMinLevel: chat.worldMinLevel, reportMinLevel: chat.reportMinLevel });
  }
  // rename hints (GDD 15.1)
  const dn = online?.displayName;
  if (dn !== undefined) {
    ui.push({
      id: 'displayName',
      minLength: dn.minLength,
      maxLength: dn.maxLength,
      changeCooldownDays: dn.changeCooldownDays,
    });
  }
  // labels for the server's display values (CharacterDto.derived order, ItemDto.stats)
  ui.push({
    id: 'stats',
    // a list, not an object keyed by stat (atk / def ... are forbidden keys in client data)
    labels: DISPLAY_STAT_KEYS.map((k) => ({ key: k, name: DISPLAY_STAT_NAMES[k] })),
  });
  if (ui.length > 0) out['ui.json'] = ui;
  return out;
}

interface GuildTechEffect {
  kind: string;
  stat?: string;
  op?: string;
  value?: unknown;
}

interface MarketConfig {
  materials: Record<string, number>;
  equipmentRarities: string[];
  maxQuantity: number;
  listMinLevel: number;
  listMinPlayHours: number;
}

interface GuildConfig {
  createMinLevel: number;
  createCostGold: number;
  nameMinLength: number;
  nameMaxLength: number;
  donation: { gold: number; guildCoin: number };
  techs: {
    id: string;
    name: string;
    name_en?: string;
    unlockLevel: number;
    levels: { cost: number; effects: GuildTechEffect[] }[];
  }[];
}

/** zh-TW labels of CharacterDto.derived / ItemDto.stats keys (display text only). */
export const DISPLAY_STAT_NAMES: Readonly<Record<DisplayStatKey, string>> = {
  maxHp: '生命',
  maxMp: '魔力',
  atk: '攻擊',
  matk: '魔攻',
  def: '防禦',
  mdef: '魔防',
  aps: '攻速',
  hit: '命中',
  flee: '迴避',
  critChance: '暴擊率',
  critDmg: '暴擊傷害',
};

/** zh-TW names of the stats guild techs raise (display text only). */
export const TECH_STAT_NAMES: Readonly<Record<string, string>> = {
  xpGain: '經驗',
  goldFind: '金幣',
  magicFind: '寶物發現',
  cardFind: '魂卡發現',
  variantFind: '變種發現',
  maxHp: '最大生命',
  atk: '攻擊',
  matk: '魔攻',
  def: '防禦',
  mdef: '魔防',
};

/** "經驗 +2%" lines of one tech level (percent for economy stats and `mul` stats). */
export function techText(effects: readonly GuildTechEffect[]): string {
  return effects
    .map((e) => {
      const stat = e.stat ?? e.kind;
      const label = TECH_STAT_NAMES[stat] ?? stat;
      const v = typeof e.value === 'number' ? e.value : 0;
      const pct = e.kind === 'economy' || e.op === 'mul';
      const n = pct ? `${Math.round(v * 1000) / 10}%` : `${v}`;
      return `${label} +${n}`;
    })
    .join('、');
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
