// Guild boss attempt (GDD 15.3): asynchronous group fight against a shared hp pool. One
// attempt is a server-simulated fight of online.guildBoss.attemptSec seconds that returns
// the damage to subtract from the pool. Pure and deterministic for a seed.
//
// The boss fights with the stats of guildBoss.monsterId; its own hp is irrelevant: it is
// topped back to full after every tick and the damage is accumulated, so the pool size never
// changes combat behaviour (no low-hp phases or execute bonuses). The attempt ends early
// when the accumulated damage empties the remaining pool, or when the party wipes.
import type { Character } from './character.js';
import { runBossFight } from './bossFight.js';
import type { GameData } from './data.js';
import { insertAtFreeTimes, normalizeScript, type ScriptEvent } from './script.js';

/**
 * Pool hp = hpPerMemberLevel × members × guild level (× enhancedHpMult for the enhanced
 * boss). Scaling by members keeps a week's pool reachable for small guilds too (each member
 * has the same 3 attempts a day); members is at least 1, guild level is clamped.
 */
export function guildBossHp(
  data: GameData,
  guildLevel: number,
  members: number,
  enhanced = false,
): number {
  const cfg = data.online.guildBoss;
  const lv = Math.min(Math.max(1, Math.floor(guildLevel)), cfg.maxGuildLevel);
  const n = Math.max(1, Math.floor(members));
  return Math.round(cfg.hpPerMemberLevel * n * lv * (enhanced ? cfg.enhancedHpMult : 1));
}

export interface GuildBossAttemptInput {
  party: readonly Character[];
  seed: number;
  guildLevel: number;
  enhanced?: boolean;
  /** Full pool hp (default: guildBossHp for one member; the server passes the week row's). */
  poolMax?: number;
  /** Pool hp left before this attempt (default: the full pool). */
  remainingHp?: number;
}

export interface GuildBossAttemptResult {
  /** Damage to subtract from the pool (never more than remainingHp). */
  damage: number;
  seconds: number;
  /** The pool reached 0 during this attempt. */
  defeated: boolean;
  deaths: number;
  wiped: boolean;
  remainingHp: number;
  script: ScriptEvent[];
}

export function guildBossAttempt(
  data: GameData,
  input: GuildBossAttemptInput,
): GuildBossAttemptResult {
  const cfg = data.online.guildBoss;
  const pool = input.poolMax ?? guildBossHp(data, input.guildLevel, 1, input.enhanced ?? false);
  const remaining = Math.max(0, Math.min(input.remainingHp ?? pool, pool));
  let damage = 0;
  const fight = runBossFight(data, input.party, {
    mapId: cfg.mapId,
    monsterId: cfg.monsterId,
    seed: input.seed,
    maxSec: cfg.attemptSec,
    hpSampleSec: data.online.mvp.scriptHpSampleSec,
    afterStep: (_combat, boss) => {
      damage += Math.max(0, boss.maxHp() - boss.hp);
      if (boss.alive) boss.hp = boss.maxHp();
      return damage >= remaining || !boss.alive;
    },
    hpPct: () => (pool > 0 ? Math.max(0, remaining - damage) / pool : 0),
  });
  const dealt = Math.min(remaining, Math.round(damage));
  const t = fight.combat.totals;
  return {
    damage: dealt,
    seconds: fight.seconds,
    defeated: remaining > 0 && dealt >= remaining,
    deaths: t.deaths,
    wiped: t.wipes > 0,
    remainingHp: remaining - dealt,
    script: insertAtFreeTimes(
      normalizeScript(fight.script.filter((e) => e.kind !== 'kill')),
      fight.cues,
      Math.round(fight.seconds * 1000),
    ),
  };
}
