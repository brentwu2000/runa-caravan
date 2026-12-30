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
  | 'ability';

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
  /** ability: the trigger's display fx (monsters.json `fx`). */
  fx?: MonsterFx;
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
