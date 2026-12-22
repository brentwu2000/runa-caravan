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
import { normalizeScript, type ScriptEvent } from './script.js';

/** Pool hp = hpPerGuildLevel × guild level (× enhancedHpMult for the enhanced boss). */
export function guildBossHp(data: GameData, guildLevel: number, enhanced = false): number {
  const cfg = data.online.guildBoss;
  const lv = Math.min(Math.max(1, Math.floor(guildLevel)), cfg.maxGuildLevel);
  return Math.round(cfg.hpPerGuildLevel * lv * (enhanced ? cfg.enhancedHpMult : 1));
}

export interface GuildBossAttemptInput {
  party: readonly Character[];
  seed: number;
  guildLevel: number;
  enhanced?: boolean;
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
  const pool = guildBossHp(data, input.guildLevel, input.enhanced ?? false);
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
    script: normalizeScript(fight.script.filter((e) => e.kind !== 'kill')),
  };
}
