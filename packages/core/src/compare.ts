// One-click gear compare (GDD 9.6, server preview API in M7): copies the party, runs the
// same seeded fight for `seconds` with the current gear and with the new item, and reports
// party DPS (damage dealt / s) and damage taken / s with their change in percent.
// Ported from archive/godot-m5 compare.gd.
import { cloneCharacter, type Character } from './character.js';
import { Combat } from './combat.js';
import type { GameData } from './data.js';
import { cloneJson, type ItemInstance, type SlotId } from './item.js';

export interface CompareResult {
  dpsBefore: number;
  dpsAfter: number;
  dpsChangePct: number;
  takenBefore: number;
  takenAfter: number;
  takenChangePct: number;
}

function run(
  data: GameData,
  party: readonly Character[],
  mapId: string,
  seed: number,
  seconds: number,
): { dps: number; taken: number } {
  const c = new Combat(data, seed, mapId, party, {
    recordEvents: false,
    retreatOnWipe: false,
    autoBuild: false,
    grantXp: false,
  });
  c.runSeconds(seconds);
  return { dps: c.totals.damageDealt / seconds, taken: c.totals.damageTaken / seconds };
}

function pct(a: number, b: number): number {
  if (a <= 0) return b <= 0 ? 0 : 100;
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
  const before = run(data, party.map(cloneCharacter), mapId, seed, seconds);
  const after = party.map(cloneCharacter);
  const target = after[index];
  if (target !== undefined) target.equipment[slot] = cloneJson(item);
  const next = run(data, after, mapId, seed, seconds);
  return {
    dpsBefore: before.dps,
    dpsAfter: next.dps,
    dpsChangePct: pct(before.dps, next.dps),
    takenBefore: before.taken,
    takenAfter: next.taken,
    takenChangePct: pct(before.taken, next.taken),
  };
}
