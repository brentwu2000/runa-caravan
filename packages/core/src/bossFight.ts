// Shared runner of the scripted single-boss fights (MVP challenge, guild boss attempt): a
// waveless Combat on a cloned party, ticked up to a time limit, with its combat events
// turned into the client's event script (spawn / kill / death / reaction / bossHp), plus
// M23 display cues (sampled hits, charges, peels) that only read the recorded events.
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
  /**
   * M23 display-only cues (hit / charge / peel), not normalized: merge them with
   * insertAtFreeTimes after normalizing the script so no script event moves.
   */
  cues: ScriptEvent[];
}

function eventToScript(
  e: CombatEvent,
  partyIndex: ReadonlyMap<number, number>,
  killerOf: ReadonlyMap<number, number>,
  memberOf: (uid: number) => number | undefined,
): ScriptEvent | null {
  const tMs = Math.round(e.t * 1000);
  switch (e.type) {
    case 'boss':
      return { tMs, kind: 'spawn', monsterId: String(e['id']), uid: Number(e['uid']) };
    case 'death': {
      const uid = Number(e['uid']);
      const member = partyIndex.get(uid);
      if (member !== undefined) return { tMs, kind: 'death', member };
      const ev: ScriptEvent = { tMs, kind: 'kill', monsterId: String(e['id']), uid };
      const killer = memberOf(killerOf.get(uid) ?? -1);
      if (killer !== undefined) ev.member = killer;
      return ev;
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
        uid: Number(e['src']),
        fx: e['fx'] as NonNullable<ScriptEvent['fx']>,
        durationMs: Math.round(Number(e['durationSec']) * 1000),
        ...(e['summonId'] !== undefined
          ? { summonId: String(e['summonId']), count: Number(e['count']) }
          : {}),
        ...(e['stacks'] !== undefined
          ? { status: String(e['status']), stacks: Number(e['stacks']) }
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
  /** Party summon uid -> owner uid (from summon events). */
  const ownerOf = new Map<number, number>();
  const memberOf = (uid: number): number | undefined =>
    partyIndex.get(uid) ?? partyIndex.get(ownerOf.get(uid) ?? -1);
  const cues: ScriptEvent[] = [];
  const hitsPerSec = data.online.mvp.scriptHitsPerSec;
  // hits of the current fight second wait here; each second shows at most hitsPerSec
  // attackers (one hit each), the ones shown least recently first
  let hitSecond = -1;
  let pending: CombatEvent[] = [];
  const lastShown = new Map<number, number>();
  const flushHits = (): void => {
    const first = new Map<number, CombatEvent>();
    for (const e of pending) if (!first.has(Number(e['src']))) first.set(Number(e['src']), e);
    pending = [];
    const picked = [...first.entries()]
      .map(([src, e], i) => ({ src, e, i, last: lastShown.get(src) ?? -1 }))
      .sort((a, b) => a.last - b.last || a.i - b.i)
      .slice(0, hitsPerSec)
      .sort((a, b) => a.i - b.i);
    for (const { src, e } of picked) {
      lastShown.set(src, hitSecond);
      const out = memberOf(src);
      const into = partyIndex.get(Number(e['dst']));
      const ev: ScriptEvent = {
        tMs: Math.round(e.t * 1000),
        kind: 'hit',
        member: out ?? into ?? 0,
        uid: out !== undefined ? Number(e['dst']) : src,
        attack: e['attack'] as NonNullable<ScriptEvent['attack']>,
      };
      const monsterId = idOf.get(ev.uid ?? -1);
      if (monsterId !== undefined) ev.monsterId = monsterId;
      if (into !== undefined) ev.incoming = true;
      if (out !== undefined && !partyIndex.has(src)) {
        const summon = summonOf.get(src);
        if (summon !== undefined) ev.summonId = summon;
      }
      if (e.type !== 'hit') ev.result = e.type === 'crit' ? 'crit' : 'miss';
      cues.push(ev);
    }
  };
  const summonOf = new Map<number, string>();
  /** Monster uid -> monster id (summoned adds have no spawn event: cues name them). */
  const idOf = new Map<number, string>();
  const chargeCue = (uid: number, start: { tMs: number; member: number }, endMs: number) => {
    const ev: ScriptEvent = { tMs: start.tMs, kind: 'charge', uid, member: start.member, endMs };
    const monsterId = idOf.get(uid);
    if (monsterId !== undefined) ev.monsterId = monsterId;
    return ev;
  };
  const charges = new Map<number, { tMs: number; member: number }>();
  const cue = (e: CombatEvent): void => {
    const tMs = Math.round(e.t * 1000);
    const src = Number(e['src']);
    const dst = Number(e['dst']);
    switch (e.type) {
      case 'summon':
        ownerOf.set(Number(e['uid']), src);
        summonOf.set(Number(e['uid']), String(e['id']));
        return;
      case 'hit':
      case 'crit':
      case 'miss': {
        // party (or party summon) -> monster, or monster -> party member
        if ((memberOf(src) === undefined) === (partyIndex.get(dst) === undefined)) return;
        const second = Math.floor(e.t + 1e-9);
        if (second !== hitSecond) {
          flushHits();
          hitSecond = second;
        }
        pending.push(e);
        return;
      }
      case 'dive': {
        const member = partyIndex.get(dst);
        if (member !== undefined) charges.set(src, { tMs, member });
        return;
      }
      case 'dive_end': {
        const start = charges.get(src);
        charges.delete(src);
        if (start === undefined) return;
        const ev = chargeCue(src, start, tMs);
        const by = e['reason'] === 'intercept' ? partyIndex.get(dst) : undefined;
        if (by !== undefined) ev.intercepted = by;
        cues.push(ev);
        return;
      }
      case 'peel': {
        const member = partyIndex.get(src);
        if (member === undefined) return;
        const ev: ScriptEvent = { tMs, kind: 'peel', uid: dst, member };
        const monsterId = idOf.get(dst);
        if (monsterId !== undefined) ev.monsterId = monsterId;
        cues.push(ev);
        return;
      }
      case 'death': {
        // a charger killed on the way: its charge ends where it fell
        const uid = Number(e['uid']);
        const start = charges.get(uid);
        if (start === undefined) return;
        charges.delete(uid);
        cues.push(chargeCue(uid, start, tMs));
        return;
      }
      default:
        return;
    }
  };
  // generous timeout: the fight length is enforced here, not by the stuck rule
  const boss = combat.spawnBoss(opts.monsterId, opts.maxSec + 60);
  const script: ScriptEvent[] = [];
  const hpPct =
    opts.hpPct ?? ((b: Combatant): number => Math.max(0, b.hp) / Math.max(1, b.maxHp()));
  const tickRate = data.combat.tickRate;
  const maxTicks = Math.round(opts.maxSec * tickRate);
  const sampleTicks = Math.max(1, Math.round(opts.hpSampleSec * tickRate));
  const drain = (): void => {
    const events = combat.drainEvents();
    for (const m of combat.monsters) idOf.set(m.uid, m.recordId);
    for (const e of events) {
      if (e.type === 'death' && !partyIndex.has(Number(e['uid']))) {
        idOf.set(Number(e['uid']), String(e['id']));
      }
    }
    const killerOf = new Map<number, number>();
    for (const e of events) if (e.type === 'kill') killerOf.set(Number(e['dst']), Number(e['src']));
    for (const e of events) {
      cue(e);
      const s = eventToScript(e, partyIndex, killerOf, memberOf);
      if (s !== null) script.push(s);
    }
  };
  for (let i = 1; i <= maxTicks; i++) {
    combat.step();
    drain();
    const stop = opts.afterStep?.(combat, boss) ?? false;
    const gone = !combat.monsters.includes(boss);
    if (i % sampleTicks === 0 || stop || gone) {
      script.push({
        tMs: Math.round(combat.time * 1000),
        kind: 'bossHp',
        hpPct: hpPct(boss),
        uid: boss.uid,
      });
    }
    if (stop || gone) break;
  }
  flushHits();
  // a charge still on its way when the fight ends: it ends with the fight
  const endT = Math.round(combat.time * 1000);
  for (const [uid, start] of charges) cues.push(chargeCue(uid, start, Math.max(start.tMs, endT)));
  charges.clear();
  return { combat, boss, seconds: Math.round(combat.time * 1000) / 1000, script, cues };
}
