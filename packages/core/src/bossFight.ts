// Shared runner of the scripted single-boss fights (MVP challenge, guild boss attempt): a
// waveless Combat on a cloned party, ticked up to a time limit, with its combat events
// turned into the client's event script (spawn / kill / death / reaction / bossHp).
import { cloneCharacter, type Character } from './character.js';
import { Combat, type CombatEvent, type CombatHooks } from './combat.js';
import type { Combatant } from './combatant.js';
import type { GameData } from './data.js';
import type { ScriptEvent } from './script.js';

export interface BossFightOptions {
  mapId: string;
  monsterId: string;
  seed: number;
  maxSec: number;
  hpSampleSec: number;
  hooks?: CombatHooks;
  /** Called after every tick; return true to end the fight. */
  afterStep?: (combat: Combat, boss: Combatant) => boolean;
  /** Boss hp fraction shown in bossHp samples (default boss hp / max hp). */
  hpPct?: (boss: Combatant) => number;
}

export interface BossFight {
  combat: Combat;
  boss: Combatant;
  seconds: number;
  script: ScriptEvent[];
}

function eventToScript(
  e: CombatEvent,
  partyIndex: ReadonlyMap<number, number>,
): ScriptEvent | null {
  const tMs = Math.round(e.t * 1000);
  switch (e.type) {
    case 'boss':
      return { tMs, kind: 'spawn', monsterId: String(e['id']) };
    case 'death': {
      const uid = Number(e['uid']);
      const member = partyIndex.get(uid);
      if (member !== undefined) return { tMs, kind: 'death', member };
      return { tMs, kind: 'kill', monsterId: String(e['id']) };
    }
    case 'reaction':
      return { tMs, kind: 'reaction', reaction: String(e['id']) };
    case 'summon': {
      const member = partyIndex.get(Number(e['src']));
      if (member === undefined) return null;
      return {
        tMs,
        kind: 'summon',
        member,
        summonId: String(e['id']),
        durationMs: Math.round(Number(e['durationSec']) * 1000),
      };
    }
    case 'ability': {
      if (partyIndex.has(Number(e['src']))) return null;
      return {
        tMs,
        kind: 'ability',
        monsterId: String(e['id']),
        fx: e['fx'] as NonNullable<ScriptEvent['fx']>,
        durationMs: Math.round(Number(e['durationSec']) * 1000),
        ...(e['summonId'] !== undefined
          ? { summonId: String(e['summonId']), count: Number(e['count']) }
          : {}),
      };
    }
    default:
      return null;
  }
}

/**
 * Runs the fight until afterStep says stop, the boss is gone (killed, or cleared by a
 * wipe) or maxSec passes. Party members are cloned (no XP, no auto build).
 */
export function runBossFight(
  data: GameData,
  party: readonly Character[],
  opts: BossFightOptions,
): BossFight {
  const combat = new Combat(
    data,
    opts.seed,
    opts.mapId,
    party.map((ch) => cloneCharacter(ch)),
    {
      waves: false,
      retreatOnWipe: false,
      grantXp: false,
      autoBuild: false,
      recordEvents: true,
      ...(opts.hooks === undefined ? {} : { hooks: opts.hooks }),
    },
  );
  const partyIndex = new Map<number, number>();
  combat.party.forEach((c, i) => partyIndex.set(c.uid, i));
  // generous timeout: the fight length is enforced here, not by the stuck rule
  const boss = combat.spawnBoss(opts.monsterId, opts.maxSec + 60);
  const script: ScriptEvent[] = [];
  const hpPct =
    opts.hpPct ?? ((b: Combatant): number => Math.max(0, b.hp) / Math.max(1, b.maxHp()));
  const tickRate = data.combat.tickRate;
  const maxTicks = Math.round(opts.maxSec * tickRate);
  const sampleTicks = Math.max(1, Math.round(opts.hpSampleSec * tickRate));
  const drain = (): void => {
    for (const e of combat.drainEvents()) {
      const s = eventToScript(e, partyIndex);
      if (s !== null) script.push(s);
    }
  };
  for (let i = 1; i <= maxTicks; i++) {
    combat.step();
    drain();
    const stop = opts.afterStep?.(combat, boss) ?? false;
    const gone = !combat.monsters.includes(boss);
    if (i % sampleTicks === 0 || stop || gone) {
      script.push({ tMs: Math.round(combat.time * 1000), kind: 'bossHp', hpPct: hpPct(boss) });
    }
    if (stop || gone) break;
  }
  return { combat, boss, seconds: Math.round(combat.time * 1000) / 1000, script };
}
