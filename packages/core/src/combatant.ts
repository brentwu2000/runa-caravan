// One unit on the battle line (party member, party summon or monster). Plain state;
// the rules live in combat.ts. Ported from archive/godot-m5 combatant.gd.
import type { Buff, Character } from './character.js';
import { emptyEffectSet, type EffectSet } from './effectSet.js';
import type { TargetView } from './damage.js';
import type { Monster, Rune } from './schemas.js';

export type Side = 'party' | 'monster';

export interface StatusState {
  stacks: number;
  /** Seconds left. */
  remaining: number;
  /** atk / matk of the strongest applier (burn / poison damage base). */
  power: number;
  /** Status-specific value (e.g. mark's damage-taken bonus). */
  value: number;
}

/** Rune mods of one skill, merged from its slotted runes (GDD 4.4). */
export interface RuneMods {
  multiplierScale: number;
  projectiles: number;
  aoeRadiusAdd: number;
  echoChance: number;
  leechPct: number;
  element?: string;
  delayedHit?: { delaySec: number; multiplier: number };
  triggerOn?: { on: string; chance: number };
}

export function defaultRuneMods(): RuneMods {
  return { multiplierScale: 1, projectiles: 1, aoeRadiusAdd: 0, echoChance: 0, leechPct: 0 };
}

/**
 * Merges runes in slot order: multiplierScale multiplies, aoeRadiusAdd / echoChance /
 * leechPct add, other mods (projectiles, element, delayedHit, triggerOn) take the last
 * rune's value. A rune exclusive with an earlier one, or not applicable to the skill's
 * target, is ignored (setRunes already rejects those; this guards stored loadouts).
 */
export function mergeRuneMods(runes: readonly Rune[], skillTarget: string | undefined): RuneMods {
  const out = defaultRuneMods();
  const used: string[] = [];
  for (const r of runes) {
    if (used.includes(r.id)) continue;
    if ((r.exclusiveWith ?? []).some((x) => used.includes(x))) continue;
    if (used.some((u) => runesExclusive(runes, u, r.id))) continue;
    const applies = r.appliesTo ?? [];
    const fits = skillTarget !== undefined && (applies as readonly string[]).includes(skillTarget);
    if (applies.length > 0 && !fits) continue;
    used.push(r.id);
    const m = r.mods;
    if (m.multiplierScale !== undefined) out.multiplierScale *= m.multiplierScale;
    if (m.aoeRadiusAdd !== undefined) out.aoeRadiusAdd += m.aoeRadiusAdd;
    if (m.echoChance !== undefined) out.echoChance += m.echoChance;
    if (m.leechPct !== undefined) out.leechPct += m.leechPct;
    if (m.projectiles !== undefined) out.projectiles = m.projectiles;
    if (m.element !== undefined) out.element = m.element;
    if (m.delayedHit !== undefined) out.delayedHit = { ...m.delayedHit };
    if (m.triggerOn !== undefined) out.triggerOn = { ...m.triggerOn };
  }
  return out;
}

function runesExclusive(runes: readonly Rune[], a: string, b: string): boolean {
  const ra = runes.find((r) => r.id === a);
  return (ra?.exclusiveWith ?? []).includes(b);
}

export class Combatant {
  uid = 0;
  side: Side = 'party';
  /** Class id (party) or monster id. */
  recordId = '';
  level = 1;
  tier: Monster['tier'] = 'normal';
  race = '';
  element: string = 'none';
  size = 'medium';
  row: 'front' | 'back' = 'front';
  damageType: string = 'physical';
  ranged = false;
  x = 0;

  stats: Record<string, number> = {};
  economy: Record<string, number> = {};
  effects: EffectSet = emptyEffectSet();
  hp = 0;
  mp = 0;
  shield = 0;
  /** Seconds left on a timed shield (shield action durationSec); -1 = untimed. */
  shieldFor = -1;
  alive = true;
  reviveAt = -1;
  expireAt = -1;
  isSummon = false;
  /** uid of the unit that summoned this one (-1 = none); its damage counts for the owner. */
  ownerUid = -1;
  /** Damage this unit (and its summons) dealt / took this fight (quick compare). */
  dealt = 0;
  taken = 0;
  hasConditional = false;
  lowHpState = false;

  /** Seconds until the next action (attack or skill); 0 = ready. */
  nextAction = 0;
  targetUid = -1;
  /** M23 dive (monsters.json `dive`): seconds until the next dive roll. */
  diveCd = 0;
  /** uid of the back-row member being charged (-1 = not diving). */
  diveUid = -1;
  /** The charger reached its target (it attacks from there until peeled / target down). */
  diveArrived = false;
  /** Seconds the charger has stood on the back row since the last peel check. */
  peelTimer = 0;
  /** Party members: deaths in this combat. */
  deaths = 0;
  /** skill id -> seconds left. */
  cooldowns = new Map<string, number>();
  /** Active skill ids in auto-cast order (party only). */
  skillBar: string[] = [];
  /** skill id -> merged rune mods (party only). */
  runeMods = new Map<string, RuneMods>();
  statuses = new Map<string, StatusState>();
  disabledFor = 0;
  buffs: Buff[] = [];
  /** trigger key -> seconds left / occurrence count. */
  triggerCd = new Map<string, number>();
  triggerCount = new Map<string, number>();
  hpBelowFired = new Set<string>();
  lastFullHpTime = 0;
  /** Died within the burst window after being at full hp (cleared on revive). */
  burstDeath = false;

  /** Party only. */
  character: Character | null = null;
  /** Party only: class to promote to on level-up (auto build). */
  planClass = '';
  /** Monster only. */
  record: Monster | null = null;

  maxHp(): number {
    return this.stats['maxHp'] ?? 1;
  }

  maxMp(): number {
    return this.stats['maxMp'] ?? 0;
  }

  stat(key: string): number {
    return this.stats[key] ?? 0;
  }

  hpFrac(): number {
    return this.hp / Math.max(1, this.maxHp());
  }

  hasStatus(id: string): boolean {
    return this.statuses.has(id);
  }

  /** Filter view for damageVs. */
  filterView(damageType: string): TargetView {
    return {
      race: this.race,
      element: this.element,
      size: this.size,
      tier: this.tier,
      status: [...this.statuses.keys()],
      damageType,
    };
  }
}
