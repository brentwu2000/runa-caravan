// Pure damage-formula pieces (GDD 5.2, 5.3). Ported from archive/godot-m5 damage.gd.
import { valueAt, type EffectSet } from './effectSet.js';
import type { CombatConfig } from './schemas.js';

/**
 * Attack element vs defender element (GDD 5.3). Chart entries win; an unlisted pair is
 * 1.0, the same element sameElement (0.75) unless listed, "none" never resists. Holy gets
 * an extra undeadHoly multiplier against the undead race.
 */
export function elementMod(
  cfg: CombatConfig,
  attack: string,
  defend: string,
  race: string = '',
): number {
  let m = 1;
  const row = (cfg.elementChart as Record<string, Record<string, number> | undefined>)[attack];
  const listed = row?.[defend];
  if (listed !== undefined) m = listed;
  else if (attack === defend && attack !== 'none') m = cfg.damage.sameElement;
  if (attack === 'holy' && race === 'undead') m *= cfg.damage.undeadHoly;
  return m;
}

/** 1 − def / (def + K): always in (0, 1]. Negative defense counts as 0. */
export function mitigation(cfg: CombatConfig, defense: number): number {
  const d = Math.max(0, defense);
  return 1 - d / (d + cfg.damage.mitigationK);
}

/** clamp(hitBase + (hit − flee) × hitPerPoint, hitMin, hitMax); physical attacks only. */
export function hitChance(cfg: CombatConfig, hit: number, flee: number): number {
  const { hitBase, hitPerPoint, hitMin, hitMax } = cfg.damage;
  return Math.min(hitMax, Math.max(hitMin, hitBase + (hit - flee) * hitPerPoint));
}

/** What a damageVs filter is matched against. */
export interface TargetView {
  race: string;
  element: string;
  size: string;
  tier: string;
  /** Current status ids; a filter matches when any of them matches. */
  status: readonly string[];
  damageType: string;
}

/**
 * Sum of damageVs effects whose filter matches the target. Every filter key must match;
 * a list in the filter matches any of its entries.
 */
export function damageVsBonus(effects: EffectSet, target: TargetView): number {
  let total = 0;
  for (const { effect: e, level } of effects.damageVs) {
    let ok = true;
    for (const [key, want] of Object.entries(e.filter)) {
      if (want === undefined) continue;
      const have = target[key as keyof TargetView];
      if (!filterMatch(want, have)) {
        ok = false;
        break;
      }
    }
    if (ok) total += valueAt(e.value, level);
  }
  return total;
}

function filterMatch(want: string | readonly string[], have: string | readonly string[]): boolean {
  if (typeof have !== 'string') return have.some((h) => filterMatch(want, h));
  return typeof want === 'string' ? want === have : want.includes(have);
}
