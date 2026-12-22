// Shared helpers for the combat tests (ported from archive/godot-m5 tests/combat_test.gd).
import {
  autoAllocateAttributes,
  autoLearnSkills,
  Combat,
  createCharacter,
  promote,
  type Character,
  type CombatOptions,
  type Combatant,
} from '../src/index.js';
import { loadGameData } from './gameData.js';

export const data = loadGameData();
export const cfg = data.combat;

export function member(classId: string, level: number): Character {
  const ch = createCharacter(data);
  ch.level = level;
  promote(ch, data, classId);
  autoAllocateAttributes(ch, data);
  autoLearnSkills(ch, data);
  return ch;
}

export function at<T>(list: readonly T[], i: number): T {
  const v = list[i];
  if (v === undefined) throw new Error(`no element ${i}`);
  return v;
}

/** One member, no waves: the field only holds what the test spawns. */
export function arena(classId = 'arcanist', opts: CombatOptions = {}): Combat {
  return new Combat(data, 7, 'wheatfield_1', [member(classId, 20)], { waves: false, ...opts });
}

export function p0(c: Combat): Combatant {
  return at(c.party, 0);
}

/** A frozen-in-place, element-less, defense-less monster with 10 M hp. */
export function dummy(c: Combat, x: number, id = 'mochi_strawberry'): Combatant {
  const m = c.spawn(id, x);
  m.element = 'none';
  m.disabledFor = 1e9;
  m.stats['maxHp'] = 1e7;
  m.hp = 1e7;
  m.stats['mdef'] = 0;
  m.stats['def'] = 0;
  return m;
}

/** A magic hit (never misses) of the first member with multiplier 1. */
export function hit(c: Combat, dst: Combatant, element: string): number {
  return c.deal(p0(c), dst, { mult: 1, dtype: 'magic', element });
}

export function lost(m: Combatant): number {
  return m.maxHp() - m.hp;
}

export function reactions(c: Combat, rid: string): number {
  return c.totals.reactions[rid] ?? 0;
}

export function eventTypes(c: Combat): string[] {
  return c.drainEvents().map((e) => e.type);
}
