// Derived stats (GDD 2.2–2.3) for one character.
//   attribute = floor((startingAttribute + allocated + Σadd) × (1 + Σmul))
//   stat      = (gear + formula + Σadd) × (1 + Σmul), then capped
// formula = (base + Σ coef × attribute + lv × level) × class[classMod], from
// progression.derived; stats without a formula start at 0 (plus gear for atk/matk/def/mdef).
// AGI threshold passive: flee += uncapped aps overflow × apsOverflowFlee, after flee's mul.
import { baseAttribute, type Character } from './character.js';
import type { GameData } from './data.js';
import { addAttributePassives, collectEffects } from './effects.js';
import {
  statSums,
  economySums,
  type EffectSet,
  type StatContext,
  type StatSums,
} from './effectSet.js';
import type { AttributeId, ItemInstance } from './item.js';
import { ATTRIBUTES, DERIVED_STAT_KEYS, type ClassDef, type Progression } from './schemas.js';

export type DerivedFormula = NonNullable<Progression['derived'][string]>;

export interface GearBase {
  atk: number;
  matk: number;
  def: number;
  mdef: number;
}

export interface StatsResult {
  /** Every derived stat key (DERIVED_STAT_KEYS), capped. */
  stats: Record<string, number>;
  /** Final integer attributes, equipment and effects included. */
  attributes: Record<AttributeId, number>;
  economy: Record<string, number>;
  /** Active attribute-threshold passive ids. */
  passives: string[];
  /** All effects including threshold passives (combat must use this set). */
  effects: EffectSet;
}

/** (base + Σadd) × (1 + Σmul): every additive bonus before any multiplier. */
function combine(base: number, sums: StatSums, key: string): number {
  return (base + (sums.add[key] ?? 0)) * (1 + (sums.mul[key] ?? 0));
}

export function computeStats(ch: Character, data: GameData, ctx: StatContext = {}): StatsResult {
  const effects = collectEffects(ch, data);
  const cls = data.classes.get(ch.classId);

  const pre = statSums(effects, ctx);
  const attributes = { str: 0, agi: 0, vit: 0, int: 0, dex: 0, luk: 0 };
  for (const a of ATTRIBUTES) {
    // + 1e-9 so 100 × 1.15 floors to 115, not 114 (binary floating point).
    attributes[a] = Math.max(0, Math.floor(combine(baseAttribute(ch, data, a), pre, a) + 1e-9));
  }
  const passives = addAttributePassives(effects, attributes, data);

  const sums = statSums(effects, ctx);
  const derived = data.progression.derived;
  const gear = gearBase(ch, data);
  const stats: Record<string, number> = {};
  let apsRaw = 0;
  for (const key of DERIVED_STAT_KEYS) {
    let base = key in gear ? gear[key as keyof GearBase] : 0;
    let cap = Infinity;
    const f = derived[key];
    if (f !== undefined) {
      base += formulaBase(f, attributes, ch.level, cls);
      if (f.cap !== undefined) cap = f.cap;
    }
    const value = combine(base, sums, key);
    if (key === 'aps') apsRaw = value;
    stats[key] = Math.max(0, Math.min(value, cap));
  }
  const apsCap = derived['aps']?.cap;
  if (apsCap !== undefined) {
    const overflow = Math.max(0, apsRaw - apsCap);
    stats['flee'] = (stats['flee'] ?? 0) + overflow * (stats['apsOverflowFlee'] ?? 0);
  }

  return { stats, attributes, economy: economySums(effects), passives, effects };
}

/** (base + Σ coef × attribute + lv × level) × class[classMod] (1 without a class). */
export function formulaBase(
  f: DerivedFormula,
  attrs: Readonly<Record<AttributeId, number>>,
  level: number,
  cls: ClassDef | undefined,
): number {
  let v = (f.base ?? 0) + (f.lv ?? 0) * level;
  for (const a of ATTRIBUTES) v += (f[a] ?? 0) * attrs[a];
  if (f.classMod !== undefined) v *= cls?.[f.classMod] ?? 1;
  return v;
}

function itemValue(data: GameData, item: ItemInstance, key: keyof GearBase): number {
  const own = item[key];
  if (own !== undefined) return own;
  return (item.baseId === undefined ? undefined : data.items.get(item.baseId)?.[key]) ?? 0;
}

/**
 * Every slot's atk / matk / def / mdef is summed; the weapon's atk / matk get
 * × (1 + refine × weaponPerLevel), other slots' def × (1 + refine × armorPerLevel).
 * mdef is never refine-scaled (GDD 9.5).
 */
export function gearBase(ch: Character, data: GameData): GearBase {
  const { weaponPerLevel, armorPerLevel } = data.progression.refine;
  const out: GearBase = { atk: 0, matk: 0, def: 0, mdef: 0 };
  for (const [slot, item] of Object.entries(ch.equipment)) {
    const refine = item.refine ?? 0;
    const isWeapon = slot === 'weapon';
    const wmul = isWeapon ? 1 + refine * weaponPerLevel : 1;
    const amul = isWeapon ? 1 : 1 + refine * armorPerLevel;
    out.atk += itemValue(data, item, 'atk') * wmul;
    out.matk += itemValue(data, item, 'matk') * wmul;
    out.def += itemValue(data, item, 'def') * amul;
    out.mdef += itemValue(data, item, 'mdef');
  }
  return out;
}
