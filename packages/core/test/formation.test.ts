// M23 combat formation: charging monsters (monsters.json `dive`), front-row intercept / peel,
// and the display-only script cues (monster uids, hits, charges) that must not change any
// outcome.
import { describe, expect, it } from 'vitest';
import gearJson from '../../../tools/sim_gear.json' with { type: 'json' };
import {
  buildMember,
  challengeMvp,
  Combat,
  computeEfficiency,
  GearPresets,
  guildBossAttempt,
  insertAtFreeTimes,
  mvpMapId,
  normalizeScript,
  PRESENTATION_KINDS,
  settle,
  type Character,
  type Combatant,
  type CombatEvent,
  type Efficiency,
  type GameData,
  type ScriptEvent,
  type SettleInput,
} from '../src/index.js';
import { runBossFight } from '../src/bossFight.js';
import { at, data } from './combatHelpers.js';
import { loadGameData } from './gameData.js';

const presets = GearPresets.parse(gearJson);
const TRIO = ['blade_guard', 'arcanist', 'ranger'];
const HOUR = 3_600_000;

type Files = Record<string, unknown>;
type MonsterJson = { id: string; dive?: unknown; abilities?: unknown };

function party(d: GameData, level: number, classes = TRIO, gear = 'blue'): Character[] {
  return classes.map((id) => buildMember(d, id, level, presets[gear]));
}

/** Real data with `dive` set on one monster and the intercept / peel numbers replaced. */
function diveData(
  monsterId: string,
  dive: Record<string, unknown>,
  intercept = { base: 0, perThreat: 0, max: 0 },
  peel = { intervalSec: 3, chance: 0 },
): GameData {
  return loadGameData((f: Files) => {
    for (const m of f['monsters.json'] as MonsterJson[]) if (m.id === monsterId) m.dive = dive;
    const combat = f['combat.json'] as Record<string, unknown>;
    combat['intercept'] = intercept;
    combat['peel'] = peel;
  });
}

const ALWAYS = { chance: 1, cooldownSec: 5, target: 'caster', speedMul: 2 };

/** A waveless fight on mossgrove_2 with one bog_frog that cannot die. */
function frogFight(
  d: GameData,
  classes = TRIO,
): { c: Combat; frog: Combatant; events: CombatEvent[] } {
  const c = new Combat(d, 3, 'mossgrove_2', party(d, 25, classes), { waves: false });
  const frog = c.spawn('bog_frog', c.frontX + 3);
  frog.stats['maxHp'] = 1e9;
  frog.hp = 1e9;
  return { c, frog, events: [] };
}

function run(f: { c: Combat; events: CombatEvent[] }, sec: number): void {
  for (let i = 0; i < sec * f.c.cfg.tickRate; i++) {
    f.c.step();
    f.events.push(...f.c.drainEvents());
  }
}

function member(c: Combat, classId: string): Combatant {
  const m = c.party.find((p) => p.character?.classId === classId);
  if (m === undefined) throw new Error(`no ${classId}`);
  return m;
}

/** A script without the M23 cues and fields. */
function strip(script: readonly ScriptEvent[]): ScriptEvent[] {
  return script
    .filter((e) => !PRESENTATION_KINDS.includes(e.kind))
    .map((e) => {
      const out: ScriptEvent = { ...e };
      delete out.uid;
      if (e.kind === 'kill') delete out.member;
      return out;
    });
}

