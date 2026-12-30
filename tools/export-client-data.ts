// pnpm export-client-data: writes display-only data to client/data/*.json
// (CLAUDE.md rules 1 and 5). The client never sees drop rates, weights,
// effect values or formulas: every exported field is on an allowlist.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DISPLAY_STAT_KEYS,
  scaleEffect,
  type DisplayStatKey,
  type Effect,
} from '../packages/core/src/index.js';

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
    'description',
    'row',
    'enabled',
    'weaponTypes',
    'offhandTypes',
    'releaseGate',
    'promotionSkillPoints',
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
    'fx',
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
    'releaseGate',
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
  // labels of a settlement's summary.guildBonus keys (guild tech stats)
  ui.push({
    id: 'techStats',
    labels: Object.entries(TECH_STAT_NAMES).map(([key, name]) => ({ key, name })),
  });
  // M18 content gating: which class releaseGates the class-change menu shows as locked
  const content = (
    files['online.json'] as { content?: { demo: boolean; demoLockedGates: string[] } } | undefined
  )?.content;
  if (content !== undefined) {
    ui.push({ id: 'content', lockedGates: content.demo ? [...content.demoLockedGates] : [] });
  }
  // the weapon a class change hands out (online.account.classStarterItems): base ids only
  const starters = (
    files['online.json'] as
      { account?: { classStarterItems?: Record<string, { baseId: string }[]> } } | undefined
  )?.account?.classStarterItems;
  if (starters !== undefined) {
    ui.push({
      id: 'classStarters',
      classes: Object.entries(starters).map(([classId, list]) => ({
        classId,
        baseIds: list.map((s) => s.baseId),
      })),
    });
  }
  // party summon display names (combat.summons; power / hp shares stay on the server)
  const summons = (
    files['combat.json'] as
      { summons?: Record<string, { name: string; name_en: string }> } | undefined
  )?.summons;
  if (summons !== undefined) {
    out['summons.json'] = Object.entries(summons).map(([id, s]) => ({
      id,
      name: s.name,
      name_en: s.name_en,
    }));
  }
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
  healPower: '治療加成',
  poisonDamage: '毒傷加成',
  summonDamage: '召喚物傷害',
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

/** A card's Effect DSL entry as far as its display text needs (packages/core effects). */
interface CardEffect {
  kind: string;
  stat?: string;
  op?: string;
  value?: number;
  filter?: Record<string, string | readonly string[]>;
  on?: string;
  everyN?: number;
  chance?: number;
  cooldownSec?: number;
  threshold?: number;
  when?: { attackElement?: string };
  action?: {
    do?: string;
    status?: string;
    summonId?: string;
    durationSec?: number;
    percentMaxHp?: number;
  };
}

const ELEMENT_NAMES: Readonly<Record<string, string>> = {
  neutral: '無',
  none: '無',
  fire: '火',
  ice: '冰',
  lightning: '雷',
  water: '水',
  wind: '風',
  earth: '地',
  holy: '聖',
  dark: '暗',
  poison: '毒',
};
const RACE_NAMES: Readonly<Record<string, string>> = {
  beast: '野獸',
  plant: '植物',
  insect: '昆蟲',
  undead: '不死',
  demon: '惡魔',
  humanoid: '人形',
  construct: '構造體',
  spirit: '靈體',
};
const STATUS_NAMES: Readonly<Record<string, string>> = {
  poison: '中毒',
  bind: '束縛',
  burn: '燃燒',
  freeze: '冰凍',
  stun: '暈眩',
  blind: '致盲',
  silence: '沉默',
  shock: '感電',
  wet: '潮濕',
  curse: '詛咒',
  mark: '標記',
};
const SIZE_NAMES: Readonly<Record<string, string>> = {
  small: '小型',
  medium: '中型',
  large: '大型',
};
const TIER_NAMES: Readonly<Record<string, string>> = {
  normal: '一般',
  elite: '精英',
  boss: '首領',
  mvp: 'MVP',
};
/** zh-TW names of the stats card effects raise; `pct` = shown as a percent when added. */
const CARD_STAT_NAMES: Readonly<Record<string, { name: string; pct: boolean }>> = {
  maxHp: { name: '最大生命', pct: false },
  maxMp: { name: '最大魔力', pct: false },
  str: { name: 'STR', pct: false },
  agi: { name: 'AGI', pct: false },
  vit: { name: 'VIT', pct: false },
  int: { name: 'INT', pct: false },
  dex: { name: 'DEX', pct: false },
  luk: { name: 'LUK', pct: false },
  atk: { name: '攻擊', pct: false },
  matk: { name: '魔攻', pct: false },
  def: { name: '防禦', pct: false },
  mdef: { name: '魔防', pct: false },
  hit: { name: '命中', pct: false },
  flee: { name: '迴避', pct: false },
  aps: { name: '攻速', pct: true },
  critChance: { name: '暴擊率', pct: true },
  critDmg: { name: '暴擊傷害', pct: true },
  threat: { name: '仇恨', pct: true },
  hpRegenPct: { name: '每秒生命回復', pct: true },
  healTaken: { name: '受到治療', pct: true },
  healPower: { name: '治療效果', pct: true },
  damageBonus: { name: '傷害', pct: true },
  cooldownReduction: { name: '冷卻縮減', pct: true },
  lifesteal: { name: '吸血', pct: true },
  mpRegen: { name: '每秒魔力回復', pct: false },
  goldFind: { name: '金幣', pct: true },
  cardFind: { name: '魂卡發現', pct: true },
  magicFind: { name: '寶物發現', pct: true },
  xpGain: { name: '經驗', pct: true },
};

