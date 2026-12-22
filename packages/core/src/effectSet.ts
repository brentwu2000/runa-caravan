// EffectSet (GDD 8): every effect acting on one character, flattened from all sources and
// grouped by DSL kind. Scaling values resolve against the entry's level (see valueAt).
import type { Effect, Rune, Scaling } from './schemas.js';

export type StatEffect = Extract<Effect, { kind: 'stat' }>;
export type DamageVsEffect = Extract<Effect, { kind: 'damageVs' }>;
export type TriggerEffect = Extract<Effect, { kind: 'trigger' }>;
export type ModifySkillEffect = Extract<Effect, { kind: 'modifySkill' }>;
export type EconomyEffect = Extract<Effect, { kind: 'economy' }>;

export interface EffectEntry<E extends Effect = Effect> {
  readonly effect: E;
  readonly level: number;
  /** e.g. "item:weapon", "card:<id>", "skill:<id>", "buff:<source>", "book", "threshold:<id>". */
  readonly source: string;
}

export interface EffectSet {
  stats: EffectEntry<StatEffect>[];
  damageVs: EffectEntry<DamageVsEffect>[];
  triggers: EffectEntry<TriggerEffect>[];
  modifySkill: EffectEntry<ModifySkillEffect>[];
  economy: EffectEntry<EconomyEffect>[];
  /** skill id -> rune records slotted into that skill. */
  skillRunes: Record<string, Rune[]>;
}

export interface StatSums {
  add: Record<string, number>;
  mul: Record<string, number>;
}

export interface StatContext {
  /** Current HP fraction 0–1 (default 1); enables `when.hpBelow` stat effects. */
  hpFrac?: number;
}

export function emptyEffectSet(): EffectSet {
  return { stats: [], damageVs: [], triggers: [], modifySkill: [], economy: [], skillRunes: {} };
}

/** A number, or Scaling { base, perLevel }: base + perLevel × (level − 1). */
export function valueAt(v: number | Scaling, level: number): number {
  if (typeof v === 'number') return v;
  return v.base + (v.perLevel ?? 0) * (level - 1);
}

export function addEffect(set: EffectSet, effect: Effect, level: number, source: string): void {
  switch (effect.kind) {
    case 'stat':
      set.stats.push({ effect, level, source });
      break;
    case 'damageVs':
      set.damageVs.push({ effect, level, source });
      break;
    case 'trigger':
      set.triggers.push({ effect, level, source });
      break;
    case 'modifySkill':
      set.modifySkill.push({ effect, level, source });
      break;
    case 'economy':
      set.economy.push({ effect, level, source });
      break;
  }
}

export function addEffects(
  set: EffectSet,
  effects: readonly Effect[] | undefined,
  level: number,
  source: string,
): void {
  for (const e of effects ?? []) addEffect(set, e, level, source);
}

/** Sums stat effects by op. Effects with `when.hpBelow` count only while hpFrac < hpBelow. */
export function statSums(set: EffectSet, ctx: StatContext = {}): StatSums {
  const hpFrac = ctx.hpFrac ?? 1;
  const add: Record<string, number> = {};
  const mul: Record<string, number> = {};
  for (const { effect: e, level } of set.stats) {
    if (e.when !== undefined && !(hpFrac < e.when.hpBelow)) continue;
    const target = e.op === 'mul' ? mul : add;
    target[e.stat] = (target[e.stat] ?? 0) + valueAt(e.value, level);
  }
  return { add, mul };
}

/** Economy totals, e.g. { goldFind: 0.2 }. */
export function economySums(set: EffectSet): Record<string, number> {
  const out: Record<string, number> = {};
  for (const { effect: e, level } of set.economy) {
    out[e.stat] = (out[e.stat] ?? 0) + valueAt(e.value, level);
  }
  return out;
}