describe('dive (M23)', () => {
  it('monsters without dive never pass the front line', () => {
    const c = new Combat(data, 11, 'wheatfield_1', party(data, 5, TRIO, 'white'));
    for (let i = 0; i < 3000; i++) {
      c.step();
      for (const m of c.monsters) expect(m.x).toBeGreaterThanOrEqual(c.frontX - 1e-6);
    }
    expect(c.totals.dives).toBe(0);
  });

  it('a charger crosses the front line to its target (caster) and attacks it there', () => {
    const f = frogFight(diveData('bog_frog', ALWAYS));
    const arc = member(f.c, 'arcanist');
    run(f, 10);
    const dive = f.events.find((e) => e.type === 'dive');
    expect(dive).toMatchObject({ src: f.frog.uid, dst: arc.uid });
    const end = f.events.find((e) => e.type === 'dive_end');
    expect(end).toMatchObject({ src: f.frog.uid, dst: arc.uid, reason: 'arrive' });
    expect(f.frog.x).toBeCloseTo(arc.x + f.c.cfg.field.meleeRange, 6);
    expect(f.frog.x).toBeLessThan(f.c.frontX);
    const struck = f.events.filter((e) => e.type === 'struck' && e['src'] === f.frog.uid);
    expect(struck.length).toBeGreaterThan(0);
    for (const e of struck.filter((s) => s.t > (end?.t ?? 0))) expect(e['dst']).toBe(arc.uid);
    expect(f.c.totals.dives).toBe(1);
  });

  it('a front-row member on the path stops it (intercept) and takes it on', () => {
    const f = frogFight(diveData('bog_frog', ALWAYS, { base: 1, perThreat: 0, max: 1 }));
    const guard = member(f.c, 'blade_guard');
    run(f, 10);
    expect(f.events.find((e) => e.type === 'intercept')).toMatchObject({
      src: guard.uid,
      dst: f.frog.uid,
    });
    expect(f.events.find((e) => e.type === 'dive_end')?.['reason']).toBe('intercept');
    expect(f.frog.targetUid).toBe(guard.uid);
    expect(f.frog.x).toBeGreaterThanOrEqual(f.c.frontX - 1e-6);
    const struck = f.events.filter((e) => e.type === 'struck' && e['src'] === f.frog.uid);
    for (const e of struck) expect(e['dst']).toBe(guard.uid);
    expect(f.c.totals.intercepts).toBe(f.c.totals.dives);
  });

  it('intercept chance is base + perThreat × threat, capped at max', () => {
    const f = frogFight(diveData('bog_frog', ALWAYS, { base: 0, perThreat: 1, max: 1 }));
    run(f, 10);
    // the guard has no threat: base 0 never stops it
    expect(f.c.totals.intercepts).toBe(0);
    const g = frogFight(diveData('bog_frog', ALWAYS, { base: 0, perThreat: 1, max: 1 }));
    member(g.c, 'blade_guard').stats['threat'] = 1;
    run(g, 10);
    expect(g.c.totals.intercepts).toBe(1);
  });

  it('a party without a front row cannot intercept: the charge lands', () => {
    const f = frogFight(diveData('bog_frog', ALWAYS, { base: 1, perThreat: 0, max: 1 }), [
      'arcanist',
      'ranger',
      'cleric',
    ]);
    run(f, 10);
    expect(f.c.totals.dives).toBeGreaterThan(0);
    expect(f.c.totals.intercepts).toBe(0);
  });

  it('peel: a front-row member pulls the charger back to the front line', () => {
    const f = frogFight(
      diveData('bog_frog', { ...ALWAYS, cooldownSec: 100 }, undefined, {
        intervalSec: 1,
        chance: 1,
      }),
    );
    const guard = member(f.c, 'blade_guard');
    run(f, 6);
    const peel = f.events.find((e) => e.type === 'peel');
    expect(peel).toMatchObject({ src: guard.uid, dst: f.frog.uid });
    const arrive = f.events.find((e) => e.type === 'dive_end');
    expect((peel?.t ?? 0) - (arrive?.t ?? 0)).toBeCloseTo(1, 6);
    expect(f.frog.targetUid).toBe(guard.uid);
    expect(f.c.totals.peels).toBeGreaterThan(0);
    expect(f.frog.x).toBeGreaterThanOrEqual(f.c.frontX - 1e-6);
  });

  it('the charge ends when its target falls; the charger walks back', () => {
    const f = frogFight(diveData('bog_frog', { ...ALWAYS, cooldownSec: 100 }));
    const arc = member(f.c, 'arcanist');
    run(f, 4);
    expect(f.frog.diveUid).toBe(arc.uid);
    arc.alive = false;
    arc.reviveAt = 1e9;
    run(f, 4);
    expect(f.frog.diveUid).toBe(-1);
    expect(f.frog.x).toBeGreaterThanOrEqual(f.c.frontX - 1e-6);
  });

  it('damageMul scales the charger’s hits on its target; triggerRange starts the charge early', () => {
    const first = (mul: number): number => {
      const f = frogFight(diveData('bog_frog', { ...ALWAYS, cooldownSec: 100, damageMul: mul }));
      const arc = member(f.c, 'arcanist');
      run(f, 10);
      const e = f.events.find(
        (x) => x.type === 'struck' && x['src'] === f.frog.uid && x['dst'] === arc.uid,
      );
      return Number(e?.['amount'] ?? 0);
    };
    expect(first(1)).toBeGreaterThan(0);
    expect(first(5) / first(1)).toBeCloseTo(5, 6);
    const f = frogFight(diveData('bog_frog', { ...ALWAYS, triggerRange: 6 }));
    f.frog.x = f.c.frontX + 6;
    run(f, 0.1);
    expect(f.events.find((e) => e.type === 'dive')?.['src']).toBe(f.frog.uid);
  });

  it('lowest_hp charges the back-row member with the lowest hp fraction', () => {
    const f = frogFight(diveData('bog_frog', { ...ALWAYS, target: 'lowest_hp' }));
    const ranger = member(f.c, 'ranger');
    ranger.hp = ranger.maxHp() * 0.5;
    run(f, 5);
    expect(f.events.find((e) => e.type === 'dive')?.['dst']).toBe(ranger.uid);
  });

  it('only monsters with dive draw dive rolls: removing all dives leaves other maps unchanged', () => {
    const plain = loadGameData((f: Files) => {
      for (const m of f['monsters.json'] as MonsterJson[]) delete m.dive;
    });
    for (const [mapId, lv] of [
      ['wheatfield_1', 3],
      ['wheatfield_2', 6],
    ] as const) {
      const hasDiver = data.maps
        .get(mapId)
        ?.spawns.some((s) => data.monsters.get(s.monsterId)?.dive !== undefined);
      expect(hasDiver).toBe(false);
      const a = computeEfficiency(data, party(data, lv), mapId, { ticks: 1500 });
      const b = computeEfficiency(plain, party(plain, lv), mapId, { ticks: 1500 });
      expect(a).toEqual(b);
      expect(a.divesPerKill).toBeUndefined();
    }
  });

  it('efficiency records dives per kill and the intercept rate on a map with chargers', () => {
    const e = computeEfficiency(data, party(data, 22), 'mossgrove_2', { ticks: 6000 });
    expect(Object.keys(e.divesPerKill ?? {}).sort()).toEqual(['bog_frog', 'glow_moth']);
    for (const v of Object.values(e.divesPerKill ?? {})) {
      expect(v).toBeGreaterThan(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    expect(e.interceptRate).toBeGreaterThan(0);
    expect(e.interceptRate).toBeLessThan(1);
  });

  it('data rules: dive only on normal / elite melee monsters, never on MVPs, bosses or summons', () => {
    const summoned = new Set<string>();
    for (const m of data.monsters.values()) {
      for (const json of JSON.stringify(m.abilities ?? []).matchAll(/"summonId":"([a-z_0-9]+)"/g))
        summoned.add(json[1] ?? '');
    }
    for (const m of data.monsters.values()) {
      if (m.dive === undefined) continue;
      expect(['normal', 'elite']).toContain(m.tier);
      expect(['aggressive']).toContain(m.behavior);
      const bossSummons = [...data.monsters.values()].some(
        (o) =>
          (o.tier === 'mvp' || o.tier === 'boss') &&
          JSON.stringify(o.abilities ?? []).includes(`"summonId":"${m.id}"`),
      );
      expect(bossSummons).toBe(false);
    }
    expect(summoned.size).toBeGreaterThan(0);
  });
});

describe('script cues (M23)', () => {
  const noCues = loadGameData((f: Files) => {
    const online = f['online.json'] as {
      settle: { scriptHits: { max: number } };
      mvp: { scriptHitsPerSec: number };
    };
    online.settle.scriptHits.max = 0;
    online.mvp.scriptHitsPerSec = 0;
  });

  function settleInput(d: GameData, eff: Efficiency, hours: number, seed: number): SettleInput {
    return {
      state: {
        party: party(d, 22),
        mapId: eff.mapId,
        gold: 0,
        bag: [],
        bagCapacity: 100,
        filterRules: [],
        legendaryPity: 0,
        cards: {},
        rngState: seed,
        lastSettledAt: 0,
      },
      now: hours * HOUR,
      efficiencyFor: (id) => (id === eff.mapId ? eff : undefined),
    };
  }

  const eff = computeEfficiency(data, party(data, 22), 'mossgrove_2', { ticks: 3000 });

  it('settle: cues change no outcome, no rng state and no existing event', () => {
    for (let seed = 1; seed <= 12; seed++) {
      for (const hours of [0.004, 0.5, 8]) {
        const a = settle(data, settleInput(data, eff, hours, seed));
        const b = settle(noCues, settleInput(noCues, eff, hours, seed));
        const { script: sa, ...ra } = a;
        const { script: sb, ...rb } = b;
        expect(ra).toEqual(rb);
        expect(strip(sa)).toEqual(strip(sb));
        expect(sb.some((e) => PRESENTATION_KINDS.includes(e.kind))).toBe(false);
        // the old events keep their exact times
        expect(sa.filter((e) => !PRESENTATION_KINDS.includes(e.kind)).map((e) => e.tMs)).toEqual(
          sb.map((e) => e.tMs),
        );
      }
    }
  });

  it('settle: hits name a scripted monster and a member, inside its spawn..kill span', () => {
    let charges = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const r = settle(data, settleInput(data, eff, 8, seed));
      const s = r.script;
      for (let i = 1; i < s.length; i++) expect(at(s, i).tMs).toBeGreaterThan(at(s, i - 1).tMs);
      const spawnAt = new Map(s.filter((e) => e.kind === 'spawn').map((e) => [e.uid, e.tMs]));
      const killAt = new Map(s.filter((e) => e.kind === 'kill').map((e) => [e.uid, e]));
      const hits = s.filter((e) => e.kind === 'hit');
      expect(hits.length).toBeLessThanOrEqual(data.online.settle.scriptHits.max);
      for (const h of hits) {
        const kill = killAt.get(h.uid);
        expect(kill).toBeDefined();
        expect(h.tMs).toBeGreaterThan(spawnAt.get(h.uid) ?? Infinity);
        expect(h.tMs).toBeLessThan(kill?.tMs ?? 0); // never after its kill
        expect(h.member).toBeGreaterThanOrEqual(0);
        expect(h.member).toBeLessThan(3);
        expect(['melee', 'ranged', 'cast']).toContain(h.attack);
        // the blade guard swings, the arcanist casts, the ranger shoots
        if (h.incoming !== true) expect(h.attack).toBe(['melee', 'cast', 'ranged'][h.member ?? 0]);
      }
      for (const k of killAt.values()) {
        const blows = hits.filter((h) => h.uid === k.uid && h.incoming !== true);
        if (blows.length > 0) expect(k.member).toBeDefined();
      }
      for (const c of s.filter((e) => e.kind === 'charge')) {
        charges += 1;
        expect(['bog_frog', 'glow_moth']).toContain(killAt.get(c.uid)?.monsterId);
        expect(c.member).not.toBe(0); // back row only
        expect(c.endMs).toBeGreaterThanOrEqual(c.tMs);
        if (c.intercepted !== undefined) expect(c.intercepted).toBe(0);
      }
    }
    expect(charges).toBeGreaterThan(0);
  });

  it('settle: an 8 h script stays small (≤ 2 cues per kill when the window is full)', () => {
    const r = settle(data, settleInput(data, eff, 8, 99));
    const kills = r.script.filter((e) => e.kind === 'kill').length;
    const cues = r.script.filter((e) => PRESENTATION_KINDS.includes(e.kind)).length;
    expect(cues).toBeLessThanOrEqual(kills * data.online.settle.scriptHits.maxPerKill);
    expect(JSON.stringify(r.script).length).toBeLessThan(32_000);
  });

  it('settle: charges count against the cue cap (≤ maxPerKill per kill, ≤ max per script) and end inside the window', () => {
    const hc = data.online.settle.scriptHits;
    let charges = 0;
    for (let seed = 1; seed <= 20; seed++) {
      for (const hours of [0.05, 0.3, 8]) {
        const r = settle(data, settleInput(data, eff, hours, seed));
        const cues = r.script.filter((e) => PRESENTATION_KINDS.includes(e.kind));
        expect(cues.length).toBeLessThanOrEqual(hc.max);
        const perKill = new Map<number | undefined, number>();
        for (const c of cues) perKill.set(c.uid, (perKill.get(c.uid) ?? 0) + 1);
        for (const n of perKill.values()) expect(n).toBeLessThanOrEqual(hc.maxPerKill);
        for (const c of cues.filter((e) => e.kind === 'charge')) {
          charges += 1;
          expect(c.endMs).toBeLessThanOrEqual(hours * HOUR);
        }
      }
    }
    expect(charges).toBeGreaterThan(0);
  });

  it('MVP: hit cues change nothing else; ≤ scriptHitsPerSec per second; uids line up', () => {
    const p = party(data, 30);
    for (const seed of [1, 2]) {
      const a = challengeMvp(data, { party: p, mvpId: 'ancient_mossking', seed, pity: 0 });
      const b = challengeMvp(noCues, { party: p, mvpId: 'ancient_mossking', seed, pity: 0 });
      const { script: sa, bonusContext: ca, ...ra } = a;
      const { script: sb, bonusContext: cb, ...rb } = b;
      expect(ra).toEqual(rb);
      expect(ca).toEqual(cb);
      expect(strip(sa)).toEqual(strip(sb));
      const hits = sa.filter((e) => e.kind === 'hit');
      expect(hits.length).toBeGreaterThan(0);
      expect(hits.length).toBeLessThanOrEqual(500);
      expect(JSON.stringify(sa).length).toBeLessThan(64_000);
      const perSec = new Map<number, number>();
      for (const h of hits) {
        const s = Math.floor(h.tMs / 1000);
        perSec.set(s, (perSec.get(s) ?? 0) + 1);
      }
      for (const n of perSec.values()) {
        expect(n).toBeLessThanOrEqual(data.online.mvp.scriptHitsPerSec + 1);
      }
      const bossUid = sa.find((e) => e.kind === 'spawn')?.uid;
      expect(bossUid).toBeDefined();
      expect(sa.filter((e) => e.kind === 'bossHp').every((e) => e.uid === bossUid)).toBe(true);
      expect(hits.some((h) => h.uid === bossUid && h.incoming !== true)).toBe(true);
      expect(hits.some((h) => h.uid === bossUid && h.incoming === true)).toBe(true);
      const kill = sa.find((e) => e.kind === 'kill' && e.uid === bossUid);
      if (a.killed) expect(kill?.member).toBeGreaterThanOrEqual(0);
    }
  });

  it('MVP: a charging add gives a charge cue with its uid, target and end', () => {
    const d = diveData('mini_mochi', { ...ALWAYS, target: 'back_random' });
    const r = challengeMvp(d, { party: party(d, 15), mvpId: 'great_mochi', seed: 4, pity: 0 });
    const charges = r.script.filter((e) => e.kind === 'charge');
    expect(charges.length).toBeGreaterThan(0);
    for (const c of charges) {
      expect([1, 2]).toContain(c.member);
      expect(c.endMs).toBeGreaterThanOrEqual(c.tMs);
      expect(c.uid).toBeGreaterThan(3);
      expect(c.monsterId).toBe('mini_mochi'); // adds have no spawn event: the cue names them
    }
  });

  it('boss fight: a charge still on its way when the fight ends gets a cue ending with the fight', () => {
    const d = diveData('mini_mochi', { ...ALWAYS, target: 'back_random' });
    const f = runBossFight(d, party(d, 15), {
      mapId: mvpMapId(d, 'great_mochi'),
      monsterId: 'great_mochi',
      seed: 4,
      maxSec: 600,
      hpSampleSec: 5,
      afterStep: (c) => c.monsters.some((m) => m.diveUid >= 0),
    });
    const end = Math.round(f.seconds * 1000);
    const open = f.cues.filter((e) => e.kind === 'charge' && e.endMs === end);
    expect(open.length).toBeGreaterThan(0);
    for (const c of open) expect(c.tMs).toBeLessThanOrEqual(end);
  });

  it('guild boss: hit cues change nothing else', () => {
    const p = party(data, 30);
    const a = guildBossAttempt(data, { party: p, seed: 3, guildLevel: 1 });
    const b = guildBossAttempt(noCues, { party: p, seed: 3, guildLevel: 1 });
    const { script: sa, ...ra } = a;
    const { script: sb, ...rb } = b;
    expect(ra).toEqual(rb);
    expect(strip(sa)).toEqual(strip(sb));
    expect(sa.some((e) => e.kind === 'hit')).toBe(true);
  });

  it('insertAtFreeTimes never moves an existing event', () => {
    const base = normalizeScript([
      { tMs: 10, kind: 'spawn' },
      { tMs: 10, kind: 'kill' },
      { tMs: 12, kind: 'drop' },
    ]);
    const out = insertAtFreeTimes(
      base,
      [
        { tMs: 11, kind: 'hit', endMs: 11 },
        { tMs: 11, kind: 'hit' },
        { tMs: 40, kind: 'charge', endMs: 90 },
        { tMs: 1000, kind: 'hit' },
      ],
      100,
    );
    expect(out.filter((e) => e.kind !== 'hit' && e.kind !== 'charge')).toEqual(base);
    expect(out.map((e) => e.tMs)).toEqual([9, 10, 11, 12, 13, 40]); // past maxMs: dropped
    expect(out.find((e) => e.kind === 'charge')?.endMs).toBe(90);
    // endMs never runs past the window
    const late = insertAtFreeTimes(base, [{ tMs: 80, kind: 'charge', endMs: 150 }], 100);
    expect(late.find((e) => e.kind === 'charge')?.endMs).toBe(100);
  });
});