const pctText = (v: number): string => `${Math.round(v * 1000) / 10}%`;

function cardStatName(stat: string): { name: string; pct: boolean } {
  const known = CARD_STAT_NAMES[stat];
  if (known !== undefined) return known;
  const [pre, el] = stat.split('_');
  const e = ELEMENT_NAMES[el ?? ''] ?? el ?? '';
  if (pre === 'res') return { name: `${e}屬性抗性`, pct: true };
  if (pre === 'dmg') return { name: `${e}屬性傷害`, pct: true };
  return { name: stat, pct: false };
}

/** "最大生命 +8%、LUK +2" of one card (display text, no rules; unknown kinds skipped). */
export function cardText(effects: readonly CardEffect[]): string {
  const parts: string[] = [];
  for (const e of effects) {
    const v = typeof e.value === 'number' ? e.value : 0;
    if (e.kind === 'stat' || e.kind === 'economy') {
      const s = cardStatName(e.stat ?? '');
      const pct = e.kind === 'economy' || e.op === 'mul' || s.pct;
      const sign = v < 0 ? '-' : '+';
      parts.push(`${s.name} ${sign}${pct ? pctText(Math.abs(v)) : String(Math.abs(v))}`);
    } else if (e.kind === 'damageVs') {
      const f = e.filter ?? {};
      const names = (k: string, table: Readonly<Record<string, string>>): string | undefined => {
        const v = f[k];
        if (v === undefined) return undefined;
        return (typeof v === 'string' ? [v] : v).map((x) => table[x] ?? x).join('與');
      };
      const race = names('race', RACE_NAMES);
      const element = names('element', ELEMENT_NAMES);
      const status = names('status', STATUS_NAMES);
      const size = names('size', SIZE_NAMES);
      const tier = names('tier', TIER_NAMES);
      const who =
        race !== undefined
          ? `${race}族`
          : element !== undefined
            ? `${element}屬性敵人`
            : status !== undefined
              ? `${status}中的敵人`
              : size !== undefined
                ? `${size}敵人`
                : tier !== undefined
                  ? `${tier}`
                  : '敵人';
      parts.push(`對${who}傷害 +${pctText(v)}`);
    } else if (e.kind === 'trigger') {
      const when =
        e.on === 'kill' && e.everyN !== undefined
          ? `每擊殺 ${e.everyN} 隻`
          : e.on === 'kill'
            ? '擊殺時'
            : e.on === 'hit'
              ? e.when?.attackElement !== undefined
                ? `${ELEMENT_NAMES[e.when.attackElement] ?? e.when.attackElement}屬性攻擊命中時`
                : '命中時'
              : e.on === 'crit'
                ? '暴擊時'
                : e.on === 'struck'
                  ? '受到攻擊時'
                  : e.on === 'hpBelow'
                    ? `生命低於 ${pctText(e.threshold ?? 0)} 時`
                    : '觸發時';
      const odds = e.chance !== undefined && e.chance < 1 ? ` ${pctText(e.chance)}機率` : '';
      const a = e.action ?? {};
      const dur = a.durationSec !== undefined ? ` ${a.durationSec} 秒` : '';
      const victim = e.on === 'struck' ? '攻擊者' : '目標';
      const what =
        a.do === 'summon'
          ? `召喚幫手${dur}`
          : a.do === 'applyStatus'
            ? `使${victim}${STATUS_NAMES[a.status ?? ''] ?? a.status ?? ''}${dur}`
            : a.do === 'heal' && a.percentMaxHp !== undefined
              ? `回復 ${pctText(a.percentMaxHp)} 最大生命`
              : '觸發特殊效果';
      const cd = e.cooldownSec !== undefined ? `（冷卻 ${e.cooldownSec} 秒）` : '';
      parts.push(`${when}${odds}${what}${cd}`);
    }
  }
  return parts.join('、');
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
  // card effects as display text only (the effects themselves stay on the server)
  const cards = files['cards.json'];
  if (Array.isArray(cards) && Array.isArray(out['cards.json'])) {
    // gold cards: the same effects scaled by the server's own rule (core scaleEffect)
    const loot = files['loot.json'] as { cards?: { goldMultiplier?: number } } | undefined;
    const goldMult = loot?.cards?.goldMultiplier ?? 1;
    const texts = new Map(
      (cards as { id: string; effects?: CardEffect[] }[]).map((c) => {
        const effects = c.effects ?? [];
        const gold = effects.map((e) => scaleEffect(e as Effect, goldMult) as CardEffect);
        return [c.id, { text: cardText(effects), goldText: cardText(gold) }];
      }),
    );
    out['cards.json'] = (out['cards.json'] as Record<string, unknown>[]).map((c) => ({
      ...c,
      text: texts.get(String(c['id']))?.text ?? '',
      goldText: texts.get(String(c['id']))?.goldText ?? '',
    }));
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
