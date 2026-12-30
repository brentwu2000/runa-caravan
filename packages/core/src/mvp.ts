// MVP challenge (GDD 6.5): each player fights a private instance of the MVP once per spawn.
// The server runs the whole fight (capped at online.mvp.challengeSec) and credits the
// result; the client plays the event script. Pure: party, seed and legendary pity come in.
// Who was first to kill / did the top damage server-wide is decided by the server from
// `seconds` and `damage`; the extra drop for it is a second rollMvpBonus call.
import type { Character } from './character.js';
import { runBossFight } from './bossFight.js';
import type { GameData } from './data.js';
import { rollKill, type Drop, type KillContext } from './loot.js';
import { killContext, lootHooks } from './lootHooks.js';
import type { Rng } from './rng.js';
import { insertAtFreeTimes, normalizeScript, type ScriptEvent } from './script.js';

export interface MvpChallengeInput {
  party: readonly Character[];
  mvpId: string;
  /** Map of the instance (default: the map whose mvpId is this MVP, else its first map). */
  mapId?: string;
  /** Seed of the private instance (the server draws it from the player's Rng). */
  seed: number;
  /** players.legendaryPity before the fight. */
  pity: number;
}

export interface MvpChallengeResult {
  killed: boolean;
  /** Fight length (kill time when killed). */
  seconds: number;
  /** Damage dealt to the MVP itself (its hp lost; max hp when killed). */
  damage: number;
  /** All party damage in the fight (adds included). */
  totalDamage: number;
  deaths: number;
  /** The party wiped (all members dead at once): the attempt ends there, failed. */
  wiped: boolean;
  /** XP over all members and party gold of the fight's rewarded kills. */
  xp: number;
  gold: number;
  /** Every drop of the fight (MVP kill and any rewarded add kills). */
  drops: Drop[];
  pity: number;
  script: ScriptEvent[];
  /** Kill context of the MVP (level, party magic / card find) for rollMvpBonus. */
  bonusContext: KillContext;
}

/** The map the MVP lives on, or the first map when none lists it. */
export function mvpMapId(data: GameData, mvpId: string): string {
  for (const [id, m] of data.maps) if (m.mvpId === mvpId) return id;
  const first = data.maps.keys().next();
  return first.done === true ? '' : first.value;
}

export function challengeMvp(data: GameData, input: MvpChallengeInput): MvpChallengeResult {
  const cfg = data.online.mvp;
  if (!data.monsters.has(input.mvpId)) throw new RangeError(`unknown monster '${input.mvpId}'`);
  const mapId = input.mapId ?? mvpMapId(data, input.mvpId);
  const drops: Drop[] = [];
  const dropEvents: ScriptEvent[] = [];
  const state = { pity: input.pity };
  const hooks = lootHooks(data, state, (ds, combat, m) => {
    const tMs = Math.round(combat.time * 1000);
    for (const d of ds) {
      drops.push(d);
      if (d.kind === 'item') {
        dropEvents.push({
          tMs,
          kind: 'drop',
          monsterId: m.recordId,
          uid: m.uid,
          itemId: d.item.legendaryId ?? d.item.baseId,
          rarity: d.item.rarity,
        });
      } else if (d.kind === 'card') {
        dropEvents.push({ tMs, kind: 'card', monsterId: m.recordId, itemId: d.id, uid: m.uid });
      }
    }
  });
  const fight = runBossFight(data, input.party, {
    mapId,
    monsterId: input.mvpId,
    seed: input.seed,
    maxSec: cfg.challengeSec,
    hpSampleSec: cfg.scriptHpSampleSec,
    hooks,
    afterStep: (combat) => combat.totals.mvpKills + combat.totals.bossKills > 0,
  });
  const t = fight.combat.totals;
  const killed = !fight.boss.alive && t.bossKillSeconds.length > 0;
  return {
    killed,
    seconds: killed ? (t.bossKillSeconds[0] ?? fight.seconds) : fight.seconds,
    damage: Math.round(fight.boss.maxHp() - Math.max(0, fight.boss.hp)),
    totalDamage: Math.round(t.damageDealt),
    deaths: t.deaths,
    wiped: t.wipes > 0,
    xp: t.xp,
    gold: t.gold,
    drops,
    pity: state.pity,
    script: insertAtFreeTimes(
      normalizeScript([...fight.script, ...dropEvents]),
      fight.cues,
      Math.round(fight.seconds * 1000),
    ),
    bonusContext: killContext(fight.combat, fight.boss),
  };
}

/**
 * The extra drop for the window's first killer / top damage (GDD 6.5): one more full MVP
 * loot roll (pity counts it as a kill).
 */
export function rollMvpBonus(
  data: GameData,
  rng: Rng,
  ctx: KillContext,
  pity: number,
): { drops: Drop[]; pity: number } {
  return rollKill(data, rng, ctx, pity);
}
