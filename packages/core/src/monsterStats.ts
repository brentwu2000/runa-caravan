// Monster stats (GDD 6.2); coefficients in combat.json "monster":
//   hp   = round(coef × level^exp × tier.hp)
//   atk  = round(base + level × perLevel) × tier.atk
//   def  = round(level × defPerLevel)     mdef = round(level × mdefPerLevel)
//   flee = base + level × perLevel        hit  = base + level × perLevel
//   xp   = round(coef × level^exp × tier.xp)
//   gold = perLevel × level × tier.gold (the variance roll happens at the kill)
// Stat abilities and buffs then apply as (base + Σadd) × (1 + Σmul).
// Ported from archive/godot-m5 monster_stats.gd.
import type { Buff } from './character.js';
import { addEffect, addEffects, economySums, emptyEffectSet, statSums } from './effectSet.js';
import type { EffectSet } from './effectSet.js';
import { DERIVED_STAT_KEYS, type CombatConfig, type Monster } from './schemas.js';

export interface MonsterStatsResult {
  /** Every derived stat key plus xp and gold. */
  stats: Record<string, number>;
  effects: EffectSet;
  economy: Record<string, number>;
  tier: Monster['tier'];
}

export function computeMonsterStats(
  rec: Monster,
  cfg: CombatConfig,
  tierOverride?: Monster['tier'],
  buffs: readonly Pick<Buff, 'effect' | 'level' | 'source'>[] = [],
): MonsterStatsResult {
  const mc = cfg.monster;
  const tier = tierOverride ?? rec.tier;
  const tm = mc.tierMult[tier];
  const lv = rec.level;
  const c = (d: Record<string, number>, k: string): number => d[k] ?? 0;
  const base: Record<string, number> = {
    maxHp: Math.round(c(mc.hp, 'coef') * Math.pow(lv, c(mc.hp, 'exponent')) * tm.hp),
    atk: Math.round(c(mc.atk, 'base') + lv * c(mc.atk, 'perLevel')) * tm.atk,
    matk: 0,
    def: Math.round(lv * mc.defPerLevel),
    mdef: Math.round(lv * mc.mdefPerLevel),
    flee: c(mc.flee, 'base') + lv * c(mc.flee, 'perLevel'),
    hit: c(mc.hit, 'base') + lv * c(mc.hit, 'perLevel'),
    aps: mc.aps,
    critChance: 0,
    critDmg: 1.5,
    xp: Math.round(c(mc.xp, 'coef') * Math.pow(lv, c(mc.xp, 'exponent')) * tm.xp),
    gold: c(mc.gold, 'perLevel') * lv * tm.gold,
  };
  const effects = emptyEffectSet();
  addEffects(effects, rec.abilities, 1, `monster:${rec.id}`);
  for (const b of buffs) addEffect(effects, b.effect, b.level, b.source);
  const sums = statSums(effects);
  const stats: Record<string, number> = {};
  for (const k of DERIVED_STAT_KEYS) stats[k] = 0;
  Object.assign(stats, base);
  for (const k of Object.keys(stats)) {
    stats[k] = ((stats[k] ?? 0) + (sums.add[k] ?? 0)) * (1 + (sums.mul[k] ?? 0));
  }
  return { stats, effects, economy: economySums(effects), tier };
}
