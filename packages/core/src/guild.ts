// Guild rules (GDD 15.3): member cap, level-up and tech costs, tech effects, and the
// weekly guild boss reward split. Pure: no I/O; the RNG comes from the caller.
import type { GameData } from './data.js';
import { cloneJson } from './item.js';
import type { Rng } from './rng.js';
import type { Effect } from './schemas.js';

export type GuildRole = 'leader' | 'officer' | 'member';

export function maxGuildLevel(data: GameData): number {
  return data.online.guild.levelUpCost.length + 1;
}

/** min(memberCapMax, memberCapBase + memberCapPerLevel × level). */
export function guildMemberCap(data: GameData, level: number): number {
  const g = data.online.guild;
  return Math.min(g.memberCapMax, g.memberCapBase + g.memberCapPerLevel * level);
}

/** Funds needed to go from `level` to level + 1, or null at the max level. */
export function guildLevelUpCost(data: GameData, level: number): number | null {
  return data.online.guild.levelUpCost[level - 1] ?? null;
}

export type GuildTechError = 'unknown_tech' | 'tech_locked' | 'tech_max_level';

/**
 * Cost of raising `techId` from `current` to current + 1 for a guild at `guildLevel`, or
 * the reason it cannot be raised.
 */
export function guildTechCost(
  data: GameData,
  techId: string,
  current: number,
  guildLevel: number,
): { cost: number } | { error: GuildTechError } {
  const t = data.online.guild.techs.find((x) => x.id === techId);
  if (t === undefined) return { error: 'unknown_tech' };
  if (guildLevel < t.unlockLevel) return { error: 'tech_locked' };
  const next = t.levels[current];
  if (next === undefined) return { error: 'tech_max_level' };
  return { cost: next.cost };
}

/** Effects every member's party gets from the guild's tech levels (data order). */
export function guildTechEffects(
  data: GameData,
  levels: Readonly<Record<string, number>>,
): Effect[] {
  const out: Effect[] = [];
  for (const t of data.online.guild.techs) {
    const lv = Math.min(levels[t.id] ?? 0, t.levels.length);
    if (lv > 0) out.push(...cloneJson(t.levels[lv - 1]?.effects ?? []));
  }
  return out;
}

/** Weekly reward pool for a guild that defeated the boss `defeats` times this week. */
export function guildBossRewardPool(
  data: GameData,
  defeats: number,
): { materials: Record<string, number>; runeBoxes: number } {
  const list = data.online.guildBoss.weeklyRewards;
  const tier = list[Math.min(Math.max(0, Math.floor(defeats)), list.length - 1)] ?? list[0];
  return { materials: { ...(tier?.materials ?? {}) }, runeBoxes: tier?.runeBoxes ?? 0 };
}

export interface Contribution {
  id: string;
  damage: number;
}

/**
 * Splits each pool amount among the contributors with damage > 0 in proportion to their
 * damage (largest remainder: floor shares, then the leftover units one each to the largest
 * fractional parts, ties to the higher damage, then the smaller id). Every amount is paid out
 * exactly; each share is within 1 of amount × damage / total.
 */
export function splitByContribution(
  pool: Readonly<Record<string, number>>,
  contributions: readonly Contribution[],
): Map<string, Record<string, number>> {
  const who = contributions
    .filter((c) => c.damage > 0)
    .slice()
    .sort((a, b) => b.damage - a.damage || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const out = new Map<string, Record<string, number>>(who.map((c) => [c.id, {}]));
  const total = who.reduce((s, c) => s + c.damage, 0);
  if (total <= 0) return out;
  for (const [key, amount] of Object.entries(pool)) {
    const n = Math.max(0, Math.floor(amount));
    const rows = who.map((c, i) => {
      const exact = (n * c.damage) / total;
      return { i, id: c.id, share: Math.floor(exact), frac: exact - Math.floor(exact) };
    });
    let left = n - rows.reduce((s, r) => s + r.share, 0);
    for (const r of [...rows].sort((a, b) => b.frac - a.frac || a.i - b.i)) {
      if (left <= 0) break;
      r.share += 1;
      left -= 1;
    }
    for (const r of rows) {
      const rec = out.get(r.id);
      if (rec !== undefined) rec[key] = r.share;
    }
  }
  return out;
}

/** Opens `n` rune boxes: one uniformly rolled rune id each (data order of runes.json). */
export function openRuneBoxes(data: GameData, rng: Rng, n: number): string[] {
  const ids = [...data.runes.keys()];
  const out: string[] = [];
  for (let i = 0; i < n && ids.length > 0; i++) {
    const id = rng.pick(ids);
    if (id !== undefined) out.push(id);
  }
  return out;
}
