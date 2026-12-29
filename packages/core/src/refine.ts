// GDD 9.5 refining. Pure: returns the refined copy and the cost; the caller charges ore and
// gold. Success % for target level t is successPct[t - 1] + smith bonus (capped, ≤ 100).
// Failure: from downgradeFrom the item drops one level unless a guard stone is used;
// below that it keeps its level. Reaching accountBoundFrom binds the item.
// Ported from archive/godot-m5 refine.gd.
import { cloneJson, err, ok, type ItemInstance, type Outcome } from './item.js';
import type { Rng } from './rng.js';
import type { LootConfig } from './schemas.js';

export interface RefineCost {
  ore: number;
  gold: number;
}

export interface RefineResult<T extends ItemInstance> {
  item: T;
  success: boolean;
  from: number;
  to: number;
  /** A guard stone was consumed (failure at downgradeFrom+ with guard). */
  guardUsed: boolean;
  cost: RefineCost;
}

export interface RefineOptions {
  /** Use a guard stone: a failure at downgradeFrom+ keeps the level. */
  guard?: boolean;
  /** Smithy building level (+smithBonusPerLevel % each, up to smithBonusMax). */
  smithLevel?: number;
}

export function refineSuccessPct(cfg: LootConfig, target: number, smithLevel = 0): number {
  const rf = cfg.refine;
  const t = rf.successPct;
  const base = t[Math.min(Math.max(target - 1, 0), t.length - 1)] ?? 0;
  const bonus = Math.min(smithLevel * rf.smithBonusPerLevel, rf.smithBonusMax);
  return Math.min(100, base + bonus);
}

/** Multiplier of the highest goldByIlvl band whose minIlvl <= ilvl (1 when none). */
export function refineGoldMult(cfg: LootConfig, ilvl: number): number {
  let mult = 1;
  let best = 0;
  for (const b of cfg.refine.goldByIlvl) {
    if (b.minIlvl <= ilvl && b.minIlvl > best) {
      best = b.minIlvl;
      mult = b.mult;
    }
  }
  return mult;
}

/** Ore = target level; gold = goldBase × target² × (ilvl / 10 + 1) × goldByIlvl band. */
export function refineCost(
  cfg: LootConfig,
  item: Pick<ItemInstance, 'ilvl'>,
  target: number,
): RefineCost {
  const ilvl = item.ilvl ?? 1;
  return {
    ore: target,
    gold: Math.round(
      cfg.refine.goldBase * target * target * (ilvl / 10 + 1) * refineGoldMult(cfg, ilvl),
    ),
  };
}

export function attemptRefine<T extends ItemInstance>(
  cfg: LootConfig,
  rng: Rng,
  item: T,
  opts: RefineOptions = {},
): Outcome<RefineResult<T>, 'MAX_LEVEL'> {
  const rf = cfg.refine;
  const cur = item.refine ?? 0;
  const target = cur + 1;
  if (target > rf.maxLevel) return err('MAX_LEVEL');
  const cost = refineCost(cfg, item, target);
  const out = cloneJson(item);
  if (rng.chance(refineSuccessPct(cfg, target, opts.smithLevel ?? 0) / 100)) {
    out.refine = target;
    if (target >= rf.accountBoundFrom) out.bound = true;
    return ok({ item: out, success: true, from: cur, to: target, guardUsed: false, cost });
  }
  let to = cur;
  let guardUsed = false;
  if (target >= rf.downgradeFrom) {
    if (opts.guard === true) guardUsed = true;
    else to = cur - 1;
  }
  out.refine = to;
  return ok({ item: out, success: false, from: cur, to, guardUsed, cost });
}
