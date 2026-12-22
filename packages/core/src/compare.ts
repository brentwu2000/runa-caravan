// One-click gear compare (GDD 9.6, server preview API in M7): copies the party, runs the
// same seeded fight for `seconds` with the current gear and with the new item, and reports
// the compared member's own DPS (damage it and its summons dealt / s) and damage taken / s,
// with their change in percent.
//
// The fight is against a training dummy instead of the map's waves, so the number is not
// capped by the spawn rate (on a map the party out-levels, the member may never land a hit):
// the map's boss (maps.json bossId), else its highest-level spawn, placed in melee range of
// the front line, with its hp refilled after every tick like the guild boss (no low-hp
// phases or execute bonuses). It is respawned if a single tick kills it, and a wipe revives
// the party (retreatOnWipe off), so the member keeps fighting the whole run. A change is
// null when the "before" value is 0: nothing to compare against (e.g. a back-row member
// the dummy never targets takes no damage).
import { cloneCharacter, type Character } from './character.js';
import { Combat } from './combat.js';
import type { Combatant } from './combatant.js';
import type { GameData } from './data.js';
import { cloneJson, type ItemInstance, type SlotId } from './item.js';

export interface CompareResult {
  /** Monster id of the training target. */
  targetId: string;
  dpsBefore: number;
  dpsAfter: number;
  /** null = no damage before (not comparable). */
  dpsChangePct: number | null;
  takenBefore: number;
  takenAfter: number;
  /** null = no damage taken before (not comparable). */
  takenChangePct: number | null;
}

/** Training target of the quick compare on `mapId`: its boss, else its highest-level spawn. */
export function compareTargetId(data: GameData, mapId: string): string {
  const map = data.maps.get(mapId);
  if (map === undefined) throw new RangeError(`unknown map '${mapId}'`);
  if (map.bossId !== undefined) return map.bossId;
  let best: string | null = null;
  let bestLv = -Infinity;
  for (const s of map.spawns) {
    const lv = data.monsters.get(s.monsterId)?.level ?? -Infinity;
    if (lv > bestLv) {
      bestLv = lv;
      best = s.monsterId;
    }
  }
  if (best === null) throw new RangeError(`map '${mapId}' has no monsters`);
  return best;
}

function run(
  data: GameData,
  party: readonly Character[],
  index: number,
  mapId: string,
  targetId: string,
  seed: number,
  seconds: number,
): { dps: number; taken: number } {
  const c = new Combat(data, seed, mapId, party, {
    recordEvents: false,
    retreatOnWipe: false,
    waves: false,
    autoBuild: false,
    grantXp: false,
  });
  // generous timeout: the run length is enforced here, not by the stuck rule
  const timeout = seconds + 60;
  // the dummy stands at melee range of the front line: no walk-in time after a respawn
  const spawn = (): Combatant => {
    const t = c.spawnBoss(targetId, timeout);
    t.x = c.frontX + data.combat.field.meleeRange;
    return t;
  };
  let target = spawn();
  const ticks = Math.round(seconds * data.combat.tickRate);
  for (let i = 0; i < ticks; i++) {
    c.step();
    if (!c.monsters.includes(target)) target = spawn();
    else if (target.alive) target.hp = target.maxHp();
  }
  const m = c.party[index];
  return { dps: (m?.dealt ?? 0) / seconds, taken: (m?.taken ?? 0) / seconds };
}

function pct(a: number, b: number): number | null {
  if (!(a > 0)) return null;
  return ((b - a) / a) * 100;
}

/** Inputs are not modified. Throws RangeError for a bad member index or map. */
export function quickCompare(
  data: GameData,
  party: readonly Character[],
  index: number,
  item: ItemInstance,
  slot: SlotId,
  mapId: string,
  seed: number,
  seconds = 30,
): CompareResult {
  if (party[index] === undefined) throw new RangeError(`no party member ${index}`);
  if (!(seconds > 0)) throw new RangeError('seconds must be > 0');
  if (item.slot !== slot) {
    throw new RangeError(`item slot '${item.slot}' does not fit slot '${slot}'`);
  }
  const targetId = compareTargetId(data, mapId);
  const before = run(data, party.map(cloneCharacter), index, mapId, targetId, seed, seconds);
  const after = party.map(cloneCharacter);
  const member = after[index];
  if (member !== undefined) member.equipment[slot] = cloneJson(item);
  const next = run(data, after, index, mapId, targetId, seed, seconds);
  return {
    targetId,
    dpsBefore: before.dps,
    dpsAfter: next.dps,
    dpsChangePct: pct(before.dps, next.dps),
    takenBefore: before.taken,
    takenAfter: next.taken,
    takenChangePct: pct(before.taken, next.taken),
  };
}
