// Event script for the client (GDD 11.3): what to play back, with times in ms from the start
// of the script. The client only animates it; every number in it was decided by the server.
import type { RarityId } from './item.js';
import type { MonsterFx } from './schemas.js';

export type ScriptEventKind =
  | 'spawn'
  | 'kill'
  | 'drop'
  | 'card'
  | 'reaction'
  | 'levelUp'
  /** A party member died (MVP / guild boss fights). */
  | 'death'
  /** Boss hp sample (MVP / guild boss fights). */
  | 'bossHp'
  /** A party member cast a skill with a display cue (skills.json `fx`): heal, poison ... */
  | 'cast'
  /** A party member set up a summon (combat.summons) for durationMs. */
  | 'summon'
  /** A monster trigger with a display `fx` fired (MVP / guild boss fights): burrow ... */
  | 'ability'
  /**
   * M23 display-only attack cue: `member` hits monster `uid` (or, with `incoming`, the
   * monster hits the member) at tMs, as a melee / ranged / cast attack.
   */
  | 'hit'
  /**
   * M23: monster `uid` charges past the front line at back-row `member` from tMs, arriving
   * (or stopped by front-row member `intercepted`) at endMs.
   */
  | 'charge'
  /** M23: front-row `member` pulls the charger `uid` off the back row (it walks back). */
  | 'peel';

/** M23 attack cue style. */
export type ScriptAttack = 'melee' | 'ranged' | 'cast';

export interface ScriptEvent {
  tMs: number;
  kind: ScriptEventKind;
  monsterId?: string;
  /** Drops: legendary id, else the item base id (instances get ids only when stored). */
  itemId?: string;
  rarity?: RarityId;
  /**
   * Kept drops: index into SettleResult.newItems (the server swaps it for the stored item's
   * uuid). Absent for salvaged / sold drops and items displaced later in the same settle.
   */
  newItemIndex?: number;
  /** Drops: what the pickup filter / full bag did with the item. */
  action?: 'keep' | 'salvage' | 'sell';
  reaction?: string;
  /** levelUp / death: party member index. */
  member?: number;
  /** levelUp: the new level. */
  level?: number;
  /** bossHp: remaining hp fraction 0..1. */
  hpPct?: number;
  /** cast: the skill id. */
  skillId?: string;
  /** summon: the combat.summons id; ability: the monster a summoning cue brings. */
  summonId?: string;
  /** ability: how many monsters a summoning cue brings. */
  count?: number;
  /** summon / ability: how long it lasts (ability: 0 when instant). */
  durationMs?: number;
  /**
   * M25 ability (whole-party status cue with explicit stacks, e.g. frost_stomp): the status
   * and the most stacks a living member now holds; for freeze, the freeze count when the
   * stomp froze the party (durationMs is then the freeze time).
   */
  status?: string;
  stacks?: number;
  /** ability: the trigger's display fx (monsters.json `fx`). */
  fx?: MonsterFx;
  /**
   * M23 monster instance id within the script: spawn / kill / drop / card / ability / bossHp
   * / hit / charge / peel. Settle numbers the window's monsters 1, 2, ...; MVP / guild boss
   * scripts use the combat uid (summoned adds first appear in a hit or kill).
   */
  uid?: number;
  /** hit: the monster attacks `member` (default: `member` attacks the monster). */
  incoming?: boolean;
  /** hit: attack style. */
  attack?: ScriptAttack;
  /** hit (MVP / guild boss): a critical hit or a miss; absent = a normal hit. */
  result?: 'crit' | 'miss';
  /** charge: when the charger arrives or is stopped (ms from the script start). */
  endMs?: number;
  /** charge: the front-row member who stopped it on the way. */
  intercepted?: number;
}

/** M23 kinds that only decorate a script (attack and charge cues). */
export const PRESENTATION_KINDS: readonly ScriptEventKind[] = ['hit', 'charge', 'peel'];

/**
 * Adds display-only events to a normalized script without moving any of its events: each
 * extra event takes the free integer ms nearest to its tMs (t, t+1, t−1, t+2, ...) within
 * [0, maxMs]; one that finds no free ms nearby (within 50 ms) is dropped. `endMs` keeps
 * its distance to tMs, clamped to [tMs, maxMs]. `limits[i]`, when given, is a latest time for extra[i] (a hit
 * must not land after its kill). The result is sorted and strictly increasing again.
 */
export function insertAtFreeTimes(
  base: readonly ScriptEvent[],
  extra: readonly ScriptEvent[],
  maxMs = Infinity,
  limits: readonly (number | undefined)[] = [],
): ScriptEvent[] {
  const used = new Set<number>(base.map((e) => e.tMs));
  const added: ScriptEvent[] = [];
  extra.forEach((e, i) => {
    const hi = Math.min(maxMs, limits[i] ?? Infinity);
    const t0 = Math.round(e.tMs);
    let t = -1;
    for (let d = 0; d <= 50 && t < 0; d++) {
      for (const c of d === 0 ? [t0] : [t0 + d, t0 - d]) {
        if (c >= 0 && c <= hi && !used.has(c)) {
          t = c;
          break;
        }
      }
    }
    if (t < 0) return;
    used.add(t);
    const ev: ScriptEvent = { ...e, tMs: t };
    if (e.endMs !== undefined) {
      ev.endMs = Math.max(t, Math.min(maxMs, Math.round(e.endMs + (t - e.tMs))));
    }
    added.push(ev);
  });
  return [...base, ...added].sort((a, b) => a.tMs - b.tMs);
}

/**
 * Sorts by time (stable) and makes times strictly increasing integers (an event that
 * collides with the previous one moves 1 ms later).
 */
export function normalizeScript(events: readonly ScriptEvent[]): ScriptEvent[] {
  const sorted = events
    .map((e, i) => ({ e, i }))
    .sort((a, b) => a.e.tMs - b.e.tMs || a.i - b.i)
    .map(({ e }) => e);
  const out: ScriptEvent[] = [];
  let prev = -1;
  for (const e of sorted) {
    const t = Math.max(Math.round(e.tMs), prev + 1, 0);
    out.push({ ...e, tMs: t });
    prev = t;
  }
  return out;
}
