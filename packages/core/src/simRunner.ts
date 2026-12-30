// Headless balance run (tools/sim.ts; GDD 14). Pure so tests can call it: the CLI parses
// arguments, reads the gear presets (tools/sim_gear.json) and writes the output.
// Unlike efficiency, the sim lets characters level up and auto-build (promotion to the
// planned class, auto-allocate, auto-learn) and re-equips level-scaled gear every minute.
// Ported from archive/godot-m5 sim_runner.gd. Drops are rolled through lootHooks (M4) and
// tallied in `loot`; dropped items are not equipped (gear stays the preset).
import {
  autoAllocateAttributes,
  autoLearnSkills,
  canPromote,
  createCharacter,
  nextClassToward,
  promote,
  type Character,
} from './character.js';
import { Combat, type CombatTotals } from './combat.js';
import type { GameData } from './data.js';
import { emptyDropSummary, lootHooks, tallyDrops, type DropSummary } from './lootHooks.js';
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
  /** Starting legendary pity (default 0). */
  pity?: number;
  /**
   * Hold the loadout fixed: no XP applied, no auto build (totals still count the XP). For
   * like-for-like comparisons with settle, which uses the starting loadout throughout.
   */
  freezeLevel?: boolean;
}

export interface SimHour {
  kills: number;
  xp: number;
  gold: number;
  deaths: number;
  wipes: number;
  lootRolls: number;
  items: number;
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
  /** M23: deaths per hour of each member (party order). */
  deathsByMember: number[];
  hourly: SimHour[];
  loot: DropSummary;
  /** Legendary pity counter at the end. */
  endPity: number;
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
  // down the class tree as far as the level allows (recruit → base → advanced)
  for (let next = nextClassToward(data, ch.classId, classId); next !== null;) {
    if (canPromote(ch, data, next) !== null) break;
    promote(ch, data, next);
    next = nextClassToward(data, ch.classId, classId);
  }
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

function hourOf(t: CombatTotals, loot: DropSummary): SimHour {
  return {
    items: loot.items,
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
  const loot = emptyDropSummary();
  const lootState = { pity: opts.pity ?? 0 };
  const combat = new Combat(data, opts.seed, opts.map, members, {
    plans: opts.party,
    recordEvents: false,
    retreatOnWipe: false,
    grantXp: opts.freezeLevel !== true,
    autoBuild: opts.freezeLevel !== true,
    hooks: lootHooks(data, lootState, (drops, c) => tallyDrops(loot, drops, c.time)),
  });
  const tickRate = data.combat.tickRate;
  const totalTicks = Math.round(opts.hours * 3600 * tickRate);
  const hourly: SimHour[] = [];
  let last = hourOf(combat.totals, loot);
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
      const now = hourOf(combat.totals, loot);
      hourly.push({
        kills: now.kills - last.kills,
        xp: now.xp - last.xp,
        gold: now.gold - last.gold,
        deaths: now.deaths - last.deaths,
        wipes: now.wipes - last.wipes,
        lootRolls: now.lootRolls - last.lootRolls,
        items: now.items - last.items,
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
    deathsByMember: combat.party.map((c) => c.deaths / h),
    hourly,
    loot: JSON.parse(JSON.stringify(loot)) as DropSummary,
    endPity: lootState.pity,
  };
}
