// Headless balance run (tools/sim.ts; GDD 14). Pure so tests can call it: the CLI parses
// arguments, reads the gear presets (tools/sim_gear.json) and writes the output.
// Unlike efficiency, the sim lets characters level up and auto-build (promotion to the
// planned class, auto-allocate, auto-learn) and re-equips level-scaled gear every minute.
// Ported from archive/godot-m5 sim_runner.gd. Drops are M4: not counted here yet.
import {
  autoAllocateAttributes,
  autoLearnSkills,
  canPromote,
  createCharacter,
  promote,
  type Character,
} from './character.js';
import { Combat, type CombatTotals } from './combat.js';
import type { GameData } from './data.js';
import { z } from 'zod';
import { Effect, Slot } from './schemas.js';

export const GearPreset = z.strictObject({
  weaponBase: z.number().min(0),
  weaponPerLevel: z.number().min(0),
  armorDefPerLevel: z.number().min(0),
  armorMdefPerLevel: z.number().min(0),
  armorSlots: z.array(Slot),
  effects: z.array(Effect),
});
export type GearPreset = z.infer<typeof GearPreset>;
export const GearPresets = z.record(z.string(), GearPreset);
export type GearPresets = z.infer<typeof GearPresets>;

export interface SimOptions {
  /** Class ids; members below a class's unlock level start as the starter class and promote later. */
  party: readonly string[];
  map: string;
  hours: number;
  seed: number;
  level: number;
  /** Gear preset name ('' or unknown = no gear). */
  gear: string;
}

export interface SimHour {
  kills: number;
  xp: number;
  gold: number;
  deaths: number;
  wipes: number;
  lootRolls: number;
}

export interface SimResult {
  seed: number;
  map: string;
  party: string[];
  hours: number;
  startLevel: number;
  gear: string;
  endLevels: number[];
  endClasses: string[];
  totals: CombatTotals;
  perHour: { kills: number; xp: number; gold: number; deaths: number; wipes: number };
  hourly: SimHour[];
}

/** A member at `level`: promoted when allowed, auto-allocated, auto-learned, equipped. */
export function buildMember(
  data: GameData,
  classId: string,
  level: number,
  preset?: GearPreset,
): Character {
  const ch = createCharacter(data);
  ch.level = level;
  if (canPromote(ch, data, classId) === null) promote(ch, data, classId);
  autoAllocateAttributes(ch, data);
  autoLearnSkills(ch, data);
  equipPreset(data, ch, preset);
  return ch;
}

/**
 * Gear that follows the character's level: one weapon (atk or matk by the class's damage
 * type) carrying the preset's effects, plus the preset's armor slots.
 */
export function equipPreset(data: GameData, ch: Character, preset?: GearPreset): void {
  ch.equipment = {};
  if (preset === undefined) return;
  const lv = ch.level;
  const power = preset.weaponBase + preset.weaponPerLevel * lv;
  const magic = data.classes.get(ch.classId)?.damageType === 'magic';
  ch.equipment.weapon = {
    slot: 'weapon',
    atk: magic ? 0 : power,
    matk: magic ? power : 0,
    refine: 0,
    effects: [...preset.effects],
  };
  for (const slot of preset.armorSlots) {
    ch.equipment[slot] = {
      slot,
      def: preset.armorDefPerLevel * lv,
      mdef: preset.armorMdefPerLevel * lv,
      refine: 0,
    };
  }
}

function hourOf(t: CombatTotals): SimHour {
  return {
    kills: t.kills,
    xp: t.xp,
    gold: t.gold,
    deaths: t.deaths,
    wipes: t.wipes,
    lootRolls: t.lootRolls,
  };
}

export function runSim(data: GameData, opts: SimOptions, presets: GearPresets): SimResult {
  const preset = presets[opts.gear];
  const members = opts.party.map((id) => buildMember(data, id, opts.level, preset));
  const combat = new Combat(data, opts.seed, opts.map, members, {
    plans: opts.party,
    recordEvents: false,
    retreatOnWipe: false,
  });
  const tickRate = data.combat.tickRate;
  const totalTicks = Math.round(opts.hours * 3600 * tickRate);
  const hourly: SimHour[] = [];
  let last = hourOf(combat.totals);
  const levels = members.map((ch) => ch.level);
  for (let t = 1; t <= totalTicks; t++) {
    combat.step();
    if (t % (60 * tickRate) === 0) {
      combat.party.forEach((c, i) => {
        const ch = c.character;
        if (ch !== null && ch.level !== levels[i]) {
          levels[i] = ch.level;
          equipPreset(data, ch, preset);
          combat.refreshMember(c);
        }
      });
    }
    if (t % (3600 * tickRate) === 0 || t === totalTicks) {
      const now = hourOf(combat.totals);
      hourly.push({
        kills: now.kills - last.kills,
        xp: now.xp - last.xp,
        gold: now.gold - last.gold,
        deaths: now.deaths - last.deaths,
        wipes: now.wipes - last.wipes,
        lootRolls: now.lootRolls - last.lootRolls,
      });
      last = now;
    }
  }
  const tot = combat.totals;
  const h = opts.hours > 0 ? opts.hours : 1;
  return {
    seed: opts.seed,
    map: opts.map,
    party: [...opts.party],
    hours: opts.hours,
    startLevel: opts.level,
    gear: opts.gear,
    endLevels: members.map((ch) => ch.level),
    endClasses: members.map((ch) => ch.classId),
    totals: JSON.parse(JSON.stringify(tot)) as CombatTotals,
    perHour: {
      kills: tot.kills / h,
      xp: tot.xp / h,
      gold: tot.gold / h,
      deaths: tot.deaths / h,
      wipes: tot.wipes / h,
    },
    hourly,
  };
}
