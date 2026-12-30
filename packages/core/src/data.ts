// Game data loader: validates already-parsed JSON (keyed by file name) with the zod
// schemas, rejects duplicate ids, checks cross-file references, and deep-freezes the
// result. Pure: the caller does the file I/O (CLAUDE.md rule 3).
import type { z } from 'zod';
import {
  CONFIG_FILES,
  RECORD_FILES,
  type Affix,
  type AttributePassive,
  type Card,
  type ClassDef,
  type CombatConfig,
  type DropTable,
  type Effect,
  type ItemBase,
  type Legendary,
  type LootConfig,
  type OnlineConfig,
  type MapDef,
  type Monster,
  type Progression,
  type Region,
  type Rune,
  type Skill,
} from './schemas.js';

export interface GameData {
  readonly regions: ReadonlyMap<string, Region>;
  readonly classes: ReadonlyMap<string, ClassDef>;
  readonly skills: ReadonlyMap<string, Skill>;
  readonly runes: ReadonlyMap<string, Rune>;
  readonly monsters: ReadonlyMap<string, Monster>;
  readonly maps: ReadonlyMap<string, MapDef>;
  readonly cards: ReadonlyMap<string, Card>;
  readonly dropTables: ReadonlyMap<string, DropTable>;
  readonly attributePassives: ReadonlyMap<string, AttributePassive>;
  readonly items: ReadonlyMap<string, ItemBase>;
  readonly affixes: ReadonlyMap<string, Affix>;
  readonly legendaries: ReadonlyMap<string, Legendary>;
  readonly progression: Progression;
  readonly combat: CombatConfig;
  readonly loot: LootConfig;
  readonly online: OnlineConfig;
}

export type RecordKind = (typeof RECORD_FILES)[keyof typeof RECORD_FILES]['kind'];
type Tables = {
  [K in RecordKind]: Map<string, GameData[K] extends ReadonlyMap<string, infer T> ? T : never>;
};
type Configs = Partial<Pick<GameData, 'progression' | 'combat' | 'loot' | 'online'>>;

export interface ParseResult {
  data: GameData | null;
  errors: string[];
}

/** "a.b[0].c" from a zod issue path. */
function formatPath(path: readonly PropertyKey[]): string {
  return path
    .map((p) => (typeof p === 'number' ? `[${p}]` : `.${String(p)}`))
    .join('')
    .replace(/^\./, '');
}

function issueLines(prefix: string, error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const p = formatPath(issue.path);
    return `${prefix}${p === '' ? '' : p.startsWith('[') ? p : `.${p}`}: ${issue.message}`;
  });
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function emptyTables(): Tables {
  const t = {} as Record<RecordKind, Map<string, unknown>>;
  for (const { kind } of Object.values(RECORD_FILES)) t[kind] = new Map();
  return t as Tables;
}

/**
 * Validates every data file. `files` maps file name (e.g. "monsters.json") to its parsed
 * JSON. Returns frozen GameData when there are no errors, otherwise `data: null`.
 */
export function parseGameData(files: Readonly<Record<string, unknown>>): ParseResult {
  const errors: string[] = [];
  const tables = emptyTables();
  const configs: Configs = {};

  for (const name of Object.keys(files).sort()) {
    if (!(name in RECORD_FILES) && !(name in CONFIG_FILES)) {
      errors.push(`${name}: unknown data file`);
    }
  }

  for (const [name, def] of Object.entries(RECORD_FILES)) {
    if (!(name in files)) {
      if (def.required) errors.push(`${name}: missing required data file`);
      continue;
    }
    const root = files[name];
    if (!Array.isArray(root)) {
      errors.push(`${name}: root must be an array of records`);
      continue;
    }
    const table = tables[def.kind] as Map<string, unknown>;
    root.forEach((rec: unknown, i) => {
      const rawId = isObject(rec) && typeof rec['id'] === 'string' ? rec['id'] : undefined;
      const where = `${name}: [${i}]${rawId === undefined ? '' : ` ${rawId}`}`;
      const parsed = def.schema.safeParse(rec);
      if (!parsed.success) {
        errors.push(...issueLines(where, parsed.error));
        return;
      }
      const id = parsed.data.id;
      if (table.has(id)) {
        errors.push(`${where}.id: duplicate id "${id}"`);
        return;
      }
      table.set(id, parsed.data);
    });
  }

  for (const [name, def] of Object.entries(CONFIG_FILES)) {
    if (!(name in files)) {
      errors.push(`${name}: missing required data file`);
      continue;
    }
    const parsed = def.schema.safeParse(files[name]);
    if (!parsed.success) {
      errors.push(...issueLines(`${name}: $`, parsed.error));
      continue;
    }
    (configs as Record<string, unknown>)[def.kind] = parsed.data;
  }

  errors.push(...checkReferences(tables, configs));

  if (
    errors.length > 0 ||
    !configs.progression ||
    !configs.combat ||
    !configs.loot ||
    !configs.online
  ) {
    return { data: null, errors };
  }
  const frozen = {} as Record<RecordKind, ReadonlyMap<string, unknown>>;
  for (const kind of Object.keys(tables) as RecordKind[]) {
    frozen[kind] = freezeMap(tables[kind] as Map<string, unknown>);
  }
  const data: GameData = {
    ...(frozen as Pick<GameData, RecordKind>),
    progression: deepFreeze(configs.progression),
    combat: deepFreeze(configs.combat),
    loot: deepFreeze(configs.loot),
    online: deepFreeze(configs.online),
  };
  return { data: Object.freeze(data), errors };
}

// ---------------------------------------------------------------- references

/**
 * Foreign-key checks across files. Every dangling id is reported with its referrer, e.g.
 * `maps.json: wheatfield_1.spawns[0].monsterId -> unknown monster 'x' (map 'wheatfield_1')`.
 * Only records that passed shape validation are present in `tables`.
 */
export function checkReferences(
  tables: {
    readonly [K in RecordKind]: ReadonlyMap<
      string,
      GameData[K] extends ReadonlyMap<string, infer T> ? T : never
    >;
  },
  configs: Configs = {},
): string[] {
  const errors: string[] = [];
  let file = '';
  const err = (path: string, msg: string): void => {
    errors.push(`${file}: ${path} -> ${msg}`);
  };
  /** True when `id` is in `table`; otherwise reports it. */
  const ref = (
    table: ReadonlyMap<string, unknown>,
    id: string,
    what: string,
    path: string,
    who: string,
  ): boolean => {
    if (table.has(id)) return true;
    err(path, `unknown ${what} '${id}' ${who}`);
    return false;
  };
  /** combat.summons ids: party summons a summon action may name instead of a monster. */
  const summonIds = new Set(Object.keys(configs.combat?.summons ?? {}));
  /** Walks effects at any depth: summonId -> monster / summon, modifySkill.skillId -> skill. */
  const effectRefs = (value: unknown, path: string, who: string): void => {
    if (Array.isArray(value)) {
      value.forEach((v, i) => effectRefs(v, `${path}[${i}]`, who));
      return;
    }
    if (!isObject(value)) return;
    if (typeof value['summonId'] === 'string') {
      const sid = value['summonId'];
      if (!summonIds.has(sid)) ref(tables.monsters, sid, 'monster', `${path}.summonId`, who);
    }
    if (value['kind'] === 'modifySkill') {
      if (typeof value['skillId'] === 'string') {
        ref(tables.skills, value['skillId'], 'skill', `${path}.skillId`, who);
      } else if (typeof value['tag'] !== 'string') {
        err(path, `modifySkill needs skillId or tag ${who}`);
      }
      if (!isObject(value['patch']) || Object.keys(value['patch']).length === 0) {
        err(path, `modifySkill patch is empty ${who}`);
      }
    }
    for (const [k, v] of Object.entries(value)) {
      if (k !== 'patch') effectRefs(v, `${path}.${k}`, who);
    }
  };
  const summonRefs = (
    list: readonly Effect[] | undefined,
    key: string,
    id: string,
    who: string,
  ): void => {
    effectRefs(list ?? [], `${id}.${key}`, who);
  };
  const { regions, maps, monsters, cards, skills, classes, runes, dropTables, items } = tables;

  file = 'regions.json';
  for (const [id, rg] of regions) {
    rg.cardPage?.cards.forEach((c, i) => {
      ref(cards, c, 'card', `${id}.cardPage.cards[${i}]`, `(region '${id}')`);
    });
    effectRefs(rg.cardPage?.bonus ?? [], `${id}.cardPage.bonus`, `(region '${id}')`);
  }

  file = 'maps.json';
  for (const [id, m] of maps) {
    const who = `(map '${id}')`;
    ref(regions, m.regionId, 'region', `${id}.regionId`, who);
    m.spawns.forEach((s, i) => {
      if (ref(monsters, s.monsterId, 'monster', `${id}.spawns[${i}].monsterId`, who)) {
        if (monsters.get(s.monsterId)?.shell === true) {
          err(`${id}.spawns[${i}].monsterId`, `monster '${s.monsterId}' is a shell ${who}`);
        }
      }
    });
    if (m.spawns.length > 0 && m.spawns.every((s) => s.weight <= 0)) {
      err(`${id}.spawns`, `all spawn weights are 0 ${who}`);
    }
    for (const [key, tier] of [
      ['bossId', 'boss'],
      ['mvpId', 'mvp'],
    ] as const) {
      const target = m[key];
      if (target === undefined) continue;
      if (ref(monsters, target, 'monster', `${id}.${key}`, who)) {
        if (monsters.get(target)?.tier !== tier) {
          err(`${id}.${key}`, `monster '${target}' is not tier ${tier} ${who}`);
        }
      }
    }
    if (m.unlockAfter !== undefined) {
      ref(maps, m.unlockAfter, 'map', `${id}.unlockAfter`, who);
    }
  }

  file = 'monsters.json';
  for (const [id, mo] of monsters) {
    const who = `(monster '${id}')`;
    if (ref(cards, mo.cardId, 'card', `${id}.cardId`, who)) {
      const owner = cards.get(mo.cardId)?.monsterId;
      if (owner !== id) err(`${id}.cardId`, `card '${mo.cardId}' belongs to '${owner}' ${who}`);
    }
    ref(dropTables, mo.dropTableId, 'drop table', `${id}.dropTableId`, who);
    summonRefs(mo.abilities, 'abilities', id, who);
    // M23: chargers are melee regulars (a ranged one would never pass the front line)
    if (mo.dive !== undefined) {
      if (mo.tier === 'boss' || mo.tier === 'mvp') {
        err(`${id}.dive`, `bosses and MVPs do not dive ${who}`);
      }
      if (mo.behavior !== 'aggressive') {
        err(`${id}.dive`, `only aggressive (melee) monsters dive, not ${mo.behavior} ${who}`);
      }
    }
    mo.variantOf?.monsterIds.forEach((other, i) => {
      ref(monsters, other, 'monster', `${id}.variantOf.monsterIds[${i}]`, who);
    });
  }

  file = 'cards.json';
  for (const [id, c] of cards) {
    ref(monsters, c.monsterId, 'monster', `${id}.monsterId`, `(card '${id}')`);
    effectRefs(c.effects, `${id}.effects`, `(card '${id}')`);
  }

  file = 'skills.json';
  for (const [id, sk] of skills) {
    const who = `(skill '${id}')`;
    ref(classes, sk.classId, 'class', `${id}.classId`, who);
    sk.requires?.forEach((r, i) => {
      ref(skills, r.skillId, 'skill', `${id}.requires[${i}].skillId`, who);
      if (r.skillId === id) err(`${id}.requires[${i}].skillId`, `skill requires itself ${who}`);
    });
    effectRefs(sk.effects ?? [], `${id}.effects`, who);
  }

  file = 'classes.json';
  for (const [id, cl] of classes) {
    if (cl.parentId !== undefined) {
      ref(classes, cl.parentId, 'class', `${id}.parentId`, `(class '${id}')`);
    }
  }

  file = 'runes.json';
  for (const [id, ru] of runes) {
    ru.exclusiveWith?.forEach((other, i) => {
      ref(runes, other, 'rune', `${id}.exclusiveWith[${i}]`, `(rune '${id}')`);
    });
  }

  file = 'attribute_passives.json';
  const seen = new Map<string, string>();
  for (const [id, ap] of tables.attributePassives) {
    const slot = `${ap.attribute}@${ap.threshold}`;
    const prev = seen.get(slot);
    if (prev !== undefined) err(id, `same attribute and threshold as '${prev}'`);
    else seen.set(slot, id);
    effectRefs(ap.effects, `${id}.effects`, `(attribute passive '${id}')`);
  }

  file = 'items.json';
  for (const [id, it] of items) {
    it.classIds?.forEach((cid, i) => {
      ref(classes, cid, 'class', `${id}.classIds[${i}]`, `(item '${id}')`);
    });
  }

  file = 'legendaries.json';
  for (const [id, lg] of tables.legendaries) {
    const who = `(legendary '${id}')`;
    if (ref(items, lg.baseId, 'item', `${id}.baseId`, who)) {
      const base = items.get(lg.baseId);
      if (base?.slot !== lg.slot || base.weaponType !== lg.weaponType) {
        err(`${id}.baseId`, `base '${lg.baseId}' has a different slot / weaponType ${who}`);
      }
    }
    summonRefs(lg.effects, 'effects', id, who);
    lg.sources.maps?.forEach((x, i) => ref(maps, x, 'map', `${id}.sources.maps[${i}]`, who));
    lg.sources.regions?.forEach((x, i) =>
      ref(regions, x, 'region', `${id}.sources.regions[${i}]`, who),
    );
    lg.sources.monsters?.forEach((x, i) =>
      ref(monsters, x, 'monster', `${id}.sources.monsters[${i}]`, who),
    );
  }

  file = 'affixes.json';
  for (const [id, af] of tables.affixes) {
    effectRefs(af.effect, `${id}.effect`, `(affix '${id}')`);
  }

  file = 'loot.json';
  if (configs.loot !== undefined) {
    configs.loot.defaultFilter.forEach((r, i) => {
      const cid = r.when.classId;
      if (cid !== undefined) {
        ref(classes, cid, 'class', `defaultFilter[${i}].when.classId`, '(loot)');
      }
    });
  }

  file = 'online.json';
  const gb = configs.online?.guildBoss;
  if (gb !== undefined) {
    ref(monsters, gb.monsterId, 'monster', 'guildBoss.monsterId', '(online)');
    ref(maps, gb.mapId, 'map', 'guildBoss.mapId', '(online)');
  }
  const guild = configs.online?.guild;
  if (guild !== undefined) {
    const maxLevel = guild.levelUpCost.length + 1;
    if (gb !== undefined && maxLevel > gb.maxGuildLevel) {
      err('guild.levelUpCost', `max guild level ${maxLevel} > guildBoss.maxGuildLevel (online)`);
    }
    guild.techs.forEach((t, i) => {
      if (t.unlockLevel > maxLevel) {
        err(`guild.techs[${i}].unlockLevel`, `above max guild level ${maxLevel} (online)`);
      }
      t.levels.forEach((l, j) =>
        effectRefs(l.effects, `guild.techs[${i}].levels[${j}].effects`, '(online)'),
      );
    });
  }
  const market = configs.online?.market;
  if (market !== undefined && guild !== undefined && guild.coinMaterialId in market.materials) {
    err('market.materials', `guild currency ${guild.coinMaterialId} is not tradable (online)`);
  }
  // tradable materials must be ids the game actually grants or spends (players.materials keys)
  const loot = configs.loot;
  if (market !== undefined && loot !== undefined) {
    const known = new Set<string>([
      loot.materialId,
      ...Object.keys(loot.rerollCost),
      ...Object.keys(loot.socketCost),
      ...Object.keys(loot.identifyScrollCost),
      ...Object.keys(loot.guardCost),
      ...Object.keys(loot.extractCost),
      ...(gb?.weeklyRewards.flatMap((w) => Object.keys(w.materials)) ?? []),
    ]);
    for (const id of Object.keys(market.materials)) {
      if (!known.has(id)) err(`market.materials.${id}`, `unknown material '${id}' (online)`);
    }
    // the NPC shop sells known materials, each once, never the guild currency
    const seen = new Set<string>();
    for (const { id } of configs.online?.shop.items ?? []) {
      if (!known.has(id)) err(`shop.items.${id}`, `unknown material '${id}' (online)`);
      if (seen.has(id)) err(`shop.items.${id}`, 'listed twice (online)');
      if (guild !== undefined && id === guild.coinMaterialId) {
        err(`shop.items.${id}`, `guild currency ${id} is not sold (online)`);
      }
      seen.add(id);
    }
  }
  const acct = configs.online?.account;
  if (acct !== undefined) {
    ref(maps, acct.startMapId, 'map', 'account.startMapId', '(online)');
    acct.starterItems.forEach((it, i) => {
      ref(items, it.baseId, 'item', `account.starterItems[${i}].baseId`, '(online)');
    });
    for (const [classId, list] of Object.entries(acct.classStarterItems)) {
      ref(classes, classId, 'class', `account.classStarterItems.${classId}`, '(online)');
      list.forEach((it, i) => {
        const path = `account.classStarterItems.${classId}[${i}].baseId`;
        if (!ref(items, it.baseId, 'item', path, '(online)')) return;
        const cls = classes.get(classId);
        const base = items.get(it.baseId);
        if (cls === undefined || base === undefined) return;
        const types = base.slot === 'weapon' ? cls.weaponTypes : (cls.offhandTypes ?? []);
        const usable =
          base.classIds?.includes(classId) === true ||
          (base.weaponType !== undefined && types.includes(base.weaponType));
        if (!usable) err(path, `class '${classId}' cannot equip '${it.baseId}' (online)`);
      });
    }
  }

  file = 'progression.json';
  const starter = configs.progression?.starterClassId;
  if (starter !== undefined) {
    if (ref(classes, starter, 'class', 'starterClassId', '(progression)')) {
      if (classes.get(starter)?.tier !== 'starter') {
        err('starterClassId', `class '${starter}' is not tier starter (progression)`);
      }
    }
  }

  return errors;
}

// ---------------------------------------------------------------- freezing

function deepFreeze<T>(v: T): T {
  if (typeof v === 'object' && v !== null && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const x of Object.values(v)) deepFreeze(x);
  }
  return v;
}

function readOnlyMutation(): never {
  throw new TypeError('GameData is read-only');
}

/** A Map whose records are deep-frozen and whose mutators throw. */
function freezeMap<T>(m: Map<string, T>): ReadonlyMap<string, T> {
  for (const v of m.values()) deepFreeze(v);
  Object.defineProperties(m, {
    set: { value: readOnlyMutation },
    delete: { value: readOnlyMutation },
    clear: { value: readOnlyMutation },
  });
  return Object.freeze(m);
}
